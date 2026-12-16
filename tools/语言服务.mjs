import { lstatSync, readFileSync, watchFile } from 'node:fs'
import { extname, dirname, basename, relative, sep } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { analyzeDocument } from './editor-analysis.mjs'
import { utf16Offset } from '../src/text-position.ts'
import { startTiming } from '../src/timings.ts'
import { diskEvents, diskMonitor } from './editor-disk.mjs'
import { createPathMapper, importEdits, renameSources } from './editor-imports.mjs'
import { completeCsay, signatureHelp } from './editor-language.mjs'
import { describeSymbol, documentHighlights, documentSymbols, findDefinition, prefetchLayer, prepareRename, readLayer, skipSymbolEntry } from './符号索引.mjs'
import { closeSymbolWorkspace, inside, invalidateSymbols, searchSymbols, workspaceReferences } from './workspace-symbols.mjs'
import { planRename } from './改名.mjs'
import { externalEditorConfigPath, readExternalEditorConfig } from './external-editor-config.mjs'
import framing from './lsp-framing.cjs'

const documents = new Map()
// 按已推送的诊断登记依赖。多个入口可以同时读到同一路径的不同版本。
const inputs = new Map()
const projectBuffers = new Map()
const pending = new Map()
const notify = (method, params) => framing.sendMessage(process.stdout, { method, params })
const fileKey = (path) => process.platform === 'win32' ? path.toLowerCase() : path
const sourceOverride = (file) => documents.get(fileKey(file))?.text
let shuttingDown = false
let workspaceRoots = []
let versionedEdits = false
let relatedLocations = false

function workspaceFor(file) {
  return workspaceRoots.find(root => inside(root, file)) ?? dirname(file)
}

function workspaceEdit(changes) {
  if (!versionedEdits) return { changes: Object.fromEntries(changes.map(change => [change.textDocument.uri, change.edits])) }
  return { documentChanges: changes }
}

function fileOperations(capabilities) {
  const filters = [
    { scheme: 'file', pattern: { glob: '**/*', matches: 'file' } },
    { scheme: 'file', pattern: { glob: '**/*', matches: 'folder' } },
  ]
  return {
    ...(capabilities.willRename && { willRename: { filters } }),
    ...(capabilities.didRename && { didRename: { filters } }),
  }
}

function workspaceMoves(files) {
  const moves = []
  for (const { oldUri, newUri } of files) {
    if (!oldUri.startsWith('file:') || !newUri.startsWith('file:')) continue
    const from = fileURLToPath(oldUri), to = fileURLToPath(newUri)
    if (from === to || !workspaceRoots.some(root => sourceIn(root, from) && sourceIn(root, to))) continue
    moves.push({ from, to })
  }
  return moves
}

function sourceIn(root, file) {
  const path = relative(root, file)
  return path !== '' && inside(root, file) && !path.split(sep).some(skipSymbolEntry)
}

async function willRenameFiles(id, files) {
  let includeScripts = false
  const moves = workspaceMoves(files).filter(({ from, to }) => {
    const info = lstatSync(from, { throwIfNoEntry: false })
    if (info?.isDirectory()) { includeScripts = true; return true }
    if (!info?.isFile()) return false
    if (/\.csay$/i.test(from)) {
      if (!/\.csay$/i.test(to)) return false
      includeScripts = true
    }
    return true
  })
  if (!moves.length) return null
  const token = {}
  searches.set(id, token)
  const cancelled = () => searches.get(id) !== token || shuttingDown
  try {
    return await importChanges(createPathMapper(moves), includeScripts, cancelled)
  } finally {
    if (searches.get(id) === token) searches.delete(id)
  }
}

async function importChanges(movedPath, includeScripts, cancelled) {
  const sources = new Map()
  const roots = workspaceRoots
  for (const root of roots) {
    for (const path of renameSources(root, includeScripts)) sources.set(fileKey(path), path)
  }
  // 先分批核对磁盘版本，跳过没有引指令的文件。生成修改时再读取候选和最新缓冲区。
  const entries = [...sources]
  for (let i = 0; i < entries.length; i += 64) {
    await Promise.all(entries.slice(i, i + 64).map(async ([key, file]) => {
      if (documents.has(key) || /\.csayproj$/i.test(file)) return
      try {
        const layer = await prefetchLayer(file)
        if (layer && !layer.text.includes('引')) sources.delete(key)
      } catch (error) {
        if (error.code !== 'ENOENT') throw error
        sources.delete(key)
      }
    }))
    if (cancelled() || roots !== workspaceRoots) throw Object.assign(new Error('更新引路径已取消'), { code: -32800 })
  }
  for (const buffers of includeScripts ? [documents, projectBuffers] : [projectBuffers]) {
    for (const [key, { file }] of buffers) {
      if (roots.some(root => sourceIn(root, file))) sources.set(key, file)
    }
  }
  const changes = []
  for (const [key, file] of sources) {
    const doc = documents.get(key) ?? projectBuffers.get(key)
    const text = doc?.text ?? readLayer(file, true)?.text
    if (!text) continue
    const edits = importEdits(text, file, movedPath(file), movedPath)
    if (!edits.length) continue
    // 编辑先于移动执行，必须使用原 URI 和当前未保存的文档版本。
    const { rangeOf } = diagnosticRanges(text)
    changes.push({
      textDocument: { uri: doc?.uri ?? pathToFileURL(file).href, version: doc?.version ?? null },
      edits: edits.map(edit => ({ range: rangeOf(edit), newText: edit.quoted })),
    })
  }
  return changes.length ? workspaceEdit(changes) : null
}

function didRenameFiles(files) {
  const moves = workspaceMoves(files)
  if (!moves.length) return
  const affected = new Set()
  for (const { from, to } of moves) {
    affected.add(fileKey(from))
    affected.add(fileKey(to))
    diskEvents.emit('change', from, true)
    diskEvents.emit('change', to, true)
  }
  for (const [key, doc] of documents) {
    for (const file of doc.inputs ?? [key]) {
      let path = file
      while (!affected.has(path) && path !== dirname(path)) path = dirname(path)
      if (affected.has(path)) { scheduleDiagnostics(key); break }
    }
  }
}

function symbolRange(ref, name) {
  const start = { line: ref.line - 1, character: ref.col - 1 }
  return { start, end: { ...start, character: start.character + name.length } }
}

const symbolKinds = { namespace: 3, class: 5, method: 6, property: 7, field: 8, enum: 10,
  interface: 11, function: 12, variable: 13, delegate: 12, enumItem: 22, struct: 23 }
const searches = new Map()
function symbolInfo(item, uri) {
  return { name: item.name, kind: symbolKinds[item.kind], containerName: item.container,
    location: { uri, range: symbolRange(item, item.name) } }
}

// 同一份大纲代表声明和坐标均未变化。索引淘汰时一起释放转换结果。
const outlines = new WeakMap()
function outline(file, uri, doc) {
  const items = documentSymbols(doc?.file ?? file, doc?.text ?? readLayer(file, true)?.text ?? '')
  const cached = outlines.get(items)
  if (cached?.uri === uri) return cached.result
  const result = framing.prepareResult(items.map(item => symbolInfo(item, uri)))
  outlines.set(items, { uri, result })
  return result
}

async function symbols(id, query) {
  const token = {}
  searches.set(id, token)
  const cancelled = () => searches.get(id) !== token || shuttingDown
  try {
    const buffers = Array.from(documents.values(), doc => [doc.file, doc.text])
    const roots = workspaceRoots.length ? workspaceRoots : [...new Set(buffers.map(([path]) => dirname(path)))]
    const items = await searchSymbols({ roots, buffers, query, limit: 200, cancelled })
    if (cancelled()) throw Object.assign(new Error('查找已取消'), { code: -32800 })
    let previous, uri
    return items.map(item => {
      if (previous !== item.file) {
        previous = item.file
        uri = documents.get(fileKey(item.file))?.uri ?? pathToFileURL(item.file).href
      }
      return symbolInfo(item, uri)
    })
  } finally {
    if (searches.get(id) === token) searches.delete(id)
  }
}

function fileOf(uri) {
  if (typeof uri !== 'string' || !uri.startsWith('file:')) return null
  const file = fileURLToPath(uri)
  return extname(file).toLowerCase() === '.csay' ? file : null
}

function changeOffset(text, lineStarts, { line, character }) {
  if (!Number.isInteger(line) || line < 0 || !Number.isInteger(character) || character < 0) {
    throw new Error('文档变更的位置无效')
  }
  if (lineStarts.length <= line + 1) {
    const newline = /\r\n?|\n/g
    newline.lastIndex = lineStarts.at(-1)
    while (lineStarts.length <= line + 1 && newline.exec(text)) lineStarts.push(newline.lastIndex)
  }
  const start = lineStarts[line]
  if (start === undefined) throw new Error('文档变更的行号超出范围')
  const next = lineStarts[line + 1]
  let end = next === undefined ? text.length : next - 1
  if (next !== undefined && end > start && text[end] === '\n' && text[end - 1] === '\r') end--
  return Math.min(start + character, end)
}

function applyDocumentChanges(document, changes) {
  let text = document.text
  let lineStarts = document.lineStarts ?? [0]
  document.lineStarts = undefined
  for (const change of changes) {
    if (typeof change.text !== 'string') throw new Error('文档变更缺少文本')
    if (!change.range) {
      text = change.text
      lineStarts = [0]
      continue
    }
    const start = changeOffset(text, lineStarts, change.range.start)
    const end = changeOffset(text, lineStarts, change.range.end)
    if (end < start) throw new Error('文档变更的范围无效')
    text = text.slice(0, start) + change.text + text.slice(end)
    // 从前一行重新识别换行，以处理编辑接缝正好形成 CRLF 的情况。
    lineStarts.length = Math.min(lineStarts.length, Math.max(1, change.range.start.line))
  }
  document.text = text
  document.lineStarts = lineStarts
}

function diagnosticRanges(text) {
  const bom = Number(text.startsWith('\uFEFF'))
  const rows = text.replace(/\r\n?/g, '\n').replace(/^\uFEFF/, '').split('\n')
  const starts = [0]
  function position(offset) {
    while (starts.length < rows.length && starts.at(-1) + rows[starts.length - 1].length < offset) {
      starts.push(starts.at(-1) + rows[starts.length - 1].length + 1)
    }
    let low = 0
    let high = starts.length
    while (low + 1 < high) {
      const middle = (low + high) >> 1
      if (starts[middle] <= offset) low = middle
      else high = middle
    }
    return { line: low, character: offset - starts[low] + (low === 0 ? bom : 0) }
  }
  const rangeOf = range => ({ start: position(range.start), end: position(range.end) })
  function issueRange(diagnostic) {
    if (diagnostic.range) return rangeOf(diagnostic.range)
    const line = Math.min(rows.length - 1, Math.max(0, diagnostic.line - 1))
    const offset = utf16Offset(rows[line], diagnostic.col - 1)
    const character = offset + (line === 0 ? bom : 0)
    const word = /^[\w\p{Script=Han}]+|^./u.exec(rows[line].slice(offset))?.[0] ?? ''
    return { start: { line, character }, end: { line, character: character + word.length } }
  }
  return { rangeOf, issueRange }
}

function forgetInputs(key, document) {
  for (const path of document?.inputs ?? []) {
    const input = inputs.get(path)
    input.readers.delete(key)
    if (!input.readers.size) inputs.delete(path)
  }
  if (document) document.inputs = undefined
}

function publishInputs(key, document, loaded) {
  forgetInputs(key, document)
  if (!loaded) return
  document.inputs = new Set()
  function register(file, stamp) {
    const path = fileKey(file)
    let input = inputs.get(path)
    if (!input) {
      input = { file, readers: new Map(), diskStamp: stamp }
      inputs.set(path, input)
    }
    document.inputs.add(path)
    input.readers.set(key, stamp)
    if (input.diskStamp !== stamp) input.diskStamp = undefined
    // 读取磁盘期间发布了新诊断，旧读数不能再用于这批入口。
    if (checkingDisk?.has(path)) queueDiskCheck(path)
  }
  // undefined 代表未保存的缓冲区，null 代表磁盘上缺失的文件。
  for (const [file, stamp] of loaded.diskInputs) register(file, stamp)
  for (const file of loaded.files) if (!document.inputs.has(fileKey(file))) register(file)
}

function languageDiagnostics(document, loaded, actions) {
  const { file, text } = document
  if (!loaded.diags.length) return []
  const { rangeOf, issueRange } = diagnosticRanges(text)
  const locations = new Map()
  return loaded.diags.map(diagnostic => {
    const path = diagnostic.filePath
    const external = path && fileKey(path) !== fileKey(file)
    if (external) {
      const site = loaded.importSites.get(path)
      const item = {
        range: site ? issueRange(site) : { start: { line: 0, character: 0 }, end: { line: 0, character: 0 } },
        severity: diagnostic.severity === 'error' ? 1 : 2, source: 'Csay',
        message: `${basename(path)} 第 ${diagnostic.line} 行 · ${diagnostic.message}`,
      }
      if (relatedLocations) {
        if (!locations.has(path)) {
          const source = sourceOverride(path) ?? readLayer(path)?.text
          locations.set(path, source === undefined ? null : diagnosticRanges(source))
        }
        const ranges = locations.get(path)
        if (ranges) item.relatedInformation = [{
          location: { uri: documents.get(fileKey(path))?.uri ?? pathToFileURL(path).href, range: ranges.issueRange(diagnostic) },
          message: diagnostic.message,
        }]
      }
      return item
    }
    const range = issueRange(diagnostic)
    const item = {
      range,
      severity: diagnostic.severity === 'error' ? 1 : 2, source: 'Csay',
      message: diagnostic.hint ? `${diagnostic.message}\n${diagnostic.hint}` : diagnostic.message,
    }
    const fix = diagnostic.quickFix
    if (actions && fix && fix.kind !== 'import') {
      const edit = { range: rangeOf(fix), newText: fix.text }
      const title = fix.kind === 'remove' ? '删除多余符号'
        : (fix.kind === 'insert' ? '插入' : '替换为') + (fix.text === ' ' ? '空格' : '「' + fix.text + '」')
      actions.push({ title, kind: 'quickfix', diagnostics: [item], edit: workspaceEdit([
        { textDocument: { uri: document.uri, version: document.version }, edits: [edit] },
      ]) })
    }
    return item
  })
}

const before = (a, b) => a.line < b.line || (a.line === b.line && a.character < b.character)

async function formatDocument(text, { options, range }) {
  const { formattingEdits } = await import('../src/format-layout.ts')
  const size = options?.tabSize
  const indent = options?.insertSpaces === false ? '\t' : ' '.repeat(Number.isInteger(size) && size > 0 && size <= 32 ? size : 4)
  const edits = formattingEdits(text, { indent, braceStyle: 'same', finalNewline: !range && options?.insertFinalNewline === true })
  if (!edits.length) return []
  const { rangeOf } = diagnosticRanges(text)
  const eol = /\r\n?|\n/.exec(text)?.[0] ?? '\n'
  const changes = []
  for (const edit of edits) {
    const span = rangeOf(edit)
    if (range && (before(span.start, range.start) || before(range.end, span.end) || !before(span.start, range.end))) continue
    changes.push({ range: span, newText: edit.text.replaceAll('\n', eol) })
  }
  return changes
}

function quickFixes(document, { range, context }) {
  if (!document || readExternalEditorConfig().diagnostics === false ||
      (context?.only && !context.only.includes('quickfix'))) return []
  const actions = []
  languageDiagnostics(document, analyzeDocument(document.file, document.text, sourceOverride), actions)
  return actions.filter(action => {
    const issue = action.diagnostics[0].range
    return !before(issue.end, range.start) && !before(range.end, issue.start)
  })
}

function scheduleDiagnostics(key, delay) {
  clearTimeout(pending.get(key))
  pending.set(key, setTimeout(() => {
    pending.delete(key)
    const doc = documents.get(key)
    if (!doc || shuttingDown) return
    try {
      const disabled = readExternalEditorConfig().diagnostics === false
      const loaded = disabled ? null : analyzeDocument(doc.file, doc.text, sourceOverride)
      const diagnostics = loaded ? languageDiagnostics(doc, loaded) : []
      notify('textDocument/publishDiagnostics', { uri: doc.uri, version: doc.version, diagnostics })
      publishInputs(key, doc, loaded)
    } catch (error) { notify('window/logMessage', { type: 1, message: `Csay 检查失败：${error.message}` }) }
  }, delay ?? Math.min(180, 40 + Math.floor((documents.get(key)?.text.length ?? 0) / 1500))))
}

function changed(key) {
  if (documents.has(key)) scheduleDiagnostics(key)
  for (const other of inputs.get(key)?.readers.keys() ?? []) {
    if (other !== key) scheduleDiagnostics(other)
  }
}

// 独立的 LSP 客户端未必发送 watchedFiles，依赖也可能位于工作区之外。
let dirty = new Set(), checkingDisk, diskFlush
function queueDiskCheck(path) {
  if (shuttingDown || !inputs.has(path) || documents.has(path)) return
  dirty.add(path)
  if (!checkingDisk && !diskFlush) diskFlush = setImmediate(checkDiskInputs)
}
diskEvents.on('change', (file, structure) => {
  invalidateSymbols(file, structure)
  queueDiskCheck(fileKey(file))
})
async function checkDiskInputs() {
  diskFlush = undefined
  if (shuttingDown) return
  checkingDisk = dirty
  dirty = new Set()
  const watched = []
  for (const path of checkingDisk) {
    const input = inputs.get(path)
    if (input && !documents.has(path)) watched.push(input)
  }
  try {
    const changes = await diskMonitor.changesSince(watched)
    if (shuttingDown) return
    for (const { file, diskStamp } of changes) {
      const path = fileKey(file)
      const input = inputs.get(path)
      if (!input || dirty.has(path) || documents.has(path)) continue
      // 不同入口先后发布，只有全部追上磁盘版本后才能共享同一个读数。
      let current = true
      for (const [key, stamp] of input.readers) {
        if (stamp === diskStamp) continue
        current = false
        if (!pending.has(key)) scheduleDiagnostics(key, 8)
      }
      if (current) input.diskStamp = diskStamp
      else invalidateSymbols(file)
    }
  } finally {
    checkingDisk = undefined
    if (dirty.size && !shuttingDown) diskFlush = setImmediate(checkDiskInputs)
  }
}
const diskTimer = setInterval(() => {
  for (const path of inputs.keys()) queueDiskCheck(path)
}, 2000).unref()
function stopDiagnostics() {
  clearInterval(diskTimer)
  clearImmediate(diskFlush)
  dirty.clear()
  inputs.clear()
  diskMonitor.close()
  for (const timer of pending.values()) clearTimeout(timer)
  pending.clear()
}

function handle(method, params, id) {
  if (method === 'initialize') {
    relatedLocations = !!params.capabilities?.textDocument?.publishDiagnostics?.relatedInformation
    versionedEdits = !!params.capabilities?.workspace?.workspaceEdit?.documentChanges
    workspaceRoots = (params.workspaceFolders ?? [{ uri: params.rootUri }])
      .filter(folder => folder.uri?.startsWith('file:')).map(folder => fileURLToPath(folder.uri))
      .sort((a, b) => b.length - a.length)
    return { capabilities: {
      positionEncoding: 'utf-16', textDocumentSync: { openClose: true, change: 2, save: true },
      completionProvider: { triggerCharacters: ['.', '．'] }, definitionProvider: true, hoverProvider: true,
      signatureHelpProvider: { triggerCharacters: ['(', '（', ',', '，', '、', ':', '：'], retriggerCharacters: [')', '）'] },
      referencesProvider: true, documentHighlightProvider: true,
      documentFormattingProvider: true, documentRangeFormattingProvider: true,
      renameProvider: params.capabilities?.textDocument?.rename?.prepareSupport ? { prepareProvider: true } : true,
      documentSymbolProvider: true, workspaceSymbolProvider: true,
      workspace: { workspaceFolders: { supported: true, changeNotifications: true },
        fileOperations: fileOperations(params.capabilities?.workspace?.fileOperations ?? {}) },
      codeActionProvider: { codeActionKinds: ['quickfix'] },
    }, serverInfo: { name: 'Csay' } }
  }
  if (method === 'shutdown') {
    shuttingDown = true
    stopDiagnostics()
    for (const root of workspaceRoots) closeSymbolWorkspace(root)
    return null
  }
  if (method === 'exit') { process.exit(shuttingDown ? 0 : 1) }
  if (shuttingDown) return null
  if (method === '$/cancelRequest') { searches.delete(params.id); return }
  if (method === 'workspace/symbol') return symbols(id, params.query)
  if (method === 'workspace/willRenameFiles') return willRenameFiles(id, params.files)
  if (method === 'workspace/didRenameFiles') return didRenameFiles(params.files)
  if (method === 'workspace/didChangeWorkspaceFolders') {
    const roots = new Set(workspaceRoots)
    for (const folder of params.event.removed) if (folder.uri.startsWith('file:')) {
      const root = fileURLToPath(folder.uri)
      roots.delete(root)
      closeSymbolWorkspace(root)
    }
    for (const folder of params.event.added) if (folder.uri.startsWith('file:')) roots.add(fileURLToPath(folder.uri))
    workspaceRoots = Array.from(roots).sort((a, b) => b.length - a.length)
    return
  }
  if (method === 'workspace/didChangeWatchedFiles') {
    const files = new Set()
    for (const { uri, type } of params.changes) {
      if (!uri.startsWith('file:')) continue
      const path = fileURLToPath(uri)
      files.add(fileKey(path))
      diskEvents.emit('change', path, type === 1 || type === 3)
    }
    const affected = new Set()
    for (const path of files) for (const key of inputs.get(path)?.readers.keys() ?? []) affected.add(key)
    for (const key of affected) scheduleDiagnostics(key)
    return
  }
  const uri = params.textDocument?.uri
  if (uri?.startsWith('file:') && /\.csayproj$/i.test(uri)) {
    const file = fileURLToPath(uri)
    const key = fileKey(file)
    if (method === 'textDocument/didOpen') projectBuffers.set(key, { file, ...params.textDocument })
    if (method === 'textDocument/didClose') projectBuffers.delete(key)
    if (method === 'textDocument/didChange' && projectBuffers.has(key)) {
      const doc = projectBuffers.get(key)
      applyDocumentChanges(doc, params.contentChanges)
      doc.version = params.textDocument.version
    }
    return null
  }
  const file = fileOf(uri)
  if (!file) return null
  const key = fileKey(file)
  if (method === 'textDocument/didOpen') {
    forgetInputs(key, documents.get(key))
    documents.set(key, { file, uri, text: params.textDocument.text, version: params.textDocument.version })
    changed(key)
    return
  }
  const doc = documents.get(key)
  if (method === 'textDocument/didChange') {
    if (doc && params.contentChanges.length) {
      applyDocumentChanges(doc, params.contentChanges)
      doc.version = params.textDocument.version
      changed(key)
    }
    return
  }
  if (method === 'textDocument/didClose') {
    diskEvents.emit('change', file)
    forgetInputs(key, doc)
    documents.delete(key)
    clearTimeout(pending.get(key))
    pending.delete(key)
    notify('textDocument/publishDiagnostics', { uri, diagnostics: [] })
    changed(key)
    return
  }
  if (method === 'textDocument/didSave') { diskEvents.emit('change', file); changed(key); return }
  if (method === 'textDocument/documentSymbol') return outline(file, uri, doc)
  if (method === 'textDocument/codeAction') return quickFixes(doc, params)
  if (method === 'textDocument/formatting' || method === 'textDocument/rangeFormatting') {
    return formatDocument(doc?.text ?? readFileSync(file, 'utf8'), params)
  }
  if (method === 'textDocument/signatureHelp') {
    if (readExternalEditorConfig().completion === false) return null
    return signatureHelp(file, doc?.text ?? readFileSync(file, 'utf8'), params.position, sourceOverride, doc)
  }
  if (method === 'textDocument/completion') {
    if (readExternalEditorConfig().completion === false) return []
    const elapsed = startTiming('lsp-completion')
    const items = completeCsay(file, doc?.text ?? readFileSync(file, 'utf8'), params.position, sourceOverride, doc)
    elapsed?.({ items: items.length })
    return { isIncomplete: true, items }
  }
  if (method === 'textDocument/documentHighlight' || method === 'textDocument/prepareRename') {
    const { line, character } = params.position
    const source = doc?.text ?? readFileSync(file, 'utf8')
    if (method === 'textDocument/prepareRename') {
      const prepared = prepareRename(file, source, line + 1, character + 1, sourceOverride)
      if (!prepared || !inside(workspaceFor(file), prepared.file)) return null
      const { start, name } = prepared.word
      return { range: symbolRange({ line: line + 1, col: start }, name), placeholder: name }
    }
    const { name, positions } = documentHighlights(file, source, line + 1, character + 1, sourceOverride)
    return positions.map(([line, character, kind]) => ({ kind,
      range: { start: { line, character }, end: { line, character: character + name.length } } }))
  }
  if (method === 'textDocument/references' || method === 'textDocument/rename') {
    const { line, character } = params.position
    const args = [file, doc?.text ?? readFileSync(file, 'utf8'), line + 1, character + 1]
    const root = workspaceFor(file)
    const extraFiles = Array.from(documents.values(), doc => doc.file).filter(path => inside(root, path))
    if (method === 'textDocument/references') {
      const found = workspaceReferences(...args, root, { limit: Infinity, sourceOverride, extraFiles })
      return found.refs.filter(ref => !ref.definition || params.context?.includeDeclaration).map(ref => ({
        uri: pathToFileURL(ref.file).href, range: symbolRange(ref, found.name),
      }))
    }
    const { name, groups } = planRename(...args, params.newName, root, sourceOverride, extraFiles)
    return workspaceEdit(Array.from(groups.values(), group => {
      const open = documents.get(fileKey(group.file))
      return {
        textDocument: { uri: open?.uri ?? pathToFileURL(group.file).href, version: open?.version ?? null },
        edits: group.refs.map(ref => ({ range: symbolRange(ref, name), newText: params.newName })),
      }
    }))
  }
  if (method === 'textDocument/hover') {
    const { line, character } = params.position
    const hover = describeSymbol(file, doc?.text ?? readFileSync(file, 'utf8'), line + 1, character + 1, sourceOverride)
    if (!hover) return null
    const { definition, word, signature } = hover
    const location = definition && basename(definition.file) + ' · 第 ' + definition.line + ' 行'
    const value = [signature, hover.doc, location].filter(Boolean).join('\n\n')
    return { contents: { kind: 'plaintext', value }, range: symbolRange({ line: line + 1, col: word.start }, word.name) }
  }
  if (method === 'textDocument/definition') {
    const { line, character } = params.position
    const definition = findDefinition(file, doc?.text ?? readFileSync(file, 'utf8'), line + 1, character + 1, sourceOverride).definition
    if (!definition) return null
    return { uri: pathToFileURL(definition.file).href, range: symbolRange(definition, definition.name) }
  }
  return null
}

watchFile(externalEditorConfigPath, { persistent: false, interval: 1000 }, () => {
  if (!shuttingDown) for (const key of documents.keys()) scheduleDiagnostics(key)
})
process.stdin.on('error', error => { process.stderr.write(`${error.message}\n`); process.exitCode = 1 })
process.stdin.on('end', () => { shuttingDown = true; stopDiagnostics() })
framing.readMessages(process.stdin, async (message) => {
  try {
    const result = await handle(message.method, message.params ?? {}, message.id)
    if (message.id !== undefined) framing.sendMessage(process.stdout, { id: message.id, result: result ?? null })
  } catch (error) {
    if (message.id !== undefined) framing.sendMessage(process.stdout, { id: message.id, error: { code: error.code === -32800 ? -32800 : -32603, message: error.message } })
    else notify('window/logMessage', { type: 1, message: error.message })
  }
})
