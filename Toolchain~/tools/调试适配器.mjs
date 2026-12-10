// 通过 --debugger 行钩子提供 DAP 断点、单步、调用栈和局部变量。
import { spawn } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const CLI = join(ROOT, 'src', 'cli.ts')
const probeMarker = /^##CSAYDBG\|P\|(\d+)\|(\d+)\|(.*)$/
const snapshotMarker = /^##CSAYDBG\|S\|([^|]*)\|(.*)$/
const varMarker = /^##CSAYDBG\|V\|([^|]*)\|(.*)$/

let seq = 0
let child = null
let compiling = false
let closing = false
let buildDirectory
let buffer = Buffer.alloc(0)
let breakpoints = new Map() // 文件 -> Map(行 -> { 命中次数, 条件 })

let waiting = false
let inputSequence = 0
let pendingInput = null
let stepMode = null
let stepTarget = 0
let pauseRequested = false
let stopOnEntry = false
let current = { file: '', line: 0, func: '', frames: [], vars: [] }
let pendingSnapshot = null
let probeFile = ''
let probePath = ''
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

function parseHitCondition(text) {
  const m = /^\s*(>=|<=|==|>|<|=|%)?\s*(\d+)\s*$/.exec(text)
  if (m === null) return null
  const op = m[1] ?? '>='
  const count = Number(m[2])
  if (count <= 0 && (op === '%' || op === '<' || op === '<=' || op === '==')) return null
  return { op, count }
}

function splitTopLevel(text, delimiter) {
  const parts = []
  let start = 0
  let depth = 0
  let quote = null
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]
    if (quote !== null) {
      if (ch === '\\') { i++; continue }
      if (ch === quote) quote = null
      continue
    }
    if (ch === '"' || ch === "'") { quote = ch; continue }
    if (ch === '(') { depth++; continue }
    if (ch === ')') { depth--; if (depth < 0) return null; continue }
    if (depth === 0 && text.startsWith(delimiter, i)) {
      parts.push(text.slice(start, i))
      i += delimiter.length - 1
      start = i + 1
    }
  }
  if (quote !== null || depth !== 0) return null
  parts.push(text.slice(start))
  return parts
}

function splitComparison(text) {
  let depth = 0
  let quote = null
  let found = null
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]
    if (quote !== null) {
      if (ch === '\\') { i++; continue }
      if (ch === quote) quote = null
      continue
    }
    if (ch === '"' || ch === "'") { quote = ch; continue }
    if (ch === '(') { depth++; continue }
    if (ch === ')') { depth--; if (depth < 0) return null; continue }
    if (depth !== 0) continue
    for (const op of ['==', '!=', '>=', '<=', '>', '<']) {
      if (!text.startsWith(op, i)) continue
      if (found !== null) return null
      found = { op, index: i, length: op.length }
      i += op.length - 1
      break
    }
  }
  if (quote !== null || depth !== 0 || found === null) return null
  const left = text.slice(0, found.index).trim()
  const right = text.slice(found.index + found.length).trim()
  if (left === '' || right === '') return null
  return { left, op: found.op, right }
}

function parseArithmetic(text) {
  let i = 0
  const isStart = (ch) => /[A-Za-z_\u4e00-\u9fff]/.test(ch)
  const isPart = (ch) => /[A-Za-z0-9_\u4e00-\u9fff]/.test(ch)
  function skip() {
    while (i < text.length && /\s/.test(text[i])) i++
  }
  function parsePrimary() {
    skip()
    if (text[i] === '"' || text[i] === "'") {
      const quote = text[i++]
      let value = ''
      while (i < text.length && text[i] !== quote) {
        if (text[i] === '\\' && i + 1 < text.length) i++
        value += text[i++]
      }
      if (text[i] !== quote) throw new Error('未闭合的文本')
      i++
      return { kind: 'str', value }
    }
    if (text[i] === '(') {
      i++
      const inner = parseAdd()
      skip()
      if (text[i] !== ')') throw new Error('缺少右括号')
      i++
      return inner
    }
    if (isStart(text[i] ?? '')) {
      const start = i
      while (i < text.length && isPart(text[i])) i++
      return { kind: 'var', name: text.slice(start, i) }
    }
    const start = i
    while (i < text.length && /[0-9]/.test(text[i])) i++
    if (text[i] === '.') { i++; while (i < text.length && /[0-9]/.test(text[i])) i++ }
    if (i === start || text.slice(start, i) === '.') throw new Error('缺少操作数')
    return { kind: 'num', value: Number(text.slice(start, i)) }
  }
  function parseUnary() {
    skip()
    if (text[i] === '-') { i++; return { kind: 'neg', value: parseUnary() } }
    if (text[i] === '+') { i++; return parseUnary() }
    return parsePrimary()
  }
  function parseMul() {
    let node = parseUnary()
    for (;;) {
      skip()
      if (text[i] !== '*' && text[i] !== '/' && text[i] !== '%') return node
      const op = text[i++]
      node = { kind: 'bin', op, left: node, right: parseUnary() }
    }
  }
  function parseAdd() {
    let node = parseMul()
    for (;;) {
      skip()
      if (text[i] !== '+' && text[i] !== '-') return node
      const op = text[i++]
      node = { kind: 'bin', op, left: node, right: parseMul() }
    }
  }
  try {
    const node = parseAdd()
    skip()
    return i === text.length ? node : null
  } catch {
    return null
  }
}

function numericValue(value) {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null
  if (typeof value === 'string' && value.trim() !== '' && Number.isFinite(Number(value))) return Number(value)
  return null
}

function evaluateArithmetic(node, vars) {
  switch (node.kind) {
    case 'num': return node.value
    case 'str': return node.value
    case 'var': {
      const found = vars.find((v) => v.name === node.name)
      return found === undefined ? null : found.value
    }
    case 'neg': {
      const value = numericValue(evaluateArithmetic(node.value, vars))
      return value === null ? null : -value
    }
    case 'bin': {
      const a = numericValue(evaluateArithmetic(node.left, vars))
      const b = numericValue(evaluateArithmetic(node.right, vars))
      if (a === null || b === null) return null
      switch (node.op) {
        case '+': return a + b
        case '-': return a - b
        case '*': return a * b
        case '/': return b === 0 ? null : a / b
        case '%': return b === 0 ? null : a % b
      }
    }
  }
  return null
}

function parseCondition(text) {
  const groups = []
  const alternatives = splitTopLevel(String(text), '||')
  if (alternatives === null) return null
  for (const group of alternatives) {
    const predicates = []
    const parts = splitTopLevel(group, '&&')
    if (parts === null) return null
    for (const part of parts) {
      const comparison = splitComparison(part)
      if (comparison === null) return null
      const left = parseArithmetic(comparison.left)
      const right = parseArithmetic(comparison.right)
      if (left === null || right === null) return null
      predicates.push({ left, op: comparison.op, right })
    }
    if (predicates.length === 0) return null
    groups.push(predicates)
  }
  return groups.length === 0 ? null : groups
}

function predicateSatisfied(predicate, vars) {
  const a = evaluateArithmetic(predicate.left, vars)
  const b = evaluateArithmetic(predicate.right, vars)
  if (a === null || b === null) return false
  const an = numericValue(a)
  const bn = numericValue(b)
  const numeric = (typeof a === 'number' || typeof b === 'number') && an !== null && bn !== null
  if (numeric) {
    switch (predicate.op) {
      case '==': return an === bn
      case '!=': return an !== bn
      case '>=': return an >= bn
      case '<=': return an <= bn
      case '>': return an > bn
      case '<': return an < bn
    }
  }
  const as = String(a)
  const bs = String(b)
  if (predicate.op === '==') return as === bs
  if (predicate.op === '!=') return as !== bs
  return false
}

function conditionSatisfied(record, vars) {
  if (record.condition === null) return true
  return record.condition.some((group) => group.every((predicate) => predicateSatisfied(predicate, vars)))
}

function hitSatisfied(record) {
  if (record.hit === null) return true
  const { op, count } = record.hit
  switch (op) {
    case '>=': return record.hits >= count
    case '>': return record.hits > count
    case '<=': return record.hits <= count
    case '<': return record.hits < count
    case '==': return record.hits === count
    case '%': return record.hits % count === 0
  }
  return true
}

function handleProbe(file, line, depth) {
  if (file !== '') {
    probeFile = file
    probePath = normalize(file)
  }
  const hits = breakpoints.get(probePath)
  const record = hits?.get(line)
  if (record !== undefined) record.hits++
  const breakpoint = record !== undefined && hitSatisfied(record) ? record : undefined
  const stepStop = stepMode === 'stepIn'
    || (stepMode === 'next' && depth <= stepTarget)
    || (stepMode === 'stepOut' && depth < stepTarget)
  if (breakpoint || stepStop || pauseRequested || stopOnEntry) {
    pendingSnapshot = { file: probeFile, line, breakpoint, stepStop, vars: [] }
    control('v\n')
  } else {
    control('c\n')
  }
}

function handleSnapshot(func, stack) {
  const snapshot = pendingSnapshot
  pendingSnapshot = null
  if (snapshot === null) return
  const { file, line, breakpoint, stepStop, vars } = snapshot
  const bp = breakpoint !== undefined && conditionSatisfied(breakpoint, vars)
  if (bp || stepStop || pauseRequested || stopOnEntry) {
    current = { file, line, func, frames: stack === '' ? [] : stack.split('>'), vars }
    const reason = bp ? 'breakpoint' : (stopOnEntry ? 'entry' : (pauseRequested ? 'pause' : 'step'))
    stopOnEntry = false
    pauseRequested = false
    stepMode = null
    waiting = true
    event('stopped', { reason, threadId: 1, allThreadsStopped: true })
    return
  }
  control('c\n')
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
    const v = varMarker.exec(line)
    if (v !== null) {
      if (pendingSnapshot !== null) {
        const value = v[2].replace(/\\([rn\\])/g, (_, escape) => escape === 'r' ? '\r' : escape === 'n' ? '\n' : '\\')
        pendingSnapshot.vars.push({ name: v[1], value, variablesReference: 0 })
      }
      continue
    }
    const probe = probeMarker.exec(line)
    if (probe !== null) {
      handleProbe(probe[3], Number(probe[1]), Number(probe[2]))
      continue
    }
    const snapshot = snapshotMarker.exec(line)
    if (snapshot !== null) handleSnapshot(snapshot[1], snapshot[2])
    else event('output', { category: 'stderr', output: line + '\n' })
  }
}

function cleanBuildDirectory() {
  if (!buildDirectory) return
  rmSync(buildDirectory, { recursive: true, force: true, maxRetries: 4 })
  buildDirectory = undefined
}

function finish(exitCode, error) {
  child = null
  waiting = false
  pendingInput = null
  pendingSnapshot = null
  if (stderrBuffer) event('output', { category: 'stderr', output: stderrBuffer })
  stderrBuffer = ''
  try { cleanBuildDirectory() }
  catch (e) { event('output', { category: 'stderr', output: e.message + '\n' }) }
  if (!closing) event('terminated', { exitCode, error })
}

function launch(request) {
  if (compiling || child) return fail(request, '已有调试程序在运行')
  if (typeof request.arguments?.program !== 'string' || !request.arguments.program) return fail(request, '缺少调试入口文件')
  const program = resolve(request.arguments.program)
  const cwd = typeof request.arguments.cwd === 'string' ? resolve(request.arguments.cwd) : ROOT
  try {
    buildDirectory = mkdtempSync(join(tmpdir(), 'csay-debug-'))
  } catch (e) {
    return fail(request, e.message)
  }
  stepMode = null
  pauseRequested = false
  pendingInput = null
  stopOnEntry = request.arguments.stopOnEntry === true
  pendingSnapshot = null
  probeFile = ''
  probePath = ''
  current = { file: '', line: 0, func: '', frames: [], vars: [] }
  compiling = true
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
  respond(request)
  build.on('close', (code) => {
    compiling = false
    if (closing || code !== 0) return finish(code, buildError ?? '调试构建失败，详见调试输出。')
    const exe = join(buildDirectory, basename(program, '.csay') + '.exe')
    child = spawn(exe, [], { cwd, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'], env: { ...process.env, CSAY_NO_PAUSE: '1' } })
    child.stdin.on('error', () => {})
    child.stdout.setEncoding('utf8').on('data', (output) => event('output', { category: 'stdout', output }))
    child.stderr.setEncoding('utf8').on('data', handleStderr)
    child.on('spawn', () => event('process', { name: basename(program), systemProcessId: child.pid, isLocalProcess: true, startMethod: 'launch' }))
    let childError
    child.on('error', (e) => { childError = e.message })
    child.on('close', (code, signal) => finish(code, childError ?? (signal ? '程序因信号 ' + signal + ' 退出' : undefined)))
  })
}

function closeAdapter() {
  if (closing) return
  closing = true
  child?.kill()
  if (!child && !compiling) finish(null)
  process.stdin.destroy()
}

function dispatch(request) {
  if (closing) return
  switch (request.command) {
    case 'initialize':
      respond(request, {
        supportsConfigurationDoneRequest: true,
        supportsTerminateRequest: true,
        supportsStepBack: false,
        supportsPauseRequest: true,
        supportsConditionalBreakpoints: true,
        supportsHitConditionalBreakpoints: true,
      })
      event('initialized')
      return
    case 'launch':
      launch(request)
      return
    case 'setBreakpoints': {
      const path = normalize(request.arguments.source.path)
      const records = new Map()
      const verified = []
      for (const item of request.arguments.breakpoints ?? []) {
        const line = Number(item.line)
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
        records.set(line, { hit, hits: 0, condition })
        verified.push({ verified: true, line })
      }
      breakpoints.set(path, records)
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
      const names = current.frames.length > 0 ? [...current.frames].reverse() : [current.func || 'main']
      respond(request, {
        stackFrames: names.map((name, i) => ({
          id: i + 1,
          name,
          source: { path: current.file },
          line: i === 0 ? current.line : 0,
          column: 1,
        })),
        totalFrames: names.length,
      })
      return
    }
    case 'scopes':
      respond(request, { scopes: [{ name: '局部变量', variablesReference: 1, expensive: false }] })
      return
    case 'variables':
      respond(request, { variables: current.vars })
      return
    case 'pause':
      pauseRequested = true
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
      control(text + '\n')
      respond(request)
      return
    }
    case 'continue':
      if (!waiting) return fail(request, '可以在程序暂停后继续。')
      waiting = false
      stepMode = null
      control('c\n')
      respond(request, { allThreadsContinued: true })
      event('continued', { threadId: 1, allThreadsContinued: true })
      return
    case 'next':
    case 'stepIn':
    case 'stepOut':
      if (!waiting) return fail(request, '可以在程序暂停后单步执行。')
      stepMode = request.command
      stepTarget = current.frames.length
      waiting = false
      control('c\n')
      respond(request)
      event('continued', { threadId: 1, allThreadsContinued: true })
      return
    case 'evaluate':
      fail(request, '暂不支持表达式求值')
      return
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
    dispatch(JSON.parse(payload))
  }
})
process.stdin.on('end', closeAdapter)
process.stdout.on('error', closeAdapter)
