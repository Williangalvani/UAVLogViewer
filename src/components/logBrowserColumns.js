// Columns and filters of the log browser. A row is { path, file, summary,
// error, ... } where summary is the logSummary.js summary once the log has
// been scanned. Each column has:
//   key, label, title (header tooltip)
//   needsSummary: whether it is only shown for scanned logs (those columns
//     come after the ones that aren't)
//   value (row): the sort key, null/undefined sorts last
//   text (row): the cell text
//   tooltip (row), cellClass (row): optional
//   badges (row): optional, [{ text, ok, tooltip }] shown instead of the text
import { GPS_FIX_NAMES, GPS_FIX_3D } from '../tools/logSummary'
import { MIN_IRON_COVERAGE, MIN_IRON_EXCITATION } from '../tools/magfit'

function formatSize (bytes) {
    if (bytes < 1024 * 1024) {
        return `${(bytes / 1024).toFixed(0)} kB`
    }
    return `${(bytes / 1024 / 1024).toFixed(1)} MB`
}

export function formatDuration (ms) {
    if (ms === null || ms === undefined) {
        return ''
    }
    const seconds = Math.round(ms / 1000)
    if (seconds < 60) {
        return `${seconds}s`
    }
    const minutes = Math.floor(seconds / 60)
    if (minutes < 60) {
        return `${minutes}m ${String(seconds % 60).padStart(2, '0')}s`
    }
    return `${Math.floor(minutes / 60)}h ${String(minutes % 60).padStart(2, '0')}m`
}

function formatDate (ms) {
    const date = new Date(ms)
    const pad = n => String(n).padStart(2, '0')
    return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ` +
        `${pad(date.getHours())}:${pad(date.getMinutes())}`
}

function percent (fraction) {
    return `${Math.round(fraction * 100)}%`
}

function fixName (fix) {
    return GPS_FIX_NAMES[fix] || `fix ${fix}`
}

// The compass a row's MAGFit columns show: the one with the most samples
export function primaryCompass (summary) {
    let best = null
    for (const compass of summary.magfit.compasses) {
        if (best === null || compass.numSamples > best.numSamples) {
            best = compass
        }
    }
    return best
}

function gpsTooltip (gps) {
    if (gps.instances.length === 0) {
        return 'No GPS messages in the log'
    }
    return gps.instances.map(instance => {
        const parts = [`GPS ${instance.instance + 1}: best fix ${fixName(instance.bestFix)}`]
        if (instance.timeTo3dFix !== null) {
            parts.push(`3D fix after ${formatDuration(instance.timeTo3dFix)}, ` +
                `${percent(instance.fix3dFraction)} of samples with 3D fix`)
        }
        if (instance.maxSats !== null) {
            parts.push(`satellites: typical ${instance.typicalSats ?? '-'}, max ${instance.maxSats}`)
        }
        if (instance.bestHdop !== null) {
            parts.push(`HDOP: best ${instance.bestHdop.toFixed(2)}, typical ${instance.typicalHdop.toFixed(2)}`)
        }
        return parts.join('\n  ')
    }).join('\n')
}

function magfitTooltip (summary) {
    const { magfit, location } = summary
    if (magfit.error) {
        return magfit.error
    }
    const lines = magfit.compasses.map(compass => `${compass.name}: ${compass.numSamples} samples, ` +
        `coverage ${percent(compass.coverage)}, tilt excitation ${percent(compass.excitation)}`)
    lines.push(`Earth field at ${location.lat.toFixed(4)}, ${location.lon.toFixed(4)} (${location.source})`)
    return lines.join('\n')
}

function magfitBadges (row) {
    const compass = primaryCompass(row.summary)
    if (compass === null) {
        return []
    }
    const badge = (text, blocker) => ({ text, ok: blocker === null, tooltip: blocker || `${text} fit possible` })
    return [
        badge('offsets', compass.blockers.offsets),
        badge('scale', compass.blockers.scale),
        badge('iron', compass.blockers.iron),
        badge('motor', compass.motorBlocker)
    ]
}

function magfitValue (row, key) {
    const compass = primaryCompass(row.summary)
    return compass ? compass[key] : null
}

export const COLUMNS = [
    {
        key: 'path',
        label: 'File',
        value: row => row.path,
        text: row => row.path
    },
    {
        key: 'size',
        label: 'Size',
        value: row => row.file.size,
        text: row => formatSize(row.file.size)
    },
    {
        key: 'date',
        label: 'Date',
        title: 'Log start from GPS time, or the file modification time (grey) without it',
        value: row => row.summary?.startDate ?? row.file.lastModified,
        text: row => formatDate(row.summary?.startDate ?? row.file.lastModified),
        cellClass: row => (row.summary?.startDate ? '' : 'muted'),
        tooltip: row => (row.summary?.startDate ? 'Log start (GPS time)' : 'File modification time')
    },
    {
        key: 'firmware',
        label: 'Firmware',
        needsSummary: true,
        value: row => row.summary.firmware ?? row.summary.vehicle,
        text: row => (row.summary.firmware ?? row.summary.vehicle ?? '').replace(/\s*\([0-9a-f]+\)$/i, ''),
        tooltip: row => row.summary.firmware ?? ''
    },
    {
        key: 'duration',
        label: 'Duration',
        needsSummary: true,
        value: row => row.summary.durationMs,
        text: row => formatDuration(row.summary.durationMs)
    },
    {
        key: 'armed',
        label: 'Armed',
        title: 'Time armed',
        needsSummary: true,
        value: row => (row.summary.armed.wasArmed ? row.summary.armed.armedMs : -1),
        text: row => (row.summary.armed.wasArmed ? formatDuration(row.summary.armed.armedMs) : 'never'),
        cellClass: row => (row.summary.armed.wasArmed ? '' : 'muted')
    },
    {
        key: 'gpsFix',
        label: 'GPS fix',
        title: 'Best GPS fix of any GPS',
        needsSummary: true,
        value: row => row.summary.gps.bestFix ?? -1,
        text: row => {
            const gps = row.summary.gps
            if (gps.bestFix === null) {
                return 'no GPS'
            }
            return fixName(gps.bestFix) + (gps.instances.length > 1 ? ` (${gps.instances.length} GPS)` : '')
        },
        tooltip: row => gpsTooltip(row.summary.gps),
        cellClass: row => {
            const fix = row.summary.gps.bestFix
            return fix === null ? 'muted' : fix >= GPS_FIX_3D ? 'good' : 'bad'
        }
    },
    {
        key: 'timeTo3dFix',
        label: '3D fix after',
        title: 'Time from the log start to the first 3D fix of any GPS',
        needsSummary: true,
        value: row => row.summary.gps.timeTo3dFix,
        text: row => formatDuration(row.summary.gps.timeTo3dFix)
    },
    {
        key: 'sats',
        label: 'Sats',
        title: 'Satellites with a 3D fix: typical (median) / max, of the GPS with the best fix',
        needsSummary: true,
        value: row => row.summary.gps.maxSats,
        text: row => {
            const gps = row.summary.gps
            return gps.maxSats === null ? '' : `${gps.typicalSats ?? '-'} / ${gps.maxSats}`
        }
    },
    {
        key: 'hdop',
        label: 'HDOP',
        title: 'Best HDOP with a 3D fix, of the GPS with the best fix',
        needsSummary: true,
        value: row => row.summary.gps.bestHdop,
        text: row => (row.summary.gps.bestHdop === null ? '' : row.summary.gps.bestHdop.toFixed(2))
    },
    {
        key: 'coverage',
        label: 'Coverage',
        title: 'MAGFit attitude coverage: fraction of field directions with samples, ' +
            `iron fits need ${percent(MIN_IRON_COVERAGE)}`,
        needsSummary: true,
        value: row => magfitValue(row, 'coverage'),
        text: row => {
            const coverage = magfitValue(row, 'coverage')
            return coverage === null ? '' : percent(coverage)
        },
        tooltip: row => magfitTooltip(row.summary),
        cellClass: row => {
            const coverage = magfitValue(row, 'coverage')
            return coverage === null ? '' : coverage >= MIN_IRON_COVERAGE ? 'good' : 'bad'
        }
    },
    {
        key: 'excitation',
        label: 'Tilt',
        title: 'MAGFit tilt excitation: variation of the field direction in its least varied direction, ' +
            `iron fits need ${percent(MIN_IRON_EXCITATION)}`,
        needsSummary: true,
        value: row => magfitValue(row, 'excitation'),
        text: row => {
            const excitation = magfitValue(row, 'excitation')
            return excitation === null ? '' : percent(excitation)
        },
        tooltip: row => magfitTooltip(row.summary),
        cellClass: row => {
            const excitation = magfitValue(row, 'excitation')
            return excitation === null ? '' : excitation >= MIN_IRON_EXCITATION ? 'good' : 'bad'
        }
    },
    {
        key: 'magfit',
        label: 'MAGFit',
        title: 'MAGFit fits the data allows (hover for why not)',
        needsSummary: true,
        value: row => {
            const badges = magfitBadges(row)
            return badges.length ? badges.filter(badge => badge.ok).length : null
        },
        text: row => row.summary.magfit.error ?? '',
        tooltip: row => magfitTooltip(row.summary),
        cellClass: row => (row.summary.magfit.error ? 'muted' : ''),
        badges: magfitBadges
    },
    {
        key: 'current',
        label: 'Current',
        title: 'Battery current, needed for MAGFit motor compensation',
        needsSummary: true,
        value: row => row.summary.magfit.current?.max ?? null,
        text: row => {
            const current = row.summary.magfit.current
            return current ? `${current.min.toFixed(1)} - ${current.max.toFixed(1)} A` : 'none'
        },
        tooltip: row => row.summary.magfit.current?.name ?? 'No battery current in the log',
        cellClass: row => (row.summary.magfit.current ? '' : 'muted')
    }
]

// Filters a scanned log must pass to be shown when enabled
export const FILTERS = [
    {
        key: 'fix3d',
        label: 'Has 3D fix',
        test: summary => summary.gps.bestFix >= GPS_FIX_3D
    },
    {
        key: 'iron',
        label: 'Iron fit possible',
        test: summary => primaryCompass(summary)?.blockers.iron === null
    },
    {
        key: 'current',
        label: 'Has battery current',
        test: summary => summary.magfit.current !== null
    },
    {
        key: 'armed',
        label: 'Was armed',
        test: summary => summary.armed.wasArmed
    }
]
