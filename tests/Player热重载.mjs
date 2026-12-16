// 真实 Windows 编译管道和 CoreCLR ALC。Unity 生命周期由测试宿主调用，不需要安装 Editor。
import assert from 'node:assert/strict'
import { cpSync, copyFileSync, mkdirSync, mkdtempSync, readdirSync, renameSync, writeFileSync } from 'node:fs'
import { setTimeout as delay } from 'node:timers/promises'
import { rm } from 'node:fs/promises'
import { execFileSync, spawnSync } from 'node:child_process'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { fileURLToPath } from 'node:url'

if (process.platform !== 'win32' || process.arch !== 'x64') throw new Error('Player 编译器回归需要 Windows x64')
const root = fileURLToPath(new URL('../', import.meta.url))
const work = mkdtempSync(join(tmpdir(), 'Csay Player 回归-'))
try {
  const compiler = join(work, 'CsayCompiler')
  mkdirSync(compiler)
  copyFileSync(process.execPath, join(compiler, 'node.exe'))
  copyFileSync(join(root, 'package.json'), join(compiler, 'package.json'))
  cpSync(join(root, 'src'), join(compiler, 'src'), { recursive: true })
  cpSync(join(root, 'editors/Unity/UPM~/Runtime'), join(work, 'Runtime'), { recursive: true })
  cpSync(join(root, 'tests/Player~'), join(work, 'Host'), { recursive: true })
  execFileSync(process.execPath, [join(root, 'src/cli.ts'), 'Host/绑定规则.csay', '--unity-bindings=订单接口.cs'],
    { cwd: work, windowsHide: true, stdio: 'inherit' })
  // 编译检查示例和真实验收探针的接口。独立 Player 才能运行探针。
  execFileSync(process.execPath, [join(compiler, 'src/cli.ts'), join(root, 'examples/Unity/热重载/订单规则.csay'),
    '--unity-bindings=验收订单接口.cs'], { cwd: work, windowsHide: true, stdio: 'inherit' })
  copyFileSync(join(root, 'tools/UnityPlayer验证/CsayPlayer验证探针.cs'), join(work, 'Probe.cs'))
  copyFileSync(join(root, 'tools/UnityPlayer验证/组件.csay'), join(work, '组件.csay'))
  copyFileSync(join(root, 'examples/Unity/热重载/点击挂载示例.cs'), join(work, 'Example.cs'))
  copyFileSync(join(root, 'examples/Unity/热重载/Player组件热重载示例.cs'), join(work, 'HostExample.cs'))
  copyFileSync(join(root, 'examples/Unity/热重载/订单热重载示例.cs'), join(work, 'OrderExample.cs'))
  writeFileSync(join(work, 'Host', 'UnityEngine.CoreModule.csproj'), `<Project Sdk="Microsoft.NET.Sdk">
    <PropertyGroup>
      <TargetFramework>net9.0</TargetFramework>
      <EnableDefaultCompileItems>false</EnableDefaultCompileItems>
      <NuGetAudit>false</NuGetAudit>
    </PropertyGroup>
    <ItemGroup><Compile Include="UnityStubs.cs" /></ItemGroup>
  </Project>`)
  // 编译不同平台条件分支，同时限制到 Unity 工程常用的 .NET Standard 2.1 API。
  for (const [profile, symbols] of [
    ['Legacy', 'UNITY_2021_3_OR_NEWER'],
    ['Aot', 'UNITY_7000_0_OR_NEWER;ENABLE_IL2CPP'],
    ['CoreClr', 'UNITY_7000_0_OR_NEWER;ENABLE_CORECLR'],
  ]) {
    const dir = join(work, profile)
    mkdirSync(dir)
    writeFileSync(join(dir, 'Profile.csproj'), `<Project Sdk="Microsoft.NET.Sdk">
      <PropertyGroup>
        <TargetFramework>netstandard2.1</TargetFramework>
        <LangVersion>8.0</LangVersion>
        <DefineConstants>${symbols}</DefineConstants>
        <NuGetAudit>false</NuGetAudit>
      </PropertyGroup>
      <ItemGroup><Compile Include="../Runtime/*.cs;../Host/UnityStubs.cs;../*Example.cs;../*订单接口.cs" /></ItemGroup>
    </Project>`)
    const check = spawnSync('dotnet', ['build', 'Profile.csproj', '--nologo', '-v:q'], {
      cwd: dir, stdio: 'inherit', windowsHide: true, timeout: 60000,
    })
    if (check.error) throw check.error
    if (check.status !== 0) throw new Error(profile + ' 运行时 API 检查失败')
    console.log(profile + ' .NET Standard 2.1 条件编译通过')
  }
  const project = join(work, 'Player.csproj')
  writeFileSync(project, `<Project Sdk="Microsoft.NET.Sdk">
    <PropertyGroup>
      <TargetFramework>net9.0</TargetFramework>
      <LangVersion>8.0</LangVersion>
      <OutputType>Exe</OutputType>
      <EnableDefaultCompileItems>false</EnableDefaultCompileItems>
      <DefineConstants>UNITY_7000_0_OR_NEWER;ENABLE_CORECLR</DefineConstants>
      <NuGetAudit>false</NuGetAudit>
    </PropertyGroup>
    <ItemGroup>
      <Compile Include="Runtime/*.cs;Host/Program.cs;Probe.cs;*Example.cs;*订单接口.cs" />
      <ProjectReference Include="Host/UnityEngine.CoreModule.csproj" />
    </ItemGroup>
  </Project>`)
  const env = { ...process.env }
  if (process.argv.some(arg => ['--bytecode', '--bindings', '--state', '--host-waits'].includes(arg))) env.DOTNET_TieredCompilation = '0'
  const run = ['run', '--project', project, '-c', 'Release', '--']
  let command = 'dotnet'
  if (process.argv.includes('--portable')) {
    const options = { cwd: work, stdio: 'inherit', windowsHide: true, timeout: 90000 }
    execFileSync('dotnet', ['build', project, '-c', 'Release', '--nologo', '-v:q'], options)
    const output = join(work, 'bin', 'Release', 'net9.0')
    const build = join(work, '构建 暂存')
    const managed = join(build, '游戏 1_Data', 'Managed')
    mkdirSync(managed, { recursive: true })
    copyFileSync(join(output, 'UnityEngine.CoreModule.dll'), join(managed, 'UnityEngine.CoreModule.dll'))
    const toolchain = join(build, 'Toolchain~')
    renameSync(compiler, toolchain)
    for (const name of ['LICENSE.md', 'Third Party Notices.md']) writeFileSync(join(toolchain, name), 'fixture')
    copyFileSync(join(root, 'editors/Unity/UPM~/Editor/CsayPlayerCompilerBuild.cs'), join(build, 'CompilerBuild.cs'))
    writeFileSync(join(build, 'Build.csproj'), `<Project Sdk="Microsoft.NET.Sdk">
      <PropertyGroup>
        <TargetFramework>net9.0</TargetFramework><LangVersion>8.0</LangVersion><OutputType>Exe</OutputType>
        <EnableDefaultCompileItems>false</EnableDefaultCompileItems><NuGetAudit>false</NuGetAudit>
        <DefineConstants>UNITY_EDITOR;UNITY_7000_0_OR_NEWER</DefineConstants>
      </PropertyGroup>
      <ItemGroup><Compile Include="CompilerBuild.cs;../Host/BuildHost.cs" /></ItemGroup>
    </Project>`)
    execFileSync('dotnet', ['run', '--project', 'Build.csproj', '-c', 'Release'], { ...options, cwd: build })
    renameSync(join(build, 'CsayCompiler'), compiler)
    const portable = join(compiler, 'Roslyn')
    command = join(portable, 'dotnet.exe')
    run.splice(0, run.length, '--roll-forward', 'Major', join(output, 'Player.dll'))
    for (const key of Object.keys(env)) if (/^(path|dotnet_root.*|dotnet_host_path)$/i.test(key)) delete env[key]
    env.PATH = join(process.env.SystemRoot, 'System32')
    env.DOTNET_MULTILEVEL_LOOKUP = '0'
    assert.equal(spawnSync('dotnet', ['--list-sdks'], { cwd: work, env, windowsHide: true }).error?.code, 'ENOENT')
    assert.equal(execFileSync(command, ['--list-sdks'], { cwd: work, env, encoding: 'utf8', windowsHide: true }).trim(), '')
    console.log('随包宿主迁移后，系统路径不可用且随包 SDK 列表为空')
  }
  const shutdown = process.argv.includes('--shutdown')
  if (shutdown) {
    // 仅跟踪这个隔离目录下启动的编译器。退出时保留标记，用于核对每次重启的进程。
    writeFileSync(join(compiler, 'worker.cjs'), `
      const fs = require('node:fs')
      const file = __dirname + '/' + process.pid + '-' + process.hrtime.bigint()
      fs.writeFileSync(file + '.active', '')
      process.once('exit', () => fs.renameSync(file + '.active', file + '.ended'))
    `)
    env.NODE_OPTIONS = '--require=./worker.cjs'
  }
  const result = spawnSync(command, [...run, join(root, 'examples/Unity/热重载'), ...process.argv.slice(2)], {
    cwd: work, stdio: 'inherit', windowsHide: true, timeout: 180000,
    env,
  })
  if (result.error) throw result.error
  process.exitCode = result.status ?? 1
  if (shutdown && result.status === 0) {
    const active = () => readdirSync(compiler).filter(name => name.endsWith('.active'))
    const scratch = () => readdirSync(join(work, '编译重启')).filter(name => name.startsWith('csay-roslyn-'))
    const until = Date.now() + 10000
    while ((active().length || scratch().length) && Date.now() < until) await delay(25)
    assert.deepEqual(active(), [], 'Player 退出后仍有常驻编译器')
    assert.deepEqual(scratch(), [], 'Player 退出后仍有 Roslyn 临时目录')
    assert.equal(readdirSync(compiler).filter(name => name.endsWith('.ended')).length, 7)
    console.log('七次启动的编译器均已退出，直接退出游戏后无残留宿主目录')
  }
} finally {
  await rm(work, { force: true, recursive: true, maxRetries: 8, retryDelay: 150 })
}
