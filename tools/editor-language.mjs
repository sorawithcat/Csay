import { basename } from 'node:path'
import lexical from '../src/lexical-rules.cjs'
import { tokenize } from '../src/lexer.ts'
import { updateSourceLine } from '../src/text-position.ts'
import { typeRef } from '../src/printer.ts'
import { createListMatcher, createNameMatcher, hanCandidates, MemberRankCache } from '../src/name-match.js'
import { pinyinPrefix } from '../src/pinyin.js'
import { KEYWORDS } from '../src/token.ts'
import { BUILTIN_NAMES, BUILTIN_FUNCTION_NAMES, STDLIB } from '../src/stdlib.ts'
import { substType } from '../src/method-generics.ts'
import typeMembers from './editor/type-members.cjs'
import { builtinType, callSignatures, completionReceiver, externalSymbolLayer, interfaceSignature, loadSymbolLayers, memberVisibility, parseSymbolTokens, symbolLines, symbolText, typeBindings, unitBudget, unitySources, visibleBindings, visitType } from './符号索引.mjs'
import highlight from './editor/csay-highlight.cjs'

const { startState, startLine, readToken } = highlight
const literalOrSlash = new RegExp('[' + Object.keys(highlight.quotePairs).join('') + '/／]')
const leadingIdentifier = new RegExp(`${lexical.identifier}$`, 'u')
const memberTail = new RegExp(`(${lexical.identifier}(?:[?？]?[.．]${lexical.identifier})*)[?？]?[.．]$`, 'u')
const symbolKinds = { method: 2, function: 3, field: 5, variable: 6, class: 7, interface: 8, namespace: 9, property: 10, enum: 13, keyword: 14, enumItem: 20, struct: 22 }
const completionDocuments = new WeakMap()
const symbolsByFile = new WeakMap()
const membersByType = new WeakMap()
const memberQueries = new WeakMap()
const builtinCompletions = [
  ...Array.from(KEYWORDS, name => ({ name, kind: 'keyword' })),
  ...['异步', '等待'].map(name => ({ name, kind: 'keyword' })),
  ...['任务', '取消源'].map(name => ({ name, kind: 'class' })),
  ...Array.from(BUILTIN_NAMES).filter(name => !KEYWORDS.has(name))
    .map(name => ({ name, kind: STDLIB.error.includes(name) ? 'class' : BUILTIN_FUNCTION_NAMES.has(name) ? 'function' : 'variable' })),
]
const logicCompletions = Object.entries(lexical.logicWords).map(([name, signature]) => ({ name, signature, kind: 'keyword', logical: true }))
const defaultDocument = {}
const compareNames = new Intl.Collator('zh').compare

function declarationName(ref) {
  return ref && ref.kind === 'named' ? ref.name.replace(/\?$/, '') : ''
}

function documentSyntax(source, key, row, file) {
  const previous = completionDocuments.get(key)
  if (previous?.source === source) return previous
  const normalized = symbolText(file, source, row, key)
  const text = normalized.charCodeAt(0) === 0xfeff ? normalized.slice(1) : normalized
  const changed = previous && updateSourceLine(text, row, previous.text, previous.lines, previous.rows)
  if (changed) {
    const document = { source, text, ...changed, scannedRows: Math.min(row, previous.scannedRows), lineStates: previous.lineStates }
    // updateSourceLine 已核对这一行之外的全部原文。只传递这一行最近一次的补全视图。
    if (previous.masked?.row === row) document.masked = previous.masked
    completionDocuments.set(key, document)
    return document
  }
  const shared = symbolLines(file, text, row)
  const lines = shared?.lines ?? text.split('\n')
  const rows = shared?.rows ?? [0]
  if (!shared) for (const line of lines) rows.push(rows.at(-1) + line.length + 1)
  const lineStates = new Uint8Array(lines.length)
  let scannedRows = 0
  if (previous) {
    // 行首词法状态只依赖前面的完整行，保留相同前缀里的多行注释和原始文本状态。
    const limit = Math.min(previous.scannedRows, lines.length - 1)
    while (scannedRows < limit && previous.lines[scannedRows] === lines[scannedRows]) scannedRows++
    lineStates.set(previous.lineStates.subarray(0, scannedRows + 1))
  }
  const document = { source, text, lines, rows, scannedRows, lineStates }
  completionDocuments.set(key, document)
  return document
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
    // 连续普通行中只有块注释和三引号能影响下一行。换行前没有起始符时整段跳过。
    if (position.line - document.scannedRows > 16 && !state.quote && !state.blockComment &&
        !/"""|[/／][*＊]/.test(document.text.slice(document.rows[document.scannedRows], document.rows[position.line]))) {
      lineStates.fill(0, document.scannedRows + 1, position.line + 1)
      document.scannedRows = position.line
    }
    while (document.scannedRows < position.line) {
      const line = lines[document.scannedRows]
      // 普通代码行不会改变下一行的词法状态。跨行文本和注释必须继续交给高亮器。
      if (!state.quote && !state.blockComment && !literalOrSlash.test(line)) {
        lineStates[++document.scannedRows] = 0
        continue
      }
      for (let offset = 0; offset < line.length;) offset = readToken(line, offset, state).end
      // 行间只延续原始文本和块注释。
      startLine(state)
      lineStates[++document.scannedRows] = (state.quote ? 1 : 0) | (state.blockComment ? 2 : 0)
    }
  }
  const line = lines[position.line]
  if (!lineStates[position.line] && !literalOrSlash.test(line)) return false
  const state = lineStartState(document, position.line)
  for (let offset = 0; offset < position.character;) {
    const token = readToken(line, offset, state)
    if (token.end > position.character) return token.type === 'string' || token.type === 'comment'
    offset = token.end
  }
  return !!(state.quote || state.blockComment || state.lineComment)
}

function unclosedBrackets(tokens) {
  const closing = []
  for (const token of tokens) {
    if (token.kind !== 'op') continue
    if (token.text === '{') closing.push('}')
    else if (token.text === '(') closing.push(')')
    else if (token.text === '[') closing.push(']')
    else if (token.text === closing.at(-1)) closing.pop()
  }
  return closing.reverse()
}

// 作用域和可见性按当前文件计算，稳定的依赖和 Unity 声明只提取一次。
function layerSymbols(unit, source) {
  let variants = symbolsByFile.get(unit)
  if (!variants) symbolsByFile.set(unit, variants = new Map())
  if (variants.has(source)) return variants.get(source)
  const result = { symbols: [], types: new Map(), aliases: new Map(), namespaces: new Map(), variables: [] }
  function children(namespace) {
    let items = result.namespaces.get(namespace)
    if (!items) result.namespaces.set(namespace, items = [])
    return items
  }
  function addDecls(decls, namespace = '') {
    const members = namespace ? children(namespace) : undefined
    for (const decl of decls) {
      if (source && decl.modifiers?.includes('私有')) continue
      if (decl.kind === 'namespace') {
        let path = namespace
        for (const name of decl.name.split('.')) {
          const symbol = { name, kind: decl.kind, source }
          if (path) children(path).push(symbol)
          else result.symbols.push(symbol)
          path = path ? path + '.' + name : name
        }
        addDecls(decl.decls, path)
        continue
      }
      const symbol = { name: decl.name, kind: decl.kind, ret: decl.ret, params: decl.params, source }
      result.symbols.push(symbol)
      members?.push(symbol)
      const full = namespace ? namespace + '.' + decl.name : decl.name
      result.types.set(full, decl)
      if (namespace) {
        symbol.fullName = full
        result.aliases.set(decl.name, result.aliases.has(decl.name) ? null : decl)
      }
    }
  }
  addDecls(unit.decls ?? unit.declarations)
  for (const stmt of unit.stmts ?? []) {
    if (source && stmt.modifiers?.includes('私有')) continue
    if (stmt.kind === 'localFunc') result.symbols.push({ name: stmt.name, ret: stmt.ret, params: stmt.params, kind: 'function', source })
    else if (stmt.kind === 'var') result.variables.push({ name: stmt.name, type: stmt.type, kind: 'variable', source })
  }
  variants.set(source, result)
  return result
}

function memberEntries(decl) {
  if (!decl) return []
  const cached = membersByType.get(decl)
  if (cached) return cached
  const entries = decl.kind === 'enum'
    ? decl.items.map(item => ({ name: item.name, kind: 'enumItem', modifiers: ['静态'] }))
    : (decl.members || []).filter(node => node.kind !== 'ctor').map(node => ({
      name: node.name, type: node.type, ret: node.ret, params: node.params, modifiers: node.modifiers,
      kind: node.kind === 'prop' || node.kind === 'ifaceProp' ? 'property' : node.kind === 'ifaceMethod' ? 'method' : node.kind,
    }))
  membersByType.set(decl, entries)
  return entries
}

function compareMatches(a, b) {
  return a.match.score - b.match.score || compareNames(a.symbol.name, b.symbol.name)
}

// 首次查询只排序命中的名称。反复筛选大类型时复用中文顺序，同分项保持这个顺序。
function rankedMembers(decl, word, matchCandidate) {
  const entries = memberEntries(decl)
  const recent = memberQueries.get(decl)
  const hit = recent?.queries.get(word)
  if (hit) return hit
  let ordered = recent?.ordered
  if (!ordered && recent?.queries.size >= 64)
    ordered = entries.slice().sort((a, b) => compareNames(a.name, b.name))
  const matches = [], buckets = ordered ? [] : undefined
  const candidates = hanCandidates(word, ordered ?? entries, 'name')
  const matcher = recent ? createListMatcher(word, candidates, 'name', pinyinPrefix) : matchCandidate
  for (let i = 0; i < candidates.length; i++) {
    const symbol = candidates[i]
    const match = matcher(symbol.name, i)
    if (!match) continue
    const list = buckets ? (buckets[match.score] ??= []) : matches
    list.push({ symbol, match, source: decl.name })
  }
  if (buckets) {
    for (const bucket of buckets) if (bucket) for (const item of bucket) matches.push(item)
  } else matches.sort(compareMatches)
  // 退格和重新选字会回到前几个查询。只保存排名，权限、泛型与替换范围仍按当前光标计算。
  if (entries.length >= 64 && word.length <= 64) {
    const index = recent ?? { queries: new MemberRankCache() }
    index.ordered = ordered
    index.queries.set(word, matches)
    if (!recent) memberQueries.set(decl, index)
  }
  return matches
}

function completionDetail(symbol, source) {
  const type = symbol.ret || symbol.type
  const args = symbol.params?.map(({ name, type, mode }) => `${mode === 'ref' ? '引用 ' : mode === 'out' ? '输出 ' : ''}${typeRef(type)} ${name}`)
  const signature = symbol.signature ?? `${args ? '(' + args.join(', ') + ')' : ''}${type ? '：' + typeRef(type) : ''}`
  const detail = source ? signature ? signature + ' · ' + source : source : signature
  const kind = symbolKinds[symbol.kind]
  return { detail, kind, key: `${symbol.name}/${kind}/${detail}` }
}

function editorLayers(file, document, sourceOverride, line, character) {
  const { text } = document
  const cursor = document.rows[line] + character
  const layers = loadSymbolLayers(file, text, sourceOverride, () => {
    const { tokens, diags } = tokenize(text, true)
    const closing = unclosedBrackets(tokens)
    // 只给补全解析补齐文件末尾的界符，避免正在输入的方法连同所属类一起丢失。
    const eof = tokens.pop()
    const last = tokens.at(-1)
    // 虚拟标记位于光标之后，末尾的成员访问仍在表达式体或函数体内。
    const placeholder = { ...eof, range: { start: eof.range.start, end: eof.range.end + 1 } }
    const openMember = last?.kind === 'op' && (last.text === '.' || last.text === '?.')
    if (openMember) {
      tokens.push({ ...placeholder, kind: 'ident', text: '_成员' })
    }
    for (const text of closing) tokens.push({ ...placeholder, kind: 'op', text })
    tokens.push(eof)
    return parseSymbolTokens(tokens, diags, true, new Map(), closing.length || openMember ? undefined : [])
  }, document.lines, document.rows, cursor)
  return { layers, cursor }
}

export function signatureHelp(file, source, position, sourceOverride, key = defaultDocument) {
  const document = documentSyntax(source, key, position.line, file)
  const { line } = position
  const character = position.character - Number(line === 0 && source.startsWith('\uFEFF'))
  if (character < 0 || document.lines[line] === undefined || character > document.lines[line].length ||
      inLiteralOrComment(document, { line, character })) return null
  const { layers, cursor } = editorLayers(file, document, sourceOverride, line, character)
  const unity = unitySources(file, layers)
  return callSignatures(unity.length ? layers.concat(unity.map(externalSymbolLayer)) : layers, cursor)
}

function completionView(document, row, start, end) {
  const { text, rows, lines, masked } = document
  const line = lines[row].slice(0, start) + '_候选' + lines[row].slice(end)
  if (masked?.row === row && masked.lines[row] === line) return masked
  const base = rows[row]
  const delta = line.length - lines[row].length
  const starts = delta ? rows.slice() : rows
  if (delta) for (let i = row + 1; i < starts.length; i++) starts[i] += delta
  const maskedLines = lines.slice()
  maskedLines[row] = line
  const view = { row, text: text.slice(0, base + start) + '_候选' + text.slice(base + end), lines: maskedLines, rows: starts }
  if (view.text.length <= unitBudget) document.masked = view
  return view
}

export function completeCsay(file, source, position, sourceOverride, key = defaultDocument) {
  let document = documentSyntax(source, key, position.line, file)
  const bom = Number(position.line === 0 && source.startsWith('\uFEFF'))
  if (bom) position = { line: 0, character: Math.max(0, position.character - 1) }
  const line = document.lines[position.line]
  if (line === undefined) return []
  if (position.character > line.length) position = { ...position, character: line.length }
  if (inLiteralOrComment(document, position)) return []
  const prefix = line.slice(0, position.character)
  const leading = leadingIdentifier.exec(prefix)
  const word = leading?.[0] || ''
  const start = prefix.length - word.length
  const before = prefix.slice(0, start)
  const tail = /^[\w\p{Script=Han}]*/u.exec(line.slice(position.character))[0]
  const range = { start: { line: position.line, character: start + bom }, end: { line: position.line, character: position.character + tail.length + bom } }
  if (/(?:^|\s)引\s*$/u.test(before)) return []
  const cursorColumn = start
  // 表达式中正在补全的名字不参与声明。只为查作用域固定这个词，筛选和替换仍用原文。
  const dotted = /[.．]\s*$/u.test(before)
  if (dotted || word && !KEYWORDS.has(word + tail) &&
      /(?:[.．=＝+＋\-－×*＊÷/／%％]|(?:^|[\s{｛「;；])返回)\s*$/u.test(before)) {
    document = completionView(document, position.line, start, position.character + tail.length)
  }
  const { layers, cursor } = editorLayers(file, document, sourceOverride, position.line, cursorColumn)
  const member = dotted && memberTail.exec(before.trimEnd())
  const simple = member && !/[.．]\s*$/u.test(before.slice(0, member.index))
  // 单独的 自. 和 基. 由当前方法的声明决定，不受方法体内的局部变量影响。
  const fragment = simple && (member[1] === '自' || member[1] === '基') ? layers[0]?.focus?.fragment : undefined
  const directOwner = fragment?.owner
  const groups = layers.map((layer, index) => layerSymbols(layer.unit, index ? basename(layer.path) : ''))
  const bindings = new Map()
  if (!directOwner) for (const [index, group] of groups.entries()) {
    for (const variable of group.variables) {
      if (!index || !bindings.has(variable.name)) bindings.set(variable.name, variable)
    }
  }
  const unity = unitySources(file, layers)
  for (const source of unity) groups.push(layerSymbols(source, source.declarations ? 'Unity 中文别名' : 'Unity'))
  function findType(name) {
    if (!name) return
    let alias
    for (const group of groups) {
      const type = group.types.get(name)
      if (type) return type
      const candidate = group.aliases.get(name)
      if (candidate !== undefined) alias = alias === undefined ? candidate : null
    }
    return alias
  }
  const contextLayers = unity.length ? layers.concat(unity.map(externalSymbolLayer)) : layers
  const owner = directOwner ?? (layers.length ? visibleBindings(contextLayers, cursor, bindings) : undefined)
  const fields = memberEntries(owner)
  let matches = []
  let directMember, distinct = false
  const matchCandidate = createNameMatcher(word, pinyinPrefix)
  let ordered = dotted
  let available
  if (dotted) {
    const [receiver, ...path] = simple ? member[1].split(/[?？]?[.．]/u) : []
    const binding = receiver && receiver !== '自' && receiver !== '基'
      ? bindings.get(receiver) || fields.find(field => field.name === receiver) : undefined
    const qualified = receiver && !binding && receiver !== '自' && receiver !== '基'
      ? [receiver, ...path].join('.') : ''
    const staticOnly = !!qualified && (!path.length || !!findType(qualified))
    let actual = directOwner
      ? receiver === '基' ? directOwner.bases?.[0] : { kind: 'named', name: fragment.fullName }
      : completionReceiver(contextLayers, cursor)
    let type = (staticOnly && findType(qualified)) || findType(declarationName(actual))
    // Unity 预置和别名没有源文件中的声明位置。正文不完整时也可从简单路径查找。
    if (!type && receiver && !builtinType(actual)) {
      type = receiver === '自' ? owner : receiver === '基' ? findType(declarationName(owner?.bases?.[0]))
        : findType(declarationName(binding?.type) || receiver)
      actual = binding?.type
      for (const name of path) {
        const item = memberEntries(type).find(entry => entry.name === name)
        actual = item?.type
        type = findType(declarationName(actual))
      }
    }
    available = []
    if (qualified && !type) for (const group of groups) {
      const children = group.namespaces.get(qualified)
      if (children) available.push(...children)
    }
    const visible = memberVisibility(owner, findType)
    const seen = new Map(), active = new Set()
    const concreteMembers = new Set()
    function addMembers(decl, ref, hidden) {
      if (!decl || !visitType(seen, active, decl, ref)) return
      const env = typeBindings(decl.typeParams, ref?.typeArgs)
      const concrete = type => type && env ? substType(type, env) : type
      const ranked = rankedMembers(decl, word, matchCandidate)
      // 没有继承和类型替换时，按排名检查访问权限，到达显示上限即停止。
      if (decl === type && !env && !decl.bases?.length) {
        matches = ranked
        directMember = entry => visible(entry, decl.name, decl) && !!entry.modifiers?.includes('静态') === staticOnly
        // 单一声明且没有同名重载时，每次输入都无需再为显示的签名建集合。
        const index = memberQueries.get(decl)
        if (index && ranked.length >= 64) {
          const entries = memberEntries(decl)
          index.distinct ??= new Set(entries.map(item => item.name)).size === entries.length
          distinct = index.distinct
        }
        return
      }
      if (matches.length && ranked.length) ordered = false
      let inherited = hidden
      for (const item of ranked) {
        const entry = item.symbol
        if (concreteMembers.has(entry.name)) continue
        if (!visible(entry, decl.name, decl)) continue
        if (!!entry.modifiers?.includes('静态') !== staticOnly) continue
        if (decl.kind === 'interface' && entry.params && (hidden || decl.bases?.length)) {
          const signature = interfaceSignature(entry, env)
          if (hidden?.has(signature)) continue
          if (decl.bases?.length) {
            if (inherited === hidden) inherited = new Set(hidden)
            inherited.add(signature)
          }
        }
        matches.push(env ? { ...item, concrete } : item)
      }
      if (decl.bases?.length) {
        active.add(decl)
        // 类按名称隐藏基类成员。通过具体类型访问时，只列出实现，不重复列接口契约。
        if (decl.kind !== 'interface') for (const item of ranked) concreteMembers.add(item.symbol.name)
        for (const base of decl.bases) {
          const parent = findType(declarationName(base))
          if (decl.kind !== 'interface' && parent?.kind === 'interface') continue
          addMembers(parent, concrete(base), inherited)
        }
        active.delete(decl)
      }
    }
    addMembers(type, actual)
    const base = builtinType(actual)
    if (!type && base && !staticOnly) {
      const builtins = typeMembers.TYPE_MEMBERS[base]
      const args = actual.typeArgs?.map(typeRef) ?? []
      function addBuiltin(entry, kind) {
        const value = typeMembers.concreteGenericType(entry.ret ?? entry.type, args)
        const params = kind === 'method' ? '(' + entry.params + ')' : ''
        available.push({ name: entry.name, kind, signature: params + '：' + value, source: base })
      }
      for (const field of builtins.fields) addBuiltin(field, 'field')
      for (const method of builtins.methods) addBuiltin(method, 'method')
    }
  } else if (lexical.followsTypeTest(before)) {
    available = lexical.typeTestNames.concat(lexical.containerNames).map(name => ({ name, kind: 'keyword' }))
    for (const group of groups) for (const [full, decl] of group.types) {
      if (decl.kind !== 'delegate' && !decl.typeParams?.length) {
        available.push(full !== decl.name ? { name: decl.name, kind: decl.kind, fullName: full } : decl)
      }
    }
  }
  function collect(symbols) {
    const matcher = symbols.length >= 64 ? createListMatcher(word, symbols, 'name', pinyinPrefix) : matchCandidate
    let index = 0
    for (const symbol of symbols) {
      const match = matcher(symbol.name, index++)
      if (match) matches.push({ symbol, match })
    }
  }
  if (available) {
    if (available.length) ordered = false
    collect(available)
  }
  else {
    if ((!word || /^[qh且或]/i.test(word)) && lexical.followsOperand(before)) collect(logicCompletions)
    collect(bindings.values())
    collect(hanCandidates(word, fields, 'name').filter(field => !bindings.has(field.name)))
    for (const group of groups) collect(hanCandidates(word, group.symbols, 'name'))
    collect(hanCandidates(word, builtinCompletions, 'name'))
  }
  // 空前缀也只格式化最终展示的签名，重载去重后再截断。
  if (!ordered) matches.sort(compareMatches)
  const seen = distinct ? undefined : new Set()
  const items = []
  let score, sortPrefix
  for (const { symbol, match, source, concrete } of matches) {
    if (directMember && !directMember(symbol)) continue
    const label = !dotted && symbol.fullName && findType(symbol.name) !== findType(symbol.fullName)
      ? symbol.fullName : symbol.name
    const entry = concrete ? { ...symbol, type: concrete(symbol.type), ret: concrete(symbol.ret),
      params: symbol.params?.map(p => ({ ...p, type: concrete(p.type) })) } : symbol
    // 成员来自当前声明的独立索引。泛型实参、拼音、排序分及替换位置不写回声明。
    const info = source && !concrete
      ? (symbol.qualified ??= completionDetail(symbol, source))
      : completionDetail(label === entry.name ? entry : { ...entry, name: label }, source ?? symbol.source)
    if (seen) {
      if (seen.has(info.key)) continue
      seen.add(info.key)
    }
    if (score !== match.score) {
      score = match.score
      sortPrefix = String(score).padStart(3, '0') + ' '
    }
    const candidate = {
      label, kind: info.kind, detail: info.detail, sortText: sortPrefix + label,
      textEdit: { range, newText: symbol.logical && !/^\s/.test(line.slice(position.character + tail.length)) ? label + ' ' : label },
    }
    if (label !== symbol.name) candidate.filterText = match.filterText ?? symbol.name
    else if (match.kind !== 'prefix') candidate.filterText = match.filterText ?? word
    items.push(candidate)
    if (items.length === 200) break
  }
  return items
}
