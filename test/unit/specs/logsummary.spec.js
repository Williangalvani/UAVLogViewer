import fs from 'fs'
import path from 'path'
import { expectedFromYaw, fitSuitability } from '../../../src/tools/magfit'
import { earthFieldNED } from '../../../src/mavextra/earthfield'
import { isFirmwareString } from '../../../src/tools/logSummary'
import { summarizeDataflash } from '../../../src/tools/parsers/dataflashSummary'
import { summarizeLog } from '../../../src/tools/parsers/summarizeLog'
import { COLUMNS, FILTERS, formatDuration } from '../../../src/components/logBrowserColumns'
import { bufferReader, FORMATS, OLD_FORMATS, writerWith } from '../dataflashWriter'

const LAT = -35.3632621
const LON = 149.1652374
const DEG = 180 / Math.PI
const GPS_EPOCH_MS = 315964800000
const MS_PER_WEEK = 604800000
const GPS_WEEK = 2300
// GPS - UTC in 2024
const LEAP_MS = 18000

function makeRandom (seed) {
    let state = seed
    return () => {
        state = (state * 1664525 + 1013904223) % 4294967296
        return state / 4294967296
    }
}

// Attitude (radians) and the field a perfect compass would measure, at 10 Hz
function attitudeSweep ({ start, end, maxTilt, seed = 1 }) {
    const random = makeRandom(seed)
    const time = []
    const roll = []
    const pitch = []
    const yaw = []
    for (let t = start; t < end; t += 100) {
        time.push(t)
        roll.push((random() * 2 - 1) * maxTilt / DEG)
        pitch.push((random() * 2 - 1) * maxTilt / DEG)
        yaw.push((random() * 2 - 1) * Math.PI)
    }
    const field = expectedFromYaw(earthFieldNED(LAT, LON), roll, pitch, yaw)
    return { time, roll, pitch, yaw, field }
}

// ATT and compass messages of sample i of the sweep
function writeSample (writer, sweep, i, magName = 'MAG', magValues = { I: 0 }) {
    const TimeUS = sweep.time[i] * 1000
    writer.write('ATT', { TimeUS, Roll: sweep.roll[i] * DEG, Pitch: sweep.pitch[i] * DEG, Yaw: sweep.yaw[i] * DEG })
    const { x, y, z } = sweep.field
    writer.write(magName, { ...magValues, TimeUS, MagX: x[i], MagY: y[i], MagZ: z[i] })
}

function writeSweep (writer, sweep, magName, magValues) {
    sweep.time.forEach((t, i) => writeSample(writer, sweep, i, magName, magValues))
}

// fitSuitability of the sweep as the log stores it (float32 degrees, int16 field)
function expectedSuitability (sweep, current = null) {
    const fromDegrees = values => values.map(v => Math.fround(v * DEG) / DEG)
    return fitSuitability({
        raw: {
            x: sweep.field.x.map(Math.trunc),
            y: sweep.field.y.map(Math.trunc),
            z: sweep.field.z.map(Math.trunc)
        },
        roll: fromDegrees(sweep.roll),
        pitch: fromDegrees(sweep.pitch),
        yaw: fromDegrees(sweep.yaw),
        current,
        earthField: earthFieldNED(LAT, LON),
        maxSamples: 4000
    })
}

function gpsSample (t) {
    if (t < 5000) {
        return { Status: 1, NSats: 3, HDop: 9.99 }
    }
    if (t < 12000) {
        return { Status: 2, NSats: 5, HDop: 3 }
    }
    return {
        Status: t < 50000 ? 3 : 6,
        NSats: Math.min(14, 8 + Math.floor((t - 12000) / 5000)),
        HDop: Math.max(0.7, 2 - (t - 12000) / 40000),
        GWk: GPS_WEEK,
        GMS: 100000000 + t,
        Lat: Math.round(LAT * 1e7),
        Lng: Math.round(LON * 1e7)
    }
}

const FLIGHT_START = 1000
const FLIGHT_END = 101000

function batteryCurrent (t) {
    return 5 + 20 * Math.abs(Math.sin(t / 5000))
}

// A copter flight with two GPSs (the second never gets a fix), a well covered
// attitude sweep and a varying battery current. With corrupt, bytes that
// aren't messages are mixed in.
function flightLog ({ corrupt = false } = {}) {
    const writer = writerWith(FORMATS)
    writer.write('VER', { TimeUS: FLIGHT_START * 1000, FWS: 'ArduCopter V4.6.0 (abcdef12)' })
    writer.write('MSG', { TimeUS: FLIGHT_START * 1000, Message: 'ArduPlane V4.0.0 (not the firmware)' })
    const sweep = attitudeSweep({ start: FLIGHT_START, end: FLIGHT_END, maxTilt: 60 })
    sweep.time.forEach((t, i) => {
        writeSample(writer, sweep, i)
        writer.write('BAT', { TimeUS: t * 1000, Inst: 0, Volt: 16, Curr: batteryCurrent(t) })
        if (t % 200 === 0) {
            writer.write('GPS', { TimeUS: t * 1000, I: 0, ...gpsSample(t) })
            writer.write('GPS', { TimeUS: t * 1000, I: 1, Status: 1, NSats: 2 })
        }
        if (t === 20000) {
            writer.write('EV', { TimeUS: t * 1000, Id: 10 })
            writer.write('ARM', { TimeUS: t * 1000, ArmState: 1 })
        }
        if (t === 80000) {
            writer.write('EV', { TimeUS: t * 1000, Id: 11 })
            writer.write('ARM', { TimeUS: t * 1000, ArmState: 0 })
        }
        if (corrupt && i % 97 === 0) {
            // junk, and a header of a type without a format
            writer.raw([0x00, 0xA3, 0x12, 0xA3, 0x95, 200, 0xA3, 0x07])
        }
    })
    if (corrupt) {
        // a truncated last message
        writer.raw([0xA3, 0x95, writer.formats.ATT.type, 1, 2, 3])
    }
    return { buffer: writer.toArrayBuffer(), sweep }
}

describe('summarizeDataflash', () => {
    const { buffer, sweep } = flightLog()
    let summary

    beforeAll(async () => {
        summary = await summarizeDataflash(bufferReader(buffer))
    })

    it('reads the firmware, vehicle, duration and date', () => {
        expect(summary.firmware).toBe('ArduCopter V4.6.0 (abcdef12)')
        expect(summary.vehicle).toBe('Copter')
        expect(summary.durationMs).toBe(FLIGHT_END - 100 - FLIGHT_START)
        const first3d = 12000
        const unixAt3d = GPS_EPOCH_MS + GPS_WEEK * MS_PER_WEEK + 100000000 + first3d - LEAP_MS
        expect(summary.startDate).toBe(unixAt3d - (first3d - FLIGHT_START))
    })

    it('measures the armed time', () => {
        expect(summary.armed).toEqual({ wasArmed: true, armedMs: 60000 })
    })

    it('summarizes each GPS and the best of them', () => {
        const [first, second] = summary.gps.instances
        expect(summary.gps.instances.length).toBe(2)
        expect(first.bestFix).toBe(6)
        expect(first.timeTo3dFix).toBe(12000 - FLIGHT_START)
        expect(first.maxSats).toBe(14)
        expect(first.bestHdop).toBeCloseTo(0.7, 5)
        expect(second.bestFix).toBe(1)
        expect(second.timeTo3dFix).toBe(null)
        expect(second.typicalSats).toBe(null)
        expect(summary.gps.bestFix).toBe(6)
        expect(summary.gps.timeTo3dFix).toBe(12000 - FLIGHT_START)
        expect(summary.gps.maxSats).toBe(14)
        expect(summary.location.source).toBe('GPS')
        expect(summary.location.lat).toBeCloseTo(LAT, 6)
        expect(summary.location.lon).toBeCloseTo(LON, 6)
    })

    it('checks MAGFit with the same results as fitSuitability on the log data', () => {
        const { compasses, current, error } = summary.magfit
        expect(error).toBe(null)
        const logged = sweep.time.map(t => Math.fround(batteryCurrent(t)))
        expect(current).toEqual({ name: 'BAT.Curr', min: Math.min(...logged), max: Math.max(...logged) })
        expect(compasses.map(c => c.name)).toEqual(['MAG[0]'])
        const expected = expectedSuitability(sweep, logged)
        const compass = compasses[0]
        expect(compass.numSamples).toBe(expected.numSamples)
        expect(compass.coverage).toBe(expected.coverage)
        expect(compass.excitation).toBeCloseTo(expected.excitation, 10)
        expect(compass.blockers).toEqual(expected.blockers)
        expect(compass.motorBlocker).toBe(expected.motorBlocker)
        // a well covered flight allows every fit
        expect(compass.coverage).toBeGreaterThan(0.5)
        expect(compass.blockers).toEqual({ offsets: null, scale: null, iron: null })
        expect(compass.motorBlocker).toBe(null)
    })

    it('gives the same summary for any chunk size and despite corruption', async () => {
        for (const chunkSize of [64, 1000, 4099]) {
            expect(await summarizeDataflash(bufferReader(buffer), { chunkSize })).toEqual(summary)
        }
        const corrupt = flightLog({ corrupt: true }).buffer
        expect(corrupt.byteLength).toBeGreaterThan(buffer.byteLength)
        expect(await summarizeDataflash(bufferReader(corrupt), { chunkSize: 1000 })).toEqual(summary)
    })

    it('reports progress and can be cancelled', async () => {
        const progress = []
        await summarizeDataflash(bufferReader(buffer), { chunkSize: 10000, onProgress: p => progress.push(p) })
        expect(progress.length).toBeGreaterThan(5)
        expect(progress.every((p, i) => i === 0 || p >= progress[i - 1])).toBe(true)
        expect(progress[progress.length - 1]).toBe(1)

        let reads = 0
        const reader = bufferReader(buffer)
        const counting = { size: reader.size, read: (a, b) => { reads++; return reader.read(a, b) } }
        const cancelled = await summarizeDataflash(counting, { chunkSize: 10000, isCancelled: () => reads >= 2 })
        expect(cancelled).toBe(null)
        expect(reads).toBe(2)
    })
})

// A level ROV dive without GPS, with optional EKF origin / position estimate
function subLog ({ origin = false, position = false } = {}) {
    const writer = writerWith(FORMATS)
    writer.write('MSG', { TimeUS: 0, Message: 'ArduSub V4.5.0 (12345678)' })
    const sweep = attitudeSweep({ start: 0, end: 60000, maxTilt: 3, seed: 7 })
    writeSweep(writer, sweep)
    writer.write('EV', { TimeUS: 30000000, Id: 11 })
    if (origin) {
        writer.write('ORGN', { TimeUS: 59000000, Type: 0, Lat: Math.round(LAT * 1e7), Lng: Math.round(LON * 1e7) })
    }
    if (position) {
        writer.write('POS', { TimeUS: 59000000, Lat: 1e7, Lng: 2e7 })
    }
    return { buffer: writer.toArrayBuffer(), sweep }
}

describe('summarizeDataflash without GPS', () => {
    it('summarizes a dive with an EKF origin', async () => {
        const { buffer, sweep } = subLog({ origin: true, position: true })
        const summary = await summarizeDataflash(bufferReader(buffer))
        expect(summary.vehicle).toBe('Sub')
        expect(summary.firmware).toBe('ArduSub V4.5.0 (12345678)')
        expect(summary.startDate).toBe(null)
        expect(summary.gps).toEqual({
            instances: [],
            bestFix: null,
            timeTo3dFix: null,
            maxSats: null,
            typicalSats: null,
            bestHdop: null,
            location: null
        })
        // armed from the start until the disarm
        expect(summary.armed).toEqual({ wasArmed: true, armedMs: 30000 })
        expect(summary.location).toEqual({ lat: LAT, lon: LON, source: 'ORGN' })

        const { compasses, current, error } = summary.magfit
        const expected = expectedSuitability(sweep)
        expect(error).toBe(null)
        expect(current).toBe(null)
        expect(compasses[0].coverage).toBe(expected.coverage)
        expect(compasses[0].blockers).toEqual(expected.blockers)
        expect(compasses[0].blockers.offsets).toBe(null)
        expect(compasses[0].blockers.iron).toMatch(/^Not enough attitude variation to fit iron/)
        expect(compasses[0].motorBlocker).toBe('No battery current data for motor compensation')
    })

    it('uses a position estimate, then the fallback location for the earth field', async () => {
        const withPosition = await summarizeDataflash(bufferReader(subLog({ position: true }).buffer))
        expect(withPosition.location).toEqual({ lat: 1, lon: 2, source: 'POS' })

        const { buffer } = subLog()
        const summary = await summarizeDataflash(bufferReader(buffer))
        expect(summary.location).toBe(null)
        expect(summary.magfit.error).toBe('No location for the earth field')
        expect(summary.magfit.compasses).toEqual([])

        const fallback = await summarizeDataflash(bufferReader(buffer), { fallbackLocation: { lat: LAT, lon: LON } })
        expect(fallback.location.source).toBe('fallback')
        expect(fallback.magfit.compasses[0].coverage).toBe(expectedSuitability(subLog().sweep).coverage)
    })

    it('reports logs without compass or attitude', async () => {
        const noCompass = writerWith(FORMATS)
        noCompass.write('ATT', { TimeUS: 0 }).write('ATT', { TimeUS: 1e6 })
        expect((await summarizeDataflash(bufferReader(noCompass.toArrayBuffer()))).magfit.error)
            .toBe('No compass data')
        const noAttitude = writerWith(FORMATS)
        noAttitude.write('MAG', { TimeUS: 0, MagX: 100 })
        expect((await summarizeDataflash(bufferReader(noAttitude.toArrayBuffer()))).magfit.error)
            .toBe('No attitude data')
    })
})

describe('summarizeDataflash of old logs', () => {
    it('reads instances from message names', async () => {
        const writer = writerWith(OLD_FORMATS)
        const sweep = attitudeSweep({ start: 0, end: 20000, maxTilt: 45 })
        writeSweep(writer, sweep, 'MAG', {})
        writeSweep(writer, sweep, 'MAG2', {})
        for (let t = 0; t < 20000; t += 200) {
            writer.write('GPS', { TimeUS: t * 1000, ...gpsSample(t) })
            writer.write('GPS2', { TimeUS: t * 1000, ...gpsSample(t + 5000) })
        }
        writer.write('EV', { TimeUS: 5000000, Id: 10 })
        const summary = await summarizeDataflash(bufferReader(writer.toArrayBuffer()))
        expect(summary.gps.instances.map(gps => [gps.instance, gps.timeTo3dFix])).toEqual([[0, 12000], [1, 7000]])
        expect(summary.gps.timeTo3dFix).toBe(7000)
        // still armed at the end
        expect(summary.armed).toEqual({ wasArmed: true, armedMs: 19900 - 5000 })
        expect(summary.magfit.compasses.map(c => c.name)).toEqual(['MAG', 'MAG2'])
        expect(summary.magfit.compasses[0].coverage).toBeGreaterThan(0.3)
    })
})

describe('summarizeLog', () => {
    it('summarizes telemetry logs', async () => {
        const file = fs.readFileSync(path.join(__dirname, '../../../src/assets/vtol.tlog'))
        const buffer = file.buffer.slice(file.byteOffset, file.byteOffset + file.byteLength)
        const summary = await summarizeLog(bufferReader(buffer), 'vtol.tlog')
        expect(summary.firmware).toBe('ArduPlane V3.10.0-dev (f2b4e06a)')
        expect(summary.vehicle).toBe('Plane')
        expect(summary.startDate).toBeGreaterThan(Date.UTC(2018, 0, 1))
        expect(summary.durationMs).toBeGreaterThan(60000)
        expect(summary.armed.wasArmed).toBe(true)
        expect(summary.gps.bestFix).toBe(6)
        expect(summary.gps.maxSats).toBe(10)
        expect(summary.location.source).toBe('GPS')
        const { compasses } = summary.magfit
        expect(compasses.map(c => c.name)).toEqual(['RAW_IMU', 'SCALED_IMU2'])
        expect(compasses[0].numSamples).toBeGreaterThan(100)
        expect(compasses[0].coverage).toBeGreaterThan(0)
        expect(compasses[0].blockers.offsets).toBe(null)
        expect(await summarizeLog(bufferReader(buffer), 'vtol.tlog', { chunkSize: 997 })).toEqual(summary)
    })

    it('rejects logs that are not binary dataflash logs', async () => {
        const line = 'FMT, 128, 89, FMT, BBnNZ, Type,Length,Name,Format,Columns\n'
        const text = Uint8Array.from(line, c => c.charCodeAt(0))
        await expect(summarizeLog(bufferReader(text.buffer), 'old.log')).rejects.toThrow('Not a binary dataflash log')
        const summary = await summarizeLog(bufferReader(subLog().buffer), '00000001.BIN')
        expect(summary.vehicle).toBe('Sub')
    })

    it('recognizes firmware strings', () => {
        expect(isFirmwareString('ArduSub V4.5.0 (12345678)')).toBe(true)
        expect(isFirmwareString('APM:Copter V3.3.3 (abcdef)')).toBe(true)
        expect(isFirmwareString('Frame: QUAD')).toBe(false)
    })
})

describe('log browser columns', () => {
    async function row (buffer) {
        const summary = await summarizeDataflash(bufferReader(buffer))
        return { path: 'a/b.bin', file: { size: buffer.byteLength, lastModified: 0 }, summary }
    }

    function cells (row) {
        const result = {}
        for (const column of COLUMNS) {
            result[column.key] = {
                value: column.value(row),
                text: column.text(row),
                tooltip: column.tooltip ? column.tooltip(row) : undefined,
                cellClass: column.cellClass ? column.cellClass(row) : undefined,
                badges: column.badges ? column.badges(row) : undefined
            }
        }
        return result
    }

    it('show a flight that allows every fit', async () => {
        const flight = await row(flightLog().buffer)
        const result = cells(flight)
        expect(result.firmware.text).toBe('ArduCopter V4.6.0')
        expect(result.duration.text).toBe('1m 40s')
        expect(result.armed.text).toBe('1m 00s')
        expect(result.gpsFix.text).toBe('RTK fixed (2 GPS)')
        expect(result.gpsFix.cellClass).toBe('good')
        expect(result.gpsFix.tooltip).toMatch(/^GPS 1: best fix RTK fixed\n {2}3D fix after 11s/)
        expect(result.timeTo3dFix.text).toBe('11s')
        expect(result.sats.text).toBe('14 / 14')
        expect(result.hdop.text).toBe('0.70')
        expect(result.coverage.cellClass).toBe('good')
        expect(result.magfit.badges.map(badge => [badge.text, badge.ok])).toEqual([
            ['offsets', true], ['scale', true], ['iron', true], ['motor', true]
        ])
        expect(result.magfit.value).toBe(4)
        expect(result.current.text).toBe('5.0 - 25.0 A')
        expect(FILTERS.filter(filter => filter.test(flight.summary)).map(filter => filter.key))
            .toEqual(['fix3d', 'iron', 'current', 'armed'])
    })

    it('show logs without GPS or position', async () => {
        const dive = await row(subLog().buffer)
        const result = cells(dive)
        expect(result.date.cellClass).toBe('muted')
        expect(result.gpsFix.text).toBe('no GPS')
        expect(result.gpsFix.tooltip).toBe('No GPS messages in the log')
        expect(result.gpsFix.value).toBe(-1)
        expect(result.timeTo3dFix.value).toBe(null)
        expect(result.coverage.value).toBe(null)
        expect(result.magfit.text).toBe('No location for the earth field')
        expect(result.magfit.badges).toEqual([])
        expect(result.current.text).toBe('none')
        expect(FILTERS.filter(filter => filter.test(dive.summary)).map(filter => filter.key)).toEqual(['armed'])

        const withOrigin = cells(await row(subLog({ origin: true }).buffer))
        expect(withOrigin.magfit.badges.map(badge => badge.ok)).toEqual([true, true, false, false])
        expect(withOrigin.magfit.badges[2].tooltip).toMatch(/^Not enough attitude variation/)
        expect(withOrigin.coverage.tooltip).toMatch(/\(ORGN\)$/)
    })

    it('format durations', () => {
        expect([null, 400, 59400, 61000, 3600000 + 120000].map(formatDuration))
            .toEqual(['', '0s', '59s', '1m 01s', '1h 02m'])
    })
})
