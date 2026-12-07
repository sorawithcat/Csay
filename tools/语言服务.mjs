import { readFileSync, watchFile } from 'node:fs'
import { extname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { loadProgramSource } from '../src/loader.ts'
import { utf16Offset } from '../src/text-position.ts'
import { UNITY_ALIAS_FILE } from '../src/unity-aliases.ts'
import { completeCsay } from './editor-language.mjs'
import { findUnityAssetProject, usesUnitySource } from './editor-workspace.mjs'
import { findDefinition } from './符号索引.mjs'
import { externalEditorConfigPath, readExternalEditorConfig } from './external-editor-config.mjs'
import framing from './lsp-framing.cjs'

const documents = new Map()
const pending = new Map()
const notify = (method, params) => framing.sendMessage(process.stdout, { method, params })
const fileKey = (path) => process.platform === 'win32' ? path.toLowerCase() : path
const sourceOverride = (file) => documents.get(fileKey(file))?.text
let shuttingDown = false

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

function languageDiagnostics(document) {
  const { file, text } = document
  const loaded = loadProgramSource(file, text, { unity: usesUnitySource(file), quickFixes: true, sourceOverride })
  document.inputs = new Set(loaded.files.map(fileKey))
  const rows = text.replace(/\r\n?/g, '\n').replace(/^\uFEFF/, '').split('\n')
  return loaded.diags.filter(diagnostic => fileKey(diagnostic.filePath ?? file) === fileKey(file)).map(diagnostic => {
    const line = Math.min(rows.length - 1, Math.max(0, diagnostic.line - 1))
    const character = utf16Offset(rows[line], diagnostic.col - 1)
    const word = /^[\w\p{Script=Han}]+|^./u.exec(rows[line].slice(character))?.[0] ?? ''
    return {
      range: { start: { line, character }, end: { line, character: character + word.length } },
      severity: diagnostic.severity === 'error' ? 1 : 2, source: 'Csay',
      message: diagnostic.hint ? `${diagnostic.message}\n${diagnostic.hint}` : diagnostic.message,
    }
  })
}

function scheduleDiagnostics(key) {
  clearTimeout(pending.get(key))
  pending.set(key, setTimeout(() => {
    pending.delete(key)
    const doc = documents.get(key)
    if (!doc || shuttingDown) return
    try {
      const diagnostics = readExternalEditorConfig().diagnostics === false ? [] : languageDiagnostics(doc)
      notify('textDocument/publishDiagnostics', { uri: doc.uri, version: doc.version, diagnostics })
    } catch (error) { notify('window/logMessage', { type: 1, message: `Csay 检查失败：${error.message}` }) }
  }, 180))
}

function changed(key) {
  for (const [other, doc] of documents) {
    if (other === key || doc.inputs?.has(key)) scheduleDiagnostics(other)
  }
}

function handle(method, params) {
  if (method === 'initialize') return { capabilities: {
    positionEncoding: 'utf-16', textDocumentSync: { openClose: true, change: 2, save: true },
    completionProvider: { triggerCharacters: ['.', '．'] }, definitionProvider: true,
  }, serverInfo: { name: 'Csay' } }
  if (method === 'shutdown') { shuttingDown = true; return null }
  if (method === 'exit') { process.exit(shuttingDown ? 0 : 1) }
  if (shuttingDown) return null
  if (method === 'workspace/didChangeWatchedFiles') {
    const files = new Set(params.changes.filter(({ uri }) => uri.startsWith('file:')).map(({ uri }) => fileKey(fileURLToPath(uri))))
    for (const [key, doc] of documents) {
      const project = findUnityAssetProject(doc.file)
      if ([...(doc.inputs ?? [])].some(file => files.has(file)) ||
          project && files.has(fileKey(join(project.assets, UNITY_ALIAS_FILE)))) scheduleDiagnostics(key)
    }
    return
  }
  const uri = params.textDocument?.uri
  const file = fileOf(uri)
  if (!file) return null
  const key = fileKey(file)
  if (method === 'textDocument/didOpen') {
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
    documents.delete(key)
    clearTimeout(pending.get(key))
    pending.delete(key)
    notify('textDocument/publishDiagnostics', { uri, diagnostics: [] })
    changed(key)
    return
  }
  if (method === 'textDocument/didSave') { changed(key); return }
  if (method === 'textDocument/completion') {
    if (readExternalEditorConfig().completion === false) return []
    return completeCsay(file, doc?.text ?? readFileSync(file, 'utf8'), params.position, sourceOverride)
  }
  if (method === 'textDocument/definition') {
    const { line, character } = params.position
    const definition = findDefinition(file, doc?.text ?? readFileSync(file, 'utf8'), line + 1, character + 1, sourceOverride).definition
    if (!definition) return null
    const start = { line: definition.line - 1, character: definition.col - 1 }
    return { uri: pathToFileURL(definition.file).href, range: { start, end: { ...start, character: start.character + definition.name.length } } }
  }
  return null
}

watchFile(externalEditorConfigPath, { persistent: false, interval: 1000 }, () => {
  if (!shuttingDown) for (const key of documents.keys()) scheduleDiagnostics(key)
})
process.stdin.on('error', error => { process.stderr.write(`${error.message}\n`); process.exitCode = 1 })
process.stdin.on('end', () => { for (const timer of pending.values()) clearTimeout(timer) })
framing.readMessages(process.stdin, (message) => {
  try {
    const result = handle(message.method, message.params ?? {})
    if (message.id !== undefined) framing.sendMessage(process.stdout, { id: message.id, result: result ?? null })
  } catch (error) {
    if (message.id !== undefined) framing.sendMessage(process.stdout, { id: message.id, error: { code: -32603, message: error.message } })
    else notify('window/logMessage', { type: 1, message: error.message })
  }
})
