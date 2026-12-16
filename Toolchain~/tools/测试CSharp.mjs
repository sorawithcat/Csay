// 用 .NET SDK 逐个运行 tests/*.csay 的 C# 生成结果。
// 仅作为 C# 后端的独立回归入口，不参与 npm run release。
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { basename, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('..', import.meta.url))
const testsDir = join(root, 'tests')
const build = join(root, 'build')
mkdirSync(build, { recursive: true })
const work = mkdtempSync(join(build, 'csharp-tests-'))

try {
  runTests(work)
} finally {
  rmSync(work, { recursive: true, force: true })
}

function runTests(work) {
  const outDir = join(work, 'project')
  const codegenDir = join(work, 'generated')
  const projectFile = join(outDir, 'Test.csproj')
  mkdirSync(outDir, { recursive: true })
  writeFileSync(projectFile, `\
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
  execFileSync('dotnet', ['restore', projectFile], { stdio: 'ignore' })

  const all = readdirSync(testsDir).filter((f) => f.endsWith('.csay')).sort()
  const selected = new Set(process.argv.slice(2))
  for (const file of selected) if (!all.includes(file)) throw new Error(`找不到测试文件 tests/${file}`)
  const files = selected.size ? all.filter(file => selected.has(file)) : all
  const skipped = []
  const failed = []
  let ran = 0

  for (const file of files) {
    const name = basename(file, '.csay')
    try {
      execFileSync(process.execPath, ['src/cli.ts', join('tests', file), '--csharp'], {
        cwd: root, stdio: 'ignore', env: { ...process.env, CSAY_BUILD_DIR: codegenDir },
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
    if (!/public\s+static\s+(?:void|async\s+global::System\.Threading\.Tasks\.Task)\s+Main\s*\(/.test(code)) {
      skipped.push(file + '（无 Main）')
      continue
    }
    writeFileSync(join(outDir, 'Program.cs'), code)
    try {
      execFileSync('dotnet', ['run', '--project', projectFile, '--no-restore'], {
        cwd: root, stdio: 'pipe', timeout: 120000,
      })
      ran++
      process.stdout.write('通过  ' + file + '\n')
    } catch (e) {
      const text = String(e.stdout || '') + String(e.stderr || '') || e.message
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
}
