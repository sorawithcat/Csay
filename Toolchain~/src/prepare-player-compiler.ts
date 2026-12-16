// 在构建机生成独立的 C# 编译宿主。仅由 Windows Player 构建步骤在暂存目录中调用。
import { execFileSync } from 'node:child_process'
import { copyFileSync, mkdirSync, mkdtempSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { basename, dirname, join, resolve } from 'node:path'
import { tmpdir } from 'node:os'
import { frameworkReferences, MissingRoslynSdk, prepareRoslynHost, RoslynHost } from './roslyn-host.ts'

async function stage(folder: string, target: string, core: string) {
  if (process.platform !== 'win32' || process.arch !== 'x64') throw new Error('随包编译器需要 Windows x64 构建机。')
  if (!statSync(core, { throwIfNoEntry: false })?.isFile() || basename(core) !== 'UnityEngine.CoreModule.dll')
    throw new Error('缺少 Player 的 UnityEngine.CoreModule.dll。')
  const { packs, roslyn, major } = await prepareRoslynHost(folder)
  const root = dirname(packs)
  const newest = (path: string) => readdirSync(path).filter(name => /^\d+\.\d+\.\d+$/.test(name))
    .sort((a, b) => b.localeCompare(a, 'en', { numeric: true }))
  const shared = join('shared', 'Microsoft.NETCore.App')
  const fxr = join('host', 'fxr')
  const runtime = newest(join(root, shared)).find(name => name.startsWith(major + '.'))
  const resolver = newest(join(root, fxr))[0]
  if (!runtime || !resolver) throw new Error(`构建机缺少 .NET ${major} x64 运行时。`)
  mkdirSync(target)
  let bytes = 0
  function copy(file: string, relative = basename(file)) {
    const output = join(target, relative)
    mkdirSync(dirname(output), { recursive: true })
    copyFileSync(file, output)
    bytes += statSync(output).size
  }
  for (const file of ['dotnet.exe', 'LICENSE.txt', 'ThirdPartyNotices.txt']) copy(join(root, file))
  const host = join(fxr, resolver, 'hostfxr.dll')
  copy(join(root, host), host)
  for (const file of readdirSync(join(root, shared, runtime))) {
    if (!/\.(dll|json)$/i.test(file)) continue
    const relative = join(shared, runtime, file)
    copy(join(root, relative), relative)
  }
  for (const file of ['Microsoft.CodeAnalysis.dll', 'Microsoft.CodeAnalysis.CSharp.dll']) copy(join(roslyn, file))
  copy(join(folder, 'Host.dll'))
  writeFileSync(join(target, 'Host.runtimeconfig.json'), JSON.stringify({ runtimeOptions: {
    tfm: 'net' + major + '.0', framework: { name: 'Microsoft.NETCore.App', version: runtime },
  } }))
  const framework = execFileSync(join(target, 'dotnet.exe'), [join(target, 'Host.dll'), '--framework', core],
    { cwd: target, windowsHide: true, encoding: 'utf8', timeout: 30000 }).trim()
  if (!/^net(?:standard2\.1|\d+\.0)$/.test(framework)) throw new Error('无法确定 Player 的 .NET 版本。')
  for (const name of new Set(['netstandard2.1', framework])) {
    for (const file of frameworkReferences(packs, name)) copy(file, join('ref', name, basename(file)))
  }
  // 发布前走一次实际的标准输入输出协议，避免仅凭文件存在判定可以分发。
  const compiler = new RoslynHost(target)
  try {
    await compiler.compile('public class Rule { public int Value() => 1; }')
    await compiler.compile('public class Probe : UnityEngine.MonoBehaviour {}', { framework, files: [core], version: core })
  } finally {
    await compiler.stop()
  }
  console.log(`已携带 C# 编译器（${framework}，约 ${(bytes / 1048576).toFixed(1)} MiB），设计机无需安装 .NET SDK。`)
}

if (process.argv.length !== 4) throw new Error('需要指定新的编译器目录和 Player 的 UnityEngine.CoreModule.dll。')
const scratch = mkdtempSync(join(tmpdir(), 'csay-player-host-'))
try {
  await stage(scratch, resolve(process.argv[2]), resolve(process.argv[3]))
} catch (error) {
  const failure = error as NodeJS.ErrnoException & { stdout?: string; stderr?: string }
  console.error(failure.stdout?.trim() || failure.stderr?.trim() || failure.message)
  // 只有构建机缺少 SDK 时沿用原来的精简模式。引用不匹配和编译错误必须中止构建。
  process.exitCode = error instanceof MissingRoslynSdk ? 2 : 1
} finally {
  rmSync(scratch, { recursive: true, force: true, maxRetries: 5 })
}
