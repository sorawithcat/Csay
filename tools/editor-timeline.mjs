import { createHash, randomUUID } from 'node:crypto'
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { isAbsolute, join, relative, resolve, sep } from 'node:path'

const timelineRoot = process.env.LOCALAPPDATA
  ? join(process.env.LOCALAPPDATA, 'Csay', 'editor', 'timeline')
  : join(homedir(), '.csay', 'editor', 'timeline')
const defaultLimit = 20
const settingsFile = join(timelineRoot, 'settings.json')
const recordName = /^\d{13}-[0-9a-f-]{36}$/
const dateFormat = new Intl.DateTimeFormat('zh-CN', { year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false })
let lastVersionTime = 0

function timelineDirectory(file) {
  const path = resolve(file)
  const key = process.platform === 'win32' ? path.toLowerCase() : path
  return join(timelineRoot, createHash('sha256').update(key).digest('hex'))
}

function absent(error) {
  return error.code === 'ENOENT'
}

function entriesAt(directory) {
  try { return readdirSync(directory, { withFileTypes: true }) }
  catch (error) { if (absent(error)) return []; throw error }
}

function recordsAt(directory) {
  return entriesAt(directory).filter((entry) => entry.isDirectory() && recordName.test(entry.name))
    .map((entry) => entry.name).sort().reverse()
}

function readMetadata(record) {
  return JSON.parse(readFileSync(join(record, 'info.json'), 'utf8'))
}

function writeMetadata(file, data) {
  const temporary = `${file}.${randomUUID()}.tmp`
  try {
    writeFileSync(temporary, JSON.stringify(data), { encoding: 'utf8', flag: 'wx', mode: 0o600 })
    renameSync(temporary, file)
  } finally {
    rmSync(temporary, { force: true })
  }
}

function prune(directory, limit) {
  for (const id of recordsAt(directory).slice(limit)) rmSync(join(directory, id), { recursive: true, force: true })
}

export function getTimelineLimit() {
  try { return JSON.parse(readFileSync(settingsFile, 'utf8')).limit }
  catch (error) { if (absent(error)) return defaultLimit; throw error }
}

export function setTimelineLimit(limit, previousLimit) {
  const current = getTimelineLimit()
  if (current !== previousLimit) {
    const error = new Error('保留数量已在其他窗口修改，请重新打开设置。')
    error.status = 409
    throw error
  }
  mkdirSync(timelineRoot, { recursive: true, mode: 0o700 })
  writeMetadata(settingsFile, { limit })
  let warning
  if (limit < current) {
    try {
      for (const entry of entriesAt(timelineRoot)) {
        if (entry.isDirectory()) prune(join(timelineRoot, entry.name), limit)
      }
    } catch (error) {
      warning = '数量已更新，部分旧记录未能清理：' + error.message
    }
  }
  return { limit, warning }
}

export function listTimeline(file) {
  const directory = timelineDirectory(file)
  return recordsAt(directory).slice(0, getTimelineLimit()).flatMap((id) => {
    try { return [readMetadata(join(directory, id))] }
    catch (error) { if (absent(error)) return []; throw error }
  })
}

function recordPath(file, id) {
  const error = new Error('保存记录不存在。')
  error.status = 404
  if (typeof id !== 'string' || !recordName.test(id)) throw error
  return join(timelineDirectory(file), id)
}

export function readTimelineVersion(file, id) {
  const record = recordPath(file, id)
  try {
    return { ...readMetadata(record), content: readFileSync(join(record, 'content'), 'utf8') }
  } catch (error) {
    if (absent(error)) {
      error.message = '保存记录不存在。'
      error.status = 404
    }
    throw error
  }
}

export function renameTimelineVersion(file, id, name) {
  const record = recordPath(file, id)
  try {
    const metadata = { ...readMetadata(record), name }
    writeMetadata(join(record, 'info.json'), metadata)
    return metadata
  } catch (error) {
    if (absent(error)) {
      error.message = '保存记录不存在。'
      error.status = 404
    }
    throw error
  }
}

export function deleteTimelineVersion(file, id) {
  rmSync(recordPath(file, id), { recursive: true, force: true })
}

export function prepareTimelineVersion(file, content, textFormat, restored = false) {
  const directory = timelineDirectory(file)
  mkdirSync(directory, { recursive: true, mode: 0o700 })
  writeMetadata(join(directory, 'source.json'), { file })
  const temporary = mkdtempSync(join(directory, '.writing-'))
  const time = Date.now()
  lastVersionTime = Math.max(time, lastVersionTime + 1)
  const id = `${lastVersionTime}-${randomUUID()}`
  const metadata = { id, time, name: `${restored ? '恢复' : '保存'} ${dateFormat.format(time)}`, textFormat }
  try {
    writeFileSync(join(temporary, 'content'), content, { encoding: 'utf8', mode: 0o600 })
    writeFileSync(join(temporary, 'info.json'), JSON.stringify(metadata), { encoding: 'utf8', mode: 0o600 })
  } catch (error) {
    rmSync(temporary, { recursive: true, force: true })
    throw error
  }
  return {
    commit() {
      renameSync(temporary, join(directory, id))
      prune(directory, getTimelineLimit())
      return metadata
    },
    discard() { rmSync(temporary, { recursive: true, force: true }) },
  }
}

function moveFileTimeline(oldFile, newFile) {
  const source = timelineDirectory(oldFile)
  const records = recordsAt(source)
  if (!records.length) return
  const destination = timelineDirectory(newFile)
  mkdirSync(destination, { recursive: true, mode: 0o700 })
  writeMetadata(join(destination, 'source.json'), { file: newFile })
  if (source === destination) return
  for (const id of records) {
    try { renameSync(join(source, id), join(destination, id)) }
    catch (error) { if (!absent(error)) throw error }
  }
  prune(destination, getTimelineLimit())
}

export function moveTimeline(oldPath, newPath, directory) {
  if (!directory) return moveFileTimeline(oldPath, newPath)
  for (const entry of entriesAt(timelineRoot)) {
    if (!entry.isDirectory()) continue
    let source
    try { ({ file: source } = JSON.parse(readFileSync(join(timelineRoot, entry.name, 'source.json'), 'utf8'))) }
    catch (error) { if (absent(error)) continue; throw error }
    const suffix = relative(oldPath, source)
    if (!suffix || isAbsolute(suffix) || suffix === '..' || suffix.startsWith('..' + sep)) continue
    moveFileTimeline(source, join(newPath, suffix))
  }
}
