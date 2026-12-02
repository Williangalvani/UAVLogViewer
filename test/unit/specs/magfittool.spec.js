import Vue from 'vue'
import { ParamSeeker } from '../../../src/tools/paramseeker'
import { applyCalibration, expectedFromYaw, identityCalibration, rotationMatrix } from '../../../src/tools/magfit'
import { earthFieldNED } from '../../../src/mavextra/earthfield'

global._COMMIT_ = 'test'
global._BUILDDATE_ = 'test'
const { store } = require('../../../src/components/Globals.js')
const MagFitTool = require('../../../src/components/widgets/MagFitTool.vue').default

const N = 600
const CHANGE_TIME = 30000
const time = [...Array(N).keys()].map(i => i * 100)
const raw = {
    x: time.map((t, i) => 200 * Math.sin(i / 10) + 30),
    y: time.map((t, i) => 150 * Math.cos(i / 13) - 40),
    z: time.map((t, i) => -400 + 50 * Math.sin(i / 7))
}
const current = time.map((t, i) => 4 + 10 * Math.abs(Math.sin(i / 20)))

// Field the vehicle logged with cal(i) applied to each sample
function logField (cal) {
    const out = { x: [], y: [], z: [] }
    for (let i = 0; i < N; i++) {
        const v = applyCalibration({ x: [raw.x[i]], y: [raw.y[i]], z: [raw.z[i]] }, cal(i), [current[i]])
        out.x.push(v.x[0])
        out.y.push(v.y[0])
        out.z.push(v.z[0])
    }
    return out
}

// ParamSeeker changes for a calibration that switches from before to after at CHANGE_TIME
function paramChanges (before, after) {
    const changes = []
    for (const [t, cal] of [[0, before], [CHANGE_TIME, after]]) {
        ['X', 'Y', 'Z'].forEach((axis, k) => {
            changes.push([t, `COMPASS_OFS_${axis}`, cal.offsets[k]])
            changes.push([t, `COMPASS_DIA_${axis}`, cal.diagonals[k]])
            changes.push([t, `COMPASS_ODI_${axis}`, cal.offDiagonals[k]])
            changes.push([t, `COMPASS_MOT_${axis}`, cal.motor[k]])
        })
        changes.push([t, 'COMPASS_SCALE', cal.scale])
        changes.push([t, 'COMPASS_MOTCT', cal.motorType])
    }
    return new ParamSeeker(changes)
}

function makeTool () {
    const vm = new (Vue.extend(MagFitTool))({ propsData: { resizeable: false } })
    vm.computeData()
    return vm
}

function expectRaw (actual) {
    for (const axis of ['x', 'y', 'z']) {
        for (let i = 0; i < N; i++) {
            expect(Math.abs(actual[axis][i] - raw[axis][i])).toBeLessThan(1e-6)
        }
    }
}

describe('MagFitTool existing calibration removal', () => {
    test('dataflash: SCALE, DIA and ODI changes are undone per sample', () => {
        const before = { ...identityCalibration(), offsets: [10, -5, 20], scale: 0.954, motorType: 0 }
        const after = { ...before, scale: 1.0055, diagonals: [1.02, 0.99, 1.0], offDiagonals: [0.01, 0, -0.02] }
        const cal = i => time[i] < CHANGE_TIME ? before : after
        const logged = logField(cal)
        store.logType = 'bin'
        store.params = paramChanges(before, after)
        store.messages = {
            'MAG[0]': {
                // eslint-disable-next-line camelcase
                time_boot_ms: time,
                MagX: logged.x,
                MagY: logged.y,
                MagZ: logged.z,
                OfsX: time.map(() => 10),
                OfsY: time.map(() => -5),
                OfsZ: time.map(() => 20),
                MOX: time.map(() => 0),
                MOY: time.map(() => 0),
                MOZ: time.map(() => 0)
            },
            // eslint-disable-next-line camelcase
            ATT: { time_boot_ms: time, Roll: time.map(() => 0), Pitch: time.map(() => 0), Yaw: time.map(() => 0) }
        }
        const vm = makeTool()
        expectRaw(vm.compassInputs[0].raw)
        expect(vm.calibrationNotes.join(' ')).toMatch(/per sample.*COMPASS_DIA_X.*COMPASS_SCALE/)
    })

    test('telemetry log: OFS, MOT and MOTCT changes are undone per sample', () => {
        const before = { ...identityCalibration(), offsets: [10, -5, 20], motorType: 0 }
        const after = { ...before, offsets: [12, -8, 25], motor: [1.5, -0.5, 2], motorType: 2 }
        const cal = i => time[i] < CHANGE_TIME ? { ...before, motor: [0, 0, 0] } : after
        const logged = logField(cal)
        store.logType = 'tlog'
        store.params = paramChanges(before, after)
        store.messages = {
            // eslint-disable-next-line camelcase
            RAW_IMU: { time_boot_ms: time, xmag: logged.x, ymag: logged.y, zmag: logged.z },
            // eslint-disable-next-line camelcase
            ATTITUDE: { time_boot_ms: time, roll: time.map(() => 0), pitch: time.map(() => 0), yaw: time.map(() => 0) },
            // eslint-disable-next-line camelcase
            SYS_STATUS: { time_boot_ms: time, current_battery: current.map(a => a * 100) }
        }
        const vm = makeTool()
        expect(vm.compassInputs[0].motorRemoved).toBe(true)
        expectRaw(vm.compassInputs[0].raw)
    })
})

describe('MagFitTool orientation check', () => {
    test('warns about a wrong external compass orientation and skips internal compasses', () => {
        const lat = 48.43
        const lon = -123.37
        const n = 1500
        const sampleTime = [...Array(n).keys()].map(i => i * 100)
        let state = 3
        const random = () => {
            state = (state * 1664525 + 1013904223) % 4294967296
            return state / 4294967296 * 2 - 1
        }
        const roll = sampleTime.map(() => random() * Math.PI / 3)
        const pitch = sampleTime.map(() => random() * Math.PI / 3)
        const yaw = sampleTime.map(() => random() * Math.PI)
        const body = expectedFromYaw(earthFieldNED(lat, lon), roll, pitch, yaw)
        // compass 2 is mounted Roll180 (sensor = Roll180 body) but logged as
        // Pitch180, the firmware rotates it into the body frame with that
        const toSensor = rotationMatrix(8)
        const toBody = rotationMatrix(12)
        const wrong = { x: [], y: [], z: [] }
        for (let i = 0; i < n; i++) {
            const v = [body.x[i], body.y[i], body.z[i]]
            const sensor = [0, 1, 2].map(k => toSensor[0][k] * v[0] + toSensor[1][k] * v[1] + toSensor[2][k] * v[2])
            const logged = toBody.map(row => row[0] * sensor[0] + row[1] * sensor[1] + row[2] * sensor[2])
            wrong.x.push(logged[0] + 3 * random())
            wrong.y.push(logged[1] + 3 * random())
            wrong.z.push(logged[2] + 3 * random())
        }
        store.logType = 'tlog'
        store.params = new ParamSeeker([
            [0, 'COMPASS_ORIENT', 8], [0, 'COMPASS_EXTERNAL', 0],
            [0, 'COMPASS_ORIENT2', 12], [0, 'COMPASS_EXTERN2', 1],
            [0, 'AHRS_ORIENTATION', 0]
        ])
        store.trajectories = { GLOBAL_POSITION_INT: { trajectory: [[lon, lat, 0]] } }
        /* eslint-disable camelcase */
        store.messages = {
            RAW_IMU: { time_boot_ms: sampleTime, xmag: body.x, ymag: body.y, zmag: body.z },
            SCALED_IMU2: { time_boot_ms: sampleTime, xmag: wrong.x, ymag: wrong.y, zmag: wrong.z },
            ATTITUDE: { time_boot_ms: sampleTime, roll, pitch, yaw }
        }
        /* eslint-enable camelcase */
        // runFit() adds the fitted field as a message for plotting
        store.messageTypes = {}
        Vue.prototype.$eventHub = new Vue()
        const vm = makeTool()
        expect(vm.orientationLabel(0)).toBe('board 0:None')
        expect(vm.orientationLabel(1)).toBe('12:Pitch180')
        expect(vm.orientationWarnings).toEqual([])
        vm.runFit(0)
        vm.runFit(1)
        expect(vm.orientationChecks[0].checked).toBe(false)
        expect(vm.orientationTitle(0)).toMatch(/Internal compass.*AHRS_ORIENTATION.*COMPASS_ORIENT is not used/)
        expect(vm.orientationSuggestion(1)).toBe(8)
        expect(vm.orientationWarnings.length).toBe(1)
        expect(vm.orientationWarnings[0]).toMatch(new RegExp('^Compass 2 possible incorrect orientation: ' +
            '12:Pitch180, should be 8:Roll180\\? \\(cost ratio [^,]+, offsets fit error \\d+ → \\d mGauss\\)\\. ' +
            'Suggested COMPASS_ORIENT2 8,'))
        store.trajectories = {}
    })
})

describe('MagFitTool layout', () => {
    test('pane is capped to the window from its current position', () => {
        const vm = new (Vue.extend(MagFitTool))({ propsData: { resizeable: false } })
        vm.top = 300
        vm.left = 500
        expect(vm.paneStyle).toEqual({
            top: '300px',
            left: '500px',
            maxHeight: 'max(200px, calc(100vh - 308px))',
            maxWidth: 'max(300px, calc(100vw - 508px))'
        })
    })
})

describe('MagFitTool compass labels', () => {
    test('decoded from COMPASS_DEV_IDx, falling back to the number', () => {
        store.params = new ParamSeeker([
            [0, 'COMPASS_OFS_X', 0],
            [0, 'COMPASS_DEV_ID', 1122353], [0, 'COMPASS_EXTERNAL', 1],
            [0, 'COMPASS_DEV_ID2', 97539],
            [0, 'COMPASS_DEV_ID3', 0], [0, 'COMPASS_EXTERN3', 0]
        ])
        const vm = new (Vue.extend(MagFitTool))({ propsData: { resizeable: false } })
        expect(vm.compassLabel(0)).toBe('Compass 1 · RM3100 (I2C6 0x20, external)')
        expect(vm.compassLabel(1)).toBe('Compass 2 · DroneCAN (CAN0 node 125)')
        expect(vm.compassLabel(2)).toBe('Compass 3')
        expect(vm.compassDeviceTitle(0)).toBe('COMPASS_DEV_ID 1122353 (0x112031)')

        store.params = new ParamSeeker([[0, 'COMPASS_OFS_X', 0]])
        expect(vm.compassLabel(0)).toBe('Compass 1')
        expect(vm.compassDeviceDetails(0)).toEqual([])
        expect(vm.compassDeviceTitle(0)).toBe('No COMPASS_DEV_ID param in the log')
    })
})
