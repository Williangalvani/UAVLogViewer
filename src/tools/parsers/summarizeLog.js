import { isDataflash, summarizeDataflash } from './dataflashSummary'
import { summarizeTlog } from './tlogSummary'

// Extensions of the logs the log browser lists
export const LOG_EXTENSIONS = ['.bin', '.tlog', '.log']

export function isLogFileName (name) {
    const lower = name.toLowerCase()
    return LOG_EXTENSIONS.some(extension => lower.endsWith(extension))
}

export function isTlogName (name) {
    return name.toLowerCase().endsWith('.tlog')
}

// A summarizeDataflash reader for a File or Blob
export function blobReader (blob) {
    return {
        size: blob.size,
        read: (start, end) => blob.slice(start, end).arrayBuffer()
    }
}

// Summary of the log called name, see summarizeDataflash for reader and
// options. .tlog files are telemetry logs, anything else must be a binary
// dataflash log (.log files can also be text dataflash logs, which the viewer
// can't load).
export async function summarizeLog (reader, name, options = {}) {
    if (isTlogName(name)) {
        return summarizeTlog(reader, options)
    }
    const start = new Uint8Array(await reader.read(0, Math.min(reader.size, 2)))
    if (!isDataflash(start)) {
        throw new Error('Not a binary dataflash log')
    }
    return summarizeDataflash(reader, options)
}
