// 编辑器符号索引：转到定义 / 查找引用。
// 只做名字级索引，不做类型推断；对 Csay 这种中文标识符已经足够实用。
import { readFileSync, writeFileSync, mkdirSync, existsSync, readdirSync, statSync } from 'node:fs'
import { resolve, dirname, basename, join } from 'node:path'
import { parse, parseEditorImports } from '../src/parser.ts'
import { tokenize } from '../src/lexer.ts'
import { utf16Offset } from '../src/text-position.ts'
import lexical from '../src/lexical-rules.cjs'
import { serialize, deserialize } from 'node:v8'

const IDENT = new RegExp(lexical.identifier, 'gu')
const MEMBER_KINDS = new Set(['field', 'method', 'property'])
const SKIP_DIRS = new Set(['.git', 'build', 'release', 'node_modules', 'codemirror', 'tcc', '.workbuddy'])

const unitCache = new Map()
const sourceCache = new Map()
const sourceCacheLimit = 16 * 1024 * 1024
let sourceCacheSize = 0
const CACHE_VERSION = 5
let diskPath = ''
let disk = { version: CACHE_VERSION, files: {} }
let diskDirty = false

export function setIndexCache(path) {
  diskPath = path
  disk = { version: CACHE_VERSION, files: {} }
  diskDirty = false
  if (!path || !existsSync(path)) return
  try {
    const data = deserialize(readFileSync(path))
    if (data && data.version === CACHE_VERSION) disk = data
    else diskDirty = true
  } catch {
    diskDirty = true
  }
}

function fileState(file) {
  const st = statSync(file, { bigint: true, throwIfNoEntry: false })
  return st?.isFile() ? [st.dev, st.ino, st.mtimeNs, st.ctimeNs, st.size].join(':') : null
}

function flushIndex() {
  if (!diskPath || !diskDirty) return
  mkdirSync(dirname(diskPath), { recursive: true })
  writeFileSync(diskPath, serialize(disk))
  diskDirty = false
}

function cachedUnit(file, text, stamp, recover = false, parseRecovery) {
  if (recover) {
    const hit = unitCache.get(file)
    if (hit?.text === text && hit.recovered) return hit.recovered
    const unit = parseRecovery ? parseRecovery() : parse(text, false, true).unit
    unitCache.set(file, { ...(hit?.text === text ? hit : {}), text, recovered: unit })
    return unit
  }
  const hit = unitCache.get(file)
  if (hit?.text === text && hit.unit) return hit.unit
  const matching = hit?.text === text ? hit : undefined
  const stored = diskPath && stamp ? disk.files[file] : null
  if (stored?.stamp === stamp && stored?.unit) {
    unitCache.set(file, { ...matching, text, unit: stored.unit })
    return stored.unit
  }
  const { unit } = parse(text)
  unitCache.set(file, { ...matching, text, unit })
  if (diskPath && stamp) {
    disk.files[file] = { stamp, unit }
    diskDirty = true
  }
  return unit
}

function rememberSource(file, entry, extraSize = 0) {
  const size = (file.length + entry.text.length) * 2 + 256 + extraSize
  if (size > sourceCacheLimit) return
  sourceCacheSize -= sourceCache.get(file)?.size ?? 0
  sourceCache.delete(file)
  while (sourceCacheSize + size > sourceCacheLimit) {
    const [oldest, value] = sourceCache.entries().next().value
    sourceCacheSize -= value.size
    sourceCache.delete(oldest)
  }
  sourceCache.set(file, { ...entry, size })
  sourceCacheSize += size
}

function lineText(source, line) {
  return String(source).split(/\r?\n/)[line - 1] ?? ''
}

function locate(text, name, fromCol = 1) {
  let at = text.indexOf(name, utf16Offset(text, fromCol - 1))
  if (at < 0) at = text.indexOf(name)
  return at < 0 ? 1 : at + 1
}

function resolveImport(from, name) {
  const dir = dirname(from)
  return resolve(dir, name.endsWith('.csay') ? name : name + '.csay')
}

export function wordAt(source, line, col) {
  return wordOnLine(lineText(source, line), col)
}

function wordOnLine(text, col) {
  const i = Math.max(0, Math.min(col - 1, text.length))
  IDENT.lastIndex = 0
  let match
  while ((match = IDENT.exec(text)) && match.index <= i) {
    if (i <= IDENT.lastIndex) return { name: match[0], start: match.index + 1, end: IDENT.lastIndex + 1 }
  }
  return null
}

function readLayer(path) {
  try {
    const stamp = fileState(path)
    if (stamp === null) return null
    const cached = sourceCache.get(path)
    if (cached?.stamp === stamp) {
      sourceCache.delete(path)
      sourceCache.set(path, cached)
      return cached
    }
    const result = { stamp, text: readFileSync(path, 'utf8') }
    rememberSource(path, result)
    return result
  } catch {
    return null
  }
}

export function loadProgramSources(entry, source, sourceOverride) {
  const layers = loadLayers(entry, source, sourceOverride, true)
  const publicNames = new Set()
  for (const layer of layers) {
    for (const d of layer.unit.decls) if (!(d.modifiers || []).includes('私有')) publicNames.add(d.name)
    for (const s of layer.unit.stmts) {
      if (s.kind === 'localFunc' && !(s.modifiers || []).includes('私有')) publicNames.add(s.name)
    }
  }
  return layers.map((layer) => {
    const hidden = []
    const globals = []
    for (const d of layer.unit.decls) {
      if ((d.modifiers || []).includes('私有') && !publicNames.has(d.name)) hidden.push(d.name)
    }
    for (const s of layer.unit.stmts) {
      if (s.kind === 'localFunc' && (s.modifiers || []).includes('私有') && !publicNames.has(s.name)) hidden.push(s.name)
      else if (s.kind === 'var') globals.push(s.name)
    }
    return { path: layer.path, text: layer.source, private: hidden, globals }
  })
}

function loadLayers(entry, entrySource, sourceOverride, keepPartialImports = false, recover = false, parseEntry) {
  const layers = []
  const seen = new Set()
  function visit(path, source, parseRecovery) {
    const abs = resolve(path)
    if (seen.has(abs)) return
    seen.add(abs)
    const buffer = source ?? sourceOverride?.(abs)
    const diskSource = buffer == null ? readLayer(abs) : null
    const src = buffer ?? diskSource?.text
    if (src === undefined) return
    const unit = cachedUnit(abs, src, diskSource?.stamp, recover, parseRecovery)
    let partialImports = []
    if (keepPartialImports && !unit.usings.length && src.includes('引')) {
      const cached = unitCache.get(abs)
      partialImports = cached.partialImports ??= parseEditorImports(src)
    }
    layers.push({ path: abs, source: src, unit, hasPartialImports: partialImports.length > 0 })
    const imports = partialImports.length ? partialImports : unit.usings
    for (const directive of imports) {
      visit(resolveImport(abs, directive.path))
    }
  }
  visit(entry, entrySource, parseEntry)
  flushIndex()
  return layers
}

function addCandidate(out, layer, node, name, kind, container) {
  if (name) out(layer, node, name, kind, container)
}

function addParams(out, layer, params, owner, container) {
  for (const p of params) {
    addCandidate(out, layer, owner, p.name, 'parameter', container)
  }
}

function walkExpr(out, layer, expr, container) {
  if (!expr) return
  switch (expr.kind) {
    case 'binary': walkExpr(out, layer, expr.left, container); walkExpr(out, layer, expr.right, container); break
    case 'unary': case 'postfix': walkExpr(out, layer, expr.operand, container); break
    case 'assign': walkExpr(out, layer, expr.target, container); walkExpr(out, layer, expr.value, container); break
    case 'cond': walkExpr(out, layer, expr.cond, container); walkExpr(out, layer, expr.then, container); walkExpr(out, layer, expr.else, container); break
    case 'call': walkExpr(out, layer, expr.callee, container); for (const a of expr.args) walkExpr(out, layer, a, container); break
    case 'member': walkExpr(out, layer, expr.target, container); break
    case 'index': walkExpr(out, layer, expr.target, container); walkExpr(out, layer, expr.index, container); break
    case 'new': for (const a of expr.args) walkExpr(out, layer, a, container); break
    case 'array': for (const a of expr.elems) walkExpr(out, layer, a, container); break
    case 'paren': walkExpr(out, layer, expr.expr, container); break
    case 'lambda':
      addParams(out, layer, expr.params, expr, container)
      if (expr.body.kind === 'block') walkStmt(out, layer, expr.body, container)
      else walkExpr(out, layer, expr.body, container)
      break
    default: break
  }
}

function walkStmt(out, layer, stmt, container) {
  if (!stmt) return
  switch (stmt.kind) {
    case 'block': for (const s of stmt.stmts) walkStmt(out, layer, s, container); break
    case 'var':
      addCandidate(out, layer, stmt, stmt.name, 'variable', container)
      walkExpr(out, layer, stmt.init, container)
      break
    case 'expr': walkExpr(out, layer, stmt.expr, container); break
    case 'if':
      walkExpr(out, layer, stmt.cond, container)
      walkStmt(out, layer, stmt.then, container)
      if (stmt.els) walkStmt(out, layer, stmt.els, container)
      break
    case 'while':
      walkExpr(out, layer, stmt.cond, container); walkStmt(out, layer, stmt.body, container); break
    case 'dowhile':
      walkStmt(out, layer, stmt.body, container); walkExpr(out, layer, stmt.cond, container); break
    case 'for':
      if (stmt.init) walkStmt(out, layer, stmt.init, container)
      walkExpr(out, layer, stmt.cond, container)
      for (const s of stmt.step) walkExpr(out, layer, s, container)
      walkStmt(out, layer, stmt.body, container)
      break
    case 'foreach':
      addCandidate(out, layer, stmt, stmt.name, 'variable', container)
      walkExpr(out, layer, stmt.iter, container)
      walkStmt(out, layer, stmt.body, container)
      break
    case 'switch':
      walkExpr(out, layer, stmt.subject, container)
      for (const c of stmt.clauses) for (const s of c.stmts) walkStmt(out, layer, s, container)
      break
    case 'return': walkExpr(out, layer, stmt.value, container); break
    case 'throw': walkExpr(out, layer, stmt.value, container); break
    case 'try':
      walkStmt(out, layer, stmt.body, container)
      for (const c of stmt.catches) {
        addCandidate(out, layer, stmt, c.name, 'variable', container)
        walkStmt(out, layer, c.body, container)
      }
      if (stmt.fin) walkStmt(out, layer, stmt.fin, container)
      break
    case 'region': walkStmt(out, layer, stmt.body, container); break
    case 'using':
      walkExpr(out, layer, stmt.target, container); walkStmt(out, layer, stmt.body, container); break
    case 'localFunc':
      addCandidate(out, layer, stmt, stmt.name, 'function', container)
      addParams(out, layer, stmt.params, stmt, container)
      walkStmt(out, layer, stmt.body, stmt.name)
      break
    default: break
  }
}

function walkMembers(out, layer, members, owner) {
  for (const m of members) {
    if (m.kind === 'field') {
      addCandidate(out, layer, m, m.name, 'field', owner)
      walkExpr(out, layer, m.init, m.name)
    } else if (m.kind === 'method') {
      addCandidate(out, layer, m, m.name, 'method', owner)
      addParams(out, layer, m.params, m, m.name)
      walkStmt(out, layer, m.body, m.name)
    } else if (m.kind === 'ctor') {
      addParams(out, layer, m.params, m, owner)
      walkStmt(out, layer, m.body, owner)
    } else if (m.kind === 'prop') {
      addCandidate(out, layer, m, m.name, 'property', owner)
      for (const a of m.accessors) walkStmt(out, layer, a.body, m.name)
    } else if (m.kind === 'ifaceMethod') {
      addCandidate(out, layer, m, m.name, 'method', owner)
    } else if (m.kind === 'ifaceProp') {
      addCandidate(out, layer, m, m.name, 'property', owner)
    }
  }
}

function walkDecls(out, layer, decls) {
  for (const d of decls) {
    if (d.kind === 'namespace') {
      addCandidate(out, layer, d, d.name, 'namespace', '')
      walkDecls(out, layer, d.decls)
      continue
    }
    const kind = d.kind === 'class' || d.kind === 'struct' ? 'class'
      : d.kind === 'interface' ? 'interface'
        : d.kind
    addCandidate(out, layer, d, d.name, kind, '')
    if (d.kind === 'enum') {
      for (const item of d.items) addCandidate(out, layer, item, item.name, 'enumItem', d.name)
    } else if (d.kind === 'delegate') {
      addParams(out, layer, d.params, d, d.name)
    } else {
      walkMembers(out, layer, d.members, d.name)
    }
  }
}

function chooseDefinition(layers, entry, line, name, memberOnly) {
  let first = null, own = null, earlier = null
  for (const layer of layers) {
    let rows
    const add = (layer, node, candidateName, kind, container) => {
      if (name !== candidateName || (memberOnly && !MEMBER_KINDS.has(kind))) return
      rows ??= layer.source.split(/\r?\n/)
      const col = locate(rows[node.line - 1] ?? '', name, node.col)
      const candidate = { file: layer.path, line: node.line, col, name, kind, container: container ?? '' }
      first ??= candidate
      if (layer.path !== entry) return
      own ??= candidate
      if (node.line <= line && (!earlier || node.line > earlier.line || (node.line === earlier.line && col > earlier.col))) {
        earlier = candidate
      }
    }
    walkDecls(add, layer, layer.unit.decls)
    for (const s of layer.unit.stmts) walkStmt(add, layer, s, '')
    if (own || first) break
  }
  return earlier ?? own ?? first
}

function memberOnlyAt(text, col) {
  let i = Math.max(0, col - 2)
  while (i >= 0 && /\s/.test(text[i] ?? '')) i--
  return text[i] === '.'
}

function importTarget(entry, text, word) {
  const before = text.slice(0, Math.max(0, word.start - 1))
  if (!/^\s*引\s+$/.test(before)) return null
  const target = resolveImport(entry, word.name)
  if (!existsSync(target)) return null
  return { file: target, line: 1, col: 1, name: word.name, kind: 'file', container: '' }
}

function findDefinitionInLayers(entry, source, line, col, sourceOverride) {
  const text = lineText(source, line)
  const word = wordOnLine(text, col)
  if (!word) return { found: false, name: '', definition: null }
  const imported = importTarget(entry, text, word)
  if (imported) return { found: true, name: word.name, word, definition: imported }
  const layers = loadLayers(entry, source, sourceOverride, true)
  const definition = chooseDefinition(layers, resolve(entry), line, word.name, memberOnlyAt(text, word.start))
  return { found: definition !== null, name: word.name, word, definition, layers }
}

export function findDefinition(entry, source, line, col, sourceOverride) {
  const { layers, ...result } = findDefinitionInLayers(entry, source, line, col, sourceOverride)
  return result
}

export function loadSymbolLayers(entry, source, sourceOverride, parseEntry) {
  return loadLayers(entry, source, sourceOverride, true, true, parseEntry)
}

function collectFiles(dir, out) {
  if (out.length >= 500) return
  let entries
  try {
    entries = readdirSync(dir, { withFileTypes: true })
  } catch {
    return
  }
  for (const e of entries) {
    if (out.length >= 500) return
    if (e.name.startsWith('.') || SKIP_DIRS.has(e.name)) continue
    const full = join(dir, e.name)
    if (e.isDirectory()) collectFiles(full, out)
    else if (e.isFile() && e.name.endsWith('.csay')) out.push(full)
  }
}

function indexReferences(source) {
  const locations = new Map()
  let size = 0
  function visit(tokens) {
    for (const t of tokens) {
      if (t.kind === 'ident') {
        let positions = locations.get(t.text)
        if (!positions) {
          positions = []
          locations.set(t.text, positions)
          size += t.text.length * 2 + 96
        }
        positions.push(t.line, t.col)
        size += 16
      } else if (t.kind === 'string' && t.segments) {
        for (const seg of t.segments) if (seg.kind === 'expr') visit(seg.tokens)
      }
    }
  }
  visit(tokenize(source).tokens)
  return { locations, size }
}

function tokenRefs(name, out, file, source) {
  // 标识符词法保留原文。没有原始字串的文件无需分词。
  if (!source.includes(name)) return
  const cached = sourceCache.get(file)
  const matching = cached?.text === source ? cached : null
  let indexed = matching?.indexed
  if (!indexed) {
    indexed = indexReferences(source)
    rememberSource(file, { text: source, stamp: matching?.stamp, indexed }, indexed.size)
  }
  const positions = indexed.locations.get(name)
  if (!positions) return
  const rows = source.split(/\r?\n/)
  for (let i = 0; i < positions.length; i += 2) {
    const line = positions[i]
    const text = rows[line - 1] ?? ''
    const col = utf16Offset(text, positions[i + 1] - 1) + 1
    out.push({ file, line, col, text: text.trim() })
  }
}

export function findReferences(entry, source, line, col, workspace) {
  const { layers, ...def } = findDefinitionInLayers(entry, source, line, col)
  if (!def.definition) return { ...def, refs: [], truncated: false }
  const imported = layers && !layers.some(layer => layer.hasPartialImports) ? layers : loadLayers(entry, source)
  const visited = new Set()
  const refs = []
  function add(file, text) {
    visited.add(file)
    try {
      tokenRefs(def.name, refs, file, text)
    } catch {}
  }
  for (const layer of imported) add(layer.path, layer.source)
  if (workspace) {
    const found = []
    collectFiles(workspace, found)
    for (const file of found) {
      const abs = resolve(file)
      if (visited.has(abs)) continue
      const content = readLayer(abs)
      if (content && content.text.length <= 1_000_000) add(abs, content.text)
    }
  }
  const absoluteEntry = resolve(entry)
  refs.sort((a, b) => (a.file === absoluteEntry ? -1 : b.file === absoluteEntry ? 1 : 0) || a.line - b.line || a.col - b.col)
  const seen = new Set()
  const unique = []
  for (const r of refs) {
    const key = r.file + ':' + r.line + ':' + r.col
    if (seen.has(key)) continue
    seen.add(key)
    unique.push({ ...r, definition: r.file === def.definition.file && r.line === def.definition.line && r.col === def.definition.col })
  }
  return { ...def, refs: unique.slice(0, 200), truncated: unique.length > 200 }
}
