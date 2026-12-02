// Decoding of ArduPilot device IDs (COMPASS_DEV_ID, INS_ACC_ID, BARO1_DEVID...),
// see AP_HAL::Device::DeviceStructure: bus type (3 bits), bus (5 bits),
// address (8 bits) and device type (8 bits)

// AP_HAL::Device::BusType
export const BUS_TYPES = {
    1: 'I2C',
    2: 'SPI',
    3: 'UAVCAN',
    4: 'SITL',
    5: 'MSP',
    6: 'SERIAL',
    7: 'WSPI'
}

const BUS_TYPE_I2C = 1
const BUS_TYPE_SPI = 2
const BUS_TYPE_UAVCAN = 3
const BUS_TYPE_SITL = 4
const BUS_TYPE_MSP = 5
const BUS_TYPE_SERIAL = 6

// AP_Compass_Backend::DevTypes
export const COMPASS_TYPES = {
    0x01: 'HMC5883_OLD',
    0x02: 'LSM303D',
    0x04: 'AK8963',
    0x05: 'BMM150',
    0x06: 'LSM9DS1',
    0x07: 'HMC5883',
    0x08: 'LIS3MDL',
    0x09: 'AK09916',
    0x0A: 'IST8310',
    0x0B: 'ICM20948',
    0x0C: 'MMC3416',
    0x0D: 'QMC5883L',
    0x0E: 'MAG3110',
    0x0F: 'SITL',
    0x10: 'IST8308',
    0x11: 'RM3100',
    0x12: 'RM3100_2',
    0x13: 'MMC5983',
    0x14: 'AK09918',
    0x15: 'AK09915',
    0x16: 'QMC5883P',
    0x17: 'BMM350',
    0x18: 'IIS2MDC',
    0x1A: 'AF9838',
    0x1B: 'AK09940A'
}

export const IMU_TYPES = {
    0x09: 'BMI160',
    0x10: 'L3G4200D',
    0x11: 'ACC_LSM303D',
    0x12: 'ACC_BMA180',
    0x13: 'ACC_MPU6000',
    0x16: 'ACC_MPU9250',
    0x17: 'ACC_IIS328DQ',
    0x18: 'ACC_LSM9DS1',
    0x21: 'GYR_MPU6000',
    0x22: 'GYR_L3GD20',
    0x24: 'GYR_MPU9250',
    0x25: 'GYR_I3G4250D',
    0x26: 'GYR_LSM9DS1',
    0x27: 'INS_ICM20789',
    0x28: 'INS_ICM20689',
    0x29: 'INS_BMI055',
    0x2A: 'SITL',
    0x2B: 'INS_BMI088',
    0x2C: 'INS_ICM20948',
    0x2D: 'INS_ICM20648',
    0x2E: 'INS_ICM20649',
    0x2F: 'INS_ICM20602',
    0x30: 'INS_ICM20601',
    0x31: 'INS_ADIS1647x',
    0x32: 'INS_SERIAL',
    0x33: 'INS_ICM40609',
    0x34: 'INS_ICM42688',
    0x35: 'INS_ICM42605'
}

export const BARO_TYPES = {
    0x01: 'BARO_SITL',
    0x02: 'BARO_BMP085',
    0x03: 'BARO_BMP280',
    0x04: 'BARO_BMP388',
    0x05: 'BARO_DPS280',
    0x06: 'BARO_DPS310',
    0x07: 'BARO_FBM320',
    0x08: 'BARO_ICM20789',
    0x09: 'BARO_KELLERLD',
    0x0A: 'BARO_LPS2XH',
    0x0B: 'BARO_MS5611',
    0x0C: 'BARO_SPL06',
    0x0D: 'BARO_UAVCAN'
}

export const AIRSPEED_TYPES = {
    0x01: 'AIRSPEED_SITL',
    0x02: 'AIRSPEED_MS4525',
    0x03: 'AIRSPEED_MS5525',
    0x04: 'AIRSPEED_DLVR',
    0x05: 'AIRSPEED_MSP',
    0x06: 'AIRSPEED_SDP3X',
    0x07: 'AIRSPEED_UAVCAN',
    0x08: 'AIRSPEED_ANALOG',
    0x09: 'AIRSPEED_NMEA',
    0x0A: 'AIRSPEED_ASP5033'
}

function hex (value) {
    return '0x' + value.toString(16).toUpperCase().padStart(2, '0')
}

// null for a missing or zero (no device) ID
export function decodeDevId (devid) {
    if (!Number.isFinite(devid) || devid <= 0) {
        return null
    }
    const busType = devid & 0x07
    return {
        devid,
        busType,
        busTypeName: BUS_TYPES[busType] || 'UNKNOWN',
        bus: (devid >> 3) & 0x1F,
        address: (devid >> 8) & 0xFF,
        devtype: (devid >> 16) & 0xFF
    }
}

// Compass name and bus description, e.g. { name: 'RM3100', bus: 'I2C1 0x20' },
// null for a missing or zero ID
export function compassDevice (devid) {
    const id = decodeDevId(devid)
    if (id === null) {
        return null
    }
    const typeName = COMPASS_TYPES[id.devtype] || `type ${hex(id.devtype)}`
    switch (id.busType) {
    case BUS_TYPE_I2C:
        return { ...id, name: typeName, bus: `I2C${id.bus} ${hex(id.address)}` }
    case BUS_TYPE_SPI:
        return { ...id, name: typeName, bus: `SPI${id.bus} dev ${id.address}` }
    case BUS_TYPE_UAVCAN:
        // DroneCAN compasses use the sensor id + 1 as device type
        return {
            ...id,
            name: 'DroneCAN',
            bus: `CAN${id.bus} node ${id.address}` + (id.devtype > 1 ? ` sensor ${id.devtype - 1}` : '')
        }
    case BUS_TYPE_SITL:
        return { ...id, name: COMPASS_TYPES[id.devtype] || 'SITL', bus: 'SITL' }
    case BUS_TYPE_MSP:
        return { ...id, name: 'MSP', bus: `MSP ${id.address}` }
    case BUS_TYPE_SERIAL:
        return { ...id, name: 'ExternalAHRS', bus: `serial ${id.bus}` }
    default:
        return { ...id, name: typeName, bus: `${id.busTypeName} bus ${id.bus} ${hex(id.address)}` }
    }
}
