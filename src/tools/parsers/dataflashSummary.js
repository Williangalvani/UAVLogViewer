// Builds a log summary (see logSummary.js) from a dataflash (.bin) log without
// loading it: the file is read in chunks, every message is skipped using its
// FMT size and only the few message types the summary needs are decoded, using
// JsDataflashParser's decoding.
import DataflashParser from './JsDataflashParser/parser'
import { LogSummaryBuilder } from '../logSummary'

const HEAD1 = 0xA3
const HEAD2 = 0x95
const HEADER_SIZE = 3
const FMT_TYPE = 128
const DEFAULT_CHUNK_SIZE = 4 << 20
// Twice the largest message (FMT gives the length in a byte), so a chunk always
// holds at least one whole message
const MIN_CHUNK_SIZE = 512

const DEG_TO_RAD = Math.PI / 180
const GPS_EPOCH_MS = 315964800000
const MS_PER_WEEK = 7 * 24 * 3600 * 1000

// Columns that give a message's instance, and the instance of messages that
// were logged as separate types before instances (GPS2, MAG2, BAT2...)
const INSTANCE_COLUMNS = ['I', 'Inst', 'Instance']
function instanceOf (name, values) {
    for (const column of INSTANCE_COLUMNS) {
        if (values[column] !== undefined) {
            return values[column]
        }
    }
    const suffix = name.match(/(\d)$/)
    return suffix ? Number(suffix[1]) - 1 : 0
}

function timeOf (values) {
    return values.TimeUS !== undefined ? values.TimeUS / 1000 : values.TimeMS
}

function gps (builder, name, values, t, decoder) {
    const fix = values.Status
    builder.gps(instanceOf(name, values), t, {
        fix,
        sats: values.NSats,
        hdop: values.HDop,
        lat: values.Lat * 1e-7,
        lon: values.Lng * 1e-7
    })
    // same validation as JsDataflashParser.extractStartTime
    if (fix >= 3 && values.GWk > 1000 && values.GMS > 0) {
        const unixMs = GPS_EPOCH_MS + values.GWk * MS_PER_WEEK + values.GMS
        const date = new Date(unixMs)
        const leapSeconds = decoder.leapSecondsGPS(date.getUTCFullYear(), date.getUTCMonth() + 1)
        builder.unixTimeAt(t, unixMs - leapSeconds * 1000)
    }
}

function compass (builder, name, values, t) {
    // the names MagFitTool uses for the compass messages
    const compassName = values.I !== undefined ? `${name}[${values.I}]` : name
    builder.compassSample(compassName, t, values.MagX, values.MagY, values.MagZ)
}

function battery (builder, name, values, t) {
    const instance = instanceOf(name, values)
    const batteryName = name === 'BAT' && instance === 0 ? 'BAT.Curr' : `${name}[${instance}].Curr`
    builder.batterySample(batteryName, t, values.Curr)
}

// EV ids
const ARMED = 10
const DISARMED = 11

// Decoded message types: the columns to decode (missing ones are skipped) and
// what to do with them
const HANDLERS = {
    GPS: { columns: ['I', 'Status', 'GMS', 'GWk', 'NSats', 'HDop', 'Lat', 'Lng'], handle: gps },
    GPS2: { columns: ['Status', 'GMS', 'GWk', 'NSats', 'HDop', 'Lat', 'Lng'], handle: gps },
    ATT: {
        columns: ['Roll', 'Pitch', 'Yaw'],
        handle: (builder, name, values, t) => builder.attitudeSample(t, values.Roll * DEG_TO_RAD,
            values.Pitch * DEG_TO_RAD, values.Yaw * DEG_TO_RAD)
    },
    MAG: { columns: ['I', 'MagX', 'MagY', 'MagZ'], handle: compass },
    MAG2: { columns: ['MagX', 'MagY', 'MagZ'], handle: compass },
    MAG3: { columns: ['MagX', 'MagY', 'MagZ'], handle: compass },
    BAT: { columns: ['Inst', 'Instance', 'Curr'], handle: battery },
    BAT2: { columns: ['Curr'], handle: battery },
    MSG: { columns: ['Message'], handle: (builder, name, values) => builder.textMessage(values.Message) },
    VER: { columns: ['FWS'], handle: (builder, name, values) => builder.setFirmware(values.FWS, true) },
    EV: {
        columns: ['Id'],
        handle: (builder, name, values, t) => {
            if (values.Id === ARMED || values.Id === DISARMED) {
                builder.armed(t, values.Id === ARMED)
            }
        }
    },
    ARM: { columns: ['ArmState'], handle: (builder, name, values, t) => builder.armed(t, values.ArmState !== 0) },
    ORGN: {
        columns: ['Type', 'Lat', 'Lng'],
        handle: (builder, name, values) => {
            // type 0 is the EKF origin, 1 the AHRS home
            builder.location(values.Type === 0 ? 'ORGN' : 'home', values.Lat * 1e-7, values.Lng * 1e-7, true)
        }
    },
    POS: {
        columns: ['Lat', 'Lng'],
        handle: (builder, name, values) => builder.location('POS', values.Lat * 1e-7, values.Lng * 1e-7, false)
    }
}

export function isDataflash (bytes) {
    return bytes.length >= 2 && bytes[0] === HEAD1 && bytes[1] === HEAD2
}

// FMT message contents to a format: size of the message body and, for types
// the summary uses, the [column, offset in body, format character] to decode
function makeFormat (decoder, fmt) {
    let size = 0
    const offsets = []
    for (const type of fmt.Format) {
        offsets.push(size)
        size += decoder.get_size_of(type)
    }
    if (!Number.isFinite(size)) {
        return null
    }
    const columns = fmt.Columns.split(',')
    const handler = HANDLERS[fmt.Name]
    let fields = null
    if (handler) {
        fields = []
        for (const column of ['TimeUS', 'TimeMS', ...handler.columns]) {
            const index = columns.indexOf(column)
            if (index !== -1) {
                fields.push([column, offsets[index], fmt.Format.charAt(index)])
            }
        }
    }
    return { name: fmt.Name, size, fields, handle: handler ? handler.handle : null }
}

// reader: { size, read (start, end) } where read resolves to an ArrayBuffer
// with those bytes of the log. Calls onProgress with the fraction read after
// each chunk, and stops (returning null) if isCancelled returns true.
export async function summarizeDataflash (reader, {
    chunkSize = DEFAULT_CHUNK_SIZE, onProgress = null, isCancelled = null, fallbackLocation = null
} = {}) {
    const decoder = new DataflashParser(false)
    const fmtFormat = makeFormat(decoder, {
        Name: 'FMT', Format: decoder.FMT[FMT_TYPE].Format, Columns: decoder.FMT[FMT_TYPE].Columns.join(',')
    })
    const formats = []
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
        decoder.buffer = buffer
        decoder.data = new DataView(buffer)
        const length = bytes.length
        let offset = 0
        while (offset + HEADER_SIZE <= length) {
            if (bytes[offset] !== HEAD1 || bytes[offset + 1] !== HEAD2) {
                offset++
                continue
            }
            const type = bytes[offset + 2]
            const format = type === FMT_TYPE ? fmtFormat : formats[type]
            if (format === undefined) {
                // unknown type, look for the next header after this one, like DfReader
                offset += HEADER_SIZE
                continue
            }
            const body = offset + HEADER_SIZE
            if (body + format.size > length) {
                // incomplete, read it again with the next chunk
                break
            }
            decoder.offset = body
            if (type === FMT_TYPE) {
                const fmt = decoder.FORMAT_TO_STRUCT(decoder.FMT[FMT_TYPE])
                const newFormat = makeFormat(decoder, fmt)
                if (newFormat !== null) {
                    formats[fmt.Type] = newFormat
                }
            } else if (format.fields !== null) {
                const values = {}
                for (const [column, fieldOffset, fieldType] of format.fields) {
                    decoder.offset = body + fieldOffset
                    values[column] = decoder.parse_type(fieldType)
                }
                const t = timeOf(values)
                builder.time(t)
                format.handle(builder, format.name, values, t, decoder)
            }
            offset = body + format.size
        }
        if (end === reader.size) {
            break
        }
        // messages are far smaller than a chunk, so this always moves on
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
