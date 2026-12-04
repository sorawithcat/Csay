// Csay 独立编辑器：本地 HTTP 服务 + 浏览器页面。
//   node tools/editor.mjs [文件 | 文件夹] [--no-open]
// 工作区文件树、多标签、新建/删除文件与文件夹、实时诊断、一键编译运行。零依赖，只用 node 内置模块。

import { constants as fsConstants, createReadStream, createWriteStream, readFileSync, writeFileSync, mkdirSync, existsSync, readdirSync, statSync, rmSync, renameSync, copyFileSync, cpSync } from 'node:fs'
import { copyFile, mkdtemp, rm, open as openFileForRead, readdir as readDirectory, readFile as readTextFile, stat as statFile } from 'node:fs/promises'
import { pipeline } from 'node:stream/promises'
import { execFile, execFileSync, spawn, spawnSync } from 'node:child_process'
import { resolve, basename, join, dirname, extname, isAbsolute, relative, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { setTimeout as delay } from 'node:timers/promises'

const contentHash = (str) => createHash('sha1').update(String(str), 'utf8').digest('hex').slice(0, 16)
import http from 'node:http'
import { createHash, randomUUID } from 'node:crypto'
import { findUnityAssetProject, findUnityProject } from './editor-workspace.mjs'
import { validateEditorRepairs } from './editor-repairs.mjs'
import { closeDebugSessions, getDebugSession, startDebugSession } from './editor-debug.mjs'
import { deleteTimelineVersion, getTimelineLimit, listTimeline, moveTimeline, prepareTimelineVersion, readTimelineVersion, renameTimelineVersion, setTimelineLimit } from './editor-timeline.mjs'
import { defaultPort, editorPortOccupied, editorPortShared, editorPosition, editorUrl, fallbackPorts, findRunningEditor, openEditorUrl, readEditorBuild, rememberEditor, reuseEditor } from './editor-startup.mjs'

const ROOT = fileURLToPath(new URL('..', import.meta.url))
const BUILD = join(ROOT, 'build')
const DIST = join(ROOT, 'dist')
const PROJECT_FILE = '项目.csayproj'

let compilerModules = null
function loadCompiler() {
  compilerModules ??= Promise.all([
    import('../src/parser.ts'),
    import('../src/codegen.ts'),
    import('../src/loader.ts'),
    import('../src/compiler.ts'),
    import('../src/checker.ts'),
    import('../src/semantics.ts'),
    import('../src/printer.ts'),
  ]).then(([parser, codegen, loader, compiler, checker, semantics, printer]) => ({
    parse: parser.parse,
    generate: codegen.generate,
    loadProgram: loader.loadProgram,
    loadProgramSource: loader.loadProgramSource,
    findCompiler: compiler.findCompiler,
    compile: compiler.compile,
    checkNames: checker.checkNames,
    checkSemantics: semantics.checkSemantics,
    printUnit: printer.printUnit,
  }))
  return compilerModules
}

let symbolModules = null
function loadSymbols() {
  symbolModules ??= Promise.all([
    import('./符号索引.mjs'),
    import('./改名.mjs'),
  ]).then(([index, rename]) => {
    index.setIndexCache(join(BUILD, '符号索引.bin'))
    return {
      findDefinition: index.findDefinition,
      findReferences: index.findReferences,
      loadProgramSources: index.loadProgramSources,
      renameWorkspaceSymbol: rename.renameSymbol,
    }
  })
  return symbolModules
}

let docsModules = null
function loadDocs() {
  docsModules ??= import('./docs.mjs')
  return docsModules
}

const args = process.argv.slice(2)
const noOpen = args.includes('--no-open')
const openOnPortChange = args.includes('--open-on-port-change')
const background = args.includes('--background')
const startArg = args.find((a) => !a.startsWith('--'))
const position = editorPosition(args)
const requestedPort = Number(args.find((a) => a.startsWith('--editor-port='))?.split('=', 2)[1] ?? 0)
const build = readEditorBuild()
const instance = process.pid + '-' + Date.now()

let FILE = null
let WORKSPACE = ROOT

if (startArg) {
  const START = resolve(startArg)
  const entry = statSync(START, { throwIfNoEntry: false })
  if (entry?.isDirectory()) {
    WORKSPACE = START
  } else if (entry?.isFile()) {
    FILE = START
    WORKSPACE = dirname(FILE)
  } else {
    console.log('文件或文件夹不存在：' + START)
    process.exit(1)
  }
}

const initialUnityProject = findUnityProject(WORKSPACE)
if (initialUnityProject) WORKSPACE = initialUnityProject.assets
const editorViews = new Set()
const editorPages = new Map()
const closedEditorPages = new Set()
const editorStartupGrace = 120_000
const pageLease = 180_000
let editorExitTimer
let closingEditor = false

if (!existsSync(WORKSPACE)) {
  console.log('目录不存在：' + WORKSPACE)
  process.exit(1)
}

function editorSourceOverride(buffers) {
  const key = (path) => process.platform === 'win32' ? resolve(path).toLowerCase() : resolve(path)
  const sources = new Map()
  for (const [path, text] of Object.entries(buffers ?? {})) {
    if (extname(path) === '.csay' && typeof text === 'string') sources.set(key(path), text)
  }
  return (path) => sources.get(key(path))
}

async function analyzeText(text, file, sourceOverride) {
  const { loadProgramSource, parse, checkNames, checkSemantics } = await loadCompiler()
  if (file) {
    const { diags, files } = loadProgramSource(file, text, { unity: !!findUnityAssetProject(file), quickFixes: true, sourceOverride })
    return { diags: validateEditorRepairs(diags, (path) => {
      if (!path || relative(file, path) === '') return text
      try { return sourceOverride?.(path) ?? readFileSync(path, 'utf8') } catch { return undefined }
    }), files }
  }
  const parsed = parse(text, true, true)
  const diags = parsed.diags
  // 语法干净时才做名字检查，否则满屏噪音
  if (!diags.some((d) => d.severity === 'error')) {
    diags.push(...checkNames(parsed.unit, [], text), ...checkSemantics(parsed.unit))
  }
  return { diags: validateEditorRepairs(diags, () => text), files: [] }
}

function startConsoleWindow(exePath) {
  if (!existsSync(exePath)) return false
  mkdirSync(BUILD, { recursive: true })
  try {
    const child = spawn('cmd.exe', ['/c', 'start', '', exePath], {
      cwd: BUILD,
      detached: true,
      stdio: 'ignore',
      windowsHide: false,
    })
    child.on('error', () => {})
    child.unref()
    return true
  } catch {
    return false
  }
}

function openInteractiveWindow(exePath) {
  if (!existsSync(exePath)) return false
  if (process.platform === 'win32') {
    const wt = join(process.env.LOCALAPPDATA || '', 'Microsoft', 'WindowsApps', 'wt.exe')
    if (existsSync(wt)) {
      try {
        const child = spawn(wt, ['-d', BUILD, exePath], { cwd: BUILD, detached: true, stdio: 'ignore' })
        child.on('error', () => startConsoleWindow(exePath))
        child.unref()
        return true
      } catch {}
    }
  }
  return startConsoleWindow(exePath)
}

async function buildAndRun(file, fast = false) {
  const { loadProgram, findCompiler, generate, compile } = await loadCompiler()
  if (!existsSync(BUILD)) mkdirSync(BUILD, { recursive: true })
  const stem = basename(file, '.csay')
  const cPath = join(BUILD, stem + '.c')
  const exePath = join(BUILD, stem + '.exe')
  const stampPath = join(BUILD, stem + '.stamp')

  const loaded = loadProgram(file)
  const diags = loaded.diags.map((d) => ({ severity: d.severity, line: d.line, col: d.col, message: d.message, hint: d.hint ?? '', file: d.file ?? '', filePath: d.filePath ?? '' }))
  if (diags.some((d) => d.severity === 'error')) {
    return { ok: false, diags, output: '' }
  }

  let cc
  try {
    cc = findCompiler(undefined, fast)
  } catch (e) {
    return { ok: false, diags, output: '', error: String(e.message ?? e) }
  }
  // 增量判断用内容哈希而不是时间戳：毫秒级连续保存时时间戳可能糊在一起
  const sources = loaded.files.map((f) => [f, contentHash(readFileSync(f, 'utf8'))])
  const stamp = JSON.stringify([cc.path, cc.flags, sources])
  const cached = existsSync(exePath) && existsSync(stampPath) ? readFileSync(stampPath, 'utf8') : ''
  const interactiveStamp = 'interactive\n' + stamp
  const captureStamp = 'capture\n' + stamp
  const upToDate = cached === interactiveStamp || cached === captureStamp
  let readsInput = cached === interactiveStamp

  if (!upToDate) {
    let generated
    try {
      generated = generate(loaded.unit, basename(file))
    } catch (e) {
      return { ok: false, diags, output: '', error: '代码生成失败：' + String(e.message ?? e) }
    }
    readsInput = generated.readsInput
    rmSync(stampPath, { force: true })
    writeFileSync(cPath, generated.code, 'utf8')
    try {
      compile(cc, cPath, exePath, BUILD)
      writeFileSync(stampPath, readsInput ? interactiveStamp : captureStamp, 'utf8')
    } catch (e) {
      const err = e
      return { ok: false, diags, output: '', error: '编译失败（' + cc.name + '）：\n' + (err.stderr ?? err.message ?? e) }
    }
  }

  if (readsInput) {
    if (!openInteractiveWindow(exePath)) {
      return { ok: false, diags, output: '', error: '无法启动终端窗口，请确认程序文件存在且系统允许打开新窗口' }
    }
    return { ok: true, diags, output: '(交互程序已在终端窗口启动，请在新窗口中操作)', interactive: true }
  }

  try {
    const out = execFileSync(exePath, [], {
      encoding: 'utf8',
      timeout: 15000,
      windowsHide: true,
      env: { ...process.env, CSAY_NO_PAUSE: '1' },
    })
    return { ok: true, diags, output: out, compiled: !upToDate }
  } catch (e) {
    const err = e
    return {
      ok: false,
      diags,
      output: (err.stdout ?? '') + (err.stderr ?? ''),
      error: err.code === 'ETIMEDOUT' ? '编辑器运行超过 15 秒' : '程序退出码：' + (err.status ?? err.message),
    }
  }
}


function pickNative(kind, startDir) {
  return new Promise((resolve) => {
    const lines = [
      '$ErrorActionPreference = "Stop"',
      '[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)',
      'Add-Type -AssemblyName System.Windows.Forms',
      '[System.Windows.Forms.Application]::EnableVisualStyles()',
      '$owner = New-Object System.Windows.Forms.Form',
      '$owner.TopMost = $true',
      '$owner.ShowInTaskbar = $false',
      '$owner.WindowState = "Minimized"',
      '$owner.Show()',
      'try {',
      '  . $env:CSAY_PICK_SCRIPT',
      '  if ($env:CSAY_PICK_KIND -eq "folder") {',
      '    Select-CsayPath "打开文件夹" $env:CSAY_PICK_DIR $owner.Handle -Folder',
      '  } else {',
      '    $fileTypes = if ($env:CSAY_PICK_KIND -eq "source") { [ordered]@{ "Csay 源文件 (*.csay)" = "*.csay" } } else { [ordered]@{ "所有文件 (*.*)" = "*.*"; "Csay 源文件 (*.csay)" = "*.csay" } }',
      '    Select-CsayPath "打开文件" $env:CSAY_PICK_DIR $owner.Handle -FileTypes $fileTypes',
      '  }',
      '} finally { $owner.Dispose() }',
    ]
    const child = spawn('powershell.exe', ['-NoProfile', '-STA', '-ExecutionPolicy', 'Bypass', '-Command', lines.join('\n')], {
      windowsHide: true,
      env: {
        ...process.env,
        CSAY_PICK_KIND: kind,
        CSAY_PICK_DIR: startDir || process.cwd(),
        CSAY_PICK_SCRIPT: join(ROOT, 'tools', 'windows-path-dialog.ps1'),
      },
    })
    let out = ''
    let err = ''
    child.stdout.setEncoding('utf8')
    child.stderr.setEncoding('utf8')
    child.stdout.on('data', (c) => { out += c })
    child.stderr.on('data', (c) => { err += c })
    child.once('error', (error) => resolve({ ok: false, path: '', error: error.message }))
    child.on('close', (code) => {
      if (code !== 0) {
        resolve({ ok: false, path: '', error: err.trim() || '无法打开 Windows 选择器' })
        return
      }
      const path = out.trim()
      resolve({ ok: Boolean(path), path, error: path ? '' : '已取消' })
    })
  })
}

function recyclePaths(paths) {
  if (process.platform !== 'win32') throw new Error('当前系统未接入系统回收站。')
  return new Promise((resolve, reject) => {
    const script = join(ROOT, 'tools', 'windows-recycle.ps1')
    execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-STA', '-ExecutionPolicy', 'Bypass', '-File', script], {
      encoding: 'utf8', windowsHide: true,
      env: { ...process.env, CSAY_RECYCLE_PATHS: JSON.stringify(paths) },
    }, (error, _stdout, stderr) => {
      if (error) reject(new Error(stderr.trim() || error.message))
      else resolve()
    })
  })
}

function json(res, code, obj) {
  const body = JSON.stringify(obj)
  res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8' })
  res.end(body)
}

function readBody(req) {
  return new Promise((resolve2, reject) => {
    let data = ''
    req.setEncoding('utf8')
    req.on('data', (c) => (data += c))
    req.on('end', () => resolve2(data))
    req.on('error', reject)
  })
}

async function readJson(req) {
  const text = await readBody(req)
  try {
    const body = JSON.parse(text)
    if (!body || typeof body !== 'object' || Array.isArray(body)) throw new Error('请求需要 JSON 对象。')
    return body
  } catch (error) {
    error.status = 400
    throw error
  }
}

const IGNORED_DIRS = new Set(['.git', 'node_modules', 'build', 'dist', 'release', '.workbuddy'])

function buildTree(dir, depth = 0) {
  if (depth > 6) return []
  let entries
  try {
    entries = readdirSync(dir, { withFileTypes: true })
  } catch {
    return []
  }
  const dirs = []
  const files = []
  for (const e of entries) {
    const full = join(dir, e.name)
    if (e.isDirectory()) {
      if (e.name.startsWith('.') || IGNORED_DIRS.has(e.name)) continue
      dirs.push({ name: e.name, path: full, dir: true, children: buildTree(full, depth + 1) })
    } else if (e.isFile() && e.name !== '.git') {
      files.push({ name: e.name, path: full, dir: false })
    }
  }
  dirs.sort((a, b) => a.name.localeCompare(b.name, 'zh'))
  files.sort((a, b) => a.name.localeCompare(b.name, 'zh'))
  return [...dirs, ...files]
}

async function* workspaceFiles(dir, sourcesOnly = false) {
  for (const entry of await readDirectory(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name)
    if (entry.isDirectory()) {
      if (!entry.name.startsWith('.') && !IGNORED_DIRS.has(entry.name)) yield* workspaceFiles(path, sourcesOnly)
    } else if (entry.isFile() && entry.name !== '.git' && (!sourcesOnly || extname(entry.name).toLowerCase() === '.csay')) {
      yield path
    }
  }
}

const previewLimit = 2 * 1024 * 1024
const imageTypes = new Map(Object.entries({
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif',
  '.webp': 'image/webp', '.bmp': 'image/bmp', '.ico': 'image/x-icon', '.avif': 'image/avif', '.svg': 'image/svg+xml',
}))
const binaryExtensions = /\.(?:pdf|png|jpe?g|gif|webp|bmp|ico|avif|heic|tiff?|mp[34]|wav|ogg|webm|exe|dll|bin|zip|7z|rar|gz|tgz|tar|docx?|xlsx?|pptx?|woff2?|ttf|otf|sqlite3?)$/i
const legacyTextExtensions = /\.(?:txt|md|log|csv|tsv|ini|cfg|conf|bat|cmd|ps1|json|xml|ya?ml|html?|css|js|ts|py|c|h|cpp|cs)$/i
const reservedOnWindows = /[. ]$|^(?:con|prn|aux|nul|conin\$|conout\$|(?:com|lpt)[1-9¹²³])\s*(?:\.|$)/i

function fileDiskStamp(entry) {
  return entry?.isFile() ? `${entry.mtimeNs}:${entry.ctimeNs}:${entry.size}:${entry.ino}` : null
}

async function findChangedEditorFiles(files) {
  if (!Array.isArray(files)) return []
  const changes = await Promise.all(files.map(async (item) => {
    if (typeof item?.file !== 'string' || !isAbsolute(item.file)) return
    let diskStamp
    try {
      diskStamp = fileDiskStamp(await statFile(item.file, { bigint: true }))
    } catch (error) {
      if (error.code !== 'ENOENT' && error.code !== 'ENOTDIR') return
      diskStamp = null
    }
    if (diskStamp !== item.diskStamp) return { file: item.file, diskStamp }
  }))
  return changes.filter(Boolean)
}

async function readFilePreview(file, size) {
  const unsupported = { preview: 'unsupported', content: '此文件不可打开。' }
  if (binaryExtensions.test(file) || imageTypes.has(extname(file).toLowerCase())) return unsupported
  const bytes = Buffer.alloc(Math.min(size, previewLimit))
  let length = 0
  try {
    const handle = await openFileForRead(file, 'r')
    try {
      while (length < bytes.length) {
        const { bytesRead } = await handle.read(bytes, length, bytes.length - length, length)
        if (bytesRead === 0) break
        length += bytesRead
      }
    } finally {
      await handle.close()
    }
  } catch (error) {
    if (error.code === 'EACCES' || error.code === 'EPERM') return unsupported
    throw error
  }
  const prefix = bytes.subarray(0, length)
  const truncated = size > previewLimit && length === previewLimit
  let encoding = prefix[0] === 0xff && prefix[1] === 0xfe ? 'utf-16le'
    : prefix[0] === 0xfe && prefix[1] === 0xff ? 'utf-16be' : 'utf-8'
  const bom = encoding !== 'utf-8' || (prefix[0] === 0xef && prefix[1] === 0xbb && prefix[2] === 0xbf)
  let content
  try {
    content = new TextDecoder(encoding, { fatal: true }).decode(prefix, { stream: truncated })
  } catch {
    if (bom || !legacyTextExtensions.test(file) || prefix.includes(0)) return unsupported
    try {
      content = new TextDecoder('gb18030', { fatal: true }).decode(prefix, { stream: truncated })
      encoding = 'gb18030'
    } catch {
      return unsupported
    }
  }
  if (/[\x00-\x08\x0b\x0e-\x1f]/.test(content)) return unsupported
  return { preview: 'text', content, truncated, textFormat: { encoding, bom }, bytes: prefix }
}

function preserveTextNewlines(next, previous) {
  const before = previous.split(/(\r\n|\n|\r)/)
  const lines = next.split(/\r\n?|\n/)
  const beforeCount = (before.length + 1) / 2
  let commonStart = 0
  while (commonStart < Math.min(beforeCount, lines.length) && lines[commonStart] === before[commonStart * 2]) commonStart++
  let newEnd = lines.length
  let oldEnd = beforeCount
  while (newEnd > commonStart && oldEnd > commonStart && lines[newEnd - 1] === before[(oldEnd - 1) * 2]) {
    newEnd--
    oldEnd--
  }
  const fallback = before[1] || '\n'
  return lines.map((line, index) => {
    if (index === lines.length - 1) return line
    const oldIndex = index >= newEnd ? index + oldEnd - newEnd : index
    const ending = (index >= newEnd || oldIndex < oldEnd) && before[oldIndex * 2 + 1]
    return line + (ending || fallback)
  }).join('')
}

function encodeTextFile(text, { encoding, bom }) {
  if (encoding === 'gb18030') {
    const input = Buffer.from(text, 'utf8')
    const command = '[Console]::InputEncoding=[Text.UTF8Encoding]::new($false); ' +
      '$encoding=[Text.Encoding]::GetEncoding(54936,[Text.EncoderFallback]::ExceptionFallback,[Text.DecoderFallback]::ExceptionFallback); ' +
      '$bytes=$encoding.GetBytes([Console]::In.ReadToEnd()); [Console]::OpenStandardOutput().Write($bytes,0,$bytes.Length)'
    const result = process.platform === 'win32'
      ? spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', command], { input, windowsHide: true, maxBuffer: 16 * 1024 * 1024 })
      : spawnSync('iconv', ['-f', 'UTF-8', '-t', 'GB18030'], { input, maxBuffer: 16 * 1024 * 1024 })
    if (result.status !== 0 || new TextDecoder('gb18030').decode(result.stdout) !== text) {
      throw new Error('无法用原来的 GB18030 编码保存此内容。')
    }
    return result.stdout
  }
  const bytes = Buffer.from(text, encoding === 'utf-8' ? 'utf8' : 'utf16le')
  if (encoding === 'utf-16be') bytes.swap16()
  return bom ? Buffer.concat([Buffer.from(encoding === 'utf-16be' ? [0xfe, 0xff]
    : encoding === 'utf-16le' ? [0xff, 0xfe] : [0xef, 0xbb, 0xbf]), bytes]) : bytes
}

function cleanName(name) {
  const n = String(name ?? '').trim()
  if (!n || n === '.' || n === '..') return ''
  if (/[\\/:*?"<>|\x00-\x1f]/.test(n) || (process.platform === 'win32' && reservedOnWindows.test(n))) return ''
  return n
}

async function importDroppedFile(request, directory, name) {
  const temporaryDirectory = await mkdtemp(join(directory, '.csay-import-'))
  const temporaryFile = join(temporaryDirectory, 'file')
  try {
    await pipeline(request, createWriteStream(temporaryFile, { flags: 'wx' }))
    const extension = extname(name)
    const stem = name.slice(0, name.length - extension.length)
    for (let index = 0; ; index++) {
      const path = join(directory, index ? `${stem} (${index})${extension}` : name)
      try {
        await copyFile(temporaryFile, path, fsConstants.COPYFILE_EXCL)
        return path
      } catch (error) {
        if (error.code !== 'EEXIST' && error.code !== 'EISDIR') throw error
      }
    }
  } finally {
    await rm(temporaryDirectory, { recursive: true, force: true })
  }
}

function replaceSourceFile(path, previous, next) {
  const actual = readFileSync(path)
  if (Buffer.isBuffer(previous) ? !actual.equals(previous) : actual.toString('utf8') !== previous) {
    const error = new Error(`文件已在其他窗口修改：${path}`)
    error.status = 409
    throw error
  }
  const temporary = join(dirname(path), `.csay-${randomUUID()}.tmp`)
  try {
    writeFileSync(temporary, next, { encoding: 'utf8', flag: 'wx', mode: statSync(path).mode })
    renameSync(temporary, path)
  } finally {
    rmSync(temporary, { force: true })
  }
}

function saveEditorText(file, content, textFormat, nextBytes, previousBytes, restored) {
  if (nextBytes === null) return {}
  let version
  let historyError
  let diskStamp
  try { version = prepareTimelineVersion(file, content, textFormat, restored) }
  catch (error) { historyError = error }
  try {
    replaceSourceFile(file, previousBytes, nextBytes)
  } catch (error) {
    try { version?.discard() } catch {}
    throw error
  }
  try { diskStamp = fileDiskStamp(statSync(file, { bigint: true, throwIfNoEntry: false })) } catch {}
  try {
    if (historyError) throw historyError
    return { diskStamp, timelineVersion: version.commit() }
  } catch (error) {
    try { version?.discard() } catch {}
    return { diskStamp, timelineError: '文件已保存，时间线记录未能完成：' + error.message }
  }
}

function projectFile(dir) {
  try {
    const found = readdirSync(dir).filter((f) => f.endsWith('.csayproj')).sort()[0]
    if (found) return join(dir, found)
  } catch {}
  return join(dir, PROJECT_FILE)
}

function defaultProject(dir) {
  const name = basename(dir) || 'Csay 项目'
  return { name, entry: '', output: name, version: '0.2.0', exclude: [], resources: [], dependencies: [], beforeBuild: '', afterBuild: '', targets: [] }
}

function loadProjectInfo(dir) {
  const path = projectFile(dir)
  const fallback = defaultProject(dir)
  if (!existsSync(path)) return { path, exists: false, project: fallback }
  try {
    const data = JSON.parse(readFileSync(path, 'utf8'))
    return {
      path,
      exists: true,
      project: {
        name: String(data.name || fallback.name),
        entry: String(data.entry || fallback.entry),
        output: String(data.output || fallback.output),
        version: String(data.version || fallback.version),
        exclude: Array.isArray(data.exclude) ? data.exclude.map((x) => String(x)) : [],
        resources: Array.isArray(data.resources) ? data.resources.map((x) => String(x)) : [],
        dependencies: Array.isArray(data.dependencies) ? data.dependencies.map((x) => String(x)) : [],
        beforeBuild: String(data.beforeBuild ?? ''),
        afterBuild: String(data.afterBuild ?? ''),
        targets: Array.isArray(data.targets)
          ? data.targets.map((t) => ({ name: String(t?.name ?? ''), entry: String(t?.entry ?? ''), output: String(t?.output ?? '') }))
          : [],
      },
    }
  } catch (e) {
    return { path, exists: true, project: fallback, error: '项目文件不是合法 JSON：' + String(e.message ?? e) }
  }
}

function normalizeTarget(dir, raw) {
  const entry = String(raw?.entry || '').replace(/\\/g, '/')
  const output = cleanName(raw?.output)
  if (!entry) throw new Error('多目标缺少入口文件')
  if (!output) throw new Error('多目标缺少输出文件名：' + entry)
  const entryPath = resolve(dir, entry)
  const rel = relative(dir, entryPath)
  if (!rel || rel.startsWith('..') || rel.includes(':')) throw new Error('入口文件必须位于项目目录内：' + entry)
  if (extname(entryPath) !== '.csay') throw new Error('入口文件必须是 .csay：' + entry)
  if (!existsSync(entryPath)) throw new Error('入口文件不存在：' + entry)
  return {
    name: cleanName(raw?.name) || output,
    entry: rel.replace(/\\/g, '/'),
    output,
  }
}

function normalizeProject(dir, input) {
  const fallback = defaultProject(dir)
  const name = cleanName(input?.name) || fallback.name
  const version = String(input?.version || fallback.version).replace(/[^0-9A-Za-z._-]/g, '') || '0.2.0'
  const exclude = (Array.isArray(input?.exclude) ? input.exclude : [])
    .map((x) => String(x).trim().replace(/\\/g, '/').replace(/^\/+/, ''))
    .filter((x) => x !== '')
  for (const pattern of exclude) {
    if (pattern.startsWith('..') || pattern.includes(':')) throw new Error('排除规则必须是项目目录内的相对路径：' + pattern)
  }
  const resources = (Array.isArray(input?.resources) ? input.resources : [])
    .map((x) => String(x).trim().replace(/\\/g, '/').replace(/^\/+/, ''))
    .filter((x) => x !== '')
  for (const rel of resources) {
    if (rel === '.' || rel === 'build' || rel.startsWith('build/')) throw new Error('资源路径不能是 build：' + rel)
    if (rel.startsWith('..') || rel.includes(':')) throw new Error('资源必须位于项目目录内：' + rel)
    if (!existsSync(resolve(dir, rel))) throw new Error('资源不存在：' + rel)
  }
  const dependencies = (Array.isArray(input?.dependencies) ? input.dependencies : [])
    .map((x) => String(x).trim().replace(/\\/g, '/'))
    .filter((x) => x !== '')
  for (const rel of dependencies) {
    const dep = resolve(dir, rel)
    if (dep === dir) throw new Error('项目不能依赖自己')
    if (!existsSync(join(dep, PROJECT_FILE))) throw new Error('依赖项目不存在或没有 ' + PROJECT_FILE + '：' + rel)
  }
  const rawTargets = Array.isArray(input?.targets) ? input.targets : []
  let targets = rawTargets.map((t) => normalizeTarget(dir, t))
  const output = cleanName(input?.output) || name
  if (!targets.length) {
    const entry = String(input?.entry || fallback.entry).replace(/\\/g, '/')
    if (!entry) throw new Error('请选择项目入口文件')
    const entryPath = resolve(dir, entry)
    const rel = relative(dir, entryPath)
    if (!rel || rel.startsWith('..') || rel.includes(':')) throw new Error('入口文件必须位于项目目录内')
    if (extname(entryPath) !== '.csay') throw new Error('入口文件必须是 .csay')
    if (!existsSync(entryPath)) throw new Error('入口文件不存在：' + entry)
    targets = [{ name: output, entry: rel.replace(/\\/g, '/'), output }]
  }
  const seenName = new Set()
  const seenOutput = new Set()
  for (const target of targets) {
    if (seenName.has(target.name)) throw new Error('多目标名称重复：' + target.name)
    if (seenOutput.has(target.output)) throw new Error('多目标输出文件名重复：' + target.output)
    seenName.add(target.name)
    seenOutput.add(target.output)
  }
  const beforeBuild = String(input?.beforeBuild ?? '').trim()
  const afterBuild = String(input?.afterBuild ?? '').trim()
  return { name, entry: targets[0].entry, output: targets[0].output, version, exclude, resources, dependencies, beforeBuild, afterBuild, targets }
}

function globRegExp(pattern) {
  const p = pattern.replace(/\\/g, '/')
  let out = '^'
  for (let i = 0; i < p.length; i++) {
    const ch = p[i]
    if (ch === '*') {
      if (p[i + 1] === '*') {
        out += '.*'
        i++
        if (p[i + 1] === '/') i++
      } else {
        out += '[^/]*'
      }
    } else if (ch === '?') {
      out += '[^/]'
    } else {
      out += ch.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    }
  }
  return new RegExp(out + '$')
}

function isExcluded(rel, patterns) {
  return patterns.some((pattern) => globRegExp(pattern).test(rel.replace(/\\/g, '/')))
}

function runProjectHook(command, dir, label) {
  const r = spawnSync(command, {
    cwd: dir, shell: true, windowsHide: background, stdio: background ? 'pipe' : 'inherit',
    encoding: 'utf8', env: { ...process.env, CSAY_NO_PAUSE: '1' },
  })
  if (r.error !== undefined) throw new Error(`${label}无法启动：${r.error.message}`)
  if (r.status !== 0) {
    const output = (r.stderr || r.stdout || '').trim()
    throw new Error(`${label}失败，退出码：${r.status ?? '未知'}` + (output ? '\n' + output : ''))
  }
}

function dependencyBuildKey(dir, dep) {
  return relative(dir, dep).replace(/\\/g, '/').replace(/\.\./g, 'up').replace(/[^0-9A-Za-z_.-]+/g, '_') || basename(dep)
}

function buildProjectDependencies(dir, dependencies) {
  for (const rel of dependencies) {
    const dep = resolve(dir, rel)
    console.log('依赖项目：' + dep)
    const r = spawnSync(process.execPath, [join(ROOT, 'src/cli.ts'), '--project', dep, '--build'], {
      cwd: ROOT,
      windowsHide: background,
      stdio: background ? 'pipe' : 'inherit',
      encoding: 'utf8',
      env: { ...process.env, CSAY_NO_PAUSE: '1', CSAY_BUILD_DIR: join(BUILD, 'deps', dependencyBuildKey(dir, dep)) },
    })
    if (r.error !== undefined) throw new Error('依赖项目无法启动：' + r.error.message)
    if (r.status !== 0) {
      const output = (r.stderr || r.stdout || '').trim()
      throw new Error('依赖项目失败：' + rel + '（退出码 ' + (r.status ?? '未知') + '）' + (output ? '\n' + output : ''))
    }
  }
}

async function packageProject(dir, input) {
  const { loadProgram, findCompiler, generate, compile } = await loadCompiler()
  const { verifyPackage } = await import('./包校验.mjs')
  const project = normalizeProject(dir, input)
  if (project.dependencies.length > 0) buildProjectDependencies(dir, project.dependencies)
  if (project.beforeBuild) runProjectHook(project.beforeBuild, dir, '构建前命令')
  const info = loadProjectInfo(dir)
  const targets = project.targets
  const multi = targets.length > 1
  const stage = join(BUILD, 'package', project.output)
  rmSync(stage, { recursive: true, force: true })
  mkdirSync(stage, { recursive: true })
  const cc = findCompiler(undefined, true)
  const built = []
  for (const target of targets) {
    const entry = resolve(dir, target.entry)
    if (!existsSync(entry)) throw new Error('入口文件不存在：' + target.entry)
    const loaded = loadProgram(entry)
    const errors = loaded.diags.filter((d) => d.severity === 'error')
    if (errors.length) {
      const first = errors[0]
      throw new Error(`编译失败（${target.name}）：第 ${first.line} 行，第 ${first.col} 列 — ${first.message}`)
    }
    const targetStage = multi ? join(stage, target.name) : stage
    mkdirSync(targetStage, { recursive: true })
    for (const rel of project.resources || []) {
      const src = resolve(dir, rel)
      const dest = join(targetStage, rel)
      mkdirSync(dirname(dest), { recursive: true })
      cpSync(src, dest, { recursive: true })
    }
    const cPath = join(BUILD, 'package', (multi ? target.name + '-' : '') + target.output + '.c')
    const exePath = join(targetStage, target.output + '.exe')
    writeFileSync(cPath, generate(loaded.unit, basename(entry)).code, 'utf8')
    compile(cc, cPath, exePath, BUILD)

    const sourceDir = join(targetStage, '源码')
    for (const f of loaded.files) {
      const rel = relative(dir, f)
      if (!rel || rel.startsWith('..') || rel.includes(':')) continue
      if (isExcluded(rel, project.exclude)) continue
      const dest = join(sourceDir, rel)
      mkdirSync(dirname(dest), { recursive: true })
      copyFileSync(f, dest)
    }
    writeFileSync(join(targetStage, 'README.txt'), [
      project.name + (multi ? ' · ' + target.name : ''),
      '版本：' + project.version,
      '入口：' + target.entry,
      '',
      '运行：双击 ' + target.output + '.exe',
      '源码在 源码/ 目录。',
      '',
    ].join('\r\n'), 'utf8')
    built.push({ name: target.name, entry: target.entry, output: target.output, exe: exePath })
  }
  if (project.afterBuild) runProjectHook(project.afterBuild, dir, '构建后命令')
  if (info.exists) {
    copyFileSync(info.path, join(stage, basename(info.path)))
  }
  if (multi) {
    writeFileSync(join(stage, 'README.txt'), [
      project.name,
      '版本：' + project.version,
      '',
      '目标：',
      ...built.map((t) => '- ' + t.name + '：' + t.entry + ' → ' + t.output + '.exe'),
      '',
    ].join('\r\n'), 'utf8')
  }

  mkdirSync(DIST, { recursive: true })
  const zipPath = join(DIST, `${project.output}-${project.version}.zip`)
  rmSync(zipPath, { force: true })
  const ps = `Compress-Archive -Path '${stage.replace(/'/g, "''")}\\*' -DestinationPath '${zipPath.replace(/'/g, "''")}' -Force`
  execFileSync('powershell.exe', ['-NoProfile', '-Command', ps], { windowsHide: true })
  let verified
  try {
    verified = verifyPackage(zipPath, stage)
  } catch (err) {
    rmSync(zipPath, { force: true })
    throw err
  }
  return { ok: true, zip: zipPath, exe: built[0]?.exe, targets: built, project, output: '已打包：' + zipPath + `（校验 ${verified.files} 个文件）` }
}

const server = http.createServer((req, res) => {
  handleRequest(req, res).catch((error) => {
    if (res.headersSent) return res.destroy(error)
    json(res, error.status ?? 500, { error: String(error.message ?? error) })
  })
})

async function handleRequest(req, res) {
  const host = req.headers.host?.toLowerCase()
  const port = req.socket.localPort
  if (host !== '127.0.0.1:' + port && host !== 'localhost:' + port) {
    return json(res, 403, { error: '请使用 Csay 编辑器的本机地址。' })
  }
  const url = new URL(req.url ?? '/', 'http://127.0.0.1')

  if (req.method === 'POST' && url.pathname.startsWith('/api/')) {
    const origin = req.headers.origin
    if (origin && origin !== 'http://' + host) return json(res, 403, { error: '请从 Csay 编辑器页面发起此操作。' })
    const isFileImport = url.pathname === '/api/import-file'
    const contentType = isFileImport ? 'application/octet-stream' : 'application/json'
    if (req.headers['content-type']?.split(';', 1)[0].trim().toLowerCase() !== contentType) {
      return json(res, 415, { error: isFileImport ? '请求需要文件内容。' : '请求需要 JSON 内容。' })
    }
  }

  if (req.method === 'GET' && url.pathname.startsWith('/codemirror/')) {
    const rel = decodeURIComponent(url.pathname.slice('/codemirror/'.length))
    if (!rel || rel.includes('..') || rel.includes('\\') || rel.includes('/')) return json(res, 404, { error: 'not found' })
    const file = join(ROOT, 'tools', 'codemirror', rel)
    if (!existsSync(file)) return json(res, 404, { error: 'not found' })
    const type = rel.endsWith('.css') ? 'text/css; charset=utf-8' : 'application/javascript; charset=utf-8'
    res.writeHead(200, { 'Content-Type': type, 'Cache-Control': 'no-store' })
    res.end(readFileSync(file))
    return
  }
  if (req.method === 'GET' && url.pathname.startsWith('/editor/')) {
    const rel = decodeURIComponent(url.pathname.slice('/editor/'.length))
    if (!/^[\w.-]+\.(js|css)$/.test(rel)) return json(res, 404, { error: 'not found' })
    const file = rel === 'name-match.js' ? join(ROOT, 'src', rel) : join(ROOT, 'tools', 'editor', rel)
    if (!existsSync(file)) return json(res, 404, { error: 'not found' })
    const type = rel.endsWith('.css') ? 'text/css; charset=utf-8' : 'application/javascript; charset=utf-8'
    res.writeHead(200, { 'Content-Type': type, 'Cache-Control': 'no-store' })
    res.end(readFileSync(file))
    return
  }
  if (req.method === 'GET' && url.pathname === '/') {
    if (editorPages.size === 0) scheduleEditorExit(editorStartupGrace)
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' })
    const html = readFileSync(join(ROOT, 'tools', 'editor.html'), 'utf8')
    res.end(html.replace('</head>', '<meta name="csay-editor-instance" content="' + instance + '">\n</head>'))
    return
  }

  if (req.method === 'GET' && url.pathname === '/api/health') {
    res.setHeader('Cache-Control', 'no-store')
    return json(res, 200, { app: 'csay-editor', workspace: WORKSPACE, file: FILE, openFile: !!initialUnityProject, build, instance, background })
  }

  if (req.method === 'POST' && url.pathname === '/api/editor-session') {
    const { page, closed, files } = await readJson(req)
    if (typeof page !== 'string' || !/^[0-9a-f-]{36}$/.test(page)) {
      return json(res, 400, { error: '编辑器页面标识无效。' })
    }
    if (background && !closedEditorPages.has(page)) {
      if (closed === true) {
        editorPages.delete(page)
        closedEditorPages.add(page)
        // 丢弃页面关闭前已发出、比关闭通知晚到的请求。
        setTimeout(() => closedEditorPages.delete(page), 15_000).unref()
      } else {
        editorPages.set(page, Date.now() + pageLease)
      }
      scheduleEditorExit()
    }
    const changes = closed === true ? [] : await findChangedEditorFiles(files)
    return json(res, 200, { instance, changes })
  }

  if (req.method === 'GET' && url.pathname === '/api/editor-events') {
    const workspace = url.searchParams.get('workspace')
    if (!initialUnityProject || !workspace || relative(WORKSPACE, workspace) !== '') return json(res, 404, { error: '工程不匹配' })
    res.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-store' })
    res.write(': ready\n\n')
    editorViews.add(res)
    res.on('close', () => editorViews.delete(res))
    return
  }

  if (req.method === 'GET' && url.pathname === '/api/unity-feedback') {
    const path = url.searchParams.get('dir')
    const project = path && findUnityProject(path)
    if (!project) return json(res, 404, { error: '当前文件夹不是 Unity 工程。' })
    async function report(name) {
      try {
        return JSON.parse(await readTextFile(join(project.root, 'Library', name), 'utf8'))
      } catch (error) {
        if (error.code === 'ENOENT') return null
        throw error
      }
    }
    const [generation, compilation] = await Promise.all([report('CsayEditorGeneration.json'), report('CsayEditorCompilation.json')])
    res.setHeader('Cache-Control', 'no-store')
    return json(res, 200, { generation, compilation })
  }

  if (req.method === 'POST' && url.pathname === '/api/open-file') {
    const body = await readJson(req)
    const file = resolve(String(body.file ?? ''))
    const project = findUnityAssetProject(file)
    if (!initialUnityProject || !project || relative(WORKSPACE, project.assets) !== '' || extname(file) !== '.csay' ||
        !statSync(file, { throwIfNoEntry: false })?.isFile()) return json(res, 404, { error: '工程中没有这个脚本' })
    const view = [...editorViews].reverse().find((client) => !client.destroyed && !client.writableEnded)
    if (!view) return json(res, 200, { ok: false })
    const line = Number.isSafeInteger(body.line) && body.line > 0 ? body.line : 0
    const column = Number.isSafeInteger(body.column) && body.column > 0 ? body.column : 0
    view.write(`data: ${JSON.stringify({ file, line, column })}\n\n`)
    return json(res, 200, { ok: true })
  }

  if (req.method === 'GET' && (url.pathname === '/docs' || url.pathname.startsWith('/docs/'))) {
    const raw = url.pathname === '/docs' ? '' : url.pathname.slice('/docs/'.length)
    let id = ''
    try {
      id = decodeURIComponent(raw)
    } catch {
      id = ''
    }
    const { renderDocsPage } = await loadDocs()
    const page = renderDocsPage(id)
    if (page === null) {
      res.writeHead(302, { Location: '/docs' })
      res.end()
      return
    }
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' })
    res.end(page)
    return
  }

  if (req.method === 'GET' && url.pathname === '/api/load') {
    const requested = url.searchParams.get('file') ?? FILE
    if (!requested) return json(res, 404, { error: '没有打开文件' })
    const f = resolve(requested)
    const entry = statSync(f, { bigint: true, throwIfNoEntry: false })
    if (!entry?.isFile()) return json(res, 404, { error: '文件不存在' })
    const dir = dirname(f)
    const unityProject = findUnityAssetProject(f)
    const type = extname(f).toLowerCase()
    const { bytes: _, ...data } = extname(f) === '.csay'
      ? { content: readFileSync(f, 'utf8').replace(/^\uFEFF/, '') }
      : imageTypes.has(type) ? { preview: 'image', content: '' } : await readFilePreview(f, Number(entry.size))
    res.setHeader('Cache-Control', 'no-store')
    res.setHeader('X-Content-Type-Options', 'nosniff')
    return json(res, 200, { file: f, name: basename(f), dir, unityProject, diskStamp: fileDiskStamp(entry), ...data })
  }

  if (req.method === 'GET' && url.pathname === '/api/image') {
    const file = resolve(url.searchParams.get('file') || '')
    const type = imageTypes.get(extname(file).toLowerCase())
    if (!type || !statSync(file, { throwIfNoEntry: false })?.isFile()) {
      return json(res, 404, { error: '此图片不可打开。' })
    }
    res.writeHead(200, {
      'Content-Type': type, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff',
      'Cross-Origin-Resource-Policy': 'same-origin',
      'Content-Security-Policy': "default-src 'none'; img-src data:; style-src 'unsafe-inline'; sandbox",
    })
    await pipeline(createReadStream(file), res)
    return
  }

  if (req.method === 'POST' && url.pathname === '/api/markdown-preview') {
    const { file, text } = await readJson(req)
    if (typeof file !== 'string' || extname(file).toLowerCase() !== '.md' || typeof text !== 'string') {
      return json(res, 400, { error: '请选择 Markdown 文件。' })
    }
    const { renderMarkdownPreview } = await loadDocs()
    return json(res, 200, { html: renderMarkdownPreview(text, resolve(file)) })
  }

  if (req.method === 'GET' && url.pathname === '/api/tree') {
    const requested = resolve(url.searchParams.get('dir') || WORKSPACE)
    let directory = statSync(requested, { throwIfNoEntry: false })
    if (!directory && url.searchParams.get('picked') === '1') {
      // Windows can return a just-created shell item before it is visible on disk.
      for (let attempt = 0; !directory && attempt < 8; attempt++) {
        await delay(125)
        directory = statSync(requested, { throwIfNoEntry: false })
      }
    }
    if (!directory?.isDirectory()) return json(res, 404, { error: '文件夹不存在' })
    const unityProject = findUnityProject(requested)
    const dir = unityProject?.root === requested ? unityProject.assets : requested
    return json(res, 200, {
      dir,
      name: basename(dir),
      unityProject,
      editorEvents: !!unityProject && !!initialUnityProject && relative(WORKSPACE, unityProject.assets) === '',
      parent: dirname(dir) === dir ? null : dirname(dir),
      entries: buildTree(dir),
    })
  }

  if (url.pathname === '/api/timeline-settings') {
    if (req.method === 'GET') return json(res, 200, { limit: getTimelineLimit() })
    if (req.method === 'POST') {
      const { limit, previousLimit } = await readJson(req)
      if (!Number.isSafeInteger(limit) || limit < 1) {
        return json(res, 400, { error: '保留数量须为正整数。' })
      }
      return json(res, 200, setTimelineLimit(limit, previousLimit))
    }
  }

  if (url.pathname === '/api/timeline' && req.method === 'GET') {
    const file = url.searchParams.get('file')
    if (!file) return json(res, 400, { error: '请选择文件。' })
    const id = url.searchParams.get('id')
    return json(res, 200, id === null
      ? { versions: listTimeline(resolve(file)) }
      : { version: readTimelineVersion(resolve(file), id) })
  }

  if (url.pathname === '/api/timeline' && req.method === 'POST') {
    const { file, id, action, name } = await readJson(req)
    if (typeof file !== 'string' || !file) return json(res, 400, { error: '请选择文件。' })
    if (action === 'delete') {
      deleteTimelineVersion(resolve(file), id)
      return json(res, 200, { ok: true })
    }
    if (action !== 'rename' || typeof name !== 'string' || !name.trim() || name.trim().length > 120) {
      return json(res, 400, { error: '请输入 1 到 120 个字符的记录名称。' })
    }
    return json(res, 200, { version: renameTimelineVersion(resolve(file), id, name.trim()) })
  }

  if (req.method === 'POST' && url.pathname === '/api/save') {
    const body = await readJson(req)
    const f = resolve(String(body.file ?? ''))
    const entry = statSync(f, { bigint: true, throwIfNoEntry: false })
    if (!entry?.isFile()) return json(res, 404, { error: '文件已移动或删除，请从文件树重新打开。' })
    const restored = body.restoreId === undefined ? null : readTimelineVersion(f, body.restoreId)
    const text = restored?.content ?? String(body.content ?? '')
    if (extname(f) !== '.csay') {
      if (imageTypes.has(extname(f).toLowerCase())) return json(res, 400, { error: '请在图片面板另存图片副本。' })
      const data = await readFilePreview(f, Number(entry.size))
      if (data.preview !== 'text' || data.truncated) return json(res, 400, { error: '此文件不能作为完整文本保存。' })
      if (data.content !== body.baseContent || data.textFormat.encoding !== body.textFormat?.encoding || data.textFormat.bom !== body.textFormat?.bom) {
        return json(res, 409, { error: '磁盘上的文件已修改，请重新打开后合并改动。' })
      }
      const textFormat = restored?.textFormat ?? data.textFormat
      const content = restored ? text : preserveTextNewlines(text, data.content)
      const changed = content !== data.content || textFormat.encoding !== data.textFormat.encoding || textFormat.bom !== data.textFormat.bom
      const nextBytes = changed ? encodeTextFile(content, textFormat) : null
      const result = saveEditorText(f, content, textFormat, nextBytes, data.bytes, restored !== null)
      return json(res, 200, { ok: true, file: f, content, textFormat, ...result, diskStamp: result.diskStamp ?? fileDiskStamp(entry) })
    }
    const previousBytes = readFileSync(f)
    const previous = previousBytes.toString('utf8').replace(/^\uFEFF/, '')
    const content = !restored && previous.replace(/\r\n?/g, '\n') === text ? previous : text
    if (previous !== content || restored) {
      if (typeof body.baseContent === 'string' && previous !== body.baseContent) {
        return json(res, 409, { error: '磁盘上的文件已修改。本次未保存，请先保留当前编辑内容，再重新打开文件合并改动。' })
      }
    }
    const nextBytes = previous === content ? null : content
    const result = saveEditorText(f, content, null, nextBytes, previousBytes, restored !== null)
    return json(res, 200, { ok: true, file: f, content, ...result, diskStamp: result.diskStamp ?? fileDiskStamp(entry) })
  }

  if (req.method === 'POST' && url.pathname === '/api/import-file') {
    const directory = resolve(url.searchParams.get('dir') || WORKSPACE)
    if (!statSync(directory, { throwIfNoEntry: false })?.isDirectory()) return json(res, 400, { error: '目标文件夹不存在。' })
    const name = url.searchParams.get('name')
    if (!cleanName(name) || /[\x00-\x1f]/.test(name) || (process.platform === 'win32' && reservedOnWindows.test(name))) {
      return json(res, 400, { error: '文件名无效。' })
    }
    const path = await importDroppedFile(req, directory, name)
    return json(res, 201, { path })
  }

  if (req.method === 'POST' && url.pathname === '/api/new') {
    const body = await readJson(req)
    const dir = resolve(String(body.dir ?? WORKSPACE))
    if (!existsSync(dir) || !statSync(dir).isDirectory()) return json(res, 400, { error: '目标文件夹不存在' })
    const name = cleanName(body.name)
    if (!name) return json(res, 400, { error: '文件名不能为空，也不能包含 \\ / : * ? " < > |' })
    const kind = body.kind === 'dir' ? 'dir' : 'file'
    const fileName = kind === 'file' && !body.exactName && !extname(name) && !name.startsWith('.') ? name + '.csay' : name
    const target = join(dir, fileName)
    if (existsSync(target)) return json(res, 409, { error: '同名文件或文件夹已存在' })
    try {
      if (kind === 'dir') mkdirSync(target)
      else writeFileSync(target, extname(target) === '.csay' ? '// 新文件\n打印("你好");\n' : '', { encoding: 'utf8', flag: 'wx' })
    } catch (e) {
      return json(res, 500, { error: '创建失败：' + String(e.message ?? e) })
    }
    return json(res, 200, { ok: true, path: target, dir: kind === 'dir' })
  }

  if (req.method === 'POST' && url.pathname === '/api/delete') {
    const body = await readJson(req)
    const p = resolve(String(body.path ?? ''))
    const root = resolve(String(body.root ?? WORKSPACE))
    const unity = findUnityAssetProject(p)
    const relativeTarget = relative(root, p)
    if (!relativeTarget || relative(ROOT, p) === '' || (unity && relative(unity.assets, p) === '') || dirname(p) === p) {
      return json(res, 400, { error: '不能删除这个目录' })
    }
    if (relativeTarget === '..' || relativeTarget.startsWith('..' + sep) || isAbsolute(relativeTarget)) {
      return json(res, 400, { error: '只能删除当前工作区中的文件或文件夹。' })
    }
    const entry = statSync(p, { throwIfNoEntry: false })
    if (!entry) return json(res, 404, { error: '文件或文件夹不存在' })
    const permanent = body.permanent === true
    const paths = [p]
    if (unity && (entry.isDirectory() || extname(p).toLowerCase() !== '.meta') && existsSync(p + '.meta')) {
      paths.push(p + '.meta')
    }
    try {
      if (permanent) {
        rmSync(p, { recursive: entry.isDirectory() })
        if (paths.length > 1) rmSync(paths[1], { force: true })
      } else {
        await recyclePaths(paths)
        if (paths.some((path) => existsSync(path))) throw new Error('部分文件仍在原位置。')
      }
    } catch (error) {
      const deleted = !existsSync(p)
      const actionError = permanent ? '彻底删除失败：' : '移到回收站失败：'
      const detail = deleted && paths[1] && existsSync(paths[1]) ? '文件已移出工作区，Unity .meta 处理失败：' : actionError
      return json(res, 500, { deleted, error: detail + error.message })
    }
    return json(res, 200, { ok: true })
  }

  if (req.method === 'POST' && url.pathname === '/api/rename') {
    const body = await readJson(req)
    const p = resolve(String(body.path ?? ''))
    const unity = findUnityAssetProject(p)
    if (relative(ROOT, p) === '' || (unity && relative(unity.assets, p) === '') || dirname(p) === p) {
      return json(res, 400, { error: '不能重命名这个目录' })
    }
    if (!existsSync(p)) return json(res, 404, { error: '文件或文件夹不存在' })
    const isDir = statSync(p).isDirectory()
    const isSource = !isDir && extname(p) === '.csay'
    let name = cleanName(body.name)
    if (!name) return json(res, 400, { error: '名称不能为空，也不能包含 \\ / : * ? " < > |' })
    if (isSource && !name.endsWith('.csay')) name += '.csay'
    const target = join(dirname(p), name)
    if (target === p) return json(res, 200, { ok: true, path: p })
    if (existsSync(target)) return json(res, 409, { error: '同名文件或文件夹已存在' })
    const meta = p + '.meta'
    const targetMeta = target + '.meta'
    const hasUnitySidecar = unity && (isDir || extname(p).toLowerCase() !== '.meta')
    if (hasUnitySidecar && existsSync(targetMeta)) return json(res, 409, { error: '目标名称已有 Unity .meta 文件，请在 Unity 中核对该资产。' })
    let changes = []
    if (isDir || isSource) {
      const workspace = unity?.assets ?? resolve(String(body.workspace || dirname(p)))
      const { planImportRename } = await import('./editor-imports.mjs')
      changes = planImportRename(workspace, p, target, body.openFiles)
    }
    const undo = []
    try {
      if (hasUnitySidecar && existsSync(meta)) {
        renameSync(meta, targetMeta)
        undo.push(() => renameSync(targetMeta, meta))
      }
      renameSync(p, target)
      undo.push(() => renameSync(target, p))
      for (const change of changes) {
        if (change.before === change.after) continue
        replaceSourceFile(change.path, change.before, change.after)
        undo.push(() => replaceSourceFile(change.path, change.after, change.before))
      }
    } catch (e) {
      const recoveryErrors = []
      for (const restore of undo.reverse()) {
        try { restore() } catch (error) { recoveryErrors.push(error.message) }
      }
      const recovery = recoveryErrors.length ? '。部分文件未能恢复：' + recoveryErrors.join('；') : ''
      return json(res, 500, { error: '重命名失败：' + e.message + recovery })
    }
    let timelineError
    try { moveTimeline(p, target, isDir) }
    catch (error) { timelineError = '重命名已完成，时间线迁移未能完成：' + error.message }
    return json(res, 200, { ok: true, path: target, changes, timelineError })
  }

  if (req.method === 'POST' && url.pathname === '/api/reveal') {
    const body = await readJson(req)
    const p = resolve(String(body.path ?? ''))
    if (!existsSync(p)) return json(res, 404, { error: '文件或文件夹不存在' })
    try {
      if (statSync(p).isDirectory()) spawn('explorer.exe', [p], { detached: true, stdio: 'ignore' }).unref()
      else spawn('explorer.exe', ['/select,', p], { detached: true, stdio: 'ignore' }).unref()
    } catch (e) {
      return json(res, 500, { error: String(e.message ?? e) })
    }
    return json(res, 200, { ok: true })
  }

  if (req.method === 'POST' && url.pathname === '/api/pick') {
    const body = await readJson(req)
    const kind = body.kind === 'file' || body.kind === 'source' ? body.kind : 'folder'
    const result = await pickNative(kind, String(body.dir ?? WORKSPACE))
    return json(res, 200, result)
  }

  if (req.method === 'POST' && url.pathname === '/api/rename-symbol') {
    const body = await readJson(req)
    const f = resolve(String(body.file ?? ''))
    if (extname(f) !== '.csay') return json(res, 400, { error: '只能重命名 .csay 文件' })
    const next = String(body.next ?? '')
    if (!/^[A-Za-z_\u4e00-\u9fa5][A-Za-z0-9_\u4e00-\u9fa5]*$/.test(next)) {
      return json(res, 400, { error: '名字只能由字母、数字、下划线或汉字组成，且不能以数字开头' })
    }
    try {
      const { renameWorkspaceSymbol } = await loadSymbols()
      const d = renameWorkspaceSymbol(f, String(body.text ?? ''), Number(body.line), Number(body.col), next, String(body.workspace ?? ''))
      return json(res, d.error ? 400 : 200, d)
    } catch (e) {
      return json(res, 500, { error: '重命名失败：' + String(e.message ?? e) })
    }
  }

  if (req.method === 'POST' && url.pathname === '/api/sources') {
    const body = await readJson(req)
    const file = resolve(String(body.file ?? FILE ?? ''))
    const text = String(body.text ?? '')
    try {
      const { loadProgramSources } = await loadSymbols()
      return json(res, 200, { files: loadProgramSources(file, text, editorSourceOverride(body.buffers)) })
    } catch (e) {
      return json(res, 200, { files: [], error: String(e.message ?? e) })
    }
  }

  if (req.method === 'GET' && url.pathname === '/api/workspace-files') {
    const root = resolve(url.searchParams.get('dir') || WORKSPACE)
    if (!statSync(root, { throwIfNoEntry: false })?.isDirectory()) return json(res, 404, { error: '项目文件夹不存在。' })
    const files = []
    for await (const file of workspaceFiles(root)) {
      if (res.destroyed) return
      files.push(file)
    }
    return json(res, 200, { files })
  }

  if (req.method === 'POST' && url.pathname === '/api/search') {
    const body = await readJson(req)
    if (typeof body.query !== 'string' || !body.query || /[\r\n]/.test(body.query)) {
      return json(res, 400, { error: '请输入要查找的一行文字。' })
    }
    const root = resolve(String(body.dir || WORKSPACE))
    const file = typeof body.file === 'string' && body.file ? resolve(body.file) : null
    const textPreview = !!file && extname(file) !== '.csay'
    let replaceable = !textPreview
    const buffers = new Map(Object.entries(body.buffers ?? {}).filter(([, value]) => typeof value === 'string'))
    const needle = new RegExp(body.query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), body.matchCase ? 'gu' : 'giu')
    const results = []
    for await (const path of file ? [file] : workspaceFiles(root, true)) {
      if (res.destroyed) return
      let text
      if (!textPreview) {
        text = buffers.get(path) ?? (await readTextFile(path, 'utf8')).replace(/^\uFEFF/, '')
      } else {
        const entry = statSync(path, { throwIfNoEntry: false })
        if (!entry?.isFile()) return json(res, 404, { error: '文件不存在' })
        const data = await readFilePreview(path, entry.size)
        if (data.preview !== 'text') return json(res, 400, { error: '此文件不可打开。' })
        replaceable = !data.truncated
        text = buffers.get(path) ?? data.content
      }
      text = text.replace(/\r\n?/g, '\n')
      const lines = text.split('\n')
      let offset = 0
      for (let i = 0; i < lines.length; i++) {
        for (const match of lines[i].matchAll(needle)) {
          if (results.length >= 400) return json(res, 200, { results, truncated: true, replaceable })
          results.push({ path, line: i + 1, col: match.index + 1, offset: offset + match.index, value: match[0], text: lines[i] })
        }
        offset += lines[i].length + 1
      }
    }
    return json(res, 200, { results, truncated: false, replaceable })
  }

  if (req.method === 'POST' && url.pathname === '/api/check') {
    const body = await readJson(req)
    return json(res, 200, await analyzeText(String(body.text ?? ''), String(body.file ?? FILE ?? ''), editorSourceOverride(body.buffers)))
  }

  if (req.method === 'POST' && url.pathname === '/api/import-path') {
    const { file, target } = await readJson(req)
    if (typeof file !== 'string' || typeof target !== 'string' || extname(file) !== '.csay' || extname(target) !== '.csay' ||
        relative(file, target) === '' || !statSync(target, { throwIfNoEntry: false })?.isFile()) {
      return json(res, 400, { error: '请选择另一个存在的 .csay 文件。' })
    }
    const path = relative(dirname(file), target).replace(/\\/g, '/')
    return json(res, 200, { text: JSON.stringify(path).replaceAll('{', '\\{') })
  }

  if (req.method === 'POST' && url.pathname === '/api/format') {
    const body = await readJson(req)
    const { parse, printUnit } = await loadCompiler()
    const parsed = parse(String(body.text ?? ''))
    const err = parsed.diags.find((d) => d.severity === 'error')
    if (err) return json(res, 200, { ok: false, error: `第 ${err.line} 行，第 ${err.col} 列：${err.message}` })
    const indent = typeof body.indent === 'string' ? body.indent.slice(0, 8) : undefined
    const braceStyle = body.braceStyle === 'next' ? 'next' : 'same'
    const blankLines = typeof body.blankLines === 'boolean' ? body.blankLines : undefined
    const content = printUnit(parsed.unit, { indent, braceStyle, blankLines }).trimEnd()
    return json(res, 200, { ok: true, content: content + '\n' })
  }

  if (req.method === 'POST' && url.pathname === '/api/definition') {
    const body = await readJson(req)
    const file = resolve(String(body.file ?? FILE ?? ''))
    const text = String(body.text ?? '')
    try {
      const { findDefinition } = await loadSymbols()
      return json(res, 200, findDefinition(file, text, Number(body.line ?? 1), Number(body.col ?? 1)))
    } catch (e) {
      return json(res, 200, { found: false, name: '', definition: null, error: String(e.message ?? e) })
    }
  }

  if (req.method === 'POST' && url.pathname === '/api/references') {
    const body = await readJson(req)
    const file = resolve(String(body.file ?? FILE ?? ''))
    const text = String(body.text ?? '')
    try {
      const { findReferences } = await loadSymbols()
      return json(res, 200, findReferences(file, text, Number(body.line ?? 1), Number(body.col ?? 1), resolve(String(body.workspace ?? WORKSPACE))))
    } catch (e) {
      return json(res, 200, { found: false, name: '', refs: [], truncated: false, error: String(e.message ?? e) })
    }
  }

  if (req.method === 'POST' && url.pathname === '/api/run-snippet') {
    const body = await readJson(req)
    if (!existsSync(BUILD)) mkdirSync(BUILD, { recursive: true })
    const f = join(BUILD, '_snippet.csay')
    writeFileSync(f, String(body.code ?? ''), 'utf8')
    const r = await buildAndRun(f, true)
    return json(res, 200, r)
  }

  if (req.method === 'POST' && url.pathname === '/api/run') {
    const body = await readJson(req)
    const f = resolve(String(body.file ?? FILE))
    if (extname(f) !== '.csay') return json(res, 400, { error: '只能运行 .csay 文件' })
    if (!statSync(f, { throwIfNoEntry: false })?.isFile()) return json(res, 404, { error: '文件已移动或删除，请从文件树重新打开。' })
    if (readFileSync(f, 'utf8').replace(/^\uFEFF/, '') !== String(body.content ?? '')) {
      return json(res, 409, { error: '磁盘上的文件已修改，请重新打开后再运行。' })
    }
    const r = await buildAndRun(f)
    return json(res, 200, r)
  }

  if (req.method === 'POST' && url.pathname === '/api/debug/start') {
    const body = await readJson(req)
    if (typeof body.file !== 'string' || extname(body.file).toLowerCase() !== '.csay') {
      return json(res, 400, { error: '请选择要调试的 .csay 文件。' })
    }
    const file = resolve(body.file)
    if (!statSync(file, { throwIfNoEntry: false })?.isFile()) return json(res, 404, { error: '调试入口文件不存在。' })
    if (findUnityAssetProject(file)) return json(res, 400, { error: 'Unity 脚本由 Unity 编辑器执行和调试。' })
    if (readFileSync(file, 'utf8').replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n') !== body.content) {
      return json(res, 409, { error: '磁盘上的源码已变化，请重新打开后再调试。' })
    }
    const breakpoints = Object.create(null)
    for (const [path, lines] of Object.entries(body.breakpoints ?? {})) {
      if (extname(path).toLowerCase() !== '.csay' || !Array.isArray(lines) ||
          !lines.every((line) => Number.isSafeInteger(line) && line >= 1)) {
        return json(res, 400, { error: '断点文件或行号无效。' })
      }
      breakpoints[resolve(path)] = lines
    }
    const session = startDebugSession(file, breakpoints, body.stopOnEntry === true)
    return json(res, 200, { session: session.id, ...session.snapshot() })
  }

  if (req.method === 'GET' && url.pathname === '/api/debug') {
    const session = getDebugSession(url.searchParams.get('session'))
    if (!session) return json(res, 404, { error: '调试会话已经结束。' })
    res.setHeader('Cache-Control', 'no-store')
    return json(res, 200, session.snapshot(Number(url.searchParams.get('revision'))))
  }

  if (req.method === 'POST' && url.pathname === '/api/debug/command') {
    const { session: id, action, file, lines, input, text } = await readJson(req)
    const session = getDebugSession(id)
    if (!session) return json(res, 404, { error: '调试会话已经结束。' })
    if (action === 'input') {
      if (!Number.isSafeInteger(input) || input < 1 || typeof text !== 'string' || /[\r\n]/.test(text)) {
        return json(res, 400, { error: '一次只能提交一行程序输入。' })
      }
      return json(res, 200, await session.sendInput(input, text))
    }
    if (action === 'breakpoints') {
      if (typeof file !== 'string' || extname(file).toLowerCase() !== '.csay' || !Array.isArray(lines) ||
          !lines.every((line) => Number.isSafeInteger(line) && line >= 1)) {
        return json(res, 400, { error: '断点文件或行号无效。' })
      }
      return json(res, 200, await session.command(action, resolve(file), lines))
    }
    return json(res, 200, await session.command(action))
  }

  if (req.method === 'GET' && url.pathname === '/api/project') {
    const dir = resolve(url.searchParams.get('dir') || WORKSPACE)
    if (!existsSync(dir) || !statSync(dir).isDirectory()) return json(res, 404, { error: '项目文件夹不存在' })
    return json(res, 200, loadProjectInfo(dir))
  }

  if (req.method === 'POST' && url.pathname === '/api/project') {
    const body = await readJson(req)
    const dir = resolve(String(body.dir || WORKSPACE))
    try {
      const project = normalizeProject(dir, body.project)
      const target = body.path ? resolve(String(body.path)) : projectFile(dir)
      if (extname(target) !== '.csayproj') return json(res, 400, { error: '项目文件必须以 .csayproj 结尾' })
      writeFileSync(target, JSON.stringify(project, null, 2) + '\n', 'utf8')
      return json(res, 200, { ok: true, path: target, project })
    } catch (e) {
      return json(res, 400, { error: String(e.message ?? e) })
    }
  }

  if (req.method === 'POST' && url.pathname === '/api/package') {
    const body = await readJson(req)
    const dir = resolve(String(body.dir || WORKSPACE))
    try {
      return json(res, 200, await packageProject(dir, body.project))
    } catch (e) {
      return json(res, 400, { ok: false, error: String(e.message ?? e) })
    }
  }

  res.writeHead(404)
  res.end('not found')
}

const preferredPort = requestedPort || defaultPort
const portsToTry = [...new Set([preferredPort, defaultPort, ...fallbackPorts, 0])]
let listeningPort

function shouldOpen(port) {
  return !noOpen || (openOnPortChange && port !== preferredPort)
}

function onEditorReady() {
  listeningPort = server.address().port
  rememberEditor(listeningPort, WORKSPACE)
  if (process.connected) process.send(listeningPort)
  const url = editorUrl(listeningPort, FILE, initialUnityProject?.assets, position)
  console.log('Csay ' + build.version + ' 编辑器已启动：' + url)
  if (FILE) console.log('编辑的文件：' + FILE)
  else console.log('工作区：' + WORKSPACE)
  if (!background) console.log('关闭本窗口即退出编辑器。')
  scheduleEditorExit(editorStartupGrace)
  if (shouldOpen(listeningPort)) openEditorUrl(url)
}

async function listenOnAvailablePort() {
  while (portsToTry.length) {
    const port = portsToTry.shift()
    if (port && await editorPortOccupied(port)) continue
    listeningPort = port
    server.listen(port, '127.0.0.1')
    return
  }
  throw new Error('没有可用的 Csay 编辑器端口。')
}

function reportEditorStartError(err) {
  console.error(err)
  process.exit(1)
}

server.on('error', (err) => {
  if (err.code !== 'EADDRINUSE') return reportEditorStartError(err)
  void (async () => {
    const running = await findRunningEditor(WORKSPACE, !!initialUnityProject, build, background)
    if (running) {
      await reuseEditor(running, FILE, initialUnityProject?.assets, position, !shouldOpen(running.port))
      process.exit(0)
    }
    await listenOnAvailablePort()
  })().catch(reportEditorStartError)
})

function scheduleEditorExit(emptyDelay = 5_000) {
  if (!background || closingEditor) return
  clearTimeout(editorExitTimer)
  const wait = editorPages.size > 0 ? Math.min(...editorPages.values()) - Date.now() : emptyDelay
  editorExitTimer = setTimeout(() => {
    const now = Date.now()
    for (const [page, expires] of editorPages) {
      if (expires <= now) editorPages.delete(page)
    }
    if (editorPages.size === 0) closeEditor('idle')
    else scheduleEditorExit()
  }, Math.max(0, wait)).unref()
}

function closeEditor(reason) {
  if (closingEditor) return
  closingEditor = true
  clearTimeout(editorExitTimer)
  closeDebugSessions()
  server.close(() => {
    if (reason === 'idle' && process.connected) process.send('idle', () => process.exit(0))
    else process.exit(0)
  })
  for (const view of editorViews) view.end()
}

process.on('message', (command) => {
  if (command === 'restart') closeEditor()
})
process.once('disconnect', closeEditor)

server.on('listening', () => {
  void (async () => {
    const port = server.address().port
    if (await editorPortShared(port)) {
      server.close((error) => {
        if (error) reportEditorStartError(error)
        if (listeningPort === 0) portsToTry.push(0)
        void listenOnAvailablePort().catch(reportEditorStartError)
      })
      return
    }
    onEditorReady()
  })().catch(reportEditorStartError)
})
void listenOnAvailablePort().catch(reportEditorStartError)
