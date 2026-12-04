// 用 .NET SDK 逐个运行 tests/*.csay 的 C# 生成结果。
// 仅作为 C# 后端的独立回归入口，不参与 npm run release。
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { basename, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('..', import.meta.url))
const testsDir = join(root, 'tests')
const outDir = join(root, 'build', '_csharp_tests')
const codegenDir = join(root, 'build')

rmSync(outDir, { recursive: true, force: true })
mkdirSync(outDir, { recursive: true })
writeFileSync(join(outDir, 'Test.csproj'), `\
<Project Sdk="Microsoft.NET.Sdk">
  <PropertyGroup>
    <OutputType>Exe</OutputType>
    <TargetFramework>net9.0</TargetFramework>
    <Nullable>disable</Nullable>
    <ImplicitUsings>disable</ImplicitUsings>
    <AssemblyName>CsayTest</AssemblyName>
    <RootNamespace>CsayTest</RootNamespace>
    <InvariantGlobalization>false</InvariantGlobalization>
  </PropertyGroup>
</Project>
`)
execFileSync('dotnet', ['restore', outDir], { stdio: 'ignore' })

const files = readdirSync(testsDir).filter((f) => f.endsWith('.csay')).sort()
const skipped = []
const failed = []
let ran = 0

for (const file of files) {
  const source = readFileSync(join(testsDir, file), 'utf8')
  const name = basename(file, '.csay')
  try {
    execFileSync(process.execPath, ['src/cli.ts', join('tests', file), '--csharp'], {
      cwd: root, stdio: 'ignore',
    })
  } catch {
    failed.push(`${file}（生成失败）`)
    continue
  }
  const codePath = join(codegenDir, name + '.cs')
  if (!existsSync(codePath)) {
    failed.push(`${file}（没有生成 ${name}.cs）`)
    continue
  }
  const code = readFileSync(codePath, 'utf8')
  if (!/public\s+static\s+void\s+Main\s*\(/.test(code)) {
    skipped.push(file + '（无 Main）')
    continue
  }
  writeFileSync(join(outDir, 'Program.cs'), code)
  try {
    execFileSync('dotnet', ['run', '--project', outDir, '--no-restore'], {
      cwd: root, stdio: 'pipe', timeout: 120000,
    })
    ran++
    process.stdout.write('通过  ' + file + '\n')
  } catch (e) {
    const text = String(e.stdout || '') + String(e.stderr || '')
    failed.push(file + '\n' + text.split(/\r?\n/).filter((l) => l.trim()).slice(-12).join('\n'))
  }
}

console.log(`\nC# 测试完成：${ran} 通过，${failed.length} 失败，${skipped.length} 跳过`)
if (skipped.length) console.log('跳过：' + skipped.join('、'))
if (failed.length) {
  console.error('失败：')
  for (const item of failed) console.error('  ' + item)
  process.exitCode = 1
}
