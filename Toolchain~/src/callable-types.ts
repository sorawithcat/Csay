import type { TypeRef } from './ast.ts'

type NamedType = Extract<TypeRef, { kind: 'named' }>

export const maxCallableParameters = 16

export function voidType(at: { line: number; col: number }): NamedType {
  return { kind: 'named', name: '无', typeArgs: [], line: at.line, col: at.col }
}

export function builtinCallable(t: NamedType, declared: boolean): { kind: 'Action' | 'Func'; params: TypeRef[]; ret: TypeRef } | null {
  if (declared) return null
  if (t.name === '动作' || (t.name === '函数' && t.typeArgs.length === 0)) {
    return { kind: 'Action', params: t.typeArgs, ret: voidType(t) }
  }
  if (t.name === '函数') {
    return { kind: 'Func', params: t.typeArgs.slice(0, -1), ret: t.typeArgs.at(-1) ?? voidType(t) }
  }
  return null
}

export function callableTypeError(signature: NonNullable<ReturnType<typeof builtinCallable>>): string | null {
  if (signature.kind === 'Func' && (signature.ret.kind === 'named' && signature.ret.name === '无')) {
    return '函数 的最后一个类型参数须为返回值类型；无返回值时请用 动作'
  }
  if (signature.params.length > maxCallableParameters) return `动作 和 函数 最多接收 ${maxCallableParameters} 个参数`
  if (signature.params.some((p) => p.kind === 'named' && p.name === '无')) return '回调的参数类型不能为 无'
  return null
}

export function callableSignatureKey(params: readonly string[], ret: string): string {
  return '#' + encodeURIComponent(JSON.stringify([params, ret]))
}
