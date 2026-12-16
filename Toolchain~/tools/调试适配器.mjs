// 通过 --debugger 行钩子提供 DAP 断点、单步、调用栈和局部变量。
import { spawn } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseHitCondition, parseCondition, hitSatisfied, hitsToSkip, conditionSatisfied, inspectExpression, compileLogMessage } from './editor/debug-expressions.js'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const CLI = join(ROOT, 'src', 'cli.ts')
const editorSession = process.argv.includes('--editor-session')
const probeMarker = /^##CSAYDBG\|([PN])(\+?)\|(\d+)\|\d+\|(.*)$/
const skippedMarker = /^##CSAYDBG\|H\|(\d+)\|(\d+)$/
const frameMarker = /^##CSAYDBG\|F\|(\d+)\|([^|]*)\|(.*)$/
const varMarker = /^##CSAYDBG\|V\|([^|]*)\|([^|]*)\|(.*)$/s
const collectionMarker = /^##CSAYDBG\|A\|([^|]*)\|([^|]+)\|(-?\d+)\|(-?\d+)$/
const keyMarker = /^##CSAYDBG\|K\|(\d+)\|(.*)$/s

let seq = 0
let child = null
let compiling = false
let closing = false
let buildDirectory
let buffer = Buffer.alloc(0)
let breakpoints = new Map() // 文件 -> Map(行 -> { 命中次数, 条件 })
const counted = new Map()
let nextCounter = 1

const fast = process.env.CSAY_DEBUG_EVERY_LINE !== '1'
let linesChanged = true
let needsLines = false
let waiting = false
let inputSequence = 0
let pendingInput = null
let pauseRequested = false
let stopOnEntry = false
let current = null
let nextFrame = 1
let pendingSnapshot = null
const pages = []
let probeFile = ''
let probePath = ''
let probeLine = 0
let stderrBuffer = ''

function send(message) {
  if (process.stdout.destroyed) return
  message.seq = ++seq
  const body = JSON.stringify(message)
  process.stdout.write(`Content-Length: ${Buffer.byteLength(body)}\r\n\r\n${body}`)
}

function event(event, body = {}) {
  send({ type: 'event', event, body })
}

function respond(request, body = {}) {
  send({ type: 'response', request_seq: request.seq, success: true, command: request.command, body })
}

function fail(request, message) {
  send({ type: 'response', request_seq: request.seq, success: false, command: request.command, message })
}

function normalize(p) {
  return resolve(p).replace(/\\/g, '/').toLowerCase()
}

function control(text) {
  if (child?.stdin.writable) child.stdin.write(text)
}

// 只下发能无损比较的简单条件。文本键编码后传输，程序不执行表达式源码。
function nativeCondition(node) {
  if (!node) return ''
  if (node.kind === 'var' || node.kind === 'index' || node.kind === 'member') return booleanTest(node, true)
  if (node.op === '!') return booleanTest(node.inner, false)
  if (node.kind !== 'binary') return ''
  // 合取式只要能排除一项就无需快照，实际停下前仍在适配器检查完整表达式。
  if (node.op === '&&') return nativeCondition(node.left) || nativeCondition(node.right)
  const reverse = { '==': '==', '!=': '!=', '>': '<', '<': '>', '>=': '<=', '<=': '>=' }
  let { left, right, op } = node
  if (!reverse[op]) return ''
  if (left.kind === 'literal' || left.kind === 'unary') {
    const constant = left
    left = right
    right = constant
    op = reverse[op]
  }
  if (typeof right.value === 'boolean' && (op === '==' || op === '!='))
    return booleanTest(left, op === '==' ? right.value : !right.value)
  let value = integer(right)
  if (value === null) return ''
  let modulo = 0n
  if (left.kind === 'binary') {
    const operand = integer(left.right)
    if (operand === null) return ''
    if (left.op === '%' && operand > 0n && operand <= 2147483647n) modulo = operand
    else if (left.op === '+') value -= operand
    else if (left.op === '-') value += operand
    else return ''
    left = left.left
  }
  const key = access(left)
  if (!key || Buffer.byteLength(key) > 160) return ''
  if (value < -2147483648n || value > 2147483647n) return ''
  return ' ' + op + ' ' + value + ' ' + modulo + ' ' + key

  function access(expr) {
    if (expr.kind === 'var') return expr.name
    if (expr.target?.kind !== 'var') return ''
    if (expr.kind === 'member') return expr.target.name + '.' + expr.member
    if (expr.kind !== 'index') return ''
    const i = expr.index
    if (i.kind === 'var') return expr.target.name + '[' + i.name + ']'
    if (typeof i.value === 'string') return expr.target.name + '#' + Buffer.from(i.value).toString('hex')
    if (typeof i.value === 'boolean') return expr.target.name + '?[' + Number(i.value) + ']'
    if (typeof i.value === 'bigint' && i.value >= 0n && i.value <= 2147483647n)
      return expr.target.name + '[' + i.value + ']'
    return ''
  }

  function integer(expr) {
    if (typeof expr.value === 'bigint') return expr.value
    if (expr.op === '-' && typeof expr.inner?.value === 'bigint') return -expr.inner.value
    return null
  }

  function booleanTest(expr, expected) {
    const key = access(expr)
    return key && Buffer.byteLength(key) <= 160 ? ' bool ' + Number(expected) + ' 0 ' + key : ''
  }
}

function delay(record) {
  return Math.min(2147483647, hitsToSkip(record))
}

function probeFilter(hit, condition) {
  if (!condition) return ''
  // 上限条件的剩余次数会随访问改变，超长计数也要分段，交给适配器判断。
  if (hit && (hit.count > 2147483647 || hit.op === '<' || hit.op === '<=')) return ''
  const filter = nativeCondition(condition)
  if (!filter) return ''
  const repeat = hit ? hitsToSkip({ hit }, hit.count + (hit.op === '>' ? 1 : 0)) : 0
  return ' ' + repeat + filter
}

// N 首次进入某个文件。R 使所有文件的旧断点失效，r 只传当前文件，g 复用。
const stepCommands = { stepIn: 'ti\n', next: 'tn\n', stepOut: 'to\n', continue: 'tc\n' }
function resume(action) {
  const instruction = action ? stepCommands[action] : ''
  if (!fast) return control(instruction + 'c\n')
  const depth = pauseRequested || stopOnEntry ? 2147483647 : -1
  const records = breakpoints.get(probePath)
  if (!linesChanged && !needsLines) {
    const record = records?.get(probeLine)
    return control(instruction + 'g' + depth + (record?.hit ? ' ' + delay(record) : '') + '\n')
  }
  const lines = [...(records ?? [])].sort(([a], [b]) => a - b).map(([line, record]) =>
    line + ' ' + record.id + ' ' + delay(record) + record.filter)
  control(instruction + (linesChanged ? 'R' : 'r') + depth + ' ' + lines.length + '\n' + (lines.length ? lines.join('\n') + '\n' : ''))
  linesChanged = false
}

function handleProbe(file, line, stepStop) {
  probeLine = line
  if (file !== '') {
    probeFile = file
    probePath = normalize(file)
  }
  const hits = breakpoints.get(probePath)
  const record = hits?.get(line)
  if (record !== undefined) record.hits++
  const breakpoint = record !== undefined && hitSatisfied(record) ? record : undefined
  if (breakpoint || stepStop || pauseRequested || stopOnEntry) {
    pendingSnapshot = { file: probeFile, line, breakpoint, stepStop, frames: [], views: new Map(), paths: new Map() }
    control('V\n')
  } else {
    resume()
  }
}

function collectionType(type) {
  if (type.startsWith('表:')) {
    const at = type.indexOf(':', 2)
    return '表<' + type.slice(2, at) + ', ' + collectionType(type.slice(at + 1)) + '>'
  }
  if (type.startsWith('列表:')) return '列表<' + collectionType(type.slice(3)) + '>'
  if (type.startsWith('(') && type.endsWith(')[]')) return collectionType(type.slice(1, -3)) + '[]'
  if (type.endsWith('[]')) return collectionType(type.slice(0, -2)) + '[]'
  return type.replace(/^(类|结构|枚举):/, '')
}

function childName(page) {
  return page.label ?? '[' + (page.start + page.vars.length) + ']'
}

function addCollection(match, page) {
  const snapshot = page?.snapshot ?? pendingSnapshot
  if (!snapshot) return
  const size = Number(match[4])
  const index = page && (page.slot ?? page.start + page.vars.length)
  const name = page ? childName(page) : match[1]
  const type = collectionType(match[2])
  const named = /^(类|结构):/.test(match[2]) && !match[2].endsWith('[]')
  const mapKey = /^表:([^:]+):/.exec(match[2])?.[1]
  const location = page ? page.view.location : (snapshot.frames.length - 1) + ' ' + match[3]
  const path = page ? page.view.path + ' ' + index : ''
  const key = location + path
  let ref = 0
  if (size > 0) {
    ref = snapshot.paths.get(key)
    if (!ref) {
      ref = nextFrame++
      snapshot.paths.set(key, ref)
      snapshot.views.set(ref, { location, path, size, named, mapKey })
    }
  }
  const vars = page ? page.vars : snapshot.frames.at(-1).vars
  vars.push({ name, type, value: size < 0 ? '空' : type + ' · ' + size + (named ? ' 个字段' : ' 项'),
    [named ? 'namedVariables' : 'indexedVariables']: Math.max(0, size), variablesReference: ref })
}

function lookupBytes(view, key) {
  if (view.named || view.mapKey === '文本') return typeof key === 'string' ? Buffer.from(key) : null
  if (view.mapKey === '真假') return typeof key === 'boolean' ? Buffer.from([Number(key)]) : null
  if (typeof key !== 'bigint') return null
  const unsigned = view.mapKey === '无符号长整数'
  if ((unsigned ? BigInt.asUintN(64, key) : BigInt.asIntN(64, key)) !== key) return null
  const bytes = Buffer.alloc(8)
  bytes.writeBigUInt64BE(BigInt.asUintN(64, key))
  return bytes
}

function readPage(snapshot, reference, start, count, lookup) {
  const view = snapshot.views.get(reference)
  if (!view || (current !== snapshot && pendingSnapshot !== snapshot))
    throw new Error('集合引用已失效，请重新选择调用帧。')
  if (start >= view.size) return Promise.resolve([])
  const bytes = lookup === undefined ? null : lookupBytes(view, lookup)
  if (lookup !== undefined && !bytes) return Promise.resolve([])
  if (bytes && bytes.length > 16777216) throw new Error('调试查询键超过 16 MiB。')
  const length = Math.min(view.size - start, count || view.size)
  // 表的逻辑行号不等于实际槽号。只在同一次暂停连续向后翻页时沿用上页位置。
  const next = !bytes && view.nextIndex === start
  const offset = bytes ? bytes.length : next ? view.nextSlot : start
  const command = `${bytes ? 'k' : next ? 'm' : 'p'}${view.location} ${offset} ${length}${view.path}\n`
  if (command.length > 255) throw new Error('集合嵌套过深，无法展开。')
  return new Promise((resolve, reject) => {
    pages.push({ snapshot, view, start, length, lookup: !!bytes, vars: [], resolve, reject })
    control(bytes ? command + bytes.toString('hex') : command)
  })
}

// 保留短路求值。仅遇到实际读取的下标时请求一个元素，同一表达式不重复请求。
class ItemRequest {
  constructor(ref, index, key) { this.ref = ref; this.index = index; this.key = key }
}

async function withItems(snapshot, compute) {
  const cache = new Map()
  function read(variable, index) {
    const key = variable.variablesReference + ':' + typeof index + ':' + index
    if (!cache.has(key)) throw new ItemRequest(variable.variablesReference, index, key)
    return cache.get(key)
  }
  for (;;) {
    try { return compute(read) }
    catch (e) {
      if (!(e instanceof ItemRequest)) throw e
      const view = snapshot.views.get(e.ref)
      const [item] = view?.named || view?.mapKey ? await readPage(snapshot, e.ref, 0, 1, e.index)
        : await readPage(snapshot, e.ref, e.index, 1)
      cache.set(e.key, item)
    }
  }
}

async function handleSnapshot() {
  const snapshot = pendingSnapshot
  if (snapshot === null) return
  const { file, line, breakpoint, stepStop, frames } = snapshot
  const vars = frames[0].vars
  let matched = false
  try {
    if (breakpoint) {
      const check = read => {
        if (!conditionSatisfied(breakpoint, vars, read)) return null
        return breakpoint.log ? breakpoint.log(vars, read) : true
      }
      const result = snapshot.views.size ? await withItems(snapshot, check) : check()
      if (pendingSnapshot !== snapshot) return
      matched = result !== null
      if (typeof result === 'string') event('output', { category: 'console', output: result + '\n', source: { path: file }, line })
    }
  } catch (e) {
    if (pendingSnapshot !== snapshot) return
    event('output', { category: 'stderr', output: e.message + '\n' })
    pauseRequested = true
  }
  pendingSnapshot = null
  const bp = matched && !breakpoint.log
  if (bp || stepStop || pauseRequested || stopOnEntry) {
    current = snapshot
    current.first = nextFrame
    nextFrame += frames.length
    const reason = bp ? 'breakpoint' : (stopOnEntry ? 'entry' : (pauseRequested ? 'pause' : 'step'))
    stopOnEntry = false
    pauseRequested = false
    waiting = true
    const stop = { reason, threadId: 1, allThreadsStopped: true }
    // 内置编辑器每次暂停都会展示完整调用栈和当前帧，直接附上已经读到的快照。
    if (editorSession) {
      stop.stack = stackTrace(0, 0)
      stop.variables = vars
    }
    event('stopped', stop)
    return
  }
  resume()
}

function handleStderr(text) {
  stderrBuffer += text
  for (;;) {
    const end = stderrBuffer.indexOf('\n')
    if (end < 0) return
    const line = stderrBuffer.slice(0, end).replace(/\r$/, '')
    stderrBuffer = stderrBuffer.slice(end + 1)
    if (line === '##CSAYDBG|INPUT') {
      pendingInput = ++inputSequence
      event('csayInput', { id: pendingInput })
      continue
    }
    const skipped = skippedMarker.exec(line)
    if (skipped) {
      // 运行中替换断点后，旧配置发来的计数不能记在新断点上。
      const record = counted.get(Number(skipped[1]))
      if (record) record.hits += Number(skipped[2])
      continue
    }
    const frame = frameMarker.exec(line)
    if (frame && pendingSnapshot) {
      pendingSnapshot.frames.push({ name: frame[2], line: Number(frame[1]), file: frame[3], vars: [] })
      continue
    }
    const page = pages[0]
    if (line === '##CSAYDBG|E' && page) {
      pages.shift()
      if (page.snapshot !== current && page.snapshot !== pendingSnapshot) page.reject(new Error('集合引用已失效。'))
      else if (!page.lookup && page.vars.length !== page.length) page.reject(new Error('调试程序未返回完整的集合数据。'))
      else {
        if (page.view.mapKey && !page.lookup) {
          page.view.nextIndex = page.start + page.length
          page.view.nextSlot = page.slot + 1
        }
        page.resolve(page.vars)
      }
      continue
    }
    const key = page && keyMarker.exec(line)
    if (key) {
      page.slot = Number(key[1])
      const label = decodeText(key[2])
      page.label = page.view.named ? label : '[' + (page.view.mapKey === '文本' ? JSON.stringify(label) : label) + ']'
      continue
    }
    const collection = collectionMarker.exec(line)
    if (collection) {
      addCollection(collection, page)
      continue
    }
    const v = varMarker.exec(line)
    if (v !== null) {
      if (page || pendingSnapshot?.frames.length) {
        const value = decodeText(v[3])
        const vars = page ? page.vars : pendingSnapshot.frames.at(-1).vars
        const name = page ? childName(page) : v[1]
        vars.push({ name, type: v[2], value, variablesReference: 0 })
      }
      continue
    }
    const probe = probeMarker.exec(line)
    if (probe !== null) {
      needsLines = probe[1] === 'N'
      handleProbe(probe[4], Number(probe[3]), probe[2] === '+')
      continue
    }
    if (line === '##CSAYDBG|S' && pendingSnapshot?.frames.length) handleSnapshot()
    else event('output', { category: 'stderr', output: line + '\n' })
  }
}

function decodeText(value) {
  return value.replace(/\\([rn\\])/g, (_, escape) => escape === 'r' ? '\r' : escape === 'n' ? '\n' : '\\')
}

function cleanBuildDirectory() {
  if (!buildDirectory) return
  rmSync(buildDirectory, { recursive: true, force: true, maxRetries: 4 })
  buildDirectory = undefined
}

function finish(exitCode, error) {
  for (const page of pages.splice(0)) page.reject(new Error('调试程序已退出。'))
  current = null
  child = null
  waiting = false
  pendingInput = null
  pendingSnapshot = null
  if (stderrBuffer) event('output', { category: 'stderr', output: stderrBuffer })
  stderrBuffer = ''
  if (closing || !editorSession) {
    try { cleanBuildDirectory() }
    catch (e) { event('output', { category: 'stderr', output: e.message + '\n' }) }
  }
  if (!closing) event('terminated', { exitCode, error })
}

async function previousBuild(program, exe, stamp) {
  const { findCompiler } = await import('../src/compiler.ts')
  const { nativeBuildCache, readNativeBuild, refreshNativeCompilerSettings } = await import('../src/native-cache.ts')
  refreshNativeCompilerSettings()
  const cc = findCompiler(undefined, true)
  const cache = nativeBuildCache(ROOT, program, exe, stamp, { ...cc, flags: [...cc.flags, '-g'] }, 'debugger')
  if (!cache) return
  const diagnostics = readNativeBuild(cache)
  if (diagnostics === undefined) return
  return `文件：${program}\n${diagnostics ?? '检查通过，没有发现问题。'}\n复用调试程序（${cc.name}）\n`
}

async function launch(request) {
  if (compiling || child) return fail(request, '已有调试程序在运行')
  if (typeof request.arguments?.program !== 'string' || !request.arguments.program) return fail(request, '缺少调试入口文件')
  const program = resolve(request.arguments.program)
  const cwd = typeof request.arguments.cwd === 'string' ? resolve(request.arguments.cwd) : ROOT
  const restarting = !!buildDirectory
  try {
    buildDirectory ??= mkdtempSync(join(tmpdir(), 'csay-debug-'))
  } catch (e) {
    return fail(request, e.message)
  }
  pauseRequested = false
  pendingInput = null
  stopOnEntry = request.arguments.stopOnEntry === true
  pendingSnapshot = null
  probeFile = ''
  probePath = ''
  current = null
  linesChanged = true
  for (const record of counted.values()) record.hits = 0
  compiling = true
  const stem = basename(program).replace(/\.csay$/i, '')
  const exe = join(buildDirectory, stem + '.exe')
  respond(request)
  if (restarting) {
    let output
    try { output = await previousBuild(program, exe, join(buildDirectory, stem + '.stamp')) }
    catch (e) {
      compiling = false
      return finish(1, e.message)
    }
    if (closing || output) {
      compiling = false
      if (closing) return finish(null)
      event('output', { category: 'stdout', output })
      return run()
    }
  }
  const build = spawn(process.execPath, [CLI, program, '--build', '--debugger', '--fast', '--rebuild'], {
    cwd: ROOT, windowsHide: true, env: { ...process.env, CSAY_BUILD_DIR: buildDirectory },
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  for (const [stream, category] of [[build.stdout, 'stdout'], [build.stderr, 'stderr']]) {
    stream.setEncoding('utf8')
    stream.on('data', (output) => { if (!closing) event('output', { category, output }) })
  }
  let buildError
  build.on('error', (e) => { buildError = e.message })
  build.on('close', (code) => {
    compiling = false
    if (closing || code !== 0) return finish(code, buildError ?? '调试构建失败，详见调试输出。')
    run()
  })

  function run() {
    child = spawn(exe, [], { cwd, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'], env: { ...process.env, CSAY_NO_PAUSE: '1', CSAY_DEBUG_FAST: fast ? '1' : '0' } })
    child.stdin.on('error', () => {})
    child.stdout.setEncoding('utf8').on('data', (output) => event('output', { category: 'stdout', output }))
    child.stderr.setEncoding('utf8').on('data', handleStderr)
    child.on('spawn', () => event('process', { name: basename(program), systemProcessId: child.pid, isLocalProcess: true, startMethod: 'launch' }))
    let childError
    child.on('error', (e) => { childError = e.message })
    child.on('close', (code, signal) => finish(code, childError ?? (signal ? '程序因信号 ' + signal + ' 退出' : undefined)))
  }
}

function closeAdapter() {
  if (closing) return
  closing = true
  child?.kill()
  if (!child && !compiling) finish(null)
  process.stdin.destroy()
}

function pausedFrame(id) {
  return waiting && Number.isSafeInteger(id) && current?.frames[id - current.first]
}

function stackTrace(start, levels) {
  return current.frames.slice(start, levels ? start + levels : undefined).map((frame, i) => ({
    id: current.first + start + i,
    name: frame.name,
    source: { path: frame.file },
    line: frame.line,
    column: 1,
  }))
}

async function dispatch(request) {
  if (closing) return
  switch (request.command) {
    case 'initialize':
      if (editorSession) {
        if (compiling || child) return fail(request, '已有调试程序在运行')
        breakpoints.clear()
        counted.clear()
        nextCounter = 1
      }
      respond(request, {
        supportsConfigurationDoneRequest: true,
        supportsTerminateRequest: true,
        supportsStepBack: false,
        supportsPauseRequest: true,
        supportsConditionalBreakpoints: true,
        supportsHitConditionalBreakpoints: true,
        supportsLogPoints: true,
        supportsEvaluateForHovers: true,
      })
      event('initialized')
      return
    case 'launch':
      return launch(request)
    case 'csayStop':
      if (!editorSession || !child) return fail(request, '没有正在运行的调试程序。')
      child.kill()
      respond(request)
      return
    case 'setBreakpoints': {
      const path = normalize(request.arguments.source.path)
      const records = new Map()
      const verified = []
      for (const item of request.arguments.breakpoints ?? []) {
        const line = Number(item.line)
        if (!Number.isInteger(line) || line < 1 || line > 2147483647) {
          verified.push({ verified: false, line, message: '断点需要有效的正整数行号。' })
          continue
        }
        const hit = item.hitCondition === undefined || item.hitCondition === '' ? null : parseHitCondition(String(item.hitCondition))
        if (item.hitCondition !== undefined && item.hitCondition !== '' && hit === null) {
          verified.push({ verified: false, line, message: `无法解析命中次数条件「${item.hitCondition}」` })
          continue
        }
        const rawCondition = item.condition === undefined ? '' : String(item.condition)
        const condition = rawCondition.trim() === '' ? null : parseCondition(rawCondition)
        if (rawCondition.trim() !== '' && condition === null) {
          verified.push({ verified: false, line, message: `无法解析断点条件「${rawCondition}」` })
          continue
        }
        const message = String(item.logMessage ?? '')
        records.set(line, { hit, hits: 0, id: hit ? nextCounter++ : 0, condition,
          filter: probeFilter(hit, condition), log: message ? compileLogMessage(message) : null })
        verified.push({ verified: true, line })
      }
      for (const record of breakpoints.get(path)?.values() ?? []) if (record.id) counted.delete(record.id)
      for (const record of records.values()) if (record.id) counted.set(record.id, record)
      breakpoints.set(path, records)
      linesChanged = true
      if (fast && !waiting) control('!')
      respond(request, { breakpoints: verified })
      return
    }
    case 'configurationDone':
      respond(request)
      return
    case 'threads':
      respond(request, { threads: [{ id: 1, name: '主线程' }] })
      return
    case 'stackTrace': {
      if (!waiting) return fail(request, '暂停后才能查看调用栈。')
      const { startFrame = 0, levels = 0 } = request.arguments ?? {}
      if (![startFrame, levels].every(n => Number.isSafeInteger(n) && n >= 0)) return fail(request, '调用栈范围无效。')
      respond(request, { stackFrames: stackTrace(startFrame, levels), totalFrames: current.frames.length })
      return
    }
    case 'scopes': {
      const id = request.arguments?.frameId
      const frame = pausedFrame(id)
      if (!frame) return fail(request, '调用帧已失效，请重新选择。')
      respond(request, { scopes: [{ name: '局部变量', variablesReference: id, namedVariables: frame.vars.length, expensive: false }] })
      return
    }
    case 'variables': {
      const { variablesReference, start = 0, count = 0, filter } = request.arguments ?? {}
      if (![start, count].every(n => Number.isSafeInteger(n) && n >= 0)) return fail(request, '变量范围无效。')
      if (waiting && current?.views.has(variablesReference)) {
        const excluded = current.views.get(variablesReference).named ? 'indexed' : 'named'
        const variables = filter === excluded ? [] : await readPage(current, variablesReference, start, count)
        return respond(request, { variables })
      }
      const frame = pausedFrame(variablesReference)
      if (!frame) return fail(request, '变量引用已失效，请重新选择调用帧。')
      respond(request, { variables: filter === 'indexed' ? [] : frame.vars.slice(start, count ? start + count : undefined) })
      return
    }
    case 'pause':
      if (waiting) return respond(request)
      pauseRequested = true
      if (fast) control('!')
      respond(request)
      return
    case 'csayInput': {
      const { id, text } = request.arguments ?? {}
      if (pendingInput === null || id !== pendingInput || !child?.stdin.writable) {
        return fail(request, '程序没有在等待这次输入。')
      }
      if (typeof text !== 'string' || /[\r\n]/.test(text)) {
        return fail(request, '一次只能提交一行输入。')
      }
      pendingInput = null
      control((fast ? 'i' : '') + text + '\n')
      respond(request)
      return
    }
    case 'continue':
      if (!waiting) return fail(request, '可以在程序暂停后继续。')
      waiting = false
      current = null
      resume(request.command)
      respond(request, { allThreadsContinued: true })
      event('continued', { threadId: 1, allThreadsContinued: true })
      return
    case 'next':
    case 'stepIn':
    case 'stepOut':
      if (!waiting) return fail(request, '可以在程序暂停后单步执行。')
      current = null
      waiting = false
      resume(request.command)
      respond(request)
      event('continued', { threadId: 1, allThreadsContinued: true })
      return
    case 'evaluate': {
      if (!waiting) return fail(request, '暂停后才能查看表达式。')
      const frame = pausedFrame(request.arguments?.frameId ?? current.first)
      if (!frame) return fail(request, '调用帧已失效，请重新选择。')
      const snapshot = current
      const expression = String(request.arguments?.expression ?? '')
      const variable = await withItems(snapshot, read => inspectExpression(expression, frame.vars, read))
      if (current !== snapshot) return fail(request, '调用帧已失效，请重新选择。')
      if (!variable) return fail(request, '表达式不可用，请检查写法、作用域、下标及除数。')
      const { value: result, type, variablesReference, indexedVariables, namedVariables } = variable
      respond(request, { result, type, variablesReference, indexedVariables, namedVariables })
      return
    }
    case 'disconnect':
    case 'terminate':
      respond(request)
      closeAdapter()
      return
    default:
      fail(request, `未知命令：${request.command}`)
  }
}

process.stdin.on('data', (chunk) => {
  buffer = Buffer.concat([buffer, chunk])
  for (;;) {
    const header = buffer.indexOf('\r\n\r\n')
    if (header < 0) return
    const match = /Content-Length:\s*(\d+)/i.exec(buffer.subarray(0, header).toString('utf8'))
    if (match === null) {
      buffer = buffer.subarray(header + 4)
      continue
    }
    const length = Number(match[1])
    const start = header + 4
    if (buffer.length < start + length) return
    const payload = buffer.subarray(start, start + length).toString('utf8')
    buffer = buffer.subarray(start + length)
    const request = JSON.parse(payload)
    dispatch(request).catch(e => fail(request, e.message))
  }
})
process.stdin.on('end', closeAdapter)
process.stdout.on('error', closeAdapter)
