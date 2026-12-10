import http from 'node:http'
import { createConnection } from 'node:net'
import { spawn } from 'node:child_process'
import { lstatSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

export const defaultPort = 8124
export const fallbackPorts = Array.from({ length: 8 }, (_, index) => defaultPort + index + 1)
const registrations = join(tmpdir(), 'Csay-editor-0.4')
const installation = resolve(fileURLToPath(new URL('..', import.meta.url)))
const buildDirectories = ['src', 'tools']
let buildDirectorySnapshots

function modificationTime(stat) {
  return Math.max(stat.mtimeMs, stat.ctimeMs)
}

function buildPartTime(path, stat) {
  let modified = modificationTime(stat)
  if (stat.isDirectory()) {
    for (const entry of readdirSync(path, { recursive: true, withFileTypes: true })) {
      if (entry.isSymbolicLink()) continue
      modified = Math.max(modified, modificationTime(statSync(join(entry.parentPath, entry.name))))
    }
  }
  return modified
}

function buildPartKey(name) {
  return process.platform === 'win32' ? name.toLowerCase() : name
}

function readBuildDirectory(name, previous, changedParts) {
  if (previous && !changedParts) return previous
  const root = join(installation, name)
  const rootTime = modificationTime(statSync(root))
  const rescan = !previous || changedParts.has(undefined)
  const parts = rescan ? new Map() : new Map(previous.parts)
  if (rescan) {
    for (const entry of readdirSync(root, { withFileTypes: true })) {
      if (entry.isSymbolicLink()) continue
      const path = join(root, entry.name)
      parts.set(buildPartKey(entry.name), buildPartTime(path, statSync(path)))
    }
  } else {
    for (const part of changedParts) {
      const path = join(root, part)
      const stat = lstatSync(path, { throwIfNoEntry: false })
      if (!stat || stat.isSymbolicLink()) parts.delete(buildPartKey(part))
      else parts.set(buildPartKey(part), buildPartTime(path, stat))
    }
  }
  let modified = rootTime
  for (const time of parts.values()) modified = Math.max(modified, time)
  return { parts, modified }
}

export function readEditorBuild(changedFiles) {
  const manifest = join(installation, 'package.json')
  const { version } = JSON.parse(readFileSync(manifest, 'utf8'))
  const manifestStat = statSync(manifest)
  const changedParts = new Map()
  for (const file of changedFiles ?? []) {
    const [directory, part] = file.split(sep, 2)
    if (!buildDirectories.includes(directory)) continue
    if (!changedParts.has(directory)) changedParts.set(directory, new Set())
    changedParts.get(directory).add(part)
  }
  // 只复查变动所在的直属文件或子树，定期全量检查会重建快照。
  buildDirectorySnapshots = buildDirectories.map((directory, index) => {
    const previous = changedFiles === undefined ? undefined : buildDirectorySnapshots?.[index]
    return readBuildDirectory(directory, previous, changedParts.get(directory))
  })
  const timestamps = buildDirectorySnapshots.map((snapshot) => snapshot.modified)
  return { installation, version, revision: [manifestStat.mtimeMs, manifestStat.ctimeMs, ...timestamps].join(':') }
}

export function readEditorStartupBuild() {
  const inherited = process.connected ? process.env.CSAY_EDITOR_STARTUP_BUILD : undefined
  delete process.env.CSAY_EDITOR_STARTUP_BUILD
  return inherited === undefined ? readEditorBuild() : JSON.parse(inherited)
}

export function sameEditorBuild(left, right) {
  return typeof right?.installation === 'string' && relative(left.installation, right.installation) === '' &&
    left.version === right.version && left.revision === right.revision
}

export function editorPosition(args) {
  const number = (flag) => {
    const value = Number(args.find((arg) => arg.startsWith(flag + '='))?.slice(flag.length + 1))
    return Number.isSafeInteger(value) && value > 0 ? value : 0
  }
  return { line: number('--line'), column: number('--column') }
}

export function editorUrl(port, file, workspace, position) {
  const query = new URLSearchParams({ v: String(Date.now()) })
  if (file) query.set('file', file)
  else if (workspace) query.set('workspace', workspace)
  if (position.line) query.set('line', String(position.line))
  if (position.column) query.set('column', String(position.column))
  return `http://127.0.0.1:${port}/?${query}`
}

export function openEditorUrl(url) {
  const browser = spawn('rundll32.exe', ['url.dll,FileProtocolHandler', url], { detached: true, stdio: 'ignore', windowsHide: true })
  browser.on('error', (error) => console.error('无法打开浏览器：' + error.message))
  browser.unref()
}

function request(port, path, payload) {
  return new Promise((done) => {
    const body = payload === undefined ? undefined : JSON.stringify(payload)
    const headers = body === undefined ? undefined : { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body) }
    const req = http.request({ host: '127.0.0.1', port, path, method: body ? 'POST' : 'GET', headers, timeout: 800 }, (res) => {
      let data = ''
      res.setEncoding('utf8')
      res.on('data', (chunk) => { data += chunk })
      res.on('error', () => done(null))
      res.on('end', () => {
        if (res.statusCode !== 200) { done(null); return }
        try { done(JSON.parse(data)) } catch { done(null) }
      })
    })
    req.on('timeout', () => { req.destroy(); done(null) })
    req.on('error', () => done(null))
    req.end(body)
  })
}

export function editorPortOccupied(port, host = '127.0.0.1') {
  return new Promise((done) => {
    const socket = createConnection({ host, port })
    function finish(occupied) {
      socket.destroy()
      done(occupied)
    }
    socket.setTimeout(350)
    socket.once('connect', () => finish(true))
    socket.once('timeout', () => finish(false))
    socket.once('error', () => finish(false))
  })
}

export function editorPortShared(port) {
  // Windows 可以同时为通配地址和单个地址保留同一端口。
  return process.platform === 'win32' ? editorPortOccupied(port, '127.0.0.2') : Promise.resolve(false)
}

export function rememberEditor(port, workspace) {
  try {
    mkdirSync(registrations, { recursive: true })
    const file = join(registrations, `${process.pid}.json`)
    writeFileSync(file, JSON.stringify({ port, workspace }), 'utf8')
    process.once('exit', () => { try { rmSync(file, { force: true }) } catch {} })
  } catch (error) {
    console.log('未能记录编辑会话：' + error.message)
  }
}

export async function findRunningEditor(workspace, unity, build, background = false) {
  const ports = new Set([defaultPort])
  let files
  try { files = readdirSync(registrations) } catch { files = [] }
  for (const file of files) {
    if (!/^\d+\.json$/.test(file)) continue
    try {
      const session = JSON.parse(readFileSync(join(registrations, file), 'utf8'))
      if (relative(workspace, session.workspace) === '' && Number.isInteger(session.port) && session.port > 0 && session.port < 65536) ports.add(session.port)
    } catch {}
  }
  const found = await Promise.all([...ports].map(async (port) => {
    const info = await request(port, '/api/health')
    if (!info || info.app !== 'csay-editor' || typeof info.workspace !== 'string' || relative(workspace, info.workspace) !== '') return null
    if (!sameEditorBuild(build, info.build)) return null
    if (background && info.background !== true) return null
    if (unity && info.openFile !== true) return null
    if (await editorPortShared(port)) return null
    return { port, openFile: info.openFile === true }
  }))
  return found.find(Boolean) ?? null
}

export async function reuseEditor(running, file, workspace, position, noOpen) {
  const url = editorUrl(running.port, file, workspace, position)
  if (!noOpen && running.openFile && file && workspace) {
    const result = await request(running.port, '/api/open-file', { file, ...position })
    if (result?.ok) { console.log('已交给当前 Unity 编辑会话：' + file); return }
  }
  console.log('编辑器已在运行：' + url)
  if (!noOpen) openEditorUrl(url)
}
