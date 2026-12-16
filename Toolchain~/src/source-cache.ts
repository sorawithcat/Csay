import { readFileSync, statSync, type BigIntStats } from 'node:fs'
import { Lexer } from './lexer.ts'
import type { Diagnostic, SourceEdit } from './token.ts'
import type { Block, CompilationUnit, Expr, Member, Stmt, TypeRef } from './ast.ts'
import { parse, Parser, parseTokens, type FunctionBody } from './parser.ts'
import { startTiming } from './timings.ts'
import { projectPathKey } from './project-paths.ts'

type Syntax = ReturnType<typeof parse>

export function sameSourceStat(previous: BigIntStats, stat: BigIntStats): boolean {
  return stat.ino !== 0n && previous.dev === stat.dev && previous.ino === stat.ino && previous.size === stat.size &&
    previous.mtimeNs === stat.mtimeNs && previous.ctimeNs === stat.ctimeNs
}

// 完整重解析会得到新单元，局部重解析只替换 block.stmts。
// 以独立令牌标识这两种寿命，分析缓存不会反向保留已淘汰的源文件。
const layouts = new WeakMap<CompilationUnit, object>()
const functions = new WeakMap<Stmt[], object>()
const edits = new WeakMap<CompilationUnit, { revision: number; start: number; block: Block; previous: object; offset: number; movesCode: boolean }>()
export function lastBodyEdit(unit: CompilationUnit) { return edits.get(unit) }

export type RepairProbe = (edit: SourceEdit) => Diagnostic[] | undefined
const recoveries = new WeakMap<CompilationUnit, {
  original: CompilationUnit; previous: Block; block: Block; parsed: number; probe: RepairProbe
}>()
export function recoveredBody(unit: CompilationUnit) { return recoveries.get(unit) }

export function declarationVersion(unit: CompilationUnit) { return layouts.get(unit) }
export function copyUnit(unit: CompilationUnit, view = false) {
  const copy = cloneSyntax(unit, view ? null : undefined)
  const layout = layouts.get(unit)
  if (layout) layouts.set(copy, layout)
  return copy
}
export function bodyVersion(stmt: Stmt) {
  return stmt.kind === 'block' ? functions.get(stmt.stmts) : undefined
}

// 同一源码在不同工程中可能被改写为不同的泛型调用，展开副本的流分析结果不能共用。
export function detachBodyVersion(block: Block) {
  functions.set(block.stmts, {})
}

function rememberBody(body: FunctionBody) {
  functions.set(body.block.stmts, {})
}

type Bindable = Extract<Expr | Stmt, { kind: 'call' | 'new' | 'member' | 'lambda' | 'index' | 'foreach' | 'binary' | 'assign' | 'switch' | 'return'
  | 'name' | 'array' | 'cast' | 'cond' | 'copy' | 'value' | 'unary' | 'postfix' }>
const bindings = new WeakMap<Stmt[], Bindable[]>()

export function annotationNodes(block: Block) { return bindings.get(block.stmts) }

// 同一函数版本的遍历顺序固定。复制时顺手索引需要标注的节点，复用时不覆盖行列号。
// 诊断副本只读语义结果，不需要保留代码生成使用的节点索引。
export function cloneSyntax<T>(node: T, targets?: Bindable[] | null): T {
  if (node === null || typeof node !== 'object') return node
  if (Array.isArray(node)) return node.map(item => cloneSyntax(item, targets)) as T
  const value = node as unknown as Stmt | Expr | TypeRef
  // 泛型诊断只替换调用、声明与构造表达式上的引用。类型和叶节点沿用原文，
  // 代码生成仍复制全部节点。命名实参也叫 named，它的值可能包含待展开的调用。
  if (targets === null) {
    switch (value.kind) {
      case 'named': if ('typeArgs' in value) return node; break
      case 'array': if ('elem' in value) return node; break
      case 'int': case 'float': case 'char': case 'bool': case 'null':
      case 'name': case 'this': case 'base': case 'value': return node
    }
  }
  const version = value.kind === 'block' && functions.get(value.stmts)
  if (version && targets !== null) targets = []
  const copy = {} as T
  for (const key in node) {
    if (key === 'exprBody' && node[key]) continue
    const child = node[key]
    copy[key] = child !== null && typeof child === 'object' ? cloneSyntax(child, targets) : child
  }
  // 表达式体与隐式语句共享表达式。语义检查标注语句，C# 生成器读取 exprBody。
  if ('exprBody' in node && node.exprBody) {
    const member = copy as Extract<Member, { kind: 'method' | 'ctor' | 'prop' }>
    const body = member.kind === 'prop' ? member.accessors[0].body : member.body
    const stmt = (body as Block).stmts[0]
    if (stmt.kind === 'expr') member.exprBody = stmt.expr
    else if (stmt.kind === 'return') member.exprBody = stmt.value
  }
  if (version) {
    const stmts = (copy as unknown as Block).stmts
    functions.set(stmts, version)
    if (targets) bindings.set(stmts, targets)
  } else if (targets && (value.kind === 'call' || value.kind === 'new' || value.kind === 'index' || value.kind === 'foreach' ||
      value.kind === 'member' || value.kind === 'lambda' || value.kind === 'binary' || value.kind === 'switch' ||
      value.kind === 'return' || value.kind === 'assign' || value.kind === 'name' || value.kind === 'cast' ||
      value.kind === 'cond' || value.kind === 'copy' || value.kind === 'value' || value.kind === 'unary' ||
      value.kind === 'postfix' || (value.kind === 'array' && 'elems' in value))) {
    targets.push(copy as unknown as Bindable)
  }
  return copy
}

type Ranges = NonNullable<Parser['scopeRanges']>
export type SyntaxVisitor = (unit: CompilationUnit, scopes: ReadonlyMap<object, { start: number; end: number }>) => void
type CachedBody = FunctionBody & { pendingLines?: number; statementIndex?: number; memberAt?: [number, number] }
type ScopeEntry = [object, { start: number; end: number }]
type Snapshot = { source: string; bodies: CachedBody[]; syntax: Syntax; scopes?: Ranges; ordered?: ScopeEntry[] }
type Position = { line: number; col: number }
const positions = new WeakMap<object, Position[]>()

// 首次换行后复用位置列表。表达式体可能与隐式返回语句共享节点，只登记一次。
function locatePositions(root: object): Position[] {
  const cached = positions.get(root)
  if (cached) return cached
  const seen = new Set<object>()
  const result: Position[] = []
  function collect(value: unknown) {
    if (!value || typeof value !== 'object' || seen.has(value)) return
    if (value !== root && Array.isArray(value) && functions.has(value)) return
    seen.add(value)
    const node = value as Record<string, unknown>
    if (typeof node.line === 'number' && typeof node.col === 'number') result.push(value as Position)
    for (const key in node) collect(node[key])
  }
  collect(root)
  if (!Array.isArray(root)) result.sort((a, b) => a.line - b.line || a.col - b.col)
  positions.set(root, result)
  return result
}

// 隔离诊断只读取修改的函数体。其余函数的起止位置即时更新，内部节点合并换行后再定位。
const pendingPositions = new WeakMap<CompilationUnit, CachedBody[]>()
function alignBody(span: CachedBody) {
  const lines = span.pendingLines
  if (!lines) return
  for (const node of locatePositions(span.block.stmts)) node.line += lines
  span.pendingLines = 0
}

export function alignSyntax(unit: CompilationUnit) {
  const bodies = pendingPositions.get(unit)
  if (!bodies) return
  for (const span of bodies) alignBody(span)
  pendingPositions.delete(unit)
}

function shiftFollowing(snapshot: Snapshot, index: number, offset: number, lines: number, columns: number) {
  const body = snapshot.bodies[index]
  body.pendingLines = 0
  if (!lines && !columns && !offset) return false
  const { end, endLine, endCol } = body
  // 编辑最后一个函数时，后面往往只剩类或命名空间的结束符，无需为整个文件建立位置表。
  if (index === snapshot.bodies.length - 1 && /^[\s}｝」]*$/u.test(snapshot.source.slice(end))) {
    body.end += offset
    body.endLine += lines
    body.endCol += columns
    return false
  }
  const unit = snapshot.syntax.unit
  const sameLine = columns && end < snapshot.source.length && snapshot.source[end] !== '\n'
  if (lines) pendingPositions.set(unit, snapshot.bodies)
  for (let i = index; i < snapshot.bodies.length; i++) {
    const span = snapshot.bodies[i]
    if (span.start >= end) {
      span.start += offset
      if (sameLine && span.block.line === endLine) {
        alignBody(span)
        for (const node of locatePositions(span.block.stmts)) {
          if (node.line === endLine) node.col += columns
        }
      }
      if (lines) span.pendingLines = (span.pendingLines ?? 0) + lines
    }
    span.end += offset
    if (span.endLine === endLine) span.endCol += columns
    span.endLine += lines
  }
  if (lines || sameLine) {
    // 声明顺序不变，只处理右花括号之后的位置，同一行的后续声明还需平移列号。
    const nodes = locatePositions(unit)
    let i = 0, hi = nodes.length
    while (i < hi) {
      const mid = (i + hi) >>> 1
      const node = nodes[mid]
      if (node.line < endLine || node.line === endLine && node.col <= endCol) i = mid + 1
      else hi = mid
    }
    // 只有后续节点的位置真的移动，才需要重建独立的泛型和热重载副本。
    // 文件末尾的空白、注释和类的右括号都没有需要平移的声明。
    const movesCode = i < nodes.length && (lines !== 0 || nodes[i].line === endLine)
    while (i < nodes.length && nodes[i].line === endLine) {
      nodes[i].col += columns
      nodes[i++].line += lines
    }
    if (lines) for (; i < nodes.length; i++) nodes[i].line += lines
    return movesCode
  }
  return false
}

function parseBodyChange(snapshot: Pick<Snapshot, 'source' | 'bodies'>, source: string, recover: boolean, scopes: boolean, cursor?: number) {
  const before = snapshot.source
  if (cursor === undefined && before === source) return 0
  const offset = source.length - before.length
  // 光标查询只接受包含光标的块。假设改动全在块内时，可按新结束位置定位，
  // 再一次核对整个前缀和后缀。无光标的编译路径仍按相同前缀查找首个改动。
  let first = 0, index = 0, high = snapshot.bodies.length
  while (index < high) {
    const mid = (index + high) >>> 1
    const end = snapshot.bodies[mid].end
    if (cursor !== undefined) {
      if (end + offset <= cursor) index = mid + 1
      else high = mid
    } else if (end <= source.length && before.slice(first, end) === source.slice(first, end)) {
      first = end
      index = mid + 1
    } else high = mid
  }
  const body = snapshot.bodies[index]
  if (!body || before.slice(first, body.start + 1) !== source.slice(first, body.start + 1)) return
  const end = body.end + offset
  if (end <= body.start + 1 || source.slice(end - 1) !== before.slice(body.end - 1)) return
  if (cursor !== undefined && (cursor <= body.start || cursor >= end)) return
  if (cursor !== undefined && !offset && before.slice(body.start, end) === source.slice(body.start, end)) return 0
  const result = parseFragment(source.slice(body.start, end), body.start, body.block, recover, scopes, cursor !== undefined)
  if (result) return { body, index, offset, end, ...result }
}

/** 输入已统一为 LF，保留 BOM。大纲不含块内声明，只需要更新结束位置之后的行列。 */
export function outlineShift(before: string, bodies: FunctionBody[], source: string,
  parsed?: { body: FunctionBody; close: Position; end: number }) {
  if (before.startsWith('\uFEFF') !== source.startsWith('\uFEFF')) return
  const bom = Number(before.startsWith('\uFEFF'))
  const old = before.slice(bom), text = source.slice(bom)
  const edit = parsed ?? parseBodyChange({ source: old, bodies }, text, false, false)
  if (!edit) return
  const { body, close, end } = edit
  // 大纲使用 UTF-16 列，词法器的列按码点计数。
  const column = (s: string, offset: number, line: number) =>
    offset - s.lastIndexOf('\n', offset - 1) - 1 + (line === 1 ? bom : 0)
  const col = column(old, body.end, body.endLine)
  return { line: body.endLine, col, lines: close.line - body.endLine, columns: column(text, end, close.line) - col }
}

/** 符号查询只借用未变的声明。仅补全和参数提示允许未写完的实参。 */
export function parseSymbolChange(before: string, bodies: FunctionBody[], source: string, cursor: number, completion: boolean) {
  const change = parseBodyChange({ source: before, bodies }, source, completion, true, cursor)
  if (!change || change.diags.some(d => d.severity === 'error')) return
  const { body, block, parser } = change
  const scopeRanges = parser.scopeRanges!
  const callRanges = parser.callRanges
  for (const range of scopeRanges.values()) {
    range.start += body.start
    range.end += body.start
  }
  for (const range of callRanges?.values() ?? []) {
    range.start += body.start
    range.end += body.start
    for (let i = 0; i < range.commas.length; i++) range.commas[i] += body.start
  }
  const bounds = { body, close: change.close, end: change.end }
  return { previous: body.block, block, scopeRanges, namePositions: parser.namePositions!, callRanges, bounds }
}

function parseFragment(text: string, start: number, position: Position, recover: boolean, scopes: boolean, symbols = false) {
  // 必须完整消费原来的两端括号，不能把注释、字符串或多余的语句误当成块边界。
  const lexer = new Lexer(text, position.line, position.col)
  const { tokens, diags } = lexer.tokenize(recover || scopes)
  const close = tokens[tokens.length - 2]
  if (diags.length || close?.kind !== 'op' || close.text !== '}' ||
      close.line !== tokens[tokens.length - 1].line || close.col + 1 !== tokens[tokens.length - 1].col) return
  const parser = new Parser(tokens, diags, recover && !symbols ? lexer.sourceText : undefined, recover)
  if (scopes) parser.scopeRanges = new Map()
  if (symbols) {
    parser.namePositions = new Map()
    parser.callRanges = new Map()
  }
  const block = parser.parseStandaloneBlock()
  if (!block) return
  // 块内词元从零计数，行列已经由词法器按原文件计算。只平移返回给编辑器的范围。
  for (const issue of diags) {
    const shift = <T extends { start: number; end: number }>(range: T) =>
      ({ ...range, start: range.start + start, end: range.end + start })
    if (issue.range) issue.range = shift(issue.range)
    if (issue.quickFix) issue.quickFix = shift(issue.quickFix)
    if (issue.repairAlternatives) issue.repairAlternatives = issue.repairAlternatives.map(shift)
  }
  return { block, close, parser, diags }
}

// 同一结束位置先放较小的范围，私有声明可和函数体共用右花括号。
function byEnd(a: ScopeEntry, b: ScopeEntry) {
  return a[1].end - b[1].end || b[1].start - a[1].start
}

function replaceScopes(snapshot: Snapshot, body: CachedBody, block: Block, fresh: Ranges, offset: number) {
  const ranges = snapshot.scopes!
  const ordered = snapshot.ordered ??= Array.from(ranges).sort(byEnd)
  let first = 0, high = ordered.length
  while (first < high) {
    const mid = (first + high) >>> 1
    if (ordered[mid][1].end <= body.start) first = mid + 1
    else high = mid
  }
  let after = first
  while (after < ordered.length) {
    const [node, span] = ordered[after]
    if (span.end > body.end || span.start < body.start) break
    ranges.delete(node)
    after++
  }
  if (offset) {
    for (let i = after; i < ordered.length; i++) {
      const span = ordered[i][1]
      if (span.start >= body.end) span.start += offset
      span.end += offset
    }
  }
  const entries: ScopeEntry[] = []
  for (const [node, span] of fresh) {
    const key = node === block ? body.block : node
    span.start += body.start
    span.end += body.start
    ranges.set(key, span)
    entries.push([key, span])
  }
  entries.sort(byEnd)
  if (entries.length === after - first) {
    for (let i = 0; i < entries.length; i++) ordered[first + i] = entries[i]
  } else snapshot.ordered = ordered.slice(0, first).concat(entries, ordered.slice(after))
}

// 恢复期间只复制通往错误块的声明。下次输入和撤销仍从最后一次有效解析开始。
function recoveryUnit(unit: CompilationUnit, body: CachedBody, block: Block): CompilationUnit | undefined {
  const i = body.statementIndex ??= unit.stmts.findIndex(s => s.kind === 'localFunc' && s.body === body.block)
  const fn = unit.stmts[i]
  if (fn?.kind === 'localFunc') {
    const stmts = unit.stmts.slice()
    stmts[i] = { ...fn, body: block }
    return { ...unit, stmts }
  }
  if (!body.memberAt) {
    for (const [index, decl] of unit.decls.entries()) {
      if (decl.kind !== 'class' && decl.kind !== 'struct') continue
      const at = decl.members.findIndex(m => (m.kind === 'method' || m.kind === 'ctor') && m.body === body.block)
      if (at < 0) continue
      body.memberAt = [index, at]
      break
    }
  }
  if (!body.memberAt) return
  const [index, at] = body.memberAt
  const owner = unit.decls[index]
  if (owner.kind !== 'class' && owner.kind !== 'struct') return
  const member = owner.members[at]
  if (member.kind !== 'method' && member.kind !== 'ctor') return
  const decls = unit.decls.slice()
  const members = owner.members.slice()
  members[at] = { ...member, body: block }
  decls[index] = { ...owner, members }
  return { ...unit, decls }
}

function updateBody(snapshot: Snapshot, source: string, recover: boolean): number | Syntax | undefined {
  const change = parseBodyChange(snapshot, source, recover, !!snapshot.scopes)
  if (!change) return change
  const { body, index, block, close, offset, end, parser, diags } = change
  const unit = snapshot.syntax.unit
  if (diags.length) {
    // 借用未移动的声明做名称检查。保留上次完整快照，修正或撤销后仍能增量解析。
    if (close.line !== body.endLine || (close.col !== body.endCol && body.end < snapshot.source.length &&
        snapshot.source[body.end] !== '\n')) return
    alignSyntax(unit)
    const temporary = recoveryUnit(unit, body, block)
    if (!temporary) return
    const start = body.start
    // 仅试改这次已经确认边界的块。触及外层花括号要回到完整的候选检查。
    const probe: RepairProbe = edit => {
      if (edit.start <= start || edit.end >= end) return
      const fragment = source.slice(start, edit.start) + edit.text + source.slice(edit.end, end)
      return parseFragment(fragment, start, block, true, false)?.diags
    }
    recoveries.set(temporary, { original: unit, previous: body.block, block, parsed: end - start, probe })
    return { unit: temporary, diags }
  }
  if (snapshot.scopes && parser.scopeRanges) {
    replaceScopes(snapshot, body, block, parser.scopeRanges, offset)
  }
  const lines = close.line - body.endLine, columns = close.col - body.endCol
  const movesCode = shiftFollowing(snapshot, index, offset, lines, columns)
  edits.set(unit, { revision: (edits.get(unit)?.revision ?? 0) + 1, start: body.start, block: body.block, previous: functions.get(body.block.stmts)!, offset, movesCode })
  body.block.stmts = block.stmts
  rememberBody(body)
  snapshot.source = source
  return end - body.start
}

export function createDependencyCache(maxFiles: number, quickFixes = false) {
  type Entry = { stat?: BigIntStats; source: string }
  const entries = new Map<string, Entry>()
  const maxSourceLength = 512 * 1024
  let sourceLength = 0
  const snapshots = new Map<string, Snapshot>()
  let snapshotLength = 0

  function parseCached(path: string, text: string, view: boolean, entry: boolean, visit?: SyntaxVisitor): Syntax {
    const cacheable = text.length <= maxSourceLength
    if (!cacheable && !visit) return parse(text, quickFixes, quickFixes)
    const elapsed = startTiming(entry ? 'entry-parse' : 'dependency-parse')
    const lexer = new Lexer(text)
    const source = lexer.sourceText
    const previous = cacheable ? snapshots.get(path) : undefined
    const oldLength = previous?.source.length ?? 0
    const changed = previous && (!visit || previous.scopes) ? updateBody(previous, source, quickFixes && entry && view) : undefined
    if (typeof changed === 'object') {
      snapshots.delete(path)
      snapshots.set(path, previous!)
      elapsed?.({ total: source.length, parsed: recoveredBody(changed.unit)!.parsed, incremental: true, recovered: true })
      return changed
    }
    let next: Snapshot
    if (previous && changed !== undefined) {
      next = previous
    } else {
      const bodies: FunctionBody[] = []
      const { tokens, diags } = lexer.tokenize(quickFixes, true)
      const scopes = visit ? new Map() : undefined
      const syntax = parseTokens(tokens, diags, quickFixes, quickFixes ? source : undefined, bodies, { scopeRanges: scopes })
      if (!cacheable || syntax.diags.length) {
        // 无法确定局部解析边界时保留上次完整快照。
        // 依赖文件即使有其他语法错误，也要隐藏已经解析完的私有声明。
        if (visit && (!entry || !syntax.diags.some(d => d.severity === 'error'))) visit(syntax.unit, scopes!)
        const result = !quickFixes && syntax.diags.some(d => d.range) ? parse(text) : syntax
        elapsed?.({ total: source.length, parsed: source.length, incremental: false })
        return result
      }
      next = { source, bodies, syntax, scopes }
      layouts.set(syntax.unit, {})
      for (const body of bodies) rememberBody(body)
    }
    snapshots.delete(path)
    snapshotLength -= oldLength
    for (const [file, snapshot] of snapshots) {
      if (snapshots.size < maxFiles && snapshotLength + source.length <= maxSourceLength) break
      snapshots.delete(file)
      snapshotLength -= snapshot.source.length
    }
    snapshots.set(path, next)
    snapshotLength += source.length
    if (!view) alignSyntax(next.syntax.unit)
    if (visit) visit(next.syntax.unit, next.scopes!)
    const result = view ? next.syntax : cloneSyntax(next.syntax)
    if (!view) layouts.set(result.unit, layouts.get(next.syntax.unit)!)
    elapsed?.({ total: source.length, parsed: changed ?? source.length, incremental: changed !== undefined })
    return result
  }

  function invalidate(path: string): void {
    const old = entries.get(path)
    if (old) {
      sourceLength -= old.source.length
      entries.delete(path)
    }
  }

  function retain(path: string, entry: Entry): void {
    invalidate(path)
    for (const [file, previous] of entries) {
      if (entries.size < maxFiles && sourceLength + entry.source.length <= maxSourceLength) break
      entries.delete(file)
      sourceLength -= previous.source.length
    }
    entries.set(path, entry)
    sourceLength += entry.source.length
  }

  function read(path: string, stat = statSync(path, { bigint: true })): { source: string; stat: BigIntStats } {
    const key = projectPathKey(path)
    const cached = entries.get(key)
    if (cached?.stat && sameSourceStat(cached.stat, stat)) {
      entries.delete(key)
      entries.set(key, cached)
      return { source: cached.source, stat }
    }
    const source = readFileSync(path, 'utf8')
    if (!stat.isFile() || stat.ino === 0n || source.length > maxSourceLength) return { source, stat }
    retain(key, { stat, source })
    return { source, stat }
  }

  return {
    read,
    // 目录通知可以先于时间戳变化。语法快照按实际文本比对，仍可用于局部重解析。
    invalidate: (path: string) => invalidate(projectPathKey(path)),
    // 试验修复候选，不能让未采用的替换改变下一次编辑的基准。
    syntaxChange(path: string, source: string): Diagnostic[] | undefined {
      const previous = snapshots.get(path)
      if (!previous) return
      const change = parseBodyChange(previous, source, true, false)
      return change === 0 ? [] : change?.diags
    },
    parseEntry: (path: string, text: string) => parseCached(path, text, false, true),
    parseDependency: (path: string, text: string) => parseCached(path, text, false, false),
    // 仅供隔离诊断借用。遍历其他函数体前必须 alignSyntax，不能向调用者返回借用的树。
    syntaxView: (path: string, text: string, entry: boolean, visit?: SyntaxVisitor) => parseCached(path, text, true, entry, visit),
  }
}
