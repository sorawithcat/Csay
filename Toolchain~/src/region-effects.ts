// 粗粒度的区域逃逸摘要：判断一个函数/方法会不会把某个参数保存到字段、
// 容器、返回值或未知调用里。只用于抑制明显安全的区域调用警告，不追求精确。

import type { CompilationUnit, Decl, Expr, Stmt } from './ast.ts'
import { patternBinding } from './ast.ts'
import { BUILTIN_NAMES } from './stdlib.ts'
import { bodyVersion } from './source-cache.ts'

interface FnInfo {
  name: string
  params: string[]
  body: Stmt
}

type AliasMap = Map<string, Set<number>>
type Effects = Map<string, Set<number>>

type LocalEffects = {
  direct?: Set<number>
  forwards?: { callee: string; argument: number; parameter: number }[]
}

const localEffects = new WeakMap<object, LocalEffects>()
const noNestedFunctions = new WeakSet<object>()

interface EscapeFact {
  parameter: number
  summary: Set<number>
  firstPublication: number
  callers?: { position: number; parameter: number }[]
}

function collectFuncs(decls: Decl[], stmts: Stmt[], out: FnInfo[], incremental: boolean): void {
  for (const d of decls) {
    if (d.kind === 'namespace') collectFuncs(d.decls, [], out, incremental)
    else if (d.kind === 'class' || d.kind === 'struct' || d.kind === 'interface') {
      for (const m of d.members) {
        if (m.kind === 'method' && m.body !== null) out.push({ name: m.name, params: m.params.map((p) => p.name), body: m.body })
        else if (m.kind === 'ctor' && m.body !== null) out.push({ name: `构造:${d.name}`, params: m.params.map((p) => p.name), body: m.body })
      }
    }
  }
  for (const s of stmts) {
    if (s.kind === 'localFunc') {
      out.push({ name: s.name, params: s.params.map((p) => p.name), body: s.body })
      const key = incremental && bodyVersion(s.body)
      if (key && noNestedFunctions.has(key)) continue
      const count = out.length
      collectLocalFuncs(s.body, out)
      if (key && count === out.length) noNestedFunctions.add(key)
    } else {
      collectLocalFuncs(s, out)
    }
  }
}

function collectLocalFuncs(s: Stmt, out: FnInfo[]): void {
  switch (s.kind) {
    case 'block': s.stmts.forEach((x) => collectLocalFuncs(x, out)); return
    case 'if': collectLocalFuncs(s.then, out); if (s.els !== null) collectLocalFuncs(s.els, out); return
    case 'while': collectLocalFuncs(s.body, out); return
    case 'dowhile': collectLocalFuncs(s.body, out); return
    case 'for': collectLocalFuncs(s.body, out); return
    case 'foreach': collectLocalFuncs(s.body, out); return
    case 'switch': for (const c of s.clauses) c.stmts.forEach((x) => collectLocalFuncs(x, out)); return
    case 'try': collectLocalFuncs(s.body, out); for (const c of s.catches) collectLocalFuncs(c.body, out); if (s.fin !== null) collectLocalFuncs(s.fin, out); return
    case 'region': collectLocalFuncs(s.body, out); return
    case 'using': collectLocalFuncs(s.body, out); return
    case 'localFunc': out.push({ name: s.name, params: s.params.map((p) => p.name), body: s.body }); collectLocalFuncs(s.body, out); return
    default: return
  }
}

const noAliases: ReadonlySet<number> = new Set<number>()

function mergeInto(dst: AliasMap, src: AliasMap): void {
  for (const [k, v] of src) {
    const cur = dst.get(k)
    if (cur === undefined) dst.set(k, new Set(v))
    else for (const n of v) cur.add(n)
  }
}

function aliasesOf(e: Expr, aliases: AliasMap): ReadonlySet<number> {
  switch (e.kind) {
    case 'name': return aliases.get(e.name) ?? noAliases
    case 'paren': case 'cast': return aliasesOf(e.expr, aliases)
    default: return noAliases
  }
}

function analyze(fn: FnInfo, incremental: boolean): LocalEffects {
  const key = incremental && bodyVersion(fn.body)
  const previous = key && localEffects.get(key)
  if (previous) return previous
  const result: LocalEffects = {}
  const aliases: AliasMap = new Map()
  fn.params.forEach((p, i) => aliases.set(p, new Set([i])))

  function mark(sources: ReadonlySet<number>): void {
    if (sources.size === 0) return
    result.direct ??= new Set()
    for (const parameter of sources) result.direct.add(parameter)
  }

  function walkExpr(e: Expr): void {
    switch (e.kind) {
      case 'string': for (const s of e.segs) if (s.kind === 'expr') walkExpr(s.expr); return
      case 'binary': walkExpr(e.left); walkExpr(e.right); return
      case 'unary': case 'postfix': walkExpr(e.operand); return
      case 'assign': {
        walkExpr(e.value)
        const a = aliasesOf(e.value, aliases)
        if (e.target.kind === 'name') {
          aliases.set(e.target.name, new Set(a))
        } else {
          mark(a)
          if (e.target.kind === 'member') walkExpr(e.target.target)
          else if (e.target.kind === 'index') { walkExpr(e.target.target); walkExpr(e.target.index) }
        }
        return
      }
      case 'cond': walkExpr(e.cond); walkExpr(e.then); walkExpr(e.else); return
      case 'call': {
        e.args.forEach(walkExpr)
        const name = e.callee.kind === 'name' ? e.callee.name : e.callee.kind === 'member' ? e.callee.name : null
        if (name === null) return
        e.args.forEach((arg, argument) => {
          for (const parameter of aliasesOf(arg, aliases)) {
            (result.forwards ??= []).push({ callee: name, argument, parameter })
          }
        })
        return
      }
      case 'named': walkExpr(e.value); return
      case 'byref': walkExpr(e.expr); return
      case 'member': walkExpr(e.target); return
      case 'index': walkExpr(e.target); walkExpr(e.index); return
      case 'array': e.elems.forEach(walkExpr); return
      case 'paren': walkExpr(e.expr); return
      case 'lambda': if (e.body.kind === 'block') walkStmt(e.body); else walkExpr(e.body); return
      default: return
    }
  }

  function walkStmt(s: Stmt): void {
    switch (s.kind) {
      case 'block': s.stmts.forEach(walkStmt); return
      case 'var': if (s.init !== null) { walkExpr(s.init); aliases.set(s.name, new Set(aliasesOf(s.init, aliases))) } else aliases.delete(s.name); return
      case 'expr': walkExpr(s.expr); return
      case 'if': {
        walkExpr(s.cond)
        const before = new Map(aliases)
        const binding = patternBinding(s.then)
        if (binding && s.then.kind === 'block' && s.cond.kind === 'binary') {
          aliases.set(binding.name, new Set(aliasesOf(s.cond.left, aliases)))
          for (const statement of s.then.stmts.slice(1)) walkStmt(statement)
          aliases.delete(binding.name)
        } else walkStmt(s.then)
        const thenMap = new Map(aliases)
        aliases.clear(); mergeInto(aliases, before)
        if (s.els !== null) walkStmt(s.els)
        mergeInto(aliases, thenMap)
        return
      }
      case 'while': walkExpr(s.cond); { const before = new Map(aliases); walkStmt(s.body); mergeInto(aliases, before) } return
      case 'dowhile': { const before = new Map(aliases); walkStmt(s.body); walkExpr(s.cond); mergeInto(aliases, before) } return
      case 'for': {
        if (s.init !== null) walkStmt(s.init)
        if (s.cond !== null) walkExpr(s.cond)
        s.step.forEach(walkExpr)
        const before = new Map(aliases); walkStmt(s.body); mergeInto(aliases, before)
        return
      }
      case 'foreach': {
        walkExpr(s.iter)
        const before = new Map(aliases); aliases.delete(s.name); walkStmt(s.body); mergeInto(aliases, before)
        return
      }
      case 'switch': {
        walkExpr(s.subject)
        const before = new Map(aliases)
        const merged = new Map<string, Set<number>>()
        for (const c of s.clauses) {
          if (c.label !== null) walkExpr(c.label)
          aliases.clear(); mergeInto(aliases, before)
          c.stmts.forEach(walkStmt)
          mergeInto(merged, aliases)
        }
        aliases.clear(); mergeInto(aliases, before); mergeInto(aliases, merged)
        return
      }
      case 'return': if (s.value !== null) { walkExpr(s.value); mark(aliasesOf(s.value, aliases)) } return
      case 'throw': walkExpr(s.value); return
      case 'try': {
        const before = new Map(aliases)
        const merged = new Map<string, Set<number>>()
        walkStmt(s.body); mergeInto(merged, aliases)
        for (const c of s.catches) { aliases.clear(); mergeInto(aliases, before); aliases.delete(c.name); walkStmt(c.body); mergeInto(merged, aliases) }
        if (s.fin !== null) { aliases.clear(); mergeInto(aliases, before); walkStmt(s.fin); mergeInto(merged, aliases) }
        aliases.clear(); mergeInto(aliases, before); mergeInto(aliases, merged)
        return
      }
      case 'region': walkStmt(s.body); return
      case 'using': walkExpr(s.target); walkStmt(s.body); return
      case 'localFunc': return
      default: return
    }
  }

  walkStmt(fn.body)
  if (key) localEffects.set(key, result)
  return result
}

export function collectRegionEffects(unit: CompilationUnit, incremental = false): Effects {
  const funcs: FnInfo[] = []
  collectFuncs(unit.decls, unit.stmts, funcs, incremental)
  const summaries: Effects = new Map()
  for (const fn of funcs) if (!summaries.has(fn.name)) summaries.set(fn.name, new Set())
  const byName = new Map<string, (EscapeFact | undefined)[]>()
  function effectOf(name: string, parameter: number): EscapeFact {
    let parameters = byName.get(name)
    if (!parameters) byName.set(name, parameters = [])
    return parameters[parameter] ??= { parameter, summary: summaries.get(name)!, firstPublication: Infinity }
  }

  const pending = new Set<EscapeFact>()
  const roundSize = funcs.length
  const publicationLimit = (roundSize + 2) * roundSize
  function publish(effect: EscapeFact, time: number): void {
    if (time >= publicationLimit || time >= effect.firstPublication) return
    effect.firstPublication = time
    effect.summary.add(effect.parameter)
    pending.add(effect)
  }

  // 局部别名只取决于函数体。扫描一次，记录实参逃逸会传到哪些形参。
  funcs.forEach((fn, position) => {
    if (fn.params.length === 0) return
    const { direct, forwards } = analyze(fn, incremental)
    // 可见函数会随引入关系和私有作用域变化，只复用转发关系，重新判断目标。
    if (forwards) for (const { callee, argument, parameter } of forwards) {
      if (!summaries.has(callee)) {
        if (!BUILTIN_NAMES.has(callee)) publish(effectOf(fn.name, parameter), position)
        continue
      }
      const effect = effectOf(callee, argument)
      const callers = effect.callers ??= []
      callers.push({ position, parameter })
    }
    if (direct) for (const parameter of direct) publish(effectOf(fn.name, parameter), position)
  })

  // 保留原来的扫描顺序和轮次上限。已经经过的调用方要到下一轮才能看到新结果。
  for (const effect of pending) {
    pending.delete(effect)
    if (!effect.callers) continue
    const position = effect.firstPublication % roundSize
    const roundStart = effect.firstPublication - position
    for (const caller of effect.callers) {
      const nextRound = caller.position > position ? roundStart : roundStart + roundSize
      publish(effectOf(funcs[caller.position].name, caller.parameter), nextRound + caller.position)
    }
  }
  return summaries
}
