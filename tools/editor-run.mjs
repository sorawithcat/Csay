import { spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { copyFileSync, rmSync } from 'node:fs'
import { dirname, join } from 'node:path'

const runs = new Map()
const outputLimit = 1024 * 1024
const inputLease = 180_000

class EditorRun {
  constructor(exePath, cwd, details) {
    this.id = randomUUID()
    this.marker = '##CSAYRUN|' + this.id + '|INPUT##'
    this.details = details
    this.stdout = ''
    this.stderr = ''
    this.pending = ''
    this.input = null
    this.sequence = 0
    this.waiters = []

    // Windows 会锁定正在运行的 exe，编译缓存需能继续覆盖。
    this.executable = join(dirname(exePath), '.editor-run-' + this.id + '.exe')
    copyFileSync(exePath, this.executable)
    try {
      this.child = spawn(this.executable, [], {
        cwd,
        windowsHide: true,
        stdio: ['pipe', 'pipe', 'pipe'],
        env: { ...process.env, CSAY_NO_PAUSE: '1', CSAY_EDITOR_INPUT: this.marker },
      })
    } catch (error) {
      this.removeExecutable()
      throw error
    }
    this.child.stdout.setEncoding('utf8').on('data', (text) => this.readOutput(text))
    this.child.stderr.setEncoding('utf8').on('data', (text) => {
      this.stderr = (this.stderr + text).slice(-outputLimit)
    })
    this.child.on('error', (error) => { this.error ??= error.message })
    this.child.stdin.on('error', (error) => {
      if (error.code !== 'EPIPE') this.stop(error.message)
    })
    this.child.once('close', (code, signal) => this.finish(code, signal))
    this.setTimeout(15_000, '编辑器运行超过 15 秒')
  }

  setTimeout(ms, reason) {
    clearTimeout(this.timer)
    this.timer = setTimeout(() => this.stop(reason), ms).unref()
  }

  appendOutput(text) {
    this.stdout = (this.stdout + text).slice(-outputLimit)
  }

  readOutput(text) {
    this.pending += text
    let index
    while ((index = this.pending.indexOf(this.marker)) >= 0) {
      this.appendOutput(this.pending.slice(0, index))
      this.pending = this.pending.slice(index + this.marker.length)
      if (!this.error && !this.inputEnded) {
        this.input = ++this.sequence
        this.setTimeout(inputLease, '等待输入超时')
        this.publish()
      }
    }
    // 保留可能跨数据块的标记，不影响已经读到的提示文字。
    const end = this.pending.length - this.marker.length + 1
    if (end > 0) {
      this.appendOutput(this.pending.slice(0, end))
      this.pending = this.pending.slice(end)
    }
  }

  snapshot() {
    if (this.result) return this.result
    if (this.input === null) return null
    return { ...this.details, ok: true, session: this.id, input: this.input, output: this.stdout + this.stderr }
  }

  wait() {
    return this.snapshot() ?? new Promise((resolve) => this.waiters.push(resolve))
  }

  publish() {
    const snapshot = this.snapshot()
    for (const resolve of this.waiters.splice(0)) resolve(snapshot)
  }

  sendInput(input, text, endInput) {
    if (this.result) return this.result
    if (this.input !== input) {
      const error = new Error('程序没有在等待这次输入。')
      error.status = 409
      throw error
    }
    this.input = null
    this.setTimeout(15_000, '编辑器运行超过 15 秒')
    if (endInput) {
      this.inputEnded = true
      this.child.stdin.end()
    } else {
      this.child.stdin.write(text + '\n')
    }
    return this.wait()
  }

  stop(reason) {
    if (this.result || this.stopping) return
    this.stopping = true
    this.error ??= reason
    this.input = null
    this.child.kill()
    this.child.stdin.destroy()
    this.child.stdout.destroy()
    this.child.stderr.destroy()
  }

  finish(code, signal) {
    clearTimeout(this.timer)
    this.removeExecutable()
    this.appendOutput(this.pending)
    const error = this.error ?? (code === 0 ? '' : '程序退出码：' + (code ?? signal))
    this.result = { ...this.details, ok: !error, output: this.stdout + this.stderr, error }
    this.input = null
    this.publish()
    if (this.sequence > 0) {
      // 浏览器可能已经显示输入框，需要能取回程序的最终结果。
      setTimeout(() => runs.delete(this.id), inputLease).unref()
    } else {
      runs.delete(this.id)
    }
  }

  removeExecutable() {
    try { rmSync(this.executable, { force: true }) } catch (error) {
      console.error('清理编辑器运行文件失败：' + error.message)
    }
  }
}

export function startEditorRun(exePath, cwd, details) {
  const run = new EditorRun(exePath, cwd, details)
  runs.set(run.id, run)
  return run
}

export function getEditorRun(id) {
  return runs.get(id)
}

export function closeEditorRuns() {
  const pending = []
  for (const run of runs.values()) {
    run.stop('编辑器已关闭')
    pending.push(run.wait())
  }
  return Promise.all(pending)
}
