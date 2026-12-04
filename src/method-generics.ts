// 泛型函数和方法的编译期单态化。类和结构的泛型另由 generics.ts 展开。
import type {
  CompilationUnit, Decl, TypeRef, Expr, Stmt, Member, Param,
} from './ast.ts'
import { LIST_QUERIES, TEXT_QUERIES } from './stdlib.ts'
import { arrangeArguments } from './arguments.ts'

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

function typeKey(t: TypeRef): string {
  if (t.kind === 'array') return `${typeKey(t.elem)}[]`
  if (t.typeArgs.length === 0) return t.name
  return `${t.name}<${t.typeArgs.map(typeKey).join(',')}>`
}

function named(name: string, line: number, col: number): TypeRef {
  return { kind: 'named', name, typeArgs: [], line, col }
}

function cloneType(t: TypeRef): TypeRef {
  return t.kind === 'array' ? { ...t, elem: cloneType(t.elem) } : { ...t, typeArgs: t.typeArgs.map(cloneType) }
}

function mangle(t: TypeRef): string {
  if (t.kind === 'array') return `${mangle(t.elem)}_数组`
  const base = t.name.replace(/\./g, '_')
  if (t.typeArgs.length === 0) return base
  return `${base}_${t.typeArgs.map(mangle).join('_')}`
}

function substType(t: TypeRef, env: TypeEnv): TypeRef {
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
      for (const c of s.catches) walkStmt(c.body, visit)
      if (s.fin !== null) walkStmt(s.fin, visit)
      return
    case 'region': walkStmt(s.body, visit); return
    case 'using': visit(s.target); walkStmt(s.body, visit); return
    case 'localFunc': walkStmt(s.body, visit); return
    default: return
  }
}

function walkExpr(e: Expr, visit: (e: Expr) => void, visitSelf = true): void {
  if (visitSelf) visit(e)
  switch (e.kind) {
    case 'string': for (const seg of e.segs) if (seg.kind === 'expr') walkExpr(seg.expr, visit); return
    case 'binary': walkExpr(e.left, visit); walkExpr(e.right, visit); return
    case 'unary': case 'postfix': walkExpr(e.operand, visit); return
    case 'assign': walkExpr(e.target, visit); walkExpr(e.value, visit); return
    case 'cond': walkExpr(e.cond, visit); walkExpr(e.then, visit); walkExpr(e.else, visit); return
    case 'call':
      walkExpr(e.callee, visit)
      for (const a of e.args) walkExpr(a, visit)
      return
    case 'named': walkExpr(e.value, visit); return
    case 'byref': walkExpr(e.expr, visit); return
    case 'member': walkExpr(e.target, visit); return
    case 'index': walkExpr(e.target, visit); walkExpr(e.index, visit); return
    case 'copy':
      walkExpr(e.target, visit)
      for (const i of e.inits) walkExpr(i.value, visit)
      return
    case 'new':
      for (const a of e.args) walkExpr(a, visit)
      return
    case 'cast': walkExpr(e.expr, visit); return
    case 'array': for (const a of e.elems) walkExpr(a, visit); return
    case 'paren': walkExpr(e.expr, visit); return
    case 'lambda':
      if (e.body.kind === 'block') walkStmt(e.body, visit)
      else walkExpr(e.body, visit)
      return
    default: return
  }
}

interface FuncSig {
  ret: TypeRef
  params: Param[]
}

interface InferScope {
  vars: Map<string, TypeRef>
  funcs: Map<string, FuncSig[]>
  owner: Owner | null
  unit?: CompilationUnit
}

function childScope(scope: InferScope): InferScope {
  return { ...scope, vars: new Map(scope.vars) }
}

function unify(param: TypeRef, actual: TypeRef, params: string[], inferred: Map<string, TypeRef>): boolean {
  if (param.kind === 'named' && param.typeArgs.length === 0 && params.includes(param.name)) {
    const prev = inferred.get(param.name)
    if (prev === undefined) {
      inferred.set(param.name, cloneType(actual))
      return true
    }
    return typeKey(prev) === typeKey(actual)
  }
  if (param.kind === 'array') {
    return actual.kind === 'array' && unify(param.elem, actual.elem, params, inferred)
  }
  if (actual.kind !== 'named' || param.name !== actual.name || param.typeArgs.length !== actual.typeArgs.length) return false
  for (let i = 0; i < param.typeArgs.length; i++) {
    if (!unify(param.typeArgs[i], actual.typeArgs[i], params, inferred)) return false
  }
  return true
}

function unwrap(e: Expr): Expr {
  if (e.kind === 'named') return unwrap(e.value)
  return e.kind === 'byref' ? e.expr : e
}

function containsTypeParam(type: TypeRef, parameters: string[]): boolean {
  if (type.kind === 'array') return containsTypeParam(type.elem, parameters)
  return parameters.includes(type.name) || type.typeArgs.some((t) => containsTypeParam(t, parameters))
}

function fieldType(owners: Map<string, Owner>, ownerName: string, name: string): TypeRef | null {
  const owner = owners.get(ownerName)
  if (owner === undefined) return null
  const field = owner.members.find((m): m is Extract<Member, { kind: 'field' | 'prop' }> =>
    (m.kind === 'field' || m.kind === 'prop') && m.name === name)
  if (field === undefined) return null
  return field.type
}

function builtinType(name: string, e: Extract<Expr, { kind: 'call' }>, scope: InferScope): TypeRef | null {
  if (name === '转文本' || name === '格式化' || name === '拼接') return named('文本', e.line, e.col)
  if (name === '长度') return named('整数', e.line, e.col)
  if (name === '读取全部文本' || name === '读取文本') return named('文本', e.line, e.col)
  if (name === '询问') return named('文本', e.line, e.col)
  if (name === '自身游戏对象' && scope.owner !== null) return named(scope.owner.name, e.line, e.col)
  return null
}

export function expandMethodGenerics(units: CompilationUnit[]): void {
  const listQueries = new WeakSet<Expr>()
  const owners: Owner[] = []
  const ownerUnits = new Map<Owner, CompilationUnit>()
  const collectOwners = (decls: Decl[], unit: CompilationUnit): void => {
    for (const d of decls) {
      if (d.kind === 'namespace') collectOwners(d.decls, unit)
      else if (d.kind === 'class' || d.kind === 'struct' || d.kind === 'interface') {
        owners.push(d)
        ownerUnits.set(d, unit)
      }
    }
  }
  for (const u of units) collectOwners(u.decls, u)
  const ownerByName = new Map(owners.map((o) => [o.name, o]))

  const templates = new Map<string, Template[]>()
  for (const owner of owners) {
    for (const m of owner.members) {
      if (m.kind !== 'method' || (m.typeParams?.length ?? 0) === 0) continue
      const list = templates.get(m.name) ?? []
      list.push({ owner, method: m })
      templates.set(m.name, list)
    }
  }
  if (templates.size === 0 && !units.some((unit) =>
    unit.stmts.some((s) => s.kind === 'localFunc' && s.typeParams?.length))) return
  const genericFunctions = new Map<string, FunctionTemplate[]>()
  const ordinaryFunctions: { fn: TopFunction; unit: CompilationUnit }[] = []
  const usedFunctionNames = new Set<string>()
  for (const unit of units) {
    for (const s of unit.stmts) {
      if (s.kind === 'var') usedFunctionNames.add(s.name)
      if (s.kind !== 'localFunc') continue
      usedFunctionNames.add(s.name)
      if (!s.typeParams?.length) {
        ordinaryFunctions.push({ fn: s, unit })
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
  let functionDepth = 0

  const visibleFunctions = (unit: CompilationUnit | undefined): Map<string, FuncSig[]> => {
    const out = new Map<string, FuncSig[]>()
    for (const entry of ordinaryFunctions) {
      if (entry.unit !== unit && (genericFunctions.size === 0 || entry.fn.modifiers?.includes('私有'))) continue
      const overloads = out.get(entry.fn.name) ?? []
      overloads.push(entry.fn)
      out.set(entry.fn.name, overloads)
    }
    return out
  }

  const typeOfExpr = (e: Expr, scope: InferScope): TypeRef | null => {
    const v = unwrap(e)
    switch (v.kind) {
      case 'int': return named('整数', v.line, v.col)
      case 'float': return named('长小数', v.line, v.col)
      case 'string': return named('文本', v.line, v.col)
      case 'bool': return named('真假', v.line, v.col)
      case 'char': return named('字符', v.line, v.col)
      case 'null': return null
      case 'name': return scope.vars.get(v.name) ?? (ownerByName.has(v.name) ? named(v.name, v.line, v.col) : null)
      case 'this': return scope.owner === null ? null : named(scope.owner.name, v.line, v.col)
      case 'paren': return typeOfExpr(v.expr, scope)
      case 'cast': return v.type
      case 'new': return v.type
      case 'array':
        return v.elems.length === 0 ? null : (() => {
          const elem = typeOfExpr(v.elems[0], scope)
          return elem === null ? null : { kind: 'array' as const, elem, line: v.line, col: v.col }
        })()
      case 'member': {
        const target = typeOfExpr(v.target, scope)
        if (target !== null && target.kind === 'named') {
          if (v.name === '数量' || v.name === '长度') {
            if (target.name === '列表' || target.name === '表' || target.name === '文本') return named('整数', v.line, v.col)
          }
          const type = fieldType(ownerByName, target.name, v.name)
          if (type !== null) return type
        }
        return null
      }
      case 'index': {
        const target = typeOfExpr(v.target, scope)
        if (target === null) return null
        if (target.kind === 'array') return target.elem
        if (target.kind === 'named' && target.name === '列表' && target.typeArgs.length === 1) return target.typeArgs[0]
        if (target.kind === 'named' && target.name === '表' && target.typeArgs.length === 2) return target.typeArgs[1]
        if (target.kind === 'named' && target.name === '文本') return named('字符', v.line, v.col)
        return null
      }
      case 'binary': {
        if (v.op === '..') return { ...named('列表', v.line, v.col), typeArgs: [named('整数', v.line, v.col)] }
        if (['==', '!=', '<', '<=', '>', '>=', '&&', '||'].includes(v.op)) return named('真假', v.line, v.col)
        if (v.op === '??') return typeOfExpr(v.left, scope)
        const l = typeOfExpr(v.left, scope)
        const r = typeOfExpr(v.right, scope)
        if (v.op === '+') {
          if ((l?.kind === 'named' && l.name === '文本') || (r?.kind === 'named' && r.name === '文本')) {
            return named('文本', v.line, v.col)
          }
        }
        if (l?.kind === 'named' && l.name === '长小数') return l
        if (r?.kind === 'named' && r.name === '长小数') return r
        if (l?.kind === 'named' && l.name === '浮点数') return l
        if (r?.kind === 'named' && r.name === '浮点数') return r
        return l ?? r
      }
      case 'unary': return typeOfExpr(v.operand, scope)
      case 'postfix': return typeOfExpr(v.operand, scope)
      case 'assign': return typeOfExpr(v.value, scope)
      case 'cond': return typeOfExpr(v.then, scope)
      case 'call': return callType(v, scope)
      case 'copy': return typeOfExpr(v.target, scope)
      default: return null
    }
  }

  const findCallee = (e: Extract<Expr, { kind: 'call' }>, scope: InferScope): Template[] => {
    const name = e.callee.kind === 'name' || e.callee.kind === 'member' ? e.callee.name : null
    if (name === null) return []
    const list = templates.get(name) ?? []
    if (e.callee.kind !== 'member') {
      if (scope.owner !== null) return list.filter((t) => t.owner === scope.owner)
      return list
    }
    const receiver = typeOfExpr(e.callee.target, scope)
    if (receiver === null || receiver.kind !== 'named') return list
    return list.filter((t) => t.owner.name === receiver.name)
  }

  function specializeFunction(
    template: FunctionTemplate, args: TypeRef[], call: Expr, caller: InferScope,
  ): TopFunction {
    const key = args.map(typeKey).join(',')
    const existing = template.instances.get(key)
    if (existing !== undefined) return existing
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
      ...structuredClone(fn), name, typeParams: undefined, typeConstraints: undefined, genericInstance: true,
    }
    substStmt(clone, env)
    template.instances.set(key, clone)
    functionReturns.set(name, clone.ret)
    template.unit.stmts.push(clone)
    const scope: InferScope = { owner: null, unit: template.unit, vars: new Map(), funcs: visibleFunctions(template.unit) }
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

  function callGenericFunction(e: Extract<Expr, { kind: 'call' }>, scope: InferScope): TypeRef | undefined {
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
          const actual = typeOfExpr(arg, scope)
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
        const actual = typeOfExpr(bound.args[i], scope)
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
    e.callee = { ...e.callee, name: clone.name }
    e.typeArgs = undefined
    return clone.ret
  }

  const callType = (e: Extract<Expr, { kind: 'call' }>, scope: InferScope): TypeRef | null => {
    for (const a of e.args) typeOfExpr(a, scope)
    const topReturn = callGenericFunction(e, scope)
    if (topReturn !== undefined) return topReturn
    const signatureMatches = (params: Param[]): boolean => {
      for (let i = 0; i < e.args.length; i++) {
        const actual = typeOfExpr(e.args[i], scope)
        if (actual === null) continue
        const param = params[i]
        if (param === undefined || typeKey(param.type) !== typeKey(actual)) return false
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
    const candidates = findCallee(e, scope)
    if (candidates.length === 0) {
      if (callName !== null) {
        const sigs = scope.funcs.get(callName)
        if (sigs !== undefined) {
          const sig = sigs.find((s) => s.params.length >= e.args.length && signatureMatches(s.params))
          if (sig !== undefined && e.typeArgs === undefined) return sig.ret
        }
      }
      if (callName !== null && e.callee.kind === 'member') {
        if (receiverType !== null && receiverType.kind === 'named') {
          const owner = ownerByName.get(receiverType.name)
          const method = owner?.members.find((m): m is Extract<Member, { kind: 'method' }> =>
            m.kind === 'method' && m.name === callName && m.params.length >= e.args.length && signatureMatches(m.params))
          if (method !== undefined && e.typeArgs === undefined) {
            const env: TypeEnv = new Map()
            if (owner?.typeParams !== undefined) {
              owner.typeParams.forEach((p, i) => {
                if (receiverType.typeArgs[i] !== undefined) env.set(p, receiverType.typeArgs[i])
              })
            }
            return substType(method.ret, env)
          }
        }
      }
      return callName === null ? null : builtinType(callName, e, scope)
    }
    for (const tpl of candidates) {
      const params = tpl.method.params
      if (e.args.length > params.length) continue
      const required = params.filter((p) => p.def === null).length
      if (e.args.length < required) continue
      if (e.typeArgs !== undefined && e.typeArgs.length !== (tpl.method.typeParams?.length ?? 0)) continue
      const ownerEnv: TypeEnv = new Map()
      if (receiverType !== null && receiverType.kind === 'named' && receiverType.name === tpl.owner.name) {
        ;(tpl.owner.typeParams ?? []).forEach((p, i) => {
          if (receiverType.typeArgs[i] !== undefined) ownerEnv.set(p, receiverType.typeArgs[i])
        })
      }
      const inferred = new Map<string, TypeRef>()
      let failed = false
      for (let i = 0; i < e.args.length; i++) {
        const raw = e.args[i]
        const slot = raw.kind === 'named' ? params.findIndex((p) => p.name === raw.name) : i
        const param = slot < 0 ? undefined : params[slot]
        if (param === undefined) { failed = true; break }
        const actual = typeOfExpr(raw, scope)
        if (actual === null) continue
        if (!unify(substType(param.type, ownerEnv), actual, tpl.method.typeParams ?? [], inferred)) { failed = true; break }
      }
      if (failed) continue
      if (e.typeArgs !== undefined) {
        if (e.typeArgs.length !== (tpl.method.typeParams?.length ?? 0)) continue
        const env: TypeEnv = new Map()
        ;(tpl.method.typeParams ?? []).forEach((p, i) => env.set(p, e.typeArgs![i]))
        return substType(substType(tpl.method.ret, ownerEnv), env)
      }
      const typeParams = tpl.method.typeParams ?? []
      if (inferred.size !== typeParams.length) continue
      e.typeArgs = typeParams.map((p) => cloneType(inferred.get(p)!))
      const env: TypeEnv = new Map()
      typeParams.forEach((p, i) => env.set(p, e.typeArgs![i]))
      return substType(substType(tpl.method.ret, ownerEnv), env)
    }
    return callName === null ? null : builtinType(callName, e, scope)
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
        }
        scope.vars.set(s.name, type)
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
          else if (iter.kind === 'named' && iter.name === '文本') elem = named('字符', s.line, s.col)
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
        const inner = childScope(scope)
        for (const p of s.params) inner.vars.set(p.name, p.type)
        walkInferStmt(s.body, inner)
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
      case 'call':
        walkInferExpr(e.callee, scope)
        for (const a of e.args) walkInferExpr(a, scope)
        callType(e, scope)
        return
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
    const global: InferScope = { vars: new Map(), funcs: visibleFunctions(u), owner: null, unit: u }
    for (const s of [...u.stmts]) {
      if (s.kind !== 'localFunc' || (!s.typeParams?.length && !s.genericInstance)) walkInferStmt(s, global)
    }
  }

  const inferForOwner = (owner: Owner): void => {
    const unit = ownerUnits.get(owner)
    const funcs = genericFunctions.size === 0 ? new Map<string, FuncSig[]>() : visibleFunctions(unit)
    for (const m of owner.members) {
      if (m.kind === 'method') {
        const list = funcs.get(m.name) ?? []
        list.push({ ret: m.ret, params: m.params })
        funcs.set(m.name, list)
      }
    }
    for (const m of owner.members) {
      const scope: InferScope = { vars: new Map(), funcs, owner, unit }
      if (owner.typeParams !== undefined) for (const p of owner.typeParams) scope.vars.set(p, named(p, m.line, m.col))
      const fields = owner.members.filter((x): x is Extract<Member, { kind: 'field' }> => x.kind === 'field')
      for (const f of fields) scope.vars.set(f.name, f.type)
      if (m.kind === 'field') {
        if (m.init !== null) walkInferExpr(m.init, scope)
      } else if (m.kind === 'method') {
        if ((m.typeParams?.length ?? 0) > 0) continue
        for (const p of m.params) scope.vars.set(p.name, p.type)
        if (m.body !== null) walkInferStmt(m.body, scope)
        if (m.exprBody != null) walkInferExpr(m.exprBody, scope)
      } else if (m.kind === 'ctor') {
        for (const p of m.params) scope.vars.set(p.name, p.type)
        if (m.baseArgs !== null) for (const a of m.baseArgs) walkInferExpr(a, scope)
        walkInferStmt(m.body, scope)
        if (m.exprBody != null) walkInferExpr(m.exprBody, scope)
      } else if (m.kind === 'prop') {
        for (const a of m.accessors) walkInferStmt(a.body, scope)
        if (m.exprBody != null) walkInferExpr(m.exprBody, scope)
      }
    }
  }

  for (const u of units) inferForUnit(u)
  for (const owner of owners) inferForOwner(owner)

  const made = new Map<string, string>()
  const usedNames = new Set(owners.flatMap((o) => o.members.map((m) => m.name)))

  const specialize = (tpl: Template, args: TypeRef[], line: number, col: number): string => {
    const key = `${tpl.owner.name}.${tpl.method.name}<${args.map(typeKey).join(',')}>`
    const done = made.get(key)
    if (done !== undefined) return done
    const env: TypeEnv = new Map()
    ;(tpl.method.typeParams ?? []).forEach((p, i) => env.set(p, args[i]))
    for (const p of tpl.method.typeParams ?? []) {
      for (const constraint of tpl.method.typeConstraints?.[p] ?? []) {
        const actual = env.get(p)!
        const expected = substType(constraint, env)
        if (!satisfiesConstraint(actual, expected, ownerByName)) {
          throw new MethodGenericError(
            `类型实参「${typeKey(actual)}」不满足泛型参数「${p}」的约束「${typeKey(expected)}」`,
            line, col,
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
    clone.name = name
    clone.typeParams = undefined
    clone.typeConstraints = undefined
    clone.ret = substType(clone.ret, env)
    for (const p of clone.params) p.type = substType(p.type, env)
    if (clone.body !== null) substStmt(clone.body, env)
    if (clone.exprBody != null) substExpr(clone.exprBody, env)
    tpl.owner.members.push(clone)
    made.set(key, name)
    const cloneFuncs = new Map<string, FuncSig[]>()
    for (const m of tpl.owner.members) {
      if (m.kind !== 'method' || (m.typeParams?.length ?? 0) > 0) continue
      const list = cloneFuncs.get(m.name) ?? []
      list.push({ ret: m.ret, params: m.params })
      cloneFuncs.set(m.name, list)
    }
    const cloneScope: InferScope = { vars: new Map(), funcs: cloneFuncs, owner: tpl.owner, unit: ownerUnits.get(tpl.owner) }
    for (const f of tpl.owner.members) if (f.kind === 'field') cloneScope.vars.set(f.name, f.type)
    for (const p of clone.params) cloneScope.vars.set(p.name, p.type)
    if (clone.body !== null) walkInferStmt(clone.body, cloneScope)
    if (clone.exprBody != null) walkInferExpr(clone.exprBody, cloneScope)
    if (clone.body !== null) walkStmt(clone.body, visitExpr)
    if (clone.exprBody != null) walkExpr(clone.exprBody, visitExpr)
    return name
  }

  function visitExpr(e: Expr): void {
    if (e.kind === 'call' && e.typeArgs !== undefined && !listQueries.has(e)) {
      const name = e.callee.kind === 'name' || e.callee.kind === 'member' ? e.callee.name : null
      const list = name === null ? undefined : templates.get(name)
      const tpl = list?.find((t) => t.method.params.length >= e.args.length)
      if (tpl !== undefined && tpl.method.typeParams?.length === e.typeArgs.length) {
        const spec = specialize(tpl, e.typeArgs, e.line, e.col)
        e.callee = { ...e.callee, name: spec }
        e.typeArgs = undefined
        walkExpr(e.callee, visitExpr)
        for (const a of e.args) walkExpr(a, visitExpr)
        return
      }
    }
    walkExpr(e, visitExpr, false)
  }

  for (const u of units) {
    for (const s of u.stmts) if (s.kind !== 'localFunc' || !s.typeParams?.length) walkStmt(s, visitExpr)
    for (const owner of owners) {
      for (const m of owner.members) {
        if (m.kind === 'field' && m.init !== null) walkExpr(m.init, visitExpr)
        else if (m.kind === 'method') {
          if ((m.typeParams?.length ?? 0) > 0) continue
          if (m.body !== null) walkStmt(m.body, visitExpr)
          if (m.exprBody != null) walkExpr(m.exprBody, visitExpr)
        } else if (m.kind === 'ctor') {
          if (m.body !== null) walkStmt(m.body, visitExpr)
          if (m.exprBody != null) walkExpr(m.exprBody, visitExpr)
        } else if (m.kind === 'prop') {
          if (m.exprBody != null) walkExpr(m.exprBody, visitExpr)
          for (const a of m.accessors) walkStmt(a.body, visitExpr)
        }
      }
    }
  }

  for (const owner of owners) {
    owner.members = owner.members.filter((m) => m.kind !== 'method' || (m.typeParams?.length ?? 0) === 0)
  }
  for (const u of units) u.stmts = u.stmts.filter((s) => s.kind !== 'localFunc' || !s.typeParams?.length)
}
