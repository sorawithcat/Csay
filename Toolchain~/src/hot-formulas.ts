import type { CompilationUnit, Expr, Stmt, TypeRef } from './ast.ts'
import { BUILTIN_FUNCTION_NAMES } from './stdlib.ts'
import { bodyVersion } from './source-cache.ts'
import { integerReturns } from './selection.ts'

type Fn = Extract<Stmt, { kind: 'localFunc' }>
type Width = '整数' | '长整数' | '无符号长整数'
type Formula = { base: bigint; terms: Map<string | Step, bigint> }
type Guard = { name: string; op: string; limit: bigint }
type Step = Guard & { slope: bigint; offset: bigint }
export type HotTable = { name: string; starts: bigint[]; slopes: bigint[]; offsets: bigint[] }
type Result = { formula: Formula; calls: boolean; branch?: Guard & { yes: Formula } } | { table: HotTable }

// 只合并同一位宽内的整数加、减和常数倍。每一步都按目标宽度回绕，
// 因此中间结果可以跨过有符号边界，不需要把 64 位数转成浮点数。
function wrap(type: Width, value: bigint) {
  if (type === '无符号长整数') return BigInt.asUintN(64, value)
  return BigInt.asIntN(type === '整数' ? 32 : 64, value)
}

function constant(base: bigint): Formula { return { base, terms: new Map() } }

function combine(type: Width, left: Formula, right: Formula, factor: bigint, reuse = false): Formula {
  const terms = reuse ? left.terms : new Map(left.terms)
  for (const [name, coefficient] of right.terms) {
    const value = wrap(type, (terms.get(name) ?? 0n) + coefficient * factor)
    if (value) terms.set(name, value)
    else terms.delete(name)
  }
  return { base: wrap(type, left.base + right.base * factor), terms }
}

function calculate(type: Width, op: string, left: Formula, right: Formula) {
  if (op === '+' || op === '-') return combine(type, left, right, op === '+' ? 1n : -1n)
  if (op !== '*') return
  if (!left.terms.size) return combine(type, constant(0n), right, left.base)
  if (!right.terms.size) return combine(type, constant(0n), left, right.base)
}

function sameType(t: TypeRef, type: Width) {
  return t.kind === 'named' && t.name === type && !t.typeArgs.length
}

function compare(a: bigint, op: string, b: bigint) {
  switch (op) {
    case '<': return a < b
    case '<=': return a <= b
    case '>': return a > b
    case '>=': return a >= b
    case '==': return a === b
    case '!=': return a !== b
  }
}

function append(table: HotTable, start: bigint, slope: bigint, offset: bigint) {
  if (slope === table.slopes.at(-1) && offset === table.offsets.at(-1)) return
  table.starts.push(start)
  table.slopes.push(slope)
  table.offsets.push(offset)
}

// 记录每个档位起点的系数变化，再按起点做一次前缀和。等于和不等于
// 分别在目标值及其后一个值改变系数，最大值之后的边界不回绕到最小值。
function intervals(type: Width, name: string, formula: Formula): HotTable | undefined {
  const min = type === '整数' ? -2147483648n : type === '长整数' ? -9223372036854775808n : 0n
  const changes = new Map<bigint, { slope: bigint; offset: bigint }>()
  function add(at: bigint, slope: bigint, offset: bigint) {
    if (wrap(type, at) !== at) return
    const old = changes.get(at)
    if (old) { old.slope += slope; old.offset += offset }
    else changes.set(at, { slope, offset })
  }
  add(min, formula.terms.get(name) ?? 0n, formula.base)
  for (const [term, factor] of formula.terms) {
    if (term === name) continue
    if (typeof term === 'string' || term.name !== name) return
    const { op, limit } = term
    const slope = factor * term.slope, offset = factor * term.offset
    if (op === '<' || op === '<=' || op === '!=') add(min, slope, offset)
    if (op === '<' || op === '!=') add(limit, -slope, -offset)
    if (op === '>=' || op === '==') add(limit, slope, offset)
    if (op === '<=' || op === '==') add(limit + 1n, -slope, -offset)
    if (op === '>' || op === '!=') add(limit + 1n, slope, offset)
  }
  const table: HotTable = { name, starts: [], slopes: [], offsets: [] }
  let slope = 0n, offset = 0n
  for (const [start, delta] of [...changes].sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0)) {
    slope = wrap(type, slope + delta.slope)
    offset = wrap(type, offset + delta.offset)
    append(table, start, slope, offset)
  }
  return table
}

// 叶子函数的结果仅依赖自己的参数和函数体。含调用的公式每次重新组合，
// 避免修改库函数后仍使用原系数。
const leaves = new WeakMap<Fn, { version: object; result: Result }>()

function summarize(fn: Fn, type: Width, resolve: (name: string) => Fn | undefined,
  lookup: (target: Fn) => Result | undefined): Result | undefined {
  if (fn.body.kind !== 'block' || fn.params.length > 16 || fn.modifiers?.includes('异步') || fn.typeParams?.length) return
  const version = bodyVersion(fn.body) ?? fn.body
  const cached = leaves.get(fn)
  if (cached?.version === version) return cached.result
  const params = new Map<string, Formula>()
  for (const p of fn.params) {
    if (p.mode || p.def || !sameType(p.type, type)) return
    params.set(p.name, { base: 0n, terms: new Map([[p.name, 1n]]) })
  }
  let calls = false
  let guard: Guard | undefined
  let take = false
  let scope = new Map(params)
  let different = false
  let split: { name: string; owners: WeakMap<Formula, string | false> } | undefined
  function store(name: string, value: Formula) {
    if (split) {
      const prior = split.owners.get(value)
      split.owners.set(value, prior === undefined || prior === name ? name : false)
    }
    scope.set(name, value)
  }
  // 优先沿用单一条件。只有同一个参数出现不同判断时才需要分段。
  function test(arg: Formula, op: string, limit: bigint) {
    if (arg.base || arg.terms.size !== 1) return
    const [name, factor] = arg.terms.entries().next().value!
    if (typeof name !== 'string' || factor !== 1n) return
    if (!guard) guard = { name, op, limit }
    if (name === guard.name && op === guard.op && limit === guard.limit) return take
    if (name === guard.name) different = true
  }
  function read(e: Expr): Formula | undefined {
    switch (e.kind) {
      case 'name': return scope.get(e.name)
      case 'paren': return read(e.expr)
      case 'int': {
        const n = BigInt(e.text)
        return wrap(type, n) === n ? constant(n) : undefined
      }
      case 'unary': {
        if (e.op !== '-' || type === '无符号长整数') return
        if (e.operand.kind === 'int') {
          const n = -BigInt(e.operand.text)
          return wrap(type, n) === n ? constant(n) : undefined
        }
        const value = read(e.operand)
        if (value?.terms.size) return combine(type, constant(0n), value, -1n)
        return
      }
      case 'binary': {
        // 字面量之间的运算有自己的类型推断和常量溢出诊断，交给原生成器。
        if (e.op !== '+' && e.op !== '-' && e.op !== '*') return
        const a = read(e.left)
        const b = a && read(e.right)
        if (!a || !b || (!a.terms.size && !b.terms.size)) return
        return calculate(type, e.op, a, b)
      }
      case 'call': {
        if (e.callee.kind !== 'name' || scope.has(e.callee.name) || e.typeArgs?.length || e.methodOwner) return
        const target = resolve(e.callee.name)
        if (!target || !sameType(target.ret, type) || target.params.length !== e.args.length) return
        const result = lookup(target)
        if (!result || 'table' in result) return
        calls = true
        let formula = result.formula
        const actuals = result.branch ? e.args.map(read) : undefined
        let step: Step | undefined
        if (result.branch) {
          const { name, op, limit, yes } = result.branch
          const arg = actuals![target.params.findIndex(p => p.name === name)]
          if (!arg) return
          // 被调函数的两条路径都已通过纯计算检查，常量实参可在此确定分支。
          if (split && arg.terms.size) {
            if (target.params.length !== 1 || arg.base || arg.terms.size !== 1 || arg.terms.get(split.name) !== 1n) return
            step = { name: split.name, op, limit, slope: (yes.terms.get(name) ?? 0n) - (formula.terms.get(name) ?? 0n),
              offset: yes.base - formula.base }
          } else {
            const hit = arg.terms.size ? test(arg, op, limit) : compare(arg.base, op, limit)
            if (hit === undefined) return
            if (hit) formula = yes
          }
        }
        let value = constant(formula.base)
        for (let i = 0; i < target.params.length; i++) {
          // 即使形参的系数为零，也不能跳过可能有副作用的实参。
          const arg = actuals ? actuals[i] : read(e.args[i])
          if (!arg) return
          const factor = formula.terms.get(target.params[i].name)
          if (factor) value = combine(type, value, arg, factor)
        }
        if (step) value.terms.set(step, 1n)
        return value
      }
    }
  }
  const statements = fn.body.stmts
  function evaluate(): Formula | undefined {
    for (const stmt of statements) {
      if (stmt.kind === 'var' && stmt.init && sameType(stmt.type, type) && !scope.has(stmt.name)) {
        const value = read(stmt.init)
        if (!value) return
        store(stmt.name, value)
      } else if (stmt.kind === 'expr' && stmt.expr.kind === 'assign' && stmt.expr.target.kind === 'name') {
        const { target, op, value } = stmt.expr
        const left = scope.get(target.name)
        const right = left && read(value)
        if (!left || !right) return
        // 分档累加时逐次复制已经收集的项会变成平方开销。变量快照仍在作用域内时必须另存。
        if (split && (op === '+=' || op === '-=') && left.terms.size > 1 && left !== right) {
          const reuse = split.owners.get(left) === target.name
          store(target.name, combine(type, left, right, op === '+=' ? 1n : -1n, reuse))
          continue
        }
        const next = op === '=' ? right : calculate(type, op.slice(0, -1), left, right)
        if (!next) return
        store(target.name, next)
      } else if (stmt.kind === 'if' && stmt.cond.kind === 'binary') {
        if (split) return
        const { left, op, right } = stmt.cond
        if (left.kind !== 'name' || (right.kind !== 'int' && !(right.kind === 'unary' && right.operand.kind === 'int')) ||
            !['<', '<=', '==', '!=', '>', '>='].includes(op)) return
        const arg = scope.get(left.name)
        const limit = read(right)
        if (!arg || !limit) return
        const hit = test(arg, op, limit.base)
        if (hit === undefined) return
        if (!hit && !stmt.els) continue
        if (stmt.els && stmt !== statements.at(-1)) return
        const body = hit ? stmt.then : stmt.els!
        const result = body.kind === 'block' && body.stmts.length === 1 ? body.stmts[0] : body
        return result.kind === 'return' && result.value ? read(result.value) : undefined
      } else if (stmt.kind === 'return' && stmt.value && stmt === statements.at(-1)) {
        return read(stmt.value)
      } else return
    }
  }
  const plan = integerReturns(fn)
  if (plan) {
    const rows: Formula[] = []
    for (const arm of plan.arms) {
      const value = arm.value && read(arm.value)
      if (!value || guard || value.terms.size > (value.terms.has(plan.name) ? 1 : 0)) return
      rows.push(value)
    }
    const table: HotTable = { name: plan.name, starts: [], slopes: [], offsets: [] }
    for (const [i, target] of plan.targets.entries()) {
      const row = rows[target]
      append(table, plan.starts[i], row.terms.get(plan.name) ?? 0n, row.base)
    }
    const result = { table }
    if (!calls) leaves.set(fn, { version, result })
    return result
  }
  const formula = evaluate()
  if (!formula) {
    if (!different || !guard) return
    split = { name: guard.name, owners: new WeakMap() }
    scope = new Map(params)
    const sum = evaluate()
    if (!sum) return
    const table = intervals(type, guard.name, sum)
    return table && { table }
  }
  const result: Result = { formula, calls }
  if (guard) {
    take = true
    scope = new Map(params)
    const yes = evaluate()
    if (!yes) return
    result.branch = { ...guard, yes }
    result.calls = calls
  }
  if (!calls) leaves.set(fn, { version, result })
  return result
}

function expression(formula: Formula, type: TypeRef, at: Stmt): Expr {
  const pos = { line: at.line, col: at.col }
  function literal(n: bigint): Expr {
    const abs: Expr = { ...pos, kind: 'int', text: String(n < 0n ? -n : n) }
    const value: Expr = n < 0n ? { ...pos, kind: 'unary', op: '-', operand: abs } : abs
    return { ...pos, kind: 'cast', type, expr: value }
  }
  function binary(op: string, left: Expr, right: Expr): Expr {
    return { ...pos, kind: 'binary', op, left, right }
  }
  let result: Expr | undefined
  for (const [name, factor] of formula.terms) {
    if (typeof name !== 'string') throw new Error('分档表达式需要先计算区间')
    const variable: Expr = { ...pos, kind: 'name', name }
    const term = factor === 1n ? variable : binary('*', variable, literal(factor))
    result = result ? binary('+', result, term) : term
  }
  if (!result) return literal(formula.base)
  return formula.base ? binary('+', result, literal(formula.base)) : result
}

/** 只改写纯计算规则的副本。组件、字节码和检查器始终使用已绑定的原始语法树。 */
export function foldHotFormulas(unit: CompilationUnit) {
  const frames = new Set<string>()
  const tables = new Map<string, HotTable>()
  const unique = new Map<string, Fn | undefined>()
  for (const fn of unit.stmts) {
    if (fn.kind !== 'localFunc' || BUILTIN_FUNCTION_NAMES.has(fn.name)) continue
    unique.set(fn.name, unique.has(fn.name) ? undefined : fn)
  }
  const summaries = new Map<Fn, Result | undefined>()
  const resolve = (name: string) => unique.get(name)
  let depth = 0
  function lookup(fn: Fn): Result | undefined {
    if (summaries.has(fn)) return summaries.get(fn)
    if (depth >= 48 || fn.ret.kind !== 'named' || fn.ret.typeArgs.length) return
    const type = fn.ret.name
    if (type !== '整数' && type !== '长整数' && type !== '无符号长整数') return
    // 先占位，递归和互递归保留原调用。
    summaries.set(fn, undefined)
    depth++
    const result = summarize(fn, type, resolve, lookup)
    depth--
    summaries.set(fn, result)
    return result
  }
  let changed = false
  const stmts = unit.stmts.map(fn => {
    if (fn.kind !== 'localFunc') return fn
    const result = lookup(fn)
    if (!result) {
      // 未证明为纯整数计算的函数可能抛错。防止 JIT 内联后栈中只剩调用者。
      frames.add(fn.name)
      return fn
    }
    if ('table' in result) {
      if (unique.get(fn.name) !== fn) return fn
      tables.set(fn.name, result.table)
      return fn
    }
    if (fn.body.kind !== 'block' || !result.calls && (result.branch || fn.body.stmts.length === 1)) return fn
    const last = fn.body.stmts.at(-1)!
    let value = expression(result.formula, fn.ret, last)
    if (result.branch) {
      const { name, op, limit, yes } = result.branch
      const pos = { line: last.line, col: last.col }
      const cond: Expr = { ...pos, kind: 'binary', op, left: { ...pos, kind: 'name', name },
        right: expression(constant(limit), fn.ret, last) }
      value = { ...pos, kind: 'cond', cond, then: expression(yes, fn.ret, last), else: value }
    }
    const ret: Stmt = { kind: 'return', line: last.line, col: last.col, value }
    changed = true
    return { ...fn, exprBody: undefined, body: { ...fn.body, stmts: [ret] } }
  })
  return { unit: changed ? { ...unit, stmts } : unit, frames, tables }
}
