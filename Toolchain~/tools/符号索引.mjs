// 编辑器符号索引：转到定义 / 查找引用。
// 先按引入关系和词法作用域筛选，重命名遇到无法区分的同名声明时停止。
import { readFileSync, writeFileSync, mkdirSync, existsSync, readdirSync, statSync } from 'node:fs'
import { readFile, stat } from 'node:fs/promises'
import { resolve, dirname, join } from 'node:path'
import { declaresUnityBehaviour, getUnityPrelude, resolveImport } from '../src/loader.ts'
import { readUnityAliases, UnityAliasError } from '../src/unity-aliases.ts'
import { usesUnitySource } from './editor-workspace.mjs'
import { builtinCallable } from '../src/callable-types.ts'
import { BUILTIN_FUNCTION_NAMES } from '../src/stdlib.ts'
import { createOverloadResolver } from '../src/semantics.ts'
import { arithmeticResult, integerLiteralType, signedMinimum } from '../src/numeric-types.ts'
import { arrangeArguments } from '../src/arguments.ts'
import { lastBodyEdit, outlineShift, parseSymbolChange } from '../src/source-cache.ts'
import typeMembers from './editor/type-members.cjs'
import VariableRows from './editor/variable-rows.cjs'
import { containsTypeParam, inferConstructor, unify } from '../src/generic-infer.ts'
import { substType } from '../src/method-generics.ts'
import { parseEditorImports, parseTokens, PRIMITIVE_TYPES } from '../src/parser.ts'
import { tokenize } from '../src/lexer.ts'
import { params as formatParams, typeRef } from '../src/printer.ts'
import { updateSourceLine, utf16Offset } from '../src/text-position.ts'
import lexical from '../src/lexical-rules.cjs'
import { serialize, deserialize } from 'node:v8'

const IDENT = new RegExp(lexical.identifier, 'gu')
const MEMBER_KINDS = new Set(['field', 'method', 'property', 'enumItem'])
const TYPE_KINDS = new Set(['class', 'interface', 'delegate', 'enum'])
const SKIP_DIRS = new Set(['build', 'dist', 'release', 'node_modules', 'codemirror', 'tcc', 'Library', 'Temp'])

export const unitBudget = 1024 * 1024
const unitCache = { files: new Map(), length: 0 }
const queryLines = new WeakMap()

// 保留 BOM。CRLF 原文和解析用的 LF 文本行内列号相同，换行位置不同。
// 同一行连续输入时只替换这一行，四种符号查询共享本次转换。
export function symbolText(file, source, row, document) {
  if (!source.includes('\r')) return source
  const cache = unitCache.files.get(file) ?? document
  if (!cache || source.length > 1024 * 1024) return source.replace(/\r\n?/g, '\n')
  const last = queryLines.get(cache)
  if (last?.source === source) return last.text
  if (last?.start !== undefined) {
    const { start, end, offset } = last
    const next = end + source.length - last.source.length
    // 单独的 CR 和 LF 在删空中间一行后可能合并。
    const merged = next === start && source[start - 1] === '\r' && source[start] === '\n'
    if (!merged && next >= start && source.slice(0, start) === last.source.slice(0, start) &&
        source.slice(next) === last.source.slice(end) && !/[\r\n]/.test(source.slice(start, next))) {
      const text = last.text.slice(0, offset) + source.slice(start, next) + last.text.slice(offset + end - start)
      queryLines.set(cache, { source, text, start, end: next, offset })
      return text
    }
  }
  const text = source.replace(/\r\n?/g, '\n')
  const view = { source, text }
  if (row !== undefined) {
    const newline = /\r\n?|\n/g
    let offset = 0, start = 0
    for (let i = 0; i <= row; i++) {
      const match = newline.exec(source)
      const end = match?.index ?? source.length
      if (i === row) Object.assign(view, { start, end, offset })
      if (!match) break
      offset += end - start + 1
      start = newline.lastIndex
    }
  }
  queryLines.set(cache, view)
  return text
}
const sourceCache = new Map()
const sourceCacheLimit = 16 * 1024 * 1024
let sourceCacheSize = 0
const CACHE_VERSION = 10
let diskPath = ''
let disk
let diskDirty = false

export function setIndexCache(path) {
  diskPath = path
  disk = { version: CACHE_VERSION, files: new Map(), length: 0 }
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
  return stampOf(statSync(file, { bigint: true, throwIfNoEntry: false }))
}

function stampOf(st) {
  return st?.isFile() ? [st.dev, st.ino, st.mtimeNs, st.ctimeNs, st.size].join(':') : null
}

function flushIndex() {
  if (!diskPath || !diskDirty) return
  mkdirSync(dirname(diskPath), { recursive: true })
  writeFileSync(diskPath, serialize(disk))
  diskDirty = false
}

function rememberUnit(cache, file, entry, length = entry.length) {
  const old = cache.files.get(file)
  if (old) {
    cache.length -= old.length
    cache.files.delete(file)
  }
  if (length > unitBudget) return
  while (cache.length + length > unitBudget || cache.files.size >= 512) {
    const [path, oldest] = cache.files.entries().next().value
    cache.files.delete(path)
    cache.length -= oldest.length
  }
  entry.length = length
  cache.files.set(file, entry)
  cache.length += length
}

export function parseSymbolTokens(tokens, diags, recover = false, callRanges, bodies) {
  const scopeRanges = new Map()
  const namePositions = new Map()
  const typeParameterNames = new Map()
  const { unit, diags: diagnostics } = parseTokens(tokens, diags, recover, undefined, bodies, { scopeRanges, namePositions, callRanges, typeParameterNames })
  unit.typeParameterNames = typeParameterNames
  if (callRanges) unit.callRanges = callRanges
  unit.scopeRanges = scopeRanges
  unit.namePositions = namePositions
  unit.incomplete = diagnostics.some(d => d.severity === 'error')
  if (bodies?.length && !unit.incomplete) {
    unit.bodies = bodies
    const functions = new Map()
    for (const stmt of unit.stmts) if (stmt.kind === 'localFunc') functions.set(stmt.body, { fn: stmt })
    function members(decls, prefix = '') {
      for (const owner of decls) {
        if (owner.kind === 'namespace') members(owner.decls, prefix + owner.name + '.')
        else for (const fn of owner.members ?? []) if (fn.body) functions.set(fn.body, { fn, owner, fullName: prefix + owner.name })
      }
    }
    members(unit.decls)
    unit.functions = functions
  }
  return unit
}

// 补全会统一换行并临时替换光标处的词。与原文分开存放，共用同一个容量上限。
const completionKey = file => file + '\0'

// 局部索引也会保留整份源码和行表。超出预算时仅供当前请求使用，保留基础索引。
function rememberChange(file, entry, key, layer) {
  const length = entry.length - (entry[key]?.source.length ?? 0) + layer.source.length
  if (length > unitBudget) return
  entry[key] = layer
  rememberUnit(unitCache, entry.completion ? completionKey(file) : file, entry, length)
}

function cachedUnit(file, text, stamp, { recover = false, parseRecovery, indexNames = false } = {}) {
  const slot = parseRecovery ? completionKey(file) : file
  const hit = unitCache.files.get(slot)
  const entry = hit?.text === text ? hit : { text, length: text.length }
  const key = parseRecovery ? 'completion' : recover ? 'recovered' : 'unit'
  if (entry[key]) {
    unitCache.files.delete(slot)
    unitCache.files.set(slot, entry)
    return entry
  }
  const stored = !recover && diskPath && stamp ? disk.files.get(file) : undefined
  if (parseRecovery) entry[key] = parseRecovery()
  else if (stored && stored.stamp === stamp) entry.unit = stored.unit
  else {
    const { tokens, diags } = tokenize(text, true)
    // 只为内存里的严格解析记录实参。未完成的补全语法树不进入引用、改名和大纲索引。
    const calls = !stamp && !recover ? new Map() : undefined
    entry[key] = parseSymbolTokens(tokens, diags, recover, calls, !stamp ? [] : undefined)
    if (calls && !entry.unit.incomplete) entry.recovered = entry.unit
    if (indexNames) referenceIndex(file, text, tokens)
  }
  rememberUnit(unitCache, slot, entry)
  if (!recover && diskPath && stamp && stored?.stamp !== stamp) {
    rememberUnit(disk, file, { stamp, unit: entry.unit, length: text.length })
    diskDirty = true
  }
  return entry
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
  return String(source).split(/\r\n?|\n/)[line - 1] ?? ''
}

const declarationTokens = new WeakMap()
function locate(rows, node, name) {
  const row = rows[node.line - 1] ?? ''
  const bom = Number(node.line === 1 && row.startsWith('\uFEFF'))
  const start = utf16Offset(row, node.col - 1 + bom)
  const sameType = (node.type ?? node.ret)?.name === name && !node.implicitVoid
  IDENT.lastIndex = start
  let match
  while ((match = IDENT.exec(row))) {
    if (match[0] !== name || (sameType && match.index === start)) continue
    if (/[\/／<＜《]/.test(row.slice(start, match.index))) break
    return { line: node.line, col: match.index + 1 }
  }
  // 声明允许跨行，注释和泛型实参中也可能出现完全相同的名字。
  let tokens = declarationTokens.get(rows)
  if (!tokens) {
    tokens = tokenize(rows.join('\n')).tokens
    declarationTokens.set(rows, tokens)
  }
  let lo = 0, hi = tokens.length
  while (lo < hi) {
    const mid = (lo + hi) >>> 1
    const t = tokens[mid]
    if (t.line < node.line || (t.line === node.line && t.col < node.col)) lo = mid + 1
    else hi = mid
  }
  const first = name.split('.')[0]
  let depth = 0
  for (let i = lo; i < tokens.length; i++) {
    const token = tokens[i]
    if (token.kind === 'eof' || (token.kind === 'op' && [';', '{', '}'].includes(token.text))) return null
    if (token.kind === 'op' && token.text === '<') depth++
    if (token.kind === 'op' && token.text.startsWith('>')) depth = Math.max(0, depth - token.text.length)
    if (depth || token.kind !== 'ident' || token.text !== first) continue
    if (sameType && token.line === node.line && token.col === node.col) continue
    const line = token.line
    const col = utf16Offset(rows[line - 1], token.col - 1 + (line === 1 ? bom : 0)) + 1
    return { line, col }
  }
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

const preloads = new Map()

// 变更通知比文件时间戳更可靠，尤其是同一时间刻度内连续写入相同字节数时。
export function invalidateSource(path) {
  preloads.delete(path)
  sourceCacheSize -= sourceCache.get(path)?.size ?? 0
  sourceCache.delete(path)
  if (disk?.files.has(path)) {
    disk.length -= disk.files.get(path).length
    disk.files.delete(path)
    diskDirty = true
  }
}

export function prefetchLayer(path) {
  const current = preloads.get(path)
  if (current) return current
  const active = () => preloads.get(path) === job
  const job = loadSource(path, active).finally(() => {
    if (active()) preloads.delete(path)
  })
  preloads.set(path, job)
  return job
}

// 批量读取时异步核对磁盘状态。读到一半被换掉的文件由调用者重新读取。
async function loadSource(path, active) {
  const metadata = await stat(path, { bigint: true })
  const stamp = stampOf(metadata)
  if (!stamp || !active()) return
  const cached = cachedSource(path, stamp)
  if (cached) return cached
  if (metadata.size > 1024n * 1024n) return
  const text = await readFile(path, 'utf8')
  if (stampOf(await stat(path, { bigint: true })) !== stamp || !active()) return
  if (!cachedSource(path, stamp)) rememberSource(path, { text, stamp })
  return cachedSource(path, stamp)
}

export function readLayer(path, strict = false) {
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
  } catch (error) {
    if (strict) throw error
    return null
  }
}

// 只保留源码和补全所需的声明，不能在请求之间持有编译器缓存里的 AST。
export function collectProgramSources(entry, previous, includeEntry = false) {
  const files = []
  const previousByPath = new Map(previous?.map(layer => [layer.path, layer]))
  let unityAliasSource
  function visit(path, text, unit, aliases, ranges) {
    if (path === entry) {
      unityAliasSource = aliases
      if (!includeEntry) return
    }
    const last = previousByPath.get(path)
    if (last && last.text === text) {
      files.push(last)
      return
    }
    const excluded = [], hidden = [], globals = []
    const globalTypes = Object.create(null)
    function declare(d) {
      if (!d.modifiers?.includes('私有')) return
      const span = ranges?.get(d)
      if (span) excluded.push(span)
      else hidden.push(d.name)
    }
    for (const d of unit.decls) declare(d)
    for (const s of unit.stmts) {
      if (s.kind === 'localFunc') declare(s)
      else if (s.kind === 'var') {
        globals.push(s.name)
        globalTypes[s.name] = typeRef(s.type)
      }
    }
    // 去掉整个私有声明，避免同名签名覆盖入口或其他依赖的公开符号。
    let exported = text
    if (excluded.length) {
      const normalized = text.replace(/\r\n?/g, '\n')
      const parts = []
      let start = 0
      for (const span of excluded.sort((a, b) => a.start - b.start)) {
        parts.push(normalized.slice(start, span.start))
        start = span.end
      }
      parts.push(normalized.slice(start))
      exported = parts.join('\n')
    }
    files.push({ path, text, exported, hidden, globals, globalTypes })
  }
  function finish() {
    const sources = files.map(({ path, exported, hidden, globals, globalTypes }) =>
      ({ path, text: exported, private: hidden, globals, globalTypes }))
    return { files: sources, unityAliasSource }
  }
  return { visit, finish, files }
}

export function loadProgramSources(entry, source, sourceOverride) {
  const collected = collectProgramSources(resolve(entry), undefined, true)
  for (const layer of loadLayers(entry, source, sourceOverride, true)) collected.visit(layer.path, layer.source, layer.unit)
  return collected.finish().files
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
    const cached = cachedUnit(abs, src, diskSource?.stamp, { recover, parseRecovery })
    const unit = parseRecovery ? cached.completion : recover ? cached.recovered : cached.unit
    let partialImports = []
    if (keepPartialImports && !unit.usings.length && src.includes('引')) {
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
    out.type?.(p.type)
    if (p.name && p.line) out(layer, p, p.name, 'parameter', container, owner.body, owner)
    walkExpr(out, layer, p.def, container)
  }
}

function walkExpr(out, layer, expr, container) {
  if (!expr) return
  switch (expr.kind) {
    case 'name': out.use?.(expr); break
    case 'string': for (const seg of expr.segs) if (seg.kind === 'expr') walkExpr(out, layer, seg.expr, container); break
    case 'named': walkExpr(out, layer, expr.value, container); break
    case 'byref':
      out.write?.(expr.expr)
      walkExpr(out, layer, expr.expr, container)
      break
    case 'cast': out.type?.(expr.type); walkExpr(out, layer, expr.expr, container); break
    case 'binary':
      walkExpr(out, layer, expr.left, container)
      if (expr.op === '是') out.type?.(expr.right.testType ?? expr.right)
      else walkExpr(out, layer, expr.right, container)
      break
    case 'unary': case 'postfix':
      if (expr.op === '++' || expr.op === '--') out.write?.(expr.operand)
      walkExpr(out, layer, expr.operand, container)
      break
    case 'assign':
      out.write?.(expr.target)
      walkExpr(out, layer, expr.target, container)
      walkExpr(out, layer, expr.value, container)
      break
    case 'cond': walkExpr(out, layer, expr.cond, container); walkExpr(out, layer, expr.then, container); walkExpr(out, layer, expr.else, container); break
    case 'call':
      if (expr.typeArgs) for (const type of expr.typeArgs) out.type?.(type)
      out.callArgs?.(expr.callee, expr.args, expr.typeArgs)
      walkExpr(out, layer, expr.callee, container)
      for (const a of expr.args) {
        if (a.kind === 'named') out.label?.(a, expr.callee)
        walkExpr(out, layer, a, container)
      }
      break
    case 'member':
      out.member?.(expr)
      walkExpr(out, layer, expr.target, container)
      break
    case 'index': walkExpr(out, layer, expr.target, container); walkExpr(out, layer, expr.index, container); break
    case 'copy': case 'new':
      if (expr.kind === 'copy') walkExpr(out, layer, expr.target, container)
      else {
        out.type?.(expr.type)
        out.callArgs?.(expr.type, expr.args, expr.type.typeArgs)
        for (const a of expr.args) {
          if (a.kind === 'named') out.label?.(a, expr.type)
          walkExpr(out, layer, a, container)
        }
      }
      for (const init of expr.inits ?? []) {
        out.initializer?.(init, expr)
        walkExpr(out, layer, init.value, container)
      }
      break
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

function walkStmt(out, layer, stmt, container, scope) {
  if (!stmt) return
  switch (stmt.kind) {
    case 'block':
      for (const s of stmt.stmts) walkStmt(out, layer, s, container, stmt)
      break
    case 'var':
      out.type?.(stmt.type)
      out(layer, stmt, stmt.name, 'variable', container, scope)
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
      if (stmt.init) walkStmt(out, layer, stmt.init, container, stmt)
      walkExpr(out, layer, stmt.cond, container)
      for (const s of stmt.step) walkExpr(out, layer, s, container)
      walkStmt(out, layer, stmt.body, container)
      break
    case 'foreach':
      out.type?.(stmt.elemType)
      out(layer, stmt, stmt.name, 'variable', container, stmt.body)
      walkExpr(out, layer, stmt.iter, container)
      walkStmt(out, layer, stmt.body, container)
      break
    case 'switch':
      walkExpr(out, layer, stmt.subject, container)
      for (const c of stmt.clauses) {
        walkExpr(out, layer, c.label, container)
        for (const s of c.stmts) walkStmt(out, layer, s, container, c)
      }
      break
    case 'return': walkExpr(out, layer, stmt.value, container); break
    case 'throw': walkExpr(out, layer, stmt.value, container); break
    case 'try':
      walkStmt(out, layer, stmt.body, container)
      for (const c of stmt.catches) {
        out.type?.(c.type)
        out(layer, c.type, c.name, 'variable', container, c)
        walkExpr(out, layer, c.filter, container)
        walkStmt(out, layer, c.body, container)
      }
      if (stmt.fin) walkStmt(out, layer, stmt.fin, container)
      break
    case 'region': walkStmt(out, layer, stmt.body, container); break
    case 'using':
      walkExpr(out, layer, stmt.target, container); walkStmt(out, layer, stmt.body, container); break
    case 'localFunc':
      out.signature?.(stmt)
      out(layer, stmt, stmt.name, 'function', container, scope)
      addParams(out, layer, stmt.params, stmt, container)
      walkStmt(out, layer, stmt.body, stmt.name)
      break
    default: break
  }
}

function walkMembers(out, layer, declaration, prefix) {
  const { members, name: owner } = declaration
  for (const m of members) {
    out.signature?.(m)
    if (m.kind === 'field') {
      addCandidate(out, layer, m, m.name, 'field', owner)
      walkExpr(out, layer, m.init, m.name)
    } else if (m.kind === 'method') {
      addCandidate(out, layer, m, m.name, 'method', owner)
      addParams(out, layer, m.params, m, m.name)
      walkStmt(out, layer, m.body, m.name)
    } else if (m.kind === 'ctor') {
      out.ctor?.(m, declaration, prefix)
      addParams(out, layer, m.params, m, owner)
      if (m.baseArgs) {
        const base = declaration.bases?.[0]
        const callee = base?.kind === 'named' && { ...base, ...layer.unit.namePositions?.get(m.baseArgs), baseCall: true }
        if (callee) out.callArgs?.(callee, m.baseArgs)
        for (const arg of m.baseArgs) {
          if (callee && arg.kind === 'named') out.label?.(arg, callee)
          walkExpr(out, layer, arg, owner)
        }
      }
      walkStmt(out, layer, m.body, owner)
    } else if (m.kind === 'prop') {
      addCandidate(out, layer, m, m.name, 'property', owner)
      for (const a of m.accessors) walkStmt(out, layer, a.body, m.name)
    } else if (m.kind === 'ifaceMethod') {
      addCandidate(out, layer, m, m.name, 'method', owner)
      for (const p of m.params) out.type?.(p.type)
    } else if (m.kind === 'ifaceProp') {
      addCandidate(out, layer, m, m.name, 'property', owner)
    }
  }
}

function walkDecls(out, layer, decls, prefix = '') {
  for (const d of decls) {
    if (d.kind === 'namespace') {
      addCandidate(out, layer, d, d.name, 'namespace', '')
      walkDecls(out, layer, d.decls, prefix + d.name + '.')
      continue
    }
    const kind = d.kind === 'class' || d.kind === 'struct' ? 'class'
      : d.kind === 'interface' ? 'interface'
        : d.kind
    addCandidate(out, layer, d, d.name, kind, '')
    out.signature?.(d, prefix)
    if (d.kind === 'enum') {
      for (const item of d.items) {
        addCandidate(out, layer, item, item.name, 'enumItem', d.name)
        walkExpr(out, layer, item.value, d.name)
      }
    } else if (d.kind === 'delegate') {
      addParams(out, layer, d.params, d, d.name)
    } else {
      if (out.owner) for (const m of d.members) {
        if (m.body) out.owner(m.body, d, m.baseArgs)
        for (const accessor of m.accessors ?? []) out.owner(accessor.body, d)
      }
      walkMembers(out, layer, d, prefix)
    }
  }
}

function eachDeclaration(layer, visit) {
  walkDecls(visit, layer, layer.unit.decls)
  for (const s of layer.unit.stmts) walkStmt(visit, layer, s, '')
}

const declarationsByUnit = new WeakMap()

// 同名局部声明按可见区间排序。只需二分找到最后一个起点，再逐级查看外层。
function linkScopes(items) {
  items.sort((a, b) => a.start - b.start || b.end - a.end)
  let parent
  for (const item of items) {
    while (parent && parent.end <= item.start) parent = parent.parent
    item.parent = parent
    parent = item
  }
}

function innermost(items, cursor) {
  let lo = 0, hi = items.length
  while (lo < hi) {
    const mid = (lo + hi) >>> 1
    if (items[mid].start <= cursor) lo = mid + 1
    else hi = mid
  }
  let item = items[lo - 1]
  while (item && cursor >= item.end) item = item.parent
  return item
}

function constructorCollector(constructors) {
  return (node, owner, prefix) => {
    let group = constructors.get(owner)
    if (!group) constructors.set(owner, group = { fullName: prefix + owner.name, nodes: [] })
    group.nodes.push(node)
  }
}

function declarationIndex(layer) {
  const { unit, source } = layer
  const cached = declarationsByUnit.get(unit)
  if (cached) return cached
  const rows = layer.lines ?? source.split(/\r\n?|\n/)
  const starts = layer.starts ?? [-Number(source.startsWith('\uFEFF'))]
  if (!layer.starts) for (const row of rows) starts.push(starts.at(-1) + row.length + 1)
  const offset = (line, col) => starts[line - 1] + col - 1
  function position(node) {
    const row = rows[node.line - 1] ?? ''
    return { line: node.line, col: utf16Offset(row, node.col - 1 + Number(node.line === 1 && starts[0] < 0)) + 1 }
  }
  const privateTypes = new Set()
  const genericNames = new Map(), typeUses = new Map(), typeDeclarations = new Map(), memberOwners = new Map()
  const groups = new Map(), declarations = new Map(), expressions = new Set(), owners = []
  const visible = [], labels = new Map(), initializers = new Set(), constructors = new Map(), params = new Map()
  function collect(_, node, name, kind, container, body, callable) {
    let group = groups.get(name)
    if (!group) groups.set(name, group = { local: [], global: [] })
    const exact = unit.namePositions.get(node)
    const point = exact || kind === 'parameter' || node.pattern ? position(exact ?? node) : locate(rows, node, name)
    if (!point) {
      group.missing = true
      return
    }
    const at = offset(point.line, point.col)
    const item = { ...point, at, name, kind, container: container ?? '', node }
    if (TYPE_KINDS.has(kind)) typeDeclarations.set(node, item)
    const owner = memberOwners.get(node)
    if (owner) {
      item.owner = owner.node
      if (owner.fullName !== owner.name) item.declaringType = owner.fullName
    }
    if (!body && !container && node.modifiers?.includes('私有') && kind !== 'function') privateTypes.add(name)
    declarations.set(at, item)
    if (!body) {
      if (kind !== 'parameter') group.global.push(item)
      return
    }
    const range = unit.scopeRanges.get(body)
    if (!range) {
      group.missing = true
      return
    }
    const init = node.kind === 'var' && unit.scopeRanges.get(node)
    const base = callable?.baseArgs && unit.namePositions.get(callable.baseArgs)
    item.start = Math.max(base ? atNode(base) : range.start, init ? init.end : at)
    item.end = range.end
    item.body = body
    if (callable && callable.kind !== 'lambda') {
      item.callable = callable
      params.set(node, item)
    }
    group.local.push(item)
    visible.push({ start: item.start, end: item.end, item })
  }
  function atNode(node) {
    const point = position(node)
    return offset(point.line, point.col)
  }
  const calls = new Map(), typeArguments = new Map(), sites = []
  const calleeOffset = expr => atNode(unit.namePositions.get(expr) ?? expr)
  // 类型位置与值位置分开。参数、字段即使与类型同名，也不能进入类型的引用集。
  collect.type = type => {
    if (!type) return
    if (type.kind === 'array') return collect.type(type.elem)
    if (type.name && !PRIMITIVE_TYPES.has(type.name)) typeUses.set(calleeOffset(type), type.name.replace(/\?$/, ''))
    if (type.typeArgs) for (const arg of type.typeArgs) collect.type(arg)
  }
  collect.signature = (node, prefix) => {
    if (prefix !== undefined) {
      const item = typeDeclarations.get(node)
      if (item) {
        item.fullName = prefix + item.name
        for (const child of node.members ?? node.items ?? []) memberOwners.set(child, item)
      }
    }
    collect.type(node.type ?? node.ret)
    if (node.bases) for (const base of node.bases) collect.type(base)
    if (!node.typeParams?.length) return
    for (const list of Object.values(node.typeConstraints ?? {})) for (const type of list) collect.type(type)
    const names = unit.typeParameterNames?.get(node.typeParams)
    const scope = unit.scopeRanges.get(node.typeParams)
    if (!names || !scope) return
    for (const [i, name] of node.typeParams.entries()) {
      const point = position(names[i])
      const at = offset(point.line, point.col)
      const item = { ...point, ...scope, at, name, kind: 'typeParameter', container: node.name, node: names[i] }
      declarations.set(at, item)
      let items = genericNames.get(name)
      if (!items) genericNames.set(name, items = [])
      items.push(item)
    }
  }
  collect.callArgs = (expr, args, typeArgs) => {
    const at = calleeOffset(expr)
    calls.set(at, args)
    const range = unit.callRanges?.get(args)
    if (range) sites.push({ ...range, callee: expr, args, typeArgs })
    if (typeArgs) typeArguments.set(at, typeArgs)
  }
  collect.use = expr => {
    const at = atNode(expr)
    expressions.add(at)
    layer.uses?.push({ at, expr })
  }
  const writes = new Set()
  collect.write = expr => {
    while (expr.kind === 'paren') expr = expr.expr
    if (expr.kind === 'name' || expr.kind === 'member') writes.add(calleeOffset(expr))
  }
  const addConstructor = constructorCollector(constructors)
  collect.ctor = (node, owner, prefix) => {
    addConstructor(node, owner, prefix)
    if (node.line !== owner.line || node.col !== owner.col) typeUses.set(atNode(node), prefix + owner.name)
  }
  collect.label = (arg, callee) => labels.set(atNode(arg), { callee, name: arg.name })
  const receivers = new Map()
  collect.initializer = (init, expr) => {
    const at = atNode(init)
    initializers.add(at)
    receivers.set(at, expr.kind === 'new' ? expr : expr.target)
  }
  collect.member = expr => receivers.set(atNode(unit.namePositions.get(expr)), expr.target)
  collect.owner = (body, owner, baseArgs) => {
    const range = unit.scopeRanges.get(body)
    const base = baseArgs && unit.namePositions.get(baseArgs)
    const fullName = layer.fragment?.fullName ?? typeDeclarations.get(owner)?.fullName ?? owner.name
    if (range) owners.push({ start: base ? atNode(base) : range.start, end: range.end, owner, fullName })
  }
  if (layer.fragment) {
    const { fn, owner } = layer.fragment
    if (owner) collect.owner(fn.body, owner)
    for (const param of fn.params) collect(layer, param, param.name, 'parameter', owner ? fn.name : '', fn.body, fn)
    walkStmt(collect, layer, fn.body, fn.name)
  } else eachDeclaration(layer, collect)
  for (const group of groups.values()) {
    if (!group.local.length) continue
    linkScopes(group.local)
    for (const item of group.local) if (item.parent?.body === item.body) {
      item.ambiguous = item.parent.ambiguous = true
    }
  }
  linkScopes(visible)
  for (const items of genericNames.values()) linkScopes(items)
  linkScopes(owners)
  linkScopes(sites)
  function localAt(name, at) {
    const decl = declarations.get(at)
    if (decl) return decl.name === name && decl.end !== undefined ? decl : undefined
    if (typeUses.get(at) === name) return innermost(genericNames.get(name) ?? [], at)
    if (!expressions.has(at)) return
    const group = groups.get(name)
    if (group) return innermost(group.local, at)
  }
  const index = { rows, starts, offset, groups, privateTypes, localAt, visible, owners, constructors, sites, calls, typeArguments, calleeOffset, labels, params, initializers, expressions, atNode, receivers, declarations, writes, typeUses, genericNames, typeDeclarations }
  declarationsByUnit.set(unit, index)
  return index
}

function bindingType(node) {
  return node.kind === 'foreach' ? node.elemType : node.kind === 'named' ? node : node.type
}

// 网页编辑器只接收紧凑的值，诊断缓存替换函数体后不会留下旧语法节点。
const variablesByUnit = new WeakMap()
const variableTables = new WeakMap()
let nextTable = 0
export function variableTable(rows) { return variableTables.get(rows) }

function rowSize(row) { return 64 + row[2].length + row[3].length }
function sameRow(a, b) {
  return a[0] === b[0] && a[1] === b[1] && a[2] === b[2] && a[3] === b[3]
}
export function editorVariables(unit, scopes) {
  const table = editorVariableTable(unit, scopes)
  const info = variableTables.get(table)
  if (!info.flat) {
    info.flat = table.toArray()
    variableTables.set(info.flat, info)
  }
  return info.flat
}

export function editorVariableTable(unit, scopes) {
  const edit = lastBodyEdit(unit)
  const revision = edit?.revision ?? 0
  const previous = variablesByUnit.get(unit)
  if (previous?.revision === revision) return previous.rows
  const span = edit && previous?.revision === revision - 1 && scopes.get(edit.block)
  const variables = []
  const collect = (_, node, name, kind, container, body) => {
    if (kind !== 'parameter' && kind !== 'variable') return
    const span = scopes.get(body)
    const local = node.kind === 'var' && scopes.get(node)
    if (body && !span || !body && !local) return
    const type = bindingType(node)
    variables.push([local ? local.end : span.start, span?.end ?? -1, name, type ? typeRef(type) : ''])
  }
  if (span) walkStmt(collect, { unit }, edit.block, '')
  else eachDeclaration({ unit }, collect)
  variables.sort((a, b) => a[0] - b[0] || b[1] - a[1])
  let rows
  let size = 0, delta
  if (span) {
    const old = previous.rows
    const table = variableTables.get(old)
    const end = span.end - edit.offset
    const start = old.lowerBound(span.start)
    const endIndex = old.lowerBound(end)
    // 形参从左花括号开始，局部变量从声明结束处开始。
    const replacement = []
    for (let i = start; i < endIndex; i++) {
      const item = old.at(i)
      if (item[0] !== span.start) break
      replacement.push(edit.offset ? [item[0], span.end, item[2], item[3]] : item)
    }
    for (const item of variables) replacement.push(item)
    if (!edit.offset && endIndex - start === replacement.length && replacement.every((item, j) => sameRow(item, old.at(start + j)))) {
      rows = old
    } else {
      size = table.size
      for (let j = start; j < endIndex; j++) size -= rowSize(old.at(j))
      for (const item of replacement) size += rowSize(item)
      // 只保留前一版编号，不能让缓存通过差异链持有全部旧变量表。
      delta = { base: table.id, start, remove: endIndex - start, offset: edit.offset, rows: replacement }
      rows = old.updated(delta)
    }
  } else {
    rows = new VariableRows(variables)
    for (const item of variables) size += rowSize(item)
  }
  if (rows !== previous?.rows) variableTables.set(rows, { id: ++nextTable, size, delta })
  variablesByUnit.set(unit, { revision, rows })
  return rows
}

function currentScope(layers) {
  return declarationIndex(layers[0].focus ?? layers[0])
}

export function visibleBindings(layers, cursor, bindings) {
  const { visible, owners } = currentScope(layers)
  const seen = new Set()
  for (let scope = innermost(visible, cursor); scope; scope = scope.parent) {
    const { node, name, kind } = scope.item
    if (seen.has(name)) continue
    seen.add(name)
    const type = declaredType(layers, node)
    bindings.set(name, { name, type, kind: kind === 'function' ? kind : 'variable', params: node.params, ret: node.ret })
  }
  return innermost(owners, cursor)?.owner
}

function filePrivate(index, item) {
  return item.node.modifiers?.includes('私有') || index.privateTypes.has(item.container) ||
    item.callable?.modifiers?.includes('私有')
}

let previousAliases
export function unitySources(file, layers) {
  if (!layers.length || !(declaresUnityBehaviour(layers[0].unit) || usesUnitySource(file))) return []
  const sources = [getUnityPrelude()]
  try {
    const aliases = readUnityAliases(file, undefined, previousAliases)
    previousAliases = aliases?.sourceText.length <= 512 * 1024 ? aliases : undefined
    if (aliases) sources.push(aliases)
  } catch (error) { if (!(error instanceof UnityAliasError)) throw error }
  return sources
}

// 预置声明可用于补全、参数提示和悬浮说明，没有可编辑的源位置。
const externalLayers = new WeakMap()
export function externalSymbolLayer(source) {
  const cached = externalLayers.get(source)
  if (cached) return cached
  const groups = new Map()
  const unit = source.decls ? source : { decls: source.declarations, stmts: [] }
  const layer = { unit, external: { groups, constructors: new Map(), privateTypes: new Set(), rows: source.hintSource?.split('\n') ?? [] } }
  function collect(_, node, name, kind, container, body) {
    if (body || kind === 'parameter') return
    if (!container && node.modifiers?.includes('私有')) layer.external.privateTypes.add(name)
    let group = groups.get(name)
    if (!group) groups.set(name, group = { global: [] })
    group.global.push({ name, node, kind, container })
  }
  collect.ctor = constructorCollector(layer.external.constructors)
  eachDeclaration(layer, collect)
  externalLayers.set(source, layer)
  return layer
}

// 多个命名空间可以有同名类型和同名成员。只在实际查询限定名时拆分候选。
function qualifiedItems(group, fullName) {
  if (!group.qualified) {
    group.qualified = new Map()
    for (const item of group.global) {
      const key = item.fullName ?? item.declaringType
      if (!key) continue
      const items = group.qualified.get(key)
      if (items) items.push(item)
      else group.qualified.set(key, [item])
    }
  }
  return group.qualified.get(fullName) ?? []
}

function globalItems(layers, name, match, fullName) {
  const result = []
  for (const layer of layers) {
    const index = layer.external ?? declarationIndex(layer)
    const group = index.groups.get(name)
    if (group) for (const item of fullName ? qualifiedItems(group, fullName) : group.global) {
      if (match(item) && (layer === layers[0] || !filePrivate(index, item))) result.push({ file: layer.path, item, index })
    }
  }
  return result
}

function typeName(type) {
  return type?.kind === 'named' ? type.name.replace(/\?$/, '') : undefined
}

function matchingTypes(layers, fullName) {
  const dot = fullName.lastIndexOf('.')
  const matches = globalItems(layers, fullName.slice(dot + 1), item => TYPE_KINDS.has(item.kind), dot < 0 ? undefined : fullName)
  if (dot < 0 && matches.length > 1) {
    const direct = matches.filter(({ item }) => item.fullName === fullName)
    if (direct.length) return direct
  }
  return matches
}

function qualifiedType(layers, expr, name) {
  let path = name
  while (expr?.kind === 'member' && !expr.nullSafe) {
    path = expr.name + '.' + path
    expr = expr.target
  }
  if (expr?.kind !== 'name') return
  const index = currentScope(layers)
  const full = expr.name + '.' + path
  if (matchingTypes(layers, full).length !== 1) return
  if (index.localAt(expr.name, index.atNode(expr)) ||
      globalItems(layers, expr.name, item => item.kind === 'variable').length) return
  return full
}

function named(name, typeArgs = []) {
  return name ? { kind: 'named', name, typeArgs } : undefined
}

export function builtinType(type) {
  const base = type?.kind === 'array' ? '数组' : typeName(type)
  if (base && Object.hasOwn(typeMembers.TYPE_MEMBERS, base)) return base
}

export function typeBindings(parameters, args) {
  if (!parameters?.length || parameters.length !== args?.length) return
  return new Map(parameters.map((name, i) => [name, args[i]]))
}

// 菱形继承按实参去重。当前路径按声明判环，避免 甲<T> : 甲<列表<T>> 无限展开。
export function visitType(seen, active, owner, type) {
  if (active.has(owner)) return false
  if (!type?.typeArgs?.length) {
    if (seen.has(owner)) return false
    seen.set(owner, null)
    return true
  }
  const key = type.typeArgs.map(typeRef).join(',')
  const args = seen.get(owner)
  if (args?.has(key)) return false
  if (args) args.add(key)
  else seen.set(owner, new Set([key]))
  return true
}

export function interfaceSignature(method, env) {
  return method.name + '(' + method.params.map(p =>
    (p.mode ?? '') + ':' + typeRef(env ? substType(p.type, env) : p.type)).join(',') + ')'
}

function membersOf(layers, type, name, seen = new Map(), active = new Set()) {
  const owner = typeName(type)
  if (!owner || !visitType(seen, active, owner, type)) return []
  const full = owner.includes('.') ? owner : undefined
  let own = globalItems(layers, name, item => MEMBER_KINDS.has(item.kind) &&
    (full || item.container === owner), full)
  // 与类型检查一致，顶层类型占用短名时不能合并命名空间内同名类型的成员。
  if (!full && own.some(({ item }) => item.declaringType) &&
      matchingTypes(layers, owner).some(({ item }) => item.fullName === owner)) {
    own = own.filter(({ item }) => !item.declaringType)
  }
  const extend = own.some(({ item }) => item.node.kind === 'ifaceMethod' && item.owner?.bases?.length)
  if (own.length && !type.typeArgs.length && !extend) return own
  const types = matchingTypes(layers, owner)
  if (own.length) {
    const env = types.length === 1 && typeBindings(types[0].item.node.typeParams, type.typeArgs)
    if (env) for (const match of own) match.env = env
    if (!extend) return own
  }
  active.add(owner)
  const inherited = types.flatMap(({ item }) => {
    const env = typeBindings(item.node.typeParams, type.typeArgs)
    return (item.node.bases ?? []).flatMap(base => membersOf(layers, env ? substType(base, env) : base, name, seen, active))
  })
  active.delete(owner)
  if (extend) {
    const signature = ({ item, env }) => item.node.params && interfaceSignature(item.node, env)
    const declared = new Set(own.map(signature))
    return own.concat(inherited.filter(match => !declared.has(signature(match))))
  }
  // 子类可能直接沿用基类方法履行接口。调用绑定到具体实现，接口声明不算第二个重载。
  if (inherited.length > 1 && inherited.some(m => m.item.owner?.kind === 'class'))
    return inherited.filter(m => m.item.owner?.kind !== 'interface')
  return inherited
}

function callBindings(layers, node, call) {
  if (!node.typeParams?.length || !node.params) return
  const method = typeBindings(node.typeParams, call.typeArgs)
  if (method) return method
  const inferred = new Map()
  if (call.typeArgs) return
  const bound = arrangeArguments(call.args, node.params.map(p => p.name), node.params.map(p => p.def))
  if (bound.error || bound.args.length > node.params.length) return
  for (const [i, argument] of bound.args.entries()) {
    const param = node.params[i].type
    if (!containsTypeParam(param, node.typeParams)) continue
    const actual = receiverType(layers, argument)
    if (actual && !unify(param, actual, node.typeParams, inferred)) return
  }
  if (inferred.size === node.typeParams.length) return inferred
}

function resultType(layers, match, call) {
  const node = match.item.node
  const type = call ? node.ret : node.type
  if (!type) return
  const method = call && callBindings(layers, node, call)
  if (call && !method && node.typeParams?.length && containsTypeParam(type, node.typeParams)) return
  if (!method && !match.env) return type
  const env = method && match.env ? new Map([...match.env, ...method]) : method || match.env
  return substType(type, env)
}

function sequenceElement(type) {
  if (type?.kind === 'array') return type.elem
  if (typeName(type) === '文本') return type
  if (['列表', '集合', '队列', '栈'].includes(typeName(type))) return type.typeArgs[0]
}

function inferredIteration(node) {
  return node.kind === 'foreach' && (!node.elemType || typeName(node.elemType) === '条目')
}

function declaredType(layers, node) {
  const type = bindingType(node)
  if (inferredIteration(node)) return sequenceElement(receiverType(layers, node.iter)) ?? type
  if (node.kind === 'var' && node.init?.kind === 'new' && type.kind === 'named' &&
      !type.typeArgs.length && type.name === node.init.type.name) return receiverType(layers, node.init)
  return type
}

// 只在本次查询内复用。先记为未知，避免未完成的自引用初始化导致递归。
const receiverTypes = new WeakMap()
function receiverType(layers, expr) {
  let cache = receiverTypes.get(layers)
  if (!cache) receiverTypes.set(layers, cache = new WeakMap())
  if (cache.has(expr)) return cache.get(expr)
  cache.set(expr, undefined)
  const type = inferReceiver(layers, expr)
  cache.set(expr, type)
  return type
}

// 保留整个类型直到最后一次成员访问，数组下标和泛型实参都可能改变下一段的类型。
function inferReceiver(layers, expr) {
  const index = currentScope(layers)
  switch (expr.kind) {
    case 'this': case 'base': {
      const scope = innermost(index.owners, index.atNode(expr))
      return expr.kind === 'this' ? named(scope?.fullName) : scope?.owner.bases?.[0]
    }
    case 'int': return named(integerLiteralType(expr.text))
    case 'float': return named('长小数')
    case 'string': return named('文本')
    case 'bool': return named('真假')
    case 'char': return named('字符')
    case 'null': return named('空')
    case 'named': return receiverType(layers, expr.value)
    case 'postfix': return receiverType(layers, expr.operand)
    case 'assign': return receiverType(layers, expr.target)
    case 'cond': {
      const a = receiverType(layers, expr.then), b = receiverType(layers, expr.else)
      if (a && b && typeRef(a) === typeRef(b)) return a
      return
    }
    case 'binary': {
      if (['是', '&&', '||', '==', '!=', '<', '<=', '>', '>=', '且', '或'].includes(expr.op)) return named('真假')
      if (expr.op === '..') return named('列表', [named('整数')])
      const left = receiverType(layers, expr.left)
      const right = receiverType(layers, expr.right)
      if (!left || !right) return
      if (expr.op === '??') return left.name?.endsWith('?') && typeName(left) === right.name ? right : left
      if (left.kind !== 'named' || right.kind !== 'named' || left.typeArgs.length || right.typeArgs.length) return
      return named(arithmeticResult(expr.op, left.name, right.name))
    }
    case 'cast': return expr.type
    case 'byref': return receiverType(layers, expr.expr)
    case 'unary': {
      if (expr.op === '!') return named('真假')
      const minimum = signedMinimum(expr)
      if (minimum) return named(minimum)
      if (expr.op !== '等待') return receiverType(layers, expr.operand)
      const task = receiverType(layers, expr.operand)
      return typeName(task) === '任务' ? task.typeArgs[0] : undefined
    }
    case 'new': {
      if (expr.type.kind !== 'named' || expr.type.typeArgs.length || !expr.args.length) return expr.type
      const owners = matchingTypes(layers, expr.type.name).filter(({ item }) => item.kind === 'class')
      if (owners.length !== 1 || !owners[0].item.node.typeParams?.length) return expr.type
      // 构造推断会回填实参，不能写入符号缓存中的原节点。
      const copy = { ...expr, type: { ...expr.type } }
      inferConstructor(copy, owners[0].item.node, arg => receiverType(layers, arg) ?? null)
      return copy.type
    }
    case 'copy': return receiverType(layers, expr.target)
    case 'paren': return receiverType(layers, expr.expr)
    case 'array': {
      let elem
      for (const value of expr.elems) {
        const current = receiverType(layers, value)
        if (!current || (elem && typeRef(current) !== typeRef(elem))) return
        elem = current
      }
      return elem && { kind: 'array', elem }
    }
    case 'index': {
      const type = receiverType(layers, expr.target)
      if (typeName(type) === '表') return type.typeArgs[1]
      return sequenceElement(type)
    }
    case 'name': {
      const at = index.atNode(expr)
      const local = index.localAt(expr.name, at)
      if (local) return declaredType(layers, local.node)
      const field = membersOf(layers, named(innermost(index.owners, at)?.fullName), expr.name)
      if (field.length === 1) return resultType(layers, field[0])
      const variables = globalItems(layers, expr.name, item => item.kind === 'variable')
      if (variables.length === 1) {
        const variable = variables[0]
        if (variable.index !== declarationIndex(layers[0])) return variable.item.node.type
        const context = layers[0].focus ? [layers[0].focus.base, ...layers.slice(1)] : layers
        return declaredType(context, variable.item.node)
      }
      if (!variables.length) return named(expr.name)
      break
    }
    case 'call': case 'member': {
      const target = expr.kind === 'call' ? expr.callee : expr
      if (target.kind !== 'member' && target.kind !== 'name') return
      if (expr.kind === 'member') {
        const full = qualifiedType(layers, expr.target, expr.name)
        if (full) return named(full)
      }
      let candidates
      if (target.kind === 'member') {
        const receiver = receiverType(layers, target.target)
        const base = builtinType(receiver)
        if (base) {
          const fields = typeMembers.TYPE_MEMBERS[base]
          const member = (expr.kind === 'call' ? fields.methods : fields.fields).find(item => item.name === target.name)
          return typeMembers.builtinResult(member?.ret ?? member?.type, receiver.typeArgs ?? [], expr.typeArgs?.[0], named)
        }
        candidates = membersOf(layers, receiver, target.name)
      } else {
        candidates = callTargets(layers, target)
        if (!candidates.length && !index.localAt(target.name, index.atNode(target))) {
          if (Object.hasOwn(typeMembers.BUILTIN_RESULT_TYPES, target.name))
            return typeMembers.builtinResult(typeMembers.BUILTIN_RESULT_TYPES[target.name], [], undefined, named)
          if (!expr.args.length) return
          if (target.name === '限时等待') return receiverType(layers, expr.args[0])
          if (target.name === '全部完成' || target.name === '任一完成') {
            const task = sequenceElement(receiverType(layers, expr.args[0]))
            if (typeName(task) !== '任务') return
            if (target.name === '任一完成') return named('任务', [task])
            const elem = task.typeArgs[0]
            return elem && typeName(elem) !== '无' ? named('任务', [{ kind: 'array', elem }]) : named('任务')
          }
        }
      }
      const matches = matchingFunctions(layers, candidates, expr.args)
      if (matches.length === 1) return resultType(layers, matches[0], expr.kind === 'call' && expr)
    }
  }
}

export function completionReceiver(layers, cursor) {
  const expr = currentScope(layers).receivers.get(cursor)
  if (expr) return receiverType(layers, expr)
}

function callTargets(layers, target) {
  const index = currentScope(layers)
  const owner = target.kind === 'member' ? receiverType(layers, target.target) :
    named(innermost(index.owners, index.atNode(target))?.fullName)
  const methods = membersOf(layers, owner, target.name)
  if (methods.length || target.kind === 'member') return methods
  return globalItems(layers, target.name, item => item.kind === 'function')
}

function memberAt(layers, name, at, strict) {
  const index = declarationIndex(layers[0])
  const receiver = index.receivers.get(at)
  const owner = receiver ? receiverType(layers, receiver) : named(innermost(index.owners, at)?.fullName)
  const members = membersOf(layers, owner, name)
  const matches = matchingFunctions(layers, members, index.calls.get(at))
  if (matches.length === 1) return definitionFor(matches[0].file, matches[0].item)
  if (strict && (members.length || receiver && !owner)) {
    throw new Error(layers[0].path + ' 无法确定「' + name + '」所属的成员，已停止改名')
  }
  return members.length ? null : undefined
}

const overloadResolvers = new WeakMap()
function matchingFunctions(layers, candidates, args, partial = false) {
  if (candidates.length < 2 || !args) return candidates
  const named = args.some(arg => arg.kind === 'named')
  const matches = candidates.filter(({ item }) => {
    const params = item.node.params
    if (!params) return false
    if (args.length > params.length) return false
    if (partial) return !named || args.every(arg => arg.kind !== 'named' || params.some(p => p.name === arg.name))
    if (named) return !arrangeArguments(args, params.map(p => p.name), params.map(p => p.def)).error
    return params.slice(args.length).every(p => p.def != null)
  })
  if (matches.length < 2) return matches
  const actual = args.map(arg => receiverType(layers, arg))
  if (!partial && !actual.every(Boolean)) return matches
  let resolve = overloadResolvers.get(layers)
  if (!resolve) {
    resolve = createOverloadResolver(layers.flatMap(layer => layer.unit.decls))
    overloadResolvers.set(layers, resolve)
  }
  const signatures = matches.map(({ item, env }) => env
    ? item.node.params.map(p => ({ ...p, type: substType(p.type, env) }))
    : item.node.params)
  const selected = resolve(signatures, args, actual, partial)
  return selected === undefined ? matches : [matches[selected]]
}

function chooseDefinition(layers, at, name, memberOnly, strict = false) {
  const index = declarationIndex(layers[0])
  const decl = index.declarations.get(at)
  if (decl?.name === name) return definitionFor(layers[0].path, decl)
  const type = index.typeUses.get(at) ?? (memberOnly && qualifiedType(layers, index.receivers.get(at), name))
  if (type) {
    const matches = matchingTypes(layers, type)
    if (strict && matches.length > 1) throw new Error(layers[0].path + ' 无法确定「' + name + '」所属的命名空间，请使用完整类型名')
    return matches.length === 1 ? definitionFor(matches[0].file, matches[0].item) : null
  }
  if (memberOnly || index.expressions.has(at)) {
    const member = memberAt(layers, name, at, false)
    if (member !== undefined || memberOnly) return member ?? null
  } else if (Object.hasOwn(lexical.logicWords, name)) return null
  const functions = globalItems(layers, name, item => item.kind === 'function')
  if (functions.length > 1) {
    const matches = matchingFunctions(layers, functions, index.calls.get(at))
    return matches.length === 1 ? definitionFor(matches[0].file, matches[0].item) : null
  }
  for (const layer of layers) {
    const declarations = declarationIndex(layer)
    const group = declarations.groups.get(name)
    if (!group) continue
    let best
    for (const item of group.global) {
      if (MEMBER_KINDS.has(item.kind) || layer !== layers[0] && filePrivate(declarations, item)) continue
      if (!best || (layer === layers[0] && item.at <= at && (best.at > at || best.at < item.at))) best = item
    }
    if (best) return definitionFor(layer.path, best)
  }
  return null
}

function definitionFor(file, item) {
  const { line, col, name, kind, container } = item
  const result = { file, line, col, name, kind, container }
  if (item.end !== undefined) result.scope = { start: item.at, end: item.end }
  return result
}

function constructorTargets(layers, callee) {
  const name = callee.name.slice(callee.name.lastIndexOf('.') + 1)
  const types = name === callee.name ? matchingTypes(layers, name) : globalItems(layers, name, item => item.kind === 'class')
  return types.flatMap(({ file, item, index }) => {
    const group = index.constructors.get(item.node)
    if (!group || (name !== callee.name && group.fullName !== callee.name)) return []
    if (callee.typeArgs?.length && item.node.typeParams?.length !== callee.typeArgs.length) return []
    const env = typeBindings(item.node.typeParams, callee.typeArgs)
    return group.nodes.map(node => ({ file, item: { node, owner: item.node }, index, env }))
  })
}

// 命名实参左侧绑定到被调用者的形参。重载或同名方法不能唯一定位时禁止猜测。
function resolveLabel(layers, { callee, name }, strict = false) {
  const kind = { name: 'localFunc', member: 'method', named: 'ctor' }[callee.kind]
  if (!kind) return null
  const here = declarationIndex(layers[0])
  if (kind === 'localFunc') {
    const local = here.localAt(callee.name, here.atNode(callee))
    if (local) {
      const param = here.params.get(local.node.params?.find(p => p.name === name))
      return param ? definitionFor(layers[0].path, param) : null
    }
  }
  const functions = kind === 'ctor' ? constructorTargets(layers, callee) : callTargets(layers, callee)
  const matches = matchingFunctions(layers, functions, here.calls.get(here.calleeOffset(callee)))
  if (matches.length !== 1) {
    if (strict && (functions.length > 1 || kind === 'method')) throw new Error('无法确定「' + callee.name + '」的命名参数，已停止改名')
    return null
  }
  const { file, item, index } = matches[0]
  const param = index.params.get(item.node.params?.find(p => p.name === name))
  return param ? definitionFor(file, param) : null
}

function importTarget(entry, text, word, sourceOverride) {
  const before = text.slice(0, Math.max(0, word.start - 1))
  if (!/^\s*引\s+$/.test(before)) return null
  const target = resolveImport(entry, word.name)
  if (!existsSync(target) && sourceOverride?.(target) === undefined) return null
  return { file: target, line: 1, col: 1, name: word.name, kind: 'file', container: '' }
}

function changedFunction(unit, before, source, cursor, completion) {
  const edit = parseSymbolChange(before, unit.bodies, source, cursor, completion)
  const previous = edit && unit.functions.get(edit.previous)
  if (!previous) return
  const fragment = { ...previous, fn: { ...previous.fn, body: edit.block } }
  return { unit: edit, fragment }
}

function inChangedBody(layer, cursor) {
  const { body, end } = layer.unit.bounds
  return cursor > body.start && cursor < end
}

function parserText(entry) {
  const text = entry.normalized ??= entry.text.replace(/\r\n?/g, '\n')
  return text.startsWith('\uFEFF') ? text.slice(1) : text
}

// 首次请求补全时，定义索引可能已有上版行表。带 BOM 的首行按原文件列号索引，不能直接借用。
export function symbolLines(file, text, row) {
  const last = unitCache.files.get(file)
  const index = last && declarationsByUnit.get(last.unit)
  if (!index || index.starts[0] !== 0) return
  const before = parserText(last)
  if (before === text) return { lines: index.rows, rows: index.starts }
  return updateSourceLine(text, row, before, index.rows, index.starts)
}

// 只处理能在块内确定的局部名字。成员、推断类型的悬浮和跨函数的命名实参仍走完整索引。
function changedLocal(file, source, line, col, query) {
  const last = unitCache.files.get(file)
  if (!last?.unit?.bodies || last.text === source) return
  let layer = last.local?.source === source ? last.local : undefined
  let lines = layer?.lines, starts = layer?.starts
  let before, text, bom
  if (!layer) {
    text = symbolText(file, source, line - 1)
    before = last.normalized ??= last.text.replace(/\r\n?/g, '\n')
    const saved = declarationsByUnit.get(last.unit)
    const changed = saved && updateSourceLine(text, line - 1, before, saved.rows, saved.starts)
    lines = changed?.lines ?? text.split('\n')
    bom = Number(text.startsWith('\uFEFF'))
    starts = changed?.rows ?? [-bom]
    if (!changed) for (const row of lines) starts.push(starts.at(-1) + row.length + 1)
  }
  const word = wordOnLine(lines[line - 1] ?? '', col)
  if (!word) return
  const at = starts[line - 1] + word.start - 1
  if (layer) {
    if (!inChangedBody(layer, at)) return
  } else {
    const normalized = text.slice(bom)
    const focus = changedFunction(last.unit, parserText(last), normalized, at, false)
    if (!focus) return
    // 同一版本先悬浮再查高亮，也要有完整读写位置。只留最近一次局部编辑。
    layer = { ...focus, path: file, source, normalized, lines, starts, uses: [] }
    rememberChange(file, last, 'local', layer)
  }
  const index = declarationIndex(layer)
  const item = index.localAt(word.name, at)
  if (!item || item.ambiguous) return
  if (query === 'highlights') {
    if (item.callable && (item.callable.baseArgs?.length || index.labels.size || declarationIndex({ unit: last.unit, source: last.text }).labels.size)) return
    const positions = [[item.line - 1, item.col - 1, 3]]
    for (const use of layer.uses) {
      if (use.expr.name !== word.name || index.localAt(word.name, use.at) !== item) continue
      positions.push([use.expr.line - 1, use.at - starts[use.expr.line - 1], index.writes.has(use.at) ? 3 : 2])
    }
    positions.sort((a, b) => a[0] - b[0] || a[1] - b[1])
    return { name: word.name, positions }
  }
  if (query === 'hover' && (inferredIteration(item.node) || item.node.init?.kind === 'new' || index.calls.has(at))) return
  return { found: true, name: word.name, word, definition: definitionFor(file, item), layers: [layer] }
}

function findDefinitionInLayers(entry, source, line, col, sourceOverride, query) {
  const file = resolve(entry)
  const localChange = query && changedLocal(file, source, line, col, query)
  if (localChange) return localChange
  const hit = unitCache.files.get(file)
  const text = (hit?.text === source && hit.unit ? declarationsByUnit.get(hit.unit)?.rows[line - 1] : undefined) ?? lineText(source, line)
  const word = wordOnLine(text, col)
  if (!word) return { found: false, name: '', definition: null }
  const imported = importTarget(entry, text, word, sourceOverride)
  if (imported) return { found: true, name: word.name, word, definition: imported }
  const unit = hit?.text === source && hit.unit ? hit.unit : cachedUnit(file, source, undefined, { indexNames: true }).unit
  const current = { path: file, source, unit }
  const index = declarationIndex(current)
  const at = index.offset(line, word.start)
  const positions = referenceIndex(file, source).locations.get(word.name)
  const i = positions && firstOccurrence(positions, at)
  if (!positions || positions[i + 1] !== at) {
    return { found: false, name: word.name, word, definition: null }
  }
  const label = index.labels.get(at)
  const local = index.localAt(word.name, at)
  const layers = local || !unit.usings.length && !source.includes('引') ? [current] : loadLayers(file, source, sourceOverride, true)
  const definition = local ? definitionFor(file, local) : label ? resolveLabel(layers, label)
    : chooseDefinition(layers, at, word.name, positions[i + 2] || index.initializers.has(at))
  return { found: definition !== null, name: word.name, word, definition, layers }
}

export function findDefinition(entry, source, line, col, sourceOverride) {
  const { layers, ...result } = findDefinitionInLayers(entry, source, line, col, sourceOverride, 'definition')
  return result
}

const hoverKinds = {
  typeParameter: '类型参数',
  class: '类', struct: '结构', interface: '接口', enum: '枚举', enumItem: '枚举成员', delegate: '委托',
  namespace: '命名空间', method: '方法', function: '函数', parameter: '参数', variable: '变量', field: '字段', property: '属性',
}

function declarationComment(rows, line) {
  const lines = []
  for (let i = line - 2; i >= 0; i--) {
    const match = /^\s*[/／]{3}\s?(.*)$/u.exec(rows[i])
    if (!match) break
    lines.push(match[1])
  }
  return lines.reverse().join('\n').trim()
}

export function memberVisibility(owner, findType) {
  let ancestors
  return (node, container, declaration) => {
    if (owner && (declaration ? declaration === owner : owner.name === container)) return true
    if (node.modifiers?.includes('私有')) return false
    if (!node.modifiers?.includes('保护')) return true
    if (!owner) return false
    if (!ancestors) {
      ancestors = new Set()
      const pending = [owner]
      while (pending.length) {
        for (const base of pending.pop()?.bases ?? []) {
          const name = typeName(base)
          if (name && !ancestors.has(name)) {
            ancestors.add(name)
            const baseType = findType(name)
            if (baseType) {
              ancestors.add(baseType)
              pending.push(baseType)
            }
          }
        }
      }
    }
    return ancestors.has(declaration ?? container)
  }
}

function signatureCandidates(layers, site) {
  const { callee } = site
  const name = callee.name
  const index = currentScope(layers)
  const scope = innermost(index.owners, site.start)
  const owner = scope?.owner
  const visible = memberVisibility(owner, name => matchingTypes(layers, name)[0]?.item.node)
  if (callee.kind === 'named') {
    return constructorTargets(layers, callee).filter(({ item }) => visible(item.node, item.node.name, item.owner))
  }
  if (callee.kind !== 'name' && callee.kind !== 'member') return []
  if (callee.kind === 'name') {
    const local = index.localAt(name, index.atNode(callee))
    if (local?.node.params) return [{ item: local, index }]
    const variable = local || globalItems(layers, name, item => item.kind === 'variable')[0]?.item
    if (variable) {
      const type = declaredType(layers, variable.node)
      if (type?.kind !== 'named') return []
      const delegates = matchingTypes(layers, type.name).filter(({ item }) => item.kind === 'delegate')
      if (delegates.length) return delegates
      const callback = builtinCallable(type, false)
      if (!callback) return []
      const params = callback.params.map((type, i) => ({ type, name: 'p' + i, def: null }))
      return [{ item: { node: { params, ret: callback.ret } } }]
    }
  }
  const target = callee.kind === 'member' && callee.target
  const staticOnly = target?.kind === 'member' ? !!qualifiedType(layers, target.target, target.name)
    : target && target.kind === 'name' && !index.localAt(target.name, index.atNode(target)) &&
    typeName(receiverType(layers, target)) === target.name &&
    !globalItems(layers, target.name, item => item.kind === 'variable').length &&
    !membersOf(layers, named(scope?.fullName), target.name).length
  return callTargets(layers, callee).filter(({ item }) => {
    if (!item.node.params) return false
    if (item.kind !== 'method') return true
    if (!visible(item.node, item.container, item.owner)) return false
    return !target || !!item.node.modifiers?.includes('静态') === staticOnly
  })
}

function builtinSignature(layers, { callee, typeArgs }) {
  const { name } = callee
  if (callee.kind === 'name' && BUILTIN_FUNCTION_NAMES.has(name) && Object.hasOwn(typeMembers.HINT_DETAIL, name)) {
    return { name, params: typeMembers.HINT_DETAIL[name], desc: typeMembers.HINT_DESC[name], ret: typeMembers.BUILTIN_RESULT_TYPES[name] }
  }
  if (callee.kind !== 'member') return
  const type = receiverType(layers, callee.target)
  const base = builtinType(type)
  const member = base && typeMembers.TYPE_MEMBERS[base].methods.find(m => m.name === name)
  if (!member) return
  const output = typeArgs?.[0]
  return { ...member, name: base + '.' + name, ret: typeMembers.concreteGenericType(
    member.ret, type.typeArgs?.map(typeRef) ?? [], output && typeRef(output)) }
}

export function callSignatures(layers, cursor) {
  if (!layers.length) return null
  const site = innermost(currentScope(layers).sites, cursor)
  if (!site) return null
  const { callee, args } = site
  let active = 0
  while (active < site.commas.length && cursor >= site.commas[active]) active++
  const arg = args[active]
  const candidates = signatureCandidates(layers, site)
  const signatures = []
  function add(name, labels, ret, doc, ids) {
    let selected = active
    if (arg?.kind === 'named') selected = ids.indexOf(arg.name)
    else if (args.slice(0, active).some(a => a.kind === 'named')) {
      const used = new Set(args.slice(0, active).map((a, i) => a.kind === 'named' ? ids.indexOf(a.name) : i))
      selected = ids.findIndex((_, i) => !used.has(i))
    }
    signatures.push({
      label: name + '(' + labels.join(', ') + ')' + (ret ? '：' + ret : ''),
      parameters: labels.map(label => ({ label })),
      ...(doc ? { documentation: doc } : {}),
      ...(selected >= 0 && selected < labels.length ? { activeParameter: selected } : {}),
    })
  }
  if (!candidates.length) {
    const builtin = builtinSignature(layers, site)
    if (!builtin) return null
    const labels = builtin.params ? builtin.params.split(/,\s*/) : []
    add(builtin.name, labels, builtin.ret, builtin.desc, labels)
  }
  for (const { item, index, env } of candidates) {
    const node = item.node
    const inferred = callBindings(layers, node, site)
    const types = env && inferred ? new Map([...env, ...inferred]) : env || inferred
    const concrete = type => type && types ? substType(type, types) : type
    const labels = node.params.map(p => formatParams([{ ...p, type: concrete(p.type) }]))
    const name = node.kind === 'ctor' ? (callee.baseCall ? '基' : '新 ' + typeRef(callee)) : (item.container ? item.container + '.' : '') + callee.name
    const generic = node.typeParams?.length ? '<' + node.typeParams.map(p => inferred ? typeRef(inferred.get(p)) : p).join(', ') + '>' : ''
    const doc = index && declarationComment(index.rows, node.line)
    add(name + generic, labels, node.ret && typeRef(concrete(node.ret)), doc, node.params.map(p => p.name))
  }
  const trailing = args.at(-1)?.kind === 'value' && args.some(a => a.kind === 'named')
  const matching = matchingFunctions(layers, candidates, trailing ? args.slice(0, -1) : args, true)
  let selected = matching.length === 1 ? candidates.indexOf(matching[0]) : -1
  if (selected < 0) selected = Math.max(0, signatures.findIndex(s => s.activeParameter !== undefined && s.parameters.length >= args.length))
  return { signatures, activeSignature: selected, activeParameter: signatures[selected].activeParameter ?? 0 }
}

export function describeSymbol(entry, source, line, col, sourceOverride) {
  const { definition, layers: local, word } = findDefinitionInLayers(entry, source, line, col, sourceOverride, 'hover')
  if (definition?.kind === 'file') return { word, signature: '引 ' + definition.file }
  if (!local) return null
  const unity = definition ? [] : unitySources(entry, local)
  const layers = unity.length ? local.concat(unity.map(externalSymbolLayer)) : local
  const index = declarationIndex(layers[0])
  const at = index.offset(line, word.start)
  const callee = index.labels.get(at)?.callee
  const use = callee ? index.calleeOffset(callee) : at
  const receiver = index.receivers.get(use)
  const actual = receiver && receiverType(layers, receiver)
  const base = builtinType(actual)
  if (!definition && base) {
    const meta = typeMembers.TYPE_MEMBERS[base]
    const field = meta.fields.find(item => item.name === word.name)
    const item = field || meta.methods.find(item => item.name === word.name)
    if (!item) return null
    const output = index.typeArguments.get(use)?.[0]
    const type = typeMembers.concreteGenericType(item.ret ?? item.type, actual.typeArgs?.map(typeRef) ?? [], output && typeRef(output))
    return { word, signature: base + '.' + word.name + (field ? '' : '(' + item.params + ')') + '：' + type, doc: item.desc }
  }
  let target, item, layer
  if (definition) {
    layer = layers.find(layer => layer.path === definition.file)
    target = declarationIndex(layer)
    item = target.declarations.get(target.offset(definition.line, definition.col))
  } else {
    const name = callee?.name ?? word.name
    const owner = receiver ? actual : named(innermost(index.owners, use)?.fullName)
    let candidates = membersOf(layers, owner, name)
    if (!receiver && !candidates.length) {
      candidates = globalItems(layers, name, it => !MEMBER_KINDS.has(it.kind))
      if (!candidates.length && !callee && index.expressions.has(use)) {
        const builtin = builtinSignature(layers, { callee: { kind: 'name', name } })
        if (builtin) return { word, signature: '函数 ' + name + '(' + builtin.params + ')', doc: builtin.desc }
      }
    }
    const matches = matchingFunctions(layers, candidates, index.calls.get(use))
    if (matches.length !== 1 || matches[0].file) return null
    target = matches[0].index
    item = matches[0].item
    if (callee) {
      const param = item.node.params?.find(p => p.name === word.name)
      if (!param) return null
      item = { name: param.name, kind: 'parameter', node: param, callable: item.node }
    }
  }
  if (!item) return null
  const { node, kind, name, container } = item
  const callable = callee && item.callable || node
  const owners = actual && membersOf(layers, actual, callable.name).filter(match => match.item.node === callable)
  const ownerBindings = owners && matchingFunctions(layers, owners, index.calls.get(use))[0]?.env
  const call = index.calls.has(use) && { args: index.calls.get(use), typeArgs: index.typeArguments.get(use) }
  const method = call && callBindings(layers, callable, call)
  const env = method && ownerBindings ? new Map([...ownerBindings, ...method]) : method || ownerBindings
  const concrete = type => type && env ? substType(type, env) : type
  let type = node.ret || bindingType(node)
  if (target === index && (inferredIteration(node) ||
      node.kind === 'var' && node.init?.kind === 'new' && !type?.typeArgs?.length)) {
    // 局部变量定位只读取当前文件。推断来源表达式时补读依赖。
    const context = layers.length === 1 && layer.unit.usings.length ? loadLayers(entry, source, sourceOverride) : layers
    type = declaredType(context, node)
  }
  type = concrete(type)
  const params = node.params && (env ? node.params.map(p => ({ ...p, type: concrete(p.type) })) : node.params)
  const label = hoverKinds[node.kind === 'struct' ? 'struct' : kind]
  const scope = kind === 'parameter' ? item.callable?.name ?? container : MEMBER_KINDS.has(kind) && container
  const owner = scope ? scope + '.' : ''
  const generic = node.typeParams?.length ? '<' + node.typeParams.map(p => method ? typeRef(method.get(p)) : p).join(', ') + '>' : ''
  const signature = label + ' ' + owner + name + generic + (params ? '(' + formatParams(params) + ')' : '') +
    (type ? '：' + typeRef(type) : '')
  const doc = kind === 'parameter' ? '' : declarationComment(target.rows, node.line ?? item.line)
  return { word, signature, doc, definition }
}

export function loadSymbolLayers(entry, source, sourceOverride, parseEntry, lines, starts, cursor) {
  const file = resolve(entry)
  const strict = unitCache.files.get(file)
  function withFocus(last, focus) {
    // 只复用当前文件的声明与作用域。依赖可能有未保存的修改。
    const layers = loadLayers(file, last.text, sourceOverride, true, true, last === strict ? undefined : parseEntry)
    const base = layers[0]
    layers[0] = { ...base, focus: { ...focus, base } }
    return layers
  }
  const local = strict?.local
  if (local?.normalized === source && inChangedBody(local, cursor)) return withFocus(strict, local)
  const valid = strict?.unit?.callRanges && !strict.unit.incomplete
  if (valid && parserText(strict) === source) {
    return loadLayers(file, strict.text, sourceOverride, true, true)
  }
  // 第一次补全之前，转到定义或高亮可能已经索引过整个文件。
  const completion = unitCache.files.get(completionKey(file))
  const last = completion?.completion.bodies ? completion : valid ? strict : undefined
  const unit = last?.completion ?? last?.unit
  if (unit?.bodies && completion?.text !== source) {
    if (last.focus?.source === source) {
      if (inChangedBody(last.focus, cursor)) return withFocus(last, last.focus)
    } else {
      const change = changedFunction(unit, last === strict ? parserText(last) : last.text, source, cursor, true)
      if (change) {
        const focus = { ...change, source, lines, starts }
        rememberChange(file, last, 'focus', focus)
        return withFocus(last, focus)
      }
    }
  }
  return loadLayers(entry, source, sourceOverride, true, true, parseEntry)
}

export function skipSymbolEntry(name) {
  return name.startsWith('.') || SKIP_DIRS.has(name)
}

export function collectFiles(dir, out) {
  const entries = readdirSync(dir, { withFileTypes: true })
  for (const e of entries) {
    if (skipSymbolEntry(e.name)) continue
    const full = join(dir, e.name)
    if (e.isDirectory()) collectFiles(full, out)
    else if (e.isFile() && /\.csay$/i.test(e.name)) out.push(full)
  }
}

export function documentSymbols(file, text) {
  const last = unitCache.files.get(file)
  if (last?.symbols && last.recovered.bodies && last.text !== text) {
    const before = last.normalized ??= last.text.replace(/\r\n?/g, '\n')
    const bounds = last.unit === last.recovered && last.local?.source === text ? last.local.unit.bounds : undefined
    const shift = outlineShift(before, last.recovered.bodies, symbolText(file, text), bounds)
    if (shift) {
      const { line, col, lines, columns } = shift
      const symbols = last.symbols
      if (!lines && !columns) return symbols
      let lo = 0, hi = symbols.length
      while (lo < hi) {
        const mid = (lo + hi) >>> 1
        const item = symbols[mid]
        if (item.line < line || item.line === line && item.col <= col) lo = mid + 1
        else hi = mid
      }
      if (lo === symbols.length || !lines && symbols[lo].line !== line) return symbols
      const result = symbols.slice()
      for (let i = lo; i < result.length; i++) {
        const item = symbols[i]
        if (!lines && item.line !== line) break
        result[i] = { ...item, line: item.line + lines, col: item.col + (item.line === line ? columns : 0) }
      }
      return result
    }
  }
  const cached = cachedUnit(file, text, undefined, { recover: true })
  if (cached.symbols) return cached.symbols
  const rows = text.split(/\r\n?|\n/)
  const symbols = []
  eachDeclaration({ path: file, unit: cached.recovered }, (_, node, name, kind, container, body) => {
    if (kind === 'parameter' || body || (kind === 'variable' && container)) return
    if (node.kind === 'struct') kind = 'struct'
    const at = locate(rows, node, name)
    if (at) symbols.push({ file, ...at, name, kind, container })
  })
  return cached.symbols = symbols.sort((a, b) => a.line - b.line || a.col - b.col)
}

function indexReferences(tokens) {
  const locations = new Map()
  let size = 0
  function visit(tokens) {
    for (let i = 0; i < tokens.length; i++) {
      const t = tokens[i]
      if (t.kind === 'keyword' && t.text === '引') {
        if (tokens[i + 1]?.kind === 'ident') {
          i++
          while (tokens[i + 1]?.text === '.' && tokens[i + 2]?.kind === 'ident') i += 2
        }
      } else if (t.kind === 'ident') {
        let positions = locations.get(t.text)
        if (!positions) {
          positions = []
          locations.set(t.text, positions)
          size += t.text.length * 2 + 96
        }
        positions.push(t.line, t.range.start, Number(['.', '?.'].includes(tokens[i - 1]?.text)))
        size += 24
      } else if (t.kind === 'string' && t.segments) {
        for (const seg of t.segments) if (seg.kind === 'expr') visit(seg.tokens)
      }
    }
  }
  visit(tokens)
  return { locations, size }
}

function firstOccurrence(positions, start) {
  let lo = 0, hi = positions.length / 3
  while (lo < hi) {
    const mid = (lo + hi) >>> 1
    if (positions[3 * mid + 1] < start) lo = mid + 1
    else hi = mid
  }
  return 3 * lo
}

function referenceIndex(file, source, tokens) {
  const cached = sourceCache.get(file)
  const matching = cached?.text === source ? cached : null
  let indexed = matching?.indexed
  if (!indexed) {
    indexed = indexReferences(tokens ?? tokenize(source, true).tokens)
    rememberSource(file, { text: source, stamp: matching?.stamp, indexed }, indexed.size)
  }
  return indexed
}

export function cachedSource(file, stamp) {
  const entry = sourceCache.get(file)
  if (stamp && entry?.stamp === stamp) return entry
}

const fileKey = file => process.platform === 'win32' ? file.toLowerCase() : file
const declarationKey = symbol => fileKey(symbol.file) + '\0' + symbol.line + ':' + symbol.col

// 从任一声明出发，沿接口实现和显式覆盖双向查找。每条边按声明文件自己的引入关系解析。
function relatedMembers(target, item, files, read, renameTo, candidates, occurrences) {
  const graph = new Map(), conflicts = new Map()
  const declarations = new Map([[declarationKey(target), target]])
  const overrides = new Set(), resolved = new Set()
  const name = target.name
  // 继承关系可以写在完全没有出现成员名的文件中，按类型名向外扩展到下一层。
  const expanded = new Set()
  function expand(type) {
    if (!candidates || expanded.has(type)) return
    expanded.add(type)
    for (const file of candidates(type)) files.add(file)
  }
  expand(target.container)
  function join(a, b) {
    if (!graph.has(a)) graph.set(a, new Set())
    graph.get(a).add(b)
  }
  function signature(node, env, context) {
    const params = node.typeParams ?? []
    function key(type) {
      if (type.kind === 'array') return key(type.elem) + '[]'
      const position = params.indexOf(type.name)
      if (position >= 0) return '#' + position
      const matches = !type.name.includes('.') && !PRIMITIVE_TYPES.has(type.name) && matchingTypes(context, type.name)
      const base = matches?.length === 1 ? matches[0].item.fullName : type.name
      return type.typeArgs.length ? base + '<' + type.typeArgs.map(key).join(',') + '>' : base
    }
    const type = t => key(env ? substType(t, env) : t)
    if (!node.params) return type(node.type)
    return params.length + '(' + node.params.map(p => (p.mode ?? '') + ':' + type(p.type)).join(',') + ')' + type(node.ret)
  }
  function inspect(context, root, uses) {
    const contracts = [], implementations = [], occupied = [], seen = new Map(), active = new Set()
    if (uses?.has(root)) occupied.push(uses.get(root))
    function visit(file, index, owner, type) {
      if (!visitType(seen, active, owner, type)) return
      const env = typeBindings(owner.typeParams, type?.typeArgs)
      if (renameTo) {
        const other = index.groups.get(renameTo)?.global.find(m => m.owner === owner)
        if (other) occupied.push(file + ' 第 ' + other.line + ' 行已有同名成员「' + renameTo + '」')
      }
      for (const m of index.groups.get(name)?.global ?? []) {
        if (m.owner !== owner || m.kind !== target.kind || m.node.modifiers?.some(mod => mod === '静态' || mod === '私有')) continue
        const definition = definitionFor(file, m)
        const id = declarationKey(definition)
        declarations.set(id, definition)
        const ref = { id, owner, node: m.node, signature: signature(m.node, env, context) }
        if (owner.kind === 'interface') contracts.push(ref)
        else implementations.push(ref)
      }
      active.add(owner)
      for (const base of owner.bases ?? []) {
        const ref = env ? substType(base, env) : base
        const matches = matchingTypes(context, ref.name)
        if (matches.length !== 1) continue
        const parent = matches[0]
        // 子类没有再次声明接口时，不能把子类新定义的同名方法当成基类的接口实现。
        if (owner !== root && owner.kind === 'class' && parent.item.kind === 'interface') {
          files.add(file)
          continue
        }
        visit(parent.file, parent.index, parent.item.node, ref)
      }
      active.delete(owner)
    }
    visit(context[0].path, declarationIndex(context[0]), root)
    if (candidates && (contracts.length || implementations.length)) {
      for (const owner of seen.keys()) expand(owner.name)
    }
    for (let i = 0; i < implementations.length; i++) {
      const current = implementations[i]
      if (!current.node.modifiers.includes('覆盖')) continue
      overrides.add(current.id)
      const parent = implementations.slice(i + 1).find(m => m.signature === current.signature &&
        m.node.modifiers.some(mod => mod === '覆盖' || mod === '抽象' || mod === '虚拟'))
      if (parent) {
        resolved.add(current.id)
        join(current.id, parent.id)
        join(parent.id, current.id)
      }
    }
    for (const contract of contracts) {
      const implementation = implementations.find(m => m.signature === contract.signature)
      if (implementation) {
        if (implementations.some(m => m !== implementation && m.owner === implementation.owner &&
            m.signature === implementation.signature)) {
          occupied.push(context[0].path + ' 无法区分「' + name + '」的多个实现')
          continue
        }
        join(contract.id, implementation.id)
        join(implementation.id, contract.id)
      }
    }
    if (occupied.length) for (const ref of [...contracts, ...implementations]) conflicts.set(ref.id, occupied[0])
  }
  for (const file of files) {
    const text = read(file)
    if (!text) continue
    const hasName = text.includes(name)
    if (hasName) occurrences?.push(file)
    // 既不声明该成员也不引入其他文件的类型，不可能连接到工作区里的其他实现。
    if ((!hasName && !text.includes('引')) ||
        (!text.includes(':') && !text.includes('：') && !(renameTo && hasName && text.includes(renameTo))) ||
        (!text.includes('类') && !text.includes('结构') && !text.includes('接口'))) continue
    const context = loadLayers(file, text, read)
    const index = declarationIndex(context[0])
    let uses
    if (renameTo && text.includes(renameTo)) {
      const hits = referenceIndex(file, text).locations.get(renameTo)
      for (let i = 0; hits && i < hits.length; i += 3) {
        const at = hits[i + 1]
        if (!index.expressions.has(at) || index.localAt(renameTo, at) || index.receivers.has(at)) continue
        const scope = innermost(index.owners, at)
        if (scope) (uses ??= new Map()).set(scope.owner,
          file + ' 第 ' + hits[i] + ' 行正在使用「' + renameTo + '」，改名将遮蔽它')
      }
    }
    for (const { node } of index.typeDeclarations.values()) {
      if (node.bases?.length || uses?.has(node)) inspect(context, node, uses)
    }
  }
  const family = new Map([[declarationKey(target), target]])
  for (const [id, member] of family) {
    if (renameTo && conflicts.has(id)) throw new Error(conflicts.get(id))
    if (renameTo && (overrides.has(id) || (member === target && item.node.modifiers?.includes('覆盖'))) && !resolved.has(id))
      throw new Error(member.file + ' 无法确定「' + name + '」覆盖的基类方法，已停止改名')
    for (const key of graph.get(id) ?? []) family.set(key, declarations.get(key))
  }
  return family
}

function renameRestriction(target) {
  if (target.scope ? !Number.isFinite(target.scope.end) :
    target.kind === 'parameter' || (target.kind === 'variable' && target.container)) {
    return '无法确定该名字的作用域，请在完整的代码块内重命名'
  }
}

export function prepareRename(entry, source, line, col, sourceOverride) {
  const { definition, word, layers } = findDefinitionInLayers(entry, source, line, col, sourceOverride)
  if (!definition || definition.kind === 'file' || layers[0].unit.incomplete) return null
  const owner = layers.find(layer => fileKey(layer.path) === fileKey(definition.file))
  if (!owner || owner.unit.incomplete) return null
  const index = declarationIndex(owner)
  const item = index.declarations.get(index.offset(definition.line, definition.col))
  if (!item || item.ambiguous || renameRestriction(definition)) return null
  return { word, file: definition.file }
}

// 只收集入口里的引用。传入引用文件用于绑定名字，不扫描工作区，也不传输整行源码。
export function documentHighlights(entry, source, line, col, sourceOverride) {
  const local = changedLocal(resolve(entry), source, line, col, 'highlights')
  if (local) return local
  const positions = []
  const { name } = findReferences(entry, source, line, col, undefined, { sourceOverride, positions })
  return { name, positions }
}

// 同一个短名可能出现在大量不同类型里。一次绑定后按声明位置分组，依赖或缓冲区更换即失效。
const referenceGroups = new WeakMap()
function positionsByDeclaration(layers, name, positions, target, type, strict, family) {
  const index = declarationIndex(layers[0])
  const cacheable = !family && positions.length >= 64 * 3
  let queries = cacheable && referenceGroups.get(index)
  if (cacheable && !queries) referenceGroups.set(index, queries = new Map())
  const key = (type ? 'type/' : 'member/') + name
  const prior = queries && queries.get(key)
  if (prior && (!strict || prior.strict) && layers.length === prior.layers.length &&
      layers.every(({ path, unit }, i) => path === prior.layers[i].path && unit === prior.layers[i].unit.deref())) {
    return prior.groups.get(declarationKey(target)) ?? []
  }
  const groups = new Map()
  const selected = []
  for (let i = 0; i < positions.length; i += 3) {
    const at = positions[i + 1]
    if (index.labels.has(at) || index.localAt(name, at)) continue
    const declared = index.declarations.get(at)
    let resolved
    if (declared) resolved = definitionFor(layers[0].path, declared)
    else if (type) {
      if (!index.typeUses.has(at) && !index.expressions.has(at) && !index.receivers.has(at)) continue
      resolved = chooseDefinition(layers, at, name, index.receivers.has(at), strict)
    } else {
      if (!index.receivers.has(at) && !index.expressions.has(at)) continue
      resolved = memberAt(layers, name, at, strict)
    }
    if (!resolved || !(type ? TYPE_KINDS : MEMBER_KINDS).has(resolved.kind)) continue
    if (!cacheable) {
      if (family ? family.has(declarationKey(resolved)) :
          resolved.line === target.line && resolved.col === target.col && fileKey(resolved.file) === fileKey(target.file))
        selected.push(positions[i], at, positions[i + 2])
      continue
    }
    const identity = declarationKey(resolved)
    let bucket = groups.get(identity)
    if (!bucket) groups.set(identity, bucket = [])
    bucket.push(positions[i], at, positions[i + 2])
  }
  if (!cacheable) return selected
  if (!prior && queries.size >= 32) queries.delete(queries.keys().next().value)
  queries.set(key, { groups, strict, layers: layers.map(({ path, unit }) => ({ path, unit: new WeakRef(unit) })) })
  return groups.get(declarationKey(target)) ?? []
}

export function findReferences(entry, source, line, col, workspace, options = {}) {
  const { sourceOverride, limit = 200, renameTo, snapshots } = options
  const { layers, ...def } = findDefinitionInLayers(entry, source, line, col, sourceOverride)
  const target = def.definition
  if (!target || target.kind === 'file') return { ...def, refs: [], truncated: false }
  const local = target.scope
  const member = MEMBER_KINDS.has(target.kind)
  const type = TYPE_KINDS.has(target.kind)
  const parameter = target.kind === 'typeParameter'
  const targetKey = fileKey(target.file)
  const imported = new Map(layers.map(layer => [fileKey(layer.path), layer]))
  const targetIndex = declarationIndex(imported.get(targetKey))
  const item = targetIndex.declarations.get(targetIndex.offset(target.line, target.col))
  const callable = item?.callable
  const callName = callable?.kind === 'ctor' ? item.container : callable?.name
  const visited = new Set()
  const refs = []
  let total = 0
  const reachable = new Set([targetKey])
  const unrelated = new Set()
  const checkImports = renameTo && !local && !member && !filePrivate(targetIndex, item) &&
    (type || target.kind === 'function' || target.kind === 'variable')
  const checked = new Set()
  const dependencies = new Map()
  if (renameTo) {
    const reason = renameRestriction(target)
    if (reason) throw new Error(reason)
  }
  const linkMembers = (target.kind === 'method' || target.kind === 'property' || (renameTo && target.kind === 'field')) &&
    !item.node.modifiers?.some(mod => mod === '静态' || mod === '私有')
  // 继承图和调用位置会反复读取同一组文件，单次请求也遵守源码缓存预算。
  const linkedSources = linkMembers ? new Map() : undefined
  let remaining = sourceCacheLimit
  function read(file) {
    const key = fileKey(file)
    const source = imported.get(key)?.source ?? linkedSources?.get(key)
    if (source !== undefined) return source
    const text = sourceOverride?.(file) ?? readLayer(file, true)?.text
    if (linkedSources && text && text.length * 2 <= remaining && (text.includes(def.name) || text.includes('引'))) {
      linkedSources.set(key, text)
      remaining -= text.length * 2
    }
    return text
  }
  let family, occurrences
  if (linkMembers) {
    const candidates = new Set(layers.map(layer => layer.path))
    if (workspace) {
      for (const file of options.extraFiles ?? []) candidates.add(resolve(file))
      if (!options.candidates || renameTo) {
        const files = []
        collectFiles(workspace, files)
        for (const file of files) candidates.add(file)
        occurrences = []
      }
    }
    const related = relatedMembers(target, item, candidates, read, renameTo, !renameTo && options.candidates, occurrences)
    if (related.size > 1) {
      family = related
      for (const declaration of family.values()) reachable.add(fileKey(declaration.file))
    }
  }
  function importsOf(file, text) {
    const key = fileKey(file)
    let paths = dependencies.get(key)
    if (!paths) {
      const directives = imported.get(key)?.unit.usings ?? parseEditorImports(text)
      paths = directives.map(d => resolveImport(file, d.path))
      dependencies.set(key, paths)
    }
    return paths
  }
  // 即使入口只有两条「引」，改名也可能让两个独立的库在这个入口下重名。
  // 只检查能引入目标的入口，每个依赖最多查一次声明。
  function checkDependencies(file, text) {
    const key = fileKey(file)
    if (checked.has(key)) return
    checked.add(key)
    if (key !== targetKey && text.includes(renameTo)) {
      const layer = imported.get(key) ?? { path: file, source: text, unit: cachedUnit(file, text).unit }
      const index = declarationIndex(layer)
      const conflict = index.groups.get(renameTo)?.global.find(other => type
        ? TYPE_KINDS.has(other.kind) && !filePrivate(index, other) &&
          other.fullName === item.fullName.slice(0, -item.name.length) + renameTo
        : other.kind === 'function' || other.kind === 'variable')
      if (conflict) throw new Error(file + ' 第 ' + conflict.line + ' 行已有「' + renameTo + '」，改名后会在同一工程中重名')
    }
    if (!text.includes('引')) return
    for (const path of importsOf(file, text)) {
      if (checked.has(fileKey(path))) continue
      const source = read(path)
      if (source !== undefined) checkDependencies(path, source)
    }
  }
  // 只沿候选文件的引入前缀查找，避免为无关文件建立完整语法树。
  function reachesTarget(file, text, seen) {
    const key = fileKey(file)
    if (reachable.has(key)) return true
    if (unrelated.has(key) || seen.has(key) || text === undefined) return false
    seen.add(key)
    if (!text.includes('引')) return false
    for (const dep of importsOf(file, text)) {
      const id = fileKey(dep)
      if (unrelated.has(id) || seen.has(id)) continue
      if (reachable.has(id) || reachesTarget(dep, read(dep), seen)) {
        reachable.add(key)
        return true
      }
    }
    return false
  }
  function add(file) {
    const key = fileKey(file)
    if (visited.has(key) || (local && !callName && key !== targetKey)) return
    visited.add(key)
    const text = read(file)
    if (text === undefined) return
    const hasName = text.includes(def.name)
    const relevant = hasName || (!local && !member && renameTo && text.includes(renameTo))
    if (!relevant && !(checkImports && text.includes('引'))) return
    if (local && key !== targetKey && !text.includes(callName)) return
    const seen = new Set()
    if (!options.positions && !reachesTarget(file, text, seen)) {
      for (const path of seen) unrelated.add(path)
      return
    }
    if (checkImports) checkDependencies(file, text)
    if (!relevant) return
    const locations = referenceIndex(file, text).locations
    let positions = locations.get(def.name)
    if (!positions && (!renameTo || !locations.has(renameTo))) return
    const layer = imported.get(key) ?? { path: file, source: text, unit: cachedUnit(file, text).unit }
    const index = declarationIndex(layer)
    const group = index.groups.get(def.name)
    let context = key === fileKey(layers[0].path) ? layers : undefined
    function fileLayers() {
      return context ??= loadLayers(file, text, linkMembers ? read : path => imported.get(fileKey(path))?.source ?? sourceOverride?.(path))
    }
    if (renameTo && layer.unit.incomplete) throw new Error(file + ' 有语法错误，无法安全改名')
    if (renameTo && (!local || key === targetKey)) {
      const next = index.groups.get(renameTo)
      if (group?.missing || next?.missing) throw new Error(file + ' 无法确定声明的位置或作用域')
      const conflict = next?.global.find(other => {
        if (member) return other.container === target.container && other.declaringType === item.declaringType
        if (type && TYPE_KINDS.has(other.kind)) return other.fullName === item.fullName.slice(0, -item.name.length) + renameTo
        return !MEMBER_KINDS.has(other.kind)
      }) ?? (!member && next?.local.find(other => local && other.at < local.end && other.end > local.start))
      if (conflict) throw new Error(file + ' 第 ' + conflict.line + ' 行已有「' + renameTo + '」')
      if (type) {
        const candidates = matchingTypes(fileLayers(), renameTo)
        const qualified = item.fullName.slice(0, -item.name.length) + renameTo
        if (candidates.some(({ item }) => item.fullName === qualified))
          throw new Error(file + ' 已引入同名类型「' + qualified + '」')
        if (candidates.length) for (const name of [renameTo, def.name]) {
          const uses = locations.get(name)
          if (!uses) continue
          for (let i = 0; i < uses.length; i += 3) {
            const at = uses[i + 1]
            if (index.typeUses.get(at) !== name && !index.expressions.has(at)) continue
            if (index.localAt(name, at) || index.receivers.has(at)) continue
            const resolved = chooseDefinition(context, at, name, false)
            if (resolved && TYPE_KINDS.has(resolved.kind))
              throw new Error(file + ' 第 ' + uses[i] + ' 行的「' + name + '」改名后可能指向其他类型，请先写完整类型名')
          }
        }
      }
      if (parameter) {
        const other = index.genericNames.get(renameTo)?.find(value => value.start < item.end && value.end > item.start)
        if (other) throw new Error(file + ' 第 ' + other.line + ' 行已有类型参数「' + renameTo + '」')
      }
      if (local && locations.has(renameTo)) {
        const uses = locations.get(renameTo)
        for (let i = firstOccurrence(uses, item.start); i < uses.length && uses[i + 1] < local.end; i += 3) {
          if (index.expressions.has(uses[i + 1]) || parameter && index.typeUses.get(uses[i + 1]) === renameTo)
            throw new Error(file + ' 第 ' + uses[i] + ' 行正在使用「' + renameTo + '」，改名将遮蔽它')
        }
      }
      const fullName = type ? item.fullName : item.declaringType
      const same = fullName && group ? qualifiedItems(group, fullName) : group?.global
      const ambiguous = local
        ? item.ambiguous && item
        : same?.find(other => (!member || other.container === target.container) &&
          (!type || TYPE_KINDS.has(other.kind) && item.fullName === other.fullName) &&
          (!member || other.declaringType === item.declaringType) &&
          !(target.kind === 'function' && other.kind === 'function') &&
          !((target.kind === 'function' || target.kind === 'variable') && MEMBER_KINDS.has(other.kind)) &&
          !(target.kind === 'method' && other.kind === 'method') &&
          (key !== targetKey || other.line !== target.line || other.col !== target.col))
      if (ambiguous) throw new Error(file + ' 第 ' + ambiguous.line + ' 行有同名声明，无法安全区分「' + def.name + '」')
    }
    if (!positions) return
    const checkLabels = callName && index.labels.size
    if (local && key !== targetKey && !checkLabels) return
    const limited = local && !checkLabels
    const begin = limited ? firstOccurrence(positions, parameter ? item.start : local.start) : 0
    if (type || member) {
      positions = positionsByDeclaration(fileLayers(), def.name, positions, target, type, !!renameTo, family)
    }
    let functions
    for (let i = begin; i < positions.length; i += 3) {
      const line = positions[i], at = positions[i + 1]
      if (limited && at >= local.end) break
      const label = index.labels.get(at)
      if (label) {
        if (!callName || (label.callee.name !== callName &&
            !(label.callee.kind === 'named' && label.callee.name.endsWith('.' + callName)))) continue
        const resolved = resolveLabel(fileLayers(), label, !!renameTo)
        if (!resolved || fileKey(resolved.file) !== targetKey || resolved.scope.start !== local.start) continue
      } else {
        if (local && key !== targetKey) continue
        if ((positions[i + 2] || index.initializers.has(at)) && (local || target.kind === 'variable' || target.kind === 'function')) continue
        const binding = index.localAt(def.name, at)
        if (local ? binding?.at !== local.start : binding) continue
        if (!local && (target.kind === 'function' || target.kind === 'variable')) {
          const declaration = index.declarations.get(at)
          if (declaration) {
            if (key !== targetKey || declaration.at !== item.at) continue
          } else {
            if (!index.expressions.has(at)) continue
            if (memberAt(fileLayers(), def.name, at, !!renameTo) !== undefined) continue
            if (target.kind === 'function') {
              functions ??= globalItems(context, def.name, candidate => candidate.kind === 'function')
              const matches = matchingFunctions(context, functions, index.calls.get(at))
              if (matches.length !== 1) {
                if (renameTo) throw new Error(file + ' 第 ' + line + ' 行无法确定重载「' + def.name + '」，已停止改名')
                continue
              }
              if (fileKey(matches[0].file) !== targetKey || matches[0].item.at !== item.at) continue
            }
            if (renameTo && memberAt(context, renameTo, at, false) !== undefined) {
              throw new Error(file + ' 第 ' + line + ' 行已有同名成员「' + renameTo + '」，改名将遮蔽它')
            }
          }
        }
        if (type && renameTo && index.typeUses.get(at) === def.name && innermost(index.genericNames.get(renameTo) ?? [], at))
          throw new Error(file + ' 第 ' + line + ' 行的类型参数「' + renameTo + '」会遮蔽改名后的类型')
        if (renameTo && !local && index.expressions.has(at) && innermost(index.groups.get(renameTo)?.local ?? [], at)) {
          throw new Error(file + ' 第 ' + line + ' 行已有局部名称「' + renameTo + '」')
        }
      }
      total++
      if (refs.length >= limit) continue
      const col = positions[i + 1] - index.offset(line, 1) + 1
      if (options.positions) {
        options.positions.push([line - 1, col - 1, index.declarations.has(at) || index.initializers.has(at) || index.writes.has(at) ? 3 : 2])
        continue
      }
      refs.push({ file, line, col, text: snapshots ? undefined : index.rows[line - 1].trim(),
        definition: family ? index.declarations.has(at) : key === targetKey && line === target.line && col === target.col })
      snapshots?.set(file, text)
    }
  }
  add(layers[0].path)
  if (options.positions) return def
  add(target.file)
  if (family) for (const declaration of family.values()) add(declaration.file)
  if (family || ((!local || callName) && !filePrivate(targetIndex, item))) {
    for (const layer of layers) add(layer.path)
    if (workspace) {
      if (options.extraFiles) for (const file of options.extraFiles) add(resolve(file))
      if (options.candidates && !renameTo) {
        for (const file of options.candidates(def.name)) add(file)
      } else {
        const files = occurrences ?? []
        if (!occurrences) collectFiles(workspace, files)
        for (const file of files) add(resolve(file))
      }
    }
  }
  return { ...def, refs, total, truncated: total > refs.length }
}
