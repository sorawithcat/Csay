import { randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, statSync, watch as watchDirectory, writeFileSync, type BigIntStats, type FSWatcher } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, dirname, extname, join, relative, resolve } from 'node:path'
import { projectPathKey } from './project-paths.ts'
import type { Base, Decl, Expr, Stmt, TypeRef } from './ast.ts'
import { arrangeArguments } from './arguments.ts'
import { csharpIdentifier, generateCSharp } from './csharp.ts'
import { maxCallableParameters } from './callable-types.ts'
import lexical from './lexical-rules.cjs'
import { Lexer } from './lexer.ts'
import { formatAll } from './diag.ts'
import { loadProgram, RuleLoader, type Loaded } from './loader.ts'
import { bodyVersion, createDependencyCache } from './source-cache.ts'
import { UNITY_ALIAS_FILE } from './unity-aliases.ts'
import { findUnityAssetProject } from './unity-project.ts'
import { startTiming } from './timings.ts'
import { ScopedBindings } from './scoped-bindings.ts'
import { iterationSource } from './stdlib.ts'
import { caseBounds, integerReturns, selectionGroups, type IntegerReturns } from './selection.ts'
import { integerLiteralType, signedMinimum } from './numeric-types.ts'
import { foldHotFormulas, type HotTable } from './hot-formulas.ts'
import { RoslynHost, runDotnet, type UnityReferences } from './roslyn-host.ts'

// 与 CsayHotType 一致。改变已发布的操作或类型编码时需要提升模块格式版本。
const types = { void: 0, int: 1, float: 2, double: 3, bool: 4, string: 5, long: 6, ulong: 7 } as const
const maximumModuleBytes = 4 * 1024 * 1024
type HotType = keyof typeof types
type Fn = Extract<Stmt, { kind: 'localFunc' }>
type Local = { slot: number; type: HotType }
type Signature = {
  index: number; returns: HotType; parameters: HotType[]
  names: string[]; defaults: (Expr | null)[]
}
type Instruction = { op: string; arg: number; line: number; col: number; text?: string }

const typeNames = new Map<string, HotType>([
  ['无', 'void'], ['整数', 'int'], ['浮点数', 'float'], ['长小数', 'double'], ['真假', 'bool'], ['文本', 'string'],
  ['长整数', 'long'], ['无符号长整数', 'ulong'],
])
const wide = (type: HotType) => type === 'long' || type === 'ulong'
const integer = (type: HotType) => type === 'int' || wide(type)
const numeric = (type: HotType) => integer(type) || type === 'float' || type === 'double'

function promoted(left: HotType, right: HotType): HotType {
  if (left === 'double' || right === 'double') return 'double'
  if (left === 'float' || right === 'float') return 'float'
  if (left === 'ulong' || right === 'ulong') return 'ulong'
  return left === 'long' || right === 'long' ? 'long' : 'int'
}

class HotDiagnostic extends Error {
  readonly at: Base

  constructor(at: Base, message: string) {
    super(message)
    this.at = at
  }
}

function hotType(type: TypeRef, allowVoid = false): HotType {
  if (type.kind === 'named' && (type.name === '任务' || type.name === '取消源')) {
    throw new HotDiagnostic(type, '热重载规则入口同步调用。请由组件等待任务，再把结果传入规则函数。')
  }
  const value = type.kind === 'named' && type.typeArgs.length === 0 ? typeNames.get(type.name) : undefined
  if (value === undefined || (!allowVoid && value === 'void')) {
    throw new HotDiagnostic(type, '热重载模块的值类型支持「整数、长整数、无符号长整数、浮点数、长小数、真假、文本」')
  }
  return value
}

class FunctionCompiler {
  readonly code: Instruction[] = []
  format: number
  localCount = 0
  private readonly breaks: Instruction[][] = []
  private readonly continues: Instruction[][] = []
  private readonly signature: Signature
  private readonly functions: Map<string, Signature[]>
  private readonly spareSlots: number[] = []

  constructor(signature: Signature, functions: Map<string, Signature[]>) {
    this.signature = signature
    this.functions = functions
    this.format = wide(signature.returns) || signature.parameters.some(wide) ? 3 : 1
  }

  compile(fn: Fn): void {
    const scope = new ScopedBindings<Local>()
    fn.params.forEach((param, i) => this.defineLocal(scope, param.name, this.signature.parameters[i]))
    const plan = integerReturns(fn)
    if (plan && plan.starts.length >= 8 && plan.starts.length <= plan.arms.length + 1) {
      this.emitReturns(plan, scope)
      return
    }
    const returns = this.statement(fn.body, scope)
    if (this.signature.returns === 'void') this.emit(fn, 'return')
    else if (!returns) throw new HotDiagnostic(fn, `函数「${fn.name}」的部分路径没有返回值`)
  }

  // 用已有的比较、条件跳转和返回指令构造平衡树。稀疏标签产生大量
  // 默认区间时沿用原代码，避免增加模块体积。
  private emitReturns(plan: IntegerReturns, scope: ScopedBindings<Local>): void {
    const { slot, type } = scope.get(plan.name)!
    const positions: number[] = []
    const leaf = (index: number) => {
      const arm = plan.arms[index]
      if (positions[index] !== undefined) this.emit(arm, 'jump', positions[index])
      else {
        positions[index] = this.code.length
        this.statement(arm, scope)
      }
    }
    const branch = (start: number, end: number) => {
      if (end - start === 1) return leaf(plan.targets[start])
      const mid = (start + end) >>> 1
      const at = plan.arms[plan.targets[mid]]
      this.emit(at, 'load', slot)
      this.emit(at, 'literal', types[type], String(plan.starts[mid]))
      this.binary(at, '<', type, type)
      const right = this.emit(at, 'jumpFalse')
      branch(start, mid)
      right.arg = this.code.length
      branch(mid, end)
    }
    branch(0, plan.starts.length)
    // 被较早条件覆盖的分支仍接受字节码后端检查。
    for (let i = 0; i < plan.arms.length; i++) if (positions[i] === undefined) leaf(i)
  }

  private emit(at: Base, op: string, arg = 0, text?: string): Instruction {
    if (this.format < 3) {
      if ((op === 'literal' || op === 'convert' || op === 'binary' || op === 'negate') && arg >= types.long) this.format = 3
      else if (op === 'textLength' || op === 'textIndex' || op === 'textNext') this.format = 2
    }
    const instruction = { op, arg, line: at.line, col: at.col, text }
    this.code.push(instruction)
    return instruction
  }

  private defineLocal(scope: ScopedBindings<Local>, name: string, type: HotType): number {
    const slot = this.localCount++
    scope.set(name, { slot, type })
    return slot
  }

  private convert(at: Base, from: HotType, to: HotType): void {
    if (from === to) return
    if (!numeric(from) || !numeric(to)) throw new HotDiagnostic(at, '值的类型与目标类型不匹配')
    this.emit(at, 'convert', types[to])
  }

  private cast(at: Expr, source: Expr, type: HotType, scope: ScopedBindings<Local>): HotType {
    const actual = this.expression(source, scope)
    if (type === 'string' && actual !== 'void') this.emit(at, 'convert', types.string)
    else if (actual === 'string' && numeric(type)) {
      this.format = 3
      this.emit(at, 'convert', types[type])
    } else this.convert(at, actual, type)
    return type
  }

  private condition(expr: Expr, scope: ScopedBindings<Local>): void {
    if (this.expression(expr, scope) !== 'bool') throw new HotDiagnostic(expr, '条件必须是真假值')
  }

  private statement(stmt: Stmt, scope: ScopedBindings<Local>): boolean {
    switch (stmt.kind) {
      case 'block': {
        const body = scope.child()
        let returns = false
        for (const item of stmt.stmts) returns = this.statement(item, body) || returns
        return returns
      }
      case 'empty': return false
      case 'var': {
        const type = hotType(stmt.type)
        if (stmt.init) this.convert(stmt.init, this.expression(stmt.init, scope), type)
        else this.emit(stmt, 'literal', types[type], type === 'string' ? '' : '0')
        this.emit(stmt, 'store', this.defineLocal(scope, stmt.name, type))
        return false
      }
      case 'expr':
        this.discard(stmt.expr, scope)
        return false
      case 'return': {
        const type = stmt.value ? this.expression(stmt.value, scope) : 'void'
        this.convert(stmt, type, this.signature.returns)
        this.emit(stmt, 'return')
        return true
      }
      case 'if': {
        this.condition(stmt.cond, scope)
        const skip = this.emit(stmt, 'jumpFalse')
        const thenReturns = this.statement(stmt.then, scope.child())
        if (!stmt.els) {
          skip.arg = this.code.length
          return false
        }
        const end = thenReturns ? undefined : this.emit(stmt, 'jump')
        skip.arg = this.code.length
        const elseReturns = this.statement(stmt.els, scope.child())
        if (end) end.arg = this.code.length
        return thenReturns && elseReturns
      }
      case 'while':
      case 'dowhile':
      case 'foreach':
      case 'for':
        this.loop(stmt, scope.child())
        return false
      case 'switch': return this.selection(stmt, scope)
      case 'break':
      case 'continue': {
        const jumps = (stmt.kind === 'break' ? this.breaks : this.continues).at(-1)
        if (!jumps) throw new HotDiagnostic(stmt, stmt.kind === 'break' ? '跳出只能用于循环或选择' : '跳过只能用于循环')
        jumps.push(this.emit(stmt, 'jump'))
        return false
      }
      default: throw new HotDiagnostic(stmt, '这个语句暂不支持在热重载函数中使用')
    }
  }

  private selection(stmt: Extract<Stmt, { kind: 'switch' }>, scope: ScopedBindings<Local>): boolean {
    const type = this.expression(stmt.subject, scope)
    if (!integer(type) && type !== 'string') throw new HotDiagnostic(stmt.subject, '字节码的选择需要整数或文本')
    const slot = this.spareSlots.pop() ?? this.localCount++
    this.emit(stmt, 'store', slot)
    const groups = selectionGroups(stmt.clauses)
    const branches = groups.map(group => group.labels.map(label => {
      this.emit(label, 'load', slot)
      const range = caseBounds(label)
      if (range && label.kind === 'binary') {
        this.binary(label, '>=', type, this.expression(label.left, scope))
        const skip = this.emit(label, 'jumpFalse')
        this.emit(label, 'load', slot)
        this.binary(label, '<=', type, this.expression(label.right, scope))
        const hit = this.emit(label, 'jumpTrue')
        skip.arg = this.code.length
        return hit
      }
      this.binary(label, '==', type, this.expression(label, scope))
      return this.emit(label, 'jumpTrue')
    }))
    this.spareSlots.push(slot)
    const fallback = this.emit(stmt, 'jump')
    const exits: Instruction[] = []
    this.breaks.push(exits)
    let exhaustive = false
    for (const [i, group] of groups.entries()) {
      if (group.fallback) {
        exhaustive = true
        fallback.arg = this.code.length
      }
      for (const hit of branches[i]) hit.arg = this.code.length
      const inner = scope.child()
      let returns = false
      for (const item of group.stmts) returns = this.statement(item, inner) || returns
      if (!returns) exits.push(this.emit(stmt, 'jump'))
    }
    this.breaks.pop()
    if (!exhaustive) fallback.arg = this.code.length
    for (const exit of exits) exit.arg = this.code.length
    return exhaustive && exits.length === 0
  }

  private loop(stmt: Extract<Stmt, { kind: 'while' | 'dowhile' | 'foreach' | 'for' }>, scope: ScopedBindings<Local>): void {
    if (stmt.kind === 'for' && stmt.init) this.statement(stmt.init, scope)
    let index = -1, limit = -1, text = -1
    if (stmt.kind === 'foreach' && stmt.sequence === 'text') {
      // 先保存一次来源。每层循环用自己的偏移，循环内修改原变量不会改变遍历目标。
      text = this.localCount++
      index = this.localCount++
      if (this.expression(stmt.iter, scope) !== 'string') throw new HotDiagnostic(stmt.iter, '遍历需要文本')
      this.emit(stmt, 'store', text)
      this.emit(stmt, 'literal', types.int, '0')
      this.emit(stmt, 'store', index)
    } else if (stmt.kind === 'foreach') {
      const range = iterationSource(stmt.iter)
      if (range.kind !== 'binary' || range.op !== '..')
        throw new HotDiagnostic(stmt.iter, '字节码规则的「遍历」需要文本或整数范围，例如 0..数量')
      if (stmt.elemType && hotType(stmt.elemType) !== 'int') throw new HotDiagnostic(stmt.elemType, '范围的元素类型是整数')
      // 先在外层作用域依次求值，循环体中的同名局部变量不影响上下界。
      index = this.localCount++
      limit = this.localCount++
      if (this.expression(range.left, scope) !== 'int') throw new HotDiagnostic(range.left, '范围的起点需要整数')
      this.emit(range.left, 'store', index)
      if (this.expression(range.right, scope) !== 'int') throw new HotDiagnostic(range.right, '范围的终点需要整数')
      this.emit(range.right, 'store', limit)
    }
    const start = this.code.length
    let exit: Instruction | undefined
    const body = scope.child()
    if (stmt.kind === 'foreach' && text >= 0) {
      this.emit(stmt, 'load', text)
      this.emit(stmt, 'textNext', index)
      this.emit(stmt, 'store', this.defineLocal(body, stmt.name, 'string'))
      exit = this.emit(stmt, 'jumpFalse')
    } else if (stmt.kind === 'foreach') {
      this.emit(stmt, 'load', index)
      this.emit(stmt, 'load', limit)
      this.binary(stmt, '<', 'int', 'int')
      exit = this.emit(stmt, 'jumpFalse')
      this.emit(stmt, 'load', index)
      this.emit(stmt, 'store', this.defineLocal(body, stmt.name, 'int'))
    } else if (stmt.kind !== 'dowhile' && stmt.cond) {
      this.condition(stmt.cond, scope)
      exit = this.emit(stmt, 'jumpFalse')
    }
    this.breaks.push([])
    this.continues.push([])
    this.statement(stmt.body, body)
    for (const next of this.continues.pop()!) next.arg = this.code.length
    if (stmt.kind === 'dowhile') {
      this.condition(stmt.cond, scope)
      this.emit(stmt, 'jumpTrue', start)
    } else {
      if (stmt.kind === 'for') for (const step of stmt.step) this.discard(step, scope)
      if (stmt.kind === 'foreach' && text < 0) {
        this.emit(stmt, 'load', index)
        this.emit(stmt, 'literal', types.int, '1')
        this.binary(stmt, '+', 'int', 'int')
        this.emit(stmt, 'store', index)
      }
      this.emit(stmt, 'jump', start)
    }
    if (exit) exit.arg = this.code.length
    for (const stop of this.breaks.pop()!) stop.arg = this.code.length
  }

  private discard(expr: Expr, scope: ScopedBindings<Local>): void {
    if (this.expression(expr, scope, false) !== 'void') this.emit(expr, 'pop')
  }

  private local(expr: Expr, scope: ScopedBindings<Local>): Local {
    if (expr.kind === 'paren') return this.local(expr.expr, scope)
    if (expr.kind !== 'name') throw new HotDiagnostic(expr, '热重载函数只能读写自己的局部变量和参数')
    const local = scope.get(expr.name)
    if (!local) throw new HotDiagnostic(expr, `找不到局部变量「${expr.name}」`)
    return local
  }

  private call(e: Extract<Expr, { kind: 'call' }>, scope: ScopedBindings<Local>): HotType {
    const name = e.callee.kind === 'name' && !scope.has(e.callee.name) ? e.callee.name : undefined
    const fn = name && this.functions.get(name)?.[e.overload ?? 0]
    if (!fn && name === '文本长度' && e.args.length === 1 && !e.typeArgs?.length)
      return this.textLength(e.args[0], scope, e)
    if (!fn && !e.typeArgs?.length) {
      const member = e.callee.kind === 'member' && !e.args.length ? e.callee : undefined
      const source = member?.target ?? (e.args.length === 1 ? e.args[0] : undefined)
      if (source) {
        switch (member?.name ?? name) {
          case '转文本': return this.cast(e, source, 'string', scope)
          case '转整数': return this.cast(e, source, 'int', scope)
          case '转浮点数': return this.cast(e, source, 'float', scope)
          case '转长小数': return this.cast(e, source, 'double', scope)
        }
      }
    }
    if (!fn || e.typeArgs?.length) throw new HotDiagnostic(e, '热重载函数只能直接调用本模块的普通函数')
    const push = (arg: Expr, index: number) => this.convert(arg, this.expression(arg, scope), fn.parameters[index])
    const ordered = arrangeArguments(e.args, fn.names, fn.defaults)
    if (ordered.error) throw new HotDiagnostic(e, ordered.error)
    if (ordered.args === e.args) {
      if (e.args.length > fn.parameters.length) throw new HotDiagnostic(e, '调用的参数数量不匹配')
      for (let i = 0; i < fn.parameters.length; i++) {
        const arg = e.args[i] ?? fn.defaults[i]
        if (!arg) throw new HotDiagnostic(e, `缺少参数「${fn.names[i]}」`)
        push(arg, i)
      }
    } else {
      // 先按源码顺序求值。只有提前传入的实参需要暂存，嵌套调用不能占用外层尚未读取的槽。
      const positions = new Map(ordered.args.map((arg, i) => [arg, i]))
      const saved = new Map<number, number>()
      let next = 0
      for (const source of e.args) {
        const arg = source.kind === 'named' ? source.value : source
        const index = positions.get(arg)!
        push(arg, index)
        if (index === next) next++
        else {
          const slot = this.spareSlots.pop() ?? this.localCount++
          this.emit(arg, 'store', slot)
          saved.set(index, slot)
        }
      }
      for (; next < ordered.args.length; next++) {
        const arg = ordered.args[next]
        const slot = saved.get(next)
        if (slot === undefined) push(arg, next)
        else {
          this.emit(arg, 'load', slot)
          this.spareSlots.push(slot)
        }
      }
    }
    this.emit(e, 'call', fn.index)
    return fn.returns
  }

  private textLength(target: Expr, scope: ScopedBindings<Local>, at: Expr): HotType {
    if (this.expression(target, scope) !== 'string') throw new HotDiagnostic(at, '字节码只能读取文本的长度')
    this.emit(at, 'textLength')
    return 'int'
  }

  private expression(e: Expr, scope: ScopedBindings<Local>, keep = true): HotType {
    switch (e.kind) {
      case 'int': {
        const name = integerLiteralType(e.text)
        if (!name) throw new HotDiagnostic(e, '数字超出热重载目标的字面量范围')
        const type = typeNames.get(name)!
        this.emit(e, 'literal', types[type], e.text)
        return type
      }
      case 'float': {
        const number = Number(e.text)
        if (!Number.isFinite(number)) throw new HotDiagnostic(e, '数字超出热重载目标的字面量范围')
        this.emit(e, 'literal', types.double, String(number))
        return 'double'
      }
      case 'bool':
        this.emit(e, 'literal', types.bool, e.value ? '1' : '0')
        return 'bool'
      case 'string':
        if (e.segs.length === 1 && e.segs[0].kind === 'text') {
          this.emit(e, 'literal', types.string, e.segs[0].text)
          return 'string'
        }
        this.emit(e, 'literal', types.string, '')
        for (const seg of e.segs) {
          if (seg.kind === 'text') this.emit(e, 'literal', types.string, seg.text)
          else if (this.expression(seg.expr, scope) === 'void') throw new HotDiagnostic(seg.expr, '插值需要一个值')
          this.emit(e, 'binary', types.string, '+')
        }
        return 'string'
      case 'name': {
        const local = this.local(e, scope)
        this.emit(e, 'load', local.slot)
        return local.type
      }
      case 'paren': return this.expression(e.expr, scope, keep)
      case 'cast': return this.cast(e, e.expr, hotType(e.type), scope)
      case 'call': return this.call(e, scope)
      case 'member':
        if (e.name === '长度') return this.textLength(e.target, scope, e)
        throw new HotDiagnostic(e, `热重载字节码暂不支持成员「${e.name}」`)
      case 'index':
        if (this.expression(e.target, scope) !== 'string' || this.expression(e.index, scope) !== 'int')
          throw new HotDiagnostic(e, '字节码只支持用整数下标读取文本')
        this.emit(e, 'textIndex')
        return 'string'
      case 'binary': {
        if (['&&', '||', '且', '或'].includes(e.op)) {
          this.condition(e.left, scope)
          this.emit(e, 'dup')
          const skip = this.emit(e, e.op === '&&' || e.op === '且' ? 'jumpFalse' : 'jumpTrue')
          this.emit(e, 'pop')
          this.condition(e.right, scope)
          skip.arg = this.code.length
          return 'bool'
        }
        const left = this.expression(e.left, scope)
        const right = this.expression(e.right, scope)
        return this.binary(e, e.op, left, right)
      }
      case 'cond': {
        this.condition(e.cond, scope)
        const skip = this.emit(e, 'jumpFalse')
        const left = this.expression(e.then, scope)
        const end = this.emit(e, 'jump')
        skip.arg = this.code.length
        const right = this.expression(e.else, scope)
        end.arg = this.code.length
        if (left === right) return left
        if (!numeric(left) || !numeric(right)) throw new HotDiagnostic(e, '条件表达式的两个结果类型不兼容')
        const type = promoted(left, right)
        this.emit(e, 'convert', types[type])
        return type
      }
      case 'assign': {
        const target = this.local(e.target, scope)
        if (e.op !== '=') this.emit(e, 'load', target.slot)
        const value = this.expression(e.value, scope)
        const type = e.op === '=' ? value : this.binary(e, e.op.slice(0, -1), target.type, value)
        this.convert(e, type, target.type)
        if (keep) this.emit(e, 'dup')
        this.emit(e, 'store', target.slot)
        return keep ? target.type : 'void'
      }
      case 'unary':
      case 'postfix': {
        if (e.op === '++' || e.op === '--') {
          const local = this.local(e.operand, scope)
          this.emit(e, 'load', local.slot)
          if (keep && e.kind === 'postfix') this.emit(e, 'dup')
          this.emit(e, 'literal', types.int, '1')
          this.binary(e, e.op === '++' ? '+' : '-', local.type, 'int')
          if (!numeric(local.type)) throw new HotDiagnostic(e, '自增和自减需要数字')
          if (keep && e.kind === 'unary') this.emit(e, 'dup')
          this.emit(e, 'store', local.slot)
          return keep ? local.type : 'void'
        }
        const minimum = e.kind === 'unary' && signedMinimum(e)
        if (minimum) {
          const type = typeNames.get(minimum)!
          this.emit(e, 'literal', types[type], type === 'int' ? '-2147483648' : '-9223372036854775808')
          return type
        }
        const type = this.expression(e.operand, scope)
        if (e.op === '!' && type === 'bool') this.emit(e, 'not')
        else if (e.op === '-' && numeric(type) && type !== 'ulong') this.emit(e, 'negate', types[type])
        else if (e.op !== '+' || !numeric(type)) throw new HotDiagnostic(e, `热重载暂不支持一元运算「${e.op}」`)
        return type
      }
      default: throw new HotDiagnostic(e, '这个表达式暂不支持在热重载函数中使用')
    }
  }

  private binary(at: Base, op: string, left: HotType, right: HotType): HotType {
    const equality = op === '==' || op === '!='
    const compare = equality || ['<', '<=', '>', '>='].includes(op)
    if (op === '+' && left !== 'void' && right !== 'void' && (left === 'string' || right === 'string')) {
      this.emit(at, 'binary', types.string, op)
      return 'string'
    }
    if (equality && left === right && (left === 'bool' || left === 'string')) {
      this.emit(at, 'binary', types[left], op)
      return 'bool'
    }
    if (numeric(left) && numeric(right)) {
      const type = promoted(left, right)
      if (compare || ['+', '-', '*', '/'].includes(op) || (op === '%' && integer(type))) {
        this.emit(at, 'binary', types[type], op)
        return compare ? 'bool' : type
      }
    }
    throw new HotDiagnostic(at, `这两个操作数暂不支持热重载运算「${op}」`)
  }
}

// Player 按函数名登记公开入口。规则内部调用按语义分析选定的重载绑定。
function ruleFunctions(stmts: Stmt[], entry: string, component = false): Map<Fn, boolean> {
  const names = new Set<string>()
  const functions = new Map<Fn, boolean>()
  for (const fn of stmts) {
    if (fn.kind === 'empty') continue
    if (fn.kind !== 'localFunc') throw new HotDiagnostic(fn, '热重载模块的顶层只定义函数和类型。需要跨版本保留的状态请交给游戏组件。')
    const exported = !component && fn.sourceFile === entry && !fn.genericInstance && !!fn.modifiers?.includes('公开')
    functions.set(fn, exported)
    if (!exported) continue
    if (fn.name === 'CsayHotModuleVersion' || names.has(fn.name))
      throw new HotDiagnostic(fn, `热重载入口「${fn.name}」名称重复或为保留名称`)
    if (fn.typeParams?.length || fn.params.some(p => p.mode || p.def))
      throw new HotDiagnostic(fn, '热重载入口暂不支持泛型、默认参数或引用参数')
    hotType(fn.ret, true)
    for (const parameter of fn.params) hotType(parameter.type)
    names.add(fn.name)
  }
  if (!component && !names.size) throw new HotDiagnostic({ line: 1, col: 1 }, '入口文件至少需要一个公开函数')
  return functions
}

const bindingHeader = '// <auto-generated>Csay --unity-bindings</auto-generated>'

// 接口只依赖公开签名。保留参数名供 C# 补全和命名调用，函数体改动无需触发 Unity 重编译。
function ruleBindings({ unit, entry }: Loaded, className: string): string {
  const fields: string[] = [], init: string[] = [], methods: string[] = []
  const identifier = (name: string) => '@' + csharpIdentifier(name)
  const tag = (type: HotType) => 'global::Csay.Unity.CsayHotType.' +
    (type === 'ulong' ? 'ULong' : type[0].toUpperCase() + type.slice(1))
  for (const [fn, exported] of ruleFunctions(unit.stmts, entry)) {
    if (!exported) continue
    const name = fn.sourceName ?? fn.name
    if (name === className) throw new HotDiagnostic(fn, `公开函数「${name}」与接口类同名，请更换输出文件名`)
    const result = hotType(fn.ret, true)
    const action = result === 'void'
    const params = fn.params.map(p => hotType(p.type))
    const names = fn.params.map(p => identifier(p.name))
    const declaration = params.map((type, i) => type + ' ' + names[i]).join(', ')
    const method = `        public ${result} ${identifier(name)}(${declaration})`
    const literal = JSON.stringify(name)
    const field = 'λ调用' + fields.length
    if (params.length <= maxCallableParameters) {
      const signature = action ? params : [...params, result]
      const generic = signature.length ? `<${signature.join(', ')}>` : ''
      fields.push(`        private readonly global::System.${action ? 'Action' : 'Func'}${generic} ${field};`)
      init.push(`            ${field} = rules.Bind${action ? 'Action' : ''}${generic}(${literal});`)
      methods.push(`${method} => ${field}(${names.join(', ')});`)
    } else {
      fields.push(`        private readonly global::System.Func<object[], object> ${field};`)
      init.push(`            ${field} = rules.Bind(${literal}, ${[result, ...params].map(tag).join(', ')});`)
      const cast = action ? '' : `(${result})`
      methods.push(`${method} => ${cast}${field}(new object[] { ${names.join(', ')} });`)
    }
  }
  const type = identifier(className)
  return [bindingHeader, 'namespace Csay.Rules', '{', `    public sealed class ${type}`, '    {', ...fields, '',
    `        public ${type}(global::Csay.Unity.CsayHotScript rules)`, '        {', ...init, '        }', '',
    ...methods, '    }', '}', ''].join('\n')
}

// 在名称绑定和整套源码的语义检查之后筛选。保留同名重载的原始次序，
// 让已绑定的调用索引、文件私有名和泛型实例在两种后端中保持一致。
function indexRules(unit: Loaded['unit'], entry: string, tables?: ReadonlyMap<string, HotTable>) {
  const groups = new Map<string, Fn[]>()
  const roots = new Set<string>()
  const ordered = ruleFunctions(unit.stmts, entry)
  for (const [fn, exported] of ordered) {
    if (exported) roots.add(fn.name)
    const group = groups.get(fn.name)
    if (group) group.push(fn)
    else groups.set(fn.name, [fn])
  }
  function collect(node: unknown, used: Set<string>) {
    if (!node || typeof node !== 'object') return
    if ('kind' in node && (node.kind === 'name' || node.kind === 'member') &&
        'name' in node && typeof node.name === 'string' && groups.has(node.name)) used.add(node.name)
    for (const child of Object.values(node)) collect(child, used)
  }
  // DLL 里的类、属性初值等仍然完整生成，可以直接引用顶层函数。
  collect(unit.decls, roots)
  const edges = new Map<Fn, { version: object; dependencies: Set<string> }>()
  let selected: { unit: Loaded['unit']; revision: object } | undefined
  return () => {
    const used = new Set(roots)
    let changed = false
    for (const name of used) {
      for (const fn of groups.get(name)!) {
        const version = bodyVersion(fn.body) ?? fn.body
        let edge = edges.get(fn)
        if (edge?.version !== version) {
          changed = true
          edge = { version, dependencies: new Set() }
          collect(fn.params, edge.dependencies)
          if (!tables?.has(fn.name)) collect(fn.body, edge.dependencies)
          edges.set(fn, edge)
        }
        for (const target of edge.dependencies) used.add(target)
      }
    }
    if (selected && !changed) return selected
    const stmts: Fn[] = []
    for (const fn of ordered.keys()) if (used.has(fn.name)) stmts.push(fn)
    // 依赖集合变化后必须重编所有 call 槽位。仅改函数体时可沿用原来的指令计划。
    const previous = selected?.unit
    const same = previous && previous.stmts.length === stmts.length && stmts.every((fn, i) => fn === previous.stmts[i])
    selected = { unit: same ? previous : { ...unit, stmts }, revision: {} }
    return selected
  }
}

const ruleIndexes = new WeakMap<Loaded['unit'], ReturnType<typeof indexRules>>()

function linkedRules(unit: Loaded['unit'], entry: string) {
  let link = ruleIndexes.get(unit)
  if (!link) {
    link = indexRules(unit, entry)
    ruleIndexes.set(unit, link)
  }
  return link()
}

// 绑定到已检查的声明集合。重新链接、重排参数或移动代码行都会产生新单元。
const rulePlans = new WeakMap<Loaded['unit'], ReturnType<typeof planHotModule>>()

function planHotModule(unit: Loaded['unit'], entry: string) {
  if (unit.decls.length) throw new HotDiagnostic(unit.decls[0], '热重载模块只接受顶层函数')
  const signatures = new Map<string, Signature[]>()
  const functions = Array.from(ruleFunctions(unit.stmts, entry), ([fn, exported], index) => {
    if (fn.typeParams?.length || fn.params.some(p => p.mode))
      throw new HotDiagnostic(fn, '字节码函数需要具体类型的值参数，不能使用引用或输出参数')
    if (fn.modifiers?.includes('异步')) throw new HotDiagnostic(fn, '字节码规则只支持同步函数')
    const signature = {
      index, returns: hotType(fn.ret, true), parameters: fn.params.map(p => hotType(p.type)),
      names: fn.params.map(p => p.name), defaults: fn.params.map(p => p.def),
    }
    const group = signatures.get(fn.name)
    if (group) group.push(signature)
    else signatures.set(fn.name, [signature])
    return { fn, file: fn.sourceFile ?? entry, signature, exported, version: undefined as object | undefined, format: 1, json: '' }
  })
  return { signatures, functions }
}

function compileHotModule(loaded: Loaded, incremental: boolean): string {
  const { entry, unit } = loaded
  const plan = rulePlans.get(unit) ?? planHotModule(unit, entry)
  const { functions, signatures } = plan
  const compiled = functions.map(row => {
    const { fn, file, signature, exported } = row
    const version = incremental && bodyVersion(fn.body)
    if (version && row.version === version) return row.json
    const compiler = new FunctionCompiler(signature, signatures)
    compiler.compile(fn)
    row.format = compiler.format
    const json = JSON.stringify({
      name: fn.sourceName ?? fn.name, file: relative(dirname(entry), file).replaceAll('\\', '/'), exported,
      returns: types[signature.returns], parameters: signature.parameters.map(type => types[type]),
      locals: compiler.localCount, code: compiler.code,
    })
    if (version) { row.version = version; row.json = json }
    return json
  })
  // 只在用到新指令时升级格式，普通规则仍可交给旧 Player。
  const format = functions.reduce((max, row) => Math.max(max, row.format), 1)
  const contents = '{"version":' + format + ',"functions":[' + compiled.join(',') + ']}\n'
  if (Buffer.byteLength(contents) > maximumModuleBytes) {
    rulePlans.delete(unit)
    throw new HotDiagnostic({ line: 1, col: 1 }, '生成的热重载模块超过 4 MiB，请拆分模块')
  }
  if (incremental) rulePlans.set(unit, plan)
  return contents
}

function fileVersion(stat: BigIntStats | undefined): string {
  return stat ? `${stat.ino}:${stat.mtimeNs}:${stat.ctimeNs}:${stat.size}` : ''
}

function stamp(file: string): string {
  try {
    return fileVersion(statSync(file, { bigint: true, throwIfNoEntry: false }))
  } catch (error) {
    return error instanceof Error ? error.message : String(error)
  }
}

function readSource(file: string): string {
  try { return readFileSync(file, 'utf8').replace(/^\uFEFF/, '') }
  catch { return '' }
}

// 只跟踪编译器实际引用的 DLL，忽略同目录里的构建产物和其他游戏文件。
function unityReferences(): UnityReferences & { error?: Error } {
  const managed = process.env.CSAY_UNITY_MANAGED
  const runtime = process.env.CSAY_UNITY_RUNTIME
  const framework = runtime && /^(?:[89]|[1-9]\d+)$/.test(runtime) ? `net${runtime}.0` : 'netstandard2.1'
  let files: string[] = []
  if (managed) {
    try {
      files = readdirSync(managed).filter(name => /^UnityEngine.*\.dll$/i.test(name)).sort().map(name => resolve(managed, name))
    } catch (cause) {
      // 目录可能在升级时暂时不可读。保留失败状态，监听器可以在目录恢复后重新编译。
      const error = new Error('无法读取 Unity 引用目录：' + String(cause), { cause })
      return { framework, files, version: error.message, error }
    }
  }
  return { framework, files, version: JSON.stringify([framework, files, files.map(stamp)]) }
}

type PublishedModule = {
  entry: string; outputStamp: string; inputs: Map<string, string>; diagnostics: string
  unityVersion?: string
  assembly?: WeakRef<Buffer>
  ruleRevision?: object
  bindingCode?: string
  bytecode?: string
  source?: string
  imports: Map<string, string>
  comment?: LineComment
}

type LineComment = { file: string; prefix: string; suffix: string }

// 对比原始词素和坐标，保留插值、分号推断及调试行号。任何词法诊断都交给正常编译流程。
function sameTokens(file: string, before: string, after: string, known?: LineComment): LineComment | boolean {
  const right = new Lexer(after)
  const text = right.sourceText
  // 仅接受词法器已确认的行注释。换行或改变注释以外的任何字符都要重新检查。
  if (known?.file === file && text.startsWith(known.prefix) && text.endsWith(known.suffix)) {
    const end = text.indexOf('\n', known.prefix.length)
    if ((end < 0 ? text.length : end) === text.length - known.suffix.length) return known
  }
  const left = new Lexer(before)
  let change = 0
  while (change < text.length && text[change] === left.sourceText[change]) change++
  // 首个差异在没有注释的前缀内且两边都是代码字符，直接转入局部解析。
  if (change < text.length && change < left.sourceText.length &&
      !/[\s\/／*＊]/.test(text[change]) && !/[\s\/／*＊]/.test(left.sourceText[change]) &&
      !/[\/／][\/／*＊]/.test(text.slice(0, change))) return false
  const start = text.lastIndexOf('\n', change - 1) + 1
  const newline = text.indexOf('\n', change)
  const end = newline < 0 ? text.length : newline
  let comment: LineComment | undefined
  right.commentStarts = []
  for (;;) {
    right.commentStarts.length = 0
    const a = left.nextToken(true), b = right.nextToken(true)
    if (a.kind !== b.kind || left.diagnostics.length || right.diagnostics.length) return false
    for (const offset of right.commentStarts) {
      // 插值字符串内部的注释位于当前词素内，不属于词素间的空白。
      if (offset >= start && offset < end && offset < b.range!.start && /[\/／]/.test(text[offset + 1]))
        comment = { file, prefix: text.slice(0, offset + 2), suffix: text.slice(end) }
    }
    if (a.kind === 'eof') return comment ?? true
    if (a.line !== b.line || a.col !== b.col ||
        left.sourceText.slice(a.range!.start, a.range!.end) !== right.sourceText.slice(b.range!.start, b.range!.end)) return false
  }
}

export class HotCompileSession {
  readonly dependencies = createDependencyCache(192)
  readonly rules = new RuleLoader(this.dependencies)
  readonly compiler: RoslynHost

  constructor(portable?: string) {
    this.compiler = new RoslynHost(portable)
  }
  private published = new Map<string, PublishedModule>()
  // 只索引近期源码，DLL 的强引用及淘汰预算统一由 RoslynHost 管理。
  private recent: { target: string; item: PublishedModule }[] = []
  private directories = new Map<string, FSWatcher>()
  private watched = new Map<string, { path: string; notified: boolean }>()

  // Player 只在请求时编译。两次请求之间只作废缓存，不主动换版。
  observePlayerInput(file: string) {
    const dir = dirname(file)
    const key = projectPathKey(file)
    if (!this.directories.has(dir)) {
      if (this.directories.size >= 64) {
        const [oldest, handle] = this.directories.entries().next().value!
        handle.close()
        this.directories.delete(oldest)
      }
      try {
        const watcher = watchDirectory(dir, { persistent: false }, (_, name) => {
          const changed = (input: { path: string; notified: boolean }) => {
            this.invalidateInput(input.path)
            input.notified = true
          }
          if (name) {
            const path = this.watched.get(projectPathKey(join(dir, name)))
            if (path) changed(path)
          } else {
            for (const input of this.watched.values()) if (dirname(input.path) === dir) changed(input)
          }
        })
        this.directories.set(dir, watcher)
        watcher.on('error', () => {
          if (this.directories.get(dir) === watcher) this.directories.delete(dir)
          watcher.close()
        })
      } catch { return }
    }
    this.watched.delete(key)
    if (this.watched.size >= 1024) this.watched.delete(this.watched.keys().next().value!)
    this.watched.set(key, { path: file, notified: false })
  }

  changedWhileCompiling(file: string, source?: string): boolean {
    if (!this.watched.get(projectPathKey(file))?.notified) return false
    // 请求与上一轮保存通知可能交错。核对本轮实际读取的文本，避免误拒绝刚保存的版本。
    try { return source === undefined || source !== readFileSync(file, 'utf8') }
    catch { return true }
  }

  previous(target: string) {
    const item = this.published.get(target)
    if (item) {
      this.published.delete(target)
      this.published.set(target, item)
    }
    return item
  }

  remember(target: string, item: PublishedModule) {
    const prior = this.published.get(target)
    this.published.delete(target)
    if (prior?.assembly && prior.source !== undefined && prior.source !== item.source &&
        !prior.diagnostics && prior.inputs.size <= 128) {
      this.recent = this.recent.filter(record => record.item.assembly?.deref() &&
        !(record.target === target && record.item.source === prior.source))
      if (this.recent.length >= 16) this.recent.shift()
      this.recent.push({ target, item: prior })
    }
    if (item.inputs.size > 1024 || item.diagnostics.length > 65536) return
    if (this.published.size >= 32) this.published.delete(this.published.keys().next().value!)
    this.published.set(target, item)
  }

  findVersion(target: string, entry: string, source: string) {
    return this.recent.find(record => record.target === target && record.item.entry === entry &&
      record.item.source === source)?.item
  }

  invalidateInput(file: string) {
    this.dependencies.invalidate(file)
    // 通知可能发生在编译失败之后。上一次发布和撤销候选都不能再按旧时间戳命中。
    for (const item of this.published.values()) {
      if (item.inputs.has(file)) item.inputs.set(file, 'changed')
    }
    this.recent = this.recent.filter(({ item }) => item.entry === file || !item.inputs.has(file))
  }

  private closeInputs(): void {
    for (const watcher of this.directories.values()) watcher.close()
    this.directories.clear()
    this.watched.clear()
  }

  stop() {
    // 宿主关闭管道后可能立刻移除工作目录，不再接收文件更改。
    this.closeInputs()
    return this.compiler.stop()
  }

  dispose(): void {
    this.closeInputs()
    this.compiler.dispose()
  }
}

interface PlayerBuild {
  session: HotCompileSession
  signal: AbortSignal
  reused: boolean
  confirm(): Promise<boolean>
  log(message: string): void
}

function componentEntry(decls: Decl[], entry: string): string {
  const candidates: { decl: Decl; fullName: string; native: boolean }[] = []
  function visit(list: Decl[], prefix: string) {
    for (const decl of list) {
      if (decl.kind === 'namespace') {
        visit(decl.decls, prefix + decl.name + '.')
      } else if (decl.kind === 'class' && decl.sourceFile === entry && decl.modifiers.includes('公开') &&
          !decl.modifiers.includes('抽象') && !decl.modifiers.includes('静态') && !decl.typeParams?.length) {
        candidates.push({ decl, fullName: prefix + decl.name,
          native: decl.bases.some(type => type.kind === 'named' && type.name === 'MonoBehaviour') })
      }
    }
  }
  visit(decls, '')
  if (!candidates.length)
    throw new HotDiagnostic({ line: 1, col: 1 }, '组件模块的主文件需要一个公开、可实例化的非泛型类。')
  const native = candidates.filter(item => item.native)
  const pool = native.length ? native : candidates
  const stem = basename(entry, extname(entry))
  const matching = pool.filter(item => item.decl.name === stem)
  const selected = matching.length === 1 ? matching[0] : pool.length === 1 ? pool[0] : undefined
  if (!selected)
    throw new HotDiagnostic(pool[0].decl, `主文件有多个组件候选「${pool.map(item => item.fullName).join('、')}」。请只让要挂载的类与文件「${stem}」同名，或把其他组件移到引用文件。`)
  const { decl, fullName } = selected
  if (decl.kind === 'class' && !selected.native) {
    const ctors = decl.members.filter(m => m.kind === 'ctor')
    if (ctors.length && !ctors.some(m => !m.params.length && (!m.modifiers.length || m.modifiers.includes('公开'))))
      throw new HotDiagnostic(decl, `组件「${fullName}」需要公开的无参构造器。`)
  }
  return fullName
}

async function compileHotAssembly({ unit, entry, preludeUnit, unityAliases }: Loaded, component: boolean,
  environment?: UnityReferences, session?: HotCompileSession, signal?: AbortSignal): Promise<Buffer> {
  if (preludeUnit) {
    // 引擎类型直接使用 Unity 程序集，Csay 自定义的结构和委托仍需随 DLL 生成。
    unit = {
      ...unit,
      decls: unit.decls.filter(decl => decl.sourceFile || decl.kind === 'struct' || decl.kind === 'delegate'),
      stmts: unit.stmts.filter(stmt => stmt.sourceFile),
    }
  }
  const hotComponent = component ? componentEntry(unit.decls, entry) : undefined
  if (component) ruleFunctions(unit.stmts, entry, true)
  const generation = startTiming('hot-csharp')
  let hotFrames: ReadonlySet<string> | undefined
  let hotTables: ReadonlyMap<string, HotTable> | undefined
  if (!component && !preludeUnit) {
    const folded = foldHotFormulas(unit)
    hotFrames = folded.frames
    hotTables = folded.tables
    // 公式合并后，仍被其他入口、类或委托引用的辅助函数必须保留。
    if (folded.unit !== unit || hotTables.size) unit = indexRules(folded.unit, entry, hotTables)().unit
  }
  if (preludeUnit && !environment?.files.some(path => /[\\/]UnityEngine\.CoreModule\.dll$/i.test(path)))
    throw new Error('编译 MonoBehaviour 需要 Unity 引用。请在 Player 中编译，或将 CSAY_UNITY_MANAGED 设为游戏的 Managed 目录。')
  const source = generateCSharp(unit, {
    hotEntry: entry, hotComponent, hotFrames, hotTables, unity: !!preludeUnit, unityAliases,
    unityUi: !!environment?.files.some(path => /[\\/]UnityEngine\.UI\.dll$/i.test(path)),
  })
  const framework = environment?.framework ?? 'netstandard2.1'
  generation?.({ component, chars: source.length, functions: unit.stmts.length })
  if (session) {
    const compile = startTiming('hot-roslyn')
    const bytes = await session.compiler.compile(source, environment, signal)
    compile?.({ component, chars: source.length, bytes: bytes.length })
    return bytes
  }
  const build = mkdtempSync(join(tmpdir(), 'csay-hot-dll-'))
  try {
    const project = join(build, 'CsayHotLogic.csproj')
    const projectText = `<Project Sdk="Microsoft.NET.Sdk">
  <PropertyGroup>
    <TargetFramework>${framework}</TargetFramework>
    <LangVersion>8.0</LangVersion>
    <DebugType>embedded</DebugType>
    ${preludeUnit ? '<DefineConstants>UNITY_7000_0_OR_NEWER</DefineConstants>' : ''}
  </PropertyGroup>
  ${preludeUnit ? `<ItemGroup>
    <Reference Include="$(CSAY_UNITY_MANAGED)/UnityEngine*.dll" Private="false" />
  </ItemGroup>` : ''}
</Project>
`
    writeFileSync(project, projectText)
    writeFileSync(join(build, 'Module.cs'), source)
    try {
      await runDotnet(build, [
        'build', project, '--nologo', '--verbosity', 'quiet', '--configuration', 'Release',
        '-p:NuGetAudit=false', '-p:ImportDirectoryBuildProps=false', '-p:ImportDirectoryBuildTargets=false',
        `-p:PathMap=${build}=/_/Csay`,
      ], signal)
    } catch (cause) {
      signal?.throwIfAborted()
      const failure = cause as NodeJS.ErrnoException & { stdout?: string; stderr?: string }
      if (failure.code === 'ENOENT')
        throw new Error('生成 DLL 需要 .NET SDK。安装 .NET 8 或更新版 SDK 后，重新打开终端。')
      const output = [failure.stdout, failure.stderr].filter(message => message?.trim()).join('\n').trim()
      throw new Error('生成 Unity 热重载 DLL 失败：\n' + (output || failure.message), { cause })
    }
    const assembly = readFileSync(join(build, 'bin', 'Release', framework, 'CsayHotLogic.dll'))
    if (assembly.length > 16 * 1024 * 1024) throw new Error('热重载 DLL 超过 16 MiB，请拆分模块。')
    return assembly
  } finally {
    rmSync(build, { recursive: true, force: true })
  }
}

function publish(file: string, contents: string | Buffer): void {
  const temporary = file + '.' + randomUUID() + '.tmp'
  try {
    writeFileSync(temporary, contents, { encoding: 'utf8', flag: 'wx' })
    renameSync(temporary, file)
  } finally {
    rmSync(temporary, { force: true })
  }
}

export async function runHotBuild(source: string, output: string | { module?: string; bindings: string },
  watch: boolean, requireDll = false, player?: PlayerBuild): Promise<number> {
  const log = player?.log ?? console.log
  const fail = player?.log ?? console.error
  const entry = resolve(source)
  const bindingFile = typeof output === 'string' ? undefined : resolve(output.bindings)
  const bindingsOnly = typeof output !== 'string' && !output.module
  const target = resolve(typeof output === 'string' ? output : output.module ?? output.bindings)
  const component = /\.csaycomponent\.dll(?:\.bytes)?$/i.test(target)
  const assembly = component || /\.csayhot\.dll(?:\.bytes)?$/i.test(target)
  const product = bindingsOnly ? 'Unity 规则调用接口' : 'Unity 热重载模块'
  const className = bindingFile ? basename(bindingFile, extname(bindingFile)) : ''
  if (bindingFile) {
    if (component) {
      fail('--unity-bindings 只适用于规则模块，组件请直接调用组件的方法。')
      return 2
    }
    if (!/\.csay$/i.test(entry) || !/\.cs$/i.test(bindingFile) || !new RegExp(`^${lexical.identifier}$`, 'u').test(className)) {
      fail('规则输入应为 .csay，输出应为可用作 C# 类名的 .cs 文件，例如 订单接口.cs。')
      return 2
    }
  }
  if (!bindingsOnly && (!entry.toLowerCase().endsWith('.csay') || (!assembly && (requireDll || !/\.csaybc\.json$/i.test(target))))) {
    fail('热重载输入应为 .csay，输出应为 .csaybc.json、.csayhot.dll 或 .csaycomponent.dll。DLL 可追加 .bytes 用于导入。')
    return 2
  }
  const errorFile = target + '.error.txt'
  const session = player?.session ?? (watch ? new HotCompileSession() : undefined)
  const dependencies = session?.dependencies
  let active: AbortController | undefined
  let stopping = false
  let inputs = new Map<string, string>()
  let environment: ReturnType<typeof unityReferences> | undefined
  let watchedOutput: { contents: Buffer | string; stamp: string } | undefined
  let watchedBinding: { code: string; stamp: string } | undefined
  let pending: { contents: string | Buffer; bindingCode?: string; written: boolean; retryAt: number } | undefined
  let reportedError: string | undefined
  let publishedError: string | undefined

  function inputsChanged(text?: string, imports?: Map<string, string>): boolean {
    for (const [path, previous] of inputs) {
      if (stamp(path) !== previous) return true
      if (player?.session.changedWhileCompiling(path, path === entry ? text : imports?.get(path))) return true
    }
    if (environment && unityReferences().version !== environment.version) return true
    return false
  }

  function previousVersion(source: string) {
    const item = session?.findVersion(target, entry, source)
    const bytes = item?.assembly?.deref()
    if (!item || !bytes || (bindingFile && !item.bindingCode)) return
    for (const [file, value] of inputs) if (file !== entry && item.inputs.get(file) !== value) return
    for (const [file, value] of item.inputs) if (file !== entry && stamp(file) !== value) return
    const current = item.unityVersion === undefined ? undefined : unityReferences()
    if (current?.version !== item.unityVersion) return
    for (const [file, value] of item.inputs) if (file !== entry) inputs.set(file, value)
    environment = current
    return { bytes, imports: item.imports, bindingCode: item.bindingCode }
  }

  function canReuse(last: PublishedModule): boolean {
    if (last.entry !== entry || !last.outputStamp) return false
    // 只读实际变动的源码。所有输入核对完成前不触碰旧快照，避免多文件保存时部分更新。
    let next: Map<string, string> | undefined
    let source = last.source
    let comment = last.comment
    for (const [file, previous] of last.inputs) {
      let stat: BigIntStats | undefined
      try { stat = statSync(file, { bigint: true, throwIfNoEntry: false }) }
      catch { return false }
      const current = fileVersion(stat)
      if (current === previous) continue
      const before = file === entry ? last.source : last.imports.get(file)
      if (!dependencies || !stat || before === undefined || last.diagnostics) return false
      let after: string
      try { after = dependencies.read(file, stat).source }
      catch { return false } // 走加载器，保留原有的文件诊断和监听路径。
      if (after.length > 65536) return false
      if (before !== after) {
        const same = sameTokens(file, before, after, comment)
        if (!same) return false
        if (typeof same === 'object') comment = same
      }
      if (file === entry) source = after
      next ??= new Map(last.inputs)
      next.set(file, current)
    }
    if (next) for (const [file, version] of next) if (stamp(file) !== version) return false
    const references = last.unityVersion === undefined ? undefined : unityReferences()
    if (references?.version !== last.unityVersion || last.outputStamp !== stamp(target) || (!bindingsOnly && existsSync(errorFile))) return false
    if (bindingFile && watchedBinding?.stamp !== stamp(bindingFile)) return false
    if (next) last.inputs = next
    last.source = source
    last.comment = comment
    inputs = last.inputs
    environment = references
    return true
  }

  function report(message: string, publishDiagnostic = true): void {
    const newMessage = reportedError !== message
    if (newMessage) fail(message)
    reportedError = message
    if (watch && !bindingsOnly && publishDiagnostic && publishedError !== message) {
      try {
        publish(errorFile, message + '\n')
        publishedError = message
      } catch (error) {
        if (newMessage) fail(String(error))
      }
    }
  }

  function publishBinding(file: string, code: string): boolean {
    if (watchedBinding?.code === code && watchedBinding.stamp === stamp(file)) return false
    let changed = true
    if (existsSync(file)) {
      const existing = readFileSync(file, 'utf8').replace(/^\uFEFF/, '').replace(/\r\n/g, '\n')
      if (!existing.startsWith(bindingHeader + '\n')) throw new Error(`目标已有手写代码，已保留原文件：${file}`)
      changed = existing !== code
    }
    if (changed) {
      mkdirSync(dirname(file), { recursive: true })
      publish(file, code)
      log(`已生成 Unity 规则调用接口：${file}`)
    }
    if (watch) watchedBinding = { code, stamp: stamp(file) }
    return changed
  }

  function flush(): 'hit' | 'written' | false {
    const output = pending!
    let reason = '无法写入规则接口'
    try {
      // 两个输出共用一次语义分析。接口有冲突时不发布新模块。
      const generated = bindingFile && output.bindingCode && publishBinding(bindingFile, output.bindingCode)
      const reused = !generated && (bindingsOnly || output.written)
      if (!bindingsOnly && !output.written) {
        reason = '无法写入热重载模块'
        publish(target, output.contents)
        output.written = true
        if (watch) watchedOutput = { contents: output.contents, stamp: stamp(target) }
        log(`已生成 ${product}：${target}`)
      }
      reason = '无法清理旧诊断'
      if (!bindingsOnly) rmSync(errorFile, { force: true })
      pending = undefined
      reportedError = publishedError = undefined
      if (reused) log(`已复用 ${product}：${target}`)
      return reused ? 'hit' : 'written'
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code
      const retry = watch && (code === 'EBUSY' || code === 'EPERM' || code === 'EACCES')
      report(`${reason}${retry ? '，会自动重试' : ''}：${String(error)}`, !output.written)
      if (retry) output.retryAt = performance.now() + 1000
      else pending = undefined
      return false
    }
  }

  async function build(signal?: AbortSignal): Promise<boolean> {
    const elapsed = startTiming('hot-build')
    pending = undefined
    inputs = new Map()
    environment = undefined
    const record = (path: string) => {
      if (inputs.has(path)) return
      player?.session.observePlayerInput(path)
      inputs.set(path, stamp(path))
    }
    let errorText: string
    try {
      const last = session?.previous(target)
      if (last && canReuse(last)) {
        reportedError = undefined
        if (player) player.reused = true
        if (last.diagnostics) log(last.diagnostics)
        log(`已复用 ${product}：${target}`)
        elapsed?.({ published: false, hit: true, skippedAnalysis: true, assembly, component, files: last.inputs.size })
        return true
      }
      record(entry)
      mkdirSync(dirname(target), { recursive: true })
      if (component) {
        const project = findUnityAssetProject(entry)
        if (project) record(join(project.assets, UNITY_ALIAS_FILE))
      }
      const text = dependencies && inputs.get(entry) ? dependencies.read(entry).source : undefined
      const source = text !== undefined && text.length <= 65536 ? text : undefined
      const restored = assembly && source !== undefined ? previousVersion(source) : undefined
      let bindingCode = restored?.bindingCode
      let contents: string | Buffer | undefined
      let ruleRevision: object | undefined
      let diagnostics = ''
      const imports = restored?.imports ?? new Map<string, string>()
      if (restored) contents = restored.bytes
      else {
        let remaining = 65536
        const options = {
          beforeRead: record, onImport: record,
          sourceOverride: dependencies ? (path: string) => {
            if (path === entry && text !== undefined) return text
            const value = dependencies.read(path).source
            if (imports.size < 128 && value.length <= remaining) {
              imports.set(path, value)
              remaining -= value.length
            }
            return value
          } : undefined,
        }
        const loaded = session && !component ? session.rules.load(entry, options) : loadProgram(entry, {
          ...options, trackSources: true, detectUnityBehaviour: component, componentModule: component,
          parseDependency: dependencies?.parseDependency, parseEntry: dependencies?.parseEntry,
        })
        if (loaded.diags.length) {
          diagnostics = formatAll(loaded.diags.map(diagnostic => ({
            ...diagnostic, file: diagnostic.filePath ?? entry,
          })), readSource(entry), readSource)
          if (loaded.diags.some(diagnostic => diagnostic.severity === 'error')) throw new Error(diagnostics)
        }
        if (assembly && loaded.preludeUnit) environment = unityReferences()
        if (environment?.error) throw environment.error
        let program = loaded
        if (bindingFile) bindingCode = ruleBindings(program, className)
        if (bindingsOnly) contents = bindingCode
        else if (!component) {
          const linkTime = startTiming('hot-link')
          const linked = linkedRules(loaded.unit, entry)
          program = { ...loaded, unit: linked.unit }
          ruleRevision = linked.revision
          linkTime?.({ total: loaded.unit.stmts.length, retained: linked.unit.stmts.length })
        }
        // 仅在同一份已检查声明和所有可达函数体都未变化时跳过代码生成。
        const unchanged = ruleRevision && last?.ruleRevision === ruleRevision && last.entry === entry &&
          last.unityVersion === environment?.version && last.outputStamp && last.outputStamp === stamp(target) && !existsSync(errorFile)
        if (unchanged && watchedOutput?.stamp === last.outputStamp) contents = watchedOutput.contents
        else if (!bindingsOnly && (!unchanged || !player)) {
          contents = assembly ? await compileHotAssembly(program, component, environment, session, signal)
            : compileHotModule(program, !!session)
        }
      }
      // 结果留在内存，等 Player 确认请求仍有效后才替换正在运行的模块。
      if (player && (signal?.aborted || !await player.confirm())) return false
      if (signal?.aborted) return false
      if (inputsChanged(text, imports)) {
        if (!watch) report('编译时源文件或引用发生变化，请保存后重新编译。')
        return false
      }
      if (diagnostics) log(diagnostics)
      // 注释和未引用的辅助函数变动时，产物和源码位置可能完全相同。
      if (player && last?.entry === entry && (contents === undefined || last.bytecode === contents || last.assembly?.deref() === contents) &&
          last.outputStamp && last.outputStamp === stamp(target) && !existsSync(errorFile)) {
        player.session.remember(target, { ...last, inputs, imports, diagnostics, source, ruleRevision, comment: undefined, unityVersion: environment?.version })
        player.reused = true
        log(`已复用 Unity 热重载模块：${target}`)
        elapsed?.({ published: false, hit: true, skippedGeneration: contents === undefined, assembly, component, files: inputs.size })
        return true
      }
      if (contents === undefined) {
        report('编译期间目标模块发生变化，请重新编译。')
        return false
      }
      // Player 观察文件变更触发换版。仅修复了诊断或修改注释时保留现有文件和组件状态。
      const unchanged = !!watchedOutput?.stamp && watchedOutput.stamp === stamp(target) &&
        (contents === watchedOutput.contents || (Buffer.isBuffer(contents) &&
          Buffer.isBuffer(watchedOutput.contents) && contents.equals(watchedOutput.contents)))
      pending = { contents, bindingCode, written: unchanged, retryAt: 0 }
      const result = flush()
      const published = !!result
      if (session && published) session.remember(target, { entry, outputStamp: stamp(target), inputs, imports, diagnostics, source, ruleRevision,
        bindingCode: assembly && bindingCode && bindingCode.length <= 65536 ? bindingCode : undefined,
        unityVersion: environment?.version,
        bytecode: player && typeof contents === 'string' && contents.length <= 65536 ? contents : undefined,
        assembly: Buffer.isBuffer(contents) ? new WeakRef(contents) : undefined })
      elapsed?.({ published: result === 'written', hit: result === 'hit', restored: !!restored, assembly, component, files: inputs.size })
      return published
    } catch (error) {
      if (signal?.aborted) return false
      if (error instanceof HotDiagnostic) {
        const file = error.at.sourceFile ?? entry
        errorText = formatAll([{
          severity: 'error', file, filePath: file, line: error.at.line, col: error.at.col, message: error.message,
        }], readSource(entry), readSource)
      } else errorText = error instanceof Error ? error.message : String(error)
    }
    if (!watch || !inputsChanged()) report(errorText)
    elapsed?.({ published: false, assembly, component, files: inputs.size })
    return false
  }

  if (!watch) return await build(player?.signal) ? 0 : 1
  if (session) {
    process.once('exit', () => session.dispose())
  }
  const directories = new Map<string, FSWatcher>()
  const watchedPaths = new Map<string, string>()
  let scheduled: ReturnType<typeof setTimeout> | undefined
  function checkInputs(): void {
    if (stopping) return
    if (inputsChanged()) {
      if (active) active.abort()
      else void rebuild()
    } else if (!active && pending && performance.now() >= pending.retryAt) flush()
  }
  function schedule(): void {
    if (scheduled) clearTimeout(scheduled)
    scheduled = setTimeout(() => {
      scheduled = undefined
      checkInputs()
    }, 35)
  }
  async function rebuild(): Promise<void> {
    active = new AbortController()
    try { await build(active.signal) }
    finally { active = undefined }
    if (stopping) return
    const wanted = new Set<string>()
    watchedPaths.clear()
    for (const path of inputs.keys()) {
      wanted.add(dirname(path))
      watchedPaths.set(projectPathKey(path), path)
    }
    for (const [folder, watcher] of directories) {
      if (wanted.has(folder)) continue
      watcher.close()
      directories.delete(folder)
    }
    // 按目录监听，编辑器用临时文件替换原件后也能收到后续修改。
    for (const folder of wanted) {
      if (directories.has(folder)) continue
      try {
        const watcher = watchDirectory(folder, (_event, name) => {
          function changed(path: string) {
            if (!inputs.has(path)) return
            session?.invalidateInput(path)
            inputs.set(path, 'changed')
            schedule()
          }
          if (name) {
            const path = watchedPaths.get(projectPathKey(join(folder, name)))
            if (path) changed(path)
          } else {
            for (const path of inputs.keys()) if (dirname(path) === folder) changed(path)
          }
        })
        directories.set(folder, watcher)
        watcher.on('error', () => {
          directories.delete(folder)
          watcher.close()
        })
      } catch {
        // 尚不存在的引用目录或不支持通知的文件系统仍由定时检查处理。
      }
    }
    if (inputsChanged()) schedule()
  }
  const timer = setInterval(checkInputs, 300)
  function stop(code: number): void {
    process.exitCode = code
    stopping = true
    session?.stop()
    active?.abort()
    clearInterval(timer)
    if (scheduled) clearTimeout(scheduled)
    for (const watcher of directories.values()) watcher.close()
  }
  process.once('SIGINT', () => stop(130))
  process.once('SIGTERM', () => stop(143))
  if (process.connected) process.once('disconnect', () => stop(0))
  await rebuild()
  if (!stopping) log(`正在监听 ${entry} 及其引用。按 Ctrl+C 停止。`)
  return 0
}
