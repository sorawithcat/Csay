// Csay 独立编辑器：本地 HTTP 服务 + 浏览器页面。
//   node tools/editor.mjs [文件 | 文件夹] [--no-open]
// 工作区文件树、多标签、新建/删除文件与文件夹、实时诊断、一键编译运行。零依赖，只用 node 内置模块。

import { constants as fsConstants, createReadStream, createWriteStream, readFileSync, writeFileSync, mkdirSync, mkdtempSync, existsSync, readdirSync, statSync, rmSync, renameSync, copyFileSync, cpSync } from 'node:fs'
import { diskEvents, diskMonitor, fileDiskStamp } from './editor-disk.mjs'
import { projectPathKey } from '../src/project-paths.ts'
import { startTiming } from '../src/timings.ts'
import { copyFile, link, lstat as lstatFile, mkdtemp, rm, open as openFileForRead, readdir as readDirectory, readFile as readTextFile, stat as statFile } from 'node:fs/promises'
import { pipeline } from 'node:stream/promises'
import { execFile, spawn, spawnSync } from 'node:child_process'
import { resolve, basename, join, dirname, extname, isAbsolute, relative, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { setTimeout as delay } from 'node:timers/promises'

const contentHash = (str) => createHash('sha1').update(String(str), 'utf8').digest('hex').slice(0, 16)
import http from 'node:http'
import { createHash, randomUUID } from 'node:crypto'
import { replaceSourceFile } from './editor-source-file.mjs'
import { findUnityAssetProject, findUnityProject, usesUnitySource } from './editor-workspace.mjs'
import lexical from '../src/lexical-rules.cjs'
import { readExternalEditorConfig, saveExternalEditorConfig } from './external-editor-config.mjs'
import { findExternalEditors, installExternalEditor, readExternalEditorExtension } from './external-editor-install.mjs'
import { validateEditorRepairs } from './editor-repairs.mjs'
import { closeDebugSessions, getDebugSession, startDebugSession } from './editor-debug.mjs'
import { closeEditorRuns, getEditorRun, startEditorRun } from './editor-run.mjs'
import { cleanFileName as cleanName, conflictingResource, projectFile, projectRelativePath, projectTarget, reservedOnWindows } from '../src/project-paths.ts'
import { checkEditorRelease, installEditorRelease, supportsEditorRelease, waitForEditorRelease } from './editor-release.mjs'
import { deleteTimelineVersion, getTimelineLimit, listTimeline, moveTimeline, prepareTimelineVersion, readTimelineVersion, renameTimelineVersion, setTimelineLimit } from './editor-timeline.mjs'
import { defaultPort, editorPortOccupied, editorPortShared, editorPosition, editorUrl, fallbackPorts, findRunningEditor, openEditorUrl, readEditorStartupBuild, rememberEditor, reuseEditor } from './editor-startup.mjs'

const ROOT = fileURLToPath(new URL('..', import.meta.url))
const stateDirectory = process.env.CSAY_EDITOR_STATE_DIR || ROOT
const BUILD = join(stateDirectory, 'build')
const DIST = join(stateDirectory, 'dist')
const editorExtensions = {
  vscode: ['Csay.VSCode.vsix', ['Csay.VSCode.vsix']],
  visualstudio: ['Csay.VisualStudio.vsix', ['VisualStudio', 'Csay.VisualStudio.vsix']],
  'visualstudio-legacy': ['Csay.VisualStudio.Legacy.vsix', ['VisualStudioLegacy', 'Csay.VisualStudio.Legacy.vsix']],
}
const externalEditorInstalls = new Set()

function editorExtensionFile(key) {
  if (!Object.hasOwn(editorExtensions, key)) return undefined
  const [name, buildPath] = editorExtensions[key]
  return [join(ROOT, 'editors', 'extensions', name), join(BUILD, 'editor-extensions', ...buildPath)]
    .find(file => statSync(file, { throwIfNoEntry: false })?.isFile())
}

let compilerModules = null
function loadCompiler() {
  compilerModules ??= Promise.all([
    import('../src/parser.ts'),
    import('../src/loader.ts'),
    import('../src/checker.ts'),
    import('../src/semantics.ts'),
    import('../src/source-cache.ts'),
  ]).then(([parser, loader, checker, semantics, cache]) => {
    const runDependencies = cache.createDependencyCache(256)
    diskEvents.on('change', runDependencies.invalidate)
    return {
      parse: parser.parse,
      loadProgram: loader.loadProgram,
      loadProgramSource: loader.loadProgramSource,
      checkNames: checker.checkNames,
      checkSemantics: semantics.checkSemantics,
      runDependencies,
    }
  })
  return compilerModules
}

let symbolModules = null
function loadSymbols() {
  symbolModules ??= Promise.all([
    import('./符号索引.mjs'),
    import('./改名.mjs'),
    import('./workspace-symbols.mjs'),
  ]).then(([index, rename, symbols]) => {
    index.setIndexCache(join(BUILD, '符号索引.bin'))
    diskEvents.on('change', symbols.invalidateSymbols)
    return {
      findDefinition: index.findDefinition,
      documentHighlights: index.documentHighlights,
      findReferences: symbols.workspaceReferences,
      searchSymbols: symbols.searchSymbols,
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
const build = readEditorStartupBuild()
const instance = process.pid + '-' + Date.now()

let FILE = null
let WORKSPACE = process.cwd()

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
const diskViews = new Set()
let diskNotice
const editorPages = new Map()
const closedEditorPages = new Set()
const editorPageId = /^[0-9a-f-]{36}$/

function trackEditorPage(page, view) {
  if (!background || closedEditorPages.has(page)) return
  let state = editorPages.get(page)
  if (!state) editorPages.set(page, state = {})
  if (view) {
    clearTimeout(state.timer)
    state.timer = null
    state.view = view
    view.on('close', () => {
      if (closingEditor || state.view !== view || editorPages.get(page) !== state) return
      state.view = null
      // 页面被强制关闭时可能没有 pagehide。预留 EventSource 重连时间。
      state.timer = setTimeout(() => {
        editorPages.delete(page)
        scheduleEditorExit()
      }, 12_000).unref()
    })
  } else if (state.timer) {
    state.timer.refresh()
  }
  scheduleEditorExit()
}
const editorStartupGrace = 120_000
let editorExitTimer
let closingEditor = false

if (!existsSync(WORKSPACE)) {
  console.log('目录不存在：' + WORKSPACE)
  process.exit(1)
}

function validBreakpoint(item) {
  if (Number.isSafeInteger(item)) return item > 0
  return Number.isSafeInteger(item?.line) && item.line > 0 &&
    ['condition', 'hitCondition', 'logMessage'].every(key => item[key] === undefined ||
      (typeof item[key] === 'string' && item[key].length <= 1024))
}

function editorSourceOverride(buffers) {
  const key = (path) => projectPathKey(resolve(path))
  const sources = new Map()
  for (const [path, text] of Object.entries(buffers ?? {})) {
    if (extname(path).toLowerCase() === '.csay' && typeof text === 'string') sources.set(key(path), text)
  }
  return (path) => sources.get(key(path))
}

async function analyzeText(text) {
  const { parse, checkNames, checkSemantics } = await loadCompiler()
  const parsed = parse(text, true, true)
  const diags = parsed.diags
  // 语法干净时才做名字检查，否则满屏噪音
  if (!diags.some((d) => d.severity === 'error')) {
    diags.push(...checkNames(parsed.unit, [], text), ...checkSemantics(parsed.unit))
  }
  return { diags: validateEditorRepairs(diags, () => text), files: [] }
}

const recentRunBuilds = new Map()
const runSourceBudget = 4 * 1024 * 1024
let editorRunBuildDirectory

function runBuildDirectory() {
  if (!editorRunBuildDirectory) {
    mkdirSync(BUILD, { recursive: true })
    editorRunBuildDirectory = mkdtempSync(join(BUILD, '.editor-runs-'))
  }
  return editorRunBuildDirectory
}

function runDiskStamp(stat) {
  const file = fileDiskStamp(stat)
  return file && stat.ino !== 0n ? stat.dev + ':' + file : null
}

function readRunDiskStamp(path) {
  try { return runDiskStamp(statSync(path, { bigint: true, throwIfNoEntry: false })) }
  catch { return null }
}

function rememberRunBuild(stampPath, entry) {
  recentRunBuilds.delete(stampPath)
  if (!entry.executableStamp || !entry.recordStamp || (!entry.fromSnippet && !entry.entryStamp)) return
  let characters = entry.text.length
  for (const [path, stamp] of entry.inputs) {
    if (!stamp) return
    characters += path.length + stamp.length
  }
  if (characters > runSourceBudget) return
  let occupied = 0
  for (const item of recentRunBuilds.values()) occupied += item.characters
  while (occupied + characters > runSourceBudget || recentRunBuilds.size >= 4) {
    const [oldest, item] = recentRunBuilds.entries().next().value
    occupied -= item.characters
    recentRunBuilds.delete(oldest)
  }
  recentRunBuilds.set(stampPath, { ...entry, characters })
}

async function buildAndRun(file, res, text, entryStat) {
  const { findCompiler, compile } = await import('../src/compiler.ts')
  const fromSnippet = entryStat === undefined
  const entryStamp = runDiskStamp(entryStat)
  const directory = runBuildDirectory()
  const stem = basename(file).replace(/\.csay$/i, '')
  const cPath = join(directory, stem + '.c')
  const exePath = join(directory, stem + '.exe')
  const stampPath = join(directory, stem + '.stamp')

  function execute(diags, compiled) {
    const run = startEditorRun(exePath, fromSnippet ? directory : dirname(file), { diags, compiled })
    res.once('close', () => { if (!res.writableEnded) run.stop('运行请求已断开') })
    return run.wait()
  }

  let cc
  let compilerStamp
  const memo = recentRunBuilds.get(stampPath)
  if (memo?.file === file && memo.fromSnippet === fromSnippet && memo.text === text &&
      (fromSnippet || (entryStamp && memo.entryStamp === entryStamp))) {
    let reusable = false
    try {
      cc = findCompiler(undefined, fromSnippet)
      compilerStamp = readRunDiskStamp(cc.path)
      reusable = memo.compiler === JSON.stringify([cc.path, cc.flags]) &&
        memo.compilerStamp === compilerStamp && memo.executableStamp === readRunDiskStamp(exePath) &&
        memo.recordStamp === readRunDiskStamp(stampPath)
      if (reusable) {
        for (const [path, stamp] of memo.inputs) {
          if (readRunDiskStamp(path) !== stamp) { reusable = false; break }
        }
      }
    } catch { reusable = false }
    if (reusable && (fromSnippet || readRunDiskStamp(file) === entryStamp)) {
      recentRunBuilds.delete(stampPath)
      recentRunBuilds.set(stampPath, memo)
      return execute(memo.diags, false)
    }
  }

  const entrySource = fromSnippet ? text : readFileSync(file, 'utf8')
  if (!fromSnippet && entrySource.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n') !== text) {
    const conflict = new Error('磁盘上的文件已修改，请重新打开后再运行。')
    conflict.status = 409
    throw conflict
  }
  const sources = new Map([[file, entrySource]])
  const inputs = new Map()
  const { loadProgramSource, runDependencies } = await loadCompiler()
  function readSource(path) {
    if (!sources.has(path)) {
      const { source, stat } = runDependencies.read(path)
      inputs.set(path, runDiskStamp(stat))
      sources.set(path, source)
    }
    return sources.get(path)
  }
  const loaded = loadProgramSource(file, entrySource, {
    sourceOverride: readSource, parseDependency: runDependencies.parseDependency, parseEntry: runDependencies.parseEntry,
  })
  const diags = loaded.diags.map((d) => ({ severity: d.severity, line: d.line, col: d.col, message: d.message, hint: d.hint ?? '', file: d.file ?? '', filePath: d.filePath ?? '' }))
  if (diags.some((d) => d.severity === 'error')) {
    return { ok: false, diags, output: '' }
  }

  try {
    cc ??= findCompiler(undefined, fromSnippet)
  } catch (e) {
    return { ok: false, diags, output: '', error: String(e.message ?? e) }
  }
  // 内存记录失效时仍可按磁盘中的内容记录复用产物。
  const compiler = JSON.stringify([cc.path, cc.flags])
  if (compilerStamp === undefined) compilerStamp = readRunDiskStamp(cc.path)
  const stamp = JSON.stringify([build.revision, cc.path, cc.flags, loaded.files.map((f) => [f, contentHash(sources.get(f))])])
  const cached = existsSync(exePath) && existsSync(stampPath) ? readFileSync(stampPath, 'utf8') : ''
  const artifactIntact = memo?.file !== file ||
    (memo.compiler === compiler && memo.compilerStamp === compilerStamp && memo.executableStamp === readRunDiskStamp(exePath))
  const upToDate = cached === stamp && artifactIntact

  if (!upToDate) {
    let generated
    try {
      const { generate } = await import('../src/codegen.ts')
      generated = generate(loaded.unit, basename(file))
    } catch (e) {
      return { ok: false, diags, output: '', error: '代码生成失败：' + String(e.message ?? e) }
    }
    rmSync(stampPath, { force: true })
    writeFileSync(cPath, '#define CSAY_EDITOR_RUN 1\n' + generated.code, 'utf8')
    try {
      compile(cc, cPath, exePath, directory)
      writeFileSync(stampPath, stamp, 'utf8')
    } catch (e) {
      const err = e
      return { ok: false, diags, output: '', error: '编译失败（' + cc.name + '）：\n' + (err.stderr ?? err.message ?? e) }
    }
  }

  rememberRunBuild(stampPath, { file, fromSnippet, text, entryStamp, compiler, compilerStamp, diags, inputs,
    executableStamp: readRunDiskStamp(exePath), recordStamp: readRunDiskStamp(stampPath) })
  return execute(diags, !upToDate)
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

function editorAssetPath(pathname) {
  if (pathname.startsWith('/codemirror/')) {
    const name = decodeURIComponent(pathname.slice('/codemirror/'.length))
    if (!name || name.includes('..') || name.includes('\\') || name.includes('/')) return
    return join(ROOT, 'tools', 'codemirror', name)
  }
  const name = decodeURIComponent(pathname.slice('/editor/'.length))
  if (!/^[\w.-]+\.(js|cjs|css)$/.test(name)) return
  if (name === 'name-match.js' || name === 'pinyin.js' || name === 'lexical-rules.cjs') return join(ROOT, 'src', name)
  return join(ROOT, 'tools', 'editor', name)
}

function webAssetRevision(entry) {
  return [entry.dev, entry.ino, entry.mtimeNs, entry.ctimeNs, entry.size].join('-')
}

const editorAssetReference = /\b(?:src|href|data-name-match|data-unity-hints|data-pinyin|data-debug-expressions)="(\/(?:codemirror|editor)\/[^"?]+)"/g

async function versionEditorAssets(html) {
  const urls = [...new Set(Array.from(html.matchAll(editorAssetReference), ([, pathname]) => pathname))]
  const revisions = new Map()
  await Promise.all(urls.map(async (pathname) => {
    const file = editorAssetPath(pathname)
    if (!file) return
    try {
      const entry = await statFile(file, { bigint: true })
      if (entry.isFile()) revisions.set(pathname, webAssetRevision(entry))
    } catch {
      // 资源不可读时保留原地址，由资源请求报告错误。
    }
  }))
  return html.replace(editorAssetReference, (attribute, pathname) => {
    const revision = revisions.get(pathname)
    return revision ? attribute.slice(0, -1) + '?v=' + revision + '"' : attribute
  })
}

async function serveWebAsset(req, res, file, revision = null) {
  const entry = statSync(file, { bigint: true, throwIfNoEntry: false })
  if (!entry?.isFile()) return json(res, 404, { error: 'not found' })
  const actual = webAssetRevision(entry)
  const versioned = revision !== null
  const matches = revision === actual
  const etag = 'W/"' + actual + '"'
  const headers = { 'Cache-Control': matches ? 'private, max-age=31536000, immutable' : versioned ? 'no-store' : 'no-cache', ETag: etag }
  if ((!versioned || matches) && req.headers['if-none-match'] === etag) {
    res.writeHead(304, headers)
    return res.end()
  }
  const data = await readTextFile(file)
  if (matches) {
    // 读文件期间可能发生覆盖更新，避免把新内容存进旧版本的地址。
    const latest = statSync(file, { bigint: true, throwIfNoEntry: false })
    if (!latest?.isFile() || webAssetRevision(latest) !== actual) {
      headers['Cache-Control'] = 'no-store'
      delete headers.ETag
    }
  }
  headers['Content-Type'] = file.endsWith('.css') ? 'text/css; charset=utf-8' : 'application/javascript; charset=utf-8'
  res.writeHead(200, headers)
  return res.end(data)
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
const treeNameOrder = new Intl.Collator('zh')

async function readTreeFolder(dir) {
  let entries
  try {
    entries = await readDirectory(dir, { withFileTypes: true })
  } catch {
    return []
  }
  const dirs = []
  const files = []
  for (const e of entries) {
    if (e.isDirectory()) {
      if (e.name.startsWith('.') || IGNORED_DIRS.has(e.name)) continue
      dirs.push({ name: e.name, path: join(dir, e.name), dir: true, children: [] })
    } else if (e.isFile() && e.name !== '.git') {
      files.push({ name: e.name, path: join(dir, e.name), dir: false })
    }
  }
  dirs.sort((a, b) => treeNameOrder.compare(a.name, b.name))
  files.sort((a, b) => treeNameOrder.compare(a.name, b.name))
  return [...dirs, ...files]
}

async function buildTree(dir, res) {
  const root = { path: dir, children: [] }
  let level = [root]
  for (let depth = 0; depth <= 6 && level.length; depth++) {
    const nextLevel = []
    for (let offset = 0; offset < level.length; offset += 16) {
      if (res.destroyed) return
      const batch = level.slice(offset, offset + 16)
      await Promise.all(batch.map(async (folder) => {
        folder.children = await readTreeFolder(folder.path)
        if (depth < 6) {
          for (const entry of folder.children) if (entry.dir) nextLevel.push(entry)
        }
      }))
    }
    level = nextLevel
  }
  return root.children
}

async function* workspaceFiles(dir, sourcesOnly = false, res) {
  if (res?.destroyed) return
  const prefetched = new Map()
  const prefetchLimit = 8

  function includedFolder(entry) {
    return entry.isDirectory() && !entry.name.startsWith('.') && !IGNORED_DIRS.has(entry.name)
  }

  const stack = [{ path: dir, entries: await readDirectory(dir, { withFileTypes: true }), index: 0, nextPrefetch: 0 }]
  while (stack.length && !res?.destroyed) {
    const folder = stack[stack.length - 1]
    if (folder.index === folder.entries.length) {
      stack.pop()
      continue
    }
    const entry = folder.entries[folder.index++]
    if (includedFolder(entry)) {
      const child = join(folder.path, entry.name)
      const childRead = prefetched.get(child) ?? readDirectory(child, { withFileTypes: true })
      prefetched.delete(child)
      folder.nextPrefetch = Math.max(folder.nextPrefetch, folder.index)
      // 提前读取兄弟目录，产出顺序仍按深度优先，保留搜索前 400 条的顺序。
      while (folder.nextPrefetch < folder.entries.length && prefetched.size < prefetchLimit) {
        const sibling = folder.entries[folder.nextPrefetch++]
        if (!includedFolder(sibling)) continue
        const siblingPath = join(folder.path, sibling.name)
        const siblingRead = readDirectory(siblingPath, { withFileTypes: true })
        // 提前停止搜索时可能不会消费此读取。实际访问此目录时仍传播原始错误。
        siblingRead.catch(() => {})
        prefetched.set(siblingPath, siblingRead)
      }
      stack.push({ path: child, entries: await childRead, index: 0, nextPrefetch: 0 })
    } else if (entry.isFile() && entry.name !== '.git' && (!sourcesOnly || extname(entry.name).toLowerCase() === '.csay')) {
      yield join(folder.path, entry.name)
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

const searchSourceCacheLimit = 16 * 1024 * 1024
const searchSourceCache = new Map()
let searchSourceCacheSize = 0

async function readSearchSource(path, buffers) {
  if (buffers.has(path)) return buffers.get(path)
  const stat = await statFile(path, { bigint: true })
  const stamp = fileDiskStamp(stat)
  const cached = searchSourceCache.get(path)
  if (cached) {
    searchSourceCache.delete(path)
    if (cached.stamp === stamp) {
      searchSourceCache.set(path, cached)
      return cached.text
    }
    searchSourceCacheSize -= cached.size
  }

  // Defer large files until their turn so a batch cannot hold several large reads at once.
  if (stat.size > 1024n * 1024n) return () => loadSearchSource(path, stamp)
  return loadSearchSource(path, stamp)
}

async function loadSearchSource(path, stamp) {
  const text = (await readTextFile(path, 'utf8')).replace(/^\uFEFF/, '')
  const size = (path.length + text.length) * 2 + 256
  if (stamp && size <= searchSourceCacheLimit) {
    // Another search may have populated this path while the disk read was pending.
    searchSourceCacheSize -= searchSourceCache.get(path)?.size ?? 0
    searchSourceCache.delete(path)
    while (searchSourceCacheSize + size > searchSourceCacheLimit) {
      const [oldest, entry] = searchSourceCache.entries().next().value
      searchSourceCacheSize -= entry.size
      searchSourceCache.delete(oldest)
    }
    searchSourceCache.set(path, { stamp, text, size })
    searchSourceCacheSize += size
  }
  return text
}

async function* searchSourceTexts(paths, buffers, res) {
  const batch = []
  let batchSize = 4
  for await (const path of paths) {
    if (res.destroyed) return
    batch.push(path)
    if (batch.length < batchSize) continue
    yield* readSearchBatch(batch, buffers, res)
    batch.length = 0
    batchSize = 16
  }
  if (batch.length && !res.destroyed) yield* readSearchBatch(batch, buffers, res)
}

async function* readSearchBatch(paths, buffers, res) {
  const texts = await Promise.allSettled(paths.map(path => readSearchSource(path, buffers)))
  for (const [index, text] of texts.entries()) {
    if (res.destroyed) return
    if (text.status === 'rejected') throw text.reason
    const value = text.value
    yield [paths[index], typeof value === 'string' ? value : await value()]
  }
}

diskEvents.on('change', file => {
  if (!diskNotice && (editorViews.size || diskViews.size)) {
    // 只通知页面重新核对版本。文件路径和内容仍由各页面自己的会话请求决定。
    diskNotice = setTimeout(() => {
      diskNotice = undefined
      for (const views of [editorViews, diskViews]) for (const view of views) {
        if (!view.destroyed && !view.writableEnded && !view.writableNeedDrain) view.write('event: disk\ndata: 1\n\n')
      }
    }, 8)
  }
  for (const [key, memo] of recentRunBuilds) {
    if (memo.file === file || memo.inputs.has(file)) recentRunBuilds.delete(key)
  }
  const cached = searchSourceCache.get(file)
  if (cached) {
    searchSourceCache.delete(file)
    searchSourceCacheSize -= cached.size
  }
})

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

async function importNameTaken(path, error) {
  if (error.code === 'EEXIST' || error.code === 'EISDIR') return true
  // Windows 也可能把重名目录报告为 EPERM。
  return error.code === 'EPERM' && (await lstatFile(path).catch(() => undefined))?.isDirectory() === true
}

async function importDroppedFile(request, directory, name) {
  const temporaryDirectory = await mkdtemp(join(directory, '.csay-import-'))
  const temporaryFile = join(temporaryDirectory, 'file')
  try {
    await pipeline(request, createWriteStream(temporaryFile, { flags: 'wx' }))
    const extension = extname(name)
    const stem = name.slice(0, name.length - extension.length)
    let useLink = true
    for (let index = 0; ; index++) {
      const path = join(directory, index ? `${stem} (${index})${extension}` : name)
      if (useLink) {
        try {
          // 上传完成后以不覆盖的方式发布同一份数据，清理暂存路径即可。
          await link(temporaryFile, path)
          return path
        } catch (error) {
          if (await importNameTaken(path, error)) continue
          // 无法创建硬链接时沿用独占复制。
          useLink = false
        }
      }
      try {
        await copyFile(temporaryFile, path, fsConstants.COPYFILE_EXCL)
        return path
      } catch (error) {
        if (!await importNameTaken(path, error)) throw error
      }
    }
  } finally {
    await rm(temporaryDirectory, { recursive: true, force: true })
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
  diskEvents.emit('change', file)
  try { diskStamp = diskMonitor.stamp(file, statSync(file, { bigint: true, throwIfNoEntry: false })) } catch {}
  try {
    if (historyError) throw historyError
    return { diskStamp, timelineVersion: version.commit() }
  } catch (error) {
    try { version?.discard() } catch {}
    return { diskStamp, timelineError: '文件已保存，时间线记录未能完成：' + error.message }
  }
}

function projectAt(dir, requested) {
  if (!requested) return projectFile(dir)
  const file = resolve(requested)
  if (relative(dir, dirname(file)) || extname(file).toLowerCase() !== '.csayproj')
    throw new Error('项目文件必须是所选目录中的 .csayproj 文件')
  return file
}

function defaultProject(dir) {
  const name = basename(dir) || 'Csay 项目'
  return { name, entry: '', output: name, version: '0.2.0', exclude: [], resources: [], dependencies: [], beforeBuild: '', afterBuild: '', targets: [] }
}

function loadProjectInfo(dir, requested) {
  const path = projectAt(dir, requested)
  const fallback = defaultProject(dir)
  if (!existsSync(path)) return { path, exists: false, source: null, project: fallback }
  try {
    const source = readFileSync(path, 'utf8')
    const data = JSON.parse(source.replace(/^\uFEFF/, ''))
    if (!data || typeof data !== 'object' || Array.isArray(data)) throw new Error('项目配置需要 JSON 对象')
    const targets = Array.isArray(data.targets) ? data.targets.map(t => projectTarget(t)) : []
    const first = targets[0] ?? projectTarget(data, fallback.output)
    return {
      path, source,
      exists: true,
      project: {
        name: String(data.name || fallback.name),
        entry: first.entry,
        output: first.output,
        version: String(data.version || fallback.version),
        exclude: Array.isArray(data.exclude) ? data.exclude.map((x) => String(x)) : [],
        resources: Array.isArray(data.resources) ? data.resources.map((x) => String(x)) : [],
        dependencies: Array.isArray(data.dependencies) ? data.dependencies.map((x) => String(x)) : [],
        beforeBuild: String(data.beforeBuild ?? ''),
        afterBuild: String(data.afterBuild ?? ''),
        targets,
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
  const rel = projectRelativePath(dir, entryPath)
  if (!rel) throw new Error('入口文件必须位于项目目录内：' + entry)
  if (extname(entryPath).toLowerCase() !== '.csay') throw new Error('入口文件必须是 .csay：' + entry)
  if (!statSync(entryPath, { throwIfNoEntry: false })?.isFile()) throw new Error('入口文件不存在：' + entry)
  return {
    name: cleanName(raw?.name) || output,
    entry: rel.replace(/\\/g, '/'),
    output,
  }
}

function packageStageKey(name) {
  return process.platform === 'win32' ? name.replace(/[. ]+$/, '').toLowerCase() : name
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
    .map((path) => {
      const rel = relative(dir, resolve(dir, path)).replace(/\\/g, '/')
      if (path.includes(':') || rel === '..' || rel.startsWith('../') || rel.includes(':')) {
        throw new Error('资源必须位于项目目录内：' + path)
      }
      const name = packageStageKey(rel.split('/', 1)[0])
      if (!name || name === 'build') throw new Error('资源路径不能是项目根目录或 build：' + path)
      if (!existsSync(resolve(dir, rel))) throw new Error('资源不存在：' + path)
      return rel
    })
  const dependencies = (Array.isArray(input?.dependencies) ? input.dependencies : [])
    .map((x) => String(x).trim().replace(/\\/g, '/'))
    .filter((x) => x !== '')
  for (const rel of dependencies) {
    const dep = resolve(dir, rel)
    if (dep === dir) throw new Error('项目不能依赖自己')
    if (!existsSync(projectFile(dep))) throw new Error('依赖项目不存在或没有 .csayproj 文件：' + rel)
  }
  const rawTargets = Array.isArray(input?.targets) ? input.targets : []
  let targets = rawTargets.map((t) => normalizeTarget(dir, t))
  const requestedOutput = String(input?.output ?? '').trim()
  const output = cleanName(requestedOutput || name)
  if (!output) throw new Error('项目输出名必须是有效的文件名：' + requestedOutput)
  if (!targets.length) {
    const entry = String(input?.entry || fallback.entry).replace(/\\/g, '/')
    if (!entry) throw new Error('请选择项目入口文件')
    const entryPath = resolve(dir, entry)
    const rel = projectRelativePath(dir, entryPath)
    if (!rel) throw new Error('入口文件必须位于项目目录内')
    if (extname(entryPath).toLowerCase() !== '.csay') throw new Error('入口文件必须是 .csay')
    if (!statSync(entryPath, { throwIfNoEntry: false })?.isFile()) throw new Error('入口文件不存在：' + entry)
    targets = [{ name: output, entry: rel.replace(/\\/g, '/'), output }]
  }
  const seenName = new Set()
  const seenOutput = new Set()
  for (const target of targets) {
    const folder = packageStageKey(target.name)
    const exe = packageStageKey(target.output + '.exe')
    if (!folder) throw new Error('目标名称不能只包含句点：' + target.name)
    if (!packageStageKey(target.output)) throw new Error('目标输出名不能只包含句点：' + target.output)
    if (seenName.has(folder)) throw new Error('多目标名称重复：' + target.name)
    if (seenOutput.has(exe)) throw new Error('多目标输出文件名重复：' + target.output)
    seenName.add(folder)
    seenOutput.add(exe)
  }
  const beforeBuild = String(input?.beforeBuild ?? '').trim()
  const afterBuild = String(input?.afterBuild ?? '').trim()
  return { name, entry: targets[0].entry, output: targets[0].output, version, exclude, resources, dependencies, beforeBuild, afterBuild, targets }
}

function projectText(previous, project) {
  // 扩展字段不经过表单，保留原始数字，按目标名匹配以支持重新排序。
  const prior = previous === null ? {} : JSON.parse(previous.replace(/^\uFEFF/, ''), (_, value, context) =>
    typeof value === 'number' ? JSON.rawJSON(context.source) : value)
  const old = Array.isArray(prior.targets) ? prior.targets : []
  const byName = new Map(old.map(t => [projectTarget(t).name, t]))
  const targets = project.targets.map(t => {
    const original = old.length === 1 && project.targets.length === 1 ? old[0] : byName.get(t.name)
    return { ...original, ...t }
  })
  const eol = previous?.includes('\r\n') ? '\r\n' : '\n'
  const text = JSON.stringify({ ...prior, ...project, targets }, null, 2)
  return (previous?.startsWith('\uFEFF') ? '\uFEFF' : '') + text.replaceAll('\n', eol) + eol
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

async function buildProjectDependencies(dir, dependencies) {
  mkdirSync(BUILD, { recursive: true })
  const temporary = mkdtempSync(join(BUILD, '.package-dependencies-'))
  const manifest = join(temporary, 'projects.json')
  try {
    writeFileSync(manifest, JSON.stringify({ dir, dependencies: dependencies.map(rel => resolve(dir, rel)) }), 'utf8')
    const result = await new Promise((done, reject) => {
      const child = spawn(process.execPath, [join(ROOT, 'src/cli.ts'), '--editor-dependencies=' + manifest], {
        cwd: ROOT,
        windowsHide: background,
        stdio: background ? ['ignore', 'pipe', 'pipe'] : 'inherit',
        env: { ...process.env, CSAY_NO_PAUSE: '1', CSAY_BUILD_DIR: BUILD },
      })
      let output = ''
      const append = (text) => { output = (output + text).slice(-128 * 1024) }
      child.stdout?.setEncoding('utf8').on('data', append)
      child.stderr?.setEncoding('utf8').on('data', append)
      child.once('error', error => reject(new Error('依赖项目无法启动：' + error.message, { cause: error })))
      child.once('close', status => done({ status, output: output.trim() }))
    })
    if (result.status !== 0) {
      const failed = manifest + '.failure'
      const name = existsSync(failed) ? '：' + relative(dir, readFileSync(failed, 'utf8')) : ''
      throw new Error('依赖项目失败' + name + '（退出码 ' + (result.status ?? '未知') + '）' +
        (result.output ? '\n' + result.output : ''))
    }
  } finally {
    rmSync(temporary, { recursive: true, force: true })
  }
}

const packageJobs = new Map()
let packagePreparation = Promise.resolve()

async function packageProject(dir, input, manifest, source) {
  const project = normalizeProject(dir, input)
  const reserved = ['README.txt', basename(manifest)]
  if (project.targets.length > 1) {
    const conflict = conflictingResource(project.targets.map(target => target.name), reserved)
    if (conflict) throw new Error('目标目录与打包文件重名：' + conflict)
  }
  const files = project.targets.map(target => target.output + '.exe')
  files.push('README.txt')
  if (project.targets.length === 1) files.push(basename(manifest))
  const conflict = conflictingResource(project.resources, files)
  if (conflict) throw new Error('项目资源与打包文件重名：' + conflict)
  const keys = ['stage:' + packageStageKey(project.output), 'zip:' + packageStageKey(packageFileName(project))]
  const previous = keys.map(key => packageJobs.get(key)).filter(Boolean)
  const job = Promise.allSettled(previous).then(() => buildPackage(dir, project, manifest, source))
  for (const key of keys) packageJobs.set(key, job)
  try {
    return await job
  } finally {
    for (const key of keys) {
      if (packageJobs.get(key) === job) packageJobs.delete(key)
    }
  }
}

function packageFileName(project) {
  return project.output + '-' + project.version + '.zip'
}

async function buildPackage(dir, project, manifest, source) {
  const { createAndVerifyPackage } = await import('./包校验.mjs')
  mkdirSync(DIST, { recursive: true })
  mkdirSync(join(BUILD, 'package'), { recursive: true })
  const stage = join(BUILD, 'package', project.output)
  const work = mkdtempSync(join(BUILD, '.csay-package-'))
  const pending = join(work, 'next')
  const backup = join(work, 'previous')
  const zipPath = join(DIST, packageFileName(project))
  const temporaryZip = join(DIST, '.csay-package-' + randomUUID() + '.zip')
  let installed = false
  let backedUp = false
  let preserve = false
  try {
    // 在构建后命令执行前切换到约定的目录。只有压缩、校验及替换 ZIP 都成功才释放旧目录。
    const preparation = packagePreparation.then(async () => {
      if (source !== undefined && readFileSync(manifest, 'utf8') !== source) throw new Error('项目文件已在磁盘上变化，请重新打包。')
      const built = await preparePackage(dir, project, pending, manifest, source)
      const current = await lstatFile(stage).catch(error => {
        if (error.code !== 'ENOENT') throw error
      })
      if (current) {
        if (!current.isDirectory()) throw new Error('打包目录已被文件或链接占用：' + stage)
        renameSync(stage, backup)
        backedUp = true
      }
      renameSync(pending, stage)
      installed = true
      if (project.afterBuild) runProjectHook(project.afterBuild, dir, '构建后命令')
      for (const target of built) {
        target.exe = join(stage, relative(pending, target.exe))
        if (!statSync(target.exe, { throwIfNoEntry: false })?.isFile()) throw new Error('打包缺少程序：' + target.exe)
      }
      return built
    })
    packagePreparation = preparation.then(() => {}, () => {})
    const built = await preparation
    const verified = await createAndVerifyPackage(temporaryZip, stage)
    if (source !== undefined && readFileSync(manifest, 'utf8') !== source) throw new Error('打包期间项目文件已在磁盘上变化，请重新打包。')
    renameSync(temporaryZip, zipPath)
    return { ok: true, zip: zipPath, exe: built[0]?.exe, targets: built, project,
      output: '已打包：' + zipPath + '（校验 ' + verified.files + ' 个文件）' }
  } catch (error) {
    try {
      if (installed) renameSync(stage, pending)
      if (backedUp) renameSync(backup, stage)
    } catch (failure) {
      preserve = true
      throw new Error(`${error.message}。还原打包目录失败，保留现场 ${work}：${failure.message}`)
    }
    throw error
  } finally {
    if (!preserve) rmSync(work, { recursive: true, force: true, maxRetries: 3 })
    rmSync(temporaryZip, { force: true })
  }
}

async function preparePackage(dir, project, stage, manifest, source) {
  const [{ loadProgram }, { findCompiler, compile }, { generate }, native] = await Promise.all([
    loadCompiler(), import('../src/compiler.ts'), import('../src/codegen.ts'), import('../src/native-cache.ts'),
  ])
  if (project.dependencies.length > 0) await buildProjectDependencies(dir, project.dependencies)
  if (project.beforeBuild) runProjectHook(project.beforeBuild, dir, '构建前命令')
  const targets = project.targets
  const multi = targets.length > 1
  mkdirSync(stage, { recursive: true })
  const cc = findCompiler(undefined, true)
  const artifactDir = join(BUILD, 'package-artifacts', project.output)
  mkdirSync(artifactDir, { recursive: true })
  const entries = new Map()
  const packagedInputs = new Map()
  const exclusions = project.exclude.map(globRegExp)
  const built = []
  for (const target of targets) {
    const entry = resolve(dir, target.entry)
    if (!existsSync(entry)) throw new Error('入口文件不存在：' + target.entry)
    let artifact = entries.get(entry)
    let cache
    let loaded
    const cachedC = join(artifactDir, target.output + '.c')
    if (!artifact) {
      cache = native.nativeBuildCache(ROOT, entry, join(artifactDir, target.output + '.exe'),
        join(artifactDir, target.output + '.stamp'), cc, build.revision)
      const record = cache && existsSync(cachedC) ? native.readNativeBuildRecord(cache, packagedInputs) : undefined
      if (record) {
        artifact = { exePath: cache.exePath, files: record.inputs.map(([file]) => file), inputs: record.inputs }
      } else {
        loaded = loadProgram(entry, { beforeRead: cache ? path => native.recordNativeInput(cache, path) : undefined })
        const error = loaded.diags.find(d => d.severity === 'error')
        if (error) throw new Error(`编译失败（${target.name}）：第 ${error.line} 行，第 ${error.col} 列 — ${error.message}`)
      }
    }
    const targetStage = multi ? join(stage, target.name) : stage
    mkdirSync(targetStage, { recursive: true })
    for (const rel of project.resources || []) {
      const src = resolve(dir, rel)
      const dest = join(targetStage, rel)
      mkdirSync(dirname(dest), { recursive: true })
      cpSync(src, dest, { recursive: true })
    }
    const exePath = join(targetStage, target.output + '.exe')
    if (!artifact) {
      const code = generate(loaded.unit, basename(entry)).code
      if (cache) {
        native.compileNativeBuild(cache, cachedC, code, loaded.files, null, process.env, BUILD)
        const record = native.readNativeBuildRecord(cache)
        if (!record) throw new Error('源码在打包编译期间发生变化，请重新打包：' + target.entry)
        artifact = { exePath: cache.exePath, files: loaded.files, inputs: record.inputs }
      } else {
        writeFileSync(cachedC, code, 'utf8')
        compile(cc, cachedC, exePath, BUILD)
      }
    }
    if (artifact) {
      entries.set(entry, artifact)
      copyFileSync(artifact.exePath, exePath)
      for (const [file, identity] of artifact.inputs) {
        const previous = packagedInputs.get(file)
        if (previous !== undefined && previous !== identity) throw new Error('共享源码在打包期间发生变化：' + file)
        packagedInputs.set(file, identity)
      }
    }

    const sourceDir = join(targetStage, '源码')
    for (const f of artifact?.files ?? loaded.files) {
      const rel = relative(dir, f)
      if (!rel || rel.startsWith('..') || rel.includes(':')) continue
      if (exclusions.some(pattern => pattern.test(rel.replace(/\\/g, '/')))) continue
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
  if (!native.nativeInputsMatch(packagedInputs)) throw new Error('源码在打包期间发生变化，请重新打包。')
  if (source !== undefined) {
    writeFileSync(join(stage, basename(manifest)), source)
  } else if (existsSync(manifest)) {
    copyFileSync(manifest, join(stage, basename(manifest)))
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

  return built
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

  if (req.method === 'GET' && (url.pathname.startsWith('/codemirror/') || url.pathname.startsWith('/editor/'))) {
    const file = editorAssetPath(url.pathname)
    if (!file) return json(res, 404, { error: 'not found' })
    return serveWebAsset(req, res, file, url.searchParams.get('v'))
  }
  if (req.method === 'GET' && url.pathname === '/') {
    if (editorPages.size === 0) scheduleEditorExit(editorStartupGrace)
    const template = await readTextFile(join(ROOT, 'tools', 'editor.html'), 'utf8')
    const html = await versionEditorAssets(template)
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' })
    res.end(html.replace('</head>', '<meta name="csay-editor-instance" content="' + instance + '">\n</head>'))
    return
  }

  if (req.method === 'GET' && url.pathname === '/api/health') {
    res.setHeader('Cache-Control', 'no-store')
    return json(res, 200, { app: 'csay-editor', workspace: WORKSPACE, file: FILE, openFile: !!initialUnityProject, build, instance, background })
  }

  if (req.method === 'GET' && url.pathname === '/api/editor-update') {
    res.setHeader('Cache-Control', 'no-store')
    if (url.searchParams.has('check')) return json(res, 200, await checkEditorRelease(ROOT, build.version))
    return json(res, 200, { version: build.version, supported: supportsEditorRelease(ROOT) })
  }

  if (req.method === 'POST' && url.pathname === '/api/editor-update') {
    const { version, backup } = await readJson(req)
    return json(res, 200, await installEditorRelease(ROOT, version, backup !== false))
  }

  if (req.method === 'POST' && url.pathname === '/api/editor-session') {
    const { page, closed, files, activeFile } = await readJson(req)
    if (typeof page !== 'string' || !editorPageId.test(page)) {
      return json(res, 400, { error: '编辑器页面标识无效。' })
    }
    if (background && !closedEditorPages.has(page)) {
      if (closed === true) {
        clearTimeout(editorPages.get(page)?.timer)
        editorPages.delete(page)
        closedEditorPages.add(page)
        // 丢弃页面关闭前已发出、比关闭通知晚到的请求。
        setTimeout(() => closedEditorPages.delete(page), 15_000).unref()
        scheduleEditorExit()
      } else trackEditorPage(page)
    }
    const changes = closed === true ? [] : await diskMonitor.changesSince(files, activeFile)
    return json(res, 200, { instance, changes })
  }

  if (req.method === 'GET' && url.pathname === '/api/editor-events') {
    const page = url.searchParams.get('page')
    if (page !== null && !editorPageId.test(page)) return json(res, 400, { error: '编辑器页面标识无效。' })
    const workspace = url.searchParams.get('workspace')
    const diskOnly = workspace === null && url.searchParams.get('disk') === '1'
    if (!diskOnly && (!initialUnityProject || !workspace || relative(WORKSPACE, workspace) !== '')) return json(res, 404, { error: '工程不匹配' })
    // 给同源请求留出连接。额外页面仍可通过定期会话检查得知变化。
    if (diskOnly && diskViews.size >= 2) {
      res.writeHead(204)
      return res.end()
    }
    res.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-store' })
    res.write(': ready\n\n')
    const views = diskOnly ? diskViews : editorViews
    views.add(res)
    if (page) trackEditorPage(page, res)
    res.on('close', () => views.delete(res))
    return
  }

  if (req.method === 'POST' && url.pathname === '/api/unity-aliases') {
    const body = await readJson(req)
    const project = typeof body.dir === 'string' && findUnityProject(body.dir)
    if (!project) return json(res, 404, { error: '当前文件夹不是 Unity 工程。' })
    const { UNITY_ALIAS_FILE } = await import('../src/unity-aliases.ts')
    const file = join(project.assets, UNITY_ALIAS_FILE)
    let created = false
    try {
      const settings = { 保留命名空间: body.preserveNamespaces === true, 类型: [] }
      writeFileSync(file, JSON.stringify(settings, null, 2) + '\n', { encoding: 'utf8', flag: 'wx' })
      created = true
    } catch (error) {
      if (error.code !== 'EEXIST' || !statSync(file, { throwIfNoEntry: false })?.isFile()) throw error
    }
    return json(res, 200, { file, created })
  }

  if (url.pathname === '/api/external-editors' && req.method === 'GET') {
    const config = readExternalEditorConfig()
    const extensions = Object.fromEntries(Object.keys(editorExtensions).map(key => [key,
      editorExtensionFile(key) ? '/editor-extension/' + key : null]))
    res.setHeader('Cache-Control', 'no-store')
    const codexConfig = [
      '[desktop.custom_file_handlers.csay]', 'label = "Csay 编辑器"', 'icon = "apps/vscode.png"',
      `command = ${JSON.stringify(process.execPath)}`,
      `args = ["--experimental-strip-types", ${JSON.stringify(join(ROOT, 'tools', 'editor.mjs'))}]`,
    ].join('\n')
    return json(res, 200, { root: config.root || '', currentRoot: ROOT, codexConfig,
      completion: config.completion !== false, diagnostics: config.diagnostics !== false, extensions })
  }
  if (url.pathname === '/api/external-editors' && req.method === 'POST') {
    const body = await readJson(req)
    if (typeof body.completion !== 'boolean' || typeof body.diagnostics !== 'boolean') {
      return json(res, 400, { error: '外部编辑器设置无效。' })
    }
    const config = readExternalEditorConfig()
    if (body.useCurrent === true) Object.assign(config, { root: ROOT, node: process.execPath })
    Object.assign(config, { completion: body.completion, diagnostics: body.diagnostics })
    saveExternalEditorConfig(config)
    return json(res, 200, { ok: true })
  }
  if (url.pathname === '/api/external-editors/detect' && req.method === 'GET') {
    res.setHeader('Cache-Control', 'no-store')
    const editors = await Promise.all((await findExternalEditors()).map(async editor => ({
      id: editor.id, name: editor.name, version: editor.version, available: !!editorExtensionFile(editor.key),
      extension: externalEditorInstalls.has(editor.id) ? { state: 'installing' } : await readExternalEditorExtension(editor),
    })))
    return json(res, 200, { editors })
  }
  if (url.pathname === '/api/external-editors/install' && req.method === 'POST') {
    const { id } = await readJson(req)
    const editor = (await findExternalEditors()).find(candidate => candidate.id === id)
    if (!editor) return json(res, 404, { error: '找不到这个编辑器，请重新检测。' })
    const file = editorExtensionFile(editor.key)
    if (!file) return json(res, 404, { error: '当前安装未包含这个编辑器的扩展包。' })
    if (externalEditorInstalls.has(editor.id)) return json(res, 409, { error: '正在安装这个扩展。' })
    externalEditorInstalls.add(editor.id)
    try {
      const result = await installExternalEditor(editor, file)
      saveExternalEditorConfig({ ...readExternalEditorConfig(), root: ROOT, node: process.execPath })
      return json(res, 200, result)
    } finally { externalEditorInstalls.delete(editor.id) }
  }
  if (req.method === 'GET' && url.pathname.startsWith('/editor-extension/')) {
    const key = url.pathname.slice('/editor-extension/'.length)
    const file = editorExtensionFile(key)
    const entry = file && statSync(file, { throwIfNoEntry: false })
    if (!entry?.isFile()) return json(res, 404, { error: '扩展文件还没有构建。' })
    res.writeHead(200, { 'Content-Type': 'application/octet-stream', 'Content-Length': entry.size,
      'Content-Disposition': `attachment; filename="${basename(file)}"`, 'Cache-Control': 'no-store' })
    return pipeline(createReadStream(file), res)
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
    if (!initialUnityProject || !project || relative(WORKSPACE, project.assets) !== '' || extname(file).toLowerCase() !== '.csay' ||
        !statSync(file, { throwIfNoEntry: false })?.isFile()) return json(res, 404, { error: '工程中没有这个脚本' })
    const view = [...editorViews].reverse().find((client) => !client.destroyed && !client.writableEnded)
    if (!view) return json(res, 200, { ok: false })
    const line = Number.isSafeInteger(body.line) && body.line > 0 ? body.line : 0
    const column = Number.isSafeInteger(body.column) && body.column > 0 ? body.column : 0
    view.write(`data: ${JSON.stringify({ file, line, column })}\n\n`)
    return json(res, 200, { ok: true })
  }

  if (req.method === 'GET' && (url.pathname === '/docs-assets/docs.css' || url.pathname === '/docs-assets/docs.js')) {
    return serveWebAsset(req, res, join(ROOT, 'tools', basename(url.pathname)))
  }
  if (req.method === 'GET' && url.pathname === '/docs-assets/search.json') {
    const { docsSearchIndex } = await loadDocs()
    const body = await docsSearchIndex()
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' })
    res.end(body)
    return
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
    const page = await renderDocsPage(id)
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
    const { bytes: _, ...data } = extname(f).toLowerCase() === '.csay'
      ? { content: readFileSync(f, 'utf8').replace(/^\uFEFF/, '') }
      : imageTypes.has(type) ? { preview: 'image', content: '' } : await readFilePreview(f, Number(entry.size))
    res.setHeader('Cache-Control', 'no-store')
    res.setHeader('X-Content-Type-Options', 'nosniff')
    return json(res, 200, { file: f, name: basename(f), dir, unityProject, unitySource: type === '.csay' && usesUnitySource(f, unityProject),
      diskStamp: diskMonitor.stamp(f, entry), ...data })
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
    const entries = await buildTree(dir, res)
    if (res.destroyed) return
    return json(res, 200, {
      dir,
      name: basename(dir),
      unityProject,
      editorEvents: !!unityProject && !!initialUnityProject && relative(WORKSPACE, unityProject.assets) === '',
      parent: dirname(dir) === dir ? null : dirname(dir),
      entries,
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
    if (extname(f).toLowerCase() !== '.csay') {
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
      return json(res, 200, { ok: true, file: f, content, textFormat, ...result, diskStamp: result.diskStamp ?? diskMonitor.stamp(f, entry) })
    }
    const previousBytes = readFileSync(f)
    const raw = previousBytes.toString('utf8')
    const previous = raw.replace(/^\uFEFF/, '')
    const content = restored ? text : preserveTextNewlines(text, previous)
    if (previous !== content || restored) {
      if (typeof body.baseContent === 'string' && previous !== body.baseContent) {
        return json(res, 409, { error: '磁盘上的文件已修改。本次未保存，请先保留当前编辑内容，再重新打开文件合并改动。' })
      }
    }
    const nextBytes = previous === content ? null : raw.startsWith('\uFEFF') ? '\uFEFF' + content : content
    const result = saveEditorText(f, content, null, nextBytes, previousBytes, restored !== null)
    return json(res, 200, { ok: true, file: f, content, ...result, diskStamp: result.diskStamp ?? diskMonitor.stamp(f, entry) })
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
      else writeFileSync(target, extname(target).toLowerCase() === '.csay' ? '// 新文件\n打印("你好");\n' : '', { encoding: 'utf8', flag: 'wx' })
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
    const isSource = !isDir && extname(p).toLowerCase() === '.csay'
    let name = cleanName(body.name)
    if (!name) return json(res, 400, { error: '名称不能为空，也不能包含 \\ / : * ? " < > |' })
    if (isSource && !/\.csay$/i.test(name)) name += '.csay'
    const target = join(dirname(p), name)
    if (target === p) return json(res, 200, { ok: true, path: p })
    if (existsSync(target)) return json(res, 409, { error: '同名文件或文件夹已存在' })
    const meta = p + '.meta'
    const targetMeta = target + '.meta'
    const hasUnitySidecar = unity && (isDir || extname(p).toLowerCase() !== '.meta')
    if (hasUnitySidecar && existsSync(targetMeta)) return json(res, 409, { error: '目标名称已有 Unity .meta 文件，请在 Unity 中核对该资产。' })
    const workspace = unity?.assets ?? resolve(String(body.workspace || dirname(p)))
    const { planImportRename } = await import('./editor-imports.mjs')
    let changes = planImportRename(workspace, p, target, body.openFiles, isDir || isSource)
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
    if (isDir || isSource) {
      diskEvents.emit('change', p, true)
      diskEvents.emit('change', target, true)
    }
    for (const change of changes) if (change.before !== change.after) diskEvents.emit('change', change.path)
    let timelineError
    try { moveTimeline(p, target, isDir) }
    catch (error) { timelineError = '重命名已完成，时间线迁移未能完成：' + error.message }
    const updated = changes.filter(change => change.before !== change.after).length
    // 已关闭文件的原文和修改结果只用于磁盘冲突检查与回退，无需发给浏览器。
    if (Array.isArray(body.openFiles)) changes = changes.filter(change => change.open)
      .map(({ file, before, after, edits }) => ({ file, before, after, edits }))
    return json(res, 200, { ok: true, path: target, changes, updated, timelineError })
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

  if (req.method === 'POST' && (url.pathname === '/api/rename-symbol' || url.pathname === '/api/plan-rename-symbol')) {
    const body = await readJson(req)
    const f = resolve(String(body.file ?? ''))
    if (extname(f).toLowerCase() !== '.csay') return json(res, 400, { error: '只能重命名 .csay 文件' })
    const next = String(body.next ?? '')
    if (!new RegExp(`^${lexical.identifier}$`, 'u').test(next)) {
      return json(res, 400, { error: '名字只能由字母、数字、下划线或汉字组成，且不能以数字开头' })
    }
    try {
      const { renameWorkspaceSymbol } = await loadSymbols()
      const staged = url.pathname === '/api/plan-rename-symbol'
      const { readEditorDocument } = await import('./editor-analysis.mjs')
      const snapshot = readEditorDocument(f, body, editorSourceOverride, instance)
      if (!snapshot) return json(res, 409, { needText: true })
      const { line, character } = body.position ?? { line: body.line - 1, character: body.col - 1 }
      if (!Number.isSafeInteger(line) || line < 0 || !Number.isSafeInteger(character) || character < 0)
        return json(res, 400, { error: '请提供有效的改名位置。' })
      const open = new Map(Object.entries(body.openFiles ?? {}).map(([path, stamp]) => [projectPathKey(resolve(path)), stamp]))
      const stamp = file => diskMonitor.stamp(file, statSync(file, { bigint: true }))
      const written = new Map()
      function describe(file, disk, after) {
        if (!staged) written.set(file, after.replace(/^\uFEFF/, ''))
        const key = projectPathKey(file)
        if (open.has(key)) {
          const expected = open.get(key)
          if (expected === false || (expected && expected !== stamp(file)))
            throw Object.assign(new Error('磁盘上的文件已修改，请先核对改动：' + file), { status: 409 })
          if (!staged) return { content: written.get(file) }
          return
        }
        if (!staged) return
        const unityProject = findUnityAssetProject(file)
        return { tab: {
          file, name: basename(file), content: disk.replace(/^\uFEFF/, ''), diskStamp: stamp(file),
          unityProject, unitySource: usesUnitySource(file, unityProject),
        } }
      }
      const d = renameWorkspaceSymbol(f, snapshot.text, line + 1, character + 1, next,
        String(body.workspace ?? ''), {
          staged, describe: staged || body.openFiles ? describe : undefined,
          sourceOverride: snapshot.sourceOverride,
          extraFiles: staged ? [...Object.keys(body.buffers ?? {}), ...Object.keys(body.bufferVersions ?? {})]
            .filter(path => /\.csay$/i.test(path)) : undefined,
        })
      if (!staged) for (const change of d.changed ?? []) {
        diskEvents.emit('change', change.file)
        if (change.content !== undefined) {
          const metadata = statSync(change.file, { bigint: true, throwIfNoEntry: false })
          change.diskStamp = diskMonitor.stamp(change.file, metadata)
        }
        if (!written.has(change.file)) continue
        // 整组文件都已成功替换后才登记时间线，避免留下已回退的改名记录。
        let version
        try {
          version = prepareTimelineVersion(change.file, written.get(change.file), null)
          version.commit()
        } catch (error) {
          try { version?.discard() } catch {}
          change.timelineError = '改名已写入，时间线记录失败：' + change.file + '，' + error.message
        }
      }
      return json(res, d.error ? 400 : 200, d)
    } catch (e) {
      return json(res, e.status ?? 500, { error: String(e.message ?? e) })
    }
  }

  if (req.method === 'POST' && url.pathname === '/api/sources') {
    const body = await readJson(req)
    const file = resolve(String(body.file ?? FILE ?? ''))
    const text = String(body.text ?? '')
    try {
      const { loadProgramSources } = await loadSymbols()
      const files = loadProgramSources(file, text, editorSourceOverride(body.buffers))
      const { readUnityAliases, UnityAliasError } = await import('../src/unity-aliases.ts')
      let unityAliasSource
      try { unityAliasSource = readUnityAliases(file)?.hintSource }
      catch (error) { if (!(error instanceof UnityAliasError)) throw error }
      return json(res, 200, { files, unityAliasSource })
    } catch (e) {
      return json(res, 200, { files: [], error: String(e.message ?? e) })
    }
  }

  if (req.method === 'POST' && url.pathname === '/api/symbols') {
    const body = await readJson(req)
    const { searchSymbols } = await loadSymbols()
    const file = body.file && resolve(body.file)
    const items = await searchSymbols({ roots: [resolve(body.workspace || WORKSPACE)], file,
      buffers: Object.entries(body.buffers ?? {}), query: String(body.query ?? ''), limit: 80,
      cancelled: () => res.destroyed })
    if (!res.destroyed) return json(res, 200, { items })
    return
  }

  if (req.method === 'GET' && url.pathname === '/api/workspace-files') {
    const root = resolve(url.searchParams.get('dir') || WORKSPACE)
    if (!statSync(root, { throwIfNoEntry: false })?.isDirectory()) return json(res, 404, { error: '项目文件夹不存在。' })
    const files = []
    for await (const file of workspaceFiles(root, false, res)) {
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
    const textPreview = !!file && extname(file).toLowerCase() !== '.csay'
    let replaceable = true
    const buffers = new Map(Object.entries(body.buffers ?? {}).filter(([, value]) => typeof value === 'string'))
    const needle = new RegExp(body.query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), body.matchCase ? 'gu' : 'giu')
    const results = []
    let sources
    if (textPreview) {
      const entry = statSync(file, { throwIfNoEntry: false })
      if (!entry?.isFile()) return json(res, 404, { error: '文件不存在' })
      const data = await readFilePreview(file, entry.size)
      if (data.preview !== 'text') return json(res, 400, { error: '此文件不可打开。' })
      replaceable = !data.truncated
      sources = [[file, buffers.get(file) ?? data.content]]
    } else {
      sources = searchSourceTexts(file ? [file] : workspaceFiles(root, true, res), buffers, res)
    }
    for await (let [path, text] of sources) {
      if (res.destroyed) return
      if (!needle.test(text)) continue
      needle.lastIndex = 0
      text = text.replace(/\r\n?/g, '\n')
      let line = 1
      let start = 0
      let end = text.indexOf('\n')
      for (const match of text.matchAll(needle)) {
        if (results.length >= 400) return json(res, 200, { results, truncated: true, replaceable })
        while (end !== -1 && end < match.index) {
          line++
          start = end + 1
          end = text.indexOf('\n', start)
        }
        results.push({ path, line, col: match.index - start + 1, offset: match.index, value: match[0],
          text: text.slice(start, end === -1 ? text.length : end) })
      }
    }
    return json(res, 200, { results, truncated: false, replaceable })
  }

  if (req.method === 'POST' && ['/api/signature-help', '/api/definition', '/api/references', '/api/highlights'].includes(url.pathname)) {
    const body = await readJson(req)
    const { line, character } = body.position ?? { line: body.line - 1, character: body.col - 1 }
    if (typeof body.file !== 'string' || !body.file || !Number.isSafeInteger(line) || line < 0 ||
        !Number.isSafeInteger(character) || character < 0) return json(res, 400, { error: '请提供文件和有效的光标位置。' })
    const { readEditorDocument } = await import('./editor-analysis.mjs')
    const snapshot = readEditorDocument(body.file, body, editorSourceOverride, instance)
    if (!snapshot) return json(res, 409, { needText: true })
    const { entry, text, sourceOverride } = snapshot
    if (url.pathname === '/api/signature-help') {
      const { signatureHelp } = await import('./editor-language.mjs')
      return json(res, 200, { help: signatureHelp(entry, text, { line, character }, sourceOverride) })
    }
    const symbols = await loadSymbols()
    if (url.pathname === '/api/highlights')
      return json(res, 200, symbols.documentHighlights(entry, text, line + 1, character + 1, sourceOverride))
    if (url.pathname === '/api/definition')
      return json(res, 200, symbols.findDefinition(entry, text, line + 1, character + 1, sourceOverride))
    const extraFiles = [...Object.keys(body.buffers ?? {}), ...Object.keys(body.bufferVersions ?? {})]
      .filter(path => /\.csay$/i.test(path))
    return json(res, 200, symbols.findReferences(entry, text, line + 1, character + 1,
      resolve(String(body.workspace || WORKSPACE)), { sourceOverride, extraFiles }))
  }

  if (req.method === 'POST' && url.pathname === '/api/check') {
    const elapsed = startTiming('editor-http')
    const body = await readJson(req)
    const file = String(body.file ?? FILE ?? '')
    if (!file) return json(res, 200, await analyzeText(String(body.text ?? '')))
    const { checkEditorDocument } = await import('./editor-analysis.mjs')
    const checked = checkEditorDocument(file, body, editorSourceOverride, instance)
    if (!checked) return json(res, 409, { needText: true })
    json(res, 200, checked)
    elapsed?.({ incremental: !!body.edit, reusedBuffers: Object.keys(body.bufferVersions ?? {}).length,
      variables: checked.variables?.length ?? checked.variableEdit?.rows.length ?? 0 })
    return
  }

  if (req.method === 'POST' && url.pathname === '/api/import-path') {
    const { file, target } = await readJson(req)
    if (typeof file !== 'string' || typeof target !== 'string' || extname(file).toLowerCase() !== '.csay' || extname(target).toLowerCase() !== '.csay' ||
        relative(file, target) === '' || !statSync(target, { throwIfNoEntry: false })?.isFile()) {
      return json(res, 400, { error: '请选择另一个存在的 .csay 文件。' })
    }
    const path = relative(dirname(file), target).replace(/\\/g, '/')
    return json(res, 200, { text: JSON.stringify(path).replaceAll('{', '\\{') })
  }

  if (req.method === 'POST' && url.pathname === '/api/format') {
    const body = await readJson(req)
    const { formatSource } = await import('../src/format-layout.ts')
    const text = String(body.text ?? '')
    const selection = body.selection
    if (selection !== undefined && (!Number.isSafeInteger(selection?.start) || !Number.isSafeInteger(selection?.end) ||
        selection.start < 0 || selection.start > selection.end || selection.end > text.length))
      return json(res, 400, { error: '排版选区超出源码范围。' })
    const indent = typeof body.indent === 'string' && /^[ \t]{1,8}$/.test(body.indent) ? body.indent : '    '
    const braceStyle = body.braceStyle === 'next' ? 'next' : 'same'
    const blankLines = typeof body.blankLines === 'boolean' ? body.blankLines : undefined
    const { diags, content } = formatSource(text, { indent, braceStyle, blankLines,
      preservePunctuation: body.preservePunctuation === true, finalNewline: !selection }, selection)
    const err = diags.find(d => d.severity === 'error')
    if (err) return json(res, 200, { ok: false, error: `第 ${err.line} 行，第 ${err.col} 列：${err.message}` })
    return json(res, 200, { ok: true, content, selection })
  }

  if (req.method === 'POST' && url.pathname === '/api/run-snippet') {
    const body = await readJson(req)
    const f = join(BUILD, '_snippet.csay')
    const r = await buildAndRun(f, res, String(body.code ?? ''))
    return json(res, 200, r)
  }

  if (req.method === 'POST' && url.pathname === '/api/run') {
    const body = await readJson(req)
    const f = resolve(String(body.file ?? FILE))
    if (extname(f).toLowerCase() !== '.csay') return json(res, 400, { error: '只能运行 .csay 文件' })
    const entry = statSync(f, { bigint: true, throwIfNoEntry: false })
    if (!entry?.isFile()) return json(res, 404, { error: '文件已移动或删除，请从文件树重新打开。' })
    if (usesUnitySource(f)) return json(res, 400, { error: 'Unity 脚本请在 Unity 中进入 Play 模式运行。' })
    const r = await buildAndRun(f, res, String(body.content ?? ''), entry)
    return json(res, 200, r)
  }

  if (req.method === 'POST' && url.pathname === '/api/run/command') {
    const { session, action, input, text } = await readJson(req)
    const run = getEditorRun(session)
    if (!run) return json(res, 404, { error: '运行已结束。' })
    if (action === 'stop') {
      run.stop('运行已停止')
      return json(res, 200, await run.wait())
    }
    const sendsLine = action === 'input' && typeof text === 'string' && !/[\r\n]/.test(text)
    if (!Number.isSafeInteger(input) || input < 1 || (!sendsLine && action !== 'eof')) {
      return json(res, 400, { error: '一次只能提交一行程序输入。' })
    }
    res.once('close', () => { if (!res.writableEnded) run.stop('运行请求已断开') })
    return json(res, 200, await run.sendInput(input, text, action === 'eof'))
  }

  if (req.method === 'POST' && url.pathname === '/api/debug/start') {
    const body = await readJson(req)
    if (typeof body.file !== 'string' || extname(body.file).toLowerCase() !== '.csay') {
      return json(res, 400, { error: '请选择要调试的 .csay 文件。' })
    }
    const file = resolve(body.file)
    if (!statSync(file, { throwIfNoEntry: false })?.isFile()) return json(res, 404, { error: '调试入口文件不存在。' })
    if (usesUnitySource(file)) return json(res, 400, { error: 'Unity 脚本由 Unity 编辑器执行和调试。' })
    if (readFileSync(file, 'utf8').replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n') !== body.content) {
      return json(res, 409, { error: '磁盘上的源码已变化，请重新打开后再调试。' })
    }
    const breakpoints = Object.create(null)
    for (const [path, lines] of Object.entries(body.breakpoints ?? {})) {
      if (extname(path).toLowerCase() !== '.csay' || !Array.isArray(lines) ||
          !lines.every(validBreakpoint)) {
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
    const revision = Number(url.searchParams.get('revision'))
    const state = url.searchParams.has('wait') ? await session.waitForChange(revision, res) : session.snapshot(revision)
    if (!res.destroyed) return json(res, 200, state)
    return
  }

  if (req.method === 'POST' && url.pathname === '/api/debug/inspect') {
    const body = await readJson(req)
    const session = getDebugSession(body.session)
    if (!session) return json(res, 404, { error: '调试会话已经结束。' })
    try {
      return json(res, 200, await session.inspect(body))
    } catch (error) {
      return json(res, error.status ?? 409, { error: error.message })
    }
  }

  if (req.method === 'POST' && url.pathname === '/api/debug/command') {
    const { session: id, action, file, lines, input, text, frame } = await readJson(req)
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
          !lines.every(validBreakpoint)) {
        return json(res, 400, { error: '断点文件或行号无效。' })
      }
      return json(res, 200, await session.command(action, resolve(file), lines))
    }
    return json(res, 200, await session.command(action, undefined, undefined, frame))
  }

  if (req.method === 'GET' && url.pathname === '/api/project') {
    const root = resolve(url.searchParams.get('dir') || WORKSPACE)
    const path = url.searchParams.get('path')
    const entry = url.searchParams.get('entry')
    if ((path || entry) && !projectRelativePath(root, resolve(path || entry)))
      return json(res, 400, { error: '请选择当前工作区内的项目或入口文件。' })
    let dir = path || entry ? dirname(resolve(path || entry)) : root
    if (entry && !path) {
      while (relative(root, dir) && !existsSync(projectFile(dir))) dir = dirname(dir)
    }
    if (!existsSync(dir) || !statSync(dir).isDirectory()) return json(res, 404, { error: '项目文件夹不存在' })
    return json(res, 200, { dir, ...loadProjectInfo(dir, path) })
  }

  if (req.method === 'POST' && url.pathname === '/api/project') {
    const body = await readJson(req)
    const dir = resolve(String(body.dir || WORKSPACE))
    try {
      const target = projectAt(dir, body.path)
      const previous = existsSync(target) ? readFileSync(target, 'utf8') : null
      if (body.source !== previous) return json(res, 409, { error: '项目文件已在磁盘上变化，请重新打开项目设置后再保存。' })
      const project = normalizeProject(dir, body.project)
      const source = projectText(previous, project)
      if (previous === null) writeFileSync(target, source, { flag: 'wx' })
      else if (source !== previous) replaceSourceFile(target, previous, source)
      return json(res, 200, { ok: true, path: target, source, project })
    } catch (e) {
      return json(res, 400, { error: String(e.message ?? e) })
    }
  }

  if (req.method === 'POST' && url.pathname === '/api/package') {
    const body = await readJson(req)
    const dir = resolve(String(body.dir || WORKSPACE))
    try {
      const manifest = projectAt(dir, body.path)
      if (body.path && (!existsSync(manifest) || readFileSync(manifest, 'utf8') !== body.source))
        return json(res, 409, { error: '项目文件已在磁盘上变化，请重新打包。' })
      return json(res, 200, await packageProject(dir, body.project, manifest, body.path ? body.source : undefined))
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
      if (process.connected) process.send('idle', () => process.exit(0))
      else process.exit(0)
    }
    await listenOnAvailablePort()
  })().catch(reportEditorStartError)
})

function scheduleEditorExit(emptyDelay = 5_000) {
  if (!background || closingEditor) return
  clearTimeout(editorExitTimer)
  if (editorPages.size > 0) return
  editorExitTimer = setTimeout(() => {
    if (editorPages.size === 0) closeEditor('idle')
  }, emptyDelay).unref()
}

function closeEditor(reason) {
  if (closingEditor) return
  closingEditor = true
  clearTimeout(editorExitTimer)
  diskMonitor.close()
  const debugClosed = closeDebugSessions()
  const runsClosed = closeEditorRuns()
  server.close(async () => {
    await Promise.all([runsClosed, debugClosed])
    if (editorRunBuildDirectory) {
      try { rmSync(editorRunBuildDirectory, { recursive: true, force: true }) }
      catch (error) { console.error('清理编辑器运行目录失败：' + error.message) }
    }
    await Promise.allSettled(new Set(packageJobs.values()))
    await waitForEditorRelease()
    if (reason === 'idle' && process.connected) process.send('idle', () => process.exit(0))
    else process.exit(0)
  })
  for (const view of editorViews) view.end()
  clearTimeout(diskNotice)
  for (const view of diskViews) view.end()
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
