import type { CompilationUnit, Decl, Stmt } from './ast.ts'
import type { AnalysisPass } from './analysis-cache.ts'
import type { FunctionLinker, TypeLinker } from './semantics.ts'

// 两种独立程序都把各文件合并到同一作用域。诊断时保留源码名称，
// 生成前只改写有冲突的私有声明、类型引用以及语义检查实际绑定的名字。
export function prepareModuleLinks(program: CompilationUnit, units: Map<string, CompilationUnit>,
  owners: Map<Stmt, string>, privateTypes: Map<string, Set<string>>, publicTypes: ReadonlyMap<string, string>,
  namespaces: ReadonlyMap<string, Exclude<Decl, { kind: 'namespace' }>>, analysis?: AnalysisPass, preserveNamespaces = false) {
  const first = new Map<string, string | undefined>()
  const conflicts = new Set<string>()
  for (const fn of program.stmts) {
    if (fn.kind !== 'localFunc') continue
    const owner = owners.get(fn)
    if (!first.has(fn.name)) first.set(fn.name, owner)
    else if (first.get(fn.name) !== owner) conflicts.add(fn.name)
  }
  const typeNames = new Map<string, Map<string, string>>()
  for (const [name, files] of privateTypes) {
    if (files.size < 2 && !publicTypes.has(name)) continue
    for (const file of files) {
      let names = typeNames.get(file)
      if (!names) typeNames.set(file, names = new Map())
      names.set(name, name)
    }
  }
  // Player 依据 CLR 完整名迁移状态，不能依赖声明顺序或临时编号。
  if (!conflicts.size && !typeNames.size && !namespaces.size) return
  const aliases = new Map<string, string>()
  if (namespaces.size) {
    const shortNames = new Set(program.decls.filter(d => d.kind !== 'namespace').map(d => d.name))
    for (const [path, decl] of namespaces) {
      if (shortNames.has(decl.name)) {
        if (!preserveNamespaces) aliases.set(path, decl.name)
      } else {
        shortNames.add(decl.name)
        if (preserveNamespaces) aliases.set(decl.name, path)
      }
    }
  }
  const used = new Set<string>()
  function collect(node: unknown) {
    if (!node || typeof node !== 'object') return
    if ('name' in node && typeof node.name === 'string') used.add(node.name)
    for (const value of Object.values(node)) collect(value)
  }
  if (conflicts.size || typeNames.size || (!preserveNamespaces && aliases.size)) collect(program)
  let next = 0
  function allocate(name: string) {
    let internal: string
    do { internal = '__csay_private_' + next++ + '_' + name } while (used.has(internal))
    used.add(internal)
    return internal
  }
  for (const names of typeNames.values()) for (const name of names.keys()) names.set(name, allocate(name))
  if (!preserveNamespaces) for (const [path, name] of aliases) aliases.set(path, allocate(name))
  const groups = new Map<string, string>()
  const counts = new Map<string, number>()
  const targets = new Map<Parameters<FunctionLinker>[0], { name: string; index: number }>()
  for (const fn of program.stmts) {
    if (fn.kind !== 'localFunc' || !conflicts.has(fn.name)) continue
    let name = fn.name
    const owner = owners.get(fn)
    if (owner !== undefined) {
      const key = owner + '\0' + name
      if (!groups.has(key)) groups.set(key, allocate(name))
      name = groups.get(key)!
    }
    const index = counts.get(name) ?? 0
    counts.set(name, index + 1)
    targets.set(fn, { name, index })
  }
  const changes: (() => void)[] = []
  const bind: FunctionLinker = (decl, ref, call) => {
    const target = targets.get(decl)
    if (!target) return
    analysis?.linkedSymbol()
    changes.push(() => {
      ref.name = target.name
      if (call) call.overload = target.index
    })
  }
  function typeBinder(file: string): TypeLinker | undefined {
    const names = typeNames.get(file)
    if (!names && !namespaces.size) return
    return (ref, path) => {
      const name = path && namespaces.has(path)
        ? preserveNamespaces ? path : aliases.get(path) ?? namespaces.get(path)!.name
        : names?.get(ref.name) ?? (preserveNamespaces ? aliases.get(ref.name) : undefined)
      if (!name) return
      analysis?.linkedSymbol()
      changes.push(() => {
        if (ref.kind === 'member') {
          Reflect.deleteProperty(ref, 'target')
          Object.assign(ref, { kind: 'name' })
        }
        ref.name = name
      })
    }
  }
  return { bind, typeBinder, apply() {
    for (const [fn, target] of targets) {
      if (fn.name === target.name) continue
      fn.sourceName = fn.name
      fn.name = target.name
    }
    for (const change of changes) change()
    if (!preserveNamespaces) for (const [path, name] of aliases) renameDeclaration(namespaces.get(path)!, name)
    for (const [file, unit] of units) {
      const local = typeNames.get(file)
      if (local || aliases.size) renameTypes(unit, local ? new Map([...aliases, ...local]) : aliases)
    }
  } }
}

function renameDeclaration(decl: Exclude<Decl, { kind: 'namespace' }>, name: string) {
  decl.name = name
  if ('members' in decl) for (const member of decl.members) if (member.kind === 'ctor') member.name = name
}

function renameTypes(unit: CompilationUnit, names: Map<string, string>) {
  function visit(node: unknown, visible: Map<string, string>) {
    if (!node || typeof node !== 'object') return
    if ('typeParams' in node && Array.isArray(node.typeParams)) {
      visible = new Map(visible)
      for (const param of node.typeParams) visible.delete(param)
    }
    if ('kind' in node && node.kind === 'named' && 'typeArgs' in node && 'name' in node && typeof node.name === 'string') {
      const nullable = node.name.endsWith('?')
      const name = visible.get(nullable ? node.name.slice(0, -1) : node.name)
      if (name) node.name = name + (nullable ? '?' : '')
    }
    if ('retType' in node && typeof node.retType === 'string') {
      node.retType = node.retType.replace(/[\p{L}_][\p{L}\p{N}_.]*/gu, name => visible.get(name) ?? name)
    }
    if ('methodOwner' in node && typeof node.methodOwner === 'string') {
      node.methodOwner = visible.get(node.methodOwner) ?? node.methodOwner
    }
    if ('constOwner' in node && typeof node.constOwner === 'string') {
      node.constOwner = visible.get(node.constOwner) ?? node.constOwner
    }
    for (const child of Object.values(node)) visit(child, visible)
  }
  for (const decl of unit.decls) {
    const name = names.get(decl.name)
    if (!name || decl.kind === 'namespace' || !decl.modifiers.includes('私有')) continue
    renameDeclaration(decl, name)
  }
  visit(unit, names)
}
