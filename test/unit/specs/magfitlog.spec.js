import Vue from 'vue'
import fs from 'fs'
import DataflashParser from '../../../src/tools/parsers/JsDataflashParser/parser'
import { DataflashDataExtractor } from '../../../src/tools/dataflashDataExtractor'
import { interpolate } from '../../../src/tools/magfit'

global._COMMIT_ = 'test'
global._BUILDDATE_ = 'test'
const { store } = require('../../../src/components/Globals.js')
const MagFitTool = require('../../../src/components/widgets/MagFitTool.vue').default

// ArduRover 4.7 boat on a Navigator, never armed, rolled and pitched by hand.
// Its calibration is in the wrong slots (slot 1 has the MMC5983 values, slot 2
// the IIS2MDC ones), slot 1 has the wrong orientation and the battery current
// is a constant -133 A with COMPASS_MOTCT 2.
const LOG = 'test/testlogfiles/wilson-boat-2026-12-02.bin'
const DEV_IDS = [1580553, 1245450, 1122353]

function loadLog () {
    const buffer = fs.readFileSync(LOG)
    const parser = new DataflashParser(false)
    const log = console.log
    console.log = () => {}
    try {
        const result = parser.processData(
            buffer.buffer.slice(buffer.byteOffset, buffer.byteOffset + buffer.byteLength),
            ['MSG', 'MODE', 'ATT', 'GPS', 'POS', 'PARM', 'MAG', 'BAT', 'RCOU', 'ARM', 'EV']
        )
        store.messageTypes = result.types
    } finally {
        console.log = log
    }
    store.messages = parser.messages
    store.logType = 'bin'
    store.file = 'wilson-boat-2026-12-02.bin'
    store.params = DataflashDataExtractor.extractParams(parser.messages)
    store.textMessages = DataflashDataExtractor.extractTextMessages(parser.messages)
    store.trajectories = DataflashDataExtractor.extractTrajectory(parser.messages, 'POS')
}

describe('MagFit on a real log with a bad calibration', () => {
    let vm
    beforeAll(() => {
        loadLog()
        Vue.prototype.$eventHub = new Vue()
        vm = new (Vue.extend(MagFitTool))({ propsData: { resizeable: false } })
        vm.computeData()
        for (const index of [0, 1, 2]) {
            vm.runFit(index)
        }
    })

    afterAll(() => {
        store.trajectories = {}
    })

    test('undoes the logged motor compensation from the logged current', () => {
        const bat = store.messages['BAT[0]']
        vm.compassInputs.forEach((input, index) => {
            expect(input.loggedMotor).toBe(true)
            const mag = store.messages[`MAG[${index}]`]
            const current = interpolate(Array.from(bat.time_boot_ms), Array.from(bat.Curr),
                Array.from(mag.time_boot_ms))
            const motor = vm.compassParams[index].motor
            // MAG.MOx = COMPASS_MOTx * current, the current not sampled with the compass
            for (const [k, axis] of ['X', 'Y', 'Z'].entries()) {
                const errors = current.flatMap((amps, i) =>
                    Number.isFinite(amps) ? [mag[`MO${axis}`][i] - motor[k] * amps] : [])
                expect(errors.length).toBeGreaterThan(400)
                expect(Math.sqrt(errors.reduce((sum, e) => sum + e * e, 0) / errors.length)).toBeLessThan(1)
                expect(Math.max(...errors.map(Math.abs))).toBeLessThan(5)
            }
        })
    })

    test('does not fit motor compensation to the bogus current', () => {
        expect(vm.motorFitAllowed).toBe(false)
        expect(vm.currentCheck.reasons).toEqual([
            'negative (median -133.0 A)',
            'the motor output was zero for the whole log',
            '133.0 A with the motors off'
        ])
        expect(vm.fits.every(fit => !fit.fitMotor)).toBe(true)
    })

    test('finds the wrong slot 1 orientation', () => {
        expect(vm.orientationSuggestion(0)).toBe(8)
        expect(vm.orientationSuggestion(1)).toBe(null)
        expect(vm.orientationSuggestion(2)).toBe(null)
        expect(vm.orientationChecks.map(check => check.checked)).toEqual([true, true, true])
        expect(vm.fits.map(fit => fit.rotation)).toEqual([8, null, null])
    })

    test('fits all compasses to near the RM3100 error', () => {
        expect(vm.validIndices).toEqual([0, 1, 2])
        expect(vm.fits.map(fit => fit.fitType)).toEqual(['scale', 'scale', 'scale'])
        const [iis2mdc, mmc5983, rm3100] = vm.errorComparison
        expect(iis2mdc.before).toBeGreaterThan(1000)
        expect(mmc5983.before).toBeGreaterThan(300)
        expect(rm3100.after).toBeLessThan(rm3100.before)
        expect(rm3100.after).toBeLessThan(20)
        expect(iis2mdc.after).toBeLessThan(1.75 * rm3100.after)
        expect(mmc5983.after).toBeLessThan(1.75 * rm3100.after)
        // iron needs more coverage than this log has
        vm.fits.forEach(fit => {
            expect(fit.coverage).toBeLessThan(0.3)
            expect(fit.excitation).toBeGreaterThan(0.05)
            expect(fit.candidates[2].message).toMatch(/^Not enough attitude coverage to fit iron/)
        })
    })

    test('params file is keyed to the logged DEV_IDs with motor compensation off', () => {
        const { content, warnings } = vm.paramsFile()
        const lines = content.split('\n')
        DEV_IDS.forEach((devid, index) => {
            const name = index === 0 ? 'COMPASS_DEV_ID' : `COMPASS_DEV_ID${index + 1}`
            const header = new RegExp(`^# {3}Compass ${index + 1}: ${name} ${devid} `)
            expect(lines).toContainEqual(expect.stringMatching(header))
            expect(lines).toContain(`COMPASS_PRIO${index + 1}_ID,${devid}`)
        })
        expect(lines).toContainEqual(expect.stringMatching(/^# Only load them if COMPASS_DEV_IDx on the vehicle/))
        expect(lines).toContain('COMPASS_MOTCT,0')
        expect(lines).toContainEqual(expect.stringMatching(/^# Motor compensation off: Battery current .* negative/))
        for (const suffix of ['', '2', '3']) {
            for (const axis of ['X', 'Y', 'Z']) {
                expect(lines).toContain(`COMPASS_MOT${suffix}_${axis},0`)
            }
        }
        expect(lines).toContain('COMPASS_ORIENT,8')
        expect(lines.filter(line => /^COMPASS_(ORIENT|EXTERN)/.test(line))).toEqual(['COMPASS_ORIENT,8'])
        expect(lines.filter(line => /^COMPASS_USE/.test(line)))
            .toEqual(['COMPASS_USE,1', 'COMPASS_USE2,1', 'COMPASS_USE3,1'])
        const value = name => Number(lines.find(line => line.startsWith(name + ',')).split(',')[1])
        for (const suffix of ['', '2', '3']) {
            expect(value(`COMPASS_SCALE${suffix}`)).toBeGreaterThan(1)
            expect(value(`COMPASS_SCALE${suffix}`)).toBeLessThan(1.5)
        }
        // the RM3100 scale is valid but unusual
        expect(warnings).toEqual([expect.stringMatching(/^Compass 3: COMPASS_SCALE3 1\.2\d\d is outside the usual/)])
    })
})
