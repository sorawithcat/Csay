import { execFile, spawn, type ChildProcessWithoutNullStreams } from 'node:child_process'
import { copyFileSync, existsSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import { promisify } from 'node:util'

const build = promisify(execFile)
export class MissingRoslynSdk extends Error {}

// execFile 的 AbortError 可能先于子进程退出。等到管道关闭，下一次编译才能复用工作目录。
export async function runDotnet(folder: string, args: string[], signal?: AbortSignal) {
  signal?.throwIfAborted()
  const command = build('dotnet', args, { cwd: folder, windowsHide: true, encoding: 'utf8', signal })
  try {
    return await command
  } catch (error) {
    const child = command.child
    if (signal?.aborted && child.pid && child.exitCode === null && child.signalCode === null)
      await new Promise<void>(resolve => child.once('close', () => resolve()))
    signal?.throwIfAborted()
    throw error
  }
}

// 从本机 SDK 编译一次小型宿主。直接使用 SDK 引用包，跳过还原及 MSBuild 工程求值。
export async function prepareRoslynHost(folder: string, signal?: AbortSignal) {
  const { stdout } = await runDotnet(folder, ['--list-sdks'], signal).catch(error => {
    if (error.code === 'ENOENT') throw new MissingRoslynSdk('生成 DLL 需要安装 .NET 8 或更新版 x64 SDK。', { cause: error })
    throw error
  })
  const sdk = stdout.trim().split(/\r?\n/).reverse().map(line => /^((\d+)\.\S+) \[(.+)\]$/.exec(line))
    .find(info => info && Number(info[2]) >= 8)
  if (!sdk) throw new MissingRoslynSdk('生成 DLL 需要安装 .NET 8 或更新版 x64 SDK。')
  const roslyn = join(sdk[3], sdk[1], 'Roslyn', 'bincore')
  const packs = join(sdk[3], '..', 'packs')
  const refs = frameworkReferences(packs, 'net' + sdk[2] + '.0')
  refs.push(join(roslyn, 'Microsoft.CodeAnalysis.dll'), join(roslyn, 'Microsoft.CodeAnalysis.CSharp.dll'))
  writeFileSync(join(folder, 'Host.rsp'), refs.map(path => '-r:"' + path + '"').join('\n'))
  copyFileSync(new URL('./roslyn-host.cs.txt', import.meta.url), join(folder, 'Host.cs'))
  await runDotnet(folder, [join(roslyn, 'csc.dll'), '-noconfig', '-nostdlib', '-nologo', '-utf8output',
    '-optimize+', '-target:exe', '-out:Host.dll', '@Host.rsp', 'Host.cs'], signal)
  return { roslyn, packs, major: sdk[2] }
}

export function frameworkReferences(packs: string, framework: string): string[] {
  const root = join(packs, framework === 'netstandard2.1' ? 'NETStandard.Library.Ref' : 'Microsoft.NETCore.App.Ref')
  const versions = existsSync(root) ? readdirSync(root).sort((a, b) => b.localeCompare(a, 'en', { numeric: true })) : []
  for (const version of versions) {
    const directory = join(root, version, 'ref', framework)
    if (existsSync(directory)) return readdirSync(directory).filter(f => f.endsWith('.dll')).map(f => join(directory, f))
  }
  throw new Error(`本机 .NET SDK 缺少 ${framework} 引用程序集，请安装对应版本的 SDK。`)
}

export interface UnityReferences {
  framework: string
  files: string[]
  version: string
}

// 每种引用环境独立保留最近的成功结果。按源码和 DLL 的实际大小限制撤销历史。
class CompiledVersions {
  readonly version: string
  private entries = new Map<string, Buffer>()
  private size = 0

  constructor(version: string) { this.version = version }

  get(source: string) {
    const bytes = this.entries.get(source)
    if (bytes) {
      this.entries.delete(source)
      this.entries.set(source, bytes)
    }
    return bytes
  }

  remember(source: string, bytes: Buffer) {
    const cost = source.length * 2 + bytes.length
    const budget = 8 * 1024 * 1024
    if (cost > budget) return
    while (this.entries.size >= 8 || this.size + cost > budget) {
      const [key, value] = this.entries.entries().next().value!
      this.entries.delete(key)
      this.size -= key.length * 2 + value.length
    }
    this.entries.set(source, bytes)
    this.size += cost
  }
}

// 一次会话串行接收请求。取消后仍消费当前响应，绝不把旧 DLL 当作下次的结果。
export class RoslynHost {
  private readonly portable?: string
  private folder?: string
  private child?: ChildProcessWithoutNullStreams
  private pending?: { resolve: (bytes: Buffer) => void; reject: (error: Error) => void }
  private references = new Map<string, string[]>()
  private compiled = new Map<boolean, CompiledVersions>()
  private sdk?: { packs: string; roslyn: string }
  private stopped = false

  constructor(portable?: string) {
    this.portable = portable
  }

  private async start(signal?: AbortSignal) {
    if (this.portable) {
      const dotnet = join(this.portable, 'dotnet.exe')
      const host = join(this.portable, 'Host.dll')
      if (!existsSync(dotnet) || !existsSync(host))
        throw new Error('随游戏携带的 C# 编译器不完整，请恢复 CsayCompiler/Roslyn 目录。')
      return this.launch(dotnet, [host], this.portable)
    }
    const folder = this.folder ??= mkdtempSync(join(tmpdir(), 'csay-roslyn-'))
    if (!this.sdk) {
      try {
        this.sdk = await prepareRoslynHost(folder, signal)
      } catch (cause) {
        signal?.throwIfAborted()
        const error = cause as NodeJS.ErrnoException & { stdout?: string; stderr?: string }
        if (cause instanceof MissingRoslynSdk) throw cause
        throw new Error('启动 C# 编译服务失败：' + (error.stdout?.trim() || error.stderr?.trim() || error.message), { cause })
      }
    }
    signal?.throwIfAborted()
    const { roslyn } = this.sdk
    return this.launch('dotnet', ['exec', '--runtimeconfig', join(roslyn, 'csc.runtimeconfig.json'),
      '--depsfile', join(roslyn, 'csc.deps.json'), join(folder, 'Host.dll')], folder)
  }

  private launch(command: string, args: string[], cwd: string) {
    if (this.stopped) throw new Error('编译服务已关闭。')
    this.compiled.clear()
    const child = this.child = spawn(command, args, { cwd, windowsHide: true })
    let lastError = ''
    child.stderr.setEncoding('utf8')
    child.stderr.on('data', text => { lastError = (lastError + text).slice(-4096) })
    const failed = (error: Error) => {
      if (this.child !== child) return
      this.child = undefined
      this.pending?.reject(error)
      this.pending = undefined
      child.stdin.end()
    }
    child.on('error', failed)
    child.stdin.on('error', failed)
    child.on('close', () => failed(new Error('C# 编译服务已退出。' + lastError)))
    createInterface({ input: child.stdout, crlfDelay: Infinity }).on('line', line => {
      if (child !== this.child || !this.pending) return
      const { resolve, reject } = this.pending
      this.pending = undefined
      if (line.startsWith('ok\t')) resolve(Buffer.from(line.slice(3), 'base64'))
      else if (line.startsWith('error\t')) reject(new Error('生成 Unity 热重载 DLL 失败：\n' + Buffer.from(line.slice(6), 'base64').toString('utf8')))
      else reject(new Error('C# 编译服务响应无效。'))
    })
    return child
  }

  async compile(source: string, environment?: UnityReferences, signal?: AbortSignal) {
    signal?.throwIfAborted()
    const child = this.child ?? await this.start(signal)
    signal?.throwIfAborted()
    const unity = !!environment
    const version = environment?.version ?? ''
    let cache = this.compiled.get(unity)
    let references: string[] | undefined
    if (cache?.version === version) {
      const hit = cache.get(source)
      if (hit) return hit
    } else {
      const framework = environment?.framework ?? 'netstandard2.1'
      references = this.references.get(framework)
      if (!references) {
        if (this.portable) {
          const directory = join(this.portable, 'ref', framework)
          if (!existsSync(directory)) throw new Error(`随游戏携带的编译器缺少 ${framework} 引用，请使用匹配 Player 的 .NET SDK 重新构建。`)
          references = readdirSync(directory).filter(file => file.endsWith('.dll')).map(file => join(directory, file))
        } else references = frameworkReferences(this.sdk!.packs, framework)
        this.references.set(framework, references)
      }
      if (environment) references = references.concat(environment.files)
      cache = new CompiledVersions(version)
    }
    // 失败时仅失效当前环境，下次重新向对应的 Roslyn 实例发送引用。
    this.compiled.delete(unity)
    const bytes = await new Promise<Buffer>((resolve, reject) => {
      this.pending = { resolve, reject }
      child.stdin.write(JSON.stringify({ source, unity, references }) + '\n')
    })
    cache.remember(source, bytes)
    this.compiled.set(unity, cache)
    signal?.throwIfAborted()
    return bytes
  }

  async stop() {
    this.stopped = true
    const child = this.child
    if (child) await new Promise<void>(resolve => {
      child.once('close', () => resolve())
      child.stdin.end()
    })
  }

  dispose() {
    if (this.folder) rmSync(this.folder, { recursive: true, force: true, maxRetries: 3 })
  }
}
