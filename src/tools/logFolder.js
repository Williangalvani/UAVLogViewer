// Lists the logs in a local folder for the log browser
const LOG_EXTENSIONS = ['.bin', '.tlog', '.log']

export function isLogFileName (name) {
    const lower = name.toLowerCase()
    return LOG_EXTENSIONS.some(extension => lower.endsWith(extension))
}

function isHidden (name) {
    return name.startsWith('.')
}

function byPath (a, b) {
    return a.path.localeCompare(b.path, undefined, { numeric: true })
}

// Whether folders can be opened with showDirectoryPicker (File System Access
// API), otherwise an <input webkitdirectory> gives listInputLogs the files
export function canPickDirectory () {
    return typeof window !== 'undefined' && typeof window.showDirectoryPicker === 'function'
}

// Logs in a FileSystemDirectoryHandle as [{ path, file }] sorted by path
export async function listDirectoryLogs (handle, recursive, prefix = '') {
    const logs = []
    for await (const entry of handle.values()) {
        if (isHidden(entry.name)) {
            continue
        }
        const path = prefix + entry.name
        if (entry.kind === 'file' && isLogFileName(entry.name)) {
            logs.push({ path, file: await entry.getFile() })
        } else if (entry.kind === 'directory' && recursive) {
            logs.push(...await listDirectoryLogs(entry, true, path + '/'))
        }
    }
    return logs.sort(byPath)
}

// Logs in the files of an <input webkitdirectory>, whose relative paths start
// with the chosen folder's name, as [{ path, file }] sorted by path
export function listInputLogs (files, recursive) {
    const logs = []
    for (const file of files) {
        const parts = file.webkitRelativePath ? file.webkitRelativePath.split('/').slice(1) : [file.name]
        if (parts.some(isHidden) || !isLogFileName(file.name)) {
            continue
        }
        if (recursive || parts.length === 1) {
            logs.push({ path: parts.join('/'), file })
        }
    }
    return logs.sort(byPath)
}
