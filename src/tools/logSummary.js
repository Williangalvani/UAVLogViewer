// Summary of a log for the log browser, built from the few messages a scanner
// decodes (see parsers/dataflashSummary.js and parsers/tlogSummary.js) so a log
// can be judged without loading it. Times are in ms, angles in radians and
// fields in mGauss.
import { fitSuitability, interpolate } from './magfit'
import { earthFieldNED } from '../mavextra/earthfield'

// GPS fix types, the same values in dataflash GPS.Status and MAVLink GPS_FIX_TYPE
export const GPS_FIX_NAMES = ['No GPS', 'No fix', '2D', '3D', 'DGPS', 'RTK float', 'RTK fixed', 'Static', 'PPP']
export const GPS_FIX_3D = 3

// Attitude and compass samples closer than this are dropped, which keeps the
// memory and MAGFit cost of logs with fast attitude logging bounded without
// changing the coverage noticeably
const MIN_SAMPLE_INTERVAL = 20

// Same as MagFitTool
const MAX_FIT_SAMPLES = 4000

const FIRMWARE_PATTERN = /^((Ardu|APM:)\w+|Blimp|AntennaTracker|Rover)\s+V?\d/

function median (values) {
    if (values.length === 0) {
        return null
    }
    const sorted = Float64Array.from(values).sort()
    const mid = sorted.length >> 1
    return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2
}

// Without spreading, which overflows the stack on long logs
function finiteRange (values) {
    let min = Infinity
    let max = -Infinity
    for (const v of values) {
        if (Number.isFinite(v)) {
            min = Math.min(min, v)
            max = Math.max(max, v)
        }
    }
    return min <= max ? { min, max } : null
}

function validLocation (lat, lon) {
    return Number.isFinite(lat) && Number.isFinite(lon) && Math.abs(lat) <= 90 && Math.abs(lon) <= 180 &&
        !(lat === 0 && lon === 0)
}

export function isFirmwareString (text) {
    return FIRMWARE_PATTERN.test(text)
}

// "ArduCopter V4.5.7 (2a3dc4b7)" -> "Copter", "APM:Plane V3.9.0" -> "Plane"
function vehicleOf (firmware) {
    const name = firmware.split(/\s/)[0].replace(/^(Ardu|APM:)/, '')
    return name === 'AntennaTracker' ? 'Tracker' : name
}

export class LogSummaryBuilder {
    constructor () {
        this.firstTime = Infinity
        this.lastTime = -Infinity
        this.unixTime = null
        this.firmware = null
        this.firmwareFromVersion = false
        this.vehicle = null
        this.gpsInstances = new Map()
        this.attitude = { time: [], roll: [], pitch: [], yaw: [] }
        this.compasses = new Map()
        this.battery = null
        this.armedChanges = []
        this.locations = {}
    }

    // Every decoded message's time, for the log start and duration
    time (t) {
        if (Number.isFinite(t)) {
            if (t < this.firstTime) {
                this.firstTime = t
            }
            if (t > this.lastTime) {
                this.lastTime = t
            }
        }
    }

    // A known unix time (ms) at log time t, gives the date the log started
    unixTimeAt (t, unixMs) {
        if (this.unixTime === null && Number.isFinite(unixMs)) {
            this.unixTime = { t, unixMs }
        }
    }

    // Firmware version string, e.g. "ArduCopter V4.5.7 (2a3dc4b7)". One from
    // VER replaces any found in text messages.
    setFirmware (text, fromVersion = false) {
        if (!text || (this.firmware !== null && (this.firmwareFromVersion || !fromVersion))) {
            return
        }
        this.firmware = text.trim()
        this.firmwareFromVersion = fromVersion
    }

    textMessage (text) {
        if (this.firmware === null && typeof text === 'string' && isFirmwareString(text)) {
            this.setFirmware(text)
        }
    }

    setVehicle (vehicle) {
        if (this.vehicle === null) {
            this.vehicle = vehicle
        }
    }

    gps (instance, t, { fix, sats, hdop, lat, lon }) {
        let gps = this.gpsInstances.get(instance)
        if (gps === undefined) {
            gps = {
                instance,
                samples: 0,
                fix3dSamples: 0,
                bestFix: 0,
                first3dTime: null,
                maxSats: null,
                sats: [],
                hdop: [],
                location: null
            }
            this.gpsInstances.set(instance, gps)
        }
        gps.samples++
        if (Number.isFinite(fix) && fix > gps.bestFix) {
            gps.bestFix = fix
        }
        if (Number.isFinite(sats) && (gps.maxSats === null || sats > gps.maxSats)) {
            gps.maxSats = sats
        }
        if (!(fix >= GPS_FIX_3D)) {
            return
        }
        // satellites and HDOP are only meaningful with a fix
        gps.fix3dSamples++
        if (gps.first3dTime === null) {
            gps.first3dTime = t
        }
        if (Number.isFinite(sats)) {
            gps.sats.push(sats)
        }
        if (Number.isFinite(hdop)) {
            gps.hdop.push(hdop)
        }
        if (gps.location === null && validLocation(lat, lon)) {
            gps.location = { lat, lon }
        }
    }

    // A position that isn't a GPS fix, used for the earth field if there is no
    // GPS. source is e.g. 'ORGN' (EKF origin) or 'POS' (position estimate),
    // origins are preferred over position estimates.
    location (source, lat, lon, isOrigin) {
        if (!(source in this.locations) && validLocation(lat, lon)) {
            this.locations[source] = { lat, lon, source, isOrigin }
        }
    }

    attitudeSample (t, roll, pitch, yaw) {
        const att = this.attitude
        const n = att.time.length
        if (n > 0 && t - att.time[n - 1] < MIN_SAMPLE_INTERVAL) {
            return
        }
        att.time.push(t)
        att.roll.push(roll)
        att.pitch.push(pitch)
        att.yaw.push(yaw)
    }

    // name is the message name MagFitTool uses for the compass, e.g. MAG[0] or RAW_IMU
    compassSample (name, t, x, y, z) {
        if (x === 0 && y === 0 && z === 0) {
            // not a reading, e.g. RAW_IMU on a vehicle without a compass
            return
        }
        let compass = this.compasses.get(name)
        if (compass === undefined) {
            compass = { name, time: [], x: [], y: [], z: [] }
            this.compasses.set(name, compass)
        }
        const n = compass.time.length
        if (n > 0 && t - compass.time[n - 1] < MIN_SAMPLE_INTERVAL) {
            return
        }
        compass.time.push(t)
        compass.x.push(x)
        compass.y.push(y)
        compass.z.push(z)
    }

    // Battery current in amps (NaN if not measured), only the first battery is
    // kept, as MagFitTool uses it for motor compensation
    batterySample (name, t, current) {
        if (this.battery === null) {
            this.battery = { name, time: [], current: [] }
        }
        if (this.battery.name !== name) {
            return
        }
        this.battery.time.push(t)
        this.battery.current.push(current)
    }

    armed (t, isArmed) {
        const changes = this.armedChanges
        if (changes.length === 0 || changes[changes.length - 1][1] !== isArmed) {
            changes.push([t, isArmed])
        }
    }

    // fallbackLocation ({ lat, lon }) is used for the earth field of logs
    // without any position
    finish ({ fallbackLocation = null } = {}) {
        const hasTime = Number.isFinite(this.firstTime)
        const startTime = hasTime ? this.firstTime : null
        const gps = this.gpsSummary(startTime)
        const location = this.bestLocation(gps, fallbackLocation)
        return {
            durationMs: hasTime ? this.lastTime - this.firstTime : null,
            startDate: this.unixTime && hasTime ? this.unixTime.unixMs - (this.unixTime.t - this.firstTime) : null,
            firmware: this.firmware,
            vehicle: this.firmware ? vehicleOf(this.firmware) : this.vehicle,
            armed: this.armedSummary(),
            gps,
            location,
            magfit: this.magfitSummary(location)
        }
    }

    armedSummary () {
        if (this.armedChanges.length === 0) {
            return { wasArmed: false, armedMs: 0 }
        }
        let armedMs = 0
        // a log that starts with a disarm was armed from its start
        let armedSince = this.armedChanges[0][1] ? null : this.firstTime
        for (const [t, isArmed] of this.armedChanges) {
            if (isArmed) {
                armedSince = t
            } else if (armedSince !== null) {
                armedMs += t - armedSince
                armedSince = null
            }
        }
        if (armedSince !== null) {
            armedMs += this.lastTime - armedSince
        }
        return { wasArmed: true, armedMs }
    }

    gpsSummary (startTime) {
        const instances = [...this.gpsInstances.values()]
            .sort((a, b) => a.instance - b.instance)
            .map(gps => ({
                instance: gps.instance,
                samples: gps.samples,
                bestFix: gps.bestFix,
                timeTo3dFix: gps.first3dTime === null ? null : gps.first3dTime - startTime,
                fix3dFraction: gps.samples > 0 ? gps.fix3dSamples / gps.samples : 0,
                maxSats: gps.maxSats,
                typicalSats: median(gps.sats),
                bestHdop: finiteRange(gps.hdop)?.min ?? null,
                typicalHdop: median(gps.hdop),
                location: gps.location
            }))
        // the instance with the best fix, then the earliest 3D fix
        const primary = instances.slice().sort((a, b) => (b.bestFix - a.bestFix) ||
            ((a.timeTo3dFix ?? Infinity) - (b.timeTo3dFix ?? Infinity)))[0]
        const fixTimes = instances.map(gps => gps.timeTo3dFix).filter(t => t !== null)
        const sats = instances.map(gps => gps.maxSats).filter(Number.isFinite)
        return {
            instances,
            bestFix: primary ? primary.bestFix : null,
            timeTo3dFix: fixTimes.length ? Math.min(...fixTimes) : null,
            maxSats: sats.length ? Math.max(...sats) : null,
            typicalSats: primary ? primary.typicalSats : null,
            bestHdop: primary ? primary.bestHdop : null,
            location: primary ? primary.location : null
        }
    }

    bestLocation (gps, fallbackLocation) {
        const gpsLocation = gps.instances.find(instance => instance.location)
        if (gps.location || gpsLocation) {
            return { ...(gps.location || gpsLocation.location), source: 'GPS' }
        }
        const others = Object.values(this.locations).sort((a, b) => b.isOrigin - a.isOrigin)
        if (others.length > 0) {
            return { lat: others[0].lat, lon: others[0].lon, source: others[0].source }
        }
        if (fallbackLocation && validLocation(fallbackLocation.lat, fallbackLocation.lon)) {
            return { lat: fallbackLocation.lat, lon: fallbackLocation.lon, source: 'fallback' }
        }
        return null
    }

    // Attitude coverage and which MAGFit fits the data allows for each compass,
    // using the same checks as fitCalibration. The logged (calibrated) field
    // stands in for the raw field: with an attitude yaw the binning and checks
    // only depend on the attitude, not on the field values.
    magfitSummary (location) {
        const battery = this.battery
        // like MagFitTool, a battery that never measured a current has none
        const range = battery && battery.current.some(c => Number.isFinite(c) && c !== 0)
            ? finiteRange(battery.current)
            : null
        const current = range ? { name: battery.name, ...range } : null
        const summary = { compasses: [], current, error: null }
        if (this.compasses.size === 0) {
            summary.error = 'No compass data'
            return summary
        }
        if (this.attitude.time.length < 2) {
            summary.error = 'No attitude data'
            return summary
        }
        const earthField = location ? earthFieldNED(location.lat, location.lon) : null
        if (!earthField) {
            summary.error = 'No location for the earth field'
            return summary
        }
        const att = this.attitude
        for (const compass of this.compasses.values()) {
            const time = compass.time
            const suitability = fitSuitability({
                raw: compass,
                roll: interpolate(att.time, att.roll, time, 2 * Math.PI),
                pitch: interpolate(att.time, att.pitch, time),
                yaw: interpolate(att.time, att.yaw, time, 2 * Math.PI),
                current: current ? interpolate(battery.time, battery.current, time) : null,
                earthField,
                maxSamples: MAX_FIT_SAMPLES
            })
            summary.compasses.push({ name: compass.name, ...suitability })
        }
        return summary
    }
}
