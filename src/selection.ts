import type { Base, CaseClause, Expr, Stmt } from './ast.ts'

function integer(expr: Expr): bigint | undefined {
  if (expr.kind === 'paren') return integer(expr.expr)
  if (expr.kind === 'unary' && (expr.op === '-' || expr.op === '+')) {
    const n = integer(expr.operand)
    return n === undefined ? undefined : expr.op === '-' ? -n : n
  }
  if (expr.kind !== 'int') return
  return BigInt(expr.text)
}

function textLiteral(expr: Expr): string | undefined {
  if (expr.kind === 'paren') return textLiteral(expr.expr)
  if (expr.kind === 'string' && expr.segs.every(s => s.kind === 'text'))
    return expr.segs.map(s => s.text).join('')
}

// 普通 case 要求编译期常量。其他表达式按书写顺序比较，命中后停止求值。
export function isLiteralCase(expr: Expr): boolean {
  return integer(expr) !== undefined || textLiteral(expr) !== undefined
}

// 情况范围包含右端点。用原始边界比较，最大整数也不需要加一。
export function caseBounds(label: Expr | null) {
  if (label?.kind !== 'binary' || label.op !== '..') return
  const low = integer(label.left), high = integer(label.right)
  if (low !== undefined && high !== undefined) return { low, high }
}

const limits = new Map<string, [bigint, bigint]>([
  ['字节', [0n, 255n]], ['有符号字节', [-128n, 127n]], ['字符', [0n, 65535n]],
  ['短整数', [-32768n, 32767n]], ['无符号短整数', [0n, 65535n]],
  ['整数', [-2147483648n, 2147483647n]], ['无符号整数', [0n, 4294967295n]],
  ['长整数', [-9223372036854775808n, 9223372036854775807n]], ['无符号长整数', [0n, 18446744073709551615n]],
])

export function checkLabels(clauses: CaseClause[], subject: string | null, report: (at: Base, message: string, swap?: boolean) => void) {
  const spans: { low: bigint; high: bigint; at: Expr }[] = []
  const reversed: typeof spans = []
  const bounds = limits.get(subject ?? '')
  function inRange(value: bigint, at: Expr) {
    if (!bounds || value >= bounds[0] && value <= bounds[1]) return true
    report(at, `情况值「${value}」超出「${subject}」的范围`)
    return false
  }
  const texts = new Set<string>()
  let fallback = false
  for (const at of clauses) {
    const label = at.label
    if (!label) {
      if (fallback) report(at, '同一个选择只能有一个默认分支')
      fallback = true
    } else if (label.kind === 'binary' && label.op === '..') {
      const bounds = caseBounds(label)
      if (!bounds) report(label, '情况范围的两端必须是整数字面量')
      else if (!inRange(bounds.low, label.left) || !inRange(bounds.high, label.right)) continue
      else if (bounds.high < bounds.low) reversed.push({ ...bounds, at: label })
      else spans.push({ ...bounds, at: label })
    } else {
      const value = integer(label)
      if (value !== undefined && inRange(value, label)) spans.push({ low: value, high: value, at: label })
      const text = textLiteral(label)
      if (text !== undefined) {
        if (texts.has(text)) report(label, `重复的文本情况「${text}」`)
        texts.add(text)
      }
    }
  }
  for (const bad of reversed) {
    const swap = reversed.length === 1 && !spans.some(s => bad.high <= s.high && s.low <= bad.low)
    report(bad.at, '情况范围的起点不能大于终点', swap)
  }
  spans.sort((a, b) => a.low < b.low ? -1 : a.low > b.low ? 1 : 0)
  let prior = spans[0]
  for (let i = 1; i < spans.length; i++) {
    const span = spans[i]
    if (span.low <= prior.high) {
      const a = prior.at, b = span.at
      const later = a.line > b.line || (a.line === b.line && a.col > b.col) ? a : b
      report(later, `多个情况都包含整数「${span.low}」`)
    }
    if (span.high > prior.high) prior = span
  }
}

// 连续空标签和逗号分隔的标签共用下一个分支体，包括默认标签。
export function selectionGroups(clauses: CaseClause[]) {
  const groups: { labels: Expr[]; fallback: boolean; stmts: Stmt[] }[] = []
  let labels: Expr[] = [], fallback = false
  for (const clause of clauses) {
    if (clause.label) labels.push(clause.label)
    else fallback = true
    if (!clause.stmts.length && clause !== clauses.at(-1)) continue
    groups.push({ labels, fallback, stmts: clause.stmts })
    labels = []
    fallback = false
  }
  return groups
}

type Return = Extract<Stmt, { kind: 'return' }>
export type IntegerReturns = { name: string; starts: bigint[]; targets: number[]; arms: Return[] }

function single(s: Stmt): Stmt {
  while (s.kind === 'block' && s.stmts.length === 1) s = s.stmts[0]
  return s
}

function ungroup(expr: Expr) {
  while (expr.kind === 'paren') expr = expr.expr
  return expr
}

type Interval = { low: bigint; high: bigint }
const logical = new Set(['且', '&&', '或', '||'])

// 子条件已经按起点排序且各自不重叠。按交集、并集归并，避免展开所有条件组合。
function ranges(expr: Expr, name: string, min: bigint, max: bigint): Interval[] | undefined {
  const e = ungroup(expr)
  if (e.kind !== 'binary') return
  const { op } = e
  if (logical.has(op)) {
    const a = ranges(e.left, name, min, max)
    const b = a && ranges(e.right, name, min, max)
    if (!a || !b) return
    const parts: Interval[] = []
    let i = 0, j = 0
    if (op === '&&' || op === '且') {
      while (i < a.length && j < b.length) {
        const low = a[i].low > b[j].low ? a[i].low : b[j].low
        const high = a[i].high < b[j].high ? a[i].high : b[j].high
        if (low <= high) parts.push({ low, high })
        if (a[i].high <= b[j].high) i++
        else j++
      }
    } else {
      while (i < a.length || j < b.length) {
        const item = j === b.length || i < a.length && a[i].low <= b[j].low ? a[i++] : b[j++]
        const last = parts.at(-1)
        if (!last || last.high + 1n < item.low) parts.push(item)
        else if (item.high > last.high) last.high = item.high
      }
    }
    return parts
  }
  const left = ungroup(e.left), right = ungroup(e.right)
  const reverse = right.kind === 'name' && right.name === name
  if (!reverse && (left.kind !== 'name' || left.name !== name)) return
  const literal = reverse ? left : right
  if (literal.kind === 'unary' && ungroup(literal.operand).kind !== 'int') return
  const n = integer(literal)
  if (n === undefined || n < min || n > max) return
  switch (op) {
    case '==': return [{ low: n, high: n }]
    case '!=': return [{ low: min, high: n - 1n }, { low: n + 1n, high: max }].filter(p => p.low <= p.high)
    case '<': case '<=': case '>': case '>=': {
      const gap = op.length === 1 ? 1n : 0n
      const below = (op[0] === '<') !== reverse
      const low = below ? min : n + gap, high = below ? n - gap : max
      return low <= high ? [{ low, high }] : []
    }
  }
}

// 只整理同一个整数形参和字面量之间的比较。动态标签、修改形参的
// 选择表达式和执行其他语句的分支必须继续按原顺序求值。
export function integerReturns(fn: Extract<Stmt, { kind: 'localFunc' }>): IntegerReturns | undefined {
  if (fn.body.kind !== 'block') return
  const body = fn.body.stmts
  const first = body[0]
  if (first?.kind !== 'switch' && (first?.kind !== 'if' || body.length <= 2 && first.els?.kind !== 'if' &&
      body[1]?.kind !== 'if' && body[1]?.kind !== 'switch')) return
  let subject = ungroup(first.kind === 'switch' ? first.subject : first.cond)
  if (first.kind === 'if') {
    while (subject.kind === 'binary' && logical.has(subject.op)) subject = ungroup(subject.left)
    if (subject.kind !== 'binary') return
    const left = ungroup(subject.left)
    subject = left.kind === 'name' ? left : ungroup(subject.right)
  }
  if (subject.kind !== 'name') return
  const name = subject.name
  const param = fn.params.find(p => p.name === name)
  if (!param || param.mode || param.type.kind !== 'named' || param.type.typeArgs.length) return
  const bounds = limits.get(param.type.name)
  if (!bounds) return
  const [min, max] = bounds
  const arms: Return[] = []
  const spans: { low: bigint; high: bigint; arm: number }[] = []
  let fallback = -1
  function add(low: bigint, high: bigint, arm: number) {
    if (low <= high) spans.push({ low, high, arm })
  }
  for (const stmt of body) {
    if (fallback >= 0) return
    let current = stmt
    while (current.kind === 'if') {
      const yes = single(current.then)
      if (yes.kind !== 'return') return
      const intervals = ranges(current.cond, name, min, max)
      if (!intervals) return
      for (const { low, high } of intervals) add(low, high, arms.length)
      arms.push(yes)
      if (!current.els) break
      current = single(current.els)
    }
    if (current.kind === 'if') continue
    if (current.kind === 'return') {
      fallback = arms.push(current) - 1
      continue
    }
    if (current.kind !== 'switch') return
    const value = ungroup(current.subject)
    if (value.kind !== 'name' || value.name !== name) return
    for (const group of selectionGroups(current.clauses)) {
      if (group.stmts.length !== 1) return
      const result = single(group.stmts[0])
      if (result.kind !== 'return') return
      const arm = arms.push(result) - 1
      if (group.fallback) fallback = arm
      for (const label of group.labels) {
        const range = caseBounds(label)
        if (range) add(range.low, range.high, arm)
        else {
          const n = integer(label)
          if (n === undefined) return
          add(n, n, arm)
        }
      }
    }
  }
  if (fallback < 0 || spans.length < 2) return
  // 先按所有边界切分，再按源码顺序认领未覆盖的区间。压缩已认领的
  // 连续下标，避免大量重叠的「若 (值 <= 上限) 返回 …」反复扫描前面的档位。
  const cuts = new Set([min, max + 1n])
  for (const { low, high } of spans) { cuts.add(low); cuts.add(high + 1n) }
  const points = [...cuts].sort((a, b) => a < b ? -1 : a > b ? 1 : 0)
  const index = new Map(points.map((p, i) => [p, i]))
  const next = Int32Array.from(points.keys())
  const owners = new Int32Array(points.length - 1).fill(fallback)
  function free(i: number) {
    while (next[i] !== i) i = next[i] = next[next[i]]
    return i
  }
  for (const { low, high, arm } of spans) {
    const end = index.get(high + 1n)!
    for (let i = free(index.get(low)!); i < end; i = next[i]) {
      owners[i] = arm
      next[i] = free(i + 1)
    }
  }
  const starts: bigint[] = [], targets: number[] = []
  for (let i = 0; i < owners.length; i++) {
    if (i && owners[i] === owners[i - 1]) continue
    starts.push(points[i])
    targets.push(owners[i])
  }
  return { name, starts, targets, arms }
}
