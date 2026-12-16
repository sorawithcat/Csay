// 轻量类型检查：只做能确定的成员、方法和参数数量检查。
// 名称是否存在由 checker.ts 负责；这里不重复报未定义名字。
import { lambdaReferences } from './ast.ts'
import { arithmeticResult, integerLiteralType, isInteger, signedMinimum } from './numeric-types.ts'
export { arithmeticResult } from './numeric-types.ts'
import type { BoundMember, CompilationUnit, Decl, Expr, Stmt, Member, Modifier, Param, TypeRef } from './ast.ts'
import { arrangeArguments } from './arguments.ts'
import { checkLabels } from './selection.ts'
import type { AnalysisPass } from './analysis-cache.ts'
import { type SourceRows, utf16Offset } from './text-position.ts'
import { correctionMatcher, offerName, suggestName, type RankedName } from './name-suggestions.ts'
import { typeKey as typeRefLabel } from './generic-infer.ts'
import { BUILTIN_NAMES, LIST_QUERIES, TEXT_QUERIES, arrayOf, arrayElement, isArrayType, isBoxedContainer, containerShape, isMapValue, iterationSource } from './stdlib.ts'
import { collectRegionEffects } from './region-effects.ts'
import { builtinCallable, callableSignatureKey, callableTypeError } from './callable-types.ts'
import { ScopedBindings } from './scoped-bindings.ts'
import lexical from './lexical-rules.cjs'
import type { Diagnostic } from './token.ts'
import type { ProjectUnityAliases, UnityAliasMember } from './unity-aliases.ts'
import { UNITY_PRELUDE_TYPES } from './unity-prelude.ts'

type Ty = string

interface MemberAccess {
  genericName?: string
  access?: '私有' | '保护'
  declaringType?: string
}

interface MemberSig extends MemberAccess {
  interfaceOverload?: number
  modifiers?: Modifier[]
  boundMember?: BoundMember
  declaredType?: TypeRef
  kind: 'field' | 'prop' | 'method'
  type: Ty
  params: Ty[]
  minArgs: number
  maxArgs: number
  isStatic: boolean
  isConst?: boolean
  isReadonly?: boolean
  writeOnly?: boolean
  paramNames?: string[]
  defaults?: (Expr | null)[]
  modes?: ('ref' | 'out' | null)[]
  unityAlias?: UnityAliasMember
}

interface Shape {
  modifiers?: Modifier[]
  kind: 'class' | 'struct' | 'interface' | 'enum' | 'delegate'
  name: string
  qualified?: string
  alternative?: string
  bases: string[]
  fields: Map<string, MemberSig>
  methods: Map<string, MemberSig>
  /** 同名方法的重载列表；methods 保存第一个以便成员访问。 */
  methodOverloads: Map<string, MemberSig[]>
  props: Map<string, MemberSig>
  enumItems: Set<string>
  /** 仅委托：返回类型和参数类型 */
  delegateRet?: Ty
  delegateParams?: Ty[]
  delegateParamNames?: string[]
  delegateLabel?: string
  /** 仅类/结构：构造器参数 */
  ctors?: (MemberAccess & OverloadLike & { genericParams?: Param[] })[]
  typeParams?: string[]
  typeConstraints?: Record<string, TypeRef[]>
  baseRefs?: TypeRef[]
  template?: Extract<Decl, { kind: 'class' | 'struct' | 'interface' }>
  origin?: Shape
  populate?: (shapes: ShapeIndex) => void
}

// 仅在访问具体类型的成员时展开签名。递归字段可以指回已经登记的类型。
class ShapeIndex extends Map<string, Shape> {
  // 具体类型由声明和实参确定，不引入可见声明，也不改变增量分析记录的声明数量。
  instances?: Map<string, Shape>

  override get(name: string): Shape | undefined {
    const shape = super.get(name) ?? this.instances?.get(name)
    if (shape?.populate) {
      const populate = shape.populate
      shape.populate = undefined
      populate(this)
    }
    return shape
  }
}

interface FnSig {
  declaration?: Extract<Stmt, { kind: 'localFunc' }>
  params: Ty[]
  paramNames: string[]
  defaults: (Expr | null)[]
  modes: ('ref' | 'out' | null)[]
  minArgs: number
  maxArgs: number
  ret: Ty
}

interface Ctx {
  prelude?: boolean
  annotate: boolean
  linkFunction?: FunctionLinker
  linkType?: TypeLinker
  readonlyAliases?: WeakSet<Expr>
  literalContainers?: WeakMap<Expr, Ty>
  branchTypes?: WeakMap<Expr, Ty | null>
  analysis?: AnalysisPass
  diags: Diagnostic[]
  reported: Set<string>
  unity: boolean
  shapes: ShapeIndex
  namespaces?: ReadonlySet<string>
  funcs: Map<string, FnSig[]>
  fileFuncs?: ReadonlyMap<string, FnSig[]>
  sharedFuncs?: ReadonlyMap<string, FnSig[]>
  thisType: Ty | null
  owner?: Shape
  memberScope?: ScopedBindings<Ty>
  setterType?: Ty | null
  retType: Ty | null
  canAwait: boolean
  rows?: SourceRows
  nameFixes?: Map<string, Diagnostic>
  /** 当前控制流中确定为 空 的局部变量。 */
  nullVars: Set<string>
  /** 当前方法内确定为 空 的 自.字段。 */
  nullFields: Set<string>
  /** 实参推断期间会影响后续推断的控制流或签名变化。 */
  inferenceRevision: number
  /** 当前文件顶层函数是否可能返回 空。 */
  flowNames?: ReadonlyMap<string, string>
  nullReturns: Map<string, boolean>
  /** 顶层函数被调用时传入 空 的参数下标。 */
  nullParams: ReadonlyMap<string, ReadonlySet<number>>
  /** 当前 区域 块内声明的引用变量。 */
  regionDepth: number
  regionVars: Set<string>
  regionEffects: () => Map<string, Set<number>>
  /** 当前 Lambda 块体的返回值类型；为 null 表示不在 Lambda 块体内。 */
  lambdaReturn: { type: Ty | null; bareAt?: { line: number; col: number } } | null
  /** 循环/切换的跳出状态，用于合并循环结束后的空值状态。 */
  breakStack: { loop: boolean; states: Set<string>[] }[]
  finallyBase?: number
}

function awaitEdit(ctx: Ctx, expr?: Expr): Pick<Diagnostic, 'range' | 'quickFix'> | undefined {
  if (!ctx.canAwait || ctx.regionDepth || !expr || !ctx.rows) return
  let root = expr
  while (root.kind === 'call' || root.kind === 'member' || root.kind === 'index') {
    root = root.kind === 'call' ? root.callee : root.target
  }
  const name = root.kind === 'name' ? root.name : root.kind === 'this' ? '自' : undefined
  if (!name) return
  const row = ctx.rows.at(root.line)
  if (!row) return
  const column = utf16Offset(row.text, root.col - 1)
  if (!row.text.startsWith(name, column)) return
  const start = row.offset + column
  return { range: { start, end: start + name.length }, quickFix: { kind: 'insert', start, end: start, text: '等待 ' } }
}

function swapRangeEdit(ctx: Ctx, line: number, col: number): Pick<Diagnostic, 'range' | 'quickFix'> | undefined {
  const row = ctx.rows?.at(line)
  if (!row) return
  const column = utf16Offset(row.text, col - 1)
  // 只交换同一行的两个字面量，保留输入法标点和空格，不移动注释。
  const match = /^([+＋－-]?[0-9０-９]+)(\s*[.．]{2}\s*)([+＋－-]?[0-9０-９]+)(?=\s*[,，、:：])/.exec(row.text.slice(column))
  if (!match) return
  const start = row.offset + column, end = start + match[0].length
  return { range: { start, end }, quickFix: { kind: 'replace', start, end, text: match[3] + match[2] + match[1] } }
}

function err(ctx: Ctx, message: string, line: number, col: number, hint?: string, edit?: Pick<Diagnostic, 'range' | 'quickFix'>): void {
  const key = line + ':' + col + ':' + message
  if (ctx.reported.has(key)) return
  ctx.reported.add(key)
  ctx.diags.push({ severity: 'error', line, col, message, hint, ...edit })
}

function warn(ctx: Ctx, message: string, line: number, col: number, hint?: string, edit?: Pick<Diagnostic, 'range' | 'quickFix'>): void {
  const key = 'warning:' + line + ':' + col + ':' + message
  if (ctx.reported.has(key)) return
  ctx.reported.add(key)
  ctx.diags.push({ severity: 'warning', line, col, message, hint, ...edit })
}

function isRegionValue(e: Expr, ctx: Ctx): boolean {
  if (e.kind === 'new' || e.kind === 'array') return true
  if (e.kind === 'name') return ctx.regionVars.has(e.name)
  if (e.kind === 'paren') return isRegionValue(e.expr, ctx)
  if (e.kind === 'cast') return isRegionValue(e.expr, ctx)
  return false
}

function isRegionType(t: Ty | undefined): boolean {
  return t !== undefined && (t.startsWith('类:') || t.startsWith('接口:') || t.startsWith('列表:') || t.startsWith('表:') || t.startsWith('委托:') || t.endsWith('[]'))
}

function restoreRegionVars(ctx: Ctx, before: Set<string>): void {
  for (const n of [...ctx.regionVars]) if (!before.has(n)) ctx.regionVars.delete(n)
}

function unwrapNamed(e: Expr): Expr {
  return e.kind === 'named' ? e.value : e
}

function checkRegionCall(e: Extract<Expr, { kind: 'call' }>, ctx: Ctx, env: ScopedBindings<Ty>): void {
  if (ctx.regionDepth === 0) return
  if (e.callee.kind === 'name' && functionSignatures(ctx, e.callee.name) && !BUILTIN_NAMES.has(e.callee.name)) {
    const effects = ctx.regionEffects().get(e.callee.name)
    ctx.analysis?.readRegion(e.callee.name, effects)
    for (const [i, arg] of e.args.entries()) {
      const a = unwrapNamed(arg)
      if (effects !== undefined && !effects.has(i)) continue
      if (isRegionValue(a, ctx)) {
        warn(ctx, `区域对象传给了函数「${e.callee.name}」`, a.line, a.col, '函数可能把它保存到区域外；需要长期保存时先复制')
      }
    }
    return
  }
  if (e.callee.kind === 'name' && (env.get(e.callee.name) ?? '').startsWith('委托:')) {
    for (const arg of e.args) {
      const a = unwrapNamed(arg)
      if (isRegionValue(a, ctx)) {
        warn(ctx, `区域对象传给了委托「${e.callee.name}」`, a.line, a.col, '委托可能在区域结束后才执行，并保存这个对象')
        return
      }
    }
    return
  }
  if (e.callee.kind !== 'member') return
  const method = e.callee.name
  const argIndex = method === '设置' || method === '插入' ? 1 : 0
  const containerMethods = new Set(['添加', '追加', '插入', '入队', '入栈', '设置'])
  if (containerMethods.has(method)) {
    if (isRegionValue(e.callee.target, ctx)) return
    const arg = e.args[argIndex]
    if (arg === undefined) return
    const a = unwrapNamed(arg)
    if (isRegionValue(a, ctx)) {
      warn(ctx, `区域对象可能被保存到容器（${method}）`, a.line, a.col, '区域结束时容器仍会指向已回收的内存')
    }
    return
  }
  if (isRegionValue(e.callee.target, ctx)) return
  const effects = ctx.regionEffects().get(method)
  ctx.analysis?.readRegion(method, effects)
  for (const [i, arg] of e.args.entries()) {
    const a = unwrapNamed(arg)
    if (effects !== undefined && !effects.has(i)) continue
    if (isRegionValue(a, ctx)) {
      warn(ctx, `区域对象传给了方法「${method}」`, a.line, a.col, '方法可能把它保存到区域外')
      return
    }
  }
}

function checkRegionCtor(name: string, args: Expr[], ctx: Ctx): void {
  if (ctx.regionDepth === 0) return
  const effects = ctx.regionEffects().get(`构造:${name}`)
  ctx.analysis?.readRegion(`构造:${name}`, effects)
  for (const [i, arg] of args.entries()) {
    const a = unwrapNamed(arg)
    if (effects !== undefined && !effects.has(i)) continue
    if (isRegionValue(a, ctx)) {
      warn(ctx, `区域对象传给了构造器「${name}」`, a.line, a.col, '构造器可能把它保存到区域外')
    }
  }
}

function isNullTracked(t: Ty | null | undefined): boolean {
  return t !== undefined && t !== null && (t.startsWith('类:') || t.startsWith('接口:') || t.startsWith('委托:') || t.startsWith('可空:'))
}

function withNullScope<T>(ctx: Ctx, fn: () => T): T {
  const old = ctx.nullVars
  const oldFields = ctx.nullFields
  const oldBreaks = ctx.breakStack
  const oldFinally = ctx.finallyBase
  ctx.finallyBase = undefined
  ctx.nullVars = new Set()
  ctx.nullFields = new Set()
  ctx.breakStack = []
  try {
    return fn()
  } finally {
    ctx.nullVars = old
    ctx.nullFields = oldFields
    ctx.breakStack = oldBreaks
    ctx.finallyBase = oldFinally
  }
}

function mergeNullStates(a: Set<string>, b: Set<string>): Set<string> {
  return new Set([...a].filter((x) => b.has(x)))
}

function nullReturnDependencies(e: Expr, onCall: (name: string) => void): boolean {
  if (e.kind === 'null') return true
  if (e.kind === 'paren' || e.kind === 'cast') return nullReturnDependencies(e.expr, onCall)
  if (e.kind === 'cond') return nullReturnDependencies(e.then, onCall) || nullReturnDependencies(e.else, onCall)
  if (e.kind === 'call' && (e.callee.kind === 'name' || e.callee.kind === 'member')) {
    onCall(e.callee.kind === 'member' ? '方法:' + e.callee.name : e.callee.name)
  }
  return false
}

function visitReturns(s: Stmt, fn: (value: Expr | null) => void): void {
  switch (s.kind) {
    case 'block':
      for (const x of s.stmts) visitReturns(x, fn)
      return
    case 'return':
      fn(s.value)
      return
    case 'if':
      visitReturns(s.then, fn)
      if (s.els !== null) visitReturns(s.els, fn)
      return
    case 'while':
    case 'dowhile':
      visitReturns(s.body, fn)
      return
    case 'for':
      visitReturns(s.body, fn)
      return
    case 'foreach':
      visitReturns(s.body, fn)
      return
    case 'switch':
      for (const c of s.clauses) for (const x of c.stmts) visitReturns(x, fn)
      return
    case 'try':
      visitReturns(s.body, fn)
      for (const c of s.catches) visitReturns(c.body, fn)
      if (s.fin !== null) visitReturns(s.fin, fn)
      return
    case 'region':
      visitReturns(s.body, fn)
      return
    case 'using':
      visitReturns(s.body, fn)
      return
    default:
      return
  }
}

export function updateFlowFacts(unit: CompilationUnit, analysis: AnalysisPass) {
  collectNullArgs(unit, analysis)
  collectNullReturns(unit, analysis)
}

type FlowNames = WeakMap<Stmt | Decl, Map<string, string>>

function collectNullReturns(unit: CompilationUnit, analysis?: AnalysisPass, scopes?: FlowNames): Map<string, boolean> {
  const funcs = unit.stmts.filter((s): s is Extract<Stmt, { kind: 'localFunc' }> => s.kind === 'localFunc')
  type Definition = { name: string; body: Stmt; scope?: Map<string, string> }
  const methods: Definition[] = []
  const collectMethods = (decls: Decl[]): void => {
    for (const d of decls) {
      if (d.kind === 'namespace') {
        collectMethods(d.decls)
      } else if (d.kind === 'class' || d.kind === 'struct') {
        for (const m of d.members) {
          if (m.kind === 'method' && m.body !== null) methods.push({ name: m.name, body: m.body, scope: scopes?.get(d) })
        }
      }
    }
  }
  collectMethods(unit.decls)
  const defs: Definition[] = [
    ...funcs.map(f => {
      const scope = scopes?.get(f)
      return { name: scope?.get(f.name) ?? f.name, body: f.body, scope }
    }),
    ...methods,
  ]
  const known = new Map<string, boolean>(defs.map((f) => [f.name, false]))
  const callers = new Map<string, Set<string>>()
  const nullable: string[] = []
  const mark = (name: string): void => {
    if (known.get(name) === true) return
    known.set(name, true)
    nullable.push(name)
  }
  for (const f of defs) {
    if (known.get(f.name) === true) continue
    const onCall = (source: string): void => {
      const callee = source.startsWith('方法:') ? source.slice(3) : f.scope?.get(source) ?? source
      if (!known.has(callee)) return
      const names = callers.get(callee)
      if (names) names.add(f.name)
      else callers.set(callee, new Set([f.name]))
    }
    if (analysis) {
      const facts = analysis.returns(f.body, () => {
        const calls: string[] = []
        let nullable = false
        visitReturns(f.body, value => {
          nullable ||= value === null || nullReturnDependencies(value, name => calls.push(name))
        })
        return { nullable, calls }
      })
      if (facts.nullable) mark(f.name)
      else for (const name of facts.calls) onCall(name)
    } else {
      visitReturns(f.body, value => {
        if (!known.get(f.name) && (value === null || nullReturnDependencies(value, onCall))) mark(f.name)
      })
    }
  }
  for (let i = 0; i < nullable.length; i++) {
    for (const caller of callers.get(nullable[i]) ?? []) mark(caller)
  }
  return known
}

function walkExprs(e: Expr, fn: (e: Expr) => void): void {
  fn(e)
  switch (e.kind) {
    case 'string':
      for (const s of e.segs) if (s.kind === 'expr') walkExprs(s.expr, fn)
      return
    case 'binary':
      walkExprs(e.left, fn)
      if (e.op !== '是') walkExprs(e.right, fn)
      return
    case 'unary':
    case 'postfix':
      walkExprs(e.operand, fn)
      return
    case 'assign':
      walkExprs(e.target, fn)
      walkExprs(e.value, fn)
      return
    case 'cond':
      walkExprs(e.cond, fn)
      walkExprs(e.then, fn)
      walkExprs(e.else, fn)
      return
    case 'call':
      walkExprs(e.callee, fn)
      for (const a of e.args) walkExprs(a, fn)
      return
    case 'named':
      walkExprs(e.value, fn)
      return
    case 'byref':
      walkExprs(e.expr, fn)
      return
    case 'member':
      walkExprs(e.target, fn)
      return
    case 'index':
      walkExprs(e.target, fn)
      walkExprs(e.index, fn)
      return
    case 'copy':
      walkExprs(e.target, fn)
      for (const i of e.inits) walkExprs(i.value, fn)
      return
    case 'new':
      for (const a of e.args) walkExprs(a, fn)
      for (const i of e.inits ?? []) walkExprs(i.value, fn)
      return
    case 'cast':
      walkExprs(e.expr, fn)
      return
    case 'array':
      for (const a of e.elems) walkExprs(a, fn)
      return
    case 'paren':
      walkExprs(e.expr, fn)
      return
    case 'lambda':
      for (const p of e.params) if (p.def !== null) walkExprs(p.def, fn)
      if (e.body.kind === 'block') walkStmtExprs(e.body, fn)
      else walkExprs(e.body, fn)
      return
    default:
      return
  }
}

function walkStmtExprs(s: Stmt, fn: (e: Expr) => void): void {
  switch (s.kind) {
    case 'block':
      for (const x of s.stmts) walkStmtExprs(x, fn)
      return
    case 'var':
      if (s.init !== null) walkExprs(s.init, fn)
      return
    case 'expr':
      walkExprs(s.expr, fn)
      return
    case 'if':
      walkExprs(s.cond, fn)
      walkStmtExprs(s.then, fn)
      if (s.els !== null) walkStmtExprs(s.els, fn)
      return
    case 'while':
      walkExprs(s.cond, fn)
      walkStmtExprs(s.body, fn)
      return
    case 'dowhile':
      walkStmtExprs(s.body, fn)
      walkExprs(s.cond, fn)
      return
    case 'for':
      if (s.init !== null) walkStmtExprs(s.init, fn)
      if (s.cond !== null) walkExprs(s.cond, fn)
      for (const x of s.step) walkExprs(x, fn)
      walkStmtExprs(s.body, fn)
      return
    case 'foreach':
      walkExprs(s.iter, fn)
      walkStmtExprs(s.body, fn)
      return
    case 'switch':
      walkExprs(s.subject, fn)
      for (const c of s.clauses) {
        if (c.label !== null) walkExprs(c.label, fn)
        for (const x of c.stmts) walkStmtExprs(x, fn)
      }
      return
    case 'return':
      if (s.value !== null) walkExprs(s.value, fn)
      return
    case 'throw':
      walkExprs(s.value, fn)
      return
    case 'try':
      walkStmtExprs(s.body, fn)
      for (const c of s.catches) {
        if (c.filter !== undefined && c.filter !== null) walkExprs(c.filter, fn)
        walkStmtExprs(c.body, fn)
      }
      if (s.fin !== null) walkStmtExprs(s.fin, fn)
      return
    case 'region':
      walkStmtExprs(s.body, fn)
      return
    case 'using':
      walkExprs(s.target, fn)
      walkStmtExprs(s.body, fn)
      return
    case 'localFunc':
      walkStmtExprs(s.body, fn)
      return
    default:
      return
  }
}

export function collectNullArgs(unit: CompilationUnit, analysis?: AnalysisPass, scopes?: FlowNames): Map<string, Set<number>> {
  const out = new Map<string, Set<number>>()
  type NState = { vars: Set<string>; fields: Set<string> }
  const clone = (s: NState): NState => ({ vars: new Set(s.vars), fields: new Set(s.fields) })
  const intersect = (target: NState, a: NState, b: NState): void => {
    for (const v of [...target.vars]) if (!a.vars.has(v) || !b.vars.has(v)) target.vars.delete(v)
    for (const f of [...target.fields]) if (!a.fields.has(f) || !b.fields.has(f)) target.fields.delete(f)
  }
  const scanInto = (root: Stmt, owner: string | null, result: Map<string, Set<number>>): void => {
    const scanExpr = (e: Expr, st: NState): void => {
      walkExprs(e, (x) => {
        if (x.kind !== 'call' || x.args.length === 0 || (x.callee.kind !== 'name' && x.callee.kind !== 'member')) return
        const nullArg = (a: Expr): boolean => {
          if (a.kind === 'null') return true
          if (a.kind === 'name') return st.vars.has(a.name)
          if (a.kind === 'member') {
            const key = memberKey(a)
            return key !== null && st.fields.has(key)
          }
          return false
        }
        let indexes: number[] | undefined
        for (let i = 0; i < x.args.length; i++) {
          if (nullArg(x.args[i])) (indexes ??= []).push(i)
        }
        if (!indexes) return
        const base = x.callee.kind === 'name' ? x.callee.name : `方法:${x.callee.name}`
        const names = [base]
        if (x.callee.kind === 'name' && owner !== null) names.push(`方法:${x.callee.name}`)
        const keys = owner === null ? names : [...names.map((n) => `${n}@${owner}`), ...names]
        for (const key of keys) {
          const set = result.get(key) ?? new Set<number>()
          for (const i of indexes) set.add(i)
          result.set(key, set)
        }
      })
    }
    const update = (target: Expr, value: Expr, op: string, st: NState): void => {
      if (target.kind === 'name') {
        if (op === '=' && (value.kind === 'null' || (value.kind === 'name' && st.vars.has(value.name)))) st.vars.add(target.name)
        else st.vars.delete(target.name)
      } else if (target.kind === 'member') {
        const key = memberKey(target)
        if (key === null) return
        if (op === '=' && (value.kind === 'null' || (value.kind === 'name' && st.vars.has(value.name)))) st.fields.add(key)
        else st.fields.delete(key)
      }
    }
    const scanStmt = (s: Stmt, st: NState): void => {
      switch (s.kind) {
        case 'block':
          for (const x of s.stmts) scanStmt(x, st)
          return
        case 'var':
          if (s.init !== null) scanExpr(s.init, st)
          if (s.init !== null && (s.init.kind === 'null' || (s.init.kind === 'name' && st.vars.has(s.init.name)))) st.vars.add(s.name)
          else st.vars.delete(s.name)
          return
        case 'expr':
          scanExpr(s.expr, st)
          if (s.expr.kind === 'assign') update(s.expr.target, s.expr.value, s.expr.op, st)
          return
        case 'if': {
          scanExpr(s.cond, st)
          const tv = clone(st)
          scanStmt(s.then, tv)
          const ev = clone(st)
          if (s.els !== null) scanStmt(s.els, ev)
          intersect(st, tv, ev)
          return
        }
        case 'while':
          scanExpr(s.cond, st)
          scanStmt(s.body, clone(st))
          return
        case 'dowhile':
          scanStmt(s.body, st)
          scanExpr(s.cond, st)
          return
        case 'for':
          if (s.init !== null) scanStmt(s.init, st)
          if (s.cond !== null) scanExpr(s.cond, st)
          for (const x of s.step) scanExpr(x, st)
          scanStmt(s.body, clone(st))
          return
        case 'foreach':
          scanExpr(s.iter, st)
          scanStmt(s.body, clone(st))
          return
        case 'switch': {
          scanExpr(s.subject, st)
          let merged: NState | null = null
          for (const c of s.clauses) {
            const cv = clone(st)
            if (c.label !== null) scanExpr(c.label, cv)
            for (const x of c.stmts) scanStmt(x, cv)
            if (merged === null) merged = cv
            else intersect(merged, merged, cv)
          }
          if (merged !== null) {
            st.vars = merged.vars
            st.fields = merged.fields
          }
          return
        }
        case 'return':
          if (s.value !== null) scanExpr(s.value, st)
          return
        case 'throw':
          scanExpr(s.value, st)
          return
        case 'try': {
          const body = clone(st)
          scanStmt(s.body, body)
          for (const c of s.catches) {
            const cv = clone(st)
            if (c.filter !== undefined && c.filter !== null) scanExpr(c.filter, cv)
            scanStmt(c.body, cv)
            intersect(st, st, cv)
          }
          intersect(st, st, body)
          if (s.fin !== null) scanStmt(s.fin, st)
          return
        }
        case 'region':
          scanStmt(s.body, st)
          return
        case 'using':
          scanExpr(s.target, st)
          scanStmt(s.body, st)
          return
        case 'localFunc':
          scanStmt(s.body, { vars: new Set(), fields: new Set() })
          return
        default:
          return
      }
    }
    scanStmt(root, { vars: new Set(), fields: new Set() })
  }
  const scan = (root: Stmt, owner: string | null, scope?: Map<string, string>): void => {
    if (!analysis && !scope) return scanInto(root, owner, out)
    const body = root.kind === 'localFunc' ? root.body : root
    const compute = () => {
      const result = new Map<string, Set<number>>()
      scanInto(root, owner, result)
      return result
    }
    const local = analysis ? analysis.arguments(body, compute) : compute()
    for (const [source, indexes] of local) {
      const name = scope?.get(source) ?? source
      const combined = out.get(name)
      if (combined) for (const i of indexes) combined.add(i)
      else out.set(name, new Set(indexes))
    }
  }
  for (const s of unit.stmts) scan(s, null, scopes?.get(s))
  const collect = (decls: Decl[]): void => {
    for (const d of decls) {
      if (d.kind === 'namespace') {
        collect(d.decls)
      } else if (d.kind === 'class' || d.kind === 'struct') {
        const owner = `${d.kind === 'class' ? '类' : '结构'}:${d.name}`
        for (const m of d.members) {
          if (m.kind === 'method' && m.body !== null) scan(m.body, owner, scopes?.get(d))
          else if (m.kind === 'ctor' && m.body !== null) scan(m.body, owner, scopes?.get(d))
          else if (m.kind === 'prop') for (const a of m.accessors) scan(a.body, owner, scopes?.get(d))
        }
      }
    }
  }
  collect(unit.decls)
  return out
}

function definitelyNull(e: Expr, ctx: Ctx): boolean {
  if (e.kind === 'null') return true
  if (e.kind === 'name') return ctx.nullVars.has(e.name)
  if (e.kind === 'member') {
    const key = memberKey(e)
    return key !== null && ctx.nullFields.has(key)
  }
  if (e.kind === 'call' && (e.callee.kind === 'name' || e.callee.kind === 'member')) {
    const name = e.callee.kind === 'name' ? ctx.flowNames?.get(e.callee.name) ?? e.callee.name : e.callee.name
    const nullable = ctx.nullReturns.get(name) === true
    ctx.analysis?.readReturn(name, nullable)
    return nullable
  }
  return false
}

function memberKey(e: Extract<Expr, { kind: 'member' }>): string | null {
  if (e.target.kind === 'this') return `自.${e.name}`
  if (e.target.kind === 'name') return `${e.target.name}.${e.name}`
  if (e.target.kind === 'member') {
    const base = memberKey(e.target)
    return base === null ? null : `${base}.${e.name}`
  }
  return null
}

function setInferredNull(ctx: Ctx, tracked: Set<string>, name: string, isNull: boolean): void {
  if (isNull) {
    if (tracked.has(name)) return
    tracked.add(name)
  } else if (!tracked.delete(name)) {
    return
  }
  ctx.inferenceRevision++
}

function forgetFields(ctx: Ctx, name: string): void {
  if (ctx.nullFields.size === 0) return
  const prefix = name + '.'
  for (const key of ctx.nullFields) {
    if (key.startsWith(prefix)) setInferredNull(ctx, ctx.nullFields, key, false)
  }
}

function valuePath(e: Expr): string | null {
  if (e.kind === 'name') return e.name
  if (e.kind === 'member') return memberKey(e)
  return null
}

function directVarNames(s: Stmt): string[] {
  const stmts = s.kind === 'block' ? s.stmts : [s]
  return stmts.filter((x): x is Extract<Stmt, { kind: 'var' }> => x.kind === 'var').map((x) => x.name)
}

function restoreScoped(state: Set<string>, before: Set<string>, names: string[]): void {
  for (const n of names) {
    if (before.has(n)) state.add(n)
    else state.delete(n)
  }
}

function refineNull(e: Expr, whenTrue: boolean, set: Set<string>, env: ScopedBindings<Ty>): void {
  if (e.kind === 'paren') return refineNull(e.expr, whenTrue, set, env)
  if (e.kind === 'binary' && e.op === '&&') {
    if (whenTrue) {
      refineNull(e.left, true, set, env)
      refineNull(e.right, true, set, env)
    }
    return
  }
  if (e.kind === 'binary' && e.op === '||') {
    if (!whenTrue) {
      refineNull(e.left, false, set, env)
      refineNull(e.right, false, set, env)
    }
    return
  }
  let left: Expr
  let right: Expr
  let equal = true
  if (e.kind === 'binary' && (e.op === '==' || e.op === '!=')) {
    left = e.left
    right = e.right
    equal = e.op === '=='
  } else if (e.kind === 'unary' && e.op === '!') {
    refineNull(e.operand, !whenTrue, set, env)
    return
  } else {
    return
  }
  const name = left.kind === 'name' && right.kind === 'null'
    ? left.name
    : right.kind === 'name' && left.kind === 'null' ? right.name : null
  if (name === null) return
  const type = env.get(name)
  if (!isNullTracked(type) && !(type && isArrayType(type))) return
  const isNull = equal === whenTrue
  if (isNull) set.add(name)
  else set.delete(name)
}

function refineNullFields(e: Expr, whenTrue: boolean, set: Set<string>): void {
  if (e.kind === 'paren') return refineNullFields(e.expr, whenTrue, set)
  if (e.kind === 'binary' && e.op === '&&') {
    if (whenTrue) {
      refineNullFields(e.left, true, set)
      refineNullFields(e.right, true, set)
    }
    return
  }
  if (e.kind === 'binary' && e.op === '||') {
    if (!whenTrue) {
      refineNullFields(e.left, false, set)
      refineNullFields(e.right, false, set)
    }
    return
  }
  if (e.kind === 'unary' && e.op === '!') {
    refineNullFields(e.operand, !whenTrue, set)
    return
  }
  if (e.kind !== 'binary' || (e.op !== '==' && e.op !== '!=')) return
  const equal = e.op === '=='
  const member = e.left.kind === 'null' ? e.right : e.right.kind === 'null' ? e.left : null
  if (member === null || member.kind !== 'member') return
  const key = memberKey(member)
  if (key === null) return
  const isNull = equal === whenTrue
  if (isNull) {
    if (set.has(key)) set.add(key)
  } else {
    set.delete(key)
  }
}

function addNullAfterLoop(cond: Expr, set: Set<string>, env: ScopedBindings<Ty>): void {
  const probe = new Set(set)
  refineNull(cond, false, probe, env)
  for (const n of probe) if (!set.has(n)) set.add(n)
}

function sigKey(sig: Pick<FnSig, 'params' | 'modes'>): string {
  return sig.params.map((p, i) => `${sig.modes[i] ?? ''}:${p}`).join(',')
}

function functionSignatures(ctx: Ctx, name: string): FnSig[] | undefined {
  return ctx.funcs.get(name) ?? ctx.fileFuncs?.get(name) ?? ctx.sharedFuncs?.get(name)
}

function addFnSig(ctx: Ctx, name: string, sig: FnSig): void {
  const list = functionSignatures(ctx, name)
  if (list) {
    const key = sigKey(sig)
    if (list.some((s) => sigKey(s) === key)) return
  }
  ctx.funcs.set(name, list ? [...list, sig] : [sig])
  ctx.inferenceRevision++
}

function resolveTypeRef(t: TypeRef, shapes: ShapeIndex): Ty | null {
  if (t.kind === 'array') {
    const e = resolveTypeRef(t.elem, shapes)
    return e === null ? null : arrayOf(e)
  }
  if (t.kind === 'named' && t.name.endsWith('?')) {
    if (t.typeArgs.length > 0) return null
    const base = resolveTypeRef({ ...t, name: t.name.slice(0, -1) }, shapes)
    return base !== null && isNullableBase(base) ? `可空:${base}` : null
  }
  if (t.name === '任务' && !shapes.has(t.name)) {
    const result = t.typeArgs.length ? resolveTypeRef(t.typeArgs[0], shapes) : '无'
    return result === null ? null : '任务<' + result + '>'
  }
  if (t.name === '取消源' && !shapes.has(t.name)) return '取消源'
  const signature = builtinCallable(t, shapes.has(t.name))
  if (signature && !callableTypeError(signature)) {
    const params = signature.params.map((p) => resolveTypeRef(p, shapes))
    const ret = resolveTypeRef(signature.ret, shapes)
    if (ret === null || params.some((p) => p === null)) return null
    const name = callableSignatureKey(params as Ty[], ret)
    if (!shapes.has(name)) {
      shapes.set(name, {
        kind: 'delegate', name, bases: [], fields: new Map(), methods: new Map(), methodOverloads: new Map(), props: new Map(),
        enumItems: new Set(), delegateParams: params as Ty[], delegateRet: ret,
        delegateParamNames: params.map((_, i) => `p${i}`), delegateLabel: typeRefLabel(t),
      })
    }
    return `委托:${name}`
  }
  if (t.name === '列表' || t.name === '集合' || t.name === '队列' || t.name === '栈') {
    const e = t.typeArgs[0] ? resolveTypeRef(t.typeArgs[0], shapes) : null
    return e === null ? null : `列表:${e}`
  }
  if (t.name === '表' || t.name === '字典') {
    const k = t.typeArgs[0] ? resolveTypeRef(t.typeArgs[0], shapes) : null
    const v = t.typeArgs[1] ? resolveTypeRef(t.typeArgs[1], shapes) : null
    if (k === null || v === null) return null
    return `表:${k}:${v}`
  }
  if (t.typeArgs.length > 0) {
    const owner = shapes.get(t.name)
    const decl = owner?.template
    if (!owner || !decl || owner.typeParams?.length !== t.typeArgs.length) return null
    const name = typeRefLabel({ ...t, name: owner.name })
    const instances = shapes.instances ??= new Map()
    if (!instances.has(name)) {
      if (!t.typeArgs.every(arg => resolveTypeRef(arg, shapes) !== null)) return null
      const bindings = new Map(owner.typeParams.map((param, i) => [param, t.typeArgs[i]]))
      const shape: Shape = {
        kind: owner.kind, name, origin: owner, bases: owner.bases, fields: new Map(), methods: new Map(),
        methodOverloads: new Map(), props: new Map(), enumItems: new Set(),
        populate: index => collectMembers(decl, shape, index, undefined, bindings, owner.name),
      }
      instances.set(name, shape)
    }
    const prefix = owner.kind === 'interface' ? '接口' : owner.kind === 'struct' ? '结构' : '类'
    return `${prefix}:${name}`
  }
  switch (t.name) {
    case '字节': case '有符号字节': case '短整数': case '无符号短整数':
    case '整数': case '无符号整数': case '长整数': case '无符号长整数':
    case '浮点数': case '长小数': case '十进制': case '文本': case '字符': case '真假': case '无': case '任意':
      return t.name
    case '异常': case '参数异常': case '状态异常': case '文件异常': case '越界异常': case '格式异常': case '取消异常': case '超时异常':
      return t.name === '异常' ? '异常' : `异常:${t.name}`
    default: break
  }
  const s = shapes.get(t.name)
  if (s === undefined) return null
  if (s.kind === 'delegate') return `委托:${s.name}`
  if (s.kind === 'enum') return `枚举:${s.name}`
  if (s.kind === 'interface') return `接口:${s.name}`
  return `${s.kind === 'class' ? '类' : '结构'}:${s.name}`
}

function resolveTypeInShape(t: TypeRef, shape: Shape, shapes: Map<string, Shape>): Ty | null {
  const r = resolveTypeRef(t, shapes)
  if (r !== null) return r
  if (t.kind === 'named' && shape.typeParams?.includes(t.name)) return '?'
  if (t.kind === 'array') {
    const e = resolveTypeInShape(t.elem, shape, shapes)
    return e === null ? null : arrayOf(e)
  }
  if (t.name === '列表' || t.name === '集合' || t.name === '队列' || t.name === '栈') {
    const e = t.typeArgs[0] ? resolveTypeInShape(t.typeArgs[0], shape, shapes) : null
    return e === null ? null : `列表:${e}`
  }
  if (t.name === '表' || t.name === '字典') {
    const k = t.typeArgs[0] ? resolveTypeInShape(t.typeArgs[0], shape, shapes) : null
    const v = t.typeArgs[1] ? resolveTypeInShape(t.typeArgs[1], shape, shapes) : null
    return k === null || v === null ? null : `表:${k}:${v}`
  }
  const target = shapes.get(t.name)
  if (target?.typeParams !== undefined) {
    const prefix = target.kind === 'interface' ? '接口' : target.kind === 'struct' ? '结构' : '类'
    return `${prefix}:${t.name}:?`
  }
  return null
}

function addMember(map: Map<string, MemberSig>, name: string, sig: MemberSig): void {
  if (!map.has(name)) map.set(name, sig)
}

function addMethod(s: Shape, name: string, sig: MemberSig): void {
  if (!s.methods.has(name)) s.methods.set(name, sig)
  const list = s.methodOverloads.get(name)
  if (s.kind === 'interface') sig.interfaceOverload = list?.length ?? 0
  if (list === undefined) s.methodOverloads.set(name, [sig])
  else list.push(sig)
}

function collectShapes(decls: Decl[], unityAliases?: ProjectUnityAliases['types'], base?: ReadonlyMap<string, Shape>): Map<string, Shape> {
  const shapes = new ShapeIndex(base)
  const pending: [Decl, Shape][] = []
  // 先登记所有声明再解析签名。限定名直接指向自己的声明，避免与另一命名空间的同名泛型混用。
  function walk(list: Decl[], prefix = ''): void {
    for (const d of list) {
      if (d.kind === 'namespace') {
        walk(d.decls, prefix + d.name + '.')
        continue
      }
      const full = prefix + d.name
      if (shapes.has(full)) continue
      const first = prefix ? shapes.get(d.name) : undefined
      if (first?.qualified && !first.alternative) first.alternative = full
      const name = first ? full : d.name
      const shape: Shape = {
        kind: d.kind, name, bases: [], fields: new Map(), methods: new Map(), methodOverloads: new Map(),
        props: new Map(), enumItems: new Set(),
      }
      if (prefix) shape.qualified = full
      if (d.kind === 'enum') {
        for (const item of d.items) shape.enumItems.add(item.name)
      } else if (d.kind !== 'delegate') {
        shape.modifiers = d.modifiers
        shape.bases = d.bases.flatMap(b => b.kind === 'named' ? [b.name] : [])
        shape.typeParams = d.typeParams
        if (d.typeParams?.length) shape.template = d
        shape.typeConstraints = d.typeConstraints
        shape.baseRefs = d.bases
      }
      shapes.set(name, shape)
      if (name !== full) shapes.set(full, shape)
      pending.push([d, shape])
    }
  }
  // 顶层声明优先占用短名，避免前面命名空间的别名遮住后面的全局类型。
  if (decls.some(d => d.kind === 'namespace')) {
    walk(decls.filter(d => d.kind !== 'namespace'))
    walk(decls.filter(d => d.kind === 'namespace'))
  } else walk(decls)

  for (const [d, s] of pending) {
    if (d.kind === 'delegate') {
      const ret = resolveTypeRef(d.ret, shapes)
      const params = d.params.map((p) => resolveTypeRef(p.type, shapes))
      if (ret !== null && params.every((p) => p !== null)) {
        s.delegateRet = ret
        s.delegateParams = params as Ty[]
        s.delegateParamNames = d.params.map((p) => p.name)
      }
      continue
    }
    if (d.kind !== 'class' && d.kind !== 'struct' && d.kind !== 'interface') continue
    collectMembers(d, s, shapes, unityAliases)
  }
  return shapes
}

// 生成用的具体签名不携带声明位置，否则复用函数体时会带入修改前的文件行号。
function boundType(type: TypeRef, bindings?: Map<string, TypeRef>): TypeRef {
  if (bindings && type.kind === 'named' && !type.typeArgs.length && bindings.has(type.name))
    return boundType(bindings.get(type.name)!)
  return type.kind === 'array'
    ? { kind: 'array', elem: boundType(type.elem, bindings), line: 1, col: 1 }
    : { kind: 'named', name: type.name, typeArgs: type.typeArgs.map(t => boundType(t, bindings)), line: 1, col: 1 }
}

function collectMembers(d: NonNullable<Shape['template']>, s: Shape, shapes: Map<string, Shape>,
  unityAliases?: ProjectUnityAliases['types'], bindings?: Map<string, TypeRef>, declaringType = s.name): void {
  if (d.bases.length && !s.template && !(s.origin && inheritanceCycle(shapes, s.origin))) {
    s.baseRefs = bindings ? d.bases.map(t => substTypeRef(t, bindings)) : d.bases
    s.bases = s.baseRefs.flatMap(base => {
      if (base.kind !== 'named') return []
      if (!base.typeArgs.length) return [base.name]
      const type = resolveTypeRef(base, shapes)
      return [type && objParts(type)?.name || base.name]
    })
  }
  const resolve = (type: TypeRef) => bindings
    ? resolveTypeRef(substTypeRef(type, bindings), shapes)
    : resolveTypeInShape(type, s, shapes)
  const interfaceType: TypeRef | undefined = bindings && s.kind === 'interface'
    ? { kind: 'named', name: declaringType, typeArgs: Array.from(bindings.values(), t => boundType(t)), line: 1, col: 1 }
    : undefined
  for (const m of d.members) {
    const unityAlias = unityAliases?.get(d.name)?.members.get(m.name)
    const access = 'modifiers' in m ? m.modifiers.find(v => v === '私有' || v === '保护') : undefined
    if (m.kind === 'ctor' || (m.kind === 'method' && m.name === d.name)) {
      // 保持声明顺序，即使某个外部参数的类型暂时无法解析，也不能改变后续重载的编号。
      const ctors = s.ctors ??= []
      ctors.push({ access, declaringType, genericParams: s.typeParams?.length ? m.params : undefined,
        params: m.params.map(p => resolve(p.type) ?? '?'),
        modes: m.params.map(p => p.mode ?? null), paramNames: m.params.map(p => p.name), defaults: m.params.map(p => p.def),
        minArgs: m.params.filter(p => p.def === null).length, maxArgs: m.params.length })
      continue
    }
    const boundMember = bindings ? 'ret' in m
      ? { type: boundType(m.ret, bindings), params: m.params.map(p => boundType(p.type, bindings)), interfaceType }
      : { type: boundType(m.type, bindings) } : undefined
    if (m.kind === 'field') {
      const t = resolve(m.type)
      if (t !== null) addMember(s.fields, m.name, { kind: 'field', access, declaringType, boundMember, declaredType: m.type,
        type: t, params: [], minArgs: 0, maxArgs: 0, isStatic: m.modifiers.includes('静态'),
        isConst: m.modifiers.includes('常'), isReadonly: m.modifiers.includes('只读'), unityAlias })
    } else if (m.kind === 'prop') {
      const t = resolve(m.type)
      if (t !== null) addMember(s.props, m.name, { kind: 'prop', access, declaringType, boundMember, declaredType: m.type, type: t, params: [], minArgs: 0, maxArgs: 0,
        modifiers: m.modifiers, isStatic: m.modifiers.includes('静态'), isReadonly: !m.accessors.some(a => a.kind === 'set'),
        writeOnly: !m.exprBody && !m.accessors.some(a => a.kind === 'get') })
    } else if (m.kind === 'method' || m.kind === 'ifaceMethod') {
      const t = resolve(m.ret)
      const params = m.params.map((p) => resolve(p.type))
      if (t !== null && params.every((p) => p !== null)) {
        addMethod(s, m.name, {
          kind: 'method', access, boundMember, declaredType: m.ret, type: t, params: params as Ty[],
          modifiers: m.kind === 'method' ? m.modifiers : undefined,
          genericName: m.kind === 'method' ? m.genericName : undefined,
          paramNames: m.params.map((p) => p.name), defaults: m.params.map((p) => p.def),
          modes: m.params.map((p) => p.mode ?? null),
          minArgs: m.params.filter((p) => p.def === null).length, maxArgs: m.params.length,
          isStatic: m.kind === 'method' && m.modifiers.includes('静态'),
          unityAlias,
          declaringType,
        })
      }
    } else if (m.kind === 'ifaceProp') {
      const t = resolve(m.type)
      if (t !== null) addMember(s.props, m.name, { kind: 'prop', declaringType, boundMember, declaredType: m.type, type: t, params: [], minArgs: 0, maxArgs: 0,
        isStatic: false, isReadonly: !m.hasSet, writeOnly: !m.hasGet })
    }
  }
}

function objParts(t: Ty): { kind: 'class' | 'struct' | 'interface'; name: string } | null {
  if (t.startsWith('类:')) return { kind: 'class', name: t.slice(2) }
  if (t.startsWith('结构:')) return { kind: 'struct', name: t.slice(3) }
  if (t.startsWith('接口:')) return { kind: 'interface', name: t.slice(3) }
  return null
}

function listElem(t: Ty): Ty | null {
  if (t.startsWith('列表:')) return t.slice(3)
  if (isArrayType(t)) return arrayElement(t)
  return null
}

function findInObject(ctx: Ctx, t: Ty, name: string, seen = new Set<string>()): MemberSig | null {
  const p = objParts(t)
  if (p === null || seen.has(p.name)) return null
  seen.add(p.name)
  const s = ctx.shapes.get(p.name)
  if (s === undefined) return null
  const own = s.fields.get(name) ?? s.props.get(name) ?? s.methods.get(name)
  if (own !== undefined) return own
  for (const b of s.bases) {
    const found = findInObject(ctx, shapeTyOf(b, ctx.shapes), name, seen)
    if (found !== null) return found
  }
  return null
}

function isReadonlyAlias(ctx: Ctx, member: Extract<Expr, { kind: 'member' }>): boolean {
  return !!member.unityAlias?.readonly || !!ctx.readonlyAliases?.has(member)
}

function canAccess(ctx: Ctx, sig: MemberAccess): boolean {
  if (!sig.access) return true
  if (!ctx.owner) return false
  if (ctx.owner.name === sig.declaringType) return true
  if (sig.access !== '保护') return false
  // 访问权限属于声明，不能为此放宽不同泛型实例之间的赋值规则。
  const seen = new Set<Shape>()
  let current: Shape | undefined = ctx.owner
  while (current && !seen.has(current)) {
    seen.add(current)
    const base: string | undefined = current.bases.find(name => ctx.shapes.get(name)?.kind === 'class')
    current = base ? ctx.shapes.get(base) : undefined
    if (current && (current.origin ?? current).name === sig.declaringType) return true
  }
  return false
}

function checkAccess(ctx: Ctx, sig: MemberAccess & { kind?: MemberSig['kind'] }, name: string, at: { line: number; col: number }): void {
  if (canAccess(ctx, sig)) return
  const kind = sig.kind === 'method' ? '方法' : sig.kind === 'field' ? '字段' : sig.kind === 'prop' ? '属性' : '构造器'
  err(ctx, `不能访问${sig.access}${kind}「${sig.genericName ?? name}」`, at.line, at.col,
    sig.access === '私有' ? `只能在「${sig.declaringType}」内部访问` : `只能在「${sig.declaringType}」或其子类内部访问`)
}

function bindMember(ctx: Ctx, member: Extract<Expr, { kind: 'member' }>, sig: MemberSig, args: Expr[] = []): void {
  checkAccess(ctx, sig, member.name, member.memberAt ?? member)
  if (ctx.annotate && sig.boundMember) member.boundMember = sig.boundMember
  if (ctx.annotate && sig.isConst) member.constOwner = sig.declaringType
  const alias = sig.unityAlias
  if (!alias) {
    if (ctx.annotate && sig.declaredType && sig.declaringType !== undefined && (!ctx.unity || !UNITY_PRELUDE_TYPES.has(sig.declaringType))) {
      member.csayType = sig.boundMember?.type ?? boundType(sig.declaredType)
    }
    return
  }
  if (ctx.annotate) member.unityAlias = alias
  else if (alias.readonly) (ctx.readonlyAliases ??= new WeakSet()).add(member)
  for (const arg of args) {
    if (arg.kind !== 'named') continue
    const index = alias.params?.findIndex(param => param.name === arg.name) ?? -1
    if (index >= 0 && !alias.nativeParams?.[index]) {
      err(ctx, `中文别名「${member.name}」的参数「${arg.name}」没有设置 C# 参数名`, arg.line, arg.col, '按位置传参，或在中文别名配置中填写 C#参数')
    }
  }
}

function findMethodsInObject(ctx: Ctx, t: Ty, name: string, seen = new Set<string>()): MemberSig[] {
  const p = objParts(t)
  if (p === null || seen.has(p.name)) return []
  seen.add(p.name)
  const s = ctx.shapes.get(p.name)
  if (s === undefined) return []
  const own = s.methodOverloads.get(name)
  if (own && (s.kind !== 'interface' || !s.bases.length)) return own
  let inherited = own
  for (const b of s.bases) {
    let found = findMethodsInObject(ctx, shapeTyOf(b, ctx.shapes), name, seen)
    if (!found.length) continue
    if (s.kind !== 'interface') return found
    if (own) found = found.filter(m => !own.some(o => o.params.length === m.params.length &&
      o.params.every((t, i) => t === m.params[i] && o.modes?.[i] === m.modes?.[i])))
    inherited = inherited ? inherited.concat(found) : found
  }
  return inherited ?? []
}

interface OverloadLike {
  params: Ty[]
  modes?: ('ref' | 'out' | null)[]
  minArgs: number
  maxArgs: number
  paramNames?: string[]
  defaults?: (Expr | null)[]
}

const ioFunctions = new Map<string, OverloadLike & { ret: Ty }>([
  ['打印', { params: [], minArgs: 0, maxArgs: Infinity, ret: '无' }],
  ['输入', { params: ['文本'], minArgs: 0, maxArgs: 1, ret: '文本' }],
  ['询问', { params: ['文本'], minArgs: 1, maxArgs: 1, ret: '文本' }],
  ['断言', { params: ['真假', '文本'], minArgs: 1, maxArgs: 2, ret: '无' }],
  ['退出', { params: ['整数'], minArgs: 0, maxArgs: 1, ret: '无' }],
  ['命令行参数', { params: [], minArgs: 0, maxArgs: 0, ret: '列表:文本' }],
])

/** 按参数类型选择重载；命名参数先按候选的形参名重排，只给显式传入的实参打分。 */
function rankOverloads(ctx: Pick<Ctx, 'shapes'>, list: OverloadLike[], args: Expr[], argTypes: (Ty | null)[]) {
  const known = args.some((a) => a.kind === 'named') ? argumentTypesByExpression(args, argTypes) : null
  let selected = -1
  let best = -1
  let leastDefaults = Infinity
  let ambiguous = false
  for (let index = 0; index < list.length; index++) {
    const candidate = list[index]
    let arranged: Expr[]
    let usedDefaults = 0
    if (known !== null) {
      const r = arrangeArguments(args, candidate.paramNames ?? [], candidate.defaults ?? [])
      if (r.error !== undefined) continue
      arranged = r.args
      usedDefaults = arranged.length - args.length
    } else {
      if (args.length < candidate.minArgs || args.length > candidate.maxArgs) continue
      arranged = args
      usedDefaults = Math.max(0, candidate.params.length - args.length)
    }
    let score = 0
    let ok = true
    for (let i = 0; i < arranged.length; i++) {
      const arg = arranged[i]
      if (arg.kind !== 'value' && (arg.kind === 'byref' ? arg.mode : null) !== (candidate.modes?.[i] ?? null)) {
        ok = false
        break
      }
      const actual = known === null ? argTypes[i] : known.get(arranged[i])
      if (actual == null || candidate.params[i] === '?' || (candidate.maxArgs === Infinity && i >= candidate.params.length)) continue
      if (actual === candidate.params[i]) score += 2
      else if (isSubtype(ctx, actual, candidate.params[i])) score += 1
      else {
        ok = false
        break
      }
    }
    if (!ok) continue
    if (score > best || (score === best && usedDefaults < leastDefaults)) {
      selected = index
      best = score
      leastDefaults = usedDefaults
      ambiguous = false
    } else if (score === best && usedDefaults === leastDefaults) ambiguous = true
  }
  return { selected, ambiguous }
}

// 解析调用提示和定位共用编译器的重载规则。只有提示能接受未知实参，禁止据此改写源码。
export function createOverloadResolver(decls: Decl[]) {
  const shapes = collectShapes(decls)
  return (signatures: Param[][], args: Expr[], actual: (TypeRef | undefined)[], partial = false): number | undefined => {
    const types = actual.map(t => !t ? null : t.kind === 'named' && t.name === '空' ? '空' : resolveTypeRef(t, shapes))
    if (!partial && types.includes(null)) return
    // 参数提示允许还没写到的实参缺席。占位节点不进入已传入实参的类型映射。
    const missing: Expr | null = partial ? { kind: 'value', line: 0, col: 0 } : null
    const list: OverloadLike[] = []
    for (const params of signatures) {
      const resolved = params.map(p => resolveTypeRef(p.type, shapes))
      if (resolved.includes(null)) return
      list.push({
        params: resolved as Ty[], modes: params.map(p => p.mode ?? null), paramNames: params.map(p => p.name), defaults: params.map(p => p.def ?? missing),
        minArgs: partial ? 0 : params.filter(p => p.def === null).length, maxArgs: params.length,
      })
    }
    const { selected, ambiguous } = rankOverloads({ shapes }, list, args, types)
    if (!ambiguous && selected >= 0) return selected
  }
}

function chooseOverload<T extends OverloadLike>(
  ctx: Ctx, list: T[], args: Expr[], argTypes: (Ty | null)[], label: string,
  line: number, col: number,
): { sig: T; index: number } | null {
  const { selected, ambiguous } = rankOverloads(ctx, list, args, argTypes)
  if (selected < 0 || ambiguous) {
    const supplied = argTypes.map(t => t ?? '未知').join('，')
    const candidates = list.slice(0, 4).map(sig => `${label}(${sig.params.join('，')})`).join('、')
    err(ctx, ambiguous ? `「${label}」有多个匹配的重载` : `找不到匹配的「${label}」重载`, line, col,
      `传入了 ${args.length} 个参数（${supplied}）。可用签名包括 ${candidates}`)
    return null
  }
  return { sig: list[selected], index: selected }
}

function chooseMethod(
  ctx: Ctx, list: MemberSig[], args: Expr[], argTypes: (Ty | null)[], label: string,
  line: number, col: number,
): { sig: MemberSig; index: number } | null {
  return chooseOverload(ctx, list, args, argTypes, label, line, col)
}

function objectMemberNames(ctx: Ctx, t: Ty, aliases: Map<string, string>): string[] {
  const p = objParts(t)
  if (p === null) return []
  const names = new Set<string>()
  const seen = new Set<Shape>()
  const stack = [p.name]
  while (stack.length) {
    const shape = ctx.shapes.get(stack.pop()!)
    if (!shape || seen.has(shape)) continue
    seen.add(shape)
    collectVisibleNames(ctx, shape, names, false, aliases)
    for (let i = shape.bases.length - 1; i >= 0; i--) stack.push(shape.bases[i])
  }
  return [...names]
}

interface BuiltinMember {
  kind: 'field' | 'method'
  type: Ty
  params: Ty[]
  minArgs: number
  maxArgs: number
  desc?: string
}

const TEXT_MEMBERS = new Map<string, BuiltinMember>([
  ['长度', { kind: 'field', type: '整数', params: [], minArgs: 0, maxArgs: 0, desc: '文本长度' }],
  ['切分', { kind: 'method', type: '列表:文本', params: ['文本'], minArgs: 1, maxArgs: 1, desc: '按分隔符切分' }],
  ['切分空白', { kind: 'method', type: '列表:文本', params: [], minArgs: 0, maxArgs: 0, desc: '按空白切分' }],
  ['替换', { kind: 'method', type: '文本', params: ['文本', '文本'], minArgs: 2, maxArgs: 2, desc: '替换子串' }],
  ['含', { kind: 'method', type: '真假', params: ['文本'], minArgs: 1, maxArgs: 1, desc: '是否包含子串' }],
  ['开头是', { kind: 'method', type: '真假', params: ['文本'], minArgs: 1, maxArgs: 1 }],
  ['结尾是', { kind: 'method', type: '真假', params: ['文本'], minArgs: 1, maxArgs: 1 }],
  ['截取', { kind: 'method', type: '文本', params: ['整数', '整数'], minArgs: 2, maxArgs: 2 }],
  ['转大写', { kind: 'method', type: '文本', params: [], minArgs: 0, maxArgs: 0 }],
  ['转小写', { kind: 'method', type: '文本', params: [], minArgs: 0, maxArgs: 0 }],
  ['去除空白', { kind: 'method', type: '文本', params: [], minArgs: 0, maxArgs: 0 }],
  ['转整数', { kind: 'method', type: '整数', params: [], minArgs: 0, maxArgs: 0 }],
  ['转长小数', { kind: 'method', type: '长小数', params: [], minArgs: 0, maxArgs: 0 }],
  ['转浮点数', { kind: 'method', type: '浮点数', params: [], minArgs: 0, maxArgs: 0 }],
])

const LIST_MEMBERS = new Map<string, BuiltinMember>([
  ['数量', { kind: 'field', type: '整数', params: [], minArgs: 0, maxArgs: 0 }],
  ['长度', { kind: 'field', type: '整数', params: [], minArgs: 0, maxArgs: 0 }],
  ['追加', { kind: 'method', type: '无', params: [], minArgs: 1, maxArgs: 1 }],
  ['插入', { kind: 'method', type: '无', params: ['整数'], minArgs: 2, maxArgs: 2 }],
  ['删除', { kind: 'method', type: '无', params: ['整数'], minArgs: 1, maxArgs: 1 }],
  ['清空', { kind: 'method', type: '无', params: [], minArgs: 0, maxArgs: 0 }],
  ['含', { kind: 'method', type: '真假', params: ['?'], minArgs: 1, maxArgs: 1 }],
  ['查找', { kind: 'method', type: '整数', params: [], minArgs: 1, maxArgs: 1 }],
  ['排序', { kind: 'method', type: '无', params: [], minArgs: 0, maxArgs: 0 }],
  ['最大', { kind: 'method', type: '?', params: [], minArgs: 0, maxArgs: 0 }],
  ['最小', { kind: 'method', type: '?', params: [], minArgs: 0, maxArgs: 0 }],
  ['反转', { kind: 'method', type: '无', params: [], minArgs: 0, maxArgs: 0 }],
  ['切片', { kind: 'method', type: '列表:?', params: ['整数', '整数'], minArgs: 2, maxArgs: 2 }],
  ['去重', { kind: 'method', type: '无', params: [], minArgs: 0, maxArgs: 0 }],
  ['集合添加', { kind: 'method', type: '真假', params: [], minArgs: 1, maxArgs: 1 }],
  ['入队', { kind: 'method', type: '无', params: [], minArgs: 1, maxArgs: 1 }],
  ['入栈', { kind: 'method', type: '无', params: [], minArgs: 1, maxArgs: 1 }],
  ['出队', { kind: 'method', type: '?', params: [], minArgs: 0, maxArgs: 0 }],
  ['出栈', { kind: 'method', type: '?', params: [], minArgs: 0, maxArgs: 0 }],
  ...Array.from(LIST_QUERIES, (name): [string, BuiltinMember] => [
    name, {
      kind: 'method', type: name === '任一' || name === '全部' ? '真假' : '列表:?',
      params: [], minArgs: name === '归并' ? 2 : 1, maxArgs: name === '归并' ? 2 : 1,
    },
  ]),
])

const MAP_MEMBERS = new Map<string, BuiltinMember>([
  ['数量', { kind: 'field', type: '整数', params: [], minArgs: 0, maxArgs: 0 }],
  ['含', { kind: 'method', type: '真假', params: ['?'], minArgs: 1, maxArgs: 1 }],
  ['取值', { kind: 'method', type: '?', params: ['?', '?'], minArgs: 2, maxArgs: 2 }],
  ['条目', { kind: 'method', type: '列表:条目', params: [], minArgs: 0, maxArgs: 0 }],
  ['设置', { kind: 'method', type: '无', params: ['?', '?'], minArgs: 2, maxArgs: 2 }],
  ['删除', { kind: 'method', type: '无', params: ['?'], minArgs: 1, maxArgs: 1 }],
])

const ENTRY_MEMBERS = new Map<string, BuiltinMember>([
  ['键', { kind: 'field', type: '?', params: [], minArgs: 0, maxArgs: 0 }],
  ['值', { kind: 'field', type: '?', params: [], minArgs: 0, maxArgs: 0 }],
])

const ERROR_MEMBERS = new Map<string, BuiltinMember>([
  ['信息', { kind: 'field', type: '文本', params: [], minArgs: 0, maxArgs: 0 }],
  ['类型', { kind: 'field', type: '文本', params: [], minArgs: 0, maxArgs: 0 }],
])

// 空表表示类型确定但没有成员，null 表示还需要从项目声明中查找。
const NO_MEMBERS = new Map<string, BuiltinMember>()

function builtinMembers(t: Ty): Map<string, BuiltinMember> | null {
  if (t === '文本') return TEXT_MEMBERS
  if (isNumeric(t) || t === '真假' || t === '字符') return NO_MEMBERS
  if (t.startsWith('列表:')) return LIST_MEMBERS
  if (t.startsWith('表:')) return MAP_MEMBERS
  if (t.startsWith('条目:')) return ENTRY_MEMBERS
  if (t === '异常' || t.startsWith('异常:')) return ERROR_MEMBERS
  if (isArrayType(t) && t !== '[]') return ARRAY_MEMBERS
  return null
}

const ARRAY_MEMBERS = new Map<string, BuiltinMember>([
  ['长度', { kind: 'field', type: '整数', params: [], minArgs: 0, maxArgs: 0 }],
  ['添加', { kind: 'method', type: '无', params: ['?'], minArgs: 1, maxArgs: 1 }],
  ['删除', { kind: 'method', type: '无', params: ['整数'], minArgs: 1, maxArgs: 1 }],
  ['插入', { kind: 'method', type: '无', params: ['整数', '?'], minArgs: 2, maxArgs: 2 }],
])

function builtinMember(t: Ty, name: string): BuiltinMember | null {
  const table = builtinMembers(t)
  if (table === null) return null
  const m = table.get(name)
  if (m === undefined) return null
  let params = m.params
  if (t.startsWith('表:') || t.startsWith('条目:')) {
    const separator = t.indexOf(':', t.indexOf(':') + 1)
    const key = t.slice(t.indexOf(':') + 1, separator)
    const value = t.slice(separator + 1)
    if (t.startsWith('条目:')) return { ...m, type: name === '键' ? key : value }
    if (name === '条目') return { ...m, type: `列表:条目:${key}:${value}` }
    if (name === '取值') return { ...m, params: [key, value], type: value }
    if (name === '设置') return { ...m, params: [key, value] }
    if (name === '含' || name === '删除') return { ...m, params: [key] }
  }
  if (t.startsWith('列表:')) {
    const elem = listElem(t) ?? '?'
    if (name === '追加' || name === '含' || name === '查找' || name === '集合添加' || name === '入队' || name === '入栈') {
      params = [elem]
    } else if (name === '插入') {
      params = ['整数', elem]
    }
  }
  if (m.type === '?') return { ...m, params, type: listElem(t) ?? '?' }
  if (m.type === '列表:?') return { ...m, params, type: t }
  return { ...m, params }
}

function collectVisibleNames(ctx: Ctx, shape: Shape, names: Set<string>, staticOnly: boolean, aliases: Map<string, string>): void {
  for (const entries of [shape.fields, shape.props]) {
    for (const [name, m] of entries) if (m.isStatic === staticOnly && canAccess(ctx, m)) names.add(name)
  }
  for (const [name, methods] of shape.methodOverloads) {
    const visible = methods.find(m => m.isStatic === staticOnly && canAccess(ctx, m))
    if (!visible) continue
    names.add(name)
    if (visible.genericName) aliases.set(name, visible.genericName)
  }
}

function memberNames(t: Ty, ctx: Ctx, aliases: Map<string, string>): string[] {
  const table = builtinMembers(t)
  if (table !== null) return [...table.keys()]
  if (t.startsWith('枚举:')) {
    const s = ctx.shapes.get(t.slice(3))
    return s === undefined ? [] : [...s.enumItems]
  }
  if (t.startsWith('类型:')) {
    const s = ctx.shapes.get(t.slice(3))
    if (s === undefined) return []
    if (s.kind === 'enum') return [...s.enumItems]
    const out = new Set<string>()
    collectVisibleNames(ctx, s, out, true, aliases)
    return [...out]
  }
  const p = objParts(t)
  if (p !== null) return objectMemberNames(ctx, t, aliases)
  return []
}

type MemberUse = 'callee' | 'sequence' | 'write' | { args: Expr[]; argTypes: (Ty | null)[] }

function checkCallCorrection(ctx: Ctx, issue: Diagnostic, args: Expr[], argTypes: (Ty | null)[]): void {
  if (issue.quickFix?.kind !== 'replace') return
  const candidate = issue.quickFix.text
  const signatures = functionSignatures(ctx, candidate)
  const methods = !signatures && ctx.thisType ? findMethodsInObject(ctx, ctx.thisType, candidate) : []
  const builtin = ioFunctions.get(candidate)
  const alternatives = signatures ?? (methods.length || !builtin ? methods : [builtin])
  if (!alternatives.length) return
  const { selected, ambiguous } = rankOverloads(ctx, alternatives, args, argTypes)
  if (argTypes.includes(null) || argTypes.includes('无') || selected < 0 || ambiguous || (methods.length && !canAccess(ctx, methods[selected]))) {
    delete issue.quickFix
    issue.hint = `请核对函数名和实参，无法确定能否调用「${candidate}」。`
  }
}

// 先按正常调用规则选择重载，再检查访问权限。先滤掉私有重载可能错误地选中另一个公开方法。
function fitsMember(ctx: Ctx, t: Ty, name: string, nullSafe: boolean, use?: MemberUse): boolean {
  if (use === 'callee' || (nullSafe && use === 'write')) return false
  const staticOnly = t.startsWith('类型:')
  const owner = staticOnly && ctx.shapes.get(t.slice(3))
  if (owner && owner.kind === 'enum') return !use && owner.enumItems.has(name)
  const receiver = owner ? (owner.kind === 'struct' ? '结构:' : '类:') + owner.name : t
  const builtin = builtinMember(t, name)
  if (typeof use === 'object') {
    const { args, argTypes } = use
    if (argTypes.includes(null)) return false
    if (builtin) {
      if (builtin.kind !== 'method' || args.some(a => a.kind === 'named')) return false
      const sig = isArrayType(t) && builtin.params.includes('?')
        ? { ...builtin, params: builtin.params.map(type => type === '?' ? arrayElement(t) : type) } : builtin
      return rankOverloads(ctx, [sig], args, argTypes).selected >= 0
    }
    const methods = findMethodsInObject(ctx, receiver, name)
    const { selected, ambiguous } = rankOverloads(ctx, methods, args, argTypes)
    const method = methods[selected]
    return !!method && !ambiguous && method.isStatic === staticOnly && canAccess(ctx, method) &&
      (!nullSafe || isNullSafeResult(method.type))
  }
  if (builtin) return builtin.kind === 'field' && use !== 'write'
  const value = findInObject(ctx, receiver, name)
  if (!value || value.kind === 'method' || value.isStatic !== staticOnly || !canAccess(ctx, value)) return false
  if (use === 'write') return !value.isConst && !value.isReadonly && !value.unityAlias?.readonly
  return !value.writeOnly && (!nullSafe || isNullSafeResult(value.type))
}

function unknownMember(ctx: Ctx, t: Ty, member: Extract<Expr, { kind: 'member' }>, use?: MemberUse): void {
  const { line, col } = member.memberAt ?? member
  const name = member.name
  const label = t.startsWith('类:') || t.startsWith('结构:') || t.startsWith('接口:') || t.startsWith('类型:')
    ? t.slice(t.indexOf(':') + 1)
    : t
  const aliases = new Map<string, string>()
  const names = memberNames(t, ctx, aliases)
  const message = `类型「${label}」没有成员「${name}」`
  const temporaryArray = typeof use === 'object' && isArrayType(t) && member.target.kind !== 'name' && member.target.kind !== 'member'
  if (ctx.rows && names.length && !temporaryArray) {
    const match = correctionMatcher(name)
    const matches: RankedName[] = []
    for (const candidate of names) {
      const source = aliases.get(candidate) ?? candidate
      const fit = match(source)
      if (fit && !matches.some(m => m.name === source) && fitsMember(ctx, t, candidate, !!member.nullSafe, use))
        offerName(matches, source, fit.score)
    }
    if (matches.length) {
      const { hint, ...edit } = suggestName(ctx.rows, name, line, col, matches)
      err(ctx, message, line, col, hint, edit)
      return
    }
  }
  const shown = aliases.size ? [...new Set(names.map(n => aliases.get(n) ?? n))] : names
  const hint = shown.length ? `可用成员：${shown.slice(0, 12).join('、')}${shown.length > 12 ? '…' : ''}` : undefined
  err(ctx, message, line, col, hint)
}

function checkListQuery(
  e: Extract<Expr, { kind: 'call' }>, recv: Ty, name: string, argTypes: (Ty | null)[],
  env: ScopedBindings<Ty>, ctx: Ctx,
): Ty | null {
  const typeArgs = e.typeArgs ?? []
  const fold = name === '归并'
  let result = '真假'
  if (name === '映射' || name === '分组' || fold) {
    if (typeArgs.length !== 1) {
      err(ctx, `${name}需要指定一个${name === '分组' ? '键类型' : '结果类型'}`, e.line, e.col)
      return null
    }
    checkTypeRef(ctx, typeArgs[0])
    const declared = resolveTypeRef(typeArgs[0], ctx.shapes)
    if (declared === null || declared === '无') {
      err(ctx, `${name}需要有效的类型`, typeArgs[0].line, typeArgs[0].col)
      return null
    }
    if (name === '分组' && declared !== '文本' && declared !== '真假' && !isInteger(declared)) {
      err(ctx, '分组的键必须是文本、整数类型或真假', typeArgs[0].line, typeArgs[0].col)
      return null
    }
    result = declared
  } else if (typeArgs.length > 0) {
    err(ctx, `「${name}」不接受类型实参`, e.line, e.col)
    return null
  }
  const arity = fold ? 2 : 1
  checkArgs(ctx, `「${name}」`, arity, arity, e.args.length, e.line, e.col)
  if (e.args.length !== arity) return null
  if (fold) {
    if (e.args[0].kind === 'named' || e.args[0].kind === 'byref') {
      err(ctx, '归并的初值使用普通位置参数', e.args[0].line, e.args[0].col)
      return null
    }
    checkValue(ctx, '归并的初值', result, argTypes[0], e.args[0].line, e.args[0].col)
  }
  let callback = e.args[arity - 1]
  while (callback.kind === 'paren') callback = callback.expr
  const fn = callback.kind === 'name' && !env.has(callback.name) ? functionSignatures(ctx, callback.name)?.[0] : undefined
  const element = listElem(recv)
  if (element && isArrayType(element)) {
    err(ctx, `「${name}」暂不支持数组作为列表元素`, e.line, e.col, '可以用 遍历 逐个处理')
    return null
  }
  if (fold && isArrayType(result)) {
    err(ctx, '归并暂不支持数组作为累计结果', e.line, e.col, '可以用列表作为累计结果')
    return null
  }
  const parameters = fold ? `${result},${element}` : element
  if ((callback.kind !== 'lambda' && callback.kind !== 'name') ||
      argTypes[arity - 1] !== `函数:${parameters}->${result}` || fn?.modes.some((mode) => mode !== null)) {
    err(ctx, `「${name}」需要接收（${parameters}）并返回「${result}」的 Lambda 或普通函数`, callback.line, callback.col)
    return null
  }
  if (ctx.annotate) e.listQuery = true
  if (name === '映射') return `列表:${result}`
  if (name === '分组') return `表:${result}:${recv}`
  if (fold) return result
  return name === '筛选' ? recv : '真假'
}

function inferString(e: Expr, env: ScopedBindings<Ty>, ctx: Ctx): void {
  if (e.kind !== 'string') return
  for (const seg of e.segs) if (seg.kind === 'expr') infer(seg.expr, env, ctx)
}

function castAllowed(from: Ty, to: Ty): boolean {
  if (from === to) return true
  const numeric = (t: Ty): boolean => isNumeric(t)
  if (numeric(from) && numeric(to)) return true
  if (from === '整数' && to.startsWith('枚举:')) return true
  if (from.startsWith('枚举:') && to === '整数') return true
  if (from.startsWith('枚举:') && to.startsWith('枚举:')) return true
  if (to === '文本' && (isInteger(from) || from === '长小数' || from === '浮点数' || from === '十进制' || from === '真假' || from.startsWith('枚举:'))) return true
  if (from === '文本' && numeric(to)) return true
  if (from === '任意' && (to === '文本' || numeric(to) || isBoxedContainer(to))) return true
  if (from === '任意' && !to.endsWith('[]') && (to === '真假' || to.startsWith('类:') || to.startsWith('接口:') ||
      to.startsWith('结构:') || to.startsWith('枚举:'))) return true
  if (from === '空' && (to.startsWith('类:') || to.startsWith('接口:'))) return true
  if ((from.startsWith('类:') || from.startsWith('接口:')) && (to.startsWith('类:') || to.startsWith('接口:'))) return true
  return false
}

function taskCall(ctx: Ctx, e: Expr, type: Ty | null): Ty | null {
  if (ctx.regionDepth && type && isTask(type))
    err(ctx, '请在区域外启动任务，避免任务持有已释放的区域对象', e.line, e.col)
  return type
}

function taskOperand(ctx: Ctx, expr: Expr, type: Ty): void {
  if (type === '任务<无>') {
    err(ctx, '此任务没有结果，不能参与运算', expr.line, expr.col, '将等待任务写成单独一行')
    return
  }
  err(ctx, '任务不能直接参与运算', expr.line, expr.col, '先等待任务取得结果', awaitEdit(ctx, expr))
}

function checkInitializers(e: Extract<Expr, { kind: 'new' | 'copy' }>, shape: Shape | undefined, env: ScopedBindings<Ty>, ctx: Ctx): void {
  for (const init of e.inits ?? []) {
    const value = infer(init.value, env, ctx)
    if (!shape) continue
    const field = shape.fields.get(init.name) ?? (shape.bases.length ? findInObject(ctx, '类:' + shape.name, init.name) : null)
    if (field?.kind !== 'field') {
      err(ctx, `类型「${shape.name}」没有字段「${init.name}」`, init.line, init.col)
      continue
    }
    checkAccess(ctx, field, init.name, init)
    const protectedKind = field.isConst ? '常' : field.isReadonly ? '只读' : field.isStatic ? '静态' : undefined
    if (protectedKind) {
      const where = e.kind === 'copy' ? '复制更新' : '对象初始化'
      err(ctx, `${protectedKind}字段「${init.name}」不能在${where}里赋值`, init.line, init.col)
    }
    checkValue(ctx, `字段「${init.name}」的初始值`, field.type, value, init.value.line, init.value.col, init.value, !!field.boundMember)
  }
}

function checkPropertyUse(ctx: Ctx, e: Extract<Expr, { kind: 'name' | 'member' }>, sig: MemberSig, write: boolean, readBeforeWrite: boolean): void {
  if (sig.kind !== 'prop') return
  const at = e.kind === 'member' ? e.memberAt ?? e : e
  if (write && sig.isReadonly) err(ctx, `只读属性「${e.name}」没有 写 访问器`, at.line, at.col)
  if ((!write || readBeforeWrite) && sig.writeOnly) err(ctx, `只写属性「${e.name}」没有 取 访问器`, at.line, at.col)
}

function infer(e: Expr, env: ScopedBindings<Ty>, ctx: Ctx, use?: 'callee' | 'sequence' | 'write', readBeforeWrite = false): Ty | null {
  switch (e.kind) {
    case 'int': {
      const type = integerLiteralType(e.text)
      if (!type) err(ctx, '整数超出 64 位范围', e.line, e.col, '最大无符号长整数为 18446744073709551615，超长编号请用文本保存')
      return type
    }
    case 'float': return '长小数'
    case 'char': return '字符'
    case 'string':
      inferString(e, env, ctx)
      return '文本'
    case 'bool': return '真假'
    case 'null': return '空'
    case 'name': {
      const local = env.get(e.name)
      if (local !== undefined) {
        const prop = ctx.owner?.props.get(e.name)
        if (prop && env.get(e.name, ctx.memberScope) === undefined) checkPropertyUse(ctx, e, prop, use === 'write', readBeforeWrite)
        return local
      }
      if (ctx.thisType && ctx.owner?.bases.length) {
        const m = findInObject(ctx, ctx.thisType, e.name)
        if (m && m.kind !== 'method' && !m.isStatic) {
          checkAccess(ctx, m, e.name, e)
          checkPropertyUse(ctx, e, m, use === 'write', readBeforeWrite)
          if (ctx.annotate && m.boundMember) e.boundMember = m.boundMember
          return m.type
        }
      }
      const s = ctx.shapes.get(e.name)
      if (s !== undefined) {
        checkTypePath(ctx, s, e)
        ctx.linkType?.(e)
        return `类型:${e.name}`
      }
      const fns = functionSignatures(ctx, e.name)
      if (fns !== undefined && fns.length === 1) {
        if (fns[0].declaration) ctx.linkFunction?.(fns[0].declaration, e)
        return `函数:${fns[0].params.join(',')}->${fns[0].ret}`
      }
      return null
    }
    case 'this': return ctx.thisType
    case 'base': {
      const p = ctx.thisType === null ? null : objParts(ctx.thisType)
      if (p === null) return null
      const s = ctx.shapes.get(p.name)
      const b = s?.bases[0]
      return b === undefined ? null : `${p.kind === 'struct' ? '结构' : '类'}:${b}`
    }
    case 'value': return ctx.setterType ?? null
    case 'cast': {
      const target = resolveTypeRef(e.type, ctx.shapes)
      const source = infer(e.expr, env, ctx)
      if (source === '任意' && (e.type.kind === 'array' || isContainerName(e.type.name))) {
        checkContainerTarget(ctx, e.type, target)
        if (ctx.annotate) e.unboxContainer = true
      } else if (ctx.annotate && e.unboxContainer) {
        delete e.unboxContainer
      }
      if (target === null) return null
      if (target === '任意' && source !== '无') {
        checkValue(ctx, '显式转换', target, source, e.line, e.col, e.expr)
        return target
      }
      if (source !== null && !castAllowed(source, target)) {
        err(ctx, `不能把「${source}」转换成「${target}」`, e.line, e.col, '检查转换目标类型')
      }
      return target
    }
    case 'paren': return infer(e.expr, env, ctx, use)
    case 'binary': {
      if (e.op === '&&' || e.op === '||') {
        infer(e.left, env, ctx)
        const saved = new Set(ctx.nullVars)
        refineNull(e.left, e.op === '&&', ctx.nullVars, env)
        infer(e.right, env, ctx)
        ctx.nullVars = saved
        return '真假'
      }
      const l = infer(e.left, env, ctx)
      if (e.op === '是') {
        if (l !== '任意') err(ctx, `「是」左边必须是 任意，实际是「${l ?? '未知'}」`, e.line, e.col)
        if (e.right.kind !== 'name') err(ctx, '「是」右边必须是类型名', e.right.line, e.right.col)
        if (e.right.kind === 'name') {
          if (e.right.testType) {
            const target = resolveTypeRef(e.right.testType, ctx.shapes)
            checkContainerTarget(ctx, e.right.testType, target)
            return '真假'
          }
          const name = e.right.name
          if (isContainerName(name)) {
            const example = name === '表' || name === '字典' ? '文本, 任意' : '整数'
            err(ctx, `请写出「${name}」的完整类型`, e.right.line, e.right.col, `例如 ${name}<${example}>`)
            return '真假'
          }
          const shape = ctx.shapes.get(name)
          if (shape) {
            checkTypePath(ctx, shape, e.right)
            ctx.linkType?.(e.right, shape.qualified)
          }
          if (!lexical.typeTestNames.includes(name) &&
              (!shape || shape.kind === 'delegate' || shape.typeParams?.length)) {
            err(ctx, `「是」不支持类型「${name}」`, e.right.line, e.right.col)
          }
        }
        return '真假'
      }
      const r = infer(e.right, env, ctx)
      if (l?.startsWith('任务<') || r?.startsWith('任务<')) {
        const equal = e.op === '==' || e.op === '!='
        if (equal && l === r) return '真假'
        if (l && isTask(l)) taskOperand(ctx, e.left, l)
        if (r && isTask(r)) taskOperand(ctx, e.right, r)
        if (l && isTask(l) || r && isTask(r)) return null
      }
      if (e.op === '..') {
        if (l !== null && !isInteger(l)) err(ctx, `范围左边必须是整数，实际是「${l}」`, e.left.line, e.left.col)
        if (r !== null && !isInteger(r)) err(ctx, `范围右边必须是整数，实际是「${r}」`, e.right.line, e.right.col)
        return '列表:整数'
      }
      if (e.op === '??') {
        const nb = nullableBaseOf(l ?? '')
        if (nb !== null) {
          if (r === nb || r === l || r === '空') return r === nb ? nb : l
          if (l !== null && r !== null) checkValue(ctx, '?? 右边的值', l, r, e.right.line, e.right.col)
          return l
        }
        if (l !== null && !isObjectLike(l)) {
          err(ctx, `?? 左边必须是类、列表、表或可空值，实际是「${l}」`, e.line, e.col)
        }
        if (l !== null && r !== null) {
          checkValue(ctx, '?? 右边的值', l, r, e.right.line, e.right.col)
        }
        return l ?? r
      }
      if (ctx.annotate && (l === '无符号长整数' || r === '无符号长整数') && isInteger(l ?? '') && isInteger(r ?? '')) {
        e.uint64 = l !== '无符号长整数' ? 'right' : r !== '无符号长整数' ? 'left' : 'both'
      }
      if (['==', '!=', '<', '<=', '>', '>=', '且', '或'].includes(e.op)) {
        if (e.op === '==' || e.op === '!=') {
          const other = l === '空' ? r : r === '空' ? l : null
          if (other !== null && other !== '空' && !isObjectLike(other) && nullableBaseOf(other) === null) {
            err(ctx, `「${other}」不能和 空 比较`, e.line, e.col, '空 目前只能用于类、接口、列表、表、数组、委托、异常和可空值')
          }
          const lb = nullableBaseOf(l ?? '')
          const rb = nullableBaseOf(r ?? '')
          if (other === null && lb !== null && r !== null && r !== lb && rb !== lb) {
            err(ctx, `可空值「${l}」只能和「${lb}」或 空 比较`, e.line, e.col)
          }
          if (other === null && rb !== null && l !== null && l !== rb && lb !== rb) {
            err(ctx, `可空值「${r}」只能和「${rb}」或 空 比较`, e.line, e.col)
          }
        }
        return '真假'
      }
      if (e.op === '+' && (l === '文本' || r === '文本')) {
        if (ctx.annotate) e.textConcat = l !== '文本' ? 'right' : r !== '文本' ? 'left' : 'both'
        if (l !== '文本') checkTextPart(ctx, e.left, l)
        if (r !== '文本') checkTextPart(ctx, e.right, r)
        return '文本'
      }
      return arithmeticResult(e.op, l, r)
    }
    case 'unary': {
      const t = infer(e.operand, env, ctx, e.op === '++' || e.op === '--' ? 'write' : undefined, true)
      if (e.op === '等待') {
        if (!ctx.canAwait) err(ctx, '等待 只能用于异步函数或终端程序的顶层语句', e.line, e.col)
        if (ctx.regionDepth) err(ctx, '不能在区域内等待任务，请先离开区域', e.line, e.col)
        if (t && !isTask(t)) err(ctx, `等待 需要任务，实际是「${t}」`, e.line, e.col)
        return t && isTask(t) ? t.slice(3, -1) : null
      }
      if (t && isTask(t)) {
        taskOperand(ctx, e.operand, t)
        return null
      }
      if ((e.op === '++' || e.op === '--') && e.operand.kind === 'member' && isReadonlyAlias(ctx, e.operand)) {
        err(ctx, `Unity 成员「${e.operand.name}」是只读的`, e.line, e.col)
      }
      const minimum = signedMinimum(e)
      if (minimum) return minimum
      if (e.op === '-' && t === '无符号长整数') {
        err(ctx, '无符号长整数不能直接取负', e.line, e.col, '需要有符号值时，请先转为长整数')
      }
      return e.op === '!' ? '真假' : t
    }
    case 'postfix': {
      const t = infer(e.operand, env, ctx, 'write', true)
      if (e.operand.kind === 'member' && isReadonlyAlias(ctx, e.operand)) err(ctx, `Unity 成员「${e.operand.name}」是只读的`, e.line, e.col)
      return t
    }
    case 'assign': {
      const target = infer(e.target, env, ctx, 'write', e.op !== '=')
      const value = infer(e.value, env, ctx)
      if (ctx.annotate && target === '无符号长整数' && e.op !== '=' && isInteger(value ?? '')) e.uint64 = 'left'
      const constField = constFieldOf(e.target, env, ctx)
      if (constField !== null) err(ctx, `常字段「${constField}」不能赋值`, e.line, e.col, '常字段的值在声明处固定')
      if (e.target.kind === 'member' && isReadonlyAlias(ctx, e.target)) err(ctx, `Unity 成员「${e.target.name}」是只读的`, e.line, e.col)
      if (e.op === '+=' && target === '文本') {
        if (ctx.annotate) e.textConcat = value === '文本' ? 'both' : 'left'
        checkTextPart(ctx, e.value, value)
      } else checkValue(ctx, '赋值', target, value, e.line, e.col, e.value, 'boundMember' in e.target && !!e.target.boundMember)
      if (e.target.kind === 'name' && isNullTracked(target)) {
        setInferredNull(ctx, ctx.nullVars, e.target.name, definitelyNull(e.value, ctx))
      }
      if (e.op === '=' && e.target.kind === 'name') forgetFields(ctx, e.target.name)
      if (e.op === '=' && e.target.kind === 'member') {
        const key = memberKey(e.target)
        if (key !== null && isNullTracked(target)) {
          setInferredNull(ctx, ctx.nullFields, key, definitelyNull(e.value, ctx))
        }
      }
      if (ctx.regionDepth > 0 && e.op === '=' && isRegionValue(e.value, ctx) && !value?.startsWith('结构:')) {
        if (e.target.kind === 'name' && !ctx.regionVars.has(e.target.name)) {
          warn(ctx, `区域对象赋给了区域外的变量「${e.target.name}」`, e.line, e.col, '区域结束时对象会失效；需要长期保存时不要放进区域')
        } else if (e.target.kind === 'member' && !(e.target.target.kind === 'name' && ctx.regionVars.has(e.target.target.name))) {
          warn(ctx, `区域对象可能逃逸到字段「${e.target.name}」`, e.line, e.col, '区域结束时字段仍会指向已回收的内存')
        } else if (e.target.kind === 'index' && !(e.target.target.kind === 'name' && ctx.regionVars.has(e.target.target.name))) {
          warn(ctx, '区域对象可能逃逸到区域外的数组或表', e.line, e.col, '区域结束时容器仍会指向已回收的内存')
        }
      }
      return target
    }
    case 'cond': {
      infer(e.cond, env, ctx)
      const a = infer(e.then, env, ctx)
      const b = infer(e.else, env, ctx)
      if (a !== b || a === null) {
        const types = ctx.branchTypes ??= new WeakMap()
        types.set(e.then, a)
        types.set(e.else, b)
      }
      return a === b ? a : null
    }
    case 'named': return infer(e.value, env, ctx)
    case 'byref': return infer(e.expr, env, ctx)
    case 'call': {
      for (const a of e.args) {
        const path = valuePath(a)
        if (path !== null) forgetFields(ctx, path)
      }
      if (e.callee.kind === 'member') {
        const path = valuePath(e.callee.target)
        if (path !== null) forgetFields(ctx, path)
      }
      checkRegionCall(e, ctx, env)
      if (e.callee.kind === 'name' && ctx.nullVars.has(e.callee.name)) {
        err(ctx, `变量「${e.callee.name}」可能为 空，不能调用`, e.line, e.col, '先判断空引用')
        return null
      }
      if (e.callee.kind === 'name') {
        const revision = ctx.inferenceRevision
        const argTypes = e.args.map((a) => infer(a, env, ctx))
        const name = e.callee.name
        const local = env.get(name)
        const delegate = local?.startsWith('委托:') ? ctx.shapes.get(local.slice(3)) : undefined
        if (delegate?.delegateParams !== undefined) {
          const what = `委托「${name}」`
          const args = arrange(ctx, what, e.args, delegate.delegateParamNames ?? [], [], e.callee.line, e.callee.col)
          if (args !== null) {
            const count = delegate.delegateParams.length
            checkArgs(ctx, what, count, count, args.length, e.callee.line, e.callee.col)
            checkArgTypes(ctx, what, delegate.delegateParams, args, env, e.args, argTypes, revision)
          }
          return taskCall(ctx, e, delegate.delegateRet ?? null)
        }
        if (e.callee.name === '取可空值') {
          if (e.args.length !== 1) {
            err(ctx, '取可空值 需要正好一个参数', e.line, e.col)
            return null
          }
          const base = nullableBaseOf(argTypes[0] ?? '')
          if (base === null) err(ctx, `取可空值 的参数必须是可空值，实际是「${argTypes[0] ?? '未知'}」`, e.args[0].line, e.args[0].col)
          else if (e.args[0].kind === 'name' && ctx.nullVars.has(e.args[0].name)) {
            err(ctx, `可空值「${e.args[0].name}」可能为 空，不能直接取`, e.args[0].line, e.args[0].col, '先用 != 空 判断')
          }
          return base
        }
        const list = functionSignatures(ctx, e.callee.name)
        if (list === undefined) {
          const self = ctx.thisType === null ? null : objParts(ctx.thisType)
          const shape = self === null ? undefined : ctx.shapes.get(self.name)
          const methods = shape?.methodOverloads.get(e.callee.name) ??
            (shape?.bases.length && ctx.thisType ? findMethodsInObject(ctx, ctx.thisType, e.callee.name) : [])
          let m: MemberSig | undefined
          if (methods.length > 1) {
            const chosen = chooseMethod(ctx, methods, e.args, argTypes, e.callee.name, e.line, e.col)
            if (chosen === null) return null
            if (ctx.annotate) e.overload = chosen.index
            m = chosen.sig
          } else {
            m = methods[0] ?? shape?.methods.get(e.callee.name)
            if (ctx.annotate && m) e.overload = 0
          }
          if (m !== undefined) {
            if (ctx.annotate && m.declaringType) e.methodOwner = m.declaringType
            checkAccess(ctx, m, e.callee.name, e.callee)
            if (ctx.annotate && m.boundMember) e.callee.boundMember = m.boundMember
            if (!checkCallArguments(ctx, `方法「${m.genericName ?? e.callee.name}」`, m, e.args, argTypes, env, revision, e)) return m.type
            return taskCall(ctx, e, m.type)
          }
          if (ctx.nameFixes && !BUILTIN_NAMES.has(name)) {
            const issue = ctx.nameFixes.get(e.callee.line + ':' + e.callee.col)
            if (issue) checkCallCorrection(ctx, issue, e.args, argTypes)
          }
          if (BUILTIN_NAMES.has(e.callee.name) && e.args.some((a) => a.kind === 'named')) {
            err(ctx, `内建函数「${e.callee.name}」不支持命名参数`, e.line, e.col)
          }
          const io = ioFunctions.get(name)
          if (io) {
            const label = `「${name}」`
            checkArgs(ctx, label, io.minArgs, io.maxArgs, e.args.length, e.line, e.col)
            checkByrefArgs(ctx, label, e.args, [], e.line, e.col)
            checkArgTypes(ctx, label, io.params, e.args, env, e.args, argTypes, revision)
            if (name === '打印') checkOutputValues(ctx, name, e.args, argTypes)
            return io.ret
          }
          if (name.startsWith('JSON') && BUILTIN_NAMES.has(name)) {
            const count = name === 'JSON设置' ? 3 : name === 'JSON取值' || name === 'JSON取原文' ? 2 : 1
            checkArgs(ctx, name, count, count, e.args.length, e.line, e.col)
            if (name === 'JSON序列化') checkOutputValues(ctx, name, e.args, argTypes)
            else for (let i = 0; i < argTypes.length; i++) {
              const arg = e.args[i]
              checkValue(ctx, name + ' 的第 ' + (i + 1) + ' 个参数', '文本', argTypes[i], arg.line, arg.col, arg)
            }
            return name === 'JSON解析' ? '表:文本:文本' : '文本'
          }
          if (name === '全部完成' || name === '任一完成') {
            checkArgs(ctx, name, 1, 1, e.args.length, e.line, e.col)
            if (e.args.length !== 1) return null
            const element = listElem(argTypes[0] ?? '')
            if (!element || !isTask(element)) {
              err(ctx, name + ' 需要同一种任务组成的数组或列表', e.args[0].line, e.args[0].col,
                '例如「' + name + '([甲任务, 乙任务])」。空数组请先声明类型，如「任务[] 一组 = []」')
              return null
            }
            const inner = element.slice(3, -1)
            return taskCall(ctx, e, name === '任一完成' ? `任务<${element}>` :
              inner === '无' ? '任务<无>' : `任务<${arrayOf(inner)}>`)
          }
          if (name === '延时' || name === '限时等待' || name === '让出' || name === '任务完成' || name === '请求取消' || name === '已取消') {
            const timed = name === '限时等待'
            const min = timed ? 2 : name === '让出' ? 0 : 1
            checkArgs(ctx, name, min, timed || name === '延时' ? min + 1 : min, e.args.length, e.line, e.col)
            if (name === '任务完成') {
              if (argTypes[0] && !isTask(argTypes[0])) err(ctx, '任务完成 需要一个任务', e.line, e.col)
              return '真假'
            }
            if (timed && argTypes[0] && !isTask(argTypes[0]))
              err(ctx, '限时等待 的第一个参数需要任务', e.args[0].line, e.args[0].col)
            for (let i = timed ? 1 : 0; i < argTypes.length; i++) {
              const arg = e.args[i]
              const type = argTypes[i]
              const duration = timed ? i === 1 : i === 0 && name === '延时'
              if (duration && type && isNumeric(type) && !isInteger(type))
                err(ctx, name + ' 的毫秒数必须是整数', arg.line, arg.col)
              else checkValue(ctx, name + ' 的参数', duration ? '整数' : '取消源', type, arg.line, arg.col, arg)
            }
            if (timed) return taskCall(ctx, e, argTypes[0] && isTask(argTypes[0]) ? argTypes[0] : null)
            return name === '请求取消' ? '无' : name === '已取消' ? '真假' : '任务<无>'
          }
          return null
        }
        let fn: FnSig | undefined
        if (list.length === 1) {
          fn = list[0]
          if (ctx.annotate) e.overload = 0
        } else {
          const chosen = chooseOverload(ctx, list, e.args, argTypes, e.callee.name, e.line, e.col)
          if (chosen === null) return null
          fn = chosen.sig
          if (ctx.annotate) e.overload = chosen.index
        }
        if (fn === undefined) return null
        if (fn.declaration) ctx.linkFunction?.(fn.declaration, e.callee, e)
        if (!checkCallArguments(ctx, `函数「${fn.declaration?.genericName ?? e.callee.name}」`, fn, e.args, argTypes, env, revision, e)) return fn.ret
        return taskCall(ctx, e, fn.ret)
      }
      if (e.callee.kind === 'member') {
        const recv = infer(e.callee.target, env, ctx, 'sequence')
        const revision = ctx.inferenceRevision
        const argTypes = e.args.map((a) => infer(a, env, ctx))
        if (recv === null) return null
        if (e.callee.nullSafe && !recv.startsWith('类:') && !recv.startsWith('接口:') && !recv.startsWith('列表:') && !recv.startsWith('表:')) {
          err(ctx, '?. 左边必须是类、接口、列表或表对象', e.callee.line, e.callee.col)
          return null
        }
        const name = e.callee.name
        if (recv.startsWith('列表:') && LIST_QUERIES.has(name)) return checkListQuery(e, recv, name, argTypes, env, ctx)
        const b = builtinMember(recv, name)
        if (b !== null) {
          if (b.kind !== 'method') {
            err(ctx, `「${name}」不是方法，不能这样调用`, e.callee.line, e.callee.col)
            return null
          }
          if (e.args.some((a) => a.kind === 'named')) {
            err(ctx, `内建方法「${name}」不支持命名参数`, e.callee.line, e.callee.col)
            return b.type
          }
          checkArgs(ctx, `「${name}」`, b.minArgs, b.maxArgs, e.args.length, e.callee.line, e.callee.col)
          if (isArrayType(recv)) {
            if (e.callee.target.kind !== 'name' && e.callee.target.kind !== 'member') {
              err(ctx, '数组添加、删除、插入只支持数组变量或字段', e.callee.line, e.callee.col, '先把数组保存到变量，再修改它。')
            }
            const elem = arrayElement(recv)
            if (name === '添加') checkArgTypes(ctx, `「${name}」`, [elem], e.args, env, e.args, argTypes, revision)
            if (name === '插入') checkArgTypes(ctx, `「${name}」`, ['整数', elem], e.args, env, e.args, argTypes, revision)
          }
          checkArgTypes(ctx, `「${name}」`, b.params, e.args, env, e.args, argTypes, revision)
          if (ctx.annotate && (name === '删除' || name === '插入' || name === '添加')) {
            if (recv.startsWith('列表:')) e.sequence = 'list'
            else if (isArrayType(recv)) e.sequence = 'array'
          }
          if (ctx.annotate && recv === '文本' && TEXT_QUERIES.has(name)) e.textQuery = true
          return b.type
        }
        if (recv.startsWith('枚举:')) return null
        if (recv.startsWith('类型:')) {
          const typeName = recv.slice(3)
          const s = ctx.shapes.get(typeName)
          if (s === undefined || s.kind === 'enum') return null
          const methods = findMethodsInObject(ctx, `${s.kind === 'class' ? '类' : '结构'}:${typeName}`, name)
          let m: MemberSig | null
          if (methods.length > 1) {
            const chosen = chooseMethod(ctx, methods, e.args, argTypes, name, e.callee.line, e.callee.col)
            if (chosen === null) return null
            if (ctx.annotate) e.overload = chosen.index
            m = chosen.sig
          } else {
            if (ctx.annotate) e.overload = 0
            m = methods[0] ?? findInObject(ctx, `${s.kind === 'class' ? '类' : '结构'}:${typeName}`, name)
          }
          if (m === null) {
            unknownMember(ctx, recv, e.callee, { args: e.args, argTypes })
            return null
          }
          if (!m.isStatic) {
            err(ctx, `「${name}」不是静态方法，不能通过类型名调用`, e.callee.line, e.callee.col)
            return null
          }
          if (m.kind !== 'method') {
            err(ctx, `「${name}」不是方法，不能这样调用`, e.callee.line, e.callee.col)
            return null
          }
          bindMember(ctx, e.callee, m, e.args)
          if (ctx.annotate && m.declaringType) e.methodOwner = m.declaringType
          if (!checkCallArguments(ctx, `「${m.genericName ?? name}」`, m, e.args, argTypes, env, revision, e.callee)) return m.type
          return taskCall(ctx, e, m.type)
        }
        const p = objParts(recv)
        if (builtinMembers(recv) !== null) {
          unknownMember(ctx, recv, e.callee, { args: e.args, argTypes })
          return null
        }
        if (p !== null) {
          const methods = findMethodsInObject(ctx, recv, name)
          let m: MemberSig | null
          if (methods.length > 1) {
            const chosen = chooseMethod(ctx, methods, e.args, argTypes, name, e.callee.line, e.callee.col)
            if (chosen === null) return null
            m = chosen.sig
            // 父接口的重载一起参与选择，后端按声明者自己的序号查找。
            if (ctx.annotate) e.overload = m.interfaceOverload ?? chosen.index
          } else {
            if (ctx.annotate) e.overload = 0
            m = methods[0] ?? findInObject(ctx, recv, name)
          }
          if (m === null) {
            unknownMember(ctx, recv, e.callee, { args: e.args, argTypes })
            return null
          }
          if (m.kind !== 'method') {
            if (e.callee.nullSafe) {
              err(ctx, `「${name}」不是返回引用类型的方法，不能用 ?.`, e.callee.line, e.callee.col)
              return null
            }
            if (m.kind === 'field' && m.type.startsWith('委托:')) {
              checkAccess(ctx, m, name, e.callee.memberAt ?? e.callee)
              const d = ctx.shapes.get(m.type.slice(3))
              if (d?.delegateParams !== undefined) {
                const args = arrange(ctx, `委托「${m.type.slice(3)}」`, e.args, d.delegateParamNames ?? [], [], e.callee.line, e.callee.col)
                if (args === null) return d.delegateRet ?? null
                checkArgs(ctx, `委托「${m.type.slice(3)}」`, d.delegateParams.length, d.delegateParams.length, args.length, e.callee.line, e.callee.col)
                checkArgTypes(ctx, `委托「${m.type.slice(3)}」`, d.delegateParams, args, env, e.args, argTypes, revision)
              }
              return taskCall(ctx, e, d?.delegateRet ?? null)
            }
            err(ctx, `「${name}」是${m.kind === 'field' ? '字段' : '属性'}，不是方法`, e.callee.line, e.callee.col)
            return null
          }
          if (e.callee.nullSafe && !isNullSafeResult(m.type)) {
            err(ctx, `「${name}」的返回值不能为空，不能用 ?.`, e.callee.line, e.callee.col)
            return null
          }
          if (m.unityAlias?.static) err(ctx, `静态方法「${name}」要通过类型名调用`, e.callee.line, e.callee.col)
          bindMember(ctx, e.callee, m, e.args)
          if (ctx.annotate && m.declaringType) {
            e.methodOwner = m.declaringType
            // C# 会先查找子接口中可用的重载。保留 Csay 选中的父接口，泛型实例已带实参。
            if (p.kind === 'interface' && p.name !== m.declaringType && !m.boundMember && e.callee.csayType) {
              e.callee.boundMember = { type: e.callee.csayType, interfaceType: {
                kind: 'named', name: m.declaringType, typeArgs: [], line: 1, col: 1,
              } }
            }
          }
          if (!checkCallArguments(ctx, `「${m.genericName ?? name}」`, m, e.args, argTypes, env, revision, e.callee)) return m.type
          return taskCall(ctx, e, m.type)
        }
        return null
      }
      if (e.callee.kind === 'null') {
        err(ctx, '不能调用空值', e.callee.line, e.callee.col)
        return null
      }
      infer(e.callee, env, ctx, 'callee')
      for (const a of e.args) infer(a, env, ctx)
      return null
    }
    case 'member': {
      const path = memberKey(e)
      if (path !== null && env.get(path.slice(0, path.indexOf('.'))) === undefined) {
        if (!e.nullSafe && ctx.shapes.has(path)) {
          ctx.linkType?.(e, path)
          return `类型:${path}`
        }
        const dot = path.lastIndexOf('.')
        const owner = path.slice(0, dot)
        const item = path.slice(dot + 1)
        if (ctx.namespaces?.has(owner) && !ctx.namespaces.has(path) && !ctx.shapes.has(owner)) {
          unknownQualifiedType(ctx, path, e.memberAt ?? e)
          return null
        }
        const s = ctx.shapes.get(owner)
        if (s !== undefined && s.kind === 'enum') {
          if (e.target.kind === 'name') checkTypePath(ctx, s, e.target)
          if (e.target.kind === 'name' || e.target.kind === 'member') ctx.linkType?.(e.target, owner)
          if (s.enumItems.has(item)) return `枚举:${s.name}`
          unknownMember(ctx, `类型:${owner}`, e, use)
          return null
        }
      }
      if (e.nullSafe) {
        const recv = infer(e.target, env, ctx, 'sequence')
        if (recv === null) return null
        if (use === 'write') err(ctx, '不能通过 ?. 修改成员', e.line, e.col, '先判断对象不为空，再用 . 修改可写成员')
        if (!recv.startsWith('类:') && !recv.startsWith('接口:') && !recv.startsWith('列表:') && !recv.startsWith('表:') && !isArrayType(recv) && recv !== '异常' && !recv.startsWith('异常:')) {
          err(ctx, '?. 左边必须是类、接口、列表、表或数组对象', e.line, e.col)
          return null
        }
        if (recv === '异常' || recv.startsWith('异常:')) {
          if (e.name === '信息' || e.name === '类型') return '文本'
          err(ctx, `异常没有成员「${e.name}」`, e.line, e.col)
          return null
        }
        if ((recv.startsWith('列表:') || recv.startsWith('表:')) && (e.name === '数量' || e.name === '长度')) return '整数'
        if (isArrayType(recv) && e.name === '长度') return '整数'
        const m = findInObject(ctx, recv, e.name)
        if (m === null) {
          unknownMember(ctx, recv, e, use)
          return null
        }
        if (!isNullSafeResult(m.type)) {
          err(ctx, `「${e.name}」的${m.kind === 'method' ? '返回值' : '类型'}不能为空，不能用 ?.`, e.line, e.col)
          return null
        }
        if (m.unityAlias?.static) err(ctx, `静态成员「${e.name}」要通过类型名访问`, e.line, e.col)
        checkPropertyUse(ctx, e, m, use === 'write', readBeforeWrite)
        bindMember(ctx, e, m)
        return m.type
      }
      const recv = infer(e.target, env, ctx, 'sequence')
      if (recv === null) return null
      // 两个运行时都规定空数组引用的长度为零。下标访问仍需检查空值。
      if (isArrayType(recv) && e.name === '长度') {
        if (use === 'write') err(ctx, '数组长度是只读的', e.line, e.col, '用添加、插入或删除改变数组长度')
        return '整数'
      }
      if (e.target.kind === 'name' && ctx.nullVars.has(e.target.name)) {
        err(ctx, `变量「${e.target.name}」可能为 空，不能用 . 访问`, e.line, e.col, '先判断空引用，或改用 ?.')
        return null
      }
      if (e.target.kind === 'call' && definitelyNull(e.target, ctx)) {
        err(ctx, '表达式可能为 空，不能用 . 访问', e.line, e.col, '先判断空引用，或改用 ?.')
        return null
      }
      if (e.target.kind === 'null') {
        err(ctx, '不能用 . 访问空值', e.line, e.col, '先判断空引用，或改用 ?.')
        return null
      }
      if (!e.nullSafe && e.target.kind === 'member') {
        const key = memberKey(e.target)
        if (key !== null && ctx.nullFields.has(key)) {
          err(ctx, `字段「${key}」可能为 空，不能用 . 访问`, e.line, e.col, '先判断空引用，或改用 ?.')
          return null
        }
      }
      if (recv.startsWith('类型:')) {
        const typeName = recv.slice(3)
        const s = ctx.shapes.get(typeName)
        if (s === undefined) return null
        if (s.kind === 'enum') {
          if (s.enumItems.has(e.name)) return `枚举:${typeName}`
          unknownMember(ctx, recv, e, use)
          return null
        }
        const m = findInObject(ctx, `${s.kind === 'class' ? '类' : '结构'}:${typeName}`, e.name)
        if (m === null) {
          unknownMember(ctx, recv, e, use)
          return null
        }
        if (!m.isStatic) {
          err(ctx, `「${e.name}」不是静态成员，不能通过类型名访问`, e.line, e.col)
          return null
        }
        if (m.kind === 'method' && use !== 'callee') {
          err(ctx, `「${e.name}」是方法，需要写成 ${e.name}(...)`, e.line, e.col, '补上括号并传入参数')
          return null
        }
        checkPropertyUse(ctx, e, m, use === 'write', readBeforeWrite)
        bindMember(ctx, e, m)
        return m.type
      }
      const b = builtinMember(recv, e.name)
      if (b !== null) {
        if (use === 'write' && b.kind === 'field' && (e.name === '数量' || e.name === '长度')) {
          const hint = recv === '文本' ? '用截取、拼接或填充生成新的文本'
            : recv.startsWith('表:') ? '用设置或删除改变表中的条目数' : '用追加、插入、删除或清空改变列表中的元素数'
          err(ctx, `内建成员「${e.name}」是只读的`, e.line, e.col, hint)
        }
        if (b.kind === 'method' && use !== 'callee') {
          err(ctx, `「${e.name}」是方法，需要写成 ${e.name}(...)`, e.line, e.col, '补上括号并传入参数')
          return null
        }
        return b.type
      }
      if (recv.startsWith('枚举:')) {
        unknownMember(ctx, recv, e, use)
        return null
      }
      if (builtinMembers(recv) !== null) {
        unknownMember(ctx, recv, e, use)
        return null
      }
      const p = objParts(recv)
      if (p !== null) {
        const m = findInObject(ctx, recv, e.name)
        if (m === null) {
          unknownMember(ctx, recv, e, use)
          return null
        }
        if ((m.kind === 'prop' || m.unityAlias) && m.isStatic) {
          err(ctx, `静态成员「${e.name}」要通过类型名访问`, e.line, e.col)
          return null
        }
        if (m.kind === 'method' && use !== 'callee') {
          err(ctx, `「${e.name}」是方法，需要写成 ${e.name}(...)`, e.line, e.col, '补上括号并传入参数')
          return null
        }
        checkPropertyUse(ctx, e, m, use === 'write', readBeforeWrite)
        bindMember(ctx, e, m)
        return m.type
      }
      return null
    }
    case 'index': {
      const t = infer(e.target, env, ctx, 'sequence')
      const index = infer(e.index, env, ctx)
      if (use === 'write' && t === '文本')
        err(ctx, '文本下标是只读的', e.line, e.col, '用截取和拼接生成新文本，再赋给原变量')
      if (t !== null && (t === '文本' || t.startsWith('列表:') || isArrayType(t))) {
        if (ctx.annotate) e.sequence = t === '文本' ? 'text' : t.startsWith('列表:') ? 'list' : 'array'
        if (index !== null && index !== '?' && !isInteger(index))
          err(ctx, `下标应为整数，实际是「${index}」`, e.index.line, e.index.col)
      }
      if (e.target.kind === 'name' && ctx.nullVars.has(e.target.name)) {
        err(ctx, `变量「${e.target.name}」可能为 空，不能用 [] 访问`, e.line, e.col, '先判断空引用')
        return null
      }
      if (e.target.kind === 'call' && definitelyNull(e.target, ctx)) {
        err(ctx, '表达式可能为 空，不能用 [] 访问', e.line, e.col, '先判断空引用')
        return null
      }
      if (e.target.kind === 'null') {
        err(ctx, '不能用 [] 访问空值', e.line, e.col, '先判断空引用')
        return null
      }
      if (t === '文本') return '文本'
      return listElem(t ?? '') ?? (t !== null && t.startsWith('表:') ? t.slice(t.indexOf(':', 2) + 1) : null)
    }
    case 'copy': {
      const t = infer(e.target, env, ctx)
      const p = t === null ? null : objParts(t)
      if (p === null || p.kind === 'interface') {
        err(ctx, '只能复制类或结构对象', e.line, e.col)
        return null
      }
      checkInitializers(e, ctx.shapes.get(p.name), env, ctx)
      return t
    }
    case 'new': {
      if (e.type.kind === 'named') {
        const owner = ctx.shapes.get(e.type.name)
        if (owner?.template && !e.type.typeArgs.length) {
          err(ctx, `无法推断「${e.type.name}」的类型参数`, e.type.line, e.type.col,
            `请在「新 ${e.type.name}」后用尖括号写明 ${owner.typeParams!.length} 个类型实参`)
          for (const arg of e.args) infer(arg, env, ctx)
          return null
        }
        if (owner && e.type.typeArgs.length) checkTypeRef(ctx, e.type)
        else checkTypePath(ctx, owner, e.type)
      }
      const revision = ctx.inferenceRevision
      const argTypes = e.args.map((a) => infer(a, env, ctx))
      const t = resolveTypeRef(e.type, ctx.shapes)
      if (t === '取消源') {
        checkArgs(ctx, '取消源', 0, 0, e.args.length, e.line, e.col)
        if (e.inits?.length) err(ctx, '取消源 没有可初始化的字段', e.line, e.col)
      }
      if (t && isTask(t)) err(ctx, '请调用异步函数来创建任务', e.line, e.col)
      const p = t === null ? null : objParts(t)
      const shape = p ? ctx.shapes.get(p.name) : e.type.kind === 'named' && e.type.typeArgs.length ? ctx.shapes.get(e.type.name) : undefined
      if (shape?.kind === 'interface') err(ctx, `接口「${shape.name}」不能实例化`, e.line, e.col, '请创建实现该接口的类或结构')
      else if (!ctx.prelude && shape && (shape.origin ?? shape).modifiers?.includes('抽象') && !(ctx.unity && UNITY_PRELUDE_TYPES.has(shape.name)))
        err(ctx, `抽象类「${shape.name}」不能实例化`, e.line, e.col, '请创建实现了抽象方法的子类')
      if (e.inits?.length) checkInitializers(e, shape, env, ctx)
      if (shape?.ctors) {
        checkConstructor(ctx, shape, shape.ctors, e, env, e.args, argTypes, revision)
      } else if (p && e.args.length > 0) err(ctx, `类型「${p.name}」没有构造器，不能传参数`, e.line, e.col)
      return t
    }
    case 'array': {
      let task: Ty | null = null
      let common: Ty | null | undefined
      let other: Expr | undefined
      for (const el of e.elems) {
        const type = infer(el, env, ctx, use)
        if (ctx.annotate && type && isBoxedContainer(type)) (ctx.literalContainers ??= new WeakMap()).set(el, type)
        if (use === 'sequence' && common !== type) common = common === undefined ? type : null
        if (!task && type && isTask(type)) task = type
        else if (!type || type !== task) other ??= el
      }
      if (task && other) err(ctx, '任务数组中的元素必须是同一种任务', other.line, other.col)
      return task ? arrayOf(task) : common && common !== '空' ? arrayOf(common) : null
    }
    case 'lambda': {
      if (ctx.regionDepth > 0) {
        for (const name of lambdaReferences(e)) {
          if (ctx.regionVars.has(name)) {
            warn(ctx, `区域对象可能被 Lambda 捕获「${name}」`, e.line, e.col, 'Lambda 可能在区域结束后才执行')
            break
          }
        }
      }
      const inner = env.child()
      const paramTypes = e.params.map((p) => resolveTypeRef(p.type, ctx.shapes))
      if (paramTypes.some((t) => t === null)) return null
      e.params.forEach((p, i) => inner.set(p.name, paramTypes[i] as Ty))
      const body = e.body
      const oldAwait = ctx.canAwait
      ctx.canAwait = false
      if (body.kind === 'block') {
        const collector: { type: Ty | null; bareAt?: { line: number; col: number } } = { type: null }
        const oldRet = ctx.retType
        const oldLambda = ctx.lambdaReturn
        ctx.retType = null
        ctx.lambdaReturn = collector
        withNullScope(ctx, () => checkStmt(body, inner, ctx))
        ctx.lambdaReturn = oldLambda
        ctx.canAwait = oldAwait
        ctx.retType = oldRet
        if (collector.bareAt !== undefined && collector.type !== null) {
          err(ctx, 'Lambda 有返回值时不能使用不带值的 返回', collector.bareAt.line, collector.bareAt.col)
        }
        const ret = collector.type ?? '无'
        if (ctx.annotate) e.retType = ret
        return `函数:${(paramTypes as Ty[]).join(',')}->${ret}`
      }
      let bodyType: Ty | null = null
      withNullScope(ctx, () => { bodyType = infer(body, inner, ctx) })
      ctx.canAwait = oldAwait
      if (bodyType === null) return null
      if (ctx.annotate) e.retType = bodyType
      return `函数:${(paramTypes as Ty[]).join(',')}->${bodyType}`
    }
    default: return null
  }
}

function arrange(ctx: Ctx, what: string, args: Expr[], names: string[], defaults: (Expr | null)[], line: number, col: number): Expr[] | null {
  const r = arrangeArguments(args, names, defaults)
  if (r.error !== undefined) {
    err(ctx, `${what}${r.error}`, line, col)
    return null
  }
  return r.args
}

function checkArgs(ctx: Ctx, what: string, min: number, max: number, got: number, line: number, col: number): void {
  if (got >= min && got <= max) return
  const need = min === max ? `${min}` : `${min} 到 ${max}`
  err(ctx, `${what}需要 ${need} 个参数，实际给了 ${got} 个`, line, col)
}

function checkOutputValues(ctx: Ctx, name: string, args: Expr[], types: (Ty | null)[]): void {
  for (let i = 0; i < types.length; i++) {
    const type = types[i]
    if (!type) continue
    const arg = args[i]
    const label = `「${name}」第 ${i + 1} 个参数`
    if (type === '无') err(ctx, label + '没有返回值', arg.line, arg.col)
    else if (type === '任务<无>') err(ctx, label + '是没有结果的任务', arg.line, arg.col, '将等待任务写成单独一行')
    else if (isTask(type)) err(ctx, label + '仍是任务', arg.line, arg.col, '先等待任务取得结果', awaitEdit(ctx, arg))
  }
}

// 未绑定的泛型参数单独占一个类型位置。盒<文本?> 中的问号是实参的一部分。
function unresolvedType(type: Ty): boolean {
  return type.includes('?') && /(?:^|[:<(,])\?/.test(type)
}

function checkTextPart(ctx: Ctx, expr: Expr, type: Ty | null) {
  if (!type || unresolvedType(type) || type === '文本' || type === '字符' || type === '真假' || type === '任意' ||
      type === '空' || isNumeric(type) || type.startsWith('枚举:') && !type.endsWith('[]') ||
      type.startsWith('可空:') && !type.endsWith('[]')) return
  if (isTask(type)) return taskOperand(ctx, expr, type)
  if (ctx.unity && type !== '无') return
  err(ctx, `不能直接拼接「${type}」和文本`, expr.line, expr.col, '请先取出需要显示的字段或元素')
}

function isNumeric(t: Ty): boolean {
  return isInteger(t) || t === '浮点数' || t === '长小数' || t === '十进制'
}

function nullableBaseOf(t: Ty): string | null {
  return t.startsWith('可空:') ? t.slice(3) : null
}

function isNullableBase(t: Ty): boolean {
  return isNumeric(t) || t === '文本' || t === '真假' || t.startsWith('枚举:')
}

function isObjectLike(t: Ty): boolean {
  return t === '任意' || t.startsWith('类:') || t.startsWith('接口:') || t.startsWith('列表:') || t.startsWith('表:') || t.startsWith('委托:') || t.endsWith('[]') || t === '异常' || t.startsWith('异常:')
}

function isNullSafeResult(t: Ty): boolean {
  return t === '文本' || t.startsWith('类:') || t.startsWith('接口:') || t.startsWith('列表:') || t.startsWith('表:') || t.startsWith('委托:') || t === '异常' || t.startsWith('异常:') || t.endsWith('[]')
}

function isSubtype(ctx: Pick<Ctx, 'shapes'>, src: Ty, dst: Ty, seen?: Set<string>): boolean {
  if (src === dst) return true
  if (dst === '任意') return true
  if (src === '任意') return false
  if (src.startsWith('函数:') && dst.startsWith('委托:')) {
    const shape = ctx.shapes.get(dst.slice(3))
    if (shape === undefined || shape.delegateParams === undefined || shape.delegateRet === undefined) return false
    const arrow = src.lastIndexOf('->')
    if (arrow < 3) return false
    const paramsText = src.slice(3, arrow)
    const params = paramsText === '' ? [] : paramsText.split(',')
    const ret = src.slice(arrow + 2)
    return ret === shape.delegateRet && params.length === shape.delegateParams.length &&
      params.every((p, i) => p === shape.delegateParams![i])
  }
  if (isNumeric(src) && isNumeric(dst)) return true
  const srcNullable = nullableBaseOf(src)
  const dstNullable = nullableBaseOf(dst)
  if (src === '空' && dstNullable !== null) return true
  if (srcNullable !== null && dstNullable !== null) return srcNullable === dstNullable
  if (dstNullable !== null && src === dstNullable) return true
  if (src === '空') return isObjectLike(dst)
  if (isNumeric(src) || isNumeric(dst)) return false

  const sp = objParts(src)
  const dp = objParts(dst)
  if (sp === null || dp === null) return false
  seen ??= new Set<string>()
  if (seen.has(sp.name + '>' + dp.name)) return false
  seen.add(sp.name + '>' + dp.name)
  const shape = ctx.shapes.get(sp.name)
  if (shape === undefined) return false
  for (const b of shape.bases) {
    const bases = sp.kind === 'interface'
      ? [`接口:${b}`]
      : [`类:${b}`, `结构:${b}`, `接口:${b}`]
    for (const base of bases) {
      if (base === dst || isSubtype(ctx, base, dst, seen)) return true
    }
  }
  return false
}

function isContainerName(name: string): boolean {
  return lexical.containerNames.includes(name)
}

function checkContainerTarget(ctx: Ctx, type: TypeRef, target: Ty | null): void {
  checkTypeRef(ctx, type)
  let item = type
  while (item.kind === 'array' || isContainerName(item.name)) {
    if (item.kind === 'array') { item = item.elem; continue }
    const count = item.name === '表' || item.name === '字典' ? 2 : 1
    if (item.typeArgs.length !== count) {
      if (count === 1 || item.typeArgs.length > count)
        err(ctx, `「${item.name}」需要 ${count} 个类型参数`, item.line, item.col)
      return
    }
    if (count === 2 && resolveTypeRef(item.typeArgs[0], ctx.shapes) === null) {
      const key = item.typeArgs[0]
      err(ctx, `无法匹配表键类型「${typeRefLabel(key)}」`, key.line, key.col)
      return
    }
    item = item.typeArgs[count - 1]
  }
  const arity = ctx.shapes.get(item.name)?.typeParams?.length
  if (!target || !isBoxedContainer(target) || item.name === '无' || item.name === '空' ||
      (arity && arity !== item.typeArgs.length)) {
    err(ctx, `无法匹配类型「${typeRefLabel(type)}」`, item.line, item.col, '请写完整的容器类型，并检查元素类型名')
  }
}

function checkBoxing(ctx: Ctx, dst: Ty, src: Ty | null, expr: Expr): void {
  if (expr.kind === 'paren' || expr.kind === 'named')
    return checkBoxing(ctx, dst, src, expr.kind === 'paren' ? expr.expr : expr.value)
  if (dst === '任意') {
    if (expr.kind === 'cond' && ctx.branchTypes?.has(expr.then)) {
      // 两支可能有不同的运行时表示，先装箱选中的分支才能保留它自己的类型。
      if (ctx.annotate) expr.boxBranches = true
      for (const branch of [expr.then, expr.else])
        checkValue(ctx, '条件表达式', dst, ctx.branchTypes.get(branch) ?? null, branch.line, branch.col, branch)
      return
    }
    if (!ctx.annotate) return
    if (!src && expr.kind === 'array') {
      let item: Expr = expr
      let depth = 0
      while (item?.kind === 'array') { depth++; item = item.elems[0] }
      let type = ctx.literalContainers?.get(item) ?? '任意'
      while (depth-- > 0) type = arrayOf(type)
      expr.boxedShape = containerShape(type)
      return
    }
    const shape = src && isBoxedContainer(src) ? containerShape(src) : ''
    if (shape) expr.boxedShape = shape
    else delete expr.boxedShape
  } else if (expr.kind === 'array') {
    const elem = listElem(dst)
    if (elem && elem.includes('任意')) {
      for (const item of expr.elems) checkBoxing(ctx, elem, ctx.literalContainers?.get(item) ?? null, item)
    }
  }
}

function checkValue(ctx: Ctx, what: string, dst: Ty | null, src: Ty | null, line: number, col: number, expr?: Expr, generic = false): void {
  if (dst === null) return
  if (expr && (dst === '任意' || expr.kind === 'array')) checkBoxing(ctx, dst, src, expr)
  // 泛型的 T 在 C# 中只剩 List<T>，进入泛型成员前记录数组等类型区别。
  if (ctx.annotate && generic && expr && src !== '空' && isBoxedContainer(dst))
    checkBoxing(ctx, '任意', dst, expr)
  if (src === null) {
    if (expr?.kind === 'array' && expr.elems.length && isTask(listElem(dst) ?? '')) {
      err(ctx, what + '需要任务，数组里的值不是任务', expr.line, expr.col, '先调用异步函数，把返回的任务放入集合')
    }
    return
  }
  if (unresolvedType(dst) || unresolvedType(src)) return
  if (dst === '任意' && (isTask(src) || src === '取消源')) {
    err(ctx, `${what}不能把任务或取消源存入「任意」`, line, col, '请使用对应的任务类型或先等待结果')
    return
  }
  if (dst === '任意' && (src.startsWith('委托:') || src.startsWith('函数:'))) {
    err(ctx, `${what}是「${src}」，暂时不能放进「任意」`, line, col, '请使用相应的委托类型保存函数')
    return
  }
  if (isSubtype(ctx, src, dst)) return
  if (expr?.kind === 'array' && dst.startsWith('列表:') && src === arrayOf(dst.slice(3))) return
  if (isTask(src) && src.slice(3, -1) === dst) {
    const hint = ctx.canAwait ? '在任务前加「等待」取出结果' : '请在异步函数中等待任务取得结果'
    err(ctx, `${what}需要「${dst}」，这里得到的是任务`, expr?.line ?? line, expr?.col ?? col, hint, awaitEdit(ctx, expr))
    return
  }
  const label = (type: Ty): string => {
    if (type === '任务<无>') return '任务'
    if (type.startsWith('委托:')) return ctx.shapes.get(type.slice(3))?.delegateLabel ?? type
    if (type.startsWith('可空:')) return type.slice(3) + '?'
    return type.includes('<') ? objParts(type)?.name ?? type : type
  }
  err(ctx, `${what}的类型是「${label(src)}」，不能当成「${label(dst)}」使用`, line, col, '检查类型，或先用转换函数显式转换')
}

function argumentTypesByExpression(args: Expr[], types: (Ty | null)[]): Map<Expr, Ty | null> {
  const known = new Map<Expr, Ty | null>()
  args.forEach((arg, i) => known.set(unwrapNamed(arg), types[i]))
  return known
}

function checkConstructor(
  ctx: Ctx, shape: Shape, ctors: NonNullable<Shape['ctors']>,
  at: Extract<Expr, { kind: 'new' }> | Extract<Member, { kind: 'ctor' }>,
  env: ScopedBindings<Ty>, source: Expr[], types: (Ty | null)[], revision: number,
): void {
  const name = shape.name
  if (shape.typeParams?.length) {
    const type = at.kind === 'new' ? at.type : ctx.owner?.baseRefs?.find(b => b.kind === 'named' && b.name === name)
    if (type?.kind === 'named' && type.typeArgs.length === shape.typeParams.length) {
      const bindings = new Map(shape.typeParams.map((p, i) => [p, type.typeArgs[i]]))
      ctors = ctors.map(c => ({ ...c, params: c.genericParams!.map(p =>
        resolveTypeRef(substTypeRef(p.type, bindings), ctx.shapes) ?? '?') }))
    }
  }
  let ctor = ctors[0]
  if (ctors.length > 1) {
    const selected = chooseOverload(ctx, ctors, source, types, name, at.line, at.col)
    if (!selected) return
    ctor = selected.sig
    if (ctx.annotate) {
      if (at.kind === 'new') at.overload = selected.index
      else at.baseOverload = selected.index
    }
  }
  checkAccess(ctx, ctor, name, at)
  const what = `构造器「${name}」`
  const args = arrange(ctx, what, source, ctor.paramNames ?? [], ctor.defaults ?? [], at.line, at.col)
  if (!args) return
  checkArgs(ctx, what, ctor.minArgs, ctor.maxArgs, args.length, at.line, at.col)
  checkByrefArgs(ctx, what, args, ctor.modes ?? [], at.line, at.col)
  checkArgTypes(ctx, what, ctor.params, args, env, source, types, revision, !!shape.origin || !!shape.typeParams?.length)
  checkRegionCtor(ctor.declaringType ?? name, source, ctx)
}

function checkCallArguments(ctx: Ctx, label: string, sig: MemberSig | FnSig, source: Expr[],
  types: (Ty | null)[], env: ScopedBindings<Ty>, revision: number, at: { line: number; col: number }): boolean {
  const args = arrange(ctx, label, source, sig.paramNames ?? [], sig.defaults ?? [], at.line, at.col)
  if (args === null) return false
  checkArgs(ctx, label, sig.minArgs, sig.maxArgs, args.length, at.line, at.col)
  checkByrefArgs(ctx, label, args, sig.modes ?? [], at.line, at.col)
  checkArgTypes(ctx, label, sig.params, args, env, source, types, revision, 'boundMember' in sig && !!sig.boundMember)
  return true
}

function checkArgTypes(
  ctx: Ctx, what: string, params: Ty[], args: Expr[], env: ScopedBindings<Ty>,
  sourceArgs: Expr[], types: (Ty | null)[], revision: number, generic = false,
): void {
  // 默认值仍在原位置推断。流状态发生变化后，后续参数按新状态复查。
  const byExpression = revision === ctx.inferenceRevision && args !== sourceArgs
    ? argumentTypesByExpression(sourceArgs, types)
    : null
  for (let i = 0; i < args.length && i < params.length; i++) {
    const arg = args[i]
    let actual: Ty | null | undefined
    if (revision === ctx.inferenceRevision) {
      actual = args === sourceArgs ? types[i] : byExpression?.get(arg)
    }
    if (actual === undefined) actual = infer(arg, env, ctx)
    checkValue(ctx, `${what}第 ${i + 1} 个参数`, params[i], actual, arg.line, arg.col, arg, generic)
  }
}

function shapeTyOf(name: string, shapes: Map<string, Shape>): string {
  const s = shapes.get(name)
  if (s === undefined) return name
  const prefix = s.kind === 'class' ? '类' : s.kind === 'struct' ? '结构' : s.kind === 'interface' ? '接口' : s.kind === 'enum' ? '枚举' : '委托'
  return `${prefix}:${s.name}`
}

function satisfiesGenericConstraint(
  shapes: Map<string, Shape>, actual: string, constraint: TypeRef, seen: Set<string> = new Set(),
): boolean {
  const target = resolveTypeRef(constraint, shapes)
  if (target === null) return true
  if (actual === target) return true
  const parts = objParts(actual)
  if (parts === null || seen.has(parts.name)) return false
  seen.add(parts.name)
  const shape = shapes.get(parts.name)
  if (shape === undefined) return false
  return shape.bases.some((b) => satisfiesGenericConstraint(shapes, shapeTyOf(b, shapes), constraint, seen))
}

function substTypeRef(t: TypeRef, env: Map<string, TypeRef>): TypeRef {
  if (t.kind === 'array') return { ...t, elem: substTypeRef(t.elem, env) }
  // 实参属于调用方作用域。T -> T 或 T -> 列表<T> 中的 T 不能在被调方再次展开。
  if (env.has(t.name) && t.typeArgs.length === 0) return env.get(t.name)!
  return { ...t, typeArgs: t.typeArgs.map((a) => substTypeRef(a, env)) }
}

function satisfiesTypeConstraint(
  shapes: Map<string, Shape>, actual: TypeRef, expected: TypeRef, seen: Set<string> = new Set(),
): boolean {
  if (typeRefLabel(actual) === typeRefLabel(expected)) return true
  if (actual.kind !== 'named' || expected.kind !== 'named') return false
  const simple = resolveTypeRef(actual, shapes)
  if (simple !== null) return satisfiesGenericConstraint(shapes, simple, expected)
  const shape = shapes.get(actual.name)
  if (shape === undefined) return true
  if (shape.baseRefs === undefined) return false
  const key = typeRefLabel(actual)
  if (seen.has(key)) return false
  seen.add(key)
  const env = new Map<string, TypeRef>()
  ;(shape.typeParams ?? []).forEach((p, i) => {
    if (actual.typeArgs[i] !== undefined) env.set(p, actual.typeArgs[i])
  })
  return shape.baseRefs.some((b) => satisfiesTypeConstraint(shapes, substTypeRef(b, env), expected, seen))
}

function checkTypePath(ctx: Ctx, shape: Shape | undefined, at: { name: string; line: number; col: number }): void {
  if (!shape && ctx.namespaces && at.name.includes('.')) {
    const path = at.name.replace(/\?$/, '')
    if (ctx.namespaces.has(path.slice(0, path.indexOf('.'))) && !ctx.shapes.has(path)) unknownQualifiedType(ctx, path, at)
  }
  if (shape?.alternative && at.name === shape.name) {
    err(ctx, `类型「${at.name}」存在多个同名声明`, at.line, at.col,
      `请写完整类型名，例如「${shape.qualified}」或「${shape.alternative}」`)
  }
}

function unknownQualifiedType(ctx: Ctx, path: string, at: { line: number; col: number }): void {
  const prefix = path.slice(0, path.lastIndexOf('.') + 1)
  const names: string[] = []
  for (const key of ctx.shapes.keys()) {
    if (!key.startsWith(prefix) || key.includes('.', prefix.length)) continue
    names.push(key.slice(prefix.length))
    if (names.length === 8) break
  }
  err(ctx, `找不到类型「${path}」`, at.line, at.col,
    names.length ? '可用类型：' + names.join('、') : '检查命名空间路径和引入的文件')
}

function checkTypeRef(ctx: Ctx, t: TypeRef, genericArgument = false): void {
  if (t.kind === 'array') {
    checkTypeRef(ctx, t.elem, genericArgument)
    return
  }
  if (t.name === '任意') {
    return
  }
  const shape = ctx.shapes.get(t.name)
  if (genericArgument && !ctx.unity && !shape && !ctx.owner?.typeParams?.includes(t.name) &&
      !t.name.includes('.') && !t.typeArgs.length && resolveTypeRef(t, ctx.shapes) === null) {
    err(ctx, `找不到类型「${t.name}」`, t.line, t.col, '检查类型名称和引入的文件')
    return
  }
  for (const a of t.typeArgs) checkTypeRef(ctx, a, genericArgument || !!shape?.template)
  if (!ctx.shapes.has(t.name)) {
    if (t.name === '任务' && (t.typeArgs.length > 1 || (t.typeArgs[0]?.kind === 'named' && t.typeArgs[0].name === '无')))
      err(ctx, '有结果写 任务<结果类型>，无结果直接写 任务', t.line, t.col)
    if (t.name === '取消源' && t.typeArgs.length) err(ctx, '取消源 不需要类型参数', t.line, t.col)
  }
  const signature = builtinCallable(t, ctx.shapes.has(t.name))
  const signatureError = signature && callableTypeError(signature)
  if (signatureError) err(ctx, signatureError, t.line, t.col)
  checkTypePath(ctx, shape, t)
  if (shape && t.typeArgs.length !== (shape.typeParams?.length ?? 0)) {
    const count = shape.typeParams?.length ?? 0
    err(ctx, count ? `泛型「${t.name}」需要 ${count} 个类型参数` : `「${t.name}」不接受类型参数`, t.line, t.col)
    return
  }
  if (shape?.typeParams !== undefined && t.typeArgs.length > 0) {
    let bindings: Map<string, TypeRef> | undefined
    shape.typeParams.forEach((p, i) => {
      const constraints = shape.typeConstraints?.[p] ?? []
      if (constraints.length === 0 || i >= t.typeArgs.length) return
      const actual = t.typeArgs[i]
      for (const constraint of constraints) {
        bindings ??= new Map(shape.typeParams!.map((param, index) => [param, t.typeArgs[index]]))
        const expected = substTypeRef(constraint, bindings)
        if (!satisfiesTypeConstraint(ctx.shapes, actual, expected)) {
          err(ctx, `类型实参「${typeRefLabel(actual)}」不满足泛型参数「${p}」的约束「${typeRefLabel(expected)}」`, actual.line, actual.col)
          return
        }
      }
    })
  }
  if (t.name !== '表' && t.name !== '字典') return
  if (t.typeArgs.length < 2) {
    err(ctx, '表 需要两个类型参数：键类型和值类型', t.line, t.col)
    return
  }
  const k = resolveTypeRef(t.typeArgs[0], ctx.shapes)
  const v = resolveTypeRef(t.typeArgs[1], ctx.shapes)
  if (k !== null && k !== '文本' && k !== '真假' && !isInteger(k)) {
    err(ctx, `表的键只支持 文本、整数或真假类型，实际是「${k}」`, t.typeArgs[0].line, t.typeArgs[0].col)
  }
  if (v !== null && !isMapValue(v)) {
    err(ctx, `表的值不支持类型「${v}」`, t.typeArgs[1].line, t.typeArgs[1].col)
  }
}

function isConstDefault(e: Expr, shapes: Map<string, Shape>): boolean {
  switch (e.kind) {
    case 'int':
    case 'float':
    case 'char':
    case 'bool':
    case 'null':
      return true
    case 'string':
      return e.segs.every((s) => s.kind === 'text')
    case 'unary':
      return (e.op === '+' || e.op === '-' || e.op === '!') && isConstDefault(e.operand, shapes)
    case 'binary':
      return !['=', '+=', '-=', '*=', '/=', '%=', '??='].includes(e.op) &&
        isConstDefault(e.left, shapes) && isConstDefault(e.right, shapes)
    case 'paren':
      return isConstDefault(e.expr, shapes)
    case 'cast':
      return isConstDefault(e.expr, shapes)
    case 'member':
      return e.target.kind === 'name' && shapes.get(e.target.name)?.kind === 'enum'
    default:
      return false
  }
}

function checkByrefArgs(ctx: Ctx, what: string, args: Expr[], modes: ('ref' | 'out' | null)[], line: number, col: number): void {
  args.forEach((a, i) => {
    const mode = modes[i] ?? null
    if (mode === null) {
      if (a.kind === 'byref') err(ctx, `${what} 的参数不是引用/输出参数`, a.line, a.col)
      return
    }
    const label = mode === 'ref' ? '引用' : '输出'
    if (a.kind !== 'byref') {
      err(ctx, `${what} 的第 ${i + 1} 个参数需要 ${label} 变量`, line, col)
      return
    }
    if (a.mode !== mode) {
      err(ctx, `${what} 的第 ${i + 1} 个参数需要 ${label}`, a.line, a.col)
      return
    }
    if (a.expr.kind !== 'name') {
      err(ctx, `${what} 的 ${label} 实参必须是变量`, a.line, a.col)
    }
  })
}

function paramsOf(params: Param[], ctx: Ctx): { params: Ty[]; paramNames: string[]; defaults: (Expr | null)[]; modes: ('ref' | 'out' | null)[]; minArgs: number; maxArgs: number } | null {
  let sawDefault = false
  for (const p of params) {
    checkTypeRef(ctx, p.type)
    if (p.mode !== undefined && p.def !== null) {
      err(ctx, '引用/输出参数不能有默认值', p.def.line, p.def.col)
    }
    if (p.mode !== undefined && p.type.kind === 'array') {
      err(ctx, '引用/输出暂不支持数组参数', p.type.line, p.type.col)
    }
    if (p.def !== null) {
      sawDefault = true
      if (!isConstDefault(p.def, ctx.shapes)) {
        err(ctx, '默认参数必须是常量表达式', p.def.line, p.def.col, '默认值不能引用参数、局部变量或调用函数')
      }
    } else if (sawDefault) {
      err(ctx, '默认参数必须放在参数表末尾', p.type.line, p.type.col, '把没有默认值的参数放到前面')
    }
  }
  const types = params.map((p) => resolveTypeRef(p.type, ctx.shapes))
  if (types.some((t) => t === null)) return null
  params.forEach((p, i) => {
    if (p.def === null || types[i] === null) return
    const actual = infer(p.def, new ScopedBindings(), ctx)
    if (actual !== null) checkValue(ctx, `参数「${p.name}」的默认值`, types[i], actual, p.def.line, p.def.col)
  })
  const firstDefault = params.findIndex((p) => p.def !== null)
  return {
    params: types as Ty[],
    paramNames: params.map((p) => p.name),
    defaults: params.map((p) => p.def),
    modes: params.map((p) => p.mode ?? null),
    minArgs: firstDefault < 0 ? params.length : firstDefault,
    maxArgs: params.length,
  }
}

function checkFunctionBody(s: Stmt, env: ScopedBindings<Ty>, ctx: Ctx): void {
  if (ctx.analysis && s.kind === 'block') ctx.analysis.checkBody(s, ctx, () => checkStmt(s, env, ctx))
  else checkStmt(s, env, ctx)
}

function checkTaskPolling(cond: Expr, body: Stmt, env: ScopedBindings<Ty>, ctx: Ctx): void {
  if (body.kind !== 'block' || body.stmts.some(s => s.kind !== 'empty' && s.kind !== 'continue')) return
  let inverted = false
  for (;;) {
    if (cond.kind === 'paren') cond = cond.expr
    else if (cond.kind === 'unary' && cond.op === '!') {
      inverted = !inverted
      cond = cond.operand
    } else if (cond.kind === 'binary' && (cond.op === '==' || cond.op === '!=')) {
      const literal = cond.right.kind === 'bool' ? cond.right : cond.left
      if (literal.kind !== 'bool') return
      if (literal.value === (cond.op === '!=')) inverted = !inverted
      cond = literal === cond.right ? cond.left : cond.right
    } else break
  }
  if (!inverted || cond.kind !== 'call' || cond.callee.kind !== 'name' ||
      cond.callee.name !== '任务完成' || cond.args.length !== 1) return
  const shadowed = (name: string) => env.get(name) || functionSignatures(ctx, name) ||
    (ctx.thisType && findMethodsInObject(ctx, ctx.thisType, name).length)
  if (shadowed('任务完成')) return
  const { line, col } = cond.callee
  const row = ctx.rows?.at(line)
  const start = row && row.offset + utf16Offset(row.text, col - 1)
  const range = start === undefined ? undefined : { start, end: start + '任务完成'.length }
  let quickFix: Diagnostic['quickFix']
  // 任一完成只等结束，不传播原任务的异常，也不用在定时器到期前不断让出。
  const input = cond.args[0]
  if (ctx.canAwait && !ctx.regionDepth && !shadowed('任一完成') &&
      input.kind === 'name' && isTask(env.get(input.name) ?? '')) {
    const open = ctx.rows?.at(body.line)
    if (open) {
      const offset = utf16Offset(open.text, body.col - 1)
      if (/^[{｛「]/.test(open.text.slice(offset))) {
        const at = open.offset + offset + 1
        quickFix = { kind: 'insert', start: at, end: at, text: `等待 任一完成([${input.name}]);` }
      }
    }
  }
  warn(ctx, '空循环反复检查「任务完成」可能让程序卡住', line, col,
    '查询状态不会推进就绪队列。请在异步函数或终端顶层等待任务。只关心是否结束时，可用「等待 任一完成([原任务]);」。', { range, quickFix })
}

function checkStmt(s: Stmt, env: ScopedBindings<Ty>, ctx: Ctx): void {
  switch (s.kind) {
    case 'var': {
      // 省略实参的两处类型来自同一次构造推断。失败时只在构造表达式处报告。
      if (!(s.type.kind === 'named' && !s.type.typeArgs.length && s.init?.kind === 'new' &&
          s.init.type.kind === 'named' && s.init.type.name === s.type.name && ctx.shapes.get(s.type.name)?.template))
        checkTypeRef(ctx, s.type)
      const init = s.init === null ? null : infer(s.init, env, ctx)
      const declared = resolveTypeRef(s.type, ctx.shapes)
      if (declared !== null && s.init !== null) checkValue(ctx, `变量「${s.name}」`, declared, init, s.line, s.col, s.init)
      const t = declared ?? init
      if (t !== null) env.set(s.name, t)
      if (isNullTracked(t ?? undefined)) {
        if (s.init !== null && definitelyNull(s.init, ctx)) ctx.nullVars.add(s.name)
        else ctx.nullVars.delete(s.name)
      } else {
        ctx.nullVars.delete(s.name)
      }
      if (ctx.regionDepth > 0 && isRegionType(t ?? undefined)) ctx.regionVars.add(s.name)
      return
    }
    case 'expr': {
      const type = infer(s.expr, env, ctx)
      if (type && isTask(type) && s.expr.kind === 'call')
        warn(ctx, '此任务没有等待或保存，异常可能无人处理', s.line, s.col,
          '在异步上下文等待调用，或把任务保存到变量中稍后等待', awaitEdit(ctx, s.expr))
      return
    }
    case 'return': {
      if (ctx.finallyBase !== undefined) err(ctx, '不能从 最终 块返回，请把 返回 写在 试 或 捕获 中', s.line, s.col)
      if (ctx.lambdaReturn !== null) {
        const collector = ctx.lambdaReturn
        if (s.value === null) {
          collector.bareAt = { line: s.line, col: s.col }
          return
        }
        const value = infer(s.value, env, ctx)
        if (collector.type === null) collector.type = value
        else checkValue(ctx, 'Lambda 返回值', collector.type, value, s.line, s.col)
        if (ctx.regionDepth > 0 && isRegionValue(s.value, ctx)) {
          warn(ctx, '区域对象从区域返回', s.value.line, s.value.col, '区域结束时对象会失效；返回前先复制或改用移出区域')
        }
        return
      }
      if (ctx.canAwait && ctx.retType && ctx.retType !== '无' && s.value === null) {
        err(ctx, `异步函数需要返回「${ctx.retType}」类型的值`, s.line, s.col)
        return
      }
      if (ctx.retType === '无' && s.value !== null) {
        err(ctx, '这个函数没有返回值，不能返回一个值', s.line, s.col)
        infer(s.value, env, ctx)
        return
      }
      const value = s.value === null ? null : infer(s.value, env, ctx)
      if (ctx.annotate && ctx.retType && value && value !== ctx.retType && isInteger(value) && isInteger(ctx.retType))
        s.integerCast = ctx.retType
      if (s.value !== null) checkValue(ctx, '返回值', ctx.retType, value, s.line, s.col, s.value)
      if (ctx.regionDepth > 0 && s.value !== null && isRegionValue(s.value, ctx)) {
        warn(ctx, '区域对象从区域返回', s.value.line, s.value.col, '区域结束时对象会失效；返回前先复制或改用移出区域')
      }
      return
    }
    case 'if': {
      const before = new Set(ctx.nullVars)
      const beforeFields = new Set(ctx.nullFields)
      infer(s.cond, env, ctx)
      const thenState = new Set(before)
      refineNull(s.cond, true, thenState, env)
      const elseState = new Set(before)
      refineNull(s.cond, false, elseState, env)
      const thenFields = new Set(beforeFields)
      refineNullFields(s.cond, true, thenFields)
      const elseFields = new Set(beforeFields)
      refineNullFields(s.cond, false, elseFields)
      ctx.nullVars = thenState
      ctx.nullFields = thenFields
      const regionThen = new Set(ctx.regionVars)
      checkStmt(s.then, env.child(), ctx)
      restoreRegionVars(ctx, regionThen)
      const afterThen = ctx.nullVars
      const afterThenFields = ctx.nullFields
      restoreScoped(afterThen, before, directVarNames(s.then))
      ctx.nullVars = elseState
      ctx.nullFields = elseFields
      const regionElse = new Set(ctx.regionVars)
      if (s.els !== null) checkStmt(s.els, env.child(), ctx)
      restoreRegionVars(ctx, regionElse)
      const afterElse = ctx.nullVars
      const afterElseFields = ctx.nullFields
      if (s.els !== null) restoreScoped(afterElse, before, directVarNames(s.els))
      // 没有空值信息时不再遍历分支。此时 ctx 已指向 else 的独立状态。
      if (!afterThen.size && !afterThenFields.size && !afterElse.size && !afterElseFields.size) return
      if (!fallsThrough(s.then)) return
      if (s.els && !fallsThrough(s.els)) {
        ctx.nullVars = afterThen
        ctx.nullFields = afterThenFields
      } else {
        ctx.nullVars = mergeNullStates(afterThen, afterElse)
        ctx.nullFields = mergeNullStates(afterThenFields, afterElseFields)
      }
      return
    }
    case 'while': {
      const before = new Set(ctx.nullVars)
      infer(s.cond, env, ctx)
      checkTaskPolling(s.cond, s.body, env, ctx)
      const bodyState = new Set(ctx.nullVars)
      refineNull(s.cond, true, bodyState, env)
      const regionBefore = new Set(ctx.regionVars)
      const breaks = { loop: true, states: [] as Set<string>[] }
      ctx.breakStack.push(breaks)
      ctx.nullVars = bodyState
      checkStmt(s.body, env.child(), ctx)
      ctx.breakStack.pop()
      restoreRegionVars(ctx, regionBefore)
      let after = new Set(before)
      addNullAfterLoop(s.cond, after, env)
      for (const st of breaks.states) after = mergeNullStates(after, st)
      ctx.nullVars = after
      return
    }
    case 'dowhile': {
      const before = new Set(ctx.nullVars)
      const regionBefore = new Set(ctx.regionVars)
      const breaks = { loop: true, states: [] as Set<string>[] }
      ctx.breakStack.push(breaks)
      checkStmt(s.body, env.child(), ctx)
      ctx.breakStack.pop()
      restoreRegionVars(ctx, regionBefore)
      infer(s.cond, env, ctx)
      checkTaskPolling(s.cond, s.body, env, ctx)
      let after = new Set(before)
      addNullAfterLoop(s.cond, after, env)
      for (const st of breaks.states) after = mergeNullStates(after, st)
      ctx.nullVars = after
      return
    }
    case 'for': {
      const before = new Set(ctx.nullVars)
      const regionBefore = new Set(ctx.regionVars)
      const inner = env.child()
      if (s.init !== null) checkStmt(s.init, inner, ctx)
      const bodyState = new Set(ctx.nullVars)
      if (s.cond !== null) {
        infer(s.cond, inner, ctx)
        if (!s.step.length) checkTaskPolling(s.cond, s.body, inner, ctx)
        refineNull(s.cond, true, bodyState, inner)
      }
      for (const st of s.step) infer(st, inner, ctx)
      const breaks = { loop: true, states: [] as Set<string>[] }
      ctx.breakStack.push(breaks)
      ctx.nullVars = bodyState
      checkStmt(s.body, inner.child(), ctx)
      ctx.breakStack.pop()
      restoreRegionVars(ctx, regionBefore)
      let after = new Set(before)
      if (s.cond !== null) addNullAfterLoop(s.cond, after, inner)
      for (const st of breaks.states) after = mergeNullStates(after, st)
      ctx.nullVars = after
      return
    }
    case 'foreach': {
      const before = new Set(ctx.nullVars)
      const regionBefore = new Set(ctx.regionVars)
      const it = infer(s.iter, env, ctx, 'sequence')
      if (it && it !== '?' && it !== '文本' && !listElem(it))
        err(ctx, `遍历需要数组、列表或文本，实际是「${it}」`, s.iter.line, s.iter.col,
          it.startsWith('表:') ? '遍历表时请使用 表名.条目()' : undefined)
      if (ctx.annotate && it) {
        if (it.startsWith('列表:')) s.sequence = 'list'
        else if (isArrayType(it)) s.sequence = 'array'
        else if (it === '文本') s.sequence = 'text'
      }
      const inner = env.child()
      if (s.elemType !== null) checkTypeRef(ctx, s.elemType)
      const declared = s.elemType === null ? null : resolveTypeRef(s.elemType, ctx.shapes)
      const source = iterationSource(s.iter)
      const actual = it === '文本' ? '文本' : listElem(it ?? '')
      if (source.kind === 'array' && !source.elems.length && !declared)
        err(ctx, '无法从空数组推断遍历元素的类型', source.line, source.col, '请写出元素类型，例如 遍历 (整数 项 在 [])')
      if (it === '文本' && s.elemType?.kind === 'named' && s.elemType.name === '条目')
        err(ctx, '遍历文本时每项都是文本', s.elemType.line, s.elemType.col, '省略条目类型，写成 遍历 (字 在 正文)')
      else if (declared && declared !== '条目') checkValue(ctx, '遍历元素', declared, actual, s.iter.line, s.iter.col)
      const elem = declared === null || declared === '条目' ? actual ?? declared : declared
      if (elem !== null) inner.set(s.name, elem)
      if (ctx.regionDepth > 0 && isRegionType(elem ?? undefined)) ctx.regionVars.add(s.name)
      ctx.breakStack.push({ loop: true, states: [] })
      checkStmt(s.body, inner, ctx)
      ctx.breakStack.pop()
      restoreRegionVars(ctx, regionBefore)
      ctx.nullVars = before
      return
    }
    case 'switch': {
      const before = new Set(ctx.nullVars)
      const subjectType = infer(s.subject, env, ctx)
      if (ctx.annotate && subjectType && isInteger(subjectType)) s.integerSubject = subjectType
      checkLabels(s.clauses, subjectType, ({ line, col }, message, swap) =>
        err(ctx, message, line, col, undefined, swap ? swapRangeEdit(ctx, line, col) : undefined))
      const states: Set<string>[] = []
      ctx.breakStack.push({ loop: false, states: [] })
      for (const c of s.clauses) {
        ctx.nullVars = new Set(before)
        const regionBefore = new Set(ctx.regionVars)
        if (c.label !== null) {
          if (c.label.kind === 'binary' && c.label.op === '..') {
            if (!isInteger(subjectType ?? '')) err(ctx, '只有整数 选择 可以使用范围分支', c.label.line, c.label.col)
            const left = infer(c.label.left, env, ctx)
            const right = infer(c.label.right, env, ctx)
            if ((left !== null && !isInteger(left)) || (right !== null && !isInteger(right))) err(ctx, '范围分支的两端必须是整数', c.label.line, c.label.col)
          } else {
            const labelType = infer(c.label, env, ctx)
            if (subjectType === '文本') {
              if (labelType !== '文本') err(ctx, '文本 选择 的 情况 必须是文本', c.label.line, c.label.col)
            } else if (isInteger(subjectType ?? '')) {
              if (labelType !== null && !isInteger(labelType)) err(ctx, '整数 选择 的 情况 必须是整数', c.label.line, c.label.col)
            } else if (subjectType !== null && subjectType.startsWith('枚举:')) {
              if (labelType !== subjectType) err(ctx, `选择 的 情况 必须是「${subjectType}」`, c.label.line, c.label.col)
            } else {
              err(ctx, `选择 不支持「${subjectType ?? '未知'}」类型`, s.subject.line, s.subject.col)
            }
          }
        }
        checkStmt({ kind: 'block', stmts: c.stmts, line: c.line, col: c.col }, env.child(), ctx)
        restoreRegionVars(ctx, regionBefore)
        states.push(new Set(ctx.nullVars))
      }
      ctx.breakStack.pop()
      ctx.nullVars = states.length === 0 ? before : states.reduce(mergeNullStates)
      return
    }
    case 'continue':
      if (ctx.finallyBase !== undefined && !ctx.breakStack.slice(ctx.finallyBase).some(b => b.loop))
        err(ctx, '跳过 不能离开 最终 块', s.line, s.col)
      return
    case 'break': {
      if (ctx.finallyBase === ctx.breakStack.length) err(ctx, '跳出 不能离开 最终 块', s.line, s.col)
      const top = ctx.breakStack[ctx.breakStack.length - 1]
      if (top !== undefined) top.states.push(new Set(ctx.nullVars))
      return
    }
    case 'throw': infer(s.value, env, ctx); return
    case 'try': {
      const before = new Set(ctx.nullVars)
      ctx.nullVars = new Set(before)
      checkStmt(s.body, env.child(), ctx)
      const states: Set<string>[] = [new Set(ctx.nullVars)]
      for (const c of s.catches) {
        ctx.nullVars = new Set(before)
        const inner = env.child()
        checkTypeRef(ctx, c.type)
        const t = resolveTypeRef(c.type, ctx.shapes)
        if (t !== null) inner.set(c.name, t)
        if (c.filter) {
          const oldAwait = ctx.canAwait
          ctx.canAwait = false
          const ft = infer(c.filter, inner, ctx)
          ctx.canAwait = oldAwait
          if (ft !== '真假') err(ctx, '捕获 的过滤条件必须是真假值', c.filter.line, c.filter.col)
        }
        checkStmt(c.body, inner, ctx)
        restoreScoped(ctx.nullVars, before, [c.name])
        states.push(new Set(ctx.nullVars))
      }
      ctx.nullVars = states.reduce(mergeNullStates)
      if (s.fin !== null) {
        const oldFinally = ctx.finallyBase
        ctx.finallyBase = ctx.breakStack.length
        checkStmt(s.fin, env.child(), ctx)
        ctx.finallyBase = oldFinally
      }
      return
    }
    case 'block': {
      const before = new Set(ctx.nullVars)
      const regionBefore = new Set(ctx.regionVars)
      const inner = env.child()
      for (const st of s.stmts) checkStmt(st, inner, ctx)
      restoreScoped(ctx.nullVars, before, directVarNames(s))
      restoreRegionVars(ctx, regionBefore)
      return
    }
    case 'region': {
      const before = new Set(ctx.regionVars)
      ctx.regionDepth++
      checkStmt(s.body, env.child(), ctx)
      ctx.regionDepth--
      restoreRegionVars(ctx, before)
      return
    }
    case 'using': {
      const t = infer(s.target, env, ctx)
      const o = t === null ? null : objParts(t)
      if (t !== null && (o === null || o.kind !== 'class')) {
        err(ctx, '使用 的目标必须是类对象', s.target.line, s.target.col, '使用 只用于带 关闭() 方法的类')
      } else if (t !== null && o) {
        const m = implementation(ctx, ctx.shapes.get(o.name), '关闭', { kind: 'method', params: [] })
        if (!m && findMethodsInObject(ctx, t, '关闭').length) {
          err(ctx, '关闭 方法不能带参数', s.target.line, s.target.col, '请提供一个无参的 关闭() 重载')
        } else if (!m) {
          err(ctx, `类「${o.name}」没有 关闭 方法，不能用于 使用`, s.target.line, s.target.col, '给类加一个无参 关闭() 方法')
        } else if (m.isStatic) {
          err(ctx, '使用 不能调用静态 关闭 方法', s.target.line, s.target.col)
        } else {
          checkAccess(ctx, m, '关闭', s.target)
        }
      }
      checkStmt(s.body, env.child(), ctx)
      return
    }
    case 'localFunc': {
      ctx.analysis?.nestedDeclaration()
      checkTypeRef(ctx, s.ret)
      const sig = paramsOf(s.params, ctx)
      const ret = resolveTypeRef(s.ret, ctx.shapes) ?? '无'
      if (sig !== null) addFnSig(ctx, s.name, { ...sig, ret })
      const inner = env.child()
      if (sig !== null) for (let i = 0; i < s.params.length; i++) inner.set(s.params[i].name, sig.params[i])
      const old = ctx.thisType
      const oldRet = ctx.retType
      const oldLambda = ctx.lambdaReturn
      const oldAwait = ctx.canAwait
      ctx.canAwait = !!s.modifiers?.includes('异步')
      ctx.retType = ctx.canAwait ? asyncResult(ctx, s, ret) : ret
      ctx.lambdaReturn = null
      withNullScope(ctx, () => {
        seedNullParams(s.params, ctx)
        const nullArgs = ctx.nullParams.get(ctx.flowNames?.get(s.name) ?? s.name)
        if (nullArgs !== undefined) {
          for (const i of nullArgs) {
            const p = s.params[i]
            if (p !== undefined) ctx.nullVars.add(p.name)
          }
        }
        checkFunctionBody(s.body, inner, ctx)
      })
      ctx.thisType = old
      ctx.canAwait = oldAwait
      ctx.retType = oldRet
      ctx.lambdaReturn = oldLambda
      return
    }
    default: return
  }
}

function seedNullParams(params: Param[], ctx: Ctx): void {
  for (const p of params) {
    if (p.def !== null && definitelyNull(p.def, ctx)) ctx.nullVars.add(p.name)
  }
}

function checkMemberModifiers(m: Member, ctx: Ctx): void {
  const mods = 'modifiers' in m ? m.modifiers : []
  const access = mods.filter((x) => x === '公开' || x === '私有' || x === '保护' || x === '内部')
  if (access.length > 1) {
    err(ctx, `成员「${m.name}」只能有一个访问修饰符`, m.line, m.col, '公开、私有、保护和内部只能选一个')
  }
  if (mods.includes('密封')) {
    err(ctx, `成员「${m.name}」不能使用 密封`, m.line, m.col, '密封只能用于类')
  }
  if (m.kind !== 'field' && mods.includes('常')) {
    err(ctx, `成员「${m.name}」的 常 只能用于字段`, m.line, m.col)
  }
  if (m.kind !== 'field' && m.kind !== 'prop' && mods.includes('只读')) {
    err(ctx, `成员「${m.name}」的 只读 只能用于字段或属性`, m.line, m.col)
  }
  if (m.kind !== 'method' && (mods.includes('虚拟') || mods.includes('覆盖') || mods.includes('抽象'))) {
    err(ctx, `成员「${m.name}」的 虚拟/覆盖/抽象 只能用于方法`, m.line, m.col)
  }
  if (m.kind === 'ctor' && mods.some((x) => x !== '公开' && x !== '私有' && x !== '保护' && x !== '内部')) {
    err(ctx, `构造器「${m.name}」只能使用访问修饰符`, m.line, m.col)
  }
  if (m.kind === 'method' && mods.includes('静态') && (mods.includes('虚拟') || mods.includes('覆盖') || mods.includes('抽象'))) {
    err(ctx, `静态方法「${m.name}」不能是虚拟、覆盖或抽象方法`, m.line, m.col)
  }
  if (m.kind === 'method' && mods.includes('抽象') && mods.includes('私有')) {
    err(ctx, `抽象方法「${m.name}」不能是私有方法`, m.line, m.col)
  }
  if (m.kind === 'prop' && mods.includes('只读') && m.accessors.some((a) => a.kind === 'set')) {
    err(ctx, `只读属性「${m.name}」不能有 写 访问器`, m.line, m.col)
  }
}

function constantKind(e: Expr): 'num' | 'text' | 'bool' | 'char' | null {
  switch (e.kind) {
    case 'int': case 'float': return 'num'
    case 'char': return 'char'
    case 'string': return e.segs.every((seg) => seg.kind === 'text') ? 'text' : null
    case 'bool': return 'bool'
    case 'paren': return constantKind(e.expr)
    case 'unary': {
      const k = constantKind(e.operand)
      if (k === null) return null
      if (e.op === '!') return k === 'bool' ? 'bool' : null
      if (e.op === '-' || e.op === '+') return k === 'num' || k === 'char' ? k : null
      return null
    }
    case 'binary': {
      const l = constantKind(e.left)
      const r = constantKind(e.right)
      if (l === null || r === null) return null
      if (e.op === '&&' || e.op === '||' || e.op === '且' || e.op === '或') {
        return l === 'bool' && r === 'bool' ? 'bool' : null
      }
      if (['==', '!=', '<', '<=', '>', '>='].includes(e.op)) return 'bool'
      if (['+', '-', '*', '/', '%'].includes(e.op)) {
        return l === 'text' || r === 'text' ? null : 'num'
      }
      return null
    }
    default: return null
  }
}

function checkConstField(m: Extract<Member, { kind: 'field' }>, ctx: Ctx): void {
  if (m.init === null) {
    err(ctx, `常字段「${m.name}」必须在声明处初始化`, m.line, m.col)
    return
  }
  const kind = constantKind(m.init)
  if (kind === null) {
    err(ctx, `常字段「${m.name}」的初始值必须是编译期常量`, m.init.line, m.init.col, '可以使用字面量、括号和常量运算')
    return
  }
  const t = resolveTypeRef(m.type, ctx.shapes)
  if (t === null) return
  const ok = t === '文本'
    ? kind === 'text'
    : t === '真假'
      ? kind === 'bool'
      : t === '字符'
        ? kind === 'char'
        : isNumeric(t) && (kind === 'num' || kind === 'char')
  if (!ok) {
    err(ctx, `常字段「${m.name}」的初始值类型与字段类型「${t}」不匹配`, m.init.line, m.init.col)
  }
}


function constFieldOf(target: Expr, env: ScopedBindings<Ty>, ctx: Ctx): string | null {
  if (target.kind === 'name') {
    if (ctx.thisType !== null) {
      const p = objParts(ctx.thisType)
      if (p !== null) {
        const f = ctx.shapes.get(p.name)?.fields.get(target.name)
        if (f?.isConst === true) return target.name
      }
    }
    const s = ctx.shapes.get(target.name)
    if (s !== undefined) {
      for (const [name, f] of s.fields) if (f.isConst === true) return name
    }
    return null
  }
  if (target.kind !== 'member') return null
  const t = infer(target.target, env, ctx)
  let shape: Shape | undefined
  if (t !== null && t.startsWith('类型:')) shape = ctx.shapes.get(t.slice(3))
  else if (t !== null) {
    const p = objParts(t)
    if (p !== null) shape = ctx.shapes.get(p.name)
  }
  const f = shape?.fields.get(target.name)
  return f?.isConst === true ? target.name : null
}

function isTask(type: Ty): boolean {
  return type.startsWith('任务<') && type.endsWith('>')
}

// 空值分析只合并能继续执行的分支。异步返回值检查另需允许常驻循环。
function fallsThrough(s: Stmt, asyncReturn = false): boolean {
  switch (s.kind) {
    case 'block': return s.stmts.every(st => fallsThrough(st, asyncReturn))
    case 'return': case 'throw': return false
    case 'break': case 'continue': return asyncReturn
    case 'if': return !s.els || fallsThrough(s.then, asyncReturn) || fallsThrough(s.els, asyncReturn)
    case 'region': case 'using': return fallsThrough(s.body, asyncReturn)
    case 'try': return (!s.fin || fallsThrough(s.fin, asyncReturn)) &&
      (fallsThrough(s.body, asyncReturn) || s.catches.some(c => fallsThrough(c.body, asyncReturn)))
    case 'switch': return !asyncReturn || !s.clauses.some(c => c.label === null) ||
      s.clauses.some(c => !c.nextLabel && c.stmts.every(st => fallsThrough(st, true)))
    case 'while': case 'dowhile': case 'for':
      return !asyncReturn || (!!s.cond && (s.cond.kind !== 'bool' || !s.cond.value))
    default: return true
  }
}

function asyncResult(ctx: Ctx, fn: { params: Param[]; line: number; col: number; body: Stmt | null }, ret: Ty | null): Ty | null {
  if (fn.params.some(p => p.mode)) err(ctx, '异步函数不能带引用或输出参数，请直接返回结果', fn.line, fn.col)
  if (!ret || !isTask(ret)) {
    err(ctx, '无法确定异步结果类型，请检查返回类型和同名的「任务」声明', fn.line, fn.col)
    return null
  }
  const result = ret.slice(3, -1)
  if (result !== '无' && fn.body && fallsThrough(fn.body, true)) {
    err(ctx, `异步函数的部分路径没有返回「${result}」`, fn.line, fn.col)
  }
  return result
}

function checkMemberDecl(m: Member, env: ScopedBindings<Ty>, ctx: Ctx): void {
  checkMemberModifiers(m, ctx)
  if (m.kind === 'field') {
    checkTypeRef(ctx, m.type)
    if (m.init !== null) {
      const value = infer(m.init, env, ctx)
      const type = resolveTypeRef(m.type, ctx.shapes)
      if (type && (isTask(type) || isTask(listElem(type) ?? '')))
        checkValue(ctx, `字段「${m.name}」`, type, value, m.init.line, m.init.col, m.init)
    }
    if (m.modifiers.includes('常')) checkConstField(m, ctx)
  } else if (m.kind === 'prop') {
    checkTypeRef(ctx, m.type)
    const oldThis = ctx.thisType
    if (m.modifiers.includes('静态')) ctx.thisType = null
    const oldRet = ctx.retType
    const type = resolveTypeRef(m.type, ctx.shapes)
    for (const a of m.accessors) {
      ctx.retType = a.kind === 'get' ? type : '无'
      ctx.setterType = a.kind === 'set' ? type : undefined
      withNullScope(ctx, () => checkStmt(a.body, env.child(), ctx))
    }
    ctx.setterType = undefined
    ctx.retType = oldRet
    ctx.thisType = oldThis
  } else if (m.kind === 'method' || m.kind === 'ctor') {
    const inner = env.child()
    const sig = paramsOf(m.params, ctx)
    if (sig !== null) for (let i = 0; i < m.params.length; i++) inner.set(m.params[i].name, sig.params[i])
    const oldRet = ctx.retType
    ctx.retType = m.kind === 'method' ? resolveTypeRef(m.ret, ctx.shapes) : null
    const oldAwait = ctx.canAwait
    ctx.canAwait = m.kind === 'method' && m.modifiers.includes('异步')
    if (ctx.canAwait) ctx.retType = asyncResult(ctx, m, ctx.retType)
    if (m.kind === 'method') checkTypeRef(ctx, m.ret)
    if (m.body !== null) {
      withNullScope(ctx, () => {
        seedNullParams(m.params, ctx)
        if (m.kind === 'ctor' && ctx.owner && (ctx.owner.bases.length || m.baseArgs?.length)) {
          const baseName = ctx.owner.kind === 'class' && ctx.owner.bases.find(name => ctx.shapes.get(name)?.kind === 'class')
          const base = baseName ? ctx.shapes.get(baseName) : undefined
          if (base?.ctors) {
            const args = m.baseArgs ?? []
            const revision = ctx.inferenceRevision
            const types = args.map(a => infer(a, inner, ctx))
            checkConstructor(ctx, base, base.ctors, m, inner, args, types, revision)
          } else if (m.baseArgs?.length && (ctx.owner.kind === 'struct' || ctx.owner.bases.every(name => ctx.shapes.get(name)?.kind === 'interface'))) {
            err(ctx, `「${m.name}」没有可以接收参数的基类构造器`, m.line, m.col)
          }
        }
        if (m.kind === 'method') {
          const ownerKey = ctx.thisType === null ? null : `方法:${m.name}@${ctx.thisType}`
          const nullArgs = (ownerKey === null ? undefined : ctx.nullParams.get(ownerKey))
            ?? ctx.nullParams.get(`方法:${m.name}`)
          if (nullArgs !== undefined) {
            for (const i of nullArgs) {
              const p = m.params[i]
              if (p !== undefined) ctx.nullVars.add(p.name)
            }
          }
        }
        checkFunctionBody(m.body as Stmt, inner, ctx)
      })
    }
    ctx.retType = oldRet
    ctx.canAwait = oldAwait
  } else if (m.kind === 'ifaceMethod') {
    checkTypeRef(ctx, m.ret)
    paramsOf(m.params, ctx)
  } else if (m.kind === 'ifaceProp') {
    checkTypeRef(ctx, m.type)
  }
}

function checkDuplicateMembers(members: Member[], ctx: Ctx): void {
  const seen = new Map<string, Member>()
  let signatures: Map<string, Set<string>> | undefined
  for (const m of members) {
    const prev = seen.get(m.name)
    if (prev === undefined) {
      seen.set(m.name, m)
      continue
    }
    const bothMethods = (prev.kind === 'method' || prev.kind === 'ifaceMethod') && (m.kind === 'method' || m.kind === 'ifaceMethod')
    if (bothMethods || (prev.kind === 'ctor' && m.kind === 'ctor')) {
      const sigKeyOf = (x: Extract<Member, { kind: 'method' | 'ifaceMethod' | 'ctor' }>): string =>
        x.params.map((p) => resolveTypeRef(p.type, ctx.shapes) ?? typeRefLabel(p.type)).join('|')
      signatures ??= new Map()
      let keys = signatures.get(m.name)
      if (!keys) signatures.set(m.name, keys = new Set([sigKeyOf(prev)]))
      const signature = sigKeyOf(m)
      if (keys.has(signature)) {
        err(ctx, `${m.kind === 'ctor' ? '构造器' : '方法'}「${m.name}」的重载签名重复`, m.line, m.col)
      }
      keys.add(signature)
      continue
    }
    err(ctx, `成员「${m.name}」重复定义`, m.line, m.col, '字段、属性和方法不能同名')
  }
}

// 以当前可见类型表为单位遍历继承图，避免多文件工程重复检查同一条继承链。
const inheritanceChecks = new WeakMap<Map<string, Shape>, { checked: Set<Shape>; cycles: Map<Shape, string> }>()

function inheritanceCycle(shapes: Map<string, Shape>, root: Shape): string | undefined {
  let state = inheritanceChecks.get(shapes)
  if (!state) inheritanceChecks.set(shapes, state = { checked: new Set(), cycles: new Map() })
  if (state.checked.has(root)) return state.cycles.get(root)
  const chain = [{ type: root, next: 0 }]
  const active = new Map([[root, 0]])
  while (chain.length) {
    const current = chain[chain.length - 1]
    if (current.next >= current.type.bases.length) {
      state.checked.add(current.type)
      active.delete(current.type)
      chain.pop()
      continue
    }
    // 按声明判断继承环，避免 A<T> : A<列表<T>> 产生无穷多个实参组合。
    const name = current.type.bases[current.next++]
    const base = shapes.get(name.includes('<') ? name.slice(0, name.indexOf('<')) : name)
    if (!base || !base.bases.length || state.checked.has(base)) continue
    const at = active.get(base)
    if (at !== undefined) {
      const cycle = chain.slice(at).map(entry => entry.type.name)
      state.cycles.set(current.type, [...cycle, base.name].join(' → '))
      continue
    }
    active.set(base, chain.length)
    chain.push({ type: base, next: 0 })
  }
  return state.cycles.get(root)
}

type ObjectDecl = NonNullable<Shape['template']>

function classBase(ctx: Ctx, shape: Shape): Shape | undefined {
  for (const name of shape.bases) {
    const base = ctx.shapes.get(name)
    if (base?.kind === 'class') return base
  }
}

// 开放泛型的类型参数在实例化前可能只有占位符，不能由占位符判定类型冲突。
function matchesContract(a: Ty, b: Ty): boolean {
  return a === b || a.includes('?') || b.includes('?')
}

function implementation(ctx: Ctx, start: Shape | undefined, name: string, required: Pick<MemberSig, 'kind' | 'params' | 'modes'>): MemberSig | undefined {
  // 接口声明本身不能充当实现。沿类链按参数类型和引用方向匹配，允许参数改名。
  const seen = new Set<Shape>()
  for (let s = start; s && !seen.has(s); s = classBase(ctx, s)) {
    seen.add(s)
    const hit = required.kind === 'prop' ? s.props.get(name) : s.methodOverloads.get(name)?.find(m =>
      m.params.length === required.params.length && m.params.every((t, i) =>
        matchesContract(t, required.params[i]) && m.modes?.[i] === required.modes?.[i]))
    if (hit) return hit
  }
}

function checkInheritance(d: ObjectDecl, shape: Shape, ctx: Ctx): void {
  if (ctx.prelude) return
  const interfaces = new Set<Shape>()
  let parent: Shape | undefined
  let external = false
  for (const [i, base] of d.bases.entries()) {
    const s = ctx.shapes.get(shape.bases[i])
    if (!s) {
      if (ctx.unity) external = true
      else err(ctx, `找不到基类型「${typeRefLabel(base)}」`, base.line, base.col, '检查名称和引入的文件')
    } else if (s.kind === 'interface') {
      if (interfaces.has(s) && !shape.template) err(ctx, `重复声明接口「${s.name}」`, base.line, base.col)
      interfaces.add(s)
    } else if (s.kind !== 'class' || d.kind !== 'class') {
      err(ctx, `「${d.name}」不能继承「${s.name}」`, base.line, base.col, '只有类能继承基类，结构和接口只能继承接口')
    } else {
      if ((s.origin ?? s).modifiers?.includes('密封')) err(ctx, `密封类「${s.name}」不能被继承`, base.line, base.col)
      if (parent) err(ctx, '一个类只能继承一个基类', base.line, base.col)
      else if (i > 0) err(ctx, '基类必须写在接口之前', base.line, base.col)
      parent = s
    }
  }
  if (d.kind === 'interface') return
  const abstract = d.modifiers.includes('抽象')
  const label = (d.kind === 'struct' ? '结构' : '类') + `「${d.name}」`
  for (const m of d.members) {
    if (m.kind !== 'method') continue
    if (d.kind === 'struct' && m.modifiers.some(v => v === '虚拟' || v === '抽象' || v === '覆盖')) {
      err(ctx, `结构方法「${m.name}」不能声明为虚拟、抽象或覆盖`, m.line, m.col, '结构可以直接实现接口方法')
      continue
    }
    if (m.modifiers.includes('抽象') && !abstract)
      err(ctx, `抽象方法「${m.name}」必须声明在抽象类中`, m.line, m.col)
    if (!m.modifiers.includes('覆盖') || external) continue
    const params = m.params.map(p => resolveTypeInShape(p.type, shape, ctx.shapes))
    const own = shape.methodOverloads.get(m.name)?.find(sig => sig.modifiers?.includes('覆盖') &&
      sig.params.length === params.length && sig.params.every((t, i) => t === params[i] && sig.modes?.[i] === (m.params[i].mode ?? null)))
    if (!own) continue
    const hit = implementation(ctx, parent, m.name, own)
    if (!hit?.modifiers?.some(v => v === '虚拟' || v === '抽象' || v === '覆盖') || hit.modifiers.includes('密封'))
      err(ctx, `父类没有可覆盖的方法「${m.name}」`, m.line, m.col, '检查父类方法的虚拟或抽象声明、参数类型和引用方向')
    else if (!matchesContract(hit.type, own.type))
      err(ctx, `覆盖方法「${m.name}」的返回类型应为「${hit.type}」`, m.line, m.col)
    else if (hit.access !== own.access || hit.modifiers.includes('公开') !== m.modifiers.includes('公开'))
      err(ctx, `覆盖方法「${m.name}」的访问权限必须与父类一致`, m.line, m.col)
  }
  if (!abstract && parent) {
    const seen = new Set<Shape>()
    for (let s: Shape | undefined = parent; s && !seen.has(s) && (s.origin ?? s).modifiers?.includes('抽象'); s = classBase(ctx, s)) {
      if (ctx.unity && UNITY_PRELUDE_TYPES.has(s.name)) break
      seen.add(s)
      for (const [name, group] of s.methodOverloads) for (const sig of group) {
        if (sig.modifiers?.includes('抽象') && !implementation(ctx, shape, name, sig)?.modifiers?.includes('覆盖'))
          err(ctx, `${label}没有实现抽象方法「${name}」`, d.line, d.col, '使用 覆盖 实现同名同参数的方法')
      }
    }
  }
  // Set 会遍历新增的父接口，菱形继承中同一份契约只检查一次。
  for (const iface of interfaces) {
    for (const base of iface.bases) {
      const inherited = ctx.shapes.get(base)
      if (inherited?.kind === 'interface') interfaces.add(inherited)
    }
    const check = (name: string, sig: MemberSig) => {
      const hit = implementation(ctx, shape, name, sig)
      const kind = sig.kind === 'prop' ? '属性' : '方法'
      const member = `接口「${iface.name}」的${kind}「${name}」`
      if (!hit) {
        if (!external) err(ctx, `${label}没有实现${member}`, d.line, d.col,
          sig.kind === 'prop' ? `需要类型为「${sig.type}」的公开属性` :
            `需要公开方法 ${sig.type} ${name}(${sig.params.map((t, i) => (sig.modes?.[i] === 'ref' ? '引用 ' : sig.modes?.[i] === 'out' ? '输出 ' : '') + t).join(', ')})`)
      } else if (hit.isStatic || !hit.modifiers?.includes('公开'))
        err(ctx, `${member}必须由公开实例${kind}实现`, d.line, d.col)
      else if (!matchesContract(sig.type, hit.type))
        err(ctx, `${member}的${sig.kind === 'method' ? '返回' : ''}类型应为「${sig.type}」`, d.line, d.col)
      else if (sig.kind === 'prop' && (!sig.isReadonly && hit.isReadonly || !sig.writeOnly && hit.writeOnly))
        err(ctx, `${member}缺少 ${hit.isReadonly ? '写' : '取'} 访问器`, d.line, d.col)
    }
    for (const [name, group] of iface.methodOverloads) for (const sig of group) check(name, sig)
    for (const [name, sig] of iface.props) check(name, sig)
  }
}

// 方法的形参与局部变量始终写入子作用域，字段和属性只随类型布局变化。
const fieldScopes = new WeakMap<Shape, ScopedBindings<Ty>>()

function checkDecl(d: Decl, ctx: Ctx, isolatedMember?: Member, prefix = ''): void {
  if (!isolatedMember && 'bases' in d && (d.bases.length || d.members.some(m => m.kind === 'method' &&
    (m.modifiers.includes('抽象') || m.modifiers.includes('覆盖') || (d.kind === 'struct' && m.modifiers.includes('虚拟')))))) {
    const shape = ctx.shapes.get(prefix + d.name)
    const cycle = shape && inheritanceCycle(ctx.shapes, shape)
    if (cycle) err(ctx, `继承关系存在循环：${cycle}`, d.line, d.col, '调整基类或接口声明，避免类型直接或间接继承自身')
    else if (shape) checkInheritance(d, shape, ctx)
    const owner = ctx.owner
    ctx.owner = shape
    for (const base of d.bases) {
      if (base.kind === 'named' && ctx.shapes.get(base.name)?.template) checkTypeRef(ctx, base)
    }
    ctx.owner = owner
  }
  if (!isolatedMember && (d.kind === 'class' || d.kind === 'struct' || d.kind === 'interface')) checkDuplicateMembers(d.members, ctx)
  if (d.kind === 'class' || d.kind === 'struct') {
    const s = ctx.shapes.get(prefix + d.name)
    if (s === undefined) return
    let env = fieldScopes.get(s)
    if (!env) {
      env = new ScopedBindings<Ty>()
      for (const [name, m] of s.fields) if (!m.isStatic) env.set(name, m.type)
      for (const [name, m] of s.props) env.set(name, m.type)
      if (ctx.analysis && !ctx.annotate) fieldScopes.set(s, env)
    }
    const old = ctx.thisType
    const oldOwner = ctx.owner
    ctx.owner = s
    ctx.memberScope = env
    ctx.thisType = `${d.kind === 'class' ? '类' : '结构'}:${s.name}`
    for (const m of isolatedMember ? [isolatedMember] : d.members) {
      checkMemberDecl(m, env, ctx)
    }
    ctx.thisType = old
    ctx.owner = oldOwner
    ctx.memberScope = undefined
  } else if (d.kind === 'interface') {
    const old = ctx.thisType
    const oldOwner = ctx.owner
    ctx.owner = ctx.shapes.get(prefix + d.name)
    ctx.thisType = `接口:${ctx.owner?.name ?? d.name}`
    for (const m of d.members) checkMemberDecl(m, new ScopedBindings(), ctx)
    ctx.thisType = old
    ctx.owner = oldOwner
  } else if (d.kind === 'namespace') {
    for (const inner of d.decls) checkDecl(inner, ctx, undefined, prefix + d.name + '.')
  } else if (d.kind === 'delegate') {
    if (d.params.some((p) => p.mode !== undefined)) err(ctx, '委托类型不能有 引用/输出 参数', d.line, d.col)
    for (const p of d.params) checkTypeRef(ctx, p.type)
    checkTypeRef(ctx, d.ret)
  }
}

function includeMissing<T>(base: T[], additions: T[]): T[] {
  if (base === additions || additions.length === 0) return base
  if (base.length === 0) return additions
  const present = new Set(base)
  return [...base, ...additions.filter(item => !present.has(item))]
}

interface SemanticProject {
  namespaces?: ReadonlySet<string>
  unit: CompilationUnit
  statements: Set<Stmt>
  declarations: Set<Decl>
  nullParams: ReadonlyMap<string, ReadonlySet<number>>
  nullReturns: Map<string, boolean>
  scopes?: FlowNames
  typeIndexes: Map<ProjectUnityAliases['types'] | undefined, SemanticTypeIndex>
  typeBase?: { declarations: number; shapes: ReadonlyMap<string, Shape> }
  regionEffects?: Map<string, Set<number>>
}

interface SemanticTypeIndex {
  shapes: Map<string, Shape>
  globals?: ScopedBindings<Ty>
  functions?: Map<string, FnSig[]>
  publicFunctions?: Map<string, FnSig[]> | null
  privateFunctions?: WeakMap<Stmt[], Map<string, FnSig[]>>
}

export type TypeLinker = (ref: Extract<Expr, { kind: 'name' | 'member' }>, qualified?: string) => void
export type FunctionLinker = (decl: Extract<Stmt, { kind: 'localFunc' }>, ref: Extract<Expr, { kind: 'name' }>,
  call?: Extract<Expr, { kind: 'call' }>) => void

export interface SemanticFunctionScope {
  publicFunctions: Stmt[]
  privateFunctions: Stmt[]
  visible: () => Stmt[]
}

const preludeShapes = new WeakMap<CompilationUnit, ReadonlyMap<string, Shape>>()

function namespacePaths(decls: Decl[]): Set<string> | undefined {
  let paths: Set<string> | undefined
  function visit(list: Decl[], prefix: string) {
    for (const decl of list) {
      if (decl.kind !== 'namespace') continue
      paths ??= new Set()
      let path = prefix
      for (const part of decl.name.split('.')) {
        path = path ? path + '.' + part : part
        paths.add(path)
      }
      visit(decl.decls, path)
    }
  }
  visit(decls, '')
  return paths
}

export function prepareSemanticProject(unit: CompilationUnit, prelude?: CompilationUnit, analysis?: AnalysisPass, scopes?: FlowNames): SemanticProject {
  let typeBase: SemanticProject['typeBase']
  if (prelude) {
    let shapes = preludeShapes.get(prelude)
    if (!shapes) {
      shapes = collectShapes(prelude.decls)
      preludeShapes.set(prelude, shapes)
    }
    typeBase = { declarations: prelude.decls.length, shapes }
  }
  return {
    unit,
    statements: new Set(unit.stmts),
    namespaces: namespacePaths(unit.decls),
    declarations: new Set(unit.decls),
    scopes,
    nullParams: collectNullArgs(unit, analysis, scopes),
    nullReturns: collectNullReturns(unit, analysis, scopes),
    typeIndexes: new Map(),
    typeBase,
  }
}

function semanticNullParams(unit: CompilationUnit, region: () => CompilationUnit, project?: SemanticProject): ReadonlyMap<string, ReadonlySet<number>> {
  if (!project) {
    const regionUnit = region()
    return collectNullArgs({
      usings: unit.usings,
      stmts: includeMissing(regionUnit.stmts, unit.stmts),
      decls: includeMissing(regionUnit.decls, unit.decls),
    })
  }
  // 每个顶层语句和成员分别开始空值分析，只需补算项目汇总未包含的节点。
  const stmts = unit.stmts.filter(stmt => !project.statements.has(stmt))
  const decls = unit.decls.filter(decl => !project.declarations.has(decl))
  if (stmts.length === 0 && decls.length === 0) return project.nullParams
  const local = collectNullArgs({ usings: unit.usings, stmts, decls })
  if (local.size === 0) return project.nullParams
  const merged = new Map(project.nullParams)
  for (const [key, indexes] of local) {
    for (const index of project.nullParams.get(key) ?? []) indexes.add(index)
    merged.set(key, indexes)
  }
  return merged
}

function registerFunctions(stmts: Stmt[], ctx: Ctx): boolean {
  const seenFuncs = new Map<string, Set<string>>()
  for (const s of stmts) {
    if (s.kind !== 'localFunc') continue
    const sig = paramsOf(s.params, ctx)
    if (sig === null) continue
    const key = sigKey(sig)
    const keys = seenFuncs.get(s.name)
    if (keys?.has(key)) {
      err(ctx, `函数「${s.name}」重复定义`, s.line, s.col, '参数类型和参数个数都相同')
      continue
    }
    if (keys) keys.add(key)
    else seenFuncs.set(s.name, new Set([key]))
    addFnSig(ctx, s.name, { ...sig, ret: resolveTypeRef(s.ret, ctx.shapes) ?? '无', declaration: s })
  }
  // paramsOf 已经检查默认值必须是常量。只有成功注册的签名可以共享。
  return ctx.diags.length === 0
}

function hasContextualDefaults(stmts: Stmt[], shapes: Map<string, Shape>): boolean {
  return stmts.some(s => s.kind === 'localFunc' && s.params.some(p => p.def !== null && !isConstDefault(p.def, shapes)))
}

function registerScopedFunctions(scope: SemanticFunctionScope, index: SemanticTypeIndex, ctx: Ctx): boolean {
  if (index.publicFunctions === undefined) {
    index.publicFunctions = null
    if (!hasContextualDefaults(scope.publicFunctions, ctx.shapes)) {
      const shapes = new ShapeIndex(ctx.shapes)
      if (ctx.shapes.instances) shapes.instances = new Map(ctx.shapes.instances)
      const common: Ctx = { ...ctx, diags: [], reported: new Set(), shapes, funcs: new Map() }
      registerFunctions(scope.publicFunctions, common)
      // 新建委托类型可能改变随后诊断采用的类型名称，沿用源码出现顺序。
      if (common.diags.length === 0 && shapes.size === ctx.shapes.size) {
        // 公共函数的返回值可能是当前文件首次使用的泛型实例。
        ctx.shapes.instances = shapes.instances
        index.publicFunctions = common.funcs
      }
    }
  }
  const shared = index.publicFunctions
  if (shared === null) return false
  const cached = index.privateFunctions?.get(scope.privateFunctions)
  if (cached) {
    ctx.sharedFuncs = shared
    ctx.fileFuncs = cached
    return true
  }
  if (hasContextualDefaults(scope.privateFunctions, ctx.shapes) ||
      scope.privateFunctions.some(s => s.kind === 'localFunc' && shared.has(s.name))) return false
  ctx.sharedFuncs = shared
  if (registerFunctions(scope.privateFunctions, ctx) && scope.privateFunctions.length) {
    index.privateFunctions ??= new WeakMap()
    index.privateFunctions.set(scope.privateFunctions, new Map(ctx.funcs))
  }
  return true
}

export function checkSemantics(
  unit: CompilationUnit, extraDecls: Decl[] = [], extraFuncs: Stmt[] | SemanticFunctionScope = [],
  regionUnit: CompilationUnit | (() => CompilationUnit) = unit,
  options: { project?: SemanticProject; unity?: boolean; prelude?: boolean; unityAliases?: ProjectUnityAliases['types']; annotate?: boolean;
    rows?: SourceRows; analysis?: AnalysisPass; isolatedMember?: Member; nameIssues?: Diagnostic[];
    linkFunction?: FunctionLinker; linkType?: TypeLinker } = {},
): Diagnostic[] {
  const project = options.project
  const nameFixes = options.nameIssues?.length ? new Map<string, Diagnostic>() : undefined
  if (nameFixes) for (const issue of options.nameIssues!) {
    if (issue.quickFix?.kind === 'replace') nameFixes.set(issue.line + ':' + issue.col, issue)
  }
  options.analysis?.beginUnit()
  let sharedTypes: SemanticTypeIndex | undefined
  if (project && extraDecls === project.unit.decls && unit.decls.every(decl => project.declarations.has(decl))) {
    const aliases = options.unityAliases
    sharedTypes = project.typeIndexes.get(aliases)
    if (!sharedTypes) {
      let base = project.typeBase
      if (base && aliases) {
        // 旧别名配置可能和预置类型重名，沿用完整索引的成员映射顺序。
        for (const name of aliases.keys()) {
          if (!base.shapes.has(name)) continue
          base = undefined
          break
        }
      }
      sharedTypes = { shapes: collectShapes(base ? extraDecls.slice(base.declarations) : extraDecls, aliases, base?.shapes) }
      project.typeIndexes.set(aliases, sharedTypes)
    }
  }
  const missingFunctions = project && unit.stmts.some(stmt => stmt.kind === 'localFunc' && !project.statements.has(stmt))
  const shareFunctions = sharedTypes !== undefined && project?.unit === regionUnit && !missingFunctions
  const region = typeof regionUnit === 'function' ? regionUnit : () => regionUnit
  let regionEffects: Map<string, Set<number>> | undefined
  const ctx: Ctx = {
    annotate: options.annotate !== false, analysis: options.analysis, linkFunction: options.linkFunction, linkType: options.linkType,
    diags: [], reported: new Set(), unity: options.unity === true, prelude: options.prelude,
    shapes: sharedTypes?.shapes ?? collectShapes([...extraDecls, ...unit.decls], options.unityAliases),
    namespaces: project ? project.namespaces : namespacePaths([...extraDecls, ...unit.decls]),
    funcs: new Map(),
    sharedFuncs: shareFunctions ? sharedTypes?.functions : undefined,
    thisType: null,
    retType: null,
    canAwait: !options.unity,
    rows: options.rows, nameFixes,
    nullVars: new Set(),
    nullFields: new Set(),
    inferenceRevision: 0,
    flowNames: project?.scopes?.get(unit.stmts[0] ?? unit.decls[0]),
    nullReturns: project?.nullReturns ?? collectNullReturns(region()),
    nullParams: semanticNullParams(unit, region, project),
    regionDepth: 0,
    regionVars: new Set(),
    regionEffects: () => {
      if (regionEffects) return regionEffects
      options.analysis?.usesRegionEffects()
      const source = region()
      regionEffects = project && project.unit === source
        ? (project.regionEffects ??= collectRegionEffects(source, !!options.analysis))
        : collectRegionEffects(source, !!options.analysis)
      return regionEffects
    },
    lambdaReturn: null,
    breakStack: [],
  }
  if (!shareFunctions || !sharedTypes?.functions) {
    const scoped = !Array.isArray(extraFuncs) && sharedTypes && !missingFunctions && registerScopedFunctions(extraFuncs, sharedTypes, ctx)
    if (!scoped) {
      const visible = Array.isArray(extraFuncs) ? extraFuncs : extraFuncs.visible()
      const reusable = registerFunctions(shareFunctions ? visible : includeMissing(visible, unit.stmts), ctx)
      // 含诊断的索引逐文件重新核对。
      if (shareFunctions && sharedTypes && reusable) sharedTypes.functions = new Map(ctx.funcs)
    }
  }
  // 名字检查和两个后端都能看到整个程序的顶层变量。只预登记声明类型，
  // 初值仍在所属文件按原顺序检查。单独重查函数时复用相同的类型环境。
  let globals = sharedTypes?.globals
  if (!globals) {
    globals = new ScopedBindings<Ty>()
    for (const s of (project?.unit ?? unit).stmts) {
      if (s.kind !== 'var') continue
      const type = resolveTypeRef(s.type, ctx.shapes)
      if (type !== null) globals.set(s.name, type)
    }
    if (sharedTypes) sharedTypes.globals = globals
  }
  const top = globals.child()
  for (const s of unit.stmts) checkStmt(s, top, ctx)
  ctx.canAwait = false
  for (const d of unit.decls) checkDecl(d, ctx, options.isolatedMember)
  return ctx.diags
}
