// Writes synthetic dataflash logs for tests
const HEADER = [0xA3, 0x95]
const FMT_TYPE = 128

const STRING_SIZES = { n: 4, N: 16, Z: 64 }

// [size, write (view, offset, value)] by format character
const WRITERS = {
    b: [1, (v, o, x) => v.setInt8(o, x)],
    B: [1, (v, o, x) => v.setUint8(o, x)],
    M: [1, (v, o, x) => v.setUint8(o, x)],
    h: [2, (v, o, x) => v.setInt16(o, x, true)],
    H: [2, (v, o, x) => v.setUint16(o, x, true)],
    c: [2, (v, o, x) => v.setInt16(o, Math.round(x * 100), true)],
    C: [2, (v, o, x) => v.setUint16(o, Math.round(x * 100), true)],
    i: [4, (v, o, x) => v.setInt32(o, x, true)],
    I: [4, (v, o, x) => v.setUint32(o, x, true)],
    L: [4, (v, o, x) => v.setInt32(o, x, true)],
    e: [4, (v, o, x) => v.setInt32(o, Math.round(x * 100), true)],
    E: [4, (v, o, x) => v.setUint32(o, Math.round(x * 100), true)],
    f: [4, (v, o, x) => v.setFloat32(o, x, true)],
    d: [8, (v, o, x) => v.setFloat64(o, x, true)],
    Q: [8, (v, o, x) => {
        v.setUint32(o, x % 4294967296, true)
        v.setUint32(o + 4, Math.floor(x / 4294967296), true)
    }]
}
for (const [type, size] of Object.entries(STRING_SIZES)) {
    WRITERS[type] = [size, (v, o, x) => {
        for (let i = 0; i < Math.min(size, x.length); i++) {
            v.setUint8(o + i, x.charCodeAt(i))
        }
    }]
}

function sizeOf (format) {
    let size = 0
    for (const type of format) {
        size += WRITERS[type][0]
    }
    return size
}

export class DataflashWriter {
    constructor () {
        this.parts = []
        this.formats = {}
        this.nextType = 129
    }

    // Defines message name with the format characters and comma separated columns
    format (name, format, columns) {
        const type = this.nextType++
        this.formats[name] = { type, format, columns: columns.split(',') }
        this.message(FMT_TYPE, 'BBnNZ', [type, sizeOf(format) + 3, name, format, columns])
        return this
    }

    // values by column name, missing ones are written as 0
    write (name, values) {
        const { type, format, columns } = this.formats[name]
        this.message(type, format, columns.map((column, i) => {
            const value = values[column]
            return value === undefined ? (format[i] in STRING_SIZES ? '' : 0) : value
        }))
        return this
    }

    // Bytes that aren't a message, e.g. corruption
    raw (bytes) {
        this.parts.push(Uint8Array.from(bytes))
        return this
    }

    message (type, format, values) {
        const bytes = new Uint8Array(3 + sizeOf(format))
        const view = new DataView(bytes.buffer)
        bytes.set([...HEADER, type])
        let offset = 3
        for (let i = 0; i < format.length; i++) {
            const [size, write] = WRITERS[format[i]]
            write(view, offset, values[i])
            offset += size
        }
        this.parts.push(bytes)
    }

    toArrayBuffer () {
        const length = this.parts.reduce((sum, part) => sum + part.length, 0)
        const bytes = new Uint8Array(length)
        let offset = 0
        for (const part of this.parts) {
            bytes.set(part, offset)
            offset += part.length
        }
        return bytes.buffer
    }
}

// A summarizeLog reader for an ArrayBuffer
export function bufferReader (buffer) {
    return {
        size: buffer.byteLength,
        read: (start, end) => Promise.resolve(buffer.slice(start, end))
    }
}

// Formats of current ArduPilot logs
export const FORMATS = {
    GPS: ['QBBIHBcLLeffffB', 'TimeUS,I,Status,GMS,GWk,NSats,HDop,Lat,Lng,Alt,Spd,GCrs,VZ,Yaw,U'],
    ATT: ['QffffffB', 'TimeUS,DesRoll,Roll,DesPitch,Pitch,DesYaw,Yaw,AEKF'],
    MAG: ['QBhhhhhhhhhBI', 'TimeUS,I,MagX,MagY,MagZ,OfsX,OfsY,OfsZ,MOX,MOY,MOZ,Health,S'],
    BAT: ['QBfffffcfBBB', 'TimeUS,Inst,Volt,VoltR,Curr,CurrTot,EnrgTot,Temp,Res,RemPct,H,SH'],
    MSG: ['QZ', 'TimeUS,Message'],
    VER: ['QBHBBBBIZH', 'TimeUS,BT,BST,Maj,Min,Pat,FWT,GH,FWS,APJ'],
    EV: ['QB', 'TimeUS,Id'],
    ARM: ['QBIBB', 'TimeUS,ArmState,ArmChecks,Forced,Method'],
    ORGN: ['QBLLe', 'TimeUS,Type,Lat,Lng,Alt'],
    POS: ['QLLfff', 'TimeUS,Lat,Lng,Alt,RelHomeAlt,RelOriginAlt']
}

// Formats of old logs, before messages had instance columns
export const OLD_FORMATS = {
    GPS: ['QBIHBcLLeeEefI', 'TimeUS,Status,GMS,GWk,NSats,HDop,Lat,Lng,RAlt,Alt,Spd,GCrs,VZ,U'],
    GPS2: ['QBIHBcLLeeEefI', 'TimeUS,Status,GMS,GWk,NSats,HDop,Lat,Lng,RAlt,Alt,Spd,GCrs,VZ,U'],
    MAG: ['QhhhhhhhhhB', 'TimeUS,MagX,MagY,MagZ,OfsX,OfsY,OfsZ,MOfsX,MOfsY,MOfsZ,Health'],
    MAG2: ['QhhhhhhhhhB', 'TimeUS,MagX,MagY,MagZ,OfsX,OfsY,OfsZ,MOfsX,MOfsY,MOfsZ,Health'],
    ATT: ['QccccCCCC', 'TimeUS,DesRoll,Roll,DesPitch,Pitch,DesYaw,Yaw,ErrRP,ErrYaw'],
    EV: ['QB', 'TimeUS,Id']
}

export function writerWith (formats) {
    const writer = new DataflashWriter()
    for (const [name, [format, columns]] of Object.entries(formats)) {
        writer.format(name, format, columns)
    }
    return writer
}
