import { compassDevice, decodeDevId } from '../../../src/tools/deviceid'

function makeDevId (busType, bus, address, devtype) {
    return busType | (bus << 3) | (address << 8) | (devtype << 16)
}

describe('device ID decoding', () => {
    test('bus fields', () => {
        expect(decodeDevId(makeDevId(1, 6, 0x20, 0x11))).toEqual({
            devid: 1122353, busType: 1, busTypeName: 'I2C', bus: 6, address: 0x20, devtype: 0x11
        })
    })

    test('missing or zero IDs', () => {
        for (const devid of [undefined, null, NaN, 0, -1]) {
            expect(decodeDevId(devid)).toBe(null)
            expect(compassDevice(devid)).toBe(null)
        }
    })

    test('compass types and buses', () => {
        const cases = [
            [makeDevId(1, 6, 0x20, 0x11), 'RM3100', 'I2C6 0x20'],
            [makeDevId(1, 0, 0x30, 0x13), 'MMC5983', 'I2C0 0x30'],
            [makeDevId(1, 1, 0x1E, 0x18), 'IIS2MDC', 'I2C1 0x1E'],
            [makeDevId(1, 2, 0x0C, 0x15), 'AK09915', 'I2C2 0x0C'],
            [makeDevId(1, 2, 0x0E, 0x0A), 'IST8310', 'I2C2 0x0E'],
            // SITL's default COMPASS_DEV_ID2, an emulated LSM303D on SPI
            [131874, 'LSM303D', 'SPI4 dev 3'],
            [makeDevId(1, 1, 0x40, 0x30), 'type 0x30', 'I2C1 0x40']
        ]
        for (const [devid, name, bus] of cases) {
            expect(compassDevice(devid)).toMatchObject({ name, bus })
        }
    })

    test('compasses whose device type is not a sensor type', () => {
        // SITL's default COMPASS_DEV_ID, a DroneCAN compass on node 125
        expect(compassDevice(97539)).toMatchObject({ name: 'DroneCAN', bus: 'CAN0 node 125' })
        expect(compassDevice(makeDevId(3, 1, 10, 2))).toMatchObject({ name: 'DroneCAN', bus: 'CAN1 node 10 sensor 1' })
        expect(compassDevice(makeDevId(5, 0, 1, 0))).toMatchObject({ name: 'MSP', bus: 'MSP 1' })
        expect(compassDevice(makeDevId(6, 2, 0, 0))).toMatchObject({ name: 'ExternalAHRS', bus: 'serial 2' })
    })
})
