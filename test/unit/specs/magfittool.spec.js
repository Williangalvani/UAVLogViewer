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

describe('MagFitTool battery current check', () => {
    test('a negative current at trim throttle turns motor compensation off', () => {
        const motor = [0.8, -0.3, 1.2]
        const cal = { ...identityCalibration(), offsets: [10, -5, 20], motor, motorType: 2 }
        const bogus = time.map(() => -133)
        const logged = { x: [], y: [], z: [] }
        for (let i = 0; i < N; i++) {
            const v = applyCalibration({ x: [raw.x[i]], y: [raw.y[i]], z: [raw.z[i]] }, cal, [bogus[i]])
            logged.x.push(v.x[0])
            logged.y.push(v.y[0])
            logged.z.push(v.z[0])
        }
        store.logType = 'bin'
        store.params = new ParamSeeker([
            [0, 'COMPASS_OFS_X', 10],
            [0, 'CRUISE_SPEED', 2], [0, 'SERVO3_FUNCTION', 70], [0, 'SERVO3_TRIM', 1500],
            ...['X', 'Y', 'Z'].map((axis, k) => [0, `COMPASS_MOT_${axis}`, motor[k]]),
            [0, 'COMPASS_MOTCT', 2]
        ])
        /* eslint-disable camelcase */
        store.messages = {
            'MAG[0]': {
                time_boot_ms: time,
                MagX: logged.x,
                MagY: logged.y,
                MagZ: logged.z,
                OfsX: time.map(() => 10),
                OfsY: time.map(() => -5),
                OfsZ: time.map(() => 20),
                MOX: bogus.map(c => motor[0] * c),
                MOY: bogus.map(c => motor[1] * c),
                MOZ: bogus.map(c => motor[2] * c)
            },
            ATT: { time_boot_ms: time, Roll: time.map(() => 0), Pitch: time.map(() => 0), Yaw: time.map(() => 0) },
            'BAT[0]': { time_boot_ms: time, Curr: bogus },
            RCOU: { time_boot_ms: time, C3: time.map(() => 1500) }
        }
        /* eslint-enable camelcase */
        const vm = makeTool()
        vm.fitMotor = true
        vm.computeData()
        expect(vm.fitMotor).toBe(false)
        expect(vm.motorFitAllowed).toBe(false)
        expect(vm.throttleSource.throttle.every(t => t === 0)).toBe(true)
        expect(vm.currentCheck.reasons).toEqual([
            'negative (median -133.0 A)',
            'constant (-133.0 to -133.0 A)',
            'the motor output was zero for the whole log',
            '133.0 A with the motors off'
        ])
        // the logged motor compensation is still removed
        expectRaw(vm.compassInputs[0].raw)
        expect(vm.calibrationNotes.join(' ')).toMatch(new RegExp('Battery current \\(BAT.Curr\\) looks wrong: ' +
            'negative.*COMPASS_MOTCT 0, MOT 0\\), the compensation applied in the log is still removed'))
        const { content, warnings } = vm.paramsFile()
        expect(content).toMatch(/\n# Motor compensation off: Battery current \(BAT.Curr\) looks wrong: negative/)
        expect(content).toMatch(/\nCOMPASS_MOT_X,0\nCOMPASS_MOT_Y,0\nCOMPASS_MOT_Z,0\nCOMPASS_MOTCT,0\n/)
        expect(warnings).toEqual(['Compass 1 was not fitted and its motor compensation is turned off, ' +
            'which changes its field: fit it too'])
    })
})

describe('MagFitTool orientation check', () => {
    test('warns about wrong external and internal compass orientations', () => {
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
        // field logged by a compass mounted with trueRotation (sensor =
        // trueRotation body) that the firmware rotates into the body frame
        // with loggedRotation
        const mounted = (trueRotation, loggedRotation) => {
            const toSensor = rotationMatrix(trueRotation)
            const toBody = rotationMatrix(loggedRotation)
            const field = { x: [], y: [], z: [] }
            for (let i = 0; i < n; i++) {
                const v = [body.x[i], body.y[i], body.z[i]]
                const sensor = [0, 1, 2].map(k =>
                    toSensor[0][k] * v[0] + toSensor[1][k] * v[1] + toSensor[2][k] * v[2])
                const logged = toBody.map(row => row[0] * sensor[0] + row[1] * sensor[1] + row[2] * sensor[2])
                field.x.push(logged[0] + 3 * random())
                field.y.push(logged[1] + 3 * random())
                field.z.push(logged[2] + 3 * random())
            }
            return field
        }
        // compass 1 is internal, rotated with the board (Roll180) but mounted
        // Yaw90 to it, compass 2 external, mounted Roll180 but set to Pitch180
        const internal = mounted(10, 8)
        const external = mounted(8, 12)
        const correct = mounted(8, 8)
        store.logType = 'tlog'
        store.params = new ParamSeeker([
            [0, 'COMPASS_ORIENT', 0], [0, 'COMPASS_EXTERNAL', 0],
            [0, 'COMPASS_ORIENT2', 12], [0, 'COMPASS_EXTERN2', 1],
            [0, 'COMPASS_ORIENT3', 0], [0, 'COMPASS_EXTERN3', 0],
            [0, 'AHRS_ORIENTATION', 8]
        ])
        store.trajectories = { GLOBAL_POSITION_INT: { trajectory: [[lon, lat, 0]] } }
        /* eslint-disable camelcase */
        store.messages = {
            RAW_IMU: { time_boot_ms: sampleTime, xmag: internal.x, ymag: internal.y, zmag: internal.z },
            SCALED_IMU2: { time_boot_ms: sampleTime, xmag: external.x, ymag: external.y, zmag: external.z },
            SCALED_IMU3: { time_boot_ms: sampleTime, xmag: correct.x, ymag: correct.y, zmag: correct.z },
            ATTITUDE: { time_boot_ms: sampleTime, roll, pitch, yaw }
        }
        /* eslint-enable camelcase */
        // runFit() adds the fitted field as a message for plotting
        store.messageTypes = {}
        Vue.prototype.$eventHub = new Vue()
        const vm = makeTool()
        expect(vm.orientationLabel(0)).toBe('board 8:Roll180')
        expect(vm.orientationLabel(1)).toBe('12:Pitch180')
        expect(vm.orientationWarnings).toEqual([])
        vm.runFit(0)
        vm.runFit(1)
        vm.runFit(2)
        expect(vm.orientationChecks.map(check => check.checked)).toEqual([true, true, true])
        expect(vm.orientationChecks[0].minCostRatio).toBe(4)
        expect(vm.orientationTitle(0)).toMatch(new RegExp('^Internal compass: rotated with the board by ' +
            'AHRS_ORIENTATION 8:Roll180, COMPASS_ORIENT is not used. Only reported as wrong on strong evidence ' +
            '\\(cost ratio over 4\\). Best fit is 10:Yaw90Roll180, cost ratio'))
        expect(vm.orientationSuggestion(0)).toBe(10)
        expect(vm.orientationSuggestion(1)).toBe(8)
        expect(vm.orientationChecks[2].correct).toBe(true)
        expect(vm.orientationSuggestion(2)).toBe(null)
        expect(vm.orientationWarnings.length).toBe(2)
        expect(vm.orientationWarnings[0]).toMatch(new RegExp('^Compass 1 possible incorrect orientation ' +
            '\\(internal, board\\): 8:Roll180, should be 10:Yaw90Roll180\\? \\(cost ratio [^,]+, offsets fit error ' +
            '\\d+ → \\d mGauss\\)\\. Suggested COMPASS_EXTERNAL 2 and COMPASS_ORIENT 10: fits here use it'))
        expect(vm.orientationWarnings[1]).toMatch(new RegExp('^Compass 2 possible incorrect orientation: ' +
            '12:Pitch180, should be 8:Roll180\\? \\(cost ratio [^,]+, offsets fit error \\d+ → \\d mGauss\\)\\. ' +
            'Suggested COMPASS_ORIENT2 8: fits here use it and the params file sets it\\.$'))

        // the fits use the suggested orientations
        expect(vm.fits.map(fit => fit.rotation)).toEqual([10, 8, null])
        vm.postErrors.forEach(post => expect(post.rms).toBeLessThan(5))
        const { content, warnings } = vm.paramsFile()
        expect(warnings).toEqual([])
        expect(content).toMatch(new RegExp('\n# Compass 1 \\(RAW_IMU\\): Offsets \\(auto\\), orientation ' +
            '10:Yaw90Roll180, error \\d+\\.\\d → \\d\\.\\d mGauss\n# Orientation 8:Roll180 \\(AHRS_ORIENTATION\\) ' +
            'looks wrong, fitted with 10:Yaw90Roll180\nCOMPASS_EXTERNAL,2\nCOMPASS_ORIENT,10\nCOMPASS_OFS_X,'))
        expect(content).toMatch(new RegExp('\n# Orientation 12:Pitch180 \\(COMPASS_ORIENT2\\) looks wrong, fitted ' +
            'with 8:Roll180\nCOMPASS_ORIENT2,8\nCOMPASS_OFS2_X,'))
        expect(content).not.toMatch(/ORIENT3|EXTERN3/)

        // or the logged ones
        vm.useSuggestedOrientation = false
        vm.runFit(1)
        expect(vm.fits[1].rotation).toBe(null)
        expect(vm.postErrors[1].rms).toBeGreaterThan(100)
        expect(vm.orientationWarnings[1]).toMatch(/Suggested COMPASS_ORIENT2 8, then calibrate again/)
        store.trajectories = {}
    })
})

describe('MagFitTool params file', () => {
    const lat = 48.43
    const lon = -123.37
    const devids = [1122353, 1245450, 1580553]

    // tlog of three compasses logging the earth field with noise, offsets fits
    function fitted (noise, priorities) {
        const n = 1500
        const sampleTime = [...Array(n).keys()].map(i => i * 100)
        let state = 7
        const random = () => {
            state = (state * 1664525 + 1013904223) % 4294967296
            return state / 4294967296 * 2 - 1
        }
        const roll = sampleTime.map(() => random() * Math.PI / 3)
        const pitch = sampleTime.map(() => random() * Math.PI / 3)
        const yaw = sampleTime.map(() => random() * Math.PI)
        const body = expectedFromYaw(earthFieldNED(lat, lon), roll, pitch, yaw)
        const field = sigma => ({
            xmag: body.x.map(v => v + sigma * random()),
            ymag: body.y.map(v => v + sigma * random()),
            zmag: body.z.map(v => v + sigma * random())
        })
        store.logType = 'tlog'
        store.params = new ParamSeeker([
            ...devids.flatMap((devid, k) => [
                [0, k === 0 ? 'COMPASS_DEV_ID' : `COMPASS_DEV_ID${k + 1}`, devid],
                [0, k === 0 ? 'COMPASS_USE' : `COMPASS_USE${k + 1}`, 1],
                [0, `COMPASS_PRIO${k + 1}_ID`, priorities[k]]
            ]),
            [0, 'COMPASS_EXTERNAL', 1], [0, 'COMPASS_EXTERN2', 0], [0, 'COMPASS_EXTERN3', 1]
        ])
        store.trajectories = { GLOBAL_POSITION_INT: { trajectory: [[lon, lat, 0]] } }
        /* eslint-disable camelcase */
        store.messages = {
            RAW_IMU: { time_boot_ms: sampleTime, ...field(noise[0]) },
            SCALED_IMU2: { time_boot_ms: sampleTime, ...field(noise[1]) },
            SCALED_IMU3: { time_boot_ms: sampleTime, ...field(noise[2]) },
            ATTITUDE: { time_boot_ms: sampleTime, roll, pitch, yaw }
        }
        /* eslint-enable camelcase */
        store.messageTypes = {}
        Vue.prototype.$eventHub = new Vue()
        const vm = makeTool()
        vm.fitType = 'offsets'
        vm.runFit(0)
        vm.runFit(1)
        vm.runFit(2)
        return vm
    }

    afterEach(() => {
        store.trajectories = {}
    })

    test('is keyed to the slots and devices of the log, disabling a bad compass', () => {
        const vm = fitted([4, 4, 300], devids)
        const { content, warnings } = vm.paramsFile()
        expect(content).toMatch(new RegExp('\n# The values are per compass slot, for the compasses of the log:\n' +
            '#   Compass 1: COMPASS_DEV_ID 1122353 \\(0x112031\\) RM3100 \\(I2C6 0x20, external\\)\n' +
            '#   Compass 2: COMPASS_DEV_ID2 1245450 \\(0x13010A\\) MMC5983 \\(SPI1 dev 1, internal\\)\n' +
            '#   Compass 3: COMPASS_DEV_ID3 1580553 \\(0x181E09\\) IIS2MDC \\(I2C1 0x1E, external\\)\n' +
            '# Only load them if COMPASS_DEV_IDx on the vehicle are the same'))
        expect(content).not.toMatch(/^COMPASS_DEV_ID/m)
        expect(content).toMatch(new RegExp('\nCOMPASS_PRIO1_ID,1122353\nCOMPASS_PRIO2_ID,1245450\n' +
            'COMPASS_PRIO3_ID,1580553\n'))
        expect(content).toMatch(/\n# Compass 1: error \d\.\d mGauss \(after the fit\), used for yaw\nCOMPASS_USE,1\n/)
        expect(content).toMatch(/\nCOMPASS_USE2,1\n/)
        expect(content).toMatch(/\n# Compass 3: error \d{3}\.\d mGauss \(after the fit\), over 50: not used for yaw\n/)
        expect(content).toMatch(/\nCOMPASS_USE3,0\n$/)
        expect(warnings).toEqual([expect.stringMatching(/^Compass 3: error \d+\.\d mGauss after the fit is over 50, the params file sets COMPASS_USE3 0$/)])
    })

    test('COMPASS_USEx follow the priorities, which are kept if not in slot order', () => {
        // compass 3 has the first priority
        const vm = fitted([4, 4, 300], [devids[2], devids[0], devids[1]])
        expect([0, 1, 2].map(index => vm.priorityNumber(index))).toEqual([2, 3, 1])
        const { content, warnings } = vm.paramsFile()
        expect(content).not.toMatch(/^COMPASS_PRIO/m)
        expect(content).toMatch(/\n# COMPASS_PRIOx_ID not changed, they are not in the slot order of the log\n/)
        expect(content).toMatch(/\nCOMPASS_USE2,1\n.*\nCOMPASS_USE3,1\n.*\nCOMPASS_USE,0\n$/)
        expect(warnings).toContain('COMPASS_PRIOx_ID are not in the slot order of the log, the compasses may be ' +
            'reordered at the next boot: check COMPASS_DEV_IDx before loading')
        expect(warnings).toContain(vm.useWarning(2))
        expect(vm.useWarning(2)).toMatch(/sets COMPASS_USE 0$/)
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
