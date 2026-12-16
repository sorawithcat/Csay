// 浏览器端调试会话。编译和执行继续由 stdio 调试适配器负责。
import { spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

const adapter = fileURLToPath(new URL('./调试适配器.mjs', import.meta.url))
const sessions = new Map()
const adapters = new Set()
const stepCommands = new Set(['continue', 'next', 'stepIn', 'stepOut'])
const outputLimit = 64 * 1024
const sessionLease = 180_000
let idle

function retireIdle() {
  if (!idle) return
  clearTimeout(idle.timer)
  idle.child.stdin.end()
  idle = undefined
}

// 只保留最近一个空闲适配器。每个正在运行的会话独占进程和临时构建目录。
function connect(session) {
  const env = { ...process.env }
  if (idle && idle.file === session.state.file && idle.child.stdin.writable &&
      Object.keys(env).length === Object.keys(idle.env).length &&
      Object.keys(env).every(key => env[key] === idle.env[key])) {
    const connection = idle
    idle = undefined
    clearTimeout(connection.timer)
    connection.owner = session
    return connection
  }
  retireIdle()
  const child = spawn(process.execPath, [adapter, '--editor-session'], {
    windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'], env,
  })
  const connection = { child, env, owner: session, file: session.state.file, sequence: 0 }
  child.stdout.on('data', chunk => connection.owner?.read(chunk))
  child.stderr.setEncoding('utf8').on('data', output => connection.owner?.appendOutput(output))
  const failed = error => {
    if (connection === idle) retireIdle()
    connection.owner?.fail(error)
  }
  child.stdin.on('error', failed)
  child.on('error', failed)
  adapters.add(child)
  child.on('close', () => {
    adapters.delete(child)
    failed(new Error('调试适配器已退出。'))
  })
  return connection
}

class DebugSession {
  constructor(file) {
    this.id = randomUUID()
    this.state = { file, phase: 'starting', reason: '', stop: 0, input: null, stack: [], variables: [], output: '', error: '' }
    this.revision = 1
    this.pending = new Map()
    this.listeners = new Set()
    this.buffer = Buffer.alloc(0)
    this.closed = false
    this.connection = connect(this)
    this.child = this.connection.child
    this.touch()
  }

  touch() {
    clearTimeout(this.timer)
    this.timer = setTimeout(() => {
      sessions.delete(this.id)
      this.close()
    }, sessionLease).unref()
  }

  update(changes) {
    Object.assign(this.state, changes)
    if (changes.phase && changes.phase !== 'paused') this.state.frame = null
    this.revision++
    for (const notify of this.listeners) notify()
  }

  appendOutput(output) {
    if (output) this.update({ output: (this.state.output + output).slice(-outputLimit) })
  }

  snapshot(revision) {
    this.touch()
    return revision === this.revision ? { revision } : { revision: this.revision, ...this.state }
  }

  async waitForChange(revision, response) {
    if (!this.closed && this.revision === revision && !response.destroyed) {
      this.touch()
      await new Promise(resolve => {
        const done = () => {
          clearTimeout(timer)
          this.listeners.delete(done)
          response.off('close', done)
          resolve()
        }
        const timer = setTimeout(done, 15000)
        this.listeners.add(done)
        response.once('close', done)
      })
    }
    return this.snapshot(revision)
  }

  async frameVariables(frameId) {
    const { scopes } = await this.request('scopes', { frameId })
    if (!scopes.length) return []
    const { variables } = await this.request('variables', { variablesReference: scopes[0].variablesReference })
    return variables
  }

  async inspect({ frame, expression, reference, start, count }) {
    this.touch()
    if (this.state.phase !== 'paused' || frame !== this.state.frame)
      throw Object.assign(new Error('调用帧已切换，请重新选择。'), { status: 409 })
    if (typeof expression === 'string' && expression.length > 0 && expression.length <= 1024)
      return this.request('evaluate', { frameId: frame, expression })
    if (Number.isSafeInteger(reference) && reference > 0 && Number.isSafeInteger(start) && start >= 0 &&
        Number.isSafeInteger(count) && count > 0 && count <= 128)
      return this.request('variables', { variablesReference: reference, start, count })
    throw Object.assign(new Error('监视表达式或集合范围无效。'), { status: 400 })
  }

  request(command, args = {}) {
    if (this.closed) return Promise.reject(new Error('调试会话已经结束。'))
    const seq = ++this.connection.sequence
    const body = JSON.stringify({ seq, type: 'request', command, arguments: args })
    return new Promise((resolve, reject) => {
      this.pending.set(seq, { resolve, reject })
      this.child.stdin.write(`Content-Length: ${Buffer.byteLength(body)}\r\n\r\n${body}`)
    })
  }

  read(chunk) {
    if (this.closed) return
    this.buffer = Buffer.concat([this.buffer, chunk])
    for (;;) {
      const header = this.buffer.indexOf('\r\n\r\n')
      if (header < 0) return
      const length = Number(/^Content-Length:\s*(\d+)$/im.exec(this.buffer.subarray(0, header).toString('ascii'))?.[1])
      if (!Number.isSafeInteger(length) || length < 1) return this.fail(new Error('调试适配器返回了无效的消息。'))
      const end = header + 4 + length
      if (this.buffer.length < end) return
      try {
        const message = JSON.parse(this.buffer.subarray(header + 4, end).toString('utf8'))
        this.buffer = this.buffer.subarray(end)
        if (message.type === 'response') {
          const pending = this.pending.get(message.request_seq)
          this.pending.delete(message.request_seq)
          if (pending) {
            if (message.success) pending.resolve(message.body)
            else pending.reject(new Error(message.message))
          }
        } else if (message.type === 'event') {
          this.handleEvent(message)
        }
      } catch (error) {
        return this.fail(error)
      }
    }
  }

  async start(breakpoints, stopOnEntry) {
    await this.request('initialize')
    for (const [path, lines] of Object.entries(breakpoints)) await this.setBreakpoints(path, lines)
    await this.request('configurationDone')
    await this.request('launch', { program: this.state.file, cwd: dirname(this.state.file), stopOnEntry })
  }

  async setBreakpoints(path, lines) {
    const { breakpoints } = await this.request('setBreakpoints', {
      source: { path },
      breakpoints: lines.map(item => typeof item === 'number' ? { line: item } : item),
    })
    for (const item of breakpoints) {
      if (!item.verified) this.appendOutput(path + ' 第 ' + item.line + ' 行：' + item.message + '\n')
    }
  }

  handleEvent({ event, body }) {
    if (event === 'output') this.appendOutput(body.output)
    else if (event === 'process') this.update({ phase: 'running' })
    else if (event === 'continued' && this.state.phase === 'paused') this.update({ phase: 'running', stack: [], variables: [] })
    else if (event === 'csayInput') this.update({ phase: 'input', input: body.id })
    else if (event === 'stopped') {
      this.update({ phase: 'paused', reason: body.reason, stop: this.state.stop + 1,
        stack: body.stack, frame: body.stack[0].id, variables: body.variables })
    } else if (event === 'terminated') {
      const error = this.stopping ? '' : body.error || (body.exitCode ? '程序退出码 ' + body.exitCode : '')
      this.update({ phase: error ? 'error' : 'finished', reason: this.stopping ? 'stop' : this.state.reason,
        error, input: null, stack: [], variables: [] })
      this.close(!error && !this.pending.size && !this.buffer.length)
    }
  }

  async command(action, path, lines, frame) {
    this.touch()
    if (action === 'stop') {
      if (!this.closed && this.state.phase !== 'starting') {
        if (!this.stopping) {
          this.stopping = Promise.withResolvers()
          this.request('csayStop').catch(error => this.fail(error))
        }
        await this.stopping.promise
      } else if (!this.closed) {
        this.update({ phase: 'finished', reason: 'stop', input: null, stack: [], variables: [] })
        this.close()
      }
    } else if (action === 'breakpoints') {
      await this.ready
      if (!this.closed) await this.setBreakpoints(path, lines)
    } else if (action === 'frame' && this.state.phase === 'paused' && this.state.stack.some(f => f.id === frame)) {
      if (frame !== this.state.frame) {
        const stack = this.state.stack
        const variables = await this.frameVariables(frame)
        if (!this.closed && this.state.stack === stack) this.update({ frame, variables })
      }
    } else if (action === 'pause' && this.state.phase === 'running') {
      await this.request(action, { threadId: 1 })
    } else if (stepCommands.has(action) && this.state.phase === 'paused') {
      const stop = this.state.stop
      await this.request(action, { threadId: 1 })
      // 请求响应和 continued 可能分两次送达，避免把上一处断点再次返回给页面。
      if (!this.closed && this.state.phase === 'paused' && this.state.stop === stop)
        this.update({ phase: 'running', stack: [], variables: [] })
    } else {
      const error = new Error('当前调试状态不能执行此操作。')
      error.status = 409
      throw error
    }
    return this.snapshot()
  }

  async sendInput(id, text) {
    if (this.state.input !== id) {
      const error = new Error('程序没有在等待这次输入。')
      error.status = 409
      throw error
    }
    await this.request('csayInput', { id, text })
    if (this.state.input === id) this.update({ phase: 'running', input: null })
    return this.snapshot()
  }

  fail(error) {
    if (this.closed) return
    this.update({ phase: 'error', error: error.message, input: null, stack: [], variables: [] })
    this.close()
  }

  close(keep = false) {
    if (this.closed) return
    this.closed = true
    for (const notify of this.listeners) notify()
    for (const pending of this.pending.values()) pending.reject(new Error('调试会话已经结束。'))
    this.pending.clear()
    this.stopping?.resolve()
    this.connection.owner = null
    if (keep) {
      retireIdle()
      idle = this.connection
      idle.timer = setTimeout(retireIdle, sessionLease).unref()
    } else this.child.stdin.end()
    this.connection = null
  }
}

export function startDebugSession(file, breakpoints, stopOnEntry) {
  const session = new DebugSession(file)
  sessions.set(session.id, session)
  session.ready = session.start(breakpoints, stopOnEntry).catch((error) => session.fail(error))
  return session
}

export function getDebugSession(id) {
  return sessions.get(id)
}

export function closeDebugSessions() {
  retireIdle()
  for (const session of sessions.values()) {
    clearTimeout(session.timer)
    session.close()
  }
  sessions.clear()
  // 适配器还要结束正在暂停的原生进程，才能释放 Windows 上的可执行文件。
  return Promise.all(Array.from(adapters, child => new Promise(resolve => child.once('close', resolve))))
}
