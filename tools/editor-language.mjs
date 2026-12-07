import { basename } from 'node:path'
import lexical from '../src/lexical-rules.cjs'
import { tokenize } from '../src/lexer.ts'
import { parse, parseTokens } from '../src/parser.ts'
import { typeRef } from '../src/printer.ts'
import { createNameMatcher } from '../src/name-match.js'
import { KEYWORDS } from '../src/token.ts'
import { utf16Offset } from '../src/text-position.ts'
import { BUILTIN_NAMES, BUILTIN_FUNCTION_NAMES } from '../src/stdlib.ts'
import { readUnityAliases, UnityAliasError } from '../src/unity-aliases.ts'
import { UNITY_PRELUDE } from '../src/unity-prelude.ts'
import { usesUnitySource } from './editor-workspace.mjs'
import { loadSymbolLayers } from './符号索引.mjs'
import highlight from './editor/csay-highlight.cjs'

const { startState, startLine, readToken } = highlight
const leadingIdentifier = new RegExp(`${lexical.identifier}$`, 'u')
const memberTail = new RegExp(`(${lexical.identifier}(?:[?？]?[.．]${lexical.identifier})*)[?？]?[.．]$`, 'u')
const symbolKinds = { method: 2, function: 3, field: 5, variable: 6, class: 7, interface: 8, namespace: 9, property: 10, enum: 13, keyword: 14, enumItem: 20, struct: 22 }
let unityPrelude
let completionDocument

function declarationName(ref) {
  return ref && ref.kind === 'named' ? ref.name.replace(/\?$/, '') : ''
}

function documentSyntax(source) {
  if (completionDocument?.source === source) return completionDocument
  const text = source.replace(/\r\n?/g, '\n').replace(/^\uFEFF/, '')
  const lines = text.split('\n')
  return completionDocument = { source, text, lines, scannedRows: 0, lineStates: new Uint8Array(lines.length) }
}

function lineStartState(document, row) {
  const flag = document.lineStates[row]
  const state = startState()
  if (flag & 1) state.quote = '"""'
  if (flag & 2) state.blockComment = true
  return state
}

function inLiteralOrComment(document, position) {
  const { lines, lineStates } = document
  if (document.scannedRows < position.line) {
    const state = lineStartState(document, document.scannedRows)
    while (document.scannedRows < position.line) {
      const line = lines[document.scannedRows]
      for (let offset = 0; offset < line.length;) offset = readToken(line, offset, state).end
      // 行间只延续原始文本和块注释。
      startLine(state)
      lineStates[++document.scannedRows] = (state.quote ? 1 : 0) | (state.blockComment ? 2 : 0)
    }
  }
  const state = lineStartState(document, position.line)
  const line = lines[position.line]
  for (let offset = 0; offset < position.character;) {
    const token = readToken(line, offset, state)
    if (token.end > position.character) return token.type === 'string' || token.type === 'comment'
    offset = token.end
  }
  return !!(state.quote || state.blockComment || state.lineComment)
}

function scopeIndex(document, tokens) {
  const rows = [0]
  for (const line of document.lines) rows.push(rows.at(-1) + line.length + 1)
  const openings = new Map()
  const stack = []
  for (const token of tokens) {
    if (token.kind !== 'op') continue
    if (token.text === '{') {
      const state = { start: token.range.start, end: Infinity }
      openings.set(`${token.line}:${token.col}`, state)
      stack.push(state)
    } else if (token.text === '}' && stack.length) stack.pop().end = token.range.end
  }
  return document.scopes = { rows, openings }
}

function indexScopeBindings(unit, { openings, rows }, lines) {
  const entries = []
  function visit(value, declaredOwner, out) {
    if (!value || typeof value !== 'object') return
    if (Array.isArray(value)) {
      for (const entry of value) visit(entry, declaredOwner, out)
      return
    }
    let block
    let local = out
    if (value.kind === 'block') {
      block = openings.get(`${value.line}:${value.col}`)
      if (!block) return
      local = []
    }
    const body = value.body && openings.get(`${value.body.line}:${value.body.col}`)
    if (body && (declaredOwner || value.params?.length)) local.push({ range: body, owner: declaredOwner, params: value.params })
    if (value.kind === 'var') {
      const column = utf16Offset(lines[value.line - 1] ?? '', value.col - 1)
      local.push({ offset: rows[value.line - 1] + column, variable: value })
    }
    for (const [key, child] of Object.entries(value)) {
      if (key !== 'params' && key !== 'type') visit(child, key === 'members' ? value : declaredOwner, local)
    }
    if (block && local.length) out.push({ range: block, entries: local })
  }
  visit(unit, undefined, entries)
  return entries
}

// 只有包含光标的词法代码块才提供局部变量和形参。
function scopeAt(unit, document, cursor, bindings) {
  const index = document.scopes
  if (index.unit !== unit) {
    index.bindings = indexScopeBindings(unit, index, document.lines)
    index.unit = unit
  }
  let owner
  function apply(entries) {
    for (const entry of entries) {
      if (entry.variable) {
        if (entry.offset < cursor) bindings.set(entry.variable.name, { ...entry.variable, kind: 'variable' })
        continue
      }
      if (cursor < entry.range.start || cursor >= entry.range.end) continue
      if (entry.entries) apply(entry.entries)
      else {
        if (entry.owner) owner = entry.owner
        for (const p of entry.params ?? []) bindings.set(p.name, { ...p, kind: 'variable' })
      }
    }
  }
  apply(index.bindings)
  return owner
}

function memberEntries(decl) {
  if (!decl) return []
  if (decl.kind === 'enum') return decl.items.map(item => ({ ...item, kind: 'enumItem', modifiers: ['静态'] }))
  return (decl.members || []).filter(node => node.kind !== 'ctor').map(node => ({ ...node,
    kind: node.kind === 'prop' || node.kind === 'ifaceProp' ? 'property' : node.kind === 'ifaceMethod' ? 'method' : node.kind,
  }))
}

function asCompletion(symbol, range, ranking) {
  const type = symbol.ret || symbol.type
  const args = symbol.params?.map(({ name, type, mode }) => `${mode === 'ref' ? '引用 ' : mode === 'out' ? '输出 ' : ''}${typeRef(type)} ${name}`)
  const signature = `${args ? '(' + args.join(', ') + ')' : ''}${type ? '：' + typeRef(type) : ''}`
  return {
    label: symbol.name, kind: symbolKinds[symbol.kind],
    detail: `${signature}${symbol.source ? ' · ' + symbol.source : ''}`.replace(/^ · /, ''),
    sortText: `${String(ranking).padStart(3, '0')} ${symbol.name}`,
    textEdit: { range, newText: symbol.name },
  }
}

export function completeCsay(file, source, position, sourceOverride) {
  const document = documentSyntax(source)
  const { text, lines } = document
  const line = lines[position.line]
  if (line === undefined || inLiteralOrComment(document, position)) return []
  const prefix = line.slice(0, position.character)
  const leading = leadingIdentifier.exec(prefix)
  const word = leading?.[0] || ''
  const start = prefix.length - word.length
  const before = prefix.slice(0, start)
  const tail = /^[\w\p{Script=Han}]*/u.exec(line.slice(position.character))[0]
  const range = { start: { line: position.line, character: start }, end: { line: position.line, character: position.character + tail.length } }
  if (/(?:^|\s)引\s*$/u.test(before)) return []
  const layers = loadSymbolLayers(file, text, sourceOverride, () => {
    const { tokens, diags } = tokenize(text, true)
    if (!document.scopes) scopeIndex(document, tokens)
    return parseTokens(tokens, diags, true).unit
  })
  const { rows } = document.scopes ?? scopeIndex(document, tokenize(text, true).tokens)
  const cursor = rows[position.line] + position.character
  const candidates = []
  const types = new Map()
  const bindings = new Map()
  function addDecls(decls, isCurrent, origin) {
    for (const decl of decls) {
      if (!isCurrent && decl.modifiers?.includes('私有')) continue
      candidates.push({ ...decl, source: origin })
      if (decl.kind === 'namespace') addDecls(decl.decls, isCurrent, origin)
      else if (!types.has(decl.name)) types.set(decl.name, decl)
    }
  }
  for (const layer of layers) {
    const current = layer === layers[0]
    const origin = current ? '' : basename(layer.path)
    addDecls(layer.unit.decls, current, origin)
    for (const stmt of layer.unit.stmts) {
      if (!current && stmt.modifiers?.includes('私有')) continue
      if (stmt.kind === 'localFunc') candidates.push({ ...stmt, kind: 'function', source: origin })
      else if (stmt.kind === 'var' && (current || !bindings.has(stmt.name))) bindings.set(stmt.name, { ...stmt, kind: 'variable', source: origin })
    }
  }
  if (usesUnitySource(file)) {
    unityPrelude ??= parse(UNITY_PRELUDE).unit
    addDecls(unityPrelude.decls, false, 'Unity')
    for (const stmt of unityPrelude.stmts) if (stmt.kind === 'localFunc') candidates.push({ ...stmt, kind: 'function', source: 'Unity' })
    try { addDecls(readUnityAliases(file)?.declarations || [], false, 'Unity 中文别名') }
    catch (error) { if (!(error instanceof UnityAliasError)) throw error }
  }
  const owner = layers.length ? scopeAt(layers[0].unit, document, cursor, bindings) : undefined
  const fields = memberEntries(owner)
  const member = memberTail.exec(before)
  let available
  if (member) {
    const [receiver, ...path] = member[1].split(/[?？]?[.．]/u)
    const binding = bindings.get(receiver) || fields.find(field => field.name === receiver)
    let type = types.get(receiver === '自' ? owner?.name : declarationName(binding?.type) || receiver)
    let staticOnly = receiver !== '自' && !binding
    for (const name of path) {
      const item = memberEntries(type).find(entry => entry.name === name)
      type = types.get(declarationName(item?.type))
      staticOnly = false
    }
    available = []
    const seen = new Set()
    function addMembers(decl) {
      if (!decl || seen.has(decl)) return
      seen.add(decl)
      for (const entry of memberEntries(decl)) {
        if (decl !== owner && (entry.modifiers?.includes('私有') || entry.modifiers?.includes('保护'))) continue
        if (!!entry.modifiers?.includes('静态') !== staticOnly) continue
        available.push({ ...entry, source: decl.name })
      }
      for (const base of decl.bases || []) addMembers(types.get(declarationName(base)))
    }
    addMembers(type)
  } else {
    available = [...bindings.values(), ...fields, ...candidates]
    for (const name of KEYWORDS) available.push({ name, kind: 'keyword' })
    for (const name of BUILTIN_NAMES) if (!KEYWORDS.has(name)) available.push({ name, kind: BUILTIN_FUNCTION_NAMES.has(name) ? 'function' : 'variable' })
  }
  const seen = new Set()
  const matchCandidate = createNameMatcher(word)
  return available.flatMap(symbol => {
    const match = matchCandidate(symbol.name)
    if (!match) return []
    const candidate = asCompletion(symbol, range, match.score)
    const key = `${candidate.label}/${candidate.kind}/${candidate.detail}`
    if (seen.has(key)) return []
    seen.add(key)
    return [candidate]
  }).sort((a, b) => a.sortText.localeCompare(b.sortText, 'zh')).slice(0, 200)
}
