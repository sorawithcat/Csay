// 构造器、方法和函数共用类型实参的匹配及复制规则。
import type { Decl, Expr, TypeRef } from './ast.ts'
import { arrangeArguments } from './arguments.ts'

export function typeKey(t: TypeRef): string {
  if (t.kind === 'array') return `${typeKey(t.elem)}[]`
  if (t.typeArgs.length === 0) return t.name
  return `${t.name}<${t.typeArgs.map(typeKey).join(',')}>`
}

// 数组和可空后缀不能直接拼进生成的 C 或 C# 标识符。重名由各自的实例表消解。
export function mangle(t: TypeRef): string {
  if (t.kind === 'array') return `${mangle(t.elem)}_数组`
  const base = t.name.replace(/\./g, '_').replace(/\?$/, '_可空')
  return t.typeArgs.length ? `${base}_${t.typeArgs.map(mangle).join('_')}` : base
}

export function cloneType(t: TypeRef): TypeRef {
  return t.kind === 'array' ? { ...t, elem: cloneType(t.elem) } : { ...t, typeArgs: t.typeArgs.map(cloneType) }
}

export function unify(param: TypeRef, actual: TypeRef, params: string[], inferred: Map<string, TypeRef>): boolean {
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

export function containsTypeParam(type: TypeRef, parameters: string[]): boolean {
  if (type.kind === 'array') return containsTypeParam(type.elem, parameters)
  return parameters.includes(type.name) || type.typeArgs.some((t) => containsTypeParam(t, parameters))
}

export function inferConstructor(
  expr: Extract<Expr, { kind: 'new' }>,
  owner: Extract<Decl, { kind: 'class' | 'struct' | 'interface' }>,
  actualType: (arg: Expr) => TypeRef | null,
): void {
  const parameters = owner.typeParams
  if (!parameters?.length || expr.type.kind !== 'named' || expr.type.typeArgs.length) return
  let result: TypeRef[] | undefined
  for (const ctor of owner.members) {
    if (ctor.kind !== 'ctor' || expr.args.length > ctor.params.length) continue
    const bound = arrangeArguments(expr.args, ctor.params.map(p => p.name), ctor.params.map(p => p.def))
    if (bound.error || ctor.params.slice(bound.args.length).some(p => p.def === null)) continue
    const inferred = new Map<string, TypeRef>()
    const matches = bound.args.every((arg, i) => {
      const actual = actualType(arg)
      return actual === null || unify(ctor.params[i].type, actual, parameters, inferred)
    })
    if (!matches || inferred.size !== parameters.length) continue
    const args = parameters.map(p => inferred.get(p)!)
    // 多个可行构造器给出的类型不一致时，留给已有的类型诊断处理。
    if (result && args.some((type, i) => typeKey(type) !== typeKey(result![i]))) return
    result = args
  }
  // 诊断视图与源码共用类型引用。推断结果只属于本次构造表达式。
  if (result) expr.type = { ...expr.type, typeArgs: result }
}
