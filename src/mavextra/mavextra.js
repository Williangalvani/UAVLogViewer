/* eslint-disable max-len */
/* eslint-disable camelcase */
import { Matrix3 } from './matrix3'
import { Vector3 } from './vector3'
import { declinationTable, getMagFieldEf, inclinationTable, intensityTable, interpolateTable } from './earthfield'

// eslint-disable-next-line
window.degrees = function (a) {
    return 57.2958 * a
}

window.radians = function (a) {
    return 0.0174533 * a
}

// convert m/s to Km/h
window.kmh = function (mps) {
    return mps * 3.6
}

window.getParam = function (name, default_) {
    if (!(name in window.params)) {
        return default_
    }
    return window.params[name]
}

// calculate barometric altitude
window.altitude = function (SCALED_PRESSURE, groundPressure, groundTemp) {
    if (groundPressure === undefined) {
        if (!('GND_ABS_PRESS' in window.params)) {
            return 0
        }
    }
    groundPressure = window.params.GND_ABS_PRESS
    if (groundTemp === undefined) {
        if ('GND_ABS_PRESS' in window.params) {
            groundTemp = window.params.GND_TEMP
        }
    }
    const scaling = groundPressure / (SCALED_PRESSURE.press_abs * 100.0)
    const temp = groundTemp + 273.15
    return Math.log(scaling) * temp * 29271.267 * 0.001
}

window.altitude2 = function (SCALED_PRESSURE, groundPressure, groundTemp) {
    // calculate barometric altitude'
    if (groundPressure == null) {
        if (window.params.GND_ABS_PRESS === null) {
            return 0
        }
    }
    groundPressure = window.getParam('GND_ABS_PRESS', 1)
    if (groundTemp === null) {
        groundTemp = window.getParam('GND_TEMP', 0)
    }
    const scaling = SCALED_PRESSURE.press_abs * 100.0 / groundPressure
    const temp = groundTemp + 273.15
    return 153.8462 * temp * (1.0 - Math.exp(0.190259 * Math.log(scaling)))
}

window.mag_heading = function (RAW_IMU, ATTITUDE, declination, SENSOR_OFFSETS, ofs) {
    // calculate heading from raw magnetometer
    if (declination === undefined) {
        declination = window.degrees(window.params.COMPASS_DEC)
    }
    let magX = RAW_IMU.xmag || RAW_IMU.MagX
    let magY = RAW_IMU.ymag || RAW_IMU.MagY
    let magZ = RAW_IMU.zmag || RAW_IMU.MagZ
    if (SENSOR_OFFSETS !== undefined && ofs !== undefined) {
        magX += ofs[0] - SENSOR_OFFSETS.mag_ofs_x
        magY += ofs[1] - SENSOR_OFFSETS.mag_ofs_y
        magZ += ofs[2] - SENSOR_OFFSETS.mag_ofs_z
    }

    // go via a DCM matrix to match the APM calculation
    const dcmMatrix = (new Matrix3()).fromEuler(ATTITUDE.roll, ATTITUDE.pitch, ATTITUDE.yaw)
    const cosPitchSqr = 1.0 - (dcmMatrix.e(6) * dcmMatrix.e(6))
    const headY = magY * dcmMatrix.e(8) - magZ * dcmMatrix.e(7)
    const headX = magX * cosPitchSqr - dcmMatrix.e(6) * (magY * dcmMatrix.e(7) + magZ * dcmMatrix.e(8))
    let heading = window.degrees(Math.atan2(-headY, headX)) + declination
    if (heading < -180) {
        heading += 360
    }
    return heading
}

window.mag_heading_df = function (MAG, ATT, declination, SENSOR_OFFSETS, ofs) {
    // calculate heading from raw magnetometer
    if (declination === undefined) {
        declination = window.degrees(window.params.COMPASS_DEC)
    }
    let magX = MAG.MagX
    let magY = MAG.MagY
    let magZ = MAG.MagZ
    if (SENSOR_OFFSETS !== undefined && ofs !== undefined) {
        magX += ofs[0] - SENSOR_OFFSETS.mag_ofs_x
        magY += ofs[1] - SENSOR_OFFSETS.mag_ofs_y
        magZ += ofs[2] - SENSOR_OFFSETS.mag_ofs_z
    }

    // go via a DCM matrix to match the APM calculation
    const dcmMatrix = (new Matrix3()).fromEuler(
        window.radians(ATT.Roll),
        window.radians(ATT.Pitch),
        window.radians(ATT.Yaw)
    )
    const cosPitchSqr = 1.0 - (dcmMatrix.e(6) * dcmMatrix.e(6))
    const headY = magY * dcmMatrix.e(8) - magZ * dcmMatrix.e(7)
    const headX = magX * cosPitchSqr - dcmMatrix.e(6) * (magY * dcmMatrix.e(7) + magZ * dcmMatrix.e(8))
    let heading = window.degrees(Math.atan2(-headY, headX)) + declination
    if (heading < 0) {
        heading += 360
    }
    return heading
}

window.mag_field = function (RAW_IMU, SENSOR_OFFSETS, ofs) {
    // calculate magnetic field strength from raw magnetometer'
    let magX = RAW_IMU.xmag
    let magY = RAW_IMU.ymag
    let magZ = RAW_IMU.zmag
    if (SENSOR_OFFSETS !== undefined) {
        magX += ofs[0] - SENSOR_OFFSETS.mag_ofs_x
        magY += ofs[1] - SENSOR_OFFSETS.mag_ofs_y
        magZ += ofs[2] - SENSOR_OFFSETS.mag_ofs_z
    }
    return Math.sqrt(magX ** 2 + magY ** 2 + magZ ** 2)
}

window.mag_field_df = function (MAG, ofs) {
// calculate magnetic field strength from raw magnetometer (dataflash version)'''
    return Math.sqrt(MAG.MagX ** 2 + MAG.MagY ** 2 + MAG.MagZ ** 2)
}

window.sqrt = Math.sqrt

window.lastLowpass = null
window.lowpass = function (variable, key, factor) {
    if (!isNaN(key)) {
        factor = key
    }
    if (window.lastLowpass === null || isNaN(window.lastLowpass)) {
        window.lastLowpass = variable
    } else {
        window.lastLowpass = factor * window.lastLowpass + (1.0 - factor) * variable
    }
    const ret = window.lastLowpass
    return ret
}

window.lastDelta = {}

window.delta = function (variable, key) {
    let ret = 0
    if (!(key in window.lastDelta)) {
        window.lastDelta[key] = variable
    }
    if (window.lastDelta[key] === null || isNaN(window.lastDelta[key])) {
        window.lastDelta[key] = variable
    } else {
        ret = variable - window.lastDelta[key]
        window.lastDelta[key] = variable
    }
    return ret
}

window.SAMPLING_RES = 10.0
window.SAMPLING_minLat = -90.0
window.SAMPLING_MAX_LAT = 90.0
window.SAMPLING_minLon = -180.0
window.SAMPLING_MAX_LON = 180.0

window.declination_table = declinationTable
window.inclination_table = inclinationTable
window.intensity_table = intensityTable
window.interpolate_table = interpolateTable
window.get_mag_field_ef = getMagFieldEf

window.earth_field = null

window.expected_earth_field = function (GPS) {
    // return expected magnetic field for a location
    if (window.earth_field !== null) {
        return window.earth_field
    }
    let gpsStatus, lat, lon, magEf
    if (GPS.fix_type !== undefined) {
        gpsStatus = GPS.fix_type
        lat = GPS.lat * 1.0e-7
        lon = GPS.lon * 1.0e-7
    } else {
        gpsStatus = GPS.Status
        lat = GPS.Lat
        lon = GPS.Lng
    }
    if (gpsStatus < 3) {
        return new Vector3(0, 0, 0)
    }
    const fieldVar = window.get_mag_field_ef(lat, lon)
    magEf = new Vector3(fieldVar[2] * 1000.0, 0.0, 0.0)
    const R = new Matrix3()
    R.fromEuler(0.0, -window.radians(fieldVar[1]), window.radians(fieldVar[0]))
    magEf = R.times(magEf)
    window.earth_field = magEf
    return window.earth_field
}

window.expected_mag = function (GPS, ATT, rollAdjust = 0, pitchAdjust = 0, yawAdjust = 0) {
    window.expected_earth_field(GPS)
    if (window.earth_field === null) {
        return new Vector3(0, 0, 0)
    }
    let roll, pitch, yaw
    if (ATT.roll !== undefined) {
        roll = window.degrees(ATT.roll) + rollAdjust
        pitch = window.degrees(ATT.pitch) + pitchAdjust
        yaw = window.degrees(ATT.yaw) + yawAdjust
    } else {
        roll = ATT.Roll + rollAdjust
        pitch = ATT.Pitch + pitchAdjust
        yaw = ATT.Yaw + yawAdjust
    }
    const rot = (new Matrix3()).fromEuler(window.radians(roll), window.radians(pitch), window.radians(yaw))
    const field = rot.transposed().times(window.earth_field)
    return field
}

window.abs = Math.abs
