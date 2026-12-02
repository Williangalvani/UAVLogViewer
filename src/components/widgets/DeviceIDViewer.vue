<template>
    <div :id="getDivName()"
         v-bind:style='{width:  width + "px", height: height + "px", top: top + "px", left: left + "px" }'>
        <div id='paneContent'>
            <span style="float: right; margin: 3px; cursor: pointer;" @click="close()"> X </span>
            <ul>
                <li v-bind:key="device.param" v-for="device in this.devices">
                    {{device.param}}:
                    <span style="float: right;">
                        {{device.deviceName}}({{device.address | toHex}}) @ {{device.busType}}({{device.bus}})
                    </span>
                </li>
            </ul>
        </div>
    </div>
</template>

<script>
import { store } from '../Globals.js'
import { baseWidget } from './baseWidget'
import {
    AIRSPEED_TYPES, BARO_TYPES, IMU_TYPES, compassDevice, decodeDevId
} from '../../tools/deviceid'

export default {
    name: 'DeviceIDViewer',
    mixins: [baseWidget],
    data () {
        return {
            name: 'DeviceIDViewer',
            state: store,
            width: 300,
            height: 215,
            left: 768,
            top: 0,
            forceRecompute: 0,
            cursorTime: 0,
            devices: []
        }
    },
    methods: {
        update () {
            this.devices = []
            const devids = Object.keys(this.state.params.values).filter(
                param => (param.indexOf('DEVID') !== -1) ||
                param.indexOf('DEV_ID') !== -1 ||
                param.indexOf('_ID') !== -1
            )
            console.log(devids)
            devids.forEach(device => this.decode(device))
        },
        decode (device) {
            const id = decodeDevId(this.state.params.values[device])
            if (id === null) {
                return
            }
            const { busTypeName: busType, bus, address, devtype } = id

            let decodedDevname

            if (device.startsWith('COMPASS')) {
                decodedDevname = compassDevice(id.devid).name
            }
            if (device.startsWith('INS')) {
                decodedDevname = IMU_TYPES[devtype] || 'UNKNOWN'
            }
            if (device.startsWith('GND_BARO')) {
                decodedDevname = BARO_TYPES[devtype] || 'UNKNOWN'
            }
            if (device.startsWith('BARO')) {
                decodedDevname = BARO_TYPES[devtype] || 'UNKNOWN'
            }
            if (device.startsWith('ARSP')) {
                decodedDevname = AIRSPEED_TYPES[devtype] || 'UNKNOWN'
            }
            this.devices.push({
                param: device,
                deviceName: decodedDevname,
                busType: busType,
                bus: bus,
                address: address,
                devtype: devtype
            })
            console.log(`${device}: ${decodedDevname}, ${busType}(${bus}), ${address}, ${devtype}`)
        },
        setup () {
            this.update()
        }
    },

    computed: {
        filteredData () {
            // this seems necessary to force a recomputation
            // eslint-disable-next-line
            let potato = this.forceRecompute
            return this.state.textMessages.filter(key => (key[0] < this.cursorTime))
        }
    },
    filters: {
        toHex: function (value) {
            let hex = Number(value).toString(16)
            if (hex.length < 2) {
                hex = '0' + hex
            }
            return '0x' + hex
        }
    }
}
</script>

<style scoped>
    div #paneDeviceIDViewer {
        min-width: 220px;
        min-height: 150px;
        position: absolute;
        background: rgba(253, 254, 255, 0.856);
        color: #141924;
        font-size: 11px;
        font-weight: 600;
        text-transform: uppercase;
        z-index: 10000;
        box-shadow: 9px 9px 3px -6px rgba(26, 26, 26, 0.699);
        border-radius: 5px;
        user-select: none;
    }

    div #paneDeviceIDViewer::before {
        content: '\25e2';
        color: #ffffff;
        background-color: rgb(38, 53, 71);
        position: absolute;
        bottom: -1px;
        right: 0;
        width: 17px;
        height: 21px;
        padding: 2px 3px;
        border-radius: 10px 0px 1px 0px;
        box-sizing: border-box;
        align-items: center;
        justify-content: center;
        font-size: 10px;
        cursor: se-resize;
    }

     div #paneDeviceIDViewer::after {
        content: '\2725';
        color: #2E3F54;
        position: absolute;
        top: 0;
        left: 0;
        width: 18px;
        height: 17px;
        margin-top: -3px;
        padding: 0px 2px;
        box-sizing: border-box;
        align-items: center;
        justify-content: center;
        font-size: 17px;
         cursor: grab;
    }

    div#paneContent {
        height: 100%;
        overflow: auto;
        -webkit-user-select: none; /* Chrome all / Safari all */
        -moz-user-select: none; /* Firefox all */
        -ms-user-select: none; /* IE 10+ */
        user-select: none;
    }

    div#paneContent ul {
        list-style: none;
        line-height: 22px;
        padding: 16px;
        margin: 0;
    }

</style>
