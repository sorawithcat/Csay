// 泛型函数和方法的编译期单态化。类和结构的泛型另由 generics.ts 展开。
import type {
  CompilationUnit, Decl, TypeRef, Expr, Stmt, Member, Param, Block,
} from './ast.ts'
import { LIST_QUERIES, TEXT_QUERIES } from './stdlib.ts'
import { arrangeArguments } from './arguments.ts'
import { mangle, typeKey, cloneType, unify, containsTypeParam, inferConstructor } from './generic-infer.ts'
import { ScopedBindings } from './scoped-bindings.ts'
import lexical from './lexical-rules.cjs'
import { arithmeticResult, integerLiteralType, signedMinimum } from './numeric-types.ts'

type Owner = Extract<Decl, { kind: 'class' | 'struct' | 'interface' }>
type Method = Extract<Member, { kind: 'method' }>
type TopFunction = Extract<Stmt, { kind: 'localFunc' }>
type TypeEnv = Map<string, TypeRef>

interface Template {
  owner: Owner
  method: Method
}

interface FunctionTemplate {
  fn: TopFunction
  unit: CompilationUnit
  parameters: string[]
  instances: Map<string, TopFunction>
}

export class MethodGenericError extends Error {
  line: number
  col: number
  unit?: CompilationUnit

  constructor(message: string, line: number, col: number, unit?: CompilationUnit) {
    super(message)
    this.name = 'MethodGenericError'
    this.line = line
    this.col = col
    this.unit = unit
  }
}

function named(name: string, line: number, col: number): Extract<TypeRef, { kind: 'named' }> {
  return { kind: 'named', name, typeArgs: [], line, col }
}

export function substType(t: TypeRef, env: TypeEnv): TypeRef {
  if (t.kind === 'array') return { ...t, elem: substType(t.elem, env) }
  if (env.has(t.name) && t.typeArgs.length === 0) return cloneType(env.get(t.name)!)
  return { ...t, typeArgs: t.typeArgs.map((a) => substType(a, env)) }
}

function satisfiesConstraint(
  actual: TypeRef, expected: TypeRef, owners: Map<string, Owner>, depth = 0,
): boolean {
  if (typeKey(actual) === typeKey(expected)) return true
  if (depth > 32 || actual.kind !== 'named' || expected.kind !== 'named') return false
  const owner = owners.get(actual.name)
  if (owner === undefined) return false
  const env: TypeEnv = new Map()
  ;(owner.typeParams ?? []).forEach((p, i) => {
    if (actual.typeArgs[i] !== undefined) env.set(p, actual.typeArgs[i])
  })
  for (const base of owner.bases) {
    if (base.kind !== 'named') continue
    if (satisfiesConstraint(substType(base, env), expected, owners, depth + 1)) return true
  }
  return false
}

function substExpr(e: Expr, env: TypeEnv): void {
  switch (e.kind) {
    case 'name':
      if (e.testType) e.testType = substType(e.testType, env)
      return
    case 'string':
      for (const seg of e.segs) if (seg.kind === 'expr') substExpr(seg.expr, env)
      return
    case 'binary': substExpr(e.left, env); substExpr(e.right, env); return
    case 'unary': case 'postfix': substExpr(e.operand, env); return
    case 'assign': substExpr(e.target, env); substExpr(e.value, env); return
    case 'cond': substExpr(e.cond, env); substExpr(e.then, env); substExpr(e.else, env); return
    case 'call':
      substExpr(e.callee, env)
      for (const a of e.args) substExpr(a, env)
      if (e.typeArgs !== undefined) e.typeArgs = e.typeArgs.map((a) => substType(a, env))
      return
    case 'named': substExpr(e.value, env); return
    case 'byref': substExpr(e.expr, env); return
    case 'member': substExpr(e.target, env); return
    case 'index': substExpr(e.target, env); substExpr(e.index, env); return
    case 'copy':
      substExpr(e.target, env)
      for (const i of e.inits) substExpr(i.value, env)
      return
    case 'new':
      e.type = substType(e.type, env)
      for (const a of e.args) substExpr(a, env)
      for (const init of e.inits ?? []) substExpr(init.value, env)
      return
    case 'array': for (const a of e.elems) substExpr(a, env); return
    case 'paren': substExpr(e.expr, env); return
    case 'cast':
      e.type = substType(e.type, env)
      substExpr(e.expr, env)
      return
    case 'lambda':
      for (const p of e.params) p.type = substType(p.type, env)
      if (e.body.kind === 'block') substStmt(e.body, env)
      else substExpr(e.body, env)
      return
    default: return
  }
}

function substStmt(s: Stmt, env: TypeEnv): void {
  switch (s.kind) {
    case 'block': for (const x of s.stmts) substStmt(x, env); return
    case 'var':
      s.type = substType(s.type, env)
      if (s.init !== null) substExpr(s.init, env)
      return
    case 'expr': substExpr(s.expr, env); return
    case 'if':
      substExpr(s.cond, env); substStmt(s.then, env)
      if (s.els !== null) substStmt(s.els, env)
      return
    case 'while':
      substExpr(s.cond, env); substStmt(s.body, env); return
    case 'dowhile':
      substStmt(s.body, env); substExpr(s.cond, env); return
    case 'for':
      if (s.init !== null) substStmt(s.init, env)
      if (s.cond !== null) substExpr(s.cond, env)
      for (const x of s.step) substExpr(x, env)
      substStmt(s.body, env)
      return
    case 'foreach':
      if (s.elemType !== null) s.elemType = substType(s.elemType, env)
      substExpr(s.iter, env); substStmt(s.body, env); return
    case 'switch':
      substExpr(s.subject, env)
      for (const c of s.clauses) {
        if (c.label !== null) substExpr(c.label, env)
        for (const x of c.stmts) substStmt(x, env)
      }
      return
    case 'return': if (s.value !== null) substExpr(s.value, env); return
    case 'throw': substExpr(s.value, env); return
    case 'try':
      substStmt(s.body, env)
      for (const c of s.catches) {
        c.type = substType(c.type, env)
        substStmt(c.body, env)
        if (c.filter != null) substExpr(c.filter, env)
      }
      if (s.fin !== null) substStmt(s.fin, env)
      return
    case 'region': substStmt(s.body, env); return
    case 'using': substExpr(s.target, env); substStmt(s.body, env); return
    case 'localFunc':
      s.ret = substType(s.ret, env)
      for (const p of s.params) {
        p.type = substType(p.type, env)
        if (p.def !== null) substExpr(p.def, env)
      }
      substStmt(s.body, env)
      return
    default: return
  }
}

function walkStmt(s: Stmt, visit: (e: Expr) => void): void {
  switch (s.kind) {
    case 'block': for (const x of s.stmts) walkStmt(x, visit); return
    case 'var': if (s.init !== null) visit(s.init); return
    case 'expr': visit(s.expr); return
    case 'if': visit(s.cond); walkStmt(s.then, visit); if (s.els !== null) walkStmt(s.els, visit); return
    case 'while': visit(s.cond); walkStmt(s.body, visit); return
    case 'dowhile': walkStmt(s.body, visit); visit(s.cond); return
    case 'for':
      if (s.init !== null) walkStmt(s.init, visit)
      if (s.cond !== null) visit(s.cond)
      for (const x of s.step) visit(x)
      walkStmt(s.body, visit)
      return
    case 'foreach': visit(s.iter); walkStmt(s.body, visit); return
    case 'switch':
      visit(s.subject)
      for (const c of s.clauses) {
        if (c.label !== null) visit(c.label)
        for (const x of c.stmts) walkStmt(x, visit)
      }
      return
    case 'return': if (s.value !== null) visit(s.value); return
    case 'throw': visit(s.value); return
    case 'try':
      walkStmt(s.body, visit)
      for (const c of s.catches) {
        if (c.filter) visit(c.filter)
        walkStmt(c.body, visit)
      }
      if (s.fin !== null) walkStmt(s.fin, visit)
      return
    case 'region': walkStmt(s.body, visit); return
    case 'using': visit(s.target); walkStmt(s.body, visit); return
    case 'localFunc': walkStmt(s.body, visit); return
    default: return
  }
}

function visitExprChildren(e: Expr, visit: (e: Expr) => void): void {
  switch (e.kind) {
    case 'string': for (const seg of e.segs) if (seg.kind === 'expr') visit(seg.expr); return
    case 'binary': visit(e.left); visit(e.right); return
    case 'unary': case 'postfix': visit(e.operand); return
    case 'assign': visit(e.target); visit(e.value); return
    case 'cond': visit(e.cond); visit(e.then); visit(e.else); return
    case 'call':
      visit(e.callee)
      for (const a of e.args) visit(a)
      return
    case 'named': visit(e.value); return
    case 'byref': visit(e.expr); return
    case 'member': visit(e.target); return
    case 'index': visit(e.target); visit(e.index); return
    case 'copy':
      visit(e.target)
      for (const i of e.inits) visit(i.value)
      return
    case 'new':
      for (const a of e.args) visit(a)
      for (const init of e.inits ?? []) visit(init.value)
      return
    case 'cast': visit(e.expr); return
    case 'array': for (const a of e.elems) visit(a); return
    case 'paren': visit(e.expr); return
    case 'lambda':
      if (e.body.kind === 'block') walkStmt(e.body, visit)
      else visit(e.body)
      return
    default: return
  }
}

interface FuncSig {
  ret: TypeRef
  params: Param[]
}

interface InferFunctions {
  get(name: string): FuncSig[] | undefined
  set(name: string, overloads: FuncSig[]): void
}

interface InferScope {
  vars: ScopedBindings<TypeRef>
  funcs: InferFunctions
  owner: Owner | null
  unit?: CompilationUnit
}

function childScope(scope: InferScope): InferScope {
  return { ...scope, vars: scope.vars.child() }
}

function unwrap(e: Expr): Expr {
  if (e.kind === 'named') return unwrap(e.value)
  return e.kind === 'byref' ? e.expr : e
}

function builtinType(name: string, e: Extract<Expr, { kind: 'call' }>, scope: InferScope): TypeRef | null {
  if (name === '转文本' || name === '格式化' || name === '拼接') return named('文本', e.line, e.col)
  if (name === '长度') return named('整数', e.line, e.col)
  if (name === '读取全部文本' || name === '读取文本') return named('文本', e.line, e.col)
  if (name === '询问') return named('文本', e.line, e.col)
  if (name === '自身游戏对象' && scope.owner !== null) return named(scope.owner.name, e.line, e.col)
  return null
}

// 泛型函数和方法会添加实例。只有泛型类型时，推断仅会改写省略实参的变量或构造表达式。
export function genericExpansion(units: Iterable<CompilationUnit>): true | Set<string> | undefined {
  let names: Set<string> | undefined
  function hasTemplate(d: Decl, prefix: string): boolean {
    if (d.kind === 'namespace') return d.decls.some(inner => hasTemplate(inner, prefix + d.name + '.'))
    if (d.kind !== 'class' && d.kind !== 'struct' && d.kind !== 'interface') return false
    if (d.typeParams?.length) {
      names ??= new Set()
      names.add(d.name)
      if (prefix) names.add(prefix + d.name)
    }
    return d.members.some(m => m.kind === 'method' && !!m.typeParams?.length)
  }
  for (const unit of units) {
    if (unit.decls.some(d => hasTemplate(d, '')) || unit.stmts.some(s => s.kind === 'localFunc' && !!s.typeParams?.length)) return true
  }
  return names
}

export function needsTypeInference(node: unknown, names: ReadonlySet<string>): boolean {
  if (!node || typeof node !== 'object') return false
  if (Array.isArray(node)) {
    for (const item of node) if (needsTypeInference(item, names)) return true
    return false
  }
  const item = node as Expr | Stmt
  if (item.kind === 'new' || (item.kind === 'var' && item.init)) {
    const t = item.type
    if (t.kind === 'named' && !t.typeArgs.length &&
        (names.has(t.name) || (item.kind === 'var' && lexical.containerNames.includes(t.name)))) return true
  }
  const fields = node as Record<string, unknown>
  for (const key in fields) {
    const value = fields[key]
    if (typeof value === 'object' && needsTypeInference(value, names)) return true
  }
  return false
}

export type RefreshBody = (statements: Stmt[]) => boolean

export function expandMethodGenerics(units: CompilationUnit[], retain?: (block: Block, refresh: RefreshBody) => void): void {
  const listQueries = new WeakSet<Expr>()
  const owners: Owner[] = []
  const ownerUnits = new Map<Owner, CompilationUnit>()
  const ownerByName = new Map<string, Owner>()
  const collectOwners = (decls: Decl[], unit: CompilationUnit, prefix = ''): void => {
    for (const d of decls) {
      if (d.kind === 'namespace') collectOwners(d.decls, unit, prefix + d.name + '.')
      else if (d.kind === 'class' || d.kind === 'struct' || d.kind === 'interface') {
        owners.push(d)
        ownerUnits.set(d, unit)
        ownerByName.set(prefix + d.name, d)
        if (prefix && !ownerByName.has(d.name)) ownerByName.set(d.name, d)
      }
    }
  }
  for (const u of units) collectOwners(u.decls, u)
  const genericTypes = owners.some(owner => owner.typeParams?.length)
  const selectedMethods = new WeakMap<Expr, { template: Template; unit?: CompilationUnit }>()
  const templates = new Map<string, Template[]>()
  const ordinaryMethods = new WeakMap<Owner, Map<string, Method[]>>()
  for (const owner of owners) {
    let methods: Map<string, Method[]> | undefined
    for (const m of owner.members) {
      if (m.kind !== 'method') continue
      if (!m.typeParams?.length) {
        methods ??= new Map()
        const list = methods.get(m.name)
        if (list) list.push(m)
        else methods.set(m.name, [m])
        continue
      }
      const list = templates.get(m.name) ?? []
      list.push({ owner, method: m })
      templates.set(m.name, list)
    }
    if (methods) ordinaryMethods.set(owner, methods)
  }
  if (!genericTypes && templates.size === 0 && !units.some((unit) =>
    unit.stmts.some((s) => s.kind === 'localFunc' && s.typeParams?.length))) return
  const ownerFields = new WeakMap<Owner, ScopedBindings<TypeRef>>()
  const ownerMemberTypes = new WeakMap<Owner, Map<string, TypeRef>>()

  function fieldsFor(owner: Owner): ScopedBindings<TypeRef> {
    let fields = ownerFields.get(owner)
    if (!fields) {
      fields = new ScopedBindings()
      for (const member of owner.members) if (member.kind === 'field') fields.set(member.name, member.type)
      ownerFields.set(owner, fields)
    }
    return fields
  }

  function fieldType(ownerName: string, name: string): TypeRef | null {
    const owner = ownerByName.get(ownerName)
    if (!owner) return null
    let types = ownerMemberTypes.get(owner)
    if (!types) {
      types = new Map()
      for (const member of owner.members) {
        if ((member.kind === 'field' || member.kind === 'prop') && !types.has(member.name)) types.set(member.name, member.type)
      }
      ownerMemberTypes.set(owner, types)
    }
    return types.get(name) ?? null
  }

  const genericFunctions = new Map<string, FunctionTemplate[]>()
  const ordinaryFunctions = new Map<string, { fn: TopFunction; unit: CompilationUnit }[]>()
  const usedFunctionNames = new Set<string>()
  const globals = new ScopedBindings<TypeRef>()
  for (const unit of units) {
    for (const s of unit.stmts) {
      if (s.kind === 'var') {
        usedFunctionNames.add(s.name)
        globals.set(s.name, s.type)
      }
      if (s.kind !== 'localFunc') continue
      usedFunctionNames.add(s.name)
      if (!s.typeParams?.length) {
        const overloads = ordinaryFunctions.get(s.name) ?? []
        overloads.push({ fn: s, unit })
        ordinaryFunctions.set(s.name, overloads)
        continue
      }
      const declared = genericFunctions.get(s.name) ?? []
      const isPrivate = s.modifiers?.includes('私有') === true
      if (declared.some((t) => t.unit === unit || (!isPrivate && !t.fn.modifiers?.includes('私有')))) {
        throw new MethodGenericError(`泛型函数「${s.name}」只能有一个可见声明`, s.line, s.col, unit)
      }
      declared.push({ fn: s, unit, parameters: s.typeParams, instances: new Map() })
      genericFunctions.set(s.name, declared)
    }
  }
  const functionReturns = new Map<string, TypeRef>()
  const instances = retain && (genericFunctions.size || templates.size) ? new WeakMap<Expr, string>() : undefined
  const needsExpansion = Symbol()
  let refreshing = false
  let functionDepth = 0
  type Call = Extract<Expr, { kind: 'call' }>
  let walkingCall = false
  const callTypes = new Map<Call, { scope: InferScope; revision: number; type: TypeRef | null }>()
  let inferenceRevision = 0

  const inferCallType = (call: Call, scope: InferScope): TypeRef | null => {
    if (!walkingCall) return callType(call, scope)
    const revision = inferenceRevision
    const previous = callTypes.get(call)
    if (previous?.scope === scope && previous.revision === revision) return previous.type
    const type = callType(call, scope)
    if (revision === inferenceRevision) callTypes.set(call, { scope, revision, type })
    return type
  }

  const visibleFunctions = (unit: CompilationUnit | undefined): InferFunctions => {
    const functions = new Map<string, FuncSig[]>()
    return {
      get(name) {
        const local = functions.get(name)
        if (local) return local
        const entries = ordinaryFunctions.get(name)
        if (!entries) return undefined
        const visible = []
        for (const entry of entries) {
          if (entry.unit !== unit && entry.fn.modifiers?.includes('私有')) continue
          visible.push(entry.fn)
        }
        functions.set(name, visible)
        return visible
      },
      set(name, overloads) { functions.set(name, overloads) },
    }
  }

  const typeOfExpr = (e: Expr, scope: InferScope): TypeRef | null => {
    const v = unwrap(e)
    switch (v.kind) {
      case 'int': return named(integerLiteralType(v.text) ?? '整数', v.line, v.col)
      case 'float': return named('长小数', v.line, v.col)
      case 'string': return named('文本', v.line, v.col)
      case 'bool': return named('真假', v.line, v.col)
      case 'char': return named('字符', v.line, v.col)
      case 'null': return null
      case 'name': return scope.vars.get(v.name) ?? (ownerByName.has(v.name) ? named(v.name, v.line, v.col) : null)
      case 'this': return scope.owner === null ? null : named(scope.owner.name, v.line, v.col)
      case 'paren': return typeOfExpr(v.expr, scope)
      case 'cast': return v.type
      case 'new': {
        if (genericTypes && v.type.kind === 'named' && v.type.typeArgs.length === 0) {
          const owner = ownerByName.get(v.type.name)
          if (owner?.typeParams?.length) inferConstructor(v, owner, arg => typeOfExpr(arg, scope))
        }
        return v.type
      }
      case 'array':
        return v.elems.length === 0 ? null : (() => {
          const elem = typeOfExpr(v.elems[0], scope)
          return elem === null ? null : { kind: 'array' as const, elem, line: v.line, col: v.col }
        })()
      case 'member': {
        const target = typeOfExpr(v.target, scope)
        if (target?.kind === 'array' && v.name === '长度') return named('整数', v.line, v.col)
        if (target !== null && target.kind === 'named') {
          if (v.name === '数量' || v.name === '长度') {
            if (target.name === '列表' || target.name === '表' || target.name === '文本') return named('整数', v.line, v.col)
          }
          const type = fieldType(target.name, v.name)
          if (type !== null) {
            const params = ownerByName.get(target.name)?.typeParams
            if (params?.length && params.length === target.typeArgs.length) {
              return substType(type, new Map(params.map((p, i) => [p, target.typeArgs[i]])))
            }
            return type
          }
        }
        return null
      }
      case 'index': {
        const target = typeOfExpr(v.target, scope)
        if (target === null) return null
        if (target.kind === 'array') return target.elem
        if (target.kind === 'named' && target.name === '列表' && target.typeArgs.length === 1) return target.typeArgs[0]
        if (target.kind === 'named' && target.name === '表' && target.typeArgs.length === 2) return target.typeArgs[1]
        if (target.kind === 'named' && target.name === '文本') return target
        return null
      }
      case 'binary': {
        if (v.op === '..') return { ...named('列表', v.line, v.col), typeArgs: [named('整数', v.line, v.col)] }
        if (['==', '!=', '<', '<=', '>', '>=', '&&', '||'].includes(v.op)) return named('真假', v.line, v.col)
        if (v.op === '??') return typeOfExpr(v.left, scope)
        const l = typeOfExpr(v.left, scope)
        const r = typeOfExpr(v.right, scope)
        if (l?.kind === 'named' && r?.kind === 'named') {
          const result = arithmeticResult(v.op, l.name, r.name)
          if (result === l.name) return l
          if (result === r.name) return r
          if (result) return named(result, v.line, v.col)
        }
        return l ?? r
      }
      case 'unary': {
        const minimum = signedMinimum(v)
        if (minimum) return named(minimum, v.line, v.col)
        const operand = typeOfExpr(v.operand, scope)
        if (v.op !== '等待') return operand
        return operand?.kind === 'named' && operand.name === '任务' ? operand.typeArgs[0] ?? named('无', v.line, v.col) : null
      }
      case 'postfix': return typeOfExpr(v.operand, scope)
      case 'assign': return typeOfExpr(v.value, scope)
      case 'cond': return typeOfExpr(v.then, scope) ?? typeOfExpr(v.else, scope)
      case 'call': return inferCallType(v, scope)
      case 'copy': return typeOfExpr(v.target, scope)
      default: return null
    }
  }

  const findCallee = (e: Extract<Expr, { kind: 'call' }>, scope: InferScope, receiver: TypeRef | null): Template[] => {
    const name = e.callee.kind === 'name' || e.callee.kind === 'member' ? e.callee.name : null
    if (name === null) return []
    const list = templates.get(name) ?? []
    if (e.callee.kind !== 'member') {
      if (scope.owner !== null) return list.filter((t) => t.owner === scope.owner)
      return list
    }
    if (receiver === null || receiver.kind !== 'named') return list
    const owner = ownerByName.get(receiver.name)
    return list.filter(t => t.owner === owner)
  }

  function specializeFunction(
    template: FunctionTemplate, args: TypeRef[], call: Expr, caller: InferScope,
  ): TopFunction {
    const key = args.map(typeKey).join(',')
    const existing = template.instances.get(key)
    if (existing !== undefined) return existing
    if (refreshing) throw needsExpansion
    const fn = template.fn
    const env = new Map(template.parameters.map((parameter, index) => [parameter, args[index]]))
    for (const [parameter, actual] of env) {
      for (const constraint of fn.typeConstraints?.[parameter] ?? []) {
        const expected = substType(constraint, env)
        if (!satisfiesConstraint(actual, expected, ownerByName)) {
          throw new MethodGenericError(
            `类型实参「${typeKey(actual)}」不满足泛型参数「${parameter}」的约束「${typeKey(expected)}」`,
            call.line, call.col, caller.unit,
          )
        }
      }
    }
    if (functionDepth === 64) {
      throw new MethodGenericError('泛型函数反复使用新的类型实参，无法完成展开', call.line, call.col, caller.unit)
    }
    const base = `${fn.name}__${args.map(mangle).join('_')}`
    let name = base
    let suffix = 2
    while (usedFunctionNames.has(name)) name = `${base}_${suffix++}`
    usedFunctionNames.add(name)
    const clone: TopFunction = {
      ...structuredClone(fn), name, typeParams: undefined, typeConstraints: undefined, genericInstance: true, genericName: fn.name,
    }
    substStmt(clone, env)
    template.instances.set(key, clone)
    functionReturns.set(name, clone.ret)
    inferenceRevision++
    template.unit.stmts.push(clone)
    const scope: InferScope = { owner: null, unit: template.unit, vars: globals.child(), funcs: visibleFunctions(template.unit) }
    for (const s of template.unit.stmts) if (s.kind === 'var') scope.vars.set(s.name, s.type)
    for (const param of clone.params) scope.vars.set(param.name, param.type)
    functionDepth++
    try {
      walkInferStmt(clone.body, scope)
    } finally {
      functionDepth--
    }
    return clone
  }

  function callGenericFunction(
    e: Extract<Expr, { kind: 'call' }>, scope: InferScope, argumentType: (arg: Expr) => TypeRef | null,
  ): TypeRef | undefined {
    if (e.callee.kind !== 'name' || scope.vars.has(e.callee.name)) return undefined
    const name = e.callee.name
    const specializedReturn = functionReturns.get(name)
    if (specializedReturn !== undefined) return specializedReturn
    const candidates = genericFunctions.get(name)
    if (candidates === undefined) return undefined
    const template = candidates.find((candidate) => candidate.unit === scope.unit)
      ?? candidates.find((candidate) => !candidate.fn.modifiers?.includes('私有'))
    if (template === undefined) {
      if (e.typeArgs !== undefined) {
        throw new MethodGenericError(`泛型函数「${name}」是另一个文件的私有函数`, e.line, e.col, scope.unit)
      }
      return undefined
    }

    const arranged = (params: Param[]) => arrangeArguments(e.args, params.map((p) => p.name), params.map((p) => p.def))
    if (e.typeArgs === undefined) {
      const ordinary = scope.funcs.get(name)?.find((fn) => {
        const bound = arranged(fn.params)
        if (bound.error !== undefined || bound.args.length > fn.params.length ||
            bound.args.length < fn.params.filter((p) => p.def === null).length) return false
        return bound.args.every((arg, index) => {
          const actual = argumentType(arg)
          return actual !== null && typeKey(actual) === typeKey(fn.params[index].type)
        })
      })
      if (ordinary !== undefined) return ordinary.ret
    }

    const { params } = template.fn
    const { parameters } = template
    const bound = arranged(params)
    if (bound.error !== undefined || bound.args.length > params.length ||
        bound.args.length < params.filter((p) => p.def === null).length) {
      throw new MethodGenericError(`泛型函数「${name}」的实参不匹配${bound.error ? '。' + bound.error : ''}`, e.line, e.col, scope.unit)
    }
    let args = e.typeArgs
    if (args !== undefined && args.length !== parameters.length) {
      throw new MethodGenericError(`泛型函数「${name}」需要 ${parameters.length} 个类型实参`, e.line, e.col, scope.unit)
    }
    if (args === undefined) {
      const inferred: TypeEnv = new Map()
      for (let i = 0; i < bound.args.length; i++) {
        const parameter = params[i].type
        if (!containsTypeParam(parameter, parameters)) continue
        const actual = argumentType(bound.args[i])
        if (actual !== null && !unify(parameter, actual, parameters, inferred)) {
          throw new MethodGenericError(`泛型函数「${name}」的实参推断出不同或不匹配的类型，请直接指定类型实参`, e.line, e.col, scope.unit)
        }
      }
      if (inferred.size !== parameters.length) {
        throw new MethodGenericError(`无法推断泛型函数「${name}」的类型实参，请用尖括号指定`, e.line, e.col, scope.unit)
      }
      args = parameters.map((p) => inferred.get(p)!)
    }
    const clone = specializeFunction(template, args, e, scope)
    instances?.set(e, '函数:' + clone.name)
    e.callee = { ...e.callee, name: clone.name }
    e.typeArgs = undefined
    if (scope.vars.has(clone.name)) inferenceRevision++
    return clone.ret
  }

  const callType = (e: Extract<Expr, { kind: 'call' }>, scope: InferScope): TypeRef | null => {
    const argumentTypes = new Map<Expr, { type: TypeRef | null; instances: number }>()
    const argumentType = (arg: Expr): TypeRef | null => {
      const key = arg.kind === 'named' ? arg.value : arg
      const cached = argumentTypes.get(key)
      // 另一个参数可能生成了新的函数实例，允许重新解析其返回类型。
      if (cached?.instances === functionReturns.size) return cached.type
      const type = typeOfExpr(arg, scope)
      argumentTypes.set(key, { type, instances: functionReturns.size })
      return type
    }
    for (const arg of e.args) argumentType(arg)
    const topReturn = callGenericFunction(e, scope, argumentType)
    if (topReturn !== undefined) return topReturn
    const signatureMatches = (params: Param[], bindings?: TypeEnv): boolean => {
      const bound = e.args.some(arg => arg.kind === 'named')
        ? arrangeArguments(e.args, params.map(p => p.name), params.map(p => p.def))
        : { args: e.args }
      if (bound.error || params.slice(bound.args.length).some(p => p.def === null)) return false
      for (let i = 0; i < bound.args.length; i++) {
        const actual = argumentType(bound.args[i])
        if (actual === null) continue
        const param = params[i]
        if (param === undefined || typeKey(bindings ? substType(param.type, bindings) : param.type) !== typeKey(actual)) return false
      }
      return true
    }
    const callName = e.callee.kind === 'name' || e.callee.kind === 'member' ? e.callee.name : null
    const receiverType = e.callee.kind === 'member' ? typeOfExpr(e.callee.target, scope) : null
    if (callName !== null && TEXT_QUERIES.has(callName) && receiverType?.kind === 'named' && receiverType.name === '文本') {
      return named(callName === '截取' ? '文本' : '真假', e.line, e.col)
    }
    if (callName !== null && LIST_QUERIES.has(callName) && receiverType?.kind === 'named' &&
        ['列表', '集合', '队列', '栈'].includes(receiverType.name)) {
      listQueries.add(e)
      if (callName === '筛选') return receiverType
      const output = e.typeArgs?.[0]
      if (callName === '归并') return output ?? null
      if (callName === '映射' || callName === '分组') {
        if (output === undefined) return null
        const base = named('列表', e.line, e.col)
        if (callName === '映射') return { ...base, typeArgs: [output] }
        const values = { ...base, typeArgs: receiverType.typeArgs }
        return { ...named('表', e.line, e.col), typeArgs: [output, values] }
      }
      return named('真假', e.line, e.col)
    }
    const candidates = findCallee(e, scope, receiverType)
    if (candidates.length === 0) {
      if (callName !== null && e.callee.kind === 'name') {
        const sigs = scope.funcs.get(callName)
        if (sigs !== undefined) {
          const sig = sigs.find((s) => s.params.length >= e.args.length && signatureMatches(s.params))
          if (sig !== undefined && e.typeArgs === undefined) return sig.ret
        }
      }
      if (callName !== null && e.callee.kind === 'member') {
        if (receiverType !== null && receiverType.kind === 'named') {
          const owner = ownerByName.get(receiverType.name)
          const methods = owner && ordinaryMethods.get(owner)?.get(callName)
          if (methods && e.typeArgs === undefined) {
            const env = owner.typeParams?.length ? new Map<string, TypeRef>() : undefined
            if (env) owner.typeParams!.forEach((p, i) => {
              if (receiverType.typeArgs[i] !== undefined) env.set(p, receiverType.typeArgs[i])
            })
            const method = methods.find(m => m.params.length >= e.args.length && signatureMatches(m.params, env))
            if (method) return env ? substType(method.ret, env) : method.ret
          }
        }
      }
      return callName === null ? null : builtinType(callName, e, scope)
    }
    const sole = candidates.length === 1 ? candidates[0] : undefined
    const receiver = e.callee.kind === 'member'
      ? receiverType?.kind === 'named' ? ownerByName.get(receiverType.name) : undefined
      : scope.owner
    const exclusive = sole && receiver === sole.owner &&
      (e.typeArgs !== undefined || !ordinaryMethods.get(sole.owner)?.has(sole.method.name))
    if (exclusive && sole && e.typeArgs !== undefined && e.typeArgs.length !== sole.method.typeParams!.length) {
      throw new MethodGenericError(`泛型方法「${callName}」需要 ${sole.method.typeParams!.length} 个类型实参`, e.line, e.col, scope.unit)
    }
    let unknown = false
    for (const tpl of candidates) {
      const params = tpl.method.params
      const bound = arrangeArguments(e.args, params.map(p => p.name), params.map(p => p.def))
      if (bound.error || bound.args.length > params.length || params.slice(bound.args.length).some(p => p.def === null)) {
        if (exclusive) throw new MethodGenericError(
          `泛型方法「${callName}」的实参不匹配${bound.error ? '。' + bound.error : ''}`, e.line, e.col, scope.unit)
        continue
      }
      if (e.typeArgs !== undefined && e.typeArgs.length !== (tpl.method.typeParams?.length ?? 0)) continue
      const ownerEnv: TypeEnv = new Map()
      if (receiverType !== null && receiverType.kind === 'named' && ownerByName.get(receiverType.name) === tpl.owner) {
        ;(tpl.owner.typeParams ?? []).forEach((p, i) => {
          if (receiverType.typeArgs[i] !== undefined) ownerEnv.set(p, receiverType.typeArgs[i])
        })
      }
      const inferred = new Map<string, TypeRef>()
      let failed = false
      for (let i = 0; i < bound.args.length; i++) {
        const raw = bound.args[i]
        const param = params[i]
        const actual = argumentType(raw)
        if (actual === null) {
          if (unwrap(raw).kind !== 'null') unknown = true
          continue
        }
        if (exclusive && (e.typeArgs || !containsTypeParam(param.type, tpl.method.typeParams ?? []))) continue
        if (!unify(substType(param.type, ownerEnv), actual, tpl.method.typeParams ?? [], inferred)) { failed = true; break }
      }
      if (failed) continue
      if (e.typeArgs !== undefined) {
        if (e.typeArgs.length !== (tpl.method.typeParams?.length ?? 0)) continue
        selectedMethods.set(e, { template: tpl, unit: scope.unit })
        const env: TypeEnv = new Map()
        ;(tpl.method.typeParams ?? []).forEach((p, i) => env.set(p, e.typeArgs![i]))
        return substType(substType(tpl.method.ret, ownerEnv), env)
      }
      const typeParams = tpl.method.typeParams ?? []
      if (inferred.size !== typeParams.length) continue
      selectedMethods.set(e, { template: tpl, unit: scope.unit })
      e.typeArgs = typeParams.map((p) => cloneType(inferred.get(p)!))
      // 写入类型实参后，同名候选可能重新参与选择。
      if (candidates.length > 1 || (e.callee.kind === 'name' && genericFunctions.has(e.callee.name))) {
        inferenceRevision++
      }
      const env: TypeEnv = new Map()
      typeParams.forEach((p, i) => env.set(p, e.typeArgs![i]))
      return substType(substType(tpl.method.ret, ownerEnv), env)
    }
    if (exclusive && !unknown) throw new MethodGenericError(
      `无法推断泛型方法「${callName}」的类型实参，请用尖括号指定`, e.line, e.col, scope.unit)
    return callName === null ? null : builtinType(callName, e, scope)
  }

  function instanceUses(body: Block) {
    const uses: string[] = []
    const visit = (e: Expr) => {
      const instance = instances!.get(e)
      if (instance) uses.push(instance)
      visitExprChildren(e, visit)
    }
    walkStmt(body, visit)
    return uses
  }

  // 只有引用的实例和顺序不变，才可以继续使用同一组展开声明和重载序号。
  function refreshBody(body: Block, scope: InferScope, statements: Stmt[]): boolean {
    const before = instances && instanceUses(body)
    body.stmts = statements
    refreshing = true
    try {
      walkInferStmt(body, scope)
      if (templates.size) walkStmt(body, visitExpr)
    } catch (error) {
      if (error === needsExpansion || error instanceof MethodGenericError) return false
      throw error
    } finally {
      refreshing = false
    }
    if (!before) return true
    const after = instanceUses(body)
    return before.length === after.length && before.every((name, i) => name === after[i])
  }

  const inferBody = (body: Stmt, scope: InferScope) => {
    if (retain && body.kind === 'block') retain(body, statements => refreshBody(body, scope, statements))
    walkInferStmt(body, scope)
  }

  const walkInferStmt = (s: Stmt, scope: InferScope): void => {
    switch (s.kind) {
      case 'block': {
        const inner = childScope(scope)
        for (const x of s.stmts) walkInferStmt(x, inner)
        return
      }
      case 'var': {
        const init = s.init === null ? null : typeOfExpr(s.init, scope)
        if (s.init !== null) walkInferExpr(s.init, scope)
        let type = s.type
        if (init !== null && type.kind === 'named' && type.typeArgs.length === 0 && init.kind === 'named' &&
            init.name === type.name && init.typeArgs.length > 0) {
          type = { ...type, typeArgs: init.typeArgs.map(cloneType) }
          s.type = type
        }
        scope.vars.set(s.name, type)
        inferenceRevision++
        return
      }
      case 'expr': walkInferExpr(s.expr, scope); return
      case 'if': walkInferExpr(s.cond, scope); walkInferStmt(s.then, scope); if (s.els !== null) walkInferStmt(s.els, scope); return
      case 'while': walkInferExpr(s.cond, scope); walkInferStmt(s.body, childScope(scope)); return
      case 'dowhile': walkInferStmt(s.body, childScope(scope)); walkInferExpr(s.cond, scope); return
      case 'for': {
        const inner = childScope(scope)
        if (s.init !== null) walkInferStmt(s.init, inner)
        if (s.cond !== null) walkInferExpr(s.cond, inner)
        for (const x of s.step) walkInferExpr(x, inner)
        walkInferStmt(s.body, inner)
        return
      }
      case 'foreach': {
        walkInferExpr(s.iter, scope)
        const iter = typeOfExpr(s.iter, scope)
        let elem = s.elemType
        if (elem === null && iter !== null) {
          if (iter.kind === 'array') elem = iter.elem
          else if (iter.kind === 'named' && iter.name === '列表' && iter.typeArgs.length === 1) elem = iter.typeArgs[0]
          else if (iter.kind === 'named' && iter.name === '文本') elem = iter
        }
        const inner = childScope(scope)
        if (elem !== null) inner.vars.set(s.name, elem)
        walkInferStmt(s.body, inner)
        return
      }
      case 'switch':
        walkInferExpr(s.subject, scope)
        for (const c of s.clauses) {
          if (c.label !== null) walkInferExpr(c.label, scope)
          for (const x of c.stmts) walkInferStmt(x, scope)
        }
        return
      case 'return': if (s.value !== null) walkInferExpr(s.value, scope); return
      case 'throw': walkInferExpr(s.value, scope); return
      case 'try': {
        walkInferStmt(s.body, childScope(scope))
        for (const c of s.catches) {
          const inner = childScope(scope)
          inner.vars.set(c.name, c.type)
          if (c.filter != null) walkInferExpr(c.filter, inner)
          walkInferStmt(c.body, inner)
        }
        if (s.fin !== null) walkInferStmt(s.fin, scope)
        return
      }
      case 'region': walkInferStmt(s.body, childScope(scope)); return
      case 'using': walkInferExpr(s.target, scope); walkInferStmt(s.body, childScope(scope)); return
      case 'localFunc': {
        if (s.typeParams?.length) return
        const list = scope.funcs.get(s.name) ?? []
        list.push({ ret: s.ret, params: s.params })
        scope.funcs.set(s.name, list)
        inferenceRevision++
        const inner = childScope(scope)
        for (const p of s.params) {
          if (p.def) walkInferExpr(p.def, inner)
          inner.vars.set(p.name, p.type)
        }
        inferBody(s.body, inner)
        return
      }
      default: return
    }
  }

  const walkInferExpr = (e: Expr, scope: InferScope): void => {
    switch (e.kind) {
      case 'string': for (const seg of e.segs) if (seg.kind === 'expr') walkInferExpr(seg.expr, scope); return
      case 'binary': walkInferExpr(e.left, scope); walkInferExpr(e.right, scope); return
      case 'unary': case 'postfix': walkInferExpr(e.operand, scope); return
      case 'assign': walkInferExpr(e.target, scope); walkInferExpr(e.value, scope); return
      case 'cond': walkInferExpr(e.cond, scope); walkInferExpr(e.then, scope); walkInferExpr(e.else, scope); return
      case 'call': {
        const nested = walkingCall
        walkingCall = true
        try {
          walkInferExpr(e.callee, scope)
          for (const a of e.args) walkInferExpr(a, scope)
          if (nested) inferCallType(e, scope)
          else callType(e, scope)
        } finally {
          if (!nested) {
            walkingCall = false
            if (callTypes.size !== 0) callTypes.clear()
          }
        }
        return
      }
      case 'named': walkInferExpr(e.value, scope); return
      case 'byref': walkInferExpr(e.expr, scope); return
      case 'member': walkInferExpr(e.target, scope); return
      case 'index': walkInferExpr(e.target, scope); walkInferExpr(e.index, scope); return
      case 'copy':
        walkInferExpr(e.target, scope)
        for (const i of e.inits) walkInferExpr(i.value, scope)
        return
      case 'new':
        for (const a of e.args) walkInferExpr(a, scope)
        if (genericTypes && e.type.kind === 'named' && !e.type.typeArgs.length) typeOfExpr(e, scope)
        for (const i of e.inits ?? []) walkInferExpr(i.value, scope)
        return
      case 'cast': walkInferExpr(e.expr, scope); return
      case 'array': for (const a of e.elems) walkInferExpr(a, scope); return
      case 'paren': walkInferExpr(e.expr, scope); return
      case 'lambda': {
        const inner = childScope(scope)
        for (const p of e.params) inner.vars.set(p.name, p.type)
        if (e.body.kind === 'block') walkInferStmt(e.body, inner)
        else walkInferExpr(e.body, inner)
        return
      }
      default: return
    }
  }

  const inferForUnit = (u: CompilationUnit): void => {
    const global: InferScope = { vars: globals.child(), funcs: visibleFunctions(u), owner: null, unit: u }
    let shared = false
    for (const s of [...u.stmts]) {
      // 后续推断得到的顶层变量类型不能反向覆盖先前函数看到的声明类型。
      if (retain && shared && s.kind !== 'localFunc') {
        global.vars = global.vars.child()
        shared = false
      }
      if (s.kind !== 'localFunc' || (!s.typeParams?.length && !s.genericInstance)) walkInferStmt(s, global)
      if (s.kind === 'localFunc') shared = true
    }
  }

  const inferForOwner = (owner: Owner): void => {
    const unit = ownerUnits.get(owner)
    const funcs = visibleFunctions(unit)
    for (const m of owner.members) {
      if (m.kind === 'method') {
        const list = funcs.get(m.name) ?? []
        list.push({ ret: m.ret, params: m.params })
        funcs.set(m.name, list)
      }
    }
    const fields = fieldsFor(owner)
    for (const m of owner.members) {
      if (m.kind === 'field' && m.init === null) continue
      if (m.kind === 'method' && m.typeParams?.length) continue
      const scope: InferScope = { vars: fields.child(), funcs, owner, unit }
      if (m.kind === 'method' || m.kind === 'ctor') {
        for (const p of m.params) if (p.def) walkInferExpr(p.def, scope)
      }
      if (owner.typeParams !== undefined) {
        for (const p of owner.typeParams) if (!fields.has(p)) scope.vars.set(p, named(p, m.line, m.col))
      }
      if (m.kind === 'field') {
        if (m.init !== null) walkInferExpr(m.init, scope)
      } else if (m.kind === 'method') {
        for (const p of m.params) scope.vars.set(p.name, p.type)
        if (m.body !== null) inferBody(m.body, scope)
        if (m.exprBody != null) walkInferExpr(m.exprBody, scope)
      } else if (m.kind === 'ctor') {
        for (const p of m.params) scope.vars.set(p.name, p.type)
        if (m.baseArgs !== null) for (const a of m.baseArgs) walkInferExpr(a, scope)
        inferBody(m.body, scope)
        if (m.exprBody != null) walkInferExpr(m.exprBody, scope)
      } else if (m.kind === 'prop') {
        for (const a of m.accessors) walkInferStmt(a.body, scope)
        if (m.exprBody != null) walkInferExpr(m.exprBody, scope)
      }
    }
  }

  for (const u of units) inferForUnit(u)
  for (const owner of owners) inferForOwner(owner)

  const removeFunctionTemplates = (): void => {
    if (genericFunctions.size === 0) return
    for (const u of units) u.stmts = u.stmts.filter((s) => s.kind !== 'localFunc' || !s.typeParams?.length)
  }
  if (templates.size === 0) {
    removeFunctionTemplates()
    return
  }

  const made = new Map<Template, Map<string, string>>()
  const usedNames = new Set(owners.flatMap((o) => o.members.map((m) => m.name)))

  const specialize = (tpl: Template, args: TypeRef[], line: number, col: number, unit?: CompilationUnit): string => {
    const key = args.map(typeKey).join(',')
    let specializations = made.get(tpl)
    const done = specializations?.get(key)
    if (done !== undefined) return done
    if (refreshing) throw needsExpansion
    const env: TypeEnv = new Map()
    ;(tpl.method.typeParams ?? []).forEach((p, i) => env.set(p, args[i]))
    for (const p of tpl.method.typeParams ?? []) {
      for (const constraint of tpl.method.typeConstraints?.[p] ?? []) {
        const actual = env.get(p)!
        const expected = substType(constraint, env)
        if (!satisfiesConstraint(actual, expected, ownerByName)) {
          throw new MethodGenericError(
            `类型实参「${typeKey(actual)}」不满足泛型参数「${p}」的约束「${typeKey(expected)}」`,
            line, col, unit,
          )
        }
      }
    }
    const base = `${tpl.method.name}__${args.map(mangle).join('_')}`
    let name = base
    let n = 2
    while (usedNames.has(name)) name = `${base}_${n++}`
    usedNames.add(name)
    const clone = structuredClone(tpl.method) as Method
    clone.genericName = tpl.method.name
    clone.name = name
    clone.typeParams = undefined
    clone.typeConstraints = undefined
    clone.ret = substType(clone.ret, env)
    for (const p of clone.params) p.type = substType(p.type, env)
    if (clone.body !== null) substStmt(clone.body, env)
    if (clone.exprBody != null) substExpr(clone.exprBody, env)
    tpl.owner.members.push(clone)
    if (!specializations) made.set(tpl, specializations = new Map())
    specializations.set(key, name)
    const cloneFuncs = new Map<string, FuncSig[]>()
    for (const m of tpl.owner.members) {
      if (m.kind !== 'method' || (m.typeParams?.length ?? 0) > 0) continue
      const list = cloneFuncs.get(m.name) ?? []
      list.push({ ret: m.ret, params: m.params })
      cloneFuncs.set(m.name, list)
    }
    const cloneScope: InferScope = { vars: fieldsFor(tpl.owner).child(), funcs: cloneFuncs, owner: tpl.owner, unit: ownerUnits.get(tpl.owner) }
    for (const p of clone.params) cloneScope.vars.set(p.name, p.type)
    if (clone.body !== null) walkInferStmt(clone.body, cloneScope)
    if (clone.exprBody != null) walkInferExpr(clone.exprBody, cloneScope)
    if (clone.body !== null) walkStmt(clone.body, visitExpr)
    if (clone.exprBody != null) visitExpr(clone.exprBody)
    return name
  }

  function visitExpr(e: Expr): void {
    if (e.kind === 'call' && e.typeArgs !== undefined && !listQueries.has(e) &&
        (e.callee.kind === 'name' || e.callee.kind === 'member')) {
      const list = templates.get(e.callee.name)
      const selected = selectedMethods.get(e)
      const tpl = selected?.template ?? (list?.length === 1 && list[0].method.params.length >= e.args.length ? list[0] : undefined)
      if (tpl !== undefined && tpl.method.typeParams?.length === e.typeArgs.length) {
        const spec = specialize(tpl, e.typeArgs, e.line, e.col, selected?.unit)
        instances?.set(e, '方法:' + spec)
        e.callee = { ...e.callee, name: spec }
        e.typeArgs = undefined
      }
    }
    visitExprChildren(e, visitExpr)
  }

  const visitUnit = (u: CompilationUnit): void => {
    for (const s of u.stmts) if (s.kind !== 'localFunc' || !s.typeParams?.length) walkStmt(s, visitExpr)
  }
  // 保持首次访问的顺序，避免改变同名实例的命名顺序。
  visitUnit(units[0])
  for (const owner of owners) {
    for (const m of owner.members) {
      if (m.kind === 'field' && m.init !== null) visitExpr(m.init)
      else if (m.kind === 'method') {
        if ((m.typeParams?.length ?? 0) > 0) continue
        if (m.body !== null) walkStmt(m.body, visitExpr)
        if (m.exprBody != null) visitExpr(m.exprBody)
      } else if (m.kind === 'ctor') {
        if (m.body !== null) walkStmt(m.body, visitExpr)
        if (m.exprBody != null) visitExpr(m.exprBody)
      } else if (m.kind === 'prop') {
        if (m.exprBody != null) visitExpr(m.exprBody)
        for (const a of m.accessors) walkStmt(a.body, visitExpr)
      }
    }
  }
  for (let index = 1; index < units.length; index++) visitUnit(units[index])

  for (const owner of owners) {
    owner.members = owner.members.filter((m) => m.kind !== 'method' || (m.typeParams?.length ?? 0) === 0)
  }
  removeFunctionTemplates()
}
