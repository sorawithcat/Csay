import type { Block, BoundMember, CompilationUnit, Stmt, TypeRef } from './ast.ts'
import type { Diagnostic } from './token.ts'
import { annotationNodes, bodyVersion, cloneSyntax, declarationVersion } from './source-cache.ts'
import type { UnityAliasMember } from './unity-aliases.ts'
import { startTiming } from './timings.ts'

type NullArguments = Map<string, Set<number>>
type ReturnFacts = { nullable: boolean; calls: string[] }
type Binding = {
  boundMember?: BoundMember
  boxedShape?: string
  unboxContainer?: true
  boxBranches?: true
  integerCast?: string
  integerSubject?: string
  uint64?: 'left' | 'right' | 'both'
  textConcat?: 'left' | 'right' | 'both'
  overload?: number
  methodOwner?: string
  sequence?: 'list' | 'array' | 'text'
  listQuery?: true
  textQuery?: true
  csayType?: TypeRef
  constOwner?: string
  unityAlias?: UnityAliasMember
  retType?: string
}

function captureBindings(block: Block) {
  const nodes = annotationNodes(block)
  const changes: [number, Binding][] = []
  if (!nodes) return changes
  for (let i = 0; i < nodes.length; i++) {
    const node = nodes[i]
    if ((node.kind === 'name' || node.kind === 'member') && node.boundMember)
      changes.push([i, { boundMember: cloneSyntax(node.boundMember) }])
    if ('boxedShape' in node && node.boxedShape) changes.push([i, { boxedShape: node.boxedShape }])
    if (node.kind === 'cast' && node.unboxContainer) changes.push([i, { unboxContainer: true }])
    if (node.kind === 'cond' && node.boxBranches) changes.push([i, { boxBranches: true }])
    if (node.kind === 'return' && node.integerCast) changes.push([i, { integerCast: node.integerCast }])
    if (node.kind === 'switch' && node.integerSubject) changes.push([i, { integerSubject: node.integerSubject }])
    if ('uint64' in node && node.uint64) changes.push([i, { uint64: node.uint64 }])
    if ('textConcat' in node && node.textConcat) changes.push([i, { textConcat: node.textConcat }])
    if ('sequence' in node && node.sequence) changes.push([i, { sequence: node.sequence }])
    if ((node.kind === 'call' || node.kind === 'new') && node.overload !== undefined)
      changes.push([i, node.kind === 'call' && node.methodOwner
        ? { overload: node.overload, methodOwner: node.methodOwner } : { overload: node.overload }])
    if (node.kind === 'call') {
      if (node.listQuery) changes.push([i, { listQuery: true }])
      if (node.textQuery) changes.push([i, { textQuery: true }])
    } else if (node.kind === 'member') {
      if (node.constOwner !== undefined) changes.push([i, { constOwner: node.constOwner }])
      if (node.csayType !== undefined) changes.push([i, { csayType: cloneSyntax(node.csayType) }])
      if (node.unityAlias) changes.push([i, { unityAlias: cloneSyntax(node.unityAlias) }])
    } else if (node.kind === 'lambda' && node.retType !== undefined) changes.push([i, { retType: node.retType }])
  }
  return changes
}

const noInputs: ReadonlySet<string> = new Set()

type Body = {
  inputs: ReadonlySet<string>
  returns?: Map<string, boolean>
  regions?: Map<string, ReadonlySet<number> | undefined>
  bindings?: [number, Binding][]
}

type Context = {
  nullVars: Set<string>
  nullReturns: Map<string, boolean>
  regionEffects: () => Map<string, Set<number>>
  diags: Diagnostic[]
  shapes: ReadonlyMap<string, unknown>
  annotate: boolean
}

type NullFacts = {
  nullParams: ReadonlyMap<string, ReadonlySet<number>>
  nullReturns: ReadonlyMap<string, boolean>
  regionEffects?: Map<string, Set<number>>
}

type Project = {
  layouts: object[]
  prelude?: CompilationUnit
  preludeInputs?: { params: NullFacts['nullParams']; nullable: Set<string> }
  aliases?: string
  trackSources: boolean
  view: boolean
  names: WeakSet<object>
  bodies: WeakMap<object, Body>
}

const projects = new WeakMap<object, Project>()
// 局部摘要只依赖本段语法。每轮仍按本次工程的可见声明重新传播。
const argumentFacts = new WeakMap<object, NullArguments>()
const returnFacts = new WeakMap<object, ReturnFacts>()

function sameSet<T>(a?: ReadonlySet<T>, b?: ReadonlySet<T>) {
  if (a === b) return true
  if (!a || !b || a.size !== b.size) return false
  for (const value of a) if (!b.has(value)) return false
  return true
}

function valid(body: Body, ctx: Context): boolean {
  if (!sameSet(body.inputs, ctx.nullVars)) return false
  if (body.returns) for (const [name, nullable] of body.returns) {
    if (nullable !== (ctx.nullReturns.get(name) === true)) return false
  }
  if (body.regions) for (const [name, effects] of body.regions) {
    if (!sameSet(effects, ctx.regionEffects().get(name))) return false
  }
  return true
}

export function beginAnalysis(units: Iterable<CompilationUnit>, prelude: CompilationUnit | undefined,
  aliases: string | undefined, trackSources: boolean, view: boolean): AnalysisPass | undefined {
  const layouts: object[] = []
  for (const unit of units) {
    const version = declarationVersion(unit)
    if (!version) return
    layouts.push(version)
  }
  const entry = layouts[0]
  if (!entry) return
  let project = projects.get(entry)
  if (!project || project.prelude !== prelude || project.aliases !== aliases || project.view !== view ||
      project.trackSources !== trackSources || project.layouts.length !== layouts.length ||
      project.layouts.some((key, i) => key !== layouts[i])) {
    project = { layouts, prelude, aliases, trackSources, view, names: new WeakSet(), bodies: new WeakMap() }
    projects.set(entry, project)
  }
  return new AnalysisPass(project)
}

export class AnalysisPass {
  private project: Project
  private measuring?: Body
  private linked = false
  private disabled = false
  private nested = false
  private regions = false
  private checked = 0
  private reused = 0
  private namesReused = 0
  private elapsed = startTiming('body-check')
  private preludeReused = false

  constructor(project: Project) { this.project = project }

  checkPrelude(inputs: NullFacts, visit: () => Diagnostic[]) {
    // 预置声明固定，但其函数也会接收项目传入的空值。只在输入一致时整批复用。
    const previous = this.project.preludeInputs
    const nullable = new Set<string>()
    for (const [name, value] of inputs.nullReturns) if (value) nullable.add(name)
    if (previous && previous.params.size === inputs.nullParams.size && sameSet(previous.nullable, nullable)) {
      let same = true
      for (const [name, params] of inputs.nullParams) {
        if (!sameSet(previous.params.get(name), params)) { same = false; break }
      }
      if (same) { this.preludeReused = true; return [] }
    }
    const result = visit()
    if (!result.length && !inputs.regionEffects) this.project.preludeInputs = { params: inputs.nullParams, nullable }
    return result
  }

  checkNames(block: Block, diags: Diagnostic[], visit: () => void) {
    const key = bodyVersion(block)
    if (!key) return visit()
    if (this.project.names.has(key)) { this.namesReused++; return }
    const count = diags.length
    visit()
    // 含错误的块始终重查，尤其不能复用编辑前的快速修复偏移。
    if (count === diags.length) this.project.names.add(key)
    else this.project.bodies.delete(key) // 本轮名称建议需要按实参重新核对签名。
  }

  checkBody(block: Block, ctx: Context, visit: () => void) {
    if (this.measuring || this.disabled) return visit()
    const key = bodyVersion(block)
    if (!key) return visit()
    const previous = this.project.bodies.get(key)
    if (previous && valid(previous, ctx)) {
      if (previous.bindings?.length) {
        const nodes = annotationNodes(block)!
        for (const [index, value] of previous.bindings) {
          Object.assign(nodes[index], value.unityAlias || value.boundMember || value.csayType ? cloneSyntax(value) : value)
        }
      }
      this.reused++
      return
    }
    this.checked++
    const count = ctx.diags.length
    const shapes = ctx.shapes.size
    const facts: Body = { inputs: ctx.nullVars.size ? new Set(ctx.nullVars) : noInputs }
    this.measuring = facts
    this.linked = false
    try { visit() } finally { this.measuring = undefined }
    if (this.linked || this.disabled || count !== ctx.diags.length || ctx.shapes.size !== shapes) return
    if (ctx.annotate) {
      const bindings = captureBindings(block)
      if (bindings.length) facts.bindings = bindings
    }
    this.project.bodies.set(key, facts)
  }

  beginUnit() { this.disabled = false }

  // 链接目标是本轮合并程序中的声明，不能把指向上次语法树的引用放进快照。
  linkedSymbol() { if (this.measuring) this.linked = true }

  nestedDeclaration() {
    // 嵌套声明能改变后续可见重载，不能跨过这条边界跳过分析。
    if (this.measuring) this.nested = this.disabled = true
  }

  readReturn(name: string, nullable: boolean) {
    if (this.measuring) (this.measuring.returns ??= new Map()).set(name, nullable)
  }

  readRegion(name: string, effects: Set<number> | undefined) {
    if (this.measuring) (this.measuring.regions ??= new Map()).set(name, effects)
  }

  arguments(root: Stmt, compute: () => NullArguments) {
    const key = root.kind === 'block' ? bodyVersion(root) ?? root.stmts : undefined
    if (!key) return compute()
    let facts = argumentFacts.get(key)
    if (!facts) { facts = compute(); argumentFacts.set(key, facts) }
    return facts
  }

  returns(root: Stmt, compute: () => ReturnFacts) {
    const key = root.kind === 'block' ? bodyVersion(root) ?? root.stmts : undefined
    if (!key) return compute()
    let facts = returnFacts.get(key)
    if (!facts) { facts = compute(); returnFacts.set(key, facts) }
    return facts
  }

  // 私有声明使区域分析可能使用单独的文件视图，不能只检查项目的汇总表。
  usesRegionEffects() { this.regions = true }

  get canIsolate() { return !this.nested && !this.regions }

  sameFlow(previous: object, block: Block, constructor = false): boolean {
    const current = bodyVersion(block)!
    const before = argumentFacts.get(previous)
    const after = argumentFacts.get(current)
    if (!before || !after || before.size !== after.size) return false
    for (const [name, params] of before) if (!sameSet(params, after.get(name))) return false
    if (constructor) return true
    const a = returnFacts.get(previous)
    const b = returnFacts.get(current)
    return !!a && !!b && a.nullable === b.nullable && a.calls.length === b.calls.length &&
      a.calls.every((name, i) => b.calls[i] === name)
  }

  finish(isolated = false) {
    this.elapsed?.({ checked: this.checked, reused: this.reused, namesReused: this.namesReused, isolated,
      preludeReused: this.preludeReused || (isolated && !!this.project.prelude) })
  }
}
