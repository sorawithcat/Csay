// 轻量语义检查：找出「完全不存在」的名字引用。
// 不做类型分析，只查作用域里有没有这个名字——已能把拼错变量名、
// 调用不存在的函数这类问题在编辑期报出来。
import type { CompilationUnit, Decl, Expr, Stmt, Member, Param, TypeRef } from './ast.ts'
import type { Diagnostic } from './token.ts'
import { BUILTIN_FUNCTION_NAMES, BUILTIN_NAMES } from './stdlib.ts'
import { createNameMatcher, readDottedName } from './name-match.js'
import { PRIMITIVE_TYPES } from './parser.ts'
import { KEYWORDS } from './token.ts'
import { utf16Offset } from './text-position.ts'
import lexical from './lexical-rules.cjs'

type MemberExpr = Extract<Expr, { kind: 'member' }>
type NameCorrection = Pick<Diagnostic, 'hint' | 'range' | 'quickFix'>
const IDENTIFIER = new RegExp(`^${lexical.identifier}$`, 'u')

export type NameLookup = Iterable<string> & Pick<ReadonlySet<string>, 'has'>
type NameWriter = { add(name: string): void }

class NameScope implements NameLookup {
  private own = new Set<string>()
  readonly parent: NameLookup

  constructor(parent: NameLookup) {
    this.parent = parent
  }

  has(name: string): boolean {
    return this.own.has(name) || this.parent.has(name)
  }

  add(name: string): void {
    if (!this.parent.has(name)) this.own.add(name)
  }

  get revision(): number {
    return this.own.size + (this.parent instanceof NameScope ? this.parent.revision : 0)
  }

  localNames(): Iterable<string> {
    return this.own
  }

  *[Symbol.iterator](): IterableIterator<string> {
    yield* this.parent
    yield* this.own
  }
}

function nameLookup(names: Iterable<string>): NameLookup {
  if (names && typeof names === 'object' && 'has' in names && typeof names.has === 'function') return names as NameLookup
  return new Set(names)
}

interface NameSuggestions {
  functions: NameScope
  lines: string[]
  offsets: number[]
  names: WeakMap<NameLookup, RankedLookup>
  calls: WeakMap<NameLookup, RankedLookup>
}

interface RankedName { name: string; score: number }
interface RankedLookup {
  revision: number
  functionRevision: number
  searches: Map<string, RankedName[]>
}

interface Ctx {
  diags: Diagnostic[]
  reported: Set<string>
  suggestions?: NameSuggestions
}

function rankNames(resources: NameSuggestions, scope: NameLookup, name: string, call: boolean,
  matchCandidate: ReturnType<typeof createNameMatcher>): RankedName[] {
  const layer = scope instanceof NameScope ? scope : undefined
  const revision = layer?.revision ?? 0
  const functionRevision = call ? resources.functions.revision : 0
  const caches = call ? resources.calls : resources.names
  let cache = caches.get(scope)
  if (!cache || cache.revision !== revision || cache.functionRevision !== functionRevision) {
    cache = { revision, functionRevision, searches: new Map() }
    caches.set(scope, cache)
  }
  const cached = cache.searches.get(name)
  if (cached) return cached

  // 外层中的前三名足以与本层候选合并，同分时保留原来的名字顺序。
  const matches = layer ? rankNames(resources, layer.parent, name, call, matchCandidate).slice() : []
  const offer = (word: string): void => {
    const fit = matchCandidate(word)
    if (!fit) return
    const index = matches.findIndex(entry => fit.score < entry.score ||
      (fit.score === entry.score && word.localeCompare(entry.name, 'zh') < 0))
    if (index < 0) {
      if (matches.length < 3) matches.push({ name: word, score: fit.score })
    } else {
      matches.splice(index, 0, { name: word, score: fit.score })
      if (matches.length > 3) matches.pop()
    }
  }
  const seen = call && !layer && !(scope instanceof Set) ? new Set<string>() : undefined
  if (call && !layer) for (const word of BUILTIN_FUNCTION_NAMES) offer(word)
  for (const word of layer?.localNames() ?? scope) {
    if (call) {
      if (BUILTIN_FUNCTION_NAMES.has(word) || !resources.functions.has(word) || layer?.parent.has(word) || seen?.has(word)) continue
      seen?.add(word)
    }
    offer(word)
  }
  cache.searches.set(name, matches)
  return matches
}

function nameSuggestion(ctx: Ctx, scope: NameScope, name: string, line: number, col: number, call: boolean): NameCorrection {
  const resources = ctx.suggestions
  if (!resources) return {}
  const matches = rankNames(resources, scope, name, call, createNameMatcher(name))
  const best = matches[0]
  if (!best) return {}
  const likely = matches.filter((match) => match.score <= best.score + 3)
  const clearBest = likely.length === 1 || likely[1].score - best.score >= 2
  const hint = clearBest ? `是否想写「${best.name}」？` : `可能是${likely.map((item) => `「${item.name}」`).join('、')}`
  const row = resources.lines[line - 1]
  if (row === undefined) return { hint }
  const ch = utf16Offset(row, col - 1)
  if (row.slice(ch, ch + name.length) !== name) return { hint }
  const start = resources.offsets[line - 1] + ch
  const range = { start, end: start + name.length }
  return clearBest ? { hint, range, quickFix: { kind: 'replace', ...range, text: best.name } } : { hint, range }
}

function reportUnknownName(ctx: Ctx, name: string, line: number, col: number, correction: NameCorrection): void {
  const key = name + ':' + line + ':' + col
  if (ctx.reported.has(key)) return
  ctx.reported.add(key)
  ctx.diags.push({
    severity: 'error', line, col,
    message: `未定义的名字「${name}」`,
    hint: '检查拼写；如果是变量，先声明它；如果是函数，确认它在当前文件或 引 进来的文件里',
    ...correction,
  })
}

function err(ctx: Ctx, scope: NameScope, name: string, line: number, col: number, call = false): void {
  reportUnknownName(ctx, name, line, col, nameSuggestion(ctx, scope, name, line, col, call))
}

function checkMemberTarget(e: MemberExpr, scope: NameScope, ctx: Ctx, call = false): void {
  const resources = ctx.suggestions
  if (resources) {
    const members: MemberExpr[] = []
    let root: Expr = e
    while (root.kind === 'member') {
      members.unshift(root)
      root = root.target
    }
    if (root.kind === 'name' && !scope.has(root.name) && !BUILTIN_NAMES.has(root.name)) {
      const line = resources.lines[root.line - 1] ?? ''
      const ch = utf16Offset(line, root.col - 1)
      const expression = readDottedName(line.slice(ch))
      const parts = [root.name, ...members.map((member) => member.name)]
      const joined = parts.join('')
      const visible = call ? BUILTIN_FUNCTION_NAMES.has(joined) || (scope.has(joined) && resources.functions.has(joined)) : scope.has(joined)
      if (visible && !members.some((member) => member.nullSafe) && expression?.parts.length === parts.length &&
          parts.every((name, i) => name === expression.parts[i])) {
        const offset = resources.offsets[root.line - 1]
        const range = { start: offset + ch, end: offset + ch + expression.ends[parts.length - 1] }
        reportUnknownName(ctx, line.slice(ch, ch + expression.ends[parts.length - 1]), root.line, root.col, {
          hint: `名称可能被点号分开，是否想写「${joined}」？`,
          range,
          quickFix: { kind: 'replace', ...range, text: joined },
        })
      } else {
        reportUnknownName(ctx, root.name, root.line, root.col, { hint: '核对点号前的接收者名称，或检查这里是否多写了点号。' })
      }
      return
    }
  }
  // 成员名由语义检查处理，这里检查接收者是否可见。
  checkExpr(e.target, scope, ctx)
}

/**
 * 收集一段语句里声明的所有名字（函数级并集，不做块级区分）。
 */
export function collectNames(stmts: Stmt[], scope: NameWriter, functions?: NameWriter): void {
  for (const s of stmts) {
    switch (s.kind) {
      case 'var': scope.add(s.name); break
      case 'localFunc': scope.add(s.name); functions?.add(s.name); break
      case 'foreach': if (s.name) scope.add(s.name); break
      case 'block': collectNames(s.stmts, scope, functions); break
      case 'if':
        collectNames([s.then], scope, functions)
        if (s.els !== null) collectNames([s.els], scope, functions)
        break
      case 'while': case 'dowhile': case 'region': collectNames([s.body], scope, functions); break
      case 'using': collectNames([s.body], scope, functions); break
      case 'for': collectNames([s.body], scope, functions); break
      case 'try':
        collectNames([s.body], scope, functions)
        for (const c of s.catches) {
          scope.add(c.name)
          collectNames([c.body], scope, functions)
        }
        if (s.fin !== null) collectNames([s.fin], scope, functions)
        break
      case 'switch':
        for (const c of s.clauses) collectNames(c.stmts, scope, functions)
        break
      default: break
    }
  }
}

function checkExpr(e: Expr, scope: NameScope, ctx: Ctx): void {
  switch (e.kind) {
    case 'name':
      if (!scope.has(e.name) && !BUILTIN_NAMES.has(e.name)) err(ctx, scope, e.name, e.line, e.col)
      return
    case 'binary':
      checkExpr(e.left, scope, ctx)
      if (e.op !== '是') checkExpr(e.right, scope, ctx)
      return
    case 'unary': case 'postfix':
      checkExpr(e.operand, scope, ctx); return
    case 'assign': {
      const target = e.target
      if (e.op === '=' && target.kind === 'name' && !scope.has(target.name) && !BUILTIN_NAMES.has(target.name)) {
        for (const type of PRIMITIVE_TYPES) {
          if (type === '无' || !target.name.startsWith(type)) continue
          const name = target.name.slice(type.length)
          if (!IDENTIFIER.test(name) || KEYWORDS.has(name) || scope.has(name)) continue
          const row = ctx.suggestions?.lines[target.line - 1]
          const column = row === undefined ? -1 : utf16Offset(row, target.col - 1)
          const start = ctx.suggestions ? ctx.suggestions.offsets[target.line - 1] + column : -1
          const end = start + target.name.length
          reportUnknownName(ctx, target.name, target.line, target.col, {
            hint: `如果要声明变量，类型「${type}」和变量名「${name}」之间需要空格`,
            ...(row?.slice(column, column + target.name.length) === target.name ? {
              range: { start, end }, quickFix: { kind: 'insert', start: start + type.length, end: start + type.length, text: ' ' },
            } : {}),
          })
          checkExpr(e.value, scope, ctx)
          return
        }
      }
      checkExpr(target, scope, ctx)
      checkExpr(e.value, scope, ctx)
      return
    }
    case 'cond':
      checkExpr(e.cond, scope, ctx); checkExpr(e.then, scope, ctx); checkExpr(e.else, scope, ctx); return
    case 'call':
      if (e.callee.kind === 'name') {
        if (!scope.has(e.callee.name) && !BUILTIN_NAMES.has(e.callee.name)) {
          err(ctx, scope, e.callee.name, e.callee.line, e.callee.col, true)
        }
      } else if (e.callee.kind === 'member') {
        checkMemberTarget(e.callee, scope, ctx, true)
      } else {
        checkExpr(e.callee, scope, ctx)
      }
      for (const a of e.args) checkExpr(a, scope, ctx)
      return
    case 'named': checkExpr(e.value, scope, ctx); return
    case 'byref': checkExpr(e.expr, scope, ctx); return
    case 'member':
      checkMemberTarget(e, scope, ctx); return
    case 'index':
      checkExpr(e.target, scope, ctx); checkExpr(e.index, scope, ctx); return
    case 'copy':
      checkExpr(e.target, scope, ctx)
      for (const init of e.inits) checkExpr(init.value, scope, ctx)
      return
    case 'new':
      for (const a of e.args) checkExpr(a, scope, ctx)
      return
    case 'array':
      for (const el of e.elems) checkExpr(el, scope, ctx)
      return
    case 'lambda': {
      const inner = new NameScope(scope)
      for (const p of e.params) inner.add(p.name)
      if (e.body.kind === 'block') {
        collectNames(e.body.stmts, inner, ctx.suggestions?.functions)
        checkStmts(e.body.stmts, inner, ctx)
      } else {
        checkExpr(e.body, inner, ctx)
      }
      return
    }
    case 'paren':
      checkExpr(e.expr, scope, ctx); return
    case 'string':
      for (const seg of e.segs) {
        if (seg.kind === 'expr') checkExpr(seg.expr, scope, ctx)
      }
      return
    default: return
  }
}

function checkStmts(stmts: Stmt[], scope: NameScope, ctx: Ctx): void {
  for (const s of stmts) checkStmt(s, scope, ctx)
}

function checkStmt(s: Stmt, scope: NameScope, ctx: Ctx): void {
  switch (s.kind) {
    case 'var':
      if (s.init !== null) checkExpr(s.init, scope, ctx)
      scope.add(s.name)
      return
    case 'expr': checkExpr(s.expr, scope, ctx); return
    case 'return':
      if (s.value !== null) checkExpr(s.value, scope, ctx)
      return
    case 'if':
      checkExpr(s.cond, scope, ctx); checkStmt(s.then, scope, ctx)
      if (s.els !== null) checkStmt(s.els, scope, ctx)
      return
    case 'while': checkExpr(s.cond, scope, ctx); checkStmt(s.body, scope, ctx); return
    case 'dowhile': checkStmt(s.body, scope, ctx); checkExpr(s.cond, scope, ctx); return
    case 'for':
      if (s.init !== null) checkStmt(s.init, scope, ctx)
      if (s.cond !== null) checkExpr(s.cond, scope, ctx)
      for (const st of s.step) checkExpr(st, scope, ctx)
      checkStmt(s.body, scope, ctx)
      return
    case 'foreach':
      checkExpr(s.iter, scope, ctx)
      scope.add(s.name)
      checkStmt(s.body, scope, ctx)
      return
    case 'switch': {
      checkExpr(s.subject, scope, ctx)
      for (const c of s.clauses) {
        if (c.label !== null) checkExpr(c.label, scope, ctx)
        checkStmts(c.stmts, scope, ctx)
      }
      return
    }
    case 'throw': checkExpr(s.value, scope, ctx); return
    case 'try':
      checkStmt(s.body, scope, ctx)
      for (const c of s.catches) {
        scope.add(c.name)
        checkStmt(c.body, scope, ctx)
      }
      if (s.fin !== null) checkStmt(s.fin, scope, ctx)
      return
    case 'block': checkStmts(s.stmts, scope, ctx); return
    case 'region': checkStmt(s.body, scope, ctx); return
    case 'using': checkExpr(s.target, scope, ctx); checkStmt(s.body, scope, ctx); return
    case 'localFunc':
      scope.add(s.name)
      for (const p of s.params) scope.add(p.name)
      if (s.body.kind === 'block') collectNames(s.body.stmts, scope, ctx.suggestions?.functions)
      checkStmt(s.body, scope, ctx)
      return
    default: return
  }
}

function checkMember(m: Member, outerScope: NameScope, ctx: Ctx): void {
  const locals = new NameScope(outerScope)
  switch (m.kind) {
    case 'field':
      if (m.init !== null) checkExpr(m.init, locals, ctx)
      locals.add(m.name)
      return
    case 'method': case 'ctor': {
      for (const p of m.params) locals.add(p.name)
      if (m.body === null) return
      if (m.body.kind === 'block') collectNames(m.body.stmts, locals, ctx.suggestions?.functions)
      checkStmt(m.body, locals, ctx)
      return
    }
    case 'prop':
      for (const a of m.accessors) checkStmt(a.body, locals, ctx)
      locals.add(m.name)
      return
    default: return
  }
}

function checkDecl(
  d: Decl,
  ctx: Ctx,
  classMembers: Map<string, Set<string>>,
  classBases: Map<string, string>,
  outerScope: NameScope,
): void {
  switch (d.kind) {
    case 'class': case 'struct': {
      // 类成员互相可见：先把所有成员名（含继承链）和顶层名字收集起来，再逐个检查
      const members = new NameScope(outerScope)
      const addBase = (name: string): void => {
        for (const m of classMembers.get(name) ?? []) members.add(m)
        const base = classBases.get(name)
        if (base !== undefined) addBase(base)
      }
      for (const b of d.bases) if (b.kind === 'named') addBase(b.name)
      for (const m of d.members) {
        if (m.kind === 'field' || m.kind === 'prop' || m.kind === 'method' || m.kind === 'ctor') {
          members.add(m.name)
        }
        if (m.kind === 'method') ctx.suggestions?.functions.add(m.name)
      }
      for (const m of d.members) checkMember(m, members, ctx)
      return
    }
    case 'interface':
      // 接口成员没有方法体，无需检查
      return
    case 'enum':
      for (const item of d.items) {
        if (item.value !== null) checkExpr(item.value, outerScope, ctx)
      }
      return
    case 'namespace':
      for (const inner of d.decls) checkDecl(inner, ctx, classMembers, classBases, outerScope)
      return
    default: return
  }
}

export function checkNames(unit: CompilationUnit, extraNames: Iterable<string> = [], source?: string, functions: Iterable<string> = []): Diagnostic[] {
  const ctx: Ctx = { diags: [], reported: new Set() }
  if (source !== undefined) {
    const lines = source.replace(/\r\n?/g, '\n').replace(/^\uFEFF/, '').split('\n')
    let offset = 0
    const offsets = lines.map((line) => {
      const start = offset
      offset += line.length + 1
      return start
    })
    ctx.suggestions = { lines, offsets, functions: new NameScope(nameLookup(functions)), names: new WeakMap(), calls: new WeakMap() }
  }
  const topScope = new NameScope(nameLookup(extraNames))

  const addGlobals = (decls: Decl[]): void => {
    for (const d of decls) {
      if (d.kind === 'namespace') {
        for (const part of d.name.split('.')) topScope.add(part)
        addGlobals(d.decls)
      } else if (d.kind === 'class' || d.kind === 'struct' || d.kind === 'interface' || d.kind === 'enum' || d.kind === 'delegate') topScope.add(d.name)
    }
  }
  addGlobals(unit.decls)

  collectNames(unit.stmts, topScope, ctx.suggestions?.functions)
  checkStmts(unit.stmts, topScope, ctx)

  const classMembers = new Map<string, Set<string>>()
  const classBases = new Map<string, string>()
  const walk = (decls: Decl[]): void => {
    for (const d of decls) {
      if (d.kind === 'namespace') walk(d.decls)
      else if (d.kind === 'class' || d.kind === 'struct') {
        classMembers.set(d.name, new Set(d.members.flatMap((m) =>
          m.kind === 'field' || m.kind === 'prop' || m.kind === 'method' || m.kind === 'ctor' ? [m.name] : [])))
        const base = d.bases.find((b) => b.kind === 'named')
        if (base !== undefined && base.kind === 'named') classBases.set(d.name, base.name)
      }
    }
  }
  walk(unit.decls)
  for (const d of unit.decls) checkDecl(d, ctx, classMembers, classBases, topScope)

  return ctx.diags
}

/** 跨文件私有类型检查：这里只确认没有引用别的文件声明的私有类型。 */
export function checkTypeVisibility(unit: CompilationUnit, hidden: Pick<ReadonlySet<string>, 'has'>): Diagnostic[] {
  const diags: Diagnostic[] = []
  const reported = new Set<string>()
  const type = (t: TypeRef | null | undefined): void => {
    if (t === null || t === undefined) return
    if (t.kind === 'array') {
      type(t.elem)
      return
    }
    if (hidden.has(t.name)) {
      const key = `${t.name}:${t.line}:${t.col}`
      if (!reported.has(key)) {
        reported.add(key)
        diags.push({
          severity: 'error', line: t.line, col: t.col,
          message: `类型「${t.name}」是另一个文件的私有类型`,
          hint: '把它改成 公开，或者只在声明它的文件里使用',
        })
      }
    }
    t.typeArgs.forEach(type)
  }
  const params = (list: Param[]): void => list.forEach((p) => type(p.type))
  const stmt = (s: Stmt): void => {
    switch (s.kind) {
      case 'block': s.stmts.forEach(stmt); return
      case 'var': type(s.type); if (s.init !== null) expr(s.init); return
      case 'expr': expr(s.expr); return
      case 'if': expr(s.cond); stmt(s.then); if (s.els !== null) stmt(s.els); return
      case 'while': expr(s.cond); stmt(s.body); return
      case 'dowhile': stmt(s.body); expr(s.cond); return
      case 'for':
        if (s.init !== null) stmt(s.init)
        if (s.cond !== null) expr(s.cond)
        s.step.forEach(expr); stmt(s.body); return
      case 'foreach':
        type(s.elemType); expr(s.iter); stmt(s.body); return
      case 'switch':
        expr(s.subject)
        for (const c of s.clauses) {
          if (c.label !== null) expr(c.label)
          c.stmts.forEach(stmt)
        }
        return
      case 'return': if (s.value !== null) expr(s.value); return
      case 'throw': expr(s.value); return
      case 'try':
        stmt(s.body)
        for (const c of s.catches) { type(c.type); stmt(c.body); if (c.filter) expr(c.filter) }
        if (s.fin !== null) stmt(s.fin)
        return
      case 'region': stmt(s.body); return
      case 'using': expr(s.target); stmt(s.body); return
      case 'localFunc': type(s.ret); params(s.params); stmt(s.body); return
      default: return
    }
  }
  const expr = (e: Expr): void => {
    switch (e.kind) {
      case 'string': e.segs.forEach((s) => { if (s.kind === 'expr') expr(s.expr) }); return
      case 'binary': expr(e.left); if (e.op !== '是') expr(e.right); return
      case 'unary': case 'postfix': expr(e.operand); return
      case 'assign': expr(e.target); expr(e.value); return
      case 'cond': expr(e.cond); expr(e.then); expr(e.else); return
      case 'call': expr(e.callee); e.args.forEach(expr); return
      case 'named': expr(e.value); return
      case 'byref': expr(e.expr); return
      case 'member': expr(e.target); return
      case 'index': expr(e.target); expr(e.index); return
      case 'copy': expr(e.target); e.inits.forEach((x) => expr(x.value)); return
      case 'new': type(e.type); e.args.forEach(expr); return
      case 'cast': type(e.type); expr(e.expr); return
      case 'array': e.elems.forEach(expr); return
      case 'paren': expr(e.expr); return
      case 'lambda':
        params(e.params)
        if (e.body.kind === 'block') stmt(e.body)
        else expr(e.body)
        return
      default: return
    }
  }
  const member = (m: Member): void => {
    switch (m.kind) {
      case 'field': type(m.type); if (m.init !== null) expr(m.init); return
      case 'method': type(m.ret); params(m.params); if (m.body !== null) stmt(m.body); if (m.exprBody) expr(m.exprBody); return
      case 'ctor': params(m.params); if (m.baseArgs !== null) m.baseArgs.forEach(expr); stmt(m.body); if (m.exprBody) expr(m.exprBody); return
      case 'prop':
        type(m.type)
        for (const a of m.accessors) stmt(a.body)
        if (m.exprBody) expr(m.exprBody)
        return
      case 'ifaceMethod': type(m.ret); params(m.params); return
      case 'ifaceProp': type(m.type); return
    }
  }
  const decl = (d: Decl): void => {
    switch (d.kind) {
      case 'namespace': d.decls.forEach(decl); return
      case 'class': case 'struct': case 'interface':
        d.bases.forEach(type); d.members.forEach(member); return
      case 'enum': return
      case 'delegate': params(d.params); type(d.ret); return
    }
  }
  unit.stmts.forEach(stmt)
  unit.decls.forEach(decl)
  return diags
}
