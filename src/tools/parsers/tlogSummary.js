// Builds a log summary (see logSummary.js) from a telemetry log (.tlog)
// without loading it. A tlog is a sequence of 8 byte big endian unix times in
// microseconds, each followed by a MAVLink packet. The file is read in chunks
// and only the packets the summary needs are decoded, with the CRC checked.
import { Buffer } from 'buffer'
import { mavlink20, MAVLink20Processor } from '../../libs/mavlink'
import { LogSummaryBuilder, isFirmwareString } from '../logSummary'

const DEFAULT_CHUNK_SIZE = 4 << 20
// More than twice the largest packet with its timestamp, so a chunk always
// holds at least one whole packet
const MIN_CHUNK_SIZE = 1024
const TIMESTAMP_SIZE = 8
const MAGIC_V1 = 254
const MAGIC_V2 = 253
const V1_OVERHEAD = 8
const V2_OVERHEAD = 12
const V2_SIGNATURE_SIZE = 13
// Times outside of 2000 to 2100 can't be a tlog timestamp, which tells apart
// packet starts from bytes inside a packet
const MIN_TIME_US = 946684800e6
const MAX_TIME_US = 4102444800e6

const MAV_TYPE_GCS = 6
const MAV_AUTOPILOT_INVALID = 8
const MAV_MODE_FLAG_SAFETY_ARMED = 128
const MAV_COMP_ID_AUTOPILOT1 = 1

const VEHICLES = {
    1: 'Plane',
    2: 'Copter',
    3: 'Copter',
    4: 'Heli',
    5: 'Tracker',
    10: 'Rover',
    11: 'Boat',
    12: 'Sub',
    13: 'Copter',
    14: 'Copter',
    15: 'Copter',
    19: 'Plane',
    20: 'Plane',
    21: 'Plane',
    29: 'Copter'
}

function gps (instance) {
    return (builder, m, t) => builder.gps(instance, t, {
        fix: m.fix_type,
        sats: m.satellites_visible === 255 ? NaN : m.satellites_visible,
        hdop: m.eph === 65535 ? NaN : m.eph / 100,
        lat: m.lat * 1e-7,
        lon: m.lon * 1e-7
    })
}

function compass (builder, m, t) {
    builder.compassSample(m._name, t, m.xmag, m.ymag, m.zmag)
}

// Decoded messages and what to do with them, by message id
const HANDLERS = {
    HEARTBEAT: (builder, m, t) => {
        if (m.type === MAV_TYPE_GCS || m.autopilot === MAV_AUTOPILOT_INVALID) {
            return
        }
        builder.setVehicle(VEHICLES[m.type] || null)
        builder.armed(t, (m.base_mode & MAV_MODE_FLAG_SAFETY_ARMED) !== 0)
    },
    STATUSTEXT: (builder, m) => {
        const text = String(m.text).replace(/\0.*$/, '')
        if (isFirmwareString(text)) {
            builder.setFirmware(text)
        }
    },
    GPS_RAW_INT: gps(0),
    GPS2_RAW: gps(1),
    ATTITUDE: (builder, m, t) => builder.attitudeSample(t, m.roll, m.pitch, m.yaw),
    RAW_IMU: compass,
    SCALED_IMU2: compass,
    SCALED_IMU3: compass,
    SYS_STATUS: (builder, m, t) => {
        // centi-amps, -1 if not measured
        builder.batterySample('SYS_STATUS.current_battery', t, m.current_battery < 0 ? NaN : m.current_battery / 100)
    },
    GPS_GLOBAL_ORIGIN: (builder, m) => builder.location(m._name, m.latitude * 1e-7, m.longitude * 1e-7, true),
    HOME_POSITION: (builder, m) => builder.location(m._name, m.latitude * 1e-7, m.longitude * 1e-7, true),
    GLOBAL_POSITION_INT: (builder, m) => builder.location('GLOBAL_POSITION_INT', m.lat * 1e-7, m.lon * 1e-7, false)
}
const HANDLERS_BY_ID = {}
for (const [name, handler] of Object.entries(HANDLERS)) {
    HANDLERS_BY_ID[mavlink20.nameMap[name]] = handler
}

function timestampAt (data, offset) {
    return data.getUint32(offset) * 4294967296 + data.getUint32(offset + 4)
}

// Length and id of the packet starting at offset, null if it doesn't look like one
function packetAt (bytes, offset) {
    const magic = bytes[offset]
    if (magic === MAGIC_V1) {
        return { length: bytes[offset + 1] + V1_OVERHEAD, signature: 0, id: bytes[offset + 5] }
    }
    if (magic === MAGIC_V2) {
        const signed = (bytes[offset + 2] & 1) !== 0
        return {
            length: bytes[offset + 1] + V2_OVERHEAD,
            signature: signed ? V2_SIGNATURE_SIZE : 0,
            id: bytes[offset + 7] | (bytes[offset + 8] << 8) | (bytes[offset + 9] << 16)
        }
    }
    return null
}

// Same interface as summarizeDataflash
export async function summarizeTlog (reader, {
    chunkSize = DEFAULT_CHUNK_SIZE, onProgress = null, isCancelled = null, fallbackLocation = null
} = {}) {
    const processor = new MAVLink20Processor()
    const builder = new LogSummaryBuilder()
    const readSize = Math.max(chunkSize, MIN_CHUNK_SIZE)
    let position = 0
    while (position < reader.size) {
        if (isCancelled && isCancelled()) {
            return null
        }
        const end = Math.min(reader.size, position + readSize)
        const buffer = await reader.read(position, end)
        const bytes = new Uint8Array(buffer)
        const data = new DataView(buffer)
        const length = bytes.length
        let offset = 0
        while (offset + TIMESTAMP_SIZE + V1_OVERHEAD <= length) {
            const timeUs = timestampAt(data, offset)
            const packet = timeUs >= MIN_TIME_US && timeUs <= MAX_TIME_US
                ? packetAt(bytes, offset + TIMESTAMP_SIZE)
                : null
            if (packet === null) {
                offset++
                continue
            }
            const packetEnd = offset + TIMESTAMP_SIZE + packet.length + packet.signature
            if (packetEnd > length) {
                // incomplete, read it again with the next chunk
                break
            }
            const handler = HANDLERS_BY_ID[packet.id]
            if (handler !== undefined) {
                let message
                try {
                    message = processor.decode(Buffer.from(buffer, offset + TIMESTAMP_SIZE, packet.length))
                } catch (e) {
                    // not a packet (or a corrupt one), look for the next
                    offset++
                    continue
                }
                if (message.header.srcComponent === MAV_COMP_ID_AUTOPILOT1) {
                    const t = timeUs / 1000
                    builder.time(t)
                    builder.unixTimeAt(t, t)
                    handler(builder, message, t)
                }
            }
            offset = packetEnd
        }
        if (end === reader.size) {
            break
        }
        position += Math.max(offset, 1)
        if (onProgress) {
            onProgress(position / reader.size)
        }
    }
    if (onProgress) {
        onProgress(1)
    }
    return builder.finish({ fallbackLocation })
}
