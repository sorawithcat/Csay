// 编辑器会话和语言服务共用文件版本判定、目录监听和定期复查。
import { watch } from 'node:fs'
import { EventEmitter } from 'node:events'
import { stat as statFile, lstat as lstatFile } from 'node:fs/promises'
import { basename, dirname, isAbsolute } from 'node:path'
import { projectPathKey } from '../src/project-paths.ts'

export function fileDiskStamp(entry) {
  return entry?.isFile() ? `${entry.mtimeNs}:${entry.ctimeNs}:${entry.size}:${entry.ino}` : null
}

export const diskEvents = new EventEmitter()
export const diskMonitor = createDiskMonitor()

function createDiskMonitor() {
  let closed = false
  let revision = 0
  const diskWatchDirectories = new Map()
  const diskWatchRefresh = 6000
  const diskWatchIdle = 30_000

  function closeDiskWatch(directory, scope) {
    if (diskWatchDirectories.get(directory) !== scope) return
    diskWatchDirectories.delete(directory)
    scope.watcher.close()
    for (const entry of scope.files.values()) forgetRevision(entry)
  }

  function forgetRevision(entry) {
    if (entry.raw !== entry.stamp) diskEvents.emit('change', entry.file)
  }

  const diskWatchCleanup = setInterval(() => {
    const now = performance.now()
    for (const [directory, scope] of diskWatchDirectories) {
      if (now - scope.lastUsed >= diskWatchIdle) {
        closeDiskWatch(directory, scope)
        continue
      }
      for (const [name, entry] of scope.files) {
        if (now - entry.checkedAt >= diskWatchIdle) {
          scope.files.delete(name)
          forgetRevision(entry)
        }
      }
    }
  }, diskWatchIdle).unref()

  function watchDiskDirectory(directory, now) {
    const active = diskWatchDirectories.get(directory)
    if (active) return active
    if (closed || diskWatchDirectories.size >= 64) return
    const files = new Map()
    let watcher
    try {
      watcher = watch(directory, { persistent: false }, (event, name) => {
        function notify(entry) {
          entry.notified = true
          diskEvents.emit('change', entry.file, event === 'rename')
        }
        if (name) {
          const entry = files.get(projectPathKey(name))
          if (entry) notify(entry)
        } else {
          for (const entry of files.values()) notify(entry)
        }
      })
    } catch {
      return
    }
    const scope = { files, watcher, lastUsed: now, nextRefreshSlot: 0 }
    watcher.on('error', () => closeDiskWatch(directory, scope))
    watcher.on('close', () => closeDiskWatch(directory, scope))
    diskWatchDirectories.set(directory, scope)
    return scope
  }

  async function readEditorDiskStamp(file, observation) {
    try {
      const options = { bigint: true }
      let metadata = observation && !observation.linked ? await lstatFile(file, options) : await statFile(file, options)
      if (observation && (metadata.isSymbolicLink() || metadata.nlink > 1n)) {
        // 目标文件可以通过另一条路径修改，目录通知不足以判断它有没有变化。
        observation.linked = true
        if (metadata.isSymbolicLink()) metadata = await statFile(file, options)
      }
      return fileDiskStamp(metadata)
    } catch (error) {
      if (error.code === 'ENOENT' || error.code === 'ENOTDIR') return null
      return undefined
    }
  }

  function stamp(file, metadata) {
    const raw = fileDiskStamp(metadata)
    // 首次诊断到首次心跳之间也可能发生保存。
    const now = performance.now()
    const scope = watchDiskDirectory(dirname(file), now)
    if (!scope) return raw
    scope.lastUsed = now
    const key = projectPathKey(basename(file))
    const entry = scope.files.get(key)
    if (entry) return entry.raw === raw ? entry.stamp : raw
    scope.files.set(key, { file, checkedAt: now, raw, stamp: raw })
    return raw
  }

  function observeEditorDiskStamp(file, active) {
    const now = performance.now()
    const scope = watchDiskDirectory(dirname(file), now)
    if (!scope) return readEditorDiskStamp(file)
    scope.lastUsed = now
    const key = projectPathKey(basename(file))
    const previous = scope.files.get(key)
    if (previous && !previous.notified && (previous.pending || (!active && !previous.linked && now < previous.refreshAt))) {
      return previous.result
    }
    // 把同一批文件错开复查，避免某次心跳集中读取全部文件。
    const refreshAt = previous?.refreshAt !== undefined
      ? previous.refreshAt + (Math.floor((now - previous.refreshAt) / diskWatchRefresh) + 1) * diskWatchRefresh
      : now + diskWatchRefresh * ((scope.nextRefreshSlot++ % 3) + 1) / 3
    const entry = { file, checkedAt: now, refreshAt, linked: previous?.linked ?? false, pending: true, result: null,
      raw: previous?.raw, stamp: previous?.stamp }
    entry.result = readEditorDiskStamp(file, entry).then((raw) => {
      entry.pending = false
      if (raw === undefined && scope.files.get(key) === entry) {
        scope.files.delete(key)
        forgetRevision(entry)
      }
      // 同一时间戳下的覆写也应唤醒每个窗口。只在发生碰撞时追加版本，直到磁盘属性变化。
      if (raw && raw === entry.raw && previous?.notified) entry.stamp = raw + '#' + ++revision
      else if (raw !== entry.raw) entry.stamp = raw
      entry.raw = raw
      return entry.stamp
    })
    scope.files.set(key, entry)
    return entry.result
  }

  async function changesSince(files, activeFile) {
    if (!Array.isArray(files)) return []
    const changes = await Promise.all(files.map(async (item) => {
      if (typeof item?.file !== 'string' || !isAbsolute(item.file)) return
      const diskStamp = await observeEditorDiskStamp(item.file, item.file === activeFile)
      if (diskStamp !== undefined && diskStamp !== item.diskStamp) return { file: item.file, diskStamp }
    }))
    return changes.filter(Boolean)
  }

  function close() {
    closed = true
    clearInterval(diskWatchCleanup)
    for (const [directory, scope] of diskWatchDirectories) closeDiskWatch(directory, scope)
  }
  return { changesSince, stamp, close }
}
