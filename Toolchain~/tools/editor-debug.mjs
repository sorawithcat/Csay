// 浏览器端调试会话。编译和执行继续由 stdio 调试适配器负责。
import { spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

const adapter = fileURLToPath(new URL('./调试适配器.mjs', import.meta.url))
const sessions = new Map()
const stepCommands = new Set(['continue', 'next', 'stepIn', 'stepOut'])
const outputLimit = 64 * 1024
const sessionLease = 180_000

class DebugSession {
  constructor(file) {
    this.id = randomUUID()
    this.state = { file, phase: 'starting', reason: '', stop: 0, input: null, stack: [], variables: [], output: '', error: '' }
    this.revision = 1
    this.sequence = 0
    this.pending = new Map()
    this.buffer = Buffer.alloc(0)
    this.closed = false
    this.child = spawn(process.execPath, [adapter], { windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] })
    this.child.stdout.on('data', (chunk) => this.read(chunk))
    this.child.stderr.setEncoding('utf8').on('data', (output) => this.appendOutput(output))
    this.child.stdin.on('error', (error) => this.fail(error))
    this.child.on('error', (error) => this.fail(error))
    this.child.on('close', () => {
      if (!this.closed) this.fail(new Error('调试适配器已退出。'))
    })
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
    this.revision++
  }

  appendOutput(output) {
    if (output) this.update({ output: (this.state.output + output).slice(-outputLimit) })
  }

  snapshot(revision) {
    this.touch()
    return revision === this.revision ? { revision } : { revision: this.revision, ...this.state }
  }

  request(command, args = {}) {
    if (this.closed) return Promise.reject(new Error('调试会话已经结束。'))
    const seq = ++this.sequence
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
          void this.handleEvent(message).catch((error) => this.fail(error))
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

  setBreakpoints(path, lines) {
    return this.request('setBreakpoints', {
      source: { path },
      breakpoints: lines.map((line) => ({ line })),
    })
  }

  async handleEvent({ event, body }) {
    if (event === 'output') this.appendOutput(body.output)
    else if (event === 'process') this.update({ phase: 'running' })
    else if (event === 'continued') this.update({ phase: 'running', stack: [], variables: [] })
    else if (event === 'csayInput') this.update({ phase: 'input', input: body.id })
    else if (event === 'stopped') {
      const { stackFrames } = await this.request('stackTrace', { threadId: body.threadId })
      let variables = []
      if (stackFrames.length) {
        const { scopes } = await this.request('scopes', { frameId: stackFrames[0].id })
        if (scopes.length) ({ variables } = await this.request('variables', { variablesReference: scopes[0].variablesReference }))
      }
      if (!this.closed) this.update({ phase: 'paused', reason: body.reason, stop: this.state.stop + 1, stack: stackFrames, variables })
    } else if (event === 'terminated') {
      const error = body.error || (body.exitCode ? '程序退出码 ' + body.exitCode : '')
      this.update({ phase: error ? 'error' : 'finished', error, input: null, stack: [], variables: [] })
      this.close()
    }
  }

  async command(action, path, lines) {
    this.touch()
    if (action === 'stop') {
      if (!this.closed) this.update({ phase: 'finished', reason: 'stop', input: null, stack: [], variables: [] })
      this.close()
    } else if (action === 'breakpoints') {
      await this.ready
      if (!this.closed) await this.setBreakpoints(path, lines)
    } else if (action === 'pause' && this.state.phase === 'running') {
      await this.request(action, { threadId: 1 })
    } else if (stepCommands.has(action) && this.state.phase === 'paused') {
      await this.request(action, { threadId: 1 })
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

  close() {
    if (this.closed) return
    this.closed = true
    for (const pending of this.pending.values()) pending.reject(new Error('调试会话已经结束。'))
    this.pending.clear()
    // 关闭输入让适配器终止被调试进程，并在构建结束后清理临时文件。
    this.child.stdin.end()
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
  for (const session of sessions.values()) {
    clearTimeout(session.timer)
    session.close()
  }
  sessions.clear()
}
