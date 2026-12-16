// Csay 抽象语法树。与 docs/EBNF与词法-v1.md 一一对应。
// 约定：每个节点都带 line/col（1 基），便于报错定位。

import type { UnityAliasMember } from './unity-aliases.ts'

export interface Base {
  line: number
  col: number
  sourceFile?: string
}

export type Modifier =
  | '公开' | '私有' | '保护' | '内部' | '异步'
  | '静态' | '只读' | '抽象' | '虚拟' | '覆盖' | '常' | '密封'

// ---------------- 类型引用 ----------------

export type TypeRef =
  | (Base & { kind: 'named'; name: string; typeArgs: TypeRef[] })
  | (Base & { kind: 'array'; elem: TypeRef })

export type BoundMember = { type: TypeRef; params?: TypeRef[]; interfaceType?: TypeRef }

// ---------------- 表达式 ----------------

export type StringSeg =
  | { kind: 'text'; text: string }
  | { kind: 'expr'; expr: Expr }

export type Expr = { boxedShape?: string } & (
  | (Base & { kind: 'int'; text: string })
  | (Base & { kind: 'float'; text: string })
  | (Base & { kind: 'char'; value: number })
  | (Base & { kind: 'string'; interpolated: boolean; segs: StringSeg[] })
  | (Base & { kind: 'bool'; value: boolean })
  | (Base & { kind: 'null' })
  | (Base & { kind: 'name'; name: string; testType?: TypeRef; boundMember?: BoundMember })
  | (Base & { kind: 'this' })
  | (Base & { kind: 'base' })
  | (Base & { kind: 'value' })
  | (Base & { kind: 'binary'; op: string; writtenOp?: '且' | '或'; left: Expr; right: Expr; textConcat?: 'left' | 'right' | 'both'; uint64?: 'left' | 'right' | 'both' })
  | (Base & { kind: 'unary'; op: string; operand: Expr })
  | (Base & { kind: 'postfix'; op: string; operand: Expr })
  | (Base & { kind: 'assign'; op: string; target: Expr; value: Expr; textConcat?: 'left' | 'both'; uint64?: 'left' })
  | (Base & { kind: 'cond'; cond: Expr; then: Expr; else: Expr; boxBranches?: true })
  | (Base & { kind: 'call'; callee: Expr; args: Expr[]; overload?: number; methodOwner?: string; typeArgs?: TypeRef[]; sequence?: 'list' | 'array'; listQuery?: true; textQuery?: true })
  | (Base & { kind: 'named'; name: string; value: Expr })
  | (Base & { kind: 'byref'; mode: 'ref' | 'out'; expr: Expr })
  | (Base & { kind: 'member'; target: Expr; name: string; memberAt?: { line: number; col: number }; nullSafe?: boolean; unityAlias?: UnityAliasMember; csayType?: TypeRef; constOwner?: string; boundMember?: BoundMember })
  | (Base & { kind: 'index'; target: Expr; index: Expr; sequence?: 'list' | 'array' | 'text' })
  | (Base & { kind: 'new'; type: TypeRef; args: Expr[]; overload?: number; inits?: { name: string; value: Expr; line: number; col: number }[] })
  | (Base & { kind: 'copy'; target: Expr; inits: { name: string; value: Expr; line: number; col: number }[] })
  | (Base & { kind: 'cast'; type: TypeRef; expr: Expr; unboxContainer?: true })
  | (Base & { kind: 'array'; elems: Expr[] })
  | (Base & { kind: 'paren'; expr: Expr })
  | (Base & { kind: 'lambda'; params: Param[]; body: Expr | Block; retType?: string })
)

// ---------------- 语句 ----------------

export interface Param {
  line?: number
  col?: number
  type: TypeRef
  name: string
  def: Expr | null
  mode?: 'ref' | 'out'
}

export interface CaseClause {
  /** null 表示 默认 */
  label: Expr | null
  /** 下一个标记与本标记写在同一个 情况 后面。 */
  nextLabel?: true
  stmts: Stmt[]
  line: number
  col: number
}

export interface CatchClause {
  type: TypeRef
  name: string
  body: Stmt
  filter?: Expr | null
}

export type Block = Base & { kind: 'block'; stmts: Stmt[] }

export type Stmt =
  | Block
  | (Base & { kind: 'var'; type: TypeRef; name: string; init: Expr | null; pattern?: true })
  | (Base & { kind: 'expr'; expr: Expr })
  | (Base & { kind: 'if'; cond: Expr; then: Stmt; els: Stmt | null })
  | (Base & { kind: 'while'; cond: Expr; body: Stmt })
  | (Base & { kind: 'dowhile'; body: Stmt; cond: Expr })
  | (Base & { kind: 'for'; init: Stmt | null; cond: Expr | null; step: Expr[]; body: Stmt })
  | (Base & { kind: 'foreach'; sequence?: 'list' | 'array' | 'text'; elemType: TypeRef | null; name: string; iter: Expr; body: Stmt })
  | (Base & { kind: 'switch'; subject: Expr; clauses: CaseClause[]; integerSubject?: string })
  | (Base & { kind: 'return'; value: Expr | null; integerCast?: string })
  | (Base & { kind: 'break' })
  | (Base & { kind: 'continue' })
  | (Base & { kind: 'throw'; value: Expr })
  | (Base & { kind: 'try'; body: Stmt; catches: CatchClause[]; fin: Stmt | null })
  /** 区域块：块内所有堆分配在离开时整块回收 */
  | (Base & { kind: 'region'; body: Stmt })
  /** 使用块：离开时调用目标对象的 关闭()，异常路径也会关闭 */
  | (Base & { kind: 'using'; target: Expr; body: Stmt })
  | (Base & {
    kind: 'localFunc'; modifiers?: Modifier[]; ret: TypeRef; implicitVoid?: true; name: string; sourceName?: string; params: Param[]; body: Stmt
    typeParams?: string[]; typeConstraints?: Record<string, TypeRef[]>; genericInstance?: true; genericName?: string; genericOrigin?: string; exprBody?: Expr
  })
  | (Base & { kind: 'empty' })

/** 直接等待让出时只推进一步。调用方还需排除同名用户声明。 */
export function isYieldCall(expr: Expr): boolean {
  while (expr.kind === 'paren') expr = expr.expr
  return expr.kind === 'call' && expr.callee.kind === 'name' && expr.callee.name === '让出' &&
    !expr.args.length && expr.overload === undefined
}

/** 条件绑定参与块内的名字检查、类型推断和重构，但只在匹配成功时初始化。 */
export function patternBinding(branch: Stmt) {
  const first = branch.kind === 'block' ? branch.stmts[0] : undefined
  return first?.kind === 'var' && first.pattern ? first : undefined
}

// ---------------- 成员 ----------------

export interface Accessor {
  kind: 'get' | 'set'
  body: Stmt
}

export type Member =
  | (Base & { kind: 'field'; modifiers: Modifier[]; type: TypeRef; name: string; init: Expr | null })
  | (Base & { kind: 'method'; modifiers: Modifier[]; ret: TypeRef; implicitVoid?: true; name: string; params: Param[]; body: Stmt | null; exprBody?: Expr | null; typeParams?: string[]; typeConstraints?: Record<string, TypeRef[]>; genericName?: string })
  | (Base & { kind: 'ctor'; modifiers: Modifier[]; name: string; params: Param[]; baseArgs: Expr[] | null; baseOverload?: number; body: Stmt; exprBody?: Expr | null })
  | (Base & { kind: 'prop'; modifiers: Modifier[]; type: TypeRef; name: string; accessors: Accessor[]; exprBody?: Expr | null })
  | (Base & { kind: 'ifaceMethod'; ret: TypeRef; implicitVoid?: true; name: string; params: Param[] })
  | (Base & { kind: 'ifaceProp'; type: TypeRef; name: string; hasGet: boolean; hasSet: boolean })

// ---------------- 顶层声明 ----------------

export interface EnumItem {
  name: string
  value: Expr | null
  line: number
  col: number
}

export type Decl =
  | (Base & { kind: 'class' | 'struct'; modifiers: Modifier[]; name: string; typeParams?: string[]; typeConstraints?: Record<string, TypeRef[]>; bases: TypeRef[]; members: Member[] })
  | (Base & { kind: 'interface'; modifiers: Modifier[]; name: string; typeParams?: string[]; typeConstraints?: Record<string, TypeRef[]>; bases: TypeRef[]; members: Member[] })
  | (Base & { kind: 'enum'; modifiers: Modifier[]; name: string; items: EnumItem[] })
  | (Base & { kind: 'delegate'; modifiers: Modifier[]; name: string; params: Param[]; ret: TypeRef; implicitVoid?: true })
  | (Base & { kind: 'namespace'; name: string; decls: Decl[] })

export interface ImportDirective extends Base {
  path: string
  quoted: boolean
  range?: { start: number; end: number }
}

export interface CompilationUnit {
  usings: ImportDirective[]
  /** 顶层语句：编译时自动包进隐式 主()，对应 C# 9 的 top-level statements */
  stmts: Stmt[]
  decls: Decl[]
}

function addLambdaRefs(e: Expr, bound: Set<string>, out: Set<string>): void {
  switch (e.kind) {
    case 'this': case 'base': out.add('自'); return
    case 'name':
      if (!bound.has(e.name)) out.add(e.name)
      return
    case 'string':
      for (const seg of e.segs) if (seg.kind === 'expr') addLambdaRefs(seg.expr, bound, out)
      return
    case 'binary':
      addLambdaRefs(e.left, bound, out)
      if (e.op !== '是') addLambdaRefs(e.right, bound, out)
      return
    case 'unary': case 'postfix': addLambdaRefs(e.operand, bound, out); return
    case 'cast': case 'paren': addLambdaRefs(e.expr, bound, out); return
    case 'assign': addLambdaRefs(e.target, bound, out); addLambdaRefs(e.value, bound, out); return
    case 'cond': addLambdaRefs(e.cond, bound, out); addLambdaRefs(e.then, bound, out); addLambdaRefs(e.else, bound, out); return
    case 'call': addLambdaRefs(e.callee, bound, out); for (const a of e.args) addLambdaRefs(a, bound, out); return
    case 'named': addLambdaRefs(e.value, bound, out); return
    case 'byref': addLambdaRefs(e.expr, bound, out); return
    case 'member': addLambdaRefs(e.target, bound, out); return
    case 'index': addLambdaRefs(e.target, bound, out); addLambdaRefs(e.index, bound, out); return
    case 'copy': addLambdaRefs(e.target, bound, out); for (const i of e.inits) addLambdaRefs(i.value, bound, out); return
    case 'new': for (const a of e.args) addLambdaRefs(a, bound, out); for (const i of e.inits ?? []) addLambdaRefs(i.value, bound, out); return
    case 'array': for (const a of e.elems) addLambdaRefs(a, bound, out); return
    case 'lambda': {
      const inner = new Set(bound)
      for (const p of e.params) inner.add(p.name)
      if (e.body.kind === 'block') addLambdaStmtRefs(e.body, inner, out)
      else addLambdaRefs(e.body, inner, out)
      return
    }
    default: return
  }
}

function addLambdaStmtRefs(s: Stmt, bound: Set<string>, out: Set<string>): void {
  switch (s.kind) {
    case 'block': {
      const scope = new Set(bound)
      for (const x of s.stmts) addLambdaStmtRefs(x, scope, out)
      return
    }
    case 'var':
      if (s.init !== null) addLambdaRefs(s.init, bound, out)
      bound.add(s.name)
      return
    case 'expr': addLambdaRefs(s.expr, bound, out); return
    case 'if':
      addLambdaRefs(s.cond, bound, out)
      addLambdaStmtRefs(s.then, bound, out)
      if (s.els !== null) addLambdaStmtRefs(s.els, bound, out)
      return
    case 'while': addLambdaRefs(s.cond, bound, out); addLambdaStmtRefs(s.body, bound, out); return
    case 'dowhile': addLambdaStmtRefs(s.body, bound, out); addLambdaRefs(s.cond, bound, out); return
    case 'for':
      bound = new Set(bound)
      if (s.init !== null) addLambdaStmtRefs(s.init, bound, out)
      if (s.cond !== null) addLambdaRefs(s.cond, bound, out)
      for (const x of s.step) addLambdaRefs(x, bound, out)
      addLambdaStmtRefs(s.body, bound, out)
      return
    case 'foreach':
      bound = new Set(bound)
      addLambdaRefs(s.iter, bound, out)
      bound.add(s.name)
      addLambdaStmtRefs(s.body, bound, out)
      return
    case 'switch':
      addLambdaRefs(s.subject, bound, out)
      for (const c of s.clauses) {
        if (c.label !== null) addLambdaRefs(c.label, bound, out)
        const scope = new Set(bound)
        for (const x of c.stmts) addLambdaStmtRefs(x, scope, out)
      }
      return
    case 'return': if (s.value !== null) addLambdaRefs(s.value, bound, out); return
    case 'throw': addLambdaRefs(s.value, bound, out); return
    case 'try':
      addLambdaStmtRefs(s.body, bound, out)
      for (const c of s.catches) {
        const scope = new Set(bound).add(c.name)
        if (c.filter) addLambdaRefs(c.filter, scope, out)
        addLambdaStmtRefs(c.body, scope, out)
      }
      if (s.fin !== null) addLambdaStmtRefs(s.fin, bound, out)
      return
    case 'region': addLambdaStmtRefs(s.body, bound, out); return
    case 'using': addLambdaRefs(s.target, bound, out); addLambdaStmtRefs(s.body, bound, out); return
    case 'localFunc':
      bound.add(s.name)
      for (const p of s.params) bound.add(p.name)
      addLambdaStmtRefs(s.body, bound, out)
      return
    default: return
  }
}

/** 返回 Lambda 中引用的外层名字，供区域检查和两个后端共用。 */
export function lambdaReferences(e: Extract<Expr, { kind: 'lambda' }>): string[] {
  const bound = new Set(e.params.map((p) => p.name))
  const refs = new Set<string>()
  if (e.body.kind === 'block') addLambdaStmtRefs(e.body, bound, refs)
  else addLambdaRefs(e.body, bound, refs)
  return [...refs]
}

/** 用于往返比对：去掉所有位置信息 */
export function stripPositions(node: unknown): unknown {
  if (Array.isArray(node)) return node.map(stripPositions)
  if (node === null || typeof node !== 'object') return node
  const out: Record<string, unknown> = {}
  for (const [k, v] of Object.entries(node as Record<string, unknown>)) {
    if (k === 'line' || k === 'col' || k === 'range' || k === 'sourceFile') continue
    out[k] = stripPositions(v)
  }
  return out
}
