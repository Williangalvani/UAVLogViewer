// Summarizes logs for the log browser, one at a time.
// Receives { action: 'scan', id, file, options } (options as for summarizeLog)
// and { action: 'cancel', id }, posts { id, progress } while scanning and then
// one of { id, summary }, { id, error } or { id, cancelled: true }.
import { blobReader, summarizeLog } from './summarizeLog'

const cancelled = new Set()

self.addEventListener('message', async function (event) {
    const data = event.data
    if (data === null || typeof data !== 'object') {
        return
    }
    if (data.action === 'cancel') {
        cancelled.add(data.id)
        return
    }
    if (data.action !== 'scan') {
        return
    }
    const { id, file, options } = data
    try {
        const summary = await summarizeLog(blobReader(file), file.name, {
            ...options,
            onProgress: progress => self.postMessage({ id, progress }),
            isCancelled: () => cancelled.has(id)
        })
        self.postMessage(summary === null ? { id, cancelled: true } : { id, summary })
    } catch (error) {
        self.postMessage({ id, error: error.message || String(error) })
    }
    cancelled.delete(id)
})
