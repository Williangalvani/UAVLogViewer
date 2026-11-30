import Worker from './parsers/logsummary.worker.js'

// Leave a core for the page, two workers already keep up with disk reads
function defaultWorkerCount () {
    const cores = (typeof navigator !== 'undefined' && navigator.hardwareConcurrency) || 2
    return Math.max(1, Math.min(2, cores - 1))
}

// Summarizes logs in web workers (logsummary.worker.js), a few at a time in
// the order they were added. onMessage (id, data) gets the worker messages,
// see logsummary.worker.js, and { cancelled: true } for queued logs that are
// cancelled before they start.
export class LogScanQueue {
    constructor (onMessage, workerCount = defaultWorkerCount()) {
        this.onMessage = onMessage
        this.workerCount = workerCount
        this.workers = []
        this.queue = []
    }

    add (id, file, options = {}) {
        this.queue.push({ id, file, options })
        this.dispatch()
    }

    dispatch () {
        while (this.queue.length > 0) {
            const slot = this.idleSlot()
            if (slot === null) {
                return
            }
            const job = this.queue.shift()
            slot.id = job.id
            slot.worker.postMessage({ action: 'scan', ...job })
        }
    }

    idleSlot () {
        const idle = this.workers.find(slot => slot.id === null)
        if (idle !== undefined) {
            return idle
        }
        if (this.workers.length >= this.workerCount) {
            return null
        }
        const slot = { worker: new Worker(), id: null }
        slot.worker.onmessage = event => {
            const data = event.data
            if (data.progress === undefined) {
                slot.id = null
                this.dispatch()
            }
            this.onMessage(data.id, data)
        }
        this.workers.push(slot)
        return slot
    }

    cancelAll () {
        const queued = this.queue
        this.queue = []
        for (const job of queued) {
            this.onMessage(job.id, { id: job.id, cancelled: true })
        }
        for (const slot of this.workers) {
            if (slot.id !== null) {
                slot.worker.postMessage({ action: 'cancel', id: slot.id })
            }
        }
    }

    terminate () {
        this.queue = []
        for (const slot of this.workers) {
            slot.worker.terminate()
        }
        this.workers = []
    }
}
