import { spawnSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, relative, resolve } from 'node:path'
import type { Base, Expr, Stmt, TypeRef } from './ast.ts'
import { generateCSharp } from './csharp.ts'
import { formatAll } from './diag.ts'
import { loadProgram, type Loaded } from './loader.ts'
import { ScopedBindings } from './scoped-bindings.ts'

// 与 CsayHotType 一致。改变已发布的操作或类型编码时需要提升模块格式版本。
const types = { void: 0, int: 1, float: 2, double: 3, bool: 4, string: 5 } as const
const maximumModuleBytes = 4 * 1024 * 1024
type HotType = keyof typeof types
type Fn = Extract<Stmt, { kind: 'localFunc' }>
type Local = { slot: number; type: HotType }
type Signature = { index: number; returns: HotType; parameters: HotType[] }
type Instruction = { op: string; arg: number; line: number; col: number; text?: string }

const typeNames = new Map<string, HotType>([
  ['无', 'void'], ['整数', 'int'], ['浮点数', 'float'], ['长小数', 'double'], ['真假', 'bool'], ['文本', 'string'],
])
const numeric = (type: HotType) => type === 'int' || type === 'float' || type === 'double'

class HotDiagnostic extends Error {
  readonly at: Base

  constructor(at: Base, message: string) {
    super(message)
    this.at = at
  }
}

function hotType(type: TypeRef, allowVoid = false): HotType {
  const value = type.kind === 'named' && type.typeArgs.length === 0 ? typeNames.get(type.name) : undefined
  if (value === undefined || (!allowVoid && value === 'void')) {
    throw new HotDiagnostic(type, '热重载模块的值类型支持「整数、浮点数、长小数、真假、文本」')
  }
  return value
}

class FunctionCompiler {
  readonly code: Instruction[] = []
  localCount = 0
  private readonly loops: Array<{ breaks: Instruction[]; continues: Instruction[] }> = []
  private readonly signature: Signature
  private readonly findFunction: (name: string) => Signature | undefined

  constructor(signature: Signature, findFunction: (name: string) => Signature | undefined) {
    this.signature = signature
    this.findFunction = findFunction
  }

  compile(fn: Fn): void {
    const scope = new ScopedBindings<Local>()
    fn.params.forEach((param, i) => this.defineLocal(scope, param.name, this.signature.parameters[i]))
    const returns = this.statement(fn.body, scope)
    if (this.signature.returns === 'void') this.emit(fn, 'return')
    else if (!returns) throw new HotDiagnostic(fn, `函数「${fn.name}」的部分路径没有返回值`)
  }

  private emit(at: Base, op: string, arg = 0, text?: string): Instruction {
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
      case 'for':
        this.loop(stmt, scope.child())
        return false
      case 'break':
      case 'continue': {
        const loop = this.loops.at(-1)
        if (!loop) throw new HotDiagnostic(stmt, '跳出或跳过只能用于循环')
        const jump = this.emit(stmt, 'jump')
        if (stmt.kind === 'break') loop.breaks.push(jump)
        else loop.continues.push(jump)
        return false
      }
      default: throw new HotDiagnostic(stmt, '这个语句暂不支持在热重载函数中使用')
    }
  }

  private loop(stmt: Extract<Stmt, { kind: 'while' | 'for' }>, scope: ScopedBindings<Local>): void {
    if (stmt.kind === 'for' && stmt.init) this.statement(stmt.init, scope)
    const start = this.code.length
    if (stmt.cond) this.condition(stmt.cond, scope)
    const exit = stmt.cond ? this.emit(stmt, 'jumpFalse') : undefined
    const jumps: { breaks: Instruction[]; continues: Instruction[] } = { breaks: [], continues: [] }
    this.loops.push(jumps)
    this.statement(stmt.body, scope.child())
    this.loops.pop()
    for (const next of jumps.continues) next.arg = this.code.length
    if (stmt.kind === 'for') for (const step of stmt.step) this.discard(step, scope)
    this.emit(stmt, 'jump', start)
    if (exit) exit.arg = this.code.length
    for (const stop of jumps.breaks) stop.arg = this.code.length
  }

  private discard(expr: Expr, scope: ScopedBindings<Local>): void {
    if (this.expression(expr, scope) !== 'void') this.emit(expr, 'pop')
  }

  private local(expr: Expr, scope: ScopedBindings<Local>): Local {
    if (expr.kind === 'paren') return this.local(expr.expr, scope)
    if (expr.kind !== 'name') throw new HotDiagnostic(expr, '热重载函数只能读写自己的局部变量和参数')
    const local = scope.get(expr.name)
    if (!local) throw new HotDiagnostic(expr, `找不到局部变量「${expr.name}」`)
    return local
  }

  private expression(e: Expr, scope: ScopedBindings<Local>): HotType {
    switch (e.kind) {
      case 'int':
      case 'float': {
        const number = Number(e.text)
        if (!Number.isFinite(number) || (e.kind === 'int' && number > 2147483647)) {
          throw new HotDiagnostic(e, '数字超出热重载目标的字面量范围')
        }
        const type = e.kind === 'int' ? 'int' : 'double'
        this.emit(e, 'literal', types[type], String(number))
        return type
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
      case 'paren': return this.expression(e.expr, scope)
      case 'cast': {
        const type = hotType(e.type)
        const actual = this.expression(e.expr, scope)
        if (type === 'string' && actual !== 'void') this.emit(e, 'convert', types.string)
        else this.convert(e, actual, type)
        return type
      }
      case 'call': {
        const fn = e.callee.kind === 'name' && !scope.has(e.callee.name) ? this.findFunction(e.callee.name) : undefined
        if (!fn || e.typeArgs?.length) throw new HotDiagnostic(e, '热重载函数只能直接调用本模块的普通函数')
        if (e.args.length !== fn.parameters.length) throw new HotDiagnostic(e, '调用的参数数量不匹配')
        e.args.forEach((arg, i) => this.convert(arg, this.expression(arg, scope), fn.parameters[i]))
        this.emit(e, 'call', fn.index)
        return fn.returns
      }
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
        const type = left === 'double' || right === 'double' ? 'double' : 'float'
        this.emit(e, 'convert', types[type])
        return type
      }
      case 'assign': {
        const target = this.local(e.target, scope)
        if (e.op !== '=') this.emit(e, 'load', target.slot)
        const value = this.expression(e.value, scope)
        const type = e.op === '=' ? value : this.binary(e, e.op.slice(0, -1), target.type, value)
        this.convert(e, type, target.type)
        this.emit(e, 'dup')
        this.emit(e, 'store', target.slot)
        return target.type
      }
      case 'unary':
      case 'postfix': {
        if (e.op === '++' || e.op === '--') {
          const local = this.local(e.operand, scope)
          this.emit(e, 'load', local.slot)
          if (e.kind === 'postfix') this.emit(e, 'dup')
          this.emit(e, 'literal', types.int, '1')
          this.binary(e, e.op === '++' ? '+' : '-', local.type, 'int')
          if (!numeric(local.type)) throw new HotDiagnostic(e, '自增和自减需要数字')
          if (e.kind === 'unary') this.emit(e, 'dup')
          this.emit(e, 'store', local.slot)
          return local.type
        }
        if (e.op === '-' && e.operand.kind === 'int' && Number(e.operand.text) === 2147483648) {
          this.emit(e, 'literal', types.int, '-2147483648')
          return 'int'
        }
        const type = this.expression(e.operand, scope)
        if (e.op === '!' && type === 'bool') this.emit(e, 'not')
        else if (e.op === '-' && numeric(type)) this.emit(e, 'negate', types[type])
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
      const type = left === 'double' || right === 'double' ? 'double'
        : left === 'float' || right === 'float' ? 'float' : 'int'
      if (compare || ['+', '-', '*', '/'].includes(op) || (op === '%' && type === 'int')) {
        this.emit(at, 'binary', types[type], op)
        return compare ? 'bool' : type
      }
    }
    throw new HotDiagnostic(at, `这两个操作数暂不支持热重载运算「${op}」`)
  }
}

function compileHotModule(loaded: Loaded): string {
  const { unit, entry } = loaded
  if (unit.decls.length) throw new HotDiagnostic(unit.decls[0], '热重载模块只接受顶层函数')
  const publicNames = new Map<string, Signature>()
  const privateNames = new Map<string, Signature>()
  const localKey = (file: string, name: string) => file + '\0' + name
  const functions = unit.stmts.map((fn, index) => {
    if (fn.kind !== 'localFunc') throw new HotDiagnostic(fn, '请把运行逻辑写在函数内，游戏状态由 Unity 保存')
    if (fn.typeParams?.length || fn.genericInstance || fn.params.some(p => p.mode || p.def)) {
      throw new HotDiagnostic(fn, '热重载函数暂不支持泛型、默认参数或引用参数')
    }
    const file = fn.sourceFile ?? entry
    const isPrivate = fn.modifiers?.includes('私有')
    const names = isPrivate ? privateNames : publicNames
    const key = isPrivate ? localKey(file, fn.name) : fn.name
    if (names.has(key)) throw new HotDiagnostic(fn, `热重载函数「${fn.name}」不能重载`)
    const signature = { index, returns: hotType(fn.ret, true), parameters: fn.params.map(p => hotType(p.type)) }
    names.set(key, signature)
    return { fn, file, signature, exported: file === entry && !!fn.modifiers?.includes('公开') }
  })
  if (!functions.some(fn => fn.exported)) throw new HotDiagnostic({ line: 1, col: 1 }, '入口文件至少需要一个公开函数')
  const compiled = functions.map(({ fn, file, signature, exported }) => {
    const compiler = new FunctionCompiler(signature, name => privateNames.get(localKey(file, name)) ?? publicNames.get(name))
    compiler.compile(fn)
    return {
      name: fn.name, file: relative(dirname(entry), file).replaceAll('\\', '/'), exported,
      returns: types[signature.returns], parameters: signature.parameters.map(type => types[type]),
      locals: compiler.localCount, code: compiler.code,
    }
  })
  const contents = JSON.stringify({ version: 1, functions: compiled }) + '\n'
  if (Buffer.byteLength(contents) > maximumModuleBytes) {
    throw new HotDiagnostic({ line: 1, col: 1 }, '生成的热重载模块超过 4 MiB，请拆分模块')
  }
  return contents
}

function stamp(file: string): string {
  try {
    const stat = statSync(file, { bigint: true, throwIfNoEntry: false })
    return stat ? `${stat.ino}:${stat.mtimeNs}:${stat.ctimeNs}:${stat.size}` : ''
  } catch (error) {
    return error instanceof Error ? error.message : String(error)
  }
}

function readSource(file: string): string {
  try { return readFileSync(file, 'utf8').replace(/^\uFEFF/, '') }
  catch { return '' }
}

function compileHotAssembly({ unit, entry }: Loaded, component: boolean): Buffer {
  const components = component ? unit.decls.filter(decl => decl.kind === 'class' && decl.sourceFile === entry &&
    decl.modifiers.includes('公开') && !decl.modifiers.includes('抽象') && !decl.modifiers.includes('静态') && !decl.typeParams?.length) : []
  if (component && components.length !== 1)
    throw new HotDiagnostic({ line: 1, col: 1 }, '组件模块的主文件需要一个公开、可实例化的非泛型类。辅助类可放在引用文件。')
  const exported = new Set<string>()
  for (const stmt of unit.stmts) {
    if (stmt.kind === 'empty') continue
    if (stmt.kind !== 'localFunc') throw new HotDiagnostic(stmt, '热重载模块的顶层只定义函数和类型。需要跨版本保留的状态请交给游戏组件。')
    if (component || stmt.sourceFile !== entry || stmt.genericInstance || !stmt.modifiers?.includes('公开')) continue
    if (stmt.name === 'CsayHotModuleVersion' || exported.has(stmt.name))
      throw new HotDiagnostic(stmt, `热重载入口「${stmt.name}」名称重复或为保留名称`)
    if (stmt.typeParams?.length || stmt.params.some(parameter => parameter.mode || parameter.def))
      throw new HotDiagnostic(stmt, '热重载入口暂不支持泛型、默认参数或引用参数')
    hotType(stmt.ret, true)
    for (const parameter of stmt.params) hotType(parameter.type)
    exported.add(stmt.name)
  }
  if (!component && !exported.size) throw new HotDiagnostic({ line: 1, col: 1 }, '入口文件至少需要一个公开函数')
  const source = generateCSharp(unit, { hotEntry: entry, hotComponent: components[0]?.name })
  const build = mkdtempSync(join(tmpdir(), 'csay-hot-dll-'))
  try {
    const project = join(build, 'CsayHotLogic.csproj')
    writeFileSync(project, `<Project Sdk="Microsoft.NET.Sdk">
  <PropertyGroup>
    <TargetFramework>netstandard2.1</TargetFramework>
    <LangVersion>8.0</LangVersion>
    <DebugType>embedded</DebugType>
  </PropertyGroup>
</Project>
`)
    writeFileSync(join(build, 'Module.cs'), source)
    const compilation = spawnSync('dotnet', [
      'build', project, '--nologo', '--verbosity', 'quiet', '--configuration', 'Release',
      '-p:NuGetAudit=false', '-p:ImportDirectoryBuildProps=false', '-p:ImportDirectoryBuildTargets=false',
      `-p:PathMap=${build}=/_/Csay`,
    ], { cwd: build, encoding: 'utf8', windowsHide: true })
    if ((compilation.error as NodeJS.ErrnoException | undefined)?.code === 'ENOENT')
      throw new Error('生成 DLL 需要 .NET SDK。安装 .NET 8 或更新版 SDK 后，重新打开终端。')
    if (compilation.error) throw compilation.error
    if (compilation.status !== 0)
      throw new Error(`生成 Unity 热重载 DLL 失败：\n${[compilation.stdout, compilation.stderr].filter(message => message.trim()).join('\n').trim()}`)
    const assembly = readFileSync(join(build, 'bin', 'Release', 'netstandard2.1', 'CsayHotLogic.dll'))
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

export function runHotBuild(source: string, output: string, watch: boolean, requireDll = false): number {
  const entry = resolve(source)
  const target = resolve(output)
  const component = /\.csaycomponent\.dll(?:\.bytes)?$/i.test(target)
  const assembly = component || /\.csayhot\.dll(?:\.bytes)?$/i.test(target)
  if (!entry.toLowerCase().endsWith('.csay') || (!assembly && (requireDll || !/\.csaybc\.json$/i.test(target)))) {
    console.error('热重载输入应为 .csay，输出应为 .csaybc.json、.csayhot.dll 或 .csaycomponent.dll。DLL 可追加 .bytes 用于导入。')
    return 2
  }
  const errorFile = target + '.error.txt'
  const inputs = new Map<string, string>()
  let pending: { contents: string | Buffer; written: boolean; retryAt: number } | undefined
  let reportedError: string | undefined
  let publishedError: string | undefined
  try { mkdirSync(dirname(target), { recursive: true }) }
  catch (error) { console.error(String(error)); return 1 }

  function inputsChanged(): boolean {
    for (const [path, previous] of inputs) if (stamp(path) !== previous) return true
    return false
  }

  function report(message: string, publishDiagnostic = true): void {
    const newMessage = reportedError !== message
    if (newMessage) console.error(message)
    reportedError = message
    if (watch && publishDiagnostic && publishedError !== message) {
      try {
        publish(errorFile, message + '\n')
        publishedError = message
      } catch (error) {
        if (newMessage) console.error(String(error))
      }
    }
  }

  function flush(): boolean {
    const output = pending!
    try {
      if (!output.written) {
        publish(target, output.contents)
        output.written = true
        console.log(`已生成 Unity 热重载模块：${target}`)
      }
      rmSync(errorFile, { force: true })
      pending = undefined
      reportedError = publishedError = undefined
      return true
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code
      const retry = watch && (code === 'EBUSY' || code === 'EPERM' || code === 'EACCES')
      report(`${output.written ? '无法清理旧诊断' : '无法写入热重载模块'}${retry ? '，会自动重试' : ''}：${String(error)}`, !output.written)
      if (retry) output.retryAt = performance.now() + 1000
      else pending = undefined
      return false
    }
  }

  function build(): boolean {
    pending = undefined
    inputs.clear()
    const record = (path: string) => { if (!inputs.has(path)) inputs.set(path, stamp(path)) }
    let errorText: string
    try {
      record(entry)
      const loaded = loadProgram(entry, { trackSources: true, beforeRead: record, onImport: record })
      const diagnostics = formatAll(loaded.diags.map(diagnostic => ({
        ...diagnostic, file: diagnostic.filePath ?? entry,
      })), readSource(entry), readSource)
      if (loaded.diags.some(diagnostic => diagnostic.severity === 'error')) errorText = diagnostics
      else {
        const contents = assembly ? compileHotAssembly(loaded, component) : compileHotModule(loaded)
        if (inputsChanged()) {
          if (!watch) report('编译时源文件发生变化，请保存后重新编译。')
          return false
        }
        if (diagnostics) console.log(diagnostics)
        pending = { contents, written: false, retryAt: 0 }
        return flush()
      }
    } catch (error) {
      if (error instanceof HotDiagnostic) {
        const file = error.at.sourceFile ?? entry
        errorText = formatAll([{
          severity: 'error', file, filePath: file, line: error.at.line, col: error.at.col, message: error.message,
        }], readSource(entry), readSource)
      } else errorText = error instanceof Error ? error.message : String(error)
    }
    if (!watch || !inputsChanged()) report(errorText)
    return false
  }

  const valid = build()
  if (!watch) return valid ? 0 : 1
  console.log(`正在监听 ${entry} 及其引用。按 Ctrl+C 停止。`)
  setInterval(() => {
    if (inputsChanged()) build()
    else if (pending && performance.now() >= pending.retryAt) flush()
  }, 300)
  return 0
}
