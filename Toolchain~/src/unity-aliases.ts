import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { findUnityAssetProject } from './unity-project.ts'
import type { Decl, Param, TypeRef } from './ast.ts'
import lexical from './lexical-rules.cjs'
import { parse, PRIMITIVE_TYPES } from './parser.ts'
import { BUILTIN_NAMES } from './stdlib.ts'
import { KEYWORDS } from './token.ts'
import { UNITY_PRELUDE_TYPES, UNITY_PRELUDE_FUNCS } from './unity-prelude.ts'

export const UNITY_ALIAS_FILE = 'Csay中文别名.json'
const identifier = new RegExp(`^${lexical.identifier}$`, 'u')
const qualified = new RegExp(`^@?${lexical.identifier}(?:\\.@?${lexical.identifier})*$`, 'u')

export interface UnityAliasMember {
  name: string
  nativeName: string
  nativeOwner: string
  type: TypeRef
  params?: Param[]
  nativeParams?: (string | undefined)[]
  static: boolean
  readonly: boolean
}

export interface UnityAlias {
  nativeType: string
  members: Map<string, UnityAliasMember>
}

export interface ProjectUnityAliases {
  path: string
  preserveNamespaces: boolean
  types: Map<string, UnityAlias>
  declarations: Decl[]
  hintSource: string
  sourceText: string
}

export class UnityAliasError extends Error {
  readonly file: string
  constructor(file: string, message: string) { super(message); this.file = file }
}

export function readUnityAliases(file: string, beforeRead?: (path: string) => void,
  previous?: ProjectUnityAliases): ProjectUnityAliases | undefined {
  const project = findUnityAssetProject(file)
  if (!project) return undefined
  const path = join(project.assets, UNITY_ALIAS_FILE)
  if (!existsSync(path)) return undefined
  const fail = (message: string): never => { throw new UnityAliasError(path, `Unity 中文别名：${message}`) }
  const object = (value: unknown, label: string): Record<string, unknown> => {
    if (value === null || typeof value !== 'object' || Array.isArray(value)) return fail(`「${label}」应为对象`)
    return value as Record<string, unknown>
  }
  const list = (value: unknown, label: string): unknown[] => Array.isArray(value) ? value : fail(`「${label}」应为列表`)
  const nameOf = (value: unknown, label: string): string => {
    if (typeof value !== 'string' || !identifier.test(value) || KEYWORDS.has(value)) return fail(`「${label}」需要有效的 Csay 名称`)
    return value
  }
  const targetOf = (value: unknown, label: string, isType = false): string => {
    if (typeof value !== 'string' || !qualified.test(value) || /[\u{10000}-\u{10ffff}]/u.test(value) ||
        (!isType && value.includes('.'))) return fail(`「${label}」需要有效的 C# 名称`)
    return value
  }
  const typeOf = (value: unknown, label: string): string => {
    if (typeof value !== 'string' || !/^[\p{Script=Han}\w .<>?,\[\]（）＜＞《》，、？．［］【】]+$/u.test(value)) return fail(`「${label}」需要有效的 Csay 类型`)
    return value
  }
  const comment = (value: unknown, indent: string): string => typeof value === 'string'
    ? value.split(/\r\n?|\n/).map(line => `${indent}/// ${line}\n`).join('') : ''

  let data: unknown
  let sourceText: string
  try {
    beforeRead?.(path)
    sourceText = readFileSync(path, 'utf8').replace(/^\uFEFF/, '')
    if (previous?.path === path && previous.sourceText === sourceText) return previous
    data = JSON.parse(sourceText)
  } catch (error) {
    return fail(`无法读取 ${UNITY_ALIAS_FILE}（${(error as Error).message}）`)
  }
  const types = new Map<string, UnityAlias>()
  const source: string[] = []
  const specs = new Map<string, Map<string, Omit<UnityAliasMember, 'type' | 'params'>>>()
  const config = object(data, UNITY_ALIAS_FILE)
  if (config.保留命名空间 !== undefined && typeof config.保留命名空间 !== 'boolean')
    fail('「保留命名空间」应为 true 或 false')
  for (const entry of list(config.类型, '类型')) {
    const spec = object(entry, '类型')
    const name = nameOf(spec.名称, '类型名称')
    if (types.has(name) || UNITY_PRELUDE_TYPES.has(name) || UNITY_PRELUDE_FUNCS.has(name) || BUILTIN_NAMES.has(name) || PRIMITIVE_TYPES.has(name)) {
      fail(`类型名称「${name}」已被使用`)
    }
    const nativeType = targetOf(spec['C#类型'], `${name} 的 C# 类型`, true)
    types.set(name, { nativeType, members: new Map() })
    const members = new Map<string, Omit<UnityAliasMember, 'type' | 'params'>>()
    specs.set(name, members)
    const kind = spec.种类 ?? '类'
    if (kind !== '类' && kind !== '结构') fail(`「${name}」的种类应为「类」或「结构」`)
    source.push(`${comment(spec.说明, '')}${kind} ${name} {`)
    for (const item of list(spec.成员 ?? [], `${name} 的成员`)) {
      const member = object(item, `${name} 的成员`)
      const memberName = nameOf(member.名称, `${name} 的成员名称`)
      const label = `${name}.${memberName}`
      if (memberName === name || members.has(memberName)) fail(`「${label}」与类型或已声明的成员同名`)
      const nativeName = targetOf(member['C#成员'], `${label} 的 C# 成员`)
      const type = typeOf(member.类型, `${label} 的类型`)
      const nativeParams: (string | undefined)[] = []
      const parameterNames = new Set<string>()
      const params = member.参数 === undefined ? undefined : list(member.参数, `${label} 的参数`).map((value) => {
        const param = object(value, `${label} 的参数`)
        const paramName = nameOf(param.名称, `${label} 的参数名称`)
        if (parameterNames.has(paramName)) fail(`「${label}」有重复的参数「${paramName}」`)
        parameterNames.add(paramName)
        nativeParams.push(param['C#参数'] === undefined ? undefined : targetOf(param['C#参数'], `${label}.${paramName} 的 C# 参数`))
        const mode = param.方式
        if (mode !== undefined && mode !== '引用' && mode !== '输出') fail(`「${label}.${paramName}」的参数方式应为「引用」或「输出」`)
        return `${mode === undefined ? '' : mode + ' '}${typeOf(param.类型, `${label}.${paramName} 的类型`)} ${paramName}`
      })
      if (params === undefined && type === '无') fail(`字段或属性「${label}」需要有值类型`)
      const isStatic = member.静态 === true
      members.set(memberName, { name: memberName, nativeName, nativeOwner: nativeType, nativeParams, static: isStatic, readonly: member.只读 === true })
      const signature = `    公开 ${isStatic ? '静态 ' : ''}${type} ${memberName}`
      source.push(comment(member.说明, '    ') + (params === undefined ? signature + ';' : `${signature}(${params.join(', ')}) { 抛出 新 异常(""); }`))
    }
    source.push('}')
  }
  const hintSource = source.join('\n')
  const { unit, diags } = parse(hintSource)
  const error = diags.find(d => d.severity === 'error')
  if (error) fail(`成员签名不合法（${error.message}）`)
  for (const decl of unit.decls) {
    if (decl.kind !== 'class' && decl.kind !== 'struct') continue
    const alias = types.get(decl.name)!
    for (const member of decl.members) {
      if (member.kind !== 'method' && member.kind !== 'field') continue
      const spec = specs.get(decl.name)!.get(member.name)!
      const type = member.kind === 'method' ? member.ret : member.type
      alias.members.set(member.name, { ...spec, type, ...(member.kind === 'method' ? { params: member.params } : {}) })
    }
  }
  return { path, types, declarations: unit.decls, hintSource, sourceText, preserveNamespaces: config.保留命名空间 === true }
}
