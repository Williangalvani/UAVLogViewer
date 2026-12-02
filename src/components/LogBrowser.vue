<template>
    <div class="log-browser">
        <div class="toolbar">
            <button class="btn btn-info btn-sm" @click="chooseFolder" :disabled="listing">
                <i class="fas fa-folder-open"></i> Choose folder
            </button>
            <label class="option" title="Also list the logs in subfolders">
                <input type="checkbox" v-model="recursive"> Subfolders
            </label>
            <span v-if="folderName" class="folder" :title="folderName">{{ folderName }}</span>
            <span class="status">{{ statusText }}</span>
            <button v-if="scanning" class="btn btn-outline-light btn-sm" @click="stop">Stop</button>
            <button v-else-if="unfinishedCount > 0" class="btn btn-outline-light btn-sm" @click="resume">
                Resume
            </button>
            <span class="close-btn" @click="$emit('close')" title="Close the log browser">&times;</span>
        </div>
        <div class="toolbar filters" v-if="rows.length > 0">
            <input class="search" v-model="search" placeholder="Filter by path or firmware">
            <label v-for="filter in filters" :key="filter.key" class="option">
                <input type="checkbox" :value="filter.key" v-model="activeFilters"> {{ filter.label }}
            </label>
            <label class="option" :title="fallbackTitle">
                Location for logs without position
                <input class="location" v-model="fallbackText" placeholder="lat, lon" @change="applyFallback"
                       :class="{ invalid: fallbackText && !fallbackLocation }">
            </label>
        </div>
        <input ref="folderInput" type="file" webkitdirectory multiple style="display: none" @change="onFolderInput">
        <div v-if="rows.length === 0" class="empty">
            <p v-if="listing">Listing logs...</p>
            <template v-else-if="folderName">
                <p>No logs (*.bin, *.tlog, *.log) in {{ folderName }}{{ recursive ? '' : ' (subfolders excluded)' }}</p>
            </template>
            <template v-else>
                <p>Choose a folder of logs to list them with their GPS and MAGFit summaries.</p>
                <p class="muted">The logs are scanned in your browser, nothing is uploaded.
                    Click a log to open it.</p>
            </template>
        </div>
        <div v-else class="table-wrap">
            <table>
                <thead>
                    <tr>
                        <th v-for="column in columns" :key="column.key" :title="column.title"
                            @click="sortBy(column.key)">
                            {{ column.label }}
                            <i v-if="sortKey === column.key"
                               :class="sortAscending ? 'fas fa-sort-up' : 'fas fa-sort-down'"></i>
                        </th>
                    </tr>
                </thead>
                <tbody>
                    <tr v-for="row in visibleRows" :key="row.id" @click="open(row)"
                        :title="`Open ${row.path}`">
                        <template v-for="(column, index) in columns">
                            <td v-if="!column.needsSummary || row.summary" :key="column.key"
                                :class="[column.key, column.cellClass && cellValue(column.cellClass, row)]"
                                :title="column.tooltip && cellValue(column.tooltip, row)">
                                <template v-if="column.badges && cellValue(column.badges, row).length">
                                    <span v-for="badge in cellValue(column.badges, row)" :key="badge.text"
                                          :class="['badge', badge.ok ? 'ok' : 'blocked']" :title="badge.tooltip">
                                        {{ badge.text }}
                                    </span>
                                </template>
                                <template v-else>{{ cellValue(column.text, row) }}</template>
                            </td>
                            <td v-else-if="index === firstSummaryColumn" :key="column.key"
                                :colspan="columns.length - firstSummaryColumn" class="pending">
                                <span v-if="row.error" class="bad">{{ row.error }}</span>
                                <span v-else-if="row.state === 'cancelled'" class="muted">not scanned</span>
                                <span v-else-if="row.state === 'queued'" class="muted">queued</span>
                                <div v-else class="progress-bar-wrap">
                                    <div class="progress-bar-fill" :style="{ width: `${row.progress * 100}%` }"></div>
                                </div>
                            </td>
                        </template>
                    </tr>
                </tbody>
            </table>
        </div>
    </div>
</template>

<script>
import { store } from './Globals'
import { COLUMNS, FILTERS } from './logBrowserColumns'
import { canPickDirectory, listDirectoryLogs, listInputLogs } from '../tools/logFolder'
import { LogScanQueue } from '../tools/logScanQueue'

let nextRowId = 1

function compare (a, b) {
    if (typeof a === 'string' || typeof b === 'string') {
        return String(a).localeCompare(String(b), undefined, { numeric: true })
    }
    return a - b
}

function parseLocation (text) {
    const parts = text.split(/[\s,;]+/).filter(part => part !== '').map(Number)
    if (parts.length !== 2 || !parts.every(Number.isFinite) || Math.abs(parts[0]) > 90 || Math.abs(parts[1]) > 180) {
        return null
    }
    return { lat: parts[0], lon: parts[1] }
}

export default {
    name: 'LogBrowser',
    data () {
        return {
            state: store,
            columns: COLUMNS,
            filters: FILTERS,
            rows: [],
            folderName: '',
            recursive: true,
            listing: false,
            search: '',
            activeFilters: [],
            sortKey: 'path',
            sortAscending: true,
            fallbackText: '',
            // the location the rows were scanned with
            scannedFallback: null,
            fallbackTitle: 'Earth field location (lat, lon) for the MAGFit checks of logs without any position, ' +
                'e.g. ROVs without GPS'
        }
    },
    created () {
        this.queue = new LogScanQueue((id, data) => this.onScanMessage(id, data))
        this.rowsById = new Map()
        this.lastFolder = null
    },
    beforeDestroy () {
        this.queue.terminate()
    },
    computed: {
        firstSummaryColumn () {
            return this.columns.findIndex(column => column.needsSummary)
        },
        fallbackLocation () {
            return parseLocation(this.fallbackText)
        },
        scanning () {
            return this.rows.some(row => row.state === 'queued' || row.state === 'scanning')
        },
        unfinishedCount () {
            return this.rows.filter(row => row.state === 'cancelled').length
        },
        statusText () {
            if (this.listing) {
                return 'Listing logs...'
            }
            if (this.rows.length === 0) {
                return ''
            }
            const done = this.rows.filter(row => row.state === 'done' || row.state === 'error').length
            const shown = this.visibleRows.length === this.rows.length ? '' : `, ${this.visibleRows.length} shown`
            return `${this.rows.length} logs, ${done} scanned${shown}`
        },
        visibleRows () {
            const search = this.search.trim().toLowerCase()
            const filters = this.filters.filter(filter => this.activeFilters.includes(filter.key))
            const rows = this.rows.filter(row => {
                if (search && !row.path.toLowerCase().includes(search) &&
                    !(row.summary?.firmware || '').toLowerCase().includes(search)) {
                    return false
                }
                return filters.length === 0 || (row.summary && filters.every(filter => filter.test(row.summary)))
            })
            const column = this.columns.find(column => column.key === this.sortKey)
            const sign = this.sortAscending ? 1 : -1
            const keyed = rows.map(row => {
                const value = !column.needsSummary || row.summary ? column.value(row) : null
                return [value === undefined || Number.isNaN(value) ? null : value, row]
            })
            keyed.sort(([a], [b]) => {
                if (a === null || b === null) {
                    // unknown values last whatever the direction
                    return (a === null) - (b === null)
                }
                return sign * compare(a, b)
            })
            return keyed.map(([, row]) => row)
        }
    },
    methods: {
        cellValue (fn, row) {
            return fn(row)
        },
        sortBy (key) {
            if (this.sortKey === key) {
                this.sortAscending = !this.sortAscending
            } else {
                this.sortKey = key
                this.sortAscending = true
            }
        },
        async chooseFolder () {
            if (!canPickDirectory()) {
                this.$refs.folderInput.click()
                return
            }
            let handle
            try {
                handle = await window.showDirectoryPicker({ id: 'uavlogviewer-logs', mode: 'read' })
            } catch (error) {
                // the user closed the picker
                return
            }
            this.showLogs(handle.name, () => listDirectoryLogs(handle, this.recursive))
        },
        onFolderInput (event) {
            const files = Array.from(event.target.files)
            const first = files.find(file => file.webkitRelativePath)
            const name = first ? first.webkitRelativePath.split('/')[0] : 'folder'
            this.showLogs(name, () => listInputLogs(files, this.recursive))
            event.target.value = ''
        },
        async showLogs (folderName, list) {
            this.queue.cancelAll()
            this.rows = []
            this.rowsById.clear()
            this.folderName = folderName
            this.listing = true
            let logs = []
            try {
                logs = await list()
            } catch (error) {
                console.error(error)
                alert(`Unable to list ${folderName}: ${error.message}`)
            }
            this.listing = false
            this.rows = logs.map(({ path, file }) => ({
                id: nextRowId++,
                path,
                file,
                state: 'queued',
                progress: 0,
                summary: null,
                error: null
            }))
            for (const row of this.rows) {
                this.rowsById.set(row.id, row)
            }
            this.scan(this.rows)
        },
        scan (rows) {
            this.scannedFallback = this.fallbackLocation
            for (const row of rows) {
                row.state = 'queued'
                row.progress = 0
                this.queue.add(row.id, row.file, { fallbackLocation: this.scannedFallback })
            }
        },
        onScanMessage (id, data) {
            const row = this.rowsById.get(id)
            if (row === undefined) {
                // from a folder that was replaced
                return
            }
            if (data.progress !== undefined) {
                row.state = 'scanning'
                row.progress = data.progress
            } else if (data.summary) {
                // never changes, so needs no reactivity
                row.summary = Object.freeze(data.summary)
                row.error = null
                row.state = 'done'
            } else if (data.error) {
                row.error = data.error
                row.state = 'error'
            } else if (data.cancelled) {
                row.state = 'cancelled'
            }
        },
        stop () {
            this.queue.cancelAll()
        },
        resume () {
            this.scan(this.rows.filter(row => row.state === 'cancelled'))
        },
        // Rescan the logs whose earth field location depends on the fallback
        applyFallback () {
            if (this.fallbackText && !this.fallbackLocation) {
                return
            }
            const same = (a, b) => (a === null ? b === null : b !== null && a.lat === b.lat && a.lon === b.lon)
            if (same(this.fallbackLocation, this.scannedFallback)) {
                return
            }
            const affected = this.rows.filter(row => row.summary &&
                (row.summary.location === null || row.summary.location.source === 'fallback'))
            for (const row of affected) {
                row.summary = null
            }
            this.scan(affected)
        },
        open (row) {
            if (this.state.file === null) {
                this.$eventHub.$emit('loadLogFile', row.file)
                this.$emit('close')
            } else {
                // the viewer can't switch logs, open it in a new tab
                openInNewTab(row.file)
            }
        }
    }
}

// Opens the viewer in a new tab and sends it the file once it is ready, see
// SideBarFileManager
function openInNewTab (file) {
    const viewer = window.open(window.location.pathname + '#/', '_blank')
    if (viewer === null) {
        alert('Allow pop-ups to open more logs in new tabs')
        return
    }
    const onMessage = event => {
        if (event.source === viewer && event.origin === window.location.origin &&
            event.data?.type === 'logViewerReady') {
            window.removeEventListener('message', onMessage)
            viewer.postMessage({ type: 'openLogFile', file }, window.location.origin)
        }
    }
    window.addEventListener('message', onMessage)
}
</script>

<style scoped>
    .log-browser {
        display: flex;
        flex-direction: column;
        height: 100%;
        background-color: #1a1e24;
        color: #e0e6ed;
        font-size: 13px;
    }

    .toolbar {
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        gap: 10px;
        padding: 8px 12px;
        border-bottom: 1px solid #3d4450;
    }

    .toolbar.filters {
        padding-top: 4px;
    }

    .option {
        margin: 0;
        white-space: nowrap;
        color: #acb6c2;
        cursor: pointer;
    }

    .folder {
        font-weight: 700;
        color: #64e9ff;
        max-width: 30em;
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
    }

    .status {
        color: #acb6c2;
        flex-grow: 1;
    }

    .search, .location {
        background: #0f1216;
        color: #e0e6ed;
        border: 1px solid #3d4450;
        border-radius: 3px;
        padding: 2px 6px;
    }

    .search {
        width: 16em;
    }

    .location {
        width: 11em;
    }

    .location.invalid {
        border-color: #ff6b6b;
    }

    .close-btn {
        cursor: pointer;
        font-size: 22px;
        line-height: 1;
        padding: 0 4px;
        color: #acb6c2;
    }

    .close-btn:hover {
        color: #ff6b6b;
    }

    .empty {
        padding: 3rem;
        text-align: center;
        color: #acb6c2;
    }

    .table-wrap {
        flex-grow: 1;
        overflow: auto;
    }

    table {
        border-collapse: collapse;
        width: 100%;
    }

    th {
        position: sticky;
        top: 0;
        background: #252b34;
        color: #64e9ff;
        font-weight: 600;
        padding: 6px 8px;
        cursor: pointer;
        user-select: none;
        white-space: nowrap;
    }

    th i {
        margin: 0 0 0 4px;
    }

    td {
        padding: 4px 8px;
        border-bottom: 1px solid #2a303a;
        white-space: nowrap;
    }

    td.path {
        max-width: 28em;
        overflow: hidden;
        text-overflow: ellipsis;
    }

    tbody tr {
        cursor: pointer;
    }

    tbody tr:hover {
        background-color: #252b34;
    }

    .muted {
        color: #6c7684;
    }

    .good {
        color: #4ade80;
    }

    .bad {
        color: #ff8a8a;
    }

    .badge {
        display: inline-block;
        margin-right: 3px;
        padding: 1px 5px;
        border-radius: 3px;
        font-weight: 600;
        font-size: 11px;
        cursor: help;
    }

    .badge.ok {
        background: #1f5f3a;
        color: #c9f7d9;
    }

    .badge.blocked {
        background: #3a2a2e;
        color: #8d7479;
        text-decoration: line-through;
    }

    .progress-bar-wrap {
        width: 200px;
        height: 6px;
        background: #2a303a;
        border-radius: 3px;
        overflow: hidden;
    }

    .progress-bar-fill {
        height: 100%;
        background: #64e9ff;
    }
</style>
