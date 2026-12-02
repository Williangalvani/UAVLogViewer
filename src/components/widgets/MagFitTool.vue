<template>
    <div :id="getDivName()" v-bind:style="paneStyle">
        <div class="header">
          <h5>Mag Fit Tool</h5>
          <span class="close-btn" @click="close()" title="Close">&times;</span>
        </div>
        <div id='paneContent'>
            <div class="section">
              <h6>Location</h6>
            <table>
              <tr v-if="GpsPosition" >
                <td>Lat</td><td>
                  <input type="text" disabled readonly v-model="GpsPosition.lat" size="10"/></td>
              </tr>
              <tr v-if="GpsPosition" >
                <td>Lon</td><td>
                  <input type="text" disabled readonly v-model="GpsPosition.lon" size="10"/></td>
              </tr>
              <tr v-if="!GpsPosition">
                <td>Lat</td><td>
                  <input type="text" v-model="userLat" size="10"/></td>
              </tr>
              <tr v-if="!GpsPosition">
                <td>Lon</td><td>
                  <input type="text" v-model="userLon" size="10"/></td>
              </tr>
              <tr v-if="!GpsPosition">
                <td></td><td>
                  <button @click="getLocationFromIp()" :disabled="fetchingLocation">
                    {{ fetchingLocation ? 'Locating...' : 'Get from IP' }}
                  </button></td>
              </tr>
              <tr v-if="!GpsPosition && locationError">
                <td></td><td style="color: #b00;">{{ locationError }}</td>
              </tr>
              <tr v-if="!positionValid">
                <td></td><td class="hint">Enter lat/lon to enable fitting</td>
              </tr>
              <tr>
                <td>Earth Field</td><td>{{ printEarthField }}</td>
              </tr>
            </table>
            </div>
            <div class="section">
              <h6>Fit settings</h6>
              <table>
                <tr>
                  <td>Fit</td>
                  <td>
                    <select v-model="fitType">
                      <option v-for="(label, key) in fitTypes" :key="key" :value="key">{{ label }}</option>
                    </select>
                  </td>
                </tr>
                <tr>
                  <td>Motor comp</td>
                  <td>
                    <label :title="currentSource ? currentWarning || '' : 'The log has no battery current'">
                      <input type="checkbox" v-model="fitMotor" :disabled="!motorFitAllowed">
                      {{ !currentSource ? 'no battery current in log'
                        : currentWarning ? currentSource.name + ' looks wrong, not fitted'
                          : 'fit from ' + currentSource.name }}
                    </label>
                  </td>
                </tr>
                <tr>
                  <td>Orientation</td>
                  <td>
                    <label title="Fit compasses whose orientation looks wrong with the suggested one, which the params
file then sets. Otherwise fit with the logged orientation.">
                      <input type="checkbox" v-model="useSuggestedOrientation">
                      fit with suggested orientations
                    </label>
                  </td>
                </tr>
                <tr>
                  <td>Expected yaw</td>
                  <td>
                    <select v-model="yawSource"
                            title="Compass: heading of the calibrated field (independent of the EKF).
Attitude: logged EKF yaw, which was itself estimated using the compass.">
                      <option v-for="(label, key) in yawSources" :key="key" :value="key">{{ label }}</option>
                    </select>
                  </td>
                </tr>
              </table>
            </div>
            <div class="section">
              <h6>Compasses (existing calibration)</h6>
              <table v-if="compassInputs.length" class="results">
                  <tr>
                      <th>Compass</th>
                      <th class="device" title="Sensor type and bus decoded from COMPASS_DEV_IDx">Device</th>
                      <th>Message</th>
                      <th>ofsx</th>
                      <th>ofsy</th>
                      <th>ofsz</th>
                      <th>scale</th>
                      <th title="Sensor rotation: COMPASS_ORIENTx for an external compass, an internal compass is
rotated with the board by AHRS_ORIENTATION. Orientations are checked when fitting, internal ones need stronger
evidence to be reported as wrong.">orient</th>
                      <th title="Fraction of all vehicle orientations (including upside down) present in the log,
greater than 30% is good and is needed to fit iron. Samples are weighted so every orientation counts the
same.">coverage</th>
                      <th title="RMS difference between the logged field and the expected earth field,
weighted by orientation">
                        error (mGauss)</th>
                      <th colspan="3"></th>
                  </tr>
                  <tr :key="'param' + index" v-for="(params, index) in compassParams">
                    <td>{{ index + 1 }}</td>
                    <td class="device" :title="compassDeviceTitle(index)">
                      <template v-if="compassDeviceDetails(index).length">
                        {{ compassDeviceDetails(index)[0] }}
                        <span class="device-bus">{{ compassDeviceDetails(index)[1] }}</span>
                      </template>
                      <template v-else>--</template>
                    </td>
                    <td>{{ compassMessageNames[index] }}</td>
                    <td>{{ params.offsets[0].toFixed(1) }}</td>
                    <td>{{ params.offsets[1].toFixed(1) }}</td>
                    <td>{{ params.offsets[2].toFixed(1) }}</td>
                    <td>{{ formatScale(params.scale) }}</td>
                    <td :class="{ 'out-of-range': orientationSuggestion(index) !== null }"
                        :title="orientationTitle(index)">{{ orientationLabel(index) }}</td>
                    <td>{{ formatCoverage(compassCoverage[index]) }}</td>
                    <td>{{ formatError(preErrors[index]) }}</td>
                    <td class="actions">
                      <button :disabled="processing || !positionValid"
                              :title="positionValid ? '' : 'Enter a latitude and longitude first'"
                              v-on:click="fitCompass(index)">
                        <i v-if="processing && processingInstance === index" class="fas fa-spinner fa-spin"></i>
                        <span v-else>Fit</span>
                      </button>
                    </td>
                    <td class="actions">
                      <button @click="plotOldRaw(index)">Plot Raw</button>
                    </td>
                    <td class="actions">
                      <button @click="plotOldHeading(index)">Plot Heading</button>
                    </td>
                  </tr>
              </table>
              <i v-else class="fas fa-spinner fa-spin">
              </i>
              <ul class="notes warnings" v-if="orientationWarnings.length">
                <li v-for="warning in orientationWarnings" :key="warning">{{ warning }}</li>
              </ul>
              <ul class="notes" v-if="calibrationNotes.length">
                <li v-for="note in calibrationNotes" :key="note">{{ note }}</li>
              </ul>
              <div class="section-footer" v-if="compassInputs.length > 1">
                <button :disabled="processing || !positionValid" @click="fitAll()">Fit all</button>
              </div>
            </div>
            <div class="section" v-if="compassMessageNames.length >= 2">
              <h6>Consistency</h6>
              <div style="margin-bottom: 6px;">
                Compare
                <select v-model.number="diffCompassA">
                  <option v-for="(name, index) in compassMessageNames" :key="'a' + index" :value="index">
                    {{ compassLabel(index) }}
                  </option>
                </select>
                vs
                <select v-model.number="diffCompassB">
                  <option v-for="(name, index) in compassMessageNames" :key="'b' + index" :value="index">
                    {{ compassLabel(index) }}
                  </option>
                </select>
              </div>
              <button :disabled="diffCompassA === diffCompassB"
                      @click="plotOldHeadingDiff(diffCompassA, diffCompassB)">Plot heading diff (raw)</button>
              <button v-if="isFitted(diffCompassA) && isFitted(diffCompassB)"
                      :disabled="diffCompassA === diffCompassB"
                      @click="plotNewHeadingDiff(diffCompassA, diffCompassB)">Plot heading diff (fitted)</button>
            </div>
            <div class="section" v-if="residualPlot">
              <h6>Field error, {{ compassLabel(residualInstance) }}</h6>
              <svg class="residual-chart" :width="chartWidth" :height="chartHeight">
                <polyline :points="residualPlot.before" fill="none" stroke="#9aa3ad" stroke-width="1"/>
                <polyline :points="residualPlot.after" fill="none" stroke="#1a7f37" stroke-width="1.2"/>
              </svg>
              <div class="chart-caption">
                <span class="legend-before">existing</span> vs <span class="legend-after">fitted</span>
                &middot; 0 to {{ residualPlot.max.toFixed(0) }} mGauss over {{ residualPlot.duration.toFixed(0) }} s
              </div>
            </div>
            <div class="section" v-if="fittedIndices.length > 0 || fitFailures.length > 0 || processing">
              <h6>New calibration</h6>
              <table class="results" v-if="fittedIndices.length">
                  <tr>
                      <th>Param</th>
                      <th v-for="index in fittedIndices" :key="'head' + index">
                        Compass {{ index + 1 }}
                        <span v-if="!fits[index].valid" class="invalid-fit"
                              title="Parameters out of range, this fit can't be downloaded">(invalid)</span>
                        <div v-if="compassDeviceLabel(index)" class="device-bus"
                             :title="compassDeviceTitle(index)">{{ compassDeviceLabel(index) }}</div>
                      </th>
                  </tr>
                  <tr>
                    <td>Fit</td>
                    <td v-for="index in fittedIndices" :key="'type' + index" :title="fitTitle(fits[index])">
                      {{ fitDescription(fits[index]) }}
                    </td>
                  </tr>
                  <tr v-for="row in paramRows" :key="row.key">
                    <td>{{ row.key }}</td>
                    <td v-for="index in fittedIndices" :key="row.key + index"
                        :class="{ 'out-of-range': outOfRange(index, row.key) }"
                        :title="rangeTitle(index, row.key)">
                      {{ row.value(fits[index].cal).toFixed(row.digits) }}
                    </td>
                  </tr>
                  <tr>
                    <td title="RMS corrected vs expected field (selected yaw source, weighted by orientation),
existing vs new">
                      error (mGauss)</td>
                    <td v-for="index in fittedIndices" :key="'error' + index" :class="fitnessClass(index)">
                      {{ formatComparison(index) }}
                    </td>
                  </tr>
                  <tr>
                    <td>samples / passes</td>
                    <td v-for="index in fittedIndices" :key="'samples' + index"
                        :title="fits[index].converged ? '' : 'Stopped before converging'">
                      {{ fits[index].numSamples }} / {{ fits[index].iterations }}{{ fits[index].converged ? '' : '*' }}
                    </td>
                  </tr>
                  <tr>
                    <td></td>
                    <td v-for="index in fittedIndices" :key="'actions' + index" class="actions">
                      <button @click="plotRaw(index)">Plot Raw</button>
                      <button @click="plotNewHeading(index)">Plot Heading</button>
                      <button @click="residualInstance = index">Error</button>
                    </td>
                  </tr>
              </table>
              <ul class="notes warnings" v-if="fitFailures.length || invalidFits.length || fitWarnings.length">
                <li v-for="message in fitFailures" :key="message">{{ message }}</li>
                <li v-for="message in invalidFits" :key="message">{{ message }}</li>
                <li v-for="warning in fitWarnings" :key="warning">{{ warning }}</li>
              </ul>
              <div class="section-footer">
                <span v-if="processing"><i class="fas fa-spinner fa-spin"></i> Fitting...</span>
                <button v-else-if="validIndices.length" @click="downloadParams()">Download Params file</button>
                <span v-else-if="fittedIndices.length" class="invalid-fit">No valid fit to download</span>
              </div>
          </div>
        </div>
    </div>
</template>

<script>
import { store } from '../Globals.js'
import { baseWidget } from './baseWidget'
import { earthFieldNED } from '../../mavextra/earthfield'
import { saveAs } from 'file-saver'
import {
    AUTO_FIT_IMPROVEMENT,
    FIT_TYPES,
    INTERNAL_ORIENTATION_COST_RATIO,
    MOT_COMP_CURRENT,
    ORIENTATION_COST_RATIO,
    PARAM_RANGES,
    YAW_SOURCES,
    applyCalibration,
    assessCurrent,
    binWeights,
    calibrationError,
    checkOrientation,
    fieldBins,
    fitCalibration,
    interpolate,
    removeCalibration,
    reorientField,
    rotationName,
    scaleValid,
    weightedRms
} from '../../tools/magfit'
import { compassDevice } from '../../tools/deviceid'

// Candidate compass message keys, in priority order. Covers tlogs (RAW_IMU,
// SCALED_IMU*), modern dataflash instanced messages (MAG[0..2]) and older
// dataflash logs (MAG, MAG2, MAG3). compassData and compassMessageNames are
// both derived from this list so their indices stay aligned.
const COMPASS_MESSAGE_CANDIDATES = [
    'RAW_IMU', 'SCALED_IMU2', 'SCALED_IMU3',
    'MAG[0]', 'MAG[1]', 'MAG[2]',
    'MAG', 'MAG2', 'MAG3'
]

const AXES = ['X', 'Y', 'Z']

// COMPASS_EXTERNx value making the firmware treat a compass as external
const FORCED_EXTERNAL = 2

// Numbers of the COMPASS_PRIOx_ID and COMPASS_USEx priorities
const PRIORITY_NUMBERS = [1, 2, 3]

// A compass is not used for yaw if its error (after the fit) is over both of
// these: in mGauss (about 5 degrees of heading at 550 mGauss) and relative to
// the best fitted compass
const MAX_GOOD_ERROR = 50
const MAX_ERROR_RATIO = 2.5

const range = (first, last) => Array.from({ length: last - first + 1 }, (v, i) => first + i)

// SERVOn_FUNCTION values of outputs driving a motor: throttle, throttle
// left/right, motors 1 to 32
const THROTTLE_SERVO_FUNCTION = 70
const THROTTLE_LR_SERVO_FUNCTIONS = new Set([73, 74])
const MOTOR_SERVO_FUNCTIONS = new Set([
    THROTTLE_SERVO_FUNCTION, ...THROTTLE_LR_SERVO_FUNCTIONS, ...range(33, 40), ...range(82, 85), ...range(160, 179)
])

// Rows of the new calibration table, in param file order
const PARAM_ROWS = [
    ...AXES.map((axis, i) => ({ key: `OFS_${axis}`, value: cal => cal.offsets[i], digits: 2 })),
    ...AXES.map((axis, i) => ({ key: `DIA_${axis}`, value: cal => cal.diagonals[i], digits: 4 })),
    ...AXES.map((axis, i) => ({ key: `ODI_${axis}`, value: cal => cal.offDiagonals[i], digits: 4 })),
    { key: 'SCALE', value: cal => cal.scale, digits: 4 },
    ...AXES.map((axis, i) => ({ key: `MOT_${axis}`, value: cal => cal.motor[i], digits: 3 }))
]

// The pane sizes to its content but is capped to the window from its current
// position. The floor keeps it usable when dragged close to the window edge.
const PANE_EDGE_MARGIN = 8
const PANE_MIN_HEIGHT = 200
const PANE_MIN_WIDTH = 300

function formatParamValue (value) {
    return parseFloat(value.toFixed(6)).toString()
}

export default {
    name: 'MagFitTool',
    mixins: [baseWidget],
    data () {
        return {
            name: 'MagFitTool',
            state: store,
            width: 580,
            height: 680,
            left: 432,
            top: 12,
            maxFitSamples: 4000,
            compassData: [],
            compassMessageNames: [],
            attitude: null,
            currentSource: null,
            throttleSource: null,
            armedSource: null,
            fitTypes: FIT_TYPES,
            yawSources: YAW_SOURCES,
            paramRows: PARAM_ROWS,
            fitType: 'auto',
            fitMotor: false,
            useSuggestedOrientation: true,
            yawSource: 'mag',
            fits: [],
            orientationChecks: [],
            residualInstance: null,
            processing: false,
            processingInstance: null,
            chartWidth: 360,
            chartHeight: 90,
            userLat: 0,
            userLon: 0,
            fetchingLocation: false,
            locationError: null,
            diffCompassA: 0,
            diffCompassB: 1
        }
    },
    methods: {
        fullParamName (key, compassNumber) {
            // key is a param suffix such as OFS_X or SCALE
            if (key === 'SCALE') {
                return this.paramName('SCALE', compassNumber)
            }
            const [base, axis] = key.split('_')
            return `${this.paramName(base, compassNumber)}_${axis}`
        },
        downloadParams () {
            const { content, warnings } = this.paramsFile()
            if (warnings.length > 0 &&
                !window.confirm(`Warning:\n${warnings.join('\n')}\n\nSave parameters anyway?`)) {
                return
            }
            const fileName = `${this.state.file}.params`
            const file = new File([content], `${fileName}-compassfit.txt`, { type: 'text/plain' })
            saveAs(file)
        },
        paramsFile () {
            // params file content for the valid fits and the warnings to confirm before saving
            const lines = []
            const warnings = [...this.fitWarnings]
            for (const index of this.validIndices) {
                const suggestion = this.orientationSuggestion(index)
                if (suggestion !== null && this.fits[index].rotation !== suggestion) {
                    warnings.push(`Compass ${index + 1} orientation looks wrong (should it be ` +
                        `${rotationName(suggestion)}?), its fit is for the logged orientation`)
                }
            }
            for (const index of this.fittedIndices) {
                if (!this.fits[index].valid) {
                    warnings.push(`Compass ${index + 1} is not included, its fit is invalid`)
                }
            }
            let motorFitted = false
            for (const index of this.validIndices) {
                const fit = this.fits[index]
                const compassNumber = index + 1
                const source = [this.compassMessageNames[index], ...this.compassDeviceDetails(index)].join(', ')
                lines.push(`# Compass ${compassNumber} (${source}): ` +
                    `${this.fitDescription(fit)}, error ${this.formatComparison(index)} mGauss`)
                if (fit.rotation !== null) {
                    const params = this.orientationParams(compassNumber)
                    lines.push(`# Orientation ${rotationName(params.rotation)} (${params.rotationParam}) looks ` +
                        `wrong, fitted with ${rotationName(fit.rotation)}`)
                    for (const [name, value] of this.orientationRemedy(index, fit.rotation)) {
                        lines.push(`${name},${value}`)
                    }
                }
                for (const row of PARAM_ROWS) {
                    lines.push(`${this.fullParamName(row.key, compassNumber)},${formatParamValue(row.value(fit.cal))}`)
                }
                motorFitted = motorFitted || fit.fitMotor
            }

            // Motor compensation type is shared by all compasses
            const motorCompType = motorFitted ? MOT_COMP_CURRENT : 0
            const oldMotorCompType = this.parameters.COMPASS_MOTCT || 0
            if (this.currentWarning) {
                lines.push(`# Motor compensation off: ${this.currentWarning}`)
                this.compassParams.forEach((params, index) => {
                    if (!this.isValidFit(index) && params.motor.some(v => v !== 0)) {
                        for (const axis of AXES) {
                            lines.push(`${this.fullParamName(`MOT_${axis}`, index + 1)},0`)
                        }
                        if (motorCompType !== oldMotorCompType) {
                            warnings.push(`Compass ${index + 1} was not fitted and its motor compensation is ` +
                                'turned off, which changes its field: fit it too')
                        }
                    }
                })
            }
            lines.push(`COMPASS_MOTCT,${motorCompType}`)
            if (oldMotorCompType !== motorCompType && !this.currentWarning) {
                this.compassParams.forEach((params, index) => {
                    if (!this.isValidFit(index) && params.motor.some(v => v !== 0)) {
                        warnings.push(`COMPASS_MOTCT changes from ${oldMotorCompType} to ${motorCompType}, ` +
                            `but compass ${index + 1} was not fitted and has non-zero MOT params`)
                    }
                })
            }
            if (this.parameters.COMPASS_PMOT_EN && this.isValidFit(0)) {
                // per-motor compensation replaces COMPASS_MOT on the first compass
                lines.push('COMPASS_PMOT_EN,0')
            }
            lines.push(...this.priorityLines(warnings), ...this.useLines())

            const header = [
                `# Compass-fit params from file: ${this.state.file}`,
                `# Date: ${new Date()}`,
                `# Expected field yaw source: ${YAW_SOURCES[this.yawSource]}`,
                '# The values are per compass slot, for the compasses of the log:',
                ...this.compassData.map((message, index) => {
                    const device = this.compassDeviceLabel(index)
                    return `#   Compass ${index + 1}: ${this.compassDeviceTitle(index)}${device ? ' ' + device : ''}`
                }),
                '# Only load them if COMPASS_DEV_IDx on the vehicle are the same, otherwise they apply to the',
                '# wrong compasses'
            ]
            return { content: header.concat(lines).join('\n') + '\n', warnings }
        },
        priorityNumber (index) {
            // COMPASS_USEx and COMPASS_PRIOx_ID are per priority, not per slot: the
            // priority of this compass (from 1), null if it has none
            const names = PRIORITY_NUMBERS.map(k => `COMPASS_PRIO${k}_ID`)
            if (!names.some(name => name in this.parameters)) {
                return index + 1
            }
            const devid = this.parameters[this.paramName('DEV_ID', index + 1)]
            const k = devid ? names.findIndex(name => this.parameters[name] === devid) : -1
            return k < 0 ? null : k + 1
        },
        priorityLines (warnings) {
            // The firmware reorders the slots by COMPASS_PRIOx_ID at boot (moving the
            // calibration with each compass). If the priorities are in slot order,
            // write them again so a pending change can't reorder the compasses and
            // the per priority COMPASS_USEx apply to the intended ones.
            const priorities = PRIORITY_NUMBERS.filter(k => `COMPASS_PRIO${k}_ID` in this.parameters)
            if (priorities.length === 0) {
                return []
            }
            const slotOrder = priorities.every(k =>
                this.parameters[`COMPASS_PRIO${k}_ID`] === (this.parameters[this.paramName('DEV_ID', k)] || 0))
            if (!slotOrder) {
                warnings.push('COMPASS_PRIOx_ID are not in the slot order of the log, the compasses may be ' +
                    'reordered at the next boot: check COMPASS_DEV_IDx before loading')
                return ['# COMPASS_PRIOx_ID not changed, they are not in the slot order of the log']
            }
            return [
                '# Compass priorities as in the log (the slot order), so a pending change can\'t reorder the slots',
                ...priorities.map(k => `COMPASS_PRIO${k}_ID,${this.parameters[`COMPASS_PRIO${k}_ID`]}`)
            ]
        },
        useLines () {
            const lines = []
            this.useRecommendations.forEach((recommendation, index) => {
                if (!recommendation) {
                    return
                }
                const { name, value, error, limit, fitted } = recommendation
                const what = fitted ? 'after the fit' : 'not fitted'
                lines.push(`# Compass ${index + 1}: error ${error.toFixed(1)} mGauss (${what}), ` +
                    (value === 0 && recommendation.logged !== 0
                        ? `over ${limit.toFixed(0)}: not used for yaw`
                        : value === 0 ? 'not used for yaw as in the log' : 'used for yaw'))
                lines.push(`${name},${value}`)
            })
            return lines
        },
        useWarning (index) {
            const recommendation = this.useRecommendations[index]
            if (!recommendation || recommendation.value !== 0 || recommendation.logged === 0) {
                return null
            }
            return `Compass ${index + 1}: error ${recommendation.error.toFixed(1)} mGauss ` +
                `${recommendation.fitted ? 'after the fit' : 'with the existing calibration (not fitted)'} is over ` +
                `${recommendation.limit.toFixed(0)}, the params file sets ${recommendation.name} 0`
        },
        plotRaw (instance) {
            this.state.plotOn = true
            this.$nextTick(() => {
                this.$eventHub.$emit('togglePlot', 'MAGFIT' + instance + '.MagX', 0)
                this.$eventHub.$emit('togglePlot', 'MAGFIT' + instance + '.MagY', 0)
                this.$eventHub.$emit('togglePlot', 'MAGFIT' + instance + '.MagZ', 0)
            })
        },
        plotNewHeading (instance) {
            this.state.plotOn = true
            this.$nextTick(() => {
                const headingFunction = this.isTlog ? 'mag_heading' : 'mag_heading_df'
                const attitudeMessage = this.isTlog ? 'ATTITUDE' : 'ATT'
                const compassMessage = 'MAGFIT' + instance
                this.$eventHub.$emit('togglePlot', `${headingFunction}(${compassMessage}, ${attitudeMessage})`, 1)
            })
        },
        plotOldRaw (i) {
            this.state.plotOn = true
            this.$nextTick(() => {
                if (this.isTlog) {
                    this.$eventHub.$emit('togglePlot', this.compassMessageNames[i] + '.xmag', 0)
                    this.$eventHub.$emit('togglePlot', this.compassMessageNames[i] + '.ymag', 0)
                    this.$eventHub.$emit('togglePlot', this.compassMessageNames[i] + '.zmag', 0)
                } else {
                    this.$eventHub.$emit('togglePlot', this.compassMessageNames[i] + '.MagX', 0)
                    this.$eventHub.$emit('togglePlot', this.compassMessageNames[i] + '.MagY', 0)
                    this.$eventHub.$emit('togglePlot', this.compassMessageNames[i] + '.MagZ', 0)
                }
            })
        },
        plotOldHeading (i) {
            this.state.plotOn = true
            this.$nextTick(() => {
                this.$nextTick(() => {
                    const headingFunction = this.isTlog ? 'mag_heading' : 'mag_heading_df'
                    const attitudeMessage = this.isTlog ? 'ATTITUDE' : 'ATT'
                    const compassMessage = this.compassMessageNames[i]
                    this.$eventHub.$emit('togglePlot', `${headingFunction}(${compassMessage}, ${attitudeMessage})`, 1)
                })
            })
        },
        setup () {
            this.loadRequiredData()
        },
        async getLocationFromIp () {
            // fetch approximate coordinates from a geo-IP service when the log
            // has no position. Used to estimate the earth's magnetic field.
            this.fetchingLocation = true
            this.locationError = null
            const sources = [
                'https://ipapi.co/json/',
                'https://ipwho.is/'
            ]
            for (const url of sources) {
                try {
                    const response = await fetch(url)
                    if (!response.ok) {
                        continue
                    }
                    const data = await response.json()
                    // both services expose latitude/longitude as numbers
                    const lat = Number(data.latitude)
                    const lon = Number(data.longitude)
                    if (Number.isFinite(lat) && Number.isFinite(lon)) {
                        this.userLat = lat
                        this.userLon = lon
                        this.fetchingLocation = false
                        return
                    }
                } catch (error) {
                    console.log('geo-ip lookup failed for', url, error)
                }
            }
            this.locationError = 'Could not determine location from IP'
            this.fetchingLocation = false
        },
        messageLoaded (name) {
            if (this.state.messages[name] || this.state.messages[name.split('[')[0]]) {
                return true
            }
            const instances = this.state.messageTypes?.[name]?.instances
            if (instances) {
                return Object.values(instances).every(instanceName => this.state.messages[instanceName])
            }
            return false
        },
        waitForMessages (messages) {
            for (const message of messages) {
                this.$eventHub.$emit('loadType', message)
            }
            return new Promise((resolve) => {
                let counter = 0
                const interval = setInterval(() => {
                    counter += 1
                    // 30 * 300ms = 9 s timeout, carry on with whatever has loaded
                    if (messages.every(message => this.messageLoaded(message)) || counter > 30) {
                        clearInterval(interval)
                        resolve()
                    }
                }, 300)
            })
        },
        loadRequiredData () {
            // sends loadType messages for the compass, attitude and battery messages
            // of either log type, skipping the ones the log doesn't have
            const wanted = this.isTlog
                ? ['RAW_IMU', 'SCALED_IMU2', 'SCALED_IMU3', 'ATTITUDE', 'SYS_STATUS', 'SERVO_OUTPUT_RAW']
                : ['ATT', 'MAG', 'MAG2', 'MAG3', 'BAT', 'RCOU', 'ARM']
            // instanced types are listed as e.g. MAG[0], the worker loads all instances
            const available = Object.keys(this.state.messageTypes || {})
            const requiredTypes = available.length
                ? available.filter(type => wanted.includes(type.split('[')[0]))
                : wanted
            this.waitForMessages(requiredTypes).then(() => {
                this.computeData()
            })
        },
        computeData () {
            // Shallow frozen copies so Vue doesn't make the (large) message arrays reactive
            this.compassData = COMPASS_MESSAGE_CANDIDATES
                .filter(message => this.state.messages[message])
                .map(message => Object.freeze({ ...this.state.messages[message] }))
            // state.messages keys are added non-reactively as types stream in, so
            // derive the names here (after the data is loaded) instead of in a
            // computed that would never recompute.
            this.compassMessageNames = COMPASS_MESSAGE_CANDIDATES.filter(
                message => this.state.messages[message]
            )
            this.attitude = this.extractAttitude()
            this.currentSource = this.extractCurrent()
            this.throttleSource = this.extractThrottle()
            this.armedSource = this.extractArmed()
            if (!this.motorFitAllowed) {
                this.fitMotor = false
            }
        },
        extractThrottle () {
            // highest output (0 to 1) of the servo channels driving a motor or throttle
            const output = this.isTlog ? this.state.messages.SERVO_OUTPUT_RAW : this.state.messages.RCOU
            if (!output || !output.time_boot_ms) {
                return null
            }
            const reversibleThrottle = 'CRUISE_SPEED' in this.parameters
            const channels = []
            for (let n = 1; n <= 32; n++) {
                const values = output[this.isTlog ? `servo${n}_raw` : `C${n}`]
                const servoFunction = this.parameters[`SERVO${n}_FUNCTION`]
                if (!values || !MOTOR_SERVO_FUNCTIONS.has(servoFunction)) {
                    continue
                }
                const param = (name, fallback) => {
                    const value = this.parameters[`SERVO${n}_${name}`]
                    return Number.isFinite(value) ? value : fallback
                }
                const reversible = THROTTLE_LR_SERVO_FUNCTIONS.has(servoFunction) ||
                    (servoFunction === THROTTLE_SERVO_FUNCTION && reversibleThrottle)
                channels.push({
                    values, reversible, min: param('MIN', 1100), max: param('MAX', 1900), trim: param('TRIM', 1500)
                })
            }
            if (channels.length === 0) {
                return null
            }
            const level = (channel, pwm) => {
                if (!(pwm > 0)) {
                    return 0
                }
                const { min, max, trim, reversible } = channel
                const value = !reversible
                    ? (pwm - min) / (max - min)
                    : pwm >= trim ? (pwm - trim) / (max - trim) : (trim - pwm) / (trim - min)
                return Math.min(1, Math.max(0, value))
            }
            return Object.freeze({
                name: this.isTlog ? 'SERVO_OUTPUT_RAW' : 'RCOU',
                time: Array.from(output.time_boot_ms),
                throttle: Array.from(output.time_boot_ms, (t, i) =>
                    Math.max(...channels.map(channel => level(channel, channel.values[i]))))
            })
        },
        extractArmed () {
            // arming changes from dataflash ARM messages, null if unknown
            const arm = this.state.messages.ARM
            if (this.isTlog || !arm || !arm.time_boot_ms || !arm.ArmState) {
                return null
            }
            return Object.freeze({ time: Array.from(arm.time_boot_ms), armed: Array.from(arm.ArmState, Boolean) })
        },
        armedAt (time) {
            // armed state at each time from the arming changes, before the first
            // change the opposite of it
            const source = this.armedSource
            if (!source || source.time.length === 0) {
                return null
            }
            let j = -1
            return time.map(t => {
                while (j + 1 < source.time.length && source.time[j + 1] <= t) {
                    j++
                }
                return j < 0 ? !source.armed[0] : source.armed[j]
            })
        },
        extractAttitude () {
            // attitude in radians
            if ('ATT' in this.state.messages) {
                const att = this.state.messages.ATT
                const toRad = values => Array.from(values, v => v * Math.PI / 180)
                return Object.freeze({
                    time: Array.from(att.time_boot_ms),
                    roll: toRad(att.Roll),
                    pitch: toRad(att.Pitch),
                    yaw: toRad(att.Yaw)
                })
            }
            const att = this.state.messages.ATTITUDE
            if (!att) {
                return null
            }
            return Object.freeze({
                time: Array.from(att.time_boot_ms),
                roll: Array.from(att.roll),
                pitch: Array.from(att.pitch),
                yaw: Array.from(att.yaw)
            })
        },
        extractCurrent () {
            // battery current in amps, used for current based motor compensation
            const messages = this.state.messages
            let source = null
            const bat = messages['BAT[0]'] || messages.BAT
            if (bat && bat.Curr) {
                source = {
                    name: 'BAT.Curr',
                    time: Array.from(bat.time_boot_ms),
                    current: Array.from(bat.Curr)
                }
            } else if (messages.SYS_STATUS && messages.SYS_STATUS.current_battery) {
                const status = messages.SYS_STATUS
                source = {
                    name: 'SYS_STATUS.current_battery',
                    time: Array.from(status.time_boot_ms),
                    // centi-amps, -1 if not measured
                    current: Array.from(status.current_battery, c => c < 0 ? NaN : c / 100)
                }
            }
            if (source === null || !source.current.some(c => Number.isFinite(c) && c !== 0)) {
                return null
            }
            return Object.freeze(source)
        },
        prepareCompass (message, index) {
            // Remove the existing calibration from the logged field to get the raw sensor field
            const fieldNames = this.isTlog ? ['xmag', 'ymag', 'zmag'] : ['MagX', 'MagY', 'MagZ']
            const time = Array.from(message.time_boot_ms)
            const logged = {
                x: Array.from(message[fieldNames[0]]),
                y: Array.from(message[fieldNames[1]]),
                z: Array.from(message[fieldNames[2]])
            }
            const compassNumber = index + 1
            const current = this.currentSource
                ? interpolate(this.currentSource.time, this.currentSource.current, time)
                : null

            // Dataflash MAG messages log the offsets and motor compensation that were
            // applied, everything else uses the param values in use at each sample
            const loggedOffsets = !this.isTlog && message.OfsX !== undefined
            const offsets = loggedOffsets
                ? { x: message.OfsX, y: message.OfsY, z: message.OfsZ }
                : this.vectorSeries('OFS', compassNumber, time, 0)
            let motorOffsets = null
            let motorRemoved = true
            const motorFields = ['MOX', 'MOY', 'MOZ'].every(field => message[field] !== undefined)
                ? ['MOX', 'MOY', 'MOZ']
                : ['MOfsX', 'MOfsY', 'MOfsZ']
            const loggedMotor = !this.isTlog && motorFields.every(field => message[field] !== undefined)
            if (loggedMotor) {
                motorOffsets = { x: message[motorFields[0]], y: message[motorFields[1]], z: message[motorFields[2]] }
            } else {
                ({ motorOffsets, motorRemoved } = this.motorSeries(compassNumber, time, current))
            }

            const raw = removeCalibration(logged, {
                offsets,
                motorOffsets,
                diagonals: this.vectorSeries('DIA', compassNumber, time, 1),
                offDiagonals: this.vectorSeries('ODI', compassNumber, time, 0),
                scale: this.paramSeries(this.paramName('SCALE', compassNumber), time, 0)
            })

            const att = this.attitude
            const nan = time.map(() => NaN)
            return Object.freeze({
                time,
                logged,
                raw,
                current,
                roll: att ? interpolate(att.time, att.roll, time, 2 * Math.PI) : nan,
                pitch: att ? interpolate(att.time, att.pitch, time) : nan,
                yaw: att ? interpolate(att.time, att.yaw, time, 2 * Math.PI) : nan,
                loggedOffsets,
                loggedMotor,
                motorRemoved,
                error: raw === null ? 'Existing iron calibration (DIA/ODI) is singular, cannot remove it' : null
            })
        },
        paramSeries (name, time, fallback) {
            // value in use at each sample time if the param changed during the log,
            // otherwise the (constant) last value
            const params = this.state.params
            if (params && params.changedDuringLog(name)) {
                return params.valuesAt(name, time).map(value => Number.isFinite(value) ? value : fallback)
            }
            const value = this.parameters[name]
            return Number.isFinite(value) ? value : fallback
        },
        vectorSeries (name, compassNumber, time, fallback) {
            // [x, y, z] if constant, otherwise per sample { x: [], y: [], z: [] }
            const axes = AXES.map(axis => this.paramSeries(`${this.paramName(name, compassNumber)}_${axis}`,
                time, fallback))
            if (axes.every(value => typeof value === 'number')) {
                return axes
            }
            const perSample = value => typeof value === 'number' ? new Array(time.length).fill(value) : value
            return { x: perSample(axes[0]), y: perSample(axes[1]), z: perSample(axes[2]) }
        },
        motorSeries (compassNumber, time, current) {
            // motor compensation the firmware applied at each sample, from the MOT and
            // MOTCT params in use at the time. Only current based compensation can
            // be removed.
            const motor = this.vectorSeries('MOT', compassNumber, time, 0)
            const motorType = this.paramSeries('COMPASS_MOTCT', time, 0)
            const constant = Array.isArray(motor) && typeof motorType === 'number'
            if (constant && (motorType === 0 || motor.every(v => v === 0))) {
                return { motorOffsets: null, motorRemoved: true }
            }
            let motorRemoved = true
            const motorOffsets = { x: new Array(time.length), y: new Array(time.length), z: new Array(time.length) }
            for (let i = 0; i < time.length; i++) {
                const m = Array.isArray(motor) ? motor : [motor.x[i], motor.y[i], motor.z[i]]
                const type = typeof motorType === 'number' ? motorType : motorType[i]
                let amps = 0
                if (type !== 0 && m.some(v => v !== 0)) {
                    if (type === MOT_COMP_CURRENT && current) {
                        amps = current[i]
                    } else {
                        motorRemoved = false
                    }
                }
                motorOffsets.x[i] = amps * m[0]
                motorOffsets.y[i] = amps * m[1]
                motorOffsets.z[i] = amps * m[2]
            }
            return { motorOffsets, motorRemoved }
        },
        paramName (name, index) {
            if (this.newParamFormat) {
                return `COMPASS${index}_${name}`
            }

            if (index === 1) {
                return `COMPASS_${name}`
            }
            return `COMPASS_${name}${index}`
        },
        compassParamNames (compassIndex) {
            const names = AXES.map(axis => this.paramName('OFS', compassIndex) + '_' + axis)
            for (const name of ['DIA', 'ODI', 'MOT']) {
                names.push(...AXES.map(axis => this.paramName(name, compassIndex) + '_' + axis))
            }
            names.push(this.paramName('SCALE', compassIndex))
            return names
        },
        getCompassParams (compassIndex) {
            // Calibration params at the end of the log. Values that are missing from
            // the log take the firmware defaults.
            const get = (name, fallback) => {
                const value = this.parameters[name]
                return Number.isFinite(value) ? value : fallback
            }
            const vector = (name, fallback) => AXES.map(
                axis => get(this.paramName(name, compassIndex) + '_' + axis, fallback)
            )
            return {
                offsets: vector('OFS', 0),
                diagonals: vector('DIA', 1),
                offDiagonals: vector('ODI', 0),
                scale: get(this.paramName('SCALE', compassIndex), 0),
                motor: vector('MOT', 0)
            }
        },
        runFit (instance) {
            if (!this.motorFitAllowed) {
                this.fitMotor = false
            }
            const check = this.orientationChecks[instance]
            if (!check || check.yawSource !== this.yawSource || check.earthField !== this.earthField) {
                this.runOrientationCheck(instance)
            }
            const suggestion = this.orientationSuggestion(instance)
            const rotation = this.useSuggestedOrientation && suggestion !== null ? suggestion : null
            const input = this.orientedInput(instance, rotation)
            let result
            if (!input || input.error) {
                result = { ok: false, message: input ? input.error : 'No compass data' }
            } else {
                result = fitCalibration({
                    raw: input.raw,
                    roll: input.roll,
                    pitch: input.pitch,
                    yaw: input.yaw,
                    current: this.fitMotor ? input.current : null,
                    earthField: this.earthField,
                    fitType: this.fitType,
                    fitMotor: this.fitMotor,
                    yawSource: this.yawSource,
                    maxSamples: this.maxFitSamples
                })
            }
            // use $set so Vue detects the array index change (reactivity)
            this.$set(this.fits, instance, Object.freeze({
                ...result,
                fitType: result.fitType || this.fitType,
                autoFit: this.fitType === 'auto',
                fitMotor: this.fitMotor,
                yawSource: this.yawSource,
                rotation
            }))
            if (result.ok) {
                this.addFittedMessage(instance, result.cal)
                this.residualInstance = instance
            }
        },
        orientedInput (index, rotation) {
            // compass input with the raw field as the firmware would give it with
            // rotation (as set by orientationRemedy()), null for the logged one
            const input = this.compassInputs[index]
            if (rotation === null || !input || input.raw === null) {
                return input
            }
            const params = this.orientationParams(index + 1)
            return Object.freeze({ ...input, raw: reorientField(input.raw, params.rotation, rotation) })
        },
        externalParamName (compassNumber) {
            // COMPASS_EXTERNx, EXTERNAL for the first compass
            return this.newParamFormat || compassNumber === 1
                ? this.paramName('EXTERNAL', compassNumber)
                : `COMPASS_EXTERN${compassNumber}`
        },
        compassDeviceDetails (index) {
            // [name, bus, external/internal] from COMPASS_DEV_IDx and COMPASS_EXTERNx,
            // empty if the log has no device ID for this compass
            const device = compassDevice(this.parameters[this.paramName('DEV_ID', index + 1)])
            if (device === null) {
                return []
            }
            const external = this.parameters[this.externalParamName(index + 1)]
            const details = [device.name, device.bus]
            if (Number.isFinite(external)) {
                details.push(external !== 0 ? 'external' : 'internal')
            }
            return details
        },
        compassDeviceLabel (index) {
            // e.g. 'RM3100 (I2C1 0x20, external)', '' if unknown
            const [name, ...details] = this.compassDeviceDetails(index)
            return name === undefined ? '' : `${name} (${details.join(', ')})`
        },
        compassLabel (index) {
            const device = this.compassDeviceLabel(index)
            return `Compass ${index + 1}` + (device ? ` · ${device}` : '')
        },
        compassDeviceTitle (index) {
            const name = this.paramName('DEV_ID', index + 1)
            const devid = this.parameters[name]
            if (!Number.isFinite(devid)) {
                return `No ${name} param in the log`
            }
            return `${name} ${devid} (0x${devid.toString(16).toUpperCase()})`
        },
        orientationParams (compassNumber) {
            // COMPASS_ORIENTx and COMPASS_EXTERNx, null if not in the log. rotation
            // is the one the firmware applied, set by the rotationParam param:
            // COMPASS_ORIENTx if external, AHRS_ORIENTATION (the board) if internal
            const orientationName = this.paramName('ORIENT', compassNumber)
            const externalName = this.externalParamName(compassNumber)
            const orientation = this.parameters[orientationName]
            const external = this.parameters[externalName]
            if (!Number.isFinite(orientation) || !Number.isFinite(external)) {
                return null
            }
            const board = Math.round(this.parameters.AHRS_ORIENTATION || 0)
            return {
                orientationName,
                externalName,
                orientation: Math.round(orientation),
                external: external !== 0,
                rotation: external !== 0 ? Math.round(orientation) : board,
                rotationParam: external !== 0 ? orientationName : 'AHRS_ORIENTATION'
            }
        },
        runOrientationCheck (instance) {
            // like WebTools, checked when fitting
            const input = this.compassInputs[instance]
            const params = this.orientationParams(instance + 1)
            let result
            if (!params) {
                result = { checked: false, message: 'no COMPASS_ORIENT or COMPASS_EXTERN params in the log' }
            } else if (this.state.params.changedDuringLog(params.rotationParam)) {
                result = { checked: false, message: `${params.rotationParam} changed during the log` }
            } else if (!input || input.error) {
                result = { checked: false, message: input ? input.error : 'No compass data' }
            } else {
                result = checkOrientation({
                    raw: input.raw,
                    roll: input.roll,
                    pitch: input.pitch,
                    yaw: input.yaw,
                    earthField: this.earthField,
                    yawSource: this.yawSource,
                    orientation: params.rotation,
                    minCostRatio: params.external ? ORIENTATION_COST_RATIO : INTERNAL_ORIENTATION_COST_RATIO,
                    // cost ratios don't need a fully converged fit for every rotation
                    tolerance: 1e-6
                })
            }
            this.$set(this.orientationChecks, instance, Object.freeze({
                ...result,
                params,
                yawSource: this.yawSource,
                earthField: this.earthField
            }))
        },
        orientationRemedy (index, rotation) {
            // params for a compass to be rotated by rotation, [[name, value]]. An
            // internal compass is rotated with the board unless forced external
            // (COMPASS_EXTERNx 2), then COMPASS_ORIENTx replaces AHRS_ORIENTATION
            const params = this.orientationParams(index + 1)
            const remedy = [[params.orientationName, rotation]]
            return params.external ? remedy : [[params.externalName, FORCED_EXTERNAL], ...remedy]
        },
        orientationSuggestion (index) {
            const check = this.orientationChecks[index]
            return check && check.checked ? check.suggestion : null
        },
        orientationLabel (index) {
            const params = this.orientationParams(index + 1)
            if (!params) {
                return '--'
            }
            return (params.external ? '' : 'board ') + rotationName(params.rotation)
        },
        orientationTitle (index) {
            const params = this.orientationParams(index + 1)
            if (!params) {
                return 'No COMPASS_ORIENT or COMPASS_EXTERN params in the log'
            }
            let title = params.external
                ? `External compass: ${params.orientationName} ${rotationName(params.orientation)}.`
                : `Internal compass: rotated with the board by AHRS_ORIENTATION ${rotationName(params.rotation)}, ` +
                    `${params.orientationName} is not used. Only reported as wrong on strong evidence (cost ratio ` +
                    `over ${INTERNAL_ORIENTATION_COST_RATIO}).`
            const check = this.orientationChecks[index]
            if (!check) {
                title += ' Checked when fitting.'
            } else if (!check.checked) {
                title += ` Not checked: ${check.message}.`
            } else if (check.correct) {
                title += ' Best fit of the right angle rotations, the next best has ' +
                    `${this.formatCostRatio(check.costRatio)} times the error.`
            } else {
                title += ` Best fit is ${rotationName(check.results[0].rotation)}, cost ratio ` +
                    `${this.formatCostRatio(check.costRatio)}${check.suggestion === null ? ' (not conclusive)' : ''}.`
            }
            return title
        },
        formatCostRatio (ratio) {
            return ratio < 1000 ? ratio.toFixed(2) : '> 1000'
        },
        async runFits (instances) {
            // refuse to start a fit while one is running
            if (this.processing || !this.positionValid || !this.earthField) {
                return
            }
            this.processing = true
            try {
                for (const instance of instances) {
                    this.processingInstance = instance
                    // let the spinner render before the (synchronous) fit blocks the UI
                    await new Promise(resolve => setTimeout(resolve, 20))
                    this.runFit(instance)
                }
            } finally {
                this.processing = false
                this.processingInstance = null
            }
        },
        fitCompass (instance) {
            return this.runFits([instance])
        },
        fitAll () {
            return this.runFits([...this.compassInputs.keys()])
        },
        addFittedMessage (instance, cal) {
            // expose the re-calibrated field as a MAGFIT<n> message for plotting
            const input = this.fitInputs[instance]
            const corrected = applyCalibration(input.raw, cal, input.current)
            const messageName = 'MAGFIT' + instance
            this.state.messages[messageName] = {
                // eslint-disable-next-line camelcase
                time_boot_ms: input.time,
                MagX: corrected.x,
                MagY: corrected.y,
                MagZ: corrected.z
            }
            // drop plots of a previous fit
            for (const key of Object.keys(this.state.plotCache)) {
                if (key.includes(messageName)) {
                    this.$delete(this.state.plotCache, key)
                }
            }
            const newtype = {
                expressions: [
                    'MagX',
                    'MagY',
                    'MagZ'
                ],
                units: null,
                multipliers: null,
                complexFields: {
                    MagX: {
                        name: 'MagX',
                        units: 'mGauss',
                        multiplier: 1
                    },
                    MagY: {
                        name: 'MagY',
                        units: 'mGauss',
                        multiplier: 1
                    },
                    MagZ: {
                        name: 'MagZ',
                        units: 'mGauss',
                        multiplier: 1
                    }
                }
            }
            const availableMessages = this.state.messageTypes
            availableMessages[messageName] = newtype
            this.$eventHub.$emit('messageTypes', availableMessages)
        },
        isFitted (index) {
            return Boolean(this.fits[index]?.ok)
        },
        isValidFit (index) {
            return Boolean(this.fits[index]?.ok && this.fits[index].valid)
        },
        convergenceWarning (index) {
            const fit = this.fits[index]
            if (fit.converged) {
                return null
            }
            return `Compass ${index + 1}: fit stopped after ${fit.iterations} passes without ` +
                'converging, the log may not have enough attitude variation to determine this calibration'
        },
        rangeWarnings (index) {
            return (this.fits[index].warnings || []).map(warning =>
                `Compass ${index + 1}: ${this.fullParamName(warning.name, index + 1)} ${warning.value.toFixed(3)} ` +
                `is outside the usual ${warning.range[0]} to ${warning.range[1]} (the firmware applies ` +
                `${PARAM_RANGES.scale[0].toFixed(3)} to ${PARAM_RANGES.scale[1]}), a large correction: check the ` +
                'location (earth field) and for iron near the compass')
        },
        fitTitle (fit) {
            // what an auto fit tried
            if (!fit.candidates) {
                return ''
            }
            return 'Auto fit tried:\n' + fit.candidates.map(candidate => `${FIT_TYPES[candidate.fitType]}: ` +
                (!candidate.ok
                    ? candidate.message
                    : `${candidate.rmsError.toFixed(1)} mGauss${candidate.valid ? '' : ' (invalid)'}`)).join('\n') +
                `\nA fit with more parameters is used if valid and over ${AUTO_FIT_IMPROVEMENT * 100}% better.`
        },
        fitDescription (fit) {
            let description = FIT_TYPES[fit.fitType] + (fit.autoFit ? ' (auto)' : '')
            if (fit.fitMotor) {
                description += ' + motor'
            }
            if (fit.rotation !== null) {
                description += `, orientation ${rotationName(fit.rotation)}`
            }
            if (fit.yawSource !== this.yawSource) {
                description += ` (fitted with ${YAW_SOURCES[fit.yawSource].toLowerCase()})`
            }
            return description
        },
        formatScale (scale) {
            return scaleValid(scale) ? scale.toFixed(3) : 'unset'
        },
        formatCoverage (coverage) {
            return Number.isFinite(coverage) ? `${(coverage * 100).toFixed(0)}%` : '--'
        },
        formatError (error) {
            return error && Number.isFinite(error.rms) ? error.rms.toFixed(1) : '--'
        },
        formatComparison (index) {
            const comparison = this.errorComparison[index]
            if (!comparison) {
                return '--'
            }
            const format = v => Number.isFinite(v) ? v.toFixed(1) : '--'
            return `${format(comparison.before)} → ${format(comparison.after)}`
        },
        outOfRange (index, key) {
            const fit = this.fits[index]
            return [...(fit?.violations || []), ...(fit?.warnings || [])].some(violation => violation.name === key)
        },
        rangeTitle (index, key) {
            const fit = this.fits[index]
            if ((fit?.violations || []).some(violation => violation.name === key)) {
                return 'Outside the valid range'
            }
            return this.outOfRange(index, key) ? 'Outside the usual range' : ''
        },
        headingDiffExpression (compass0, compass1) {
            // build an angle_diff() expression comparing the headings of two compasses
            const headingFunction = this.isTlog ? 'mag_heading' : 'mag_heading_df'
            const attitudeMessage = this.isTlog ? 'ATTITUDE' : 'ATT'
            const h0 = `${headingFunction}(${compass0}, ${attitudeMessage})`
            const h1 = `${headingFunction}(${compass1}, ${attitudeMessage})`
            return `abs(angle_diff(${h0}, ${h1}))`
        },
        plotOldHeadingDiff (i, j) {
            this.state.plotOn = true
            this.$nextTick(() => {
                const expression = this.headingDiffExpression(this.compassMessageNames[i], this.compassMessageNames[j])
                this.$eventHub.$emit('togglePlot', expression, 1)
            })
        },
        plotNewHeadingDiff (i, j) {
            this.state.plotOn = true
            this.$nextTick(() => {
                const expression = this.headingDiffExpression('MAGFIT' + i, 'MAGFIT' + j)
                this.$eventHub.$emit('togglePlot', expression, 1)
            })
        },
        fitnessClass (index) {
            // colour the post-fit error green/red depending on whether the fit
            // improved (lowered) the error compared to the original calibration
            const comparison = this.errorComparison[index]
            if (!this.isValidFit(index) || !comparison ||
                !Number.isFinite(comparison.before) || !Number.isFinite(comparison.after)) {
                return ''
            }
            return comparison.after <= comparison.before ? 'fitness-better' : 'fitness-worse'
        }
    },
    computed: {
        paneStyle () {
            return {
                top: `${this.top}px`,
                left: `${this.left}px`,
                maxHeight: `max(${PANE_MIN_HEIGHT}px, calc(100vh - ${this.top + PANE_EDGE_MARGIN}px))`,
                maxWidth: `max(${PANE_MIN_WIDTH}px, calc(100vw - ${this.left + PANE_EDGE_MARGIN}px))`
            }
        },
        GpsPosition () {
            const pos = Object.values(this.state.trajectories)[0]?.trajectory[0] ?? null
            if (pos === null) return null
            return {
                lon: pos[0],
                lat: pos[1]
            }
        },
        position () {
            return this.GpsPosition || this.userPosition
        },
        userPosition () {
            return {
                lat: parseFloat(this.userLat),
                lon: parseFloat(this.userLon)
            }
        },
        positionValid () {
            // a fit needs a location to compute the expected earth field. Either
            // the log has GPS, or the user must have entered valid lat/lon.
            if (this.GpsPosition) {
                return true
            }
            const lat = parseFloat(this.userLat)
            const lon = parseFloat(this.userLon)
            if (!Number.isFinite(lat) || !Number.isFinite(lon)) {
                return false
            }
            if (lat < -90 || lat > 90 || lon < -180 || lon > 180) {
                return false
            }
            // treat the untouched (0, 0) default as "not entered yet"
            return !(lat === 0 && lon === 0)
        },
        earthField () {
            // NED earth field in mGauss
            if (!this.positionValid) {
                return null
            }
            return earthFieldNED(Number(this.position.lat), Number(this.position.lon))
        },
        printEarthField () {
            if (!this.earthField) {
                return '--'
            }
            return `( ${this.earthField[0].toFixed(0)}, ${this.earthField[1].toFixed(0)}, ` +
            ` ${this.earthField[2].toFixed(0)})`
        },
        isTlog () {
            return this.state.logType === 'tlog'
        },
        parameters () {
            // values at the end of the log rather than at the playback cursor
            return this.state.params?.lastValues ?? {}
        },
        newParamFormat () {
            return !('COMPASS_OFS_X' in this.parameters) && ('COMPASS1_OFS_X' in this.parameters)
        },
        motorCompType () {
            return this.parameters.COMPASS_MOTCT || 0
        },
        currentCheck () {
            // whether the battery current is plausible enough to fit motor compensation
            const source = this.currentSource
            if (!source) {
                return null
            }
            const throttle = this.throttleSource
            return Object.freeze({
                ...assessCurrent({
                    current: source.current,
                    throttle: throttle ? interpolate(throttle.time, throttle.throttle, source.time) : null,
                    armed: this.armedAt(source.time)
                }),
                name: source.name,
                throttleName: throttle ? throttle.name : null
            })
        },
        motorFitAllowed () {
            return this.currentCheck !== null && this.currentCheck.usable
        },
        currentWarning () {
            const check = this.currentCheck
            if (!check || check.usable) {
                return null
            }
            return `Battery current (${check.name}) looks wrong: ${check.reasons.join(', ')}`
        },
        compassParams () {
            return this.compassData.map((message, index) => this.getCompassParams(index + 1))
        },
        compassInputs () {
            return this.compassData.map((message, index) => this.prepareCompass(message, index))
        },
        fitInputs () {
            // compass inputs in the orientation of their fit
            return this.compassInputs.map((input, index) =>
                this.orientedInput(index, this.isFitted(index) ? this.fits[index].rotation : null))
        },
        calibrationNotes () {
            // explain how the existing calibration was removed and what may be wrong with it
            const notes = []
            const inputs = this.compassInputs
            if (inputs.length === 0) {
                return notes
            }
            if (!this.state.params) {
                notes.push('No parameters in log: assuming the existing calibration has no offsets, ' +
                    'iron, scale or motor compensation unless logged per sample.')
            }
            if (inputs.every(input => input.loggedOffsets && input.loggedMotor)) {
                notes.push('Existing calibration removed per sample using the logged offsets (MAG.OfsX/Y/Z) ' +
                    'and motor compensation (MAG.MOX/Y/Z), and the iron (DIA/ODI) and scale params in use at ' +
                    'each sample.')
            } else if (!this.isTlog) {
                notes.push('Some MAG messages do not log the applied offsets or motor compensation, those are ' +
                    'removed using the params in use at each sample (OFS, MOT and COMPASS_MOTCT), as are iron ' +
                    '(DIA/ODI) and scale.')
            } else {
                notes.push('Telemetry log: compass messages do not include the applied calibration, so it is ' +
                    'removed using the param values in the log at each sample (OFS, DIA, ODI, SCALE and, for ' +
                    'current based compensation, MOT). A telemetry log only has the values the ground station ' +
                    'received, so the fit is only valid if these match what the vehicle used.')
            }
            if (!this.attitude) {
                notes.push('No attitude messages in log, fitting is not possible.')
            }
            if (this.currentWarning) {
                const removed = this.motorCompType !== 0 && inputs.every(input => input.motorRemoved)
                notes.push(`${this.currentWarning}. Motor compensation is not fitted and the params file turns it ` +
                    'off (COMPASS_MOTCT 0, MOT 0)' +
                    (removed ? ', the compensation applied in the log is still removed from the data.' : '.'))
            }
            inputs.forEach((input, index) => {
                if (input.error) {
                    notes.push(`Compass ${index + 1}: ${input.error}.`)
                }
                if (!input.motorRemoved) {
                    notes.push(`Compass ${index + 1}: motor compensation (COMPASS_MOTCT ${this.motorCompType}) ` +
                        'could not be removed from this log, results may be biased.')
                }
            })
            if (this.state.params) {
                const changed = inputs.flatMap((input, index) => this.compassParamNames(index + 1))
                    .concat(['COMPASS_MOTCT'])
                    .filter(name => this.state.params.changedDuringLog(name))
                if (changed.length > 0) {
                    notes.push('Changed during the log, removed per sample using the value in use at the time: ' +
                        `${changed.join(', ')}.`)
                }
            }
            return notes
        },
        compassBins () {
            // orientation bin of each sample, the same binning the fit uses
            if (!this.earthField) {
                return []
            }
            return this.fitInputs.map(input => input.raw === null
                ? null
                : Object.freeze(fieldBins({
                    ...input, earthField: this.earthField, yawSource: this.yawSource, maxSamples: this.maxFitSamples
                })))
        },
        compassCoverage () {
            return this.compassBins.map(bins => bins ? binWeights(bins).coverage : NaN)
        },
        preErrors () {
            // error of the logged (existing calibration) field
            if (!this.earthField) {
                return []
            }
            return this.compassInputs.map((input, index) => calibrationError({
                corrected: input.logged,
                roll: input.roll,
                pitch: input.pitch,
                yaw: input.yaw,
                earthField: this.earthField,
                yawSource: this.yawSource,
                bins: this.compassBins[index]
            }))
        },
        postErrors () {
            if (!this.earthField) {
                return []
            }
            return this.fitInputs.map((input, index) => {
                const fit = this.fits[index]
                if (!fit || !fit.ok) {
                    return null
                }
                return calibrationError({
                    corrected: applyCalibration(input.raw, fit.cal, input.current),
                    roll: input.roll,
                    pitch: input.pitch,
                    yaw: input.yaw,
                    earthField: this.earthField,
                    yawSource: this.yawSource,
                    bins: this.compassBins[index]
                })
            })
        },
        errorComparison () {
            // bin weighted RMS error before and after over the samples where both are valid
            return this.postErrors.map((post, index) => {
                const pre = this.preErrors[index]
                const bins = this.compassBins[index]
                if (!post || !pre || !bins) {
                    return null
                }
                const common = Array.from(bins, (bin, i) =>
                    Number.isFinite(post.errors[i]) && Number.isFinite(pre.errors[i]) ? bin : -1)
                if (!common.some(bin => bin >= 0)) {
                    return null
                }
                return { before: weightedRms(pre.errors, common), after: weightedRms(post.errors, common) }
            })
        },
        fittedIndices () {
            return [...this.fits.keys()].filter(index => this.isFitted(index))
        },
        fitFailures () {
            const failures = []
            this.fits.forEach((fit, index) => {
                if (fit && !fit.ok) {
                    failures.push(`Compass ${index + 1}: ${fit.message}`)
                }
            })
            return failures
        },
        validIndices () {
            return this.fittedIndices.filter(index => this.fits[index].valid)
        },
        invalidFits () {
            // like WebTools, fits with params out of range are not used
            return this.fittedIndices.filter(index => !this.fits[index].valid).map(index => {
                const reasons = this.fits[index].violations.map(violation =>
                    `${this.fullParamName(violation.name, index + 1)} ${violation.value.toFixed(3)} ` +
                    `outside ${violation.range[0]} to ${violation.range[1]}`)
                return `Compass ${index + 1}: invalid fit, not used for download: ${reasons.join(', ')}`
            })
        },
        orientationWarnings () {
            return this.orientationChecks.flatMap((check, index) => {
                if (!check || !check.checked || check.suggestion === null) {
                    return []
                }
                const remedy = this.orientationRemedy(index, check.suggestion)
                    .map(([name, value]) => `${name} ${value}`).join(' and ')
                const yawNote = check.yawSource === this.yawSource
                    ? ''
                    : `, checked with ${YAW_SOURCES[check.yawSource].toLowerCase()}`
                const what = check.params.external ? '' : ' (internal, board)'
                return [`Compass ${index + 1} possible incorrect orientation${what}: ` +
                    `${rotationName(check.orientation)}, should be ${rotationName(check.suggestion)}? ` +
                    `(cost ratio ${this.formatCostRatio(check.costRatio)}, ` +
                    `offsets fit error ${check.loggedRmsError.toFixed(0)} → ` +
                    `${check.results[0].rmsError.toFixed(0)} mGauss${yawNote}). Suggested ${remedy}` +
                    (this.useSuggestedOrientation
                        ? ': fits here use it and the params file sets it.'
                        : ', then calibrate again: fits here use the logged orientation.')]
            })
        },
        fitWarnings () {
            return this.validIndices.flatMap(index => [this.convergenceWarning(index) || [], this.rangeWarnings(index)])
                .flat()
                .concat(this.compassInputs.map((input, index) => this.useWarning(index)).filter(warning => warning))
        },
        useRecommendations () {
            // COMPASS_USEx for each compass from its error after the fit (or with the
            // existing calibration if not fitted), none before any valid fit. The
            // best fitted compass is always used.
            const errors = this.compassInputs.map((input, index) => this.isValidFit(index)
                ? this.errorComparison[index]?.after
                : this.preErrors[index]?.rms)
            const fitted = this.validIndices.map(index => errors[index]).filter(Number.isFinite)
            if (fitted.length === 0) {
                return []
            }
            const limit = Math.max(MAX_GOOD_ERROR, MAX_ERROR_RATIO * Math.min(...fitted))
            return this.compassInputs.map((input, index) => {
                const priority = this.priorityNumber(index)
                const name = priority === null ? null : this.paramName('USE', priority)
                const logged = this.parameters[name]
                const error = errors[index]
                if (name === null || !Number.isFinite(logged) || !Number.isFinite(error)) {
                    return null
                }
                const fitted = this.isValidFit(index)
                return { name, logged, value: error > limit ? 0 : logged, error, limit, fitted }
            })
        },
        residualPlot () {
            // per-sample field error of the existing and new calibration, bucket averaged
            const index = this.residualInstance
            const post = this.postErrors[index]
            const pre = this.preErrors[index]
            const input = this.compassInputs[index]
            if (index === null || !post || !pre || !input || input.time.length < 2) {
                return null
            }
            const buckets = 300
            const n = input.time.length
            const average = (errors, start, end) => {
                let sum = 0
                let count = 0
                for (let i = start; i < end; i++) {
                    if (Number.isFinite(errors[i])) {
                        sum += errors[i]
                        count++
                    }
                }
                return count > 0 ? sum / count : NaN
            }
            const before = []
            const after = []
            const times = []
            for (let b = 0; b < Math.min(buckets, n); b++) {
                const start = Math.floor(b * n / Math.min(buckets, n))
                const end = Math.max(start + 1, Math.floor((b + 1) * n / Math.min(buckets, n)))
                times.push(input.time[start])
                before.push(average(pre.errors, start, end))
                after.push(average(post.errors, start, end))
            }
            const finite = [...before, ...after].filter(Number.isFinite)
            if (finite.length === 0) {
                return null
            }
            const max = Math.max(...finite) || 1
            const t0 = input.time[0]
            const duration = (input.time[n - 1] - t0) || 1
            const pad = 3
            const w = this.chartWidth
            const h = this.chartHeight
            const toPoints = values => values.map((value, i) => {
                if (!Number.isFinite(value)) {
                    return null
                }
                const x = pad + ((times[i] - t0) / duration) * (w - 2 * pad)
                const y = pad + (1 - value / max) * (h - 2 * pad)
                return `${x.toFixed(1)},${y.toFixed(1)}`
            }).filter(point => point !== null).join(' ')
            return {
                before: toPoints(before),
                after: toPoints(after),
                max,
                duration: duration / 1000
            }
        }
    }
}
</script>

<style scoped>
    .header {
      display: flex;
      align-items: center;
      justify-content: space-between;
      flex: none;
      margin: 0 0 8px 0;
      padding-left: 16px;
    }
    h5 {
      margin: 0;
      font-size: 14px;
      letter-spacing: 0.5px;
    }
    h6 {
      margin: 0 0 6px 0;
      padding-bottom: 3px;
      border-bottom: 1px solid #d2d6dc;
      font-size: 11px;
      letter-spacing: 0.5px;
      color: #2E3F54;
    }
    .close-btn {
      cursor: pointer;
      font-size: 18px;
      line-height: 1;
      padding: 0 4px;
      color: #6b7280;
    }
    .close-btn:hover {
      color: #b00;
    }
    div.section {
      border: 1px solid #d2d6dc;
      border-radius: 4px;
      width: fit-content;
      max-width: 100%;
      overflow-x: auto;
      padding: 8px 10px;
      margin-bottom: 8px;
      box-sizing: border-box;
      background: rgba(255, 255, 255, 0.45);
    }
    table {
      border-collapse: collapse;
    }
    th, td {
      white-space: nowrap;
    }
    td {
      padding: 2px;
      padding-left: 6px;
    }
    table.results th,
    table.results td {
      padding: 3px 8px;
      text-align: right;
    }
    table.results th {
      border-bottom: 1px solid #d2d6dc;
      font-weight: 700;
      color: #4b5563;
    }
    table.results th:first-child,
    table.results td:first-child {
      text-align: center;
    }
    table.results th.device,
    table.results td.device {
      text-align: left;
    }
    .device-bus {
      color: #6b7280;
      font-weight: 400;
      text-transform: none;
    }
    table.results td.actions {
      text-align: center;
      padding: 2px 3px;
    }
    .fitness-better {
      color: #1a7f37;
      font-weight: 700;
    }
    .fitness-worse {
      color: #b00;
      font-weight: 700;
    }
    .section-footer {
      margin-top: 6px;
    }
    .hint {
      color: #9a6700;
      font-style: italic;
    }
    .residual-chart {
      display: block;
      background: #f3f5f8;
      border: 1px solid #d2d6dc;
      border-radius: 3px;
    }
    .chart-caption {
      margin-top: 3px;
      color: #4b5563;
    }
    .legend-before {
      color: #7b8591;
    }
    .legend-after {
      color: #1a7f37;
    }
    .out-of-range, .invalid-fit {
      color: #b00;
      font-weight: 700;
    }
    ul.notes {
      margin: 6px 0 0 0;
      padding-left: 14px;
      max-width: 520px;
      white-space: normal;
      text-transform: none;
      font-weight: 400;
      color: #4b5563;
    }
    ul.notes.warnings {
      color: #b00;
    }
    button {
      white-space: nowrap;
      padding: 3px 8px;
      margin: 1px;
      font-size: 11px;
      font-weight: 600;
      text-transform: uppercase;
      color: #fff;
      background: #2E3F54;
      border: none;
      border-radius: 3px;
      cursor: pointer;
      transition: background 0.15s ease;
    }
    button:hover:not(:disabled) {
      background: #3f5573;
    }
    button:disabled {
      background: #b8c0cc;
      cursor: not-allowed;
    }
    input[type="text"] {
      border: 1px solid #aab;
      border-radius: 3px;
      padding: 2px 5px;
      font-size: 11px;
    }
    input[type="text"]:disabled {
      background: #eef0f3;
      color: #555;
    }
    select {
      border: 1px solid #aab;
      border-radius: 3px;
      padding: 1px 3px;
      font-size: 11px;
      background: #fff;
      cursor: pointer;
    }
    .input {
      margin: 5px;
    }
    .data {
      display: block;
    }
    div #paneMagFitTool {
        padding: 10px;
        width: max-content;
        height: auto;
        box-sizing: border-box;
        display: flex;
        flex-direction: column;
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

     div #paneMagFitTool::after {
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
        flex: 1 1 auto;
        min-height: 0;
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
