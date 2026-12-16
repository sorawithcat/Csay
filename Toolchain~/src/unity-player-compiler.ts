// Player 独占的标准输入输出管道。每次只处理一个请求，不在本机开放端口。
import { createInterface } from 'node:readline'
import { existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { isAbsolute } from 'node:path'
import { HotCompileSession, runHotBuild } from './unity-hot.ts'

const portable = fileURLToPath(new URL('../Roslyn', import.meta.url))
const session = new HotCompileSession(existsSync(portable) ? portable : undefined)
const input = createInterface({ input: process.stdin, terminal: false, crlfDelay: Infinity })
let current: AbortController | undefined
let approve: ((publish: boolean) => void) | undefined
let closing = false

function cancel(): void {
  current?.abort()
  approve?.(false)
  approve = undefined
}

function close(): void {
  closing = true
  cancel()
  input.close()
  process.stdin.destroy()
}

async function compile(entry: string, target: string): Promise<void> {
  const request = new AbortController()
  current = request
  const messages: string[] = []
  let status = 'error'
  try {
    if (!isAbsolute(entry) || !isAbsolute(target)) throw new Error('Player 编译需要绝对路径。')
    const build = {
      session,
      signal: request.signal,
      reused: false,
      log(message: string) { messages.push(message) },
      confirm() {
        return new Promise<boolean>(resolve => {
          approve = resolve
          process.stdout.write('ready\n')
        })
      },
    }
    if (await runHotBuild(entry, target, false, false, build) === 0)
      status = build.reused ? 'cached' : 'ok'
  } catch (error) {
    messages.push(error instanceof Error ? error.message : String(error))
  } finally {
    current = undefined
    approve = undefined
  }
  if (!closing) {
    const text = request.signal.aborted ? '编译已取消。' : messages.join('\n')
    process.stdout.write(status + '\t' + Buffer.from(text).toString('base64') + '\n')
  }
}

input.on('line', line => {
  if (line.charCodeAt(0) === 0xfeff) line = line.slice(1)
  if (line === 'cancel') return cancel()
  if (line === 'publish' && approve) {
    approve(true)
    approve = undefined
    return
  }
  const [command, entry, target, extra] = line.split('\t')
  if (!current && command === 'build' && entry && target && extra === undefined) {
    void compile(Buffer.from(entry, 'base64').toString('utf8'), Buffer.from(target, 'base64').toString('utf8'))
  } else close()
})
input.on('close', () => {
  session.stop()
  closing = true
  cancel()
})
process.stdout.on('error', close)
process.stdin.on('error', close)
process.once('exit', () => session.dispose())
