import type { CompilationUnit, Expr, Stmt } from './ast.ts'

type Buffer = { name: string; temp: string }
type Write = { buffer: Buffer; value: Expr }
type Append = { name: string; value: Expr }

// 只改写不使用赋值结果的独立语句。右侧出现原变量时仍需逐次构造快照。
function append(expr: Expr): Append | undefined {
  if (expr.kind !== 'assign' || expr.target.kind !== 'name') return
  const name = expr.target.name
  if (expr.op === '+=') return { name, value: expr.value }
  const rhs = expr.value
  if (expr.op === '=' && rhs.kind === 'binary' && rhs.op === '+' &&
      rhs.left.kind === 'name' && rhs.left.name === name) return { name, value: rhs.right }
}

function isLoop(s: Stmt): boolean {
  return s.kind === 'for' || s.kind === 'foreach' || s.kind === 'while' || s.kind === 'dowhile'
}

// 仅认同一块中已初始化的文本变量。属性、引用参数和 Unity 暴露的全局字段仍逐次写回。
export function planTextLoops(unit: CompilationUnit, globals: boolean) {
  const loops = new WeakMap<Stmt, Buffer[]>()
  const writes = new WeakMap<Stmt, Write>()
  const shared = new Set<string>()
  const captured = new Set<string>()
  const reserved = new Set<string>()
  const blocks: Stmt[][] = []
  let id = 0

  function collect(node: unknown, callable: boolean, closure: boolean): void {
    if (!node || typeof node !== 'object') return
    if (Array.isArray(node)) {
      for (const child of node) collect(child, callable, closure)
      return
    }
    const item = node as Record<string, unknown>
    if (typeof item.name === 'string' && item.name.startsWith('csay_text_buffer_')) reserved.add(item.name)
    if (item.kind === 'name') {
      if (callable && globals) shared.add(item.name as string)
      if (closure) captured.add(item.name as string)
      return
    }
    if (item.kind === 'block') blocks.push(item.stmts as Stmt[])
    if (item.kind === 'lambda' || (item.kind === 'localFunc' && callable)) closure = true
    if (item.kind === 'localFunc' || item.kind === 'lambda') callable = true
    for (const key in item) if (typeof item[key] === 'object') collect(item[key], callable, closure)
  }

  function inspect(loop: Stmt, locals: Set<string>) {
    const invalid = new Set<string>()
    const entries = new Map<string, [Stmt, Expr][]>()
    function visit(node: unknown, allow: boolean) {
      if (!node || typeof node !== 'object') return
      if (Array.isArray(node)) {
        for (const child of node) visit(child, allow)
        return
      }
      const item = node as Record<string, unknown>
      // 插值片段也叫 expr，但只有独立的表达式语句带有源位置。
      if (allow && item.kind === 'expr' && 'line' in item) {
        const match = append(item.expr as Expr)
        if (match && locals.has(match.name)) {
          const list = entries.get(match.name) ?? []
          list.push([node as Stmt, match.value])
          entries.set(match.name, list)
          visit(match.value, false)
          return
        }
      }
      if (item.kind === 'name' || item.kind === 'var' || item.kind === 'foreach') invalid.add(item.name as string)
      // 回退区域会释放本轮的分配，不能让缓冲区跨过它。异常块和嵌套函数也保留原写法。
      if (item.kind === 'region' || item.kind === 'try' || item.kind === 'lambda' || item.kind === 'localFunc') allow = false
      for (const key in item) {
        // 循环头内联生成，不经过独立语句的追加逻辑。
        if (typeof item[key] === 'object') visit(item[key], allow && !(item.kind === 'for' && key === 'init'))
      }
    }
    visit(loop, true)
    const buffers: Buffer[] = []
    for (const [name, list] of entries) {
      if (invalid.has(name)) continue
      let temp: string
      do { temp = 'csay_text_buffer_' + id++ } while (reserved.has(temp))
      const buffer = { name, temp }
      buffers.push(buffer)
      for (const [stmt, value] of list) writes.set(stmt, { buffer, value })
    }
    if (buffers.length) loops.set(loop, buffers)
  }

  collect(unit.decls, true, false)
  collect(unit.stmts, false, false)
  if (globals) blocks.push(unit.stmts)
  for (const stmts of blocks) {
    if (!stmts.some(isLoop)) continue
    const locals = new Set<string>()
    for (const s of stmts) {
      if (s.kind === 'var' && s.init && s.type.kind === 'named' && s.type.name === '文本' &&
          !captured.has(s.name) && (stmts !== unit.stmts || !shared.has(s.name))) locals.add(s.name)
      if (locals.size && isLoop(s)) inspect(s, locals)
    }
  }
  return { loops, writes }
}
