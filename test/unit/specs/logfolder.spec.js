import { isLogFileName, listDirectoryLogs, listInputLogs } from '../../../src/tools/logFolder'

const NAMES = ['logs/a.BIN', 'logs/sub/b.tlog', 'logs/.hidden/c.bin', 'logs/notes.txt', 'logs/10.bin', 'logs/9.log']

// What an <input webkitdirectory> gives
function inputFiles () {
    return NAMES.map(path => ({ name: path.split('/').pop(), webkitRelativePath: path }))
}

// A FileSystemDirectoryHandle of the same files
function directoryHandle (name, paths) {
    const children = new Map()
    for (const path of paths) {
        const [first, ...rest] = path.split('/')
        if (!children.has(first)) {
            children.set(first, [])
        }
        if (rest.length) {
            children.get(first).push(rest.join('/'))
        }
    }
    const entries = [...children].map(([child, below]) => (below.length
        ? directoryHandle(child, below)
        : { kind: 'file', name: child, getFile: async () => ({ name: child }) }))
    return {
        kind: 'directory',
        name,
        values: async function * () {
            yield * entries
        }
    }
}

describe('log folders', () => {
    it('lists the logs of a folder input', () => {
        expect(listInputLogs(inputFiles(), true).map(log => log.path))
            .toEqual(['9.log', '10.bin', 'a.BIN', 'sub/b.tlog'])
        expect(listInputLogs(inputFiles(), false).map(log => log.path)).toEqual(['9.log', '10.bin', 'a.BIN'])
    })

    it('lists the logs of a directory handle', async () => {
        const handle = directoryHandle('logs', NAMES.map(path => path.slice('logs/'.length)))
        const logs = await listDirectoryLogs(handle, true)
        expect(logs.map(log => log.path)).toEqual(['9.log', '10.bin', 'a.BIN', 'sub/b.tlog'])
        expect(logs[3].file.name).toBe('b.tlog')
        expect((await listDirectoryLogs(handle, false)).map(log => log.path)).toEqual(['9.log', '10.bin', 'a.BIN'])
    })

    it('recognizes log files', () => {
        expect(['a.BIN', 'b.bin', 'c.tlog', 'd.log'].every(isLogFileName)).toBe(true)
        expect(['a.param', 'b.bin.txt', 'tlog'].some(isLogFileName)).toBe(false)
    })
})
