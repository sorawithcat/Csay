// Csay 命令行入口。
//   csay a.csay          编译并运行（源码没改就跳过编译）
//   csay a.csay --build  只编译
//   csay a.csay --check  只做语法、名字、成员、参数和类型检查
//   csay a.csay --rebuild 强制重新编译
//   csay a.csay --format  按规范格式重写源文件
//   csay --project 目录  读取 项目.csayproj 的入口并编译
//   --debug  生成 #line 源码映射，并让 C 编译器带调试信息
//   --tokens  列出词法单元
//   --print   解析后把语法树还原成规范源码
//   --csharp  生成 C# 源码
//   --unity   生成 Unity MonoBehaviour 脚本

import { readFileSync, writeFileSync, mkdirSync, existsSync, statSync, readdirSync, rmSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { resolve, basename, join, relative, dirname, isAbsolute } from 'node:path'
import { fileURLToPath } from 'node:url'
import { formatAll } from './diag.ts'
import { findCompiler, compile } from './compiler.ts'
import { compileNativeBuild, nativeBuildCache, readNativeBuild, recordNativeInput, type NativeBuildCache } from './native-cache.ts'
import { cleanFileName, projectRelativePath } from './project-paths.ts'
import type { CompilationUnit } from './ast.ts'
import type { Token } from './token.ts'

const ROOT = fileURLToPath(new URL('..', import.meta.url))
const VERSION = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')).version as string

interface TestOutput {
  stdout: string[]
  stderr: string[]
  log(message: string): void
  error(message: string): void
}

interface BuildContext {
  directory: string
  stack: string[]
  env: NodeJS.ProcessEnv
  output?: TestOutput
}

function describe(t: Token): string {
  if (t.kind === 'eof') return '<文件结束>'
  if (t.kind === 'string') {
    const segs = t.segments ?? []
    const body = segs
      .map((s) => (s.kind === 'text' ? s.text : `{${s.tokens.map((x) => x.text).join(' ')}}`))
      .join('')
    return (t.interpolated ? '$"' : '"') + body + '"'
  }
  return t.text
}

function collectTests(dir: string, out: string[]): void {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name)
    if (entry.isDirectory()) collectTests(full, out)
    else if (entry.isFile() && /\.csay$/i.test(full)) out.push(full)
  }
}

async function runTests(target: string, context: BuildContext): Promise<number> {
  if (!existsSync(target)) {
    console.log(`找不到测试路径：${target}`)
    return 2
  }
  const tests: string[] = []
  if (statSync(target).isDirectory()) collectTests(target, tests)
  else tests.push(target)
  tests.sort()

  if (tests.length === 0) {
    console.log('没有找到 .csay 测试文件')
    return 1
  }

  const failures: string[] = []
  const env = { ...context.env, CSAY_NO_PAUSE: '1' }
  for (const test of tests) {
    const name = relative(process.cwd(), test) || test
    const stdout: string[] = []
    const stderr: string[] = []
    const output: TestOutput = {
      stdout, stderr,
      log: message => stdout.push(message + '\n'),
      error: message => stderr.push(message + '\n'),
    }
    let status = 1
    try {
      status = await main([process.execPath, fileURLToPath(import.meta.url), test, '--fast', '--rebuild'], { ...context, env, output })
    } catch (error) {
      output.error(error instanceof Error ? error.stack ?? error.message : String(error))
    }
    if (status === 0) {
      console.log(`通过  ${name}`)
    } else {
      console.log(`失败  ${name}`)
      failures.push(`--- ${name} ---\n${stdout.join('')}${stderr.join('')}`)
    }
  }

  console.log('')
  console.log(`测试完成：${tests.length - failures.length} 通过，${failures.length} 失败`)
  if (failures.length > 0) {
    console.log('')
    for (const failure of failures) console.log(failure)
    return 1
  }
  return 0
}

async function compileProjectTarget(
  dir: string,
  target: { name: string; entry: string; output: string },
  flags: string[],
  context: BuildContext,
): Promise<number> {
  const path = resolve(dir, target.entry)
  const cache = flags.includes('--print') || flags.includes('--tokens')
    ? undefined : prepareNativeCache(context, path, flags, target.output)
  const cached = cache && !flags.includes('--rebuild') ? readNativeBuild(cache) : undefined
  if (cache && cached !== undefined) {
    printChecks(cached)
    return reuseExecutable(cache.exePath, cache.compiler.name, false)
  }
  let src: string
  try {
    if (cache) recordNativeInput(cache, path)
    src = readFileSync(path, 'utf8')
  } catch {
    console.log(`读不到文件：${path}`)
    return 2
  }
  if (flags.includes('--format')) {
    const [{ parse }, { printUnit }] = await Promise.all([import('./parser.ts'), import('./printer.ts')])
    const formatted = parse(src)
    if (formatted.diags.some((d) => d.severity === 'error')) {
      console.log('')
      console.log(formatAll(formatted.diags, src))
      return 1
    }
    writeFileSync(path, printUnit(formatted.unit).trimEnd() + '\n', 'utf8')
    console.log(`已格式化：${path}`)
    return 0
  }
  const { loadProgramSource } = await import('./loader.ts')
  const loaded = loadProgramSource(path, src, {
    unity: flags.includes('--unity'),
    beforeRead: cache ? (file) => { if (file !== path) recordNativeInput(cache, file) } : undefined,
  })
  const all = loaded.diags
  let diagnostics: string | null = null
  if (all.length > 0) {
    const sourceFor = (name: string): string => {
      const dep = existsSync(name) ? name : loaded.files.find((f) => basename(f) === name)
      return dep === undefined || dep === path ? src : readFileSync(dep, 'utf8')
    }
    diagnostics = formatAll(all, src, sourceFor)
  }
  printChecks(diagnostics)
  if (flags.includes('--print')) {
    const { printUnit } = await import('./printer.ts')
    console.log('')
    console.log('---- 语法树还原 ----')
    console.log(printUnit(loaded.unit))
  }
  if (flags.includes('--tokens')) {
    const { tokenize } = await import('./lexer.ts')
    const real = tokenize(src).tokens.filter((t) => t.kind !== 'eof')
    console.log('')
    console.log(`Token 共 ${real.length} 个：`)
    for (const t of real) console.log(`  ${`${t.line}:${t.col}`.padEnd(7)}${t.kind.padEnd(9)}${describe(t)}`)
  }
  if (all.some((d) => d.severity === 'error')) return 1
  if (flags.includes('--check') || flags.includes('--print') || flags.includes('--tokens')) return 0
  return build(context, loaded.unit, path, false, flags, loaded.files, { cache, diagnostics }, target.output, context.directory)
}

async function copyProjectResources(dir: string, resources: string[], buildDir: string, rebuild: boolean): Promise<boolean> {
  for (const rel of resources) {
    if (!existsSync(resolve(dir, rel))) {
      console.log(`项目资源不存在：${rel}`)
      return false
    }
  }
  try {
    const { syncProjectResources } = await import('./project-resources.ts')
    syncProjectResources(dir, resources, buildDir, rebuild)
    return true
  } catch (error) {
    console.error('项目资源同步失败：' + (error instanceof Error ? error.message : String(error)))
    return false
  }
}

function runProjectHook(command: string, dir: string, label: string, env: NodeJS.ProcessEnv): boolean {
  console.log('')
  console.log(`${label}：${command}`)
  const r = spawnSync(command, { cwd: dir, shell: true, stdio: 'inherit', env: { ...env, CSAY_NO_PAUSE: '1' } })
  if (r.error !== undefined) {
    console.log(`${label}无法启动：${r.error.message}`)
    return false
  }
  if (r.status !== 0) {
    console.log(`${label}失败，退出码：${r.status ?? '未知'}`)
    return false
  }
  return true
}

/** 依赖项目先按顺序构建或检查；每个依赖使用独立 build 目录，避免输出名冲突。 */
async function runDependencyProjects(dir: string, dependencies: string[], flags: string[], context: BuildContext): Promise<boolean> {
  if (dependencies.length === 0) return true
  if (context.stack.includes(dir)) {
    console.log(`项目依赖出现循环：${dir}`)
    return false
  }
  const stack = [...context.stack, dir]
  const failure = await buildDependencies(dir, dependencies, flags, {
    ...context, stack, env: { ...context.env, CSAY_PROJECT_STACK: stack.join(';') },
  })
  return failure === undefined
}

async function buildDependencies(dir: string, dependencies: string[], flags: string[], context: BuildContext): Promise<string | undefined> {
  for (const [index, dep] of dependencies.entries()) {
    if (dep === dir || context.stack.includes(dep)) {
      console.log(`项目依赖出现循环：${dep}`)
      return dep
    }
    const key = `${index + 1}-${basename(dep) || 'project'}`
    const depBuild = join(context.directory, 'deps', key)
    console.log('')
    console.log(`依赖项目：${dep}`)
    const child: BuildContext = {
      directory: depBuild,
      stack: context.stack,
      env: { ...context.env, CSAY_NO_PAUSE: '1', CSAY_BUILD_DIR: depBuild },
    }
    try {
      const status = await main([process.execPath, process.argv[1], '--project', dep, ...flags], child)
      if (status === 0) continue
      console.log(`依赖项目失败，退出码：${status}`)
      return dep
    } catch (error) {
      console.error('依赖项目失败：', error)
      return dep
    }
  }
  return undefined
}

async function buildEditorDependencyBatch(manifest: string, context: BuildContext): Promise<number> {
  const input = JSON.parse(readFileSync(manifest, 'utf8')) as { dir?: unknown; dependencies?: unknown }
  if (typeof input?.dir !== 'string' || !isAbsolute(input.dir) || !Array.isArray(input.dependencies) ||
      !input.dependencies.every(path => typeof path === 'string' && isAbsolute(path))) {
    throw new Error('编辑器依赖清单无效。')
  }
  const failure = await buildDependencies(resolve(input.dir), input.dependencies.map(path => resolve(path)), ['--build'], context)
  if (failure === undefined) return 0
  writeFileSync(manifest + '.failure', failure, 'utf8')
  return 1
}

async function main(argv: string[], context: BuildContext): Promise<number> {
  const args = argv.slice(2)
  const separator = args.indexOf('--')
  const forwardedArgs = separator < 0 ? [] : args.splice(separator).slice(1)
  const flags = args.filter((a) => a.startsWith('--'))
  const [entry, ...positionalArgs] = args.filter((a) => !a.startsWith('--'))
  let file: string | undefined = entry
  const programArgs = [...positionalArgs, ...forwardedArgs]
  const testMode = flags.includes('--test')
  const projectMode = flags.includes('--project')
  if (projectMode && !context.env.CSAY_BUILD_DIR) {
    context = { ...context, directory: resolve(file ?? '.', 'build') }
  }
  const buildDir = context.directory
  let outputName: string | undefined
  let projectAfterBuild: (() => boolean) | undefined
  let runCwd: string | undefined

  if (flags.includes('--version')) {
    console.log(`Csay ${VERSION}`)
    return 0
  }

  if (file === undefined && !testMode && !projectMode) {
    console.log(`用法：csay <文件.csay> [选项] [-- 程序参数...]
       csay --test [目录]
       csay --project [目录]

  （不带选项）  编译并运行
  --version    显示版本号
  --lsp        通过标准输入输出启动编辑器语言服务
  --build      只编译成 exe，不运行
  --check      只做语法、名字、成员、参数和类型检查
  --test       运行 tests 目录（或指定目录）里的所有 .csay 测试
  --project    读取项目目录里的 项目.csayproj，先构建依赖项目，再按 entry 或 targets 编译
  --format     按规范格式重写源文件
  --debug      生成 #line 源码映射，并让 C 编译器带调试信息
  --debugger   生成调试器行钩子，供 DAP 适配器使用（需配合 --build）
  --fast       用 TCC 编译（快 10 倍，不优化）
  --print      把语法树还原成规范源码
  --tokens     列出所有词法单元
  --csharp     生成 C# 源码到 build/<名>.cs，不编译
  --unity-hot=<目标文件> 按扩展名生成 Unity Player 热重载字节码或 DLL，可加 --watch
  --unity      生成 Unity MonoBehaviour 脚本，不编译`)
    return 2
  }

  const hotMode = flags.filter(flag => /^--unity-hot(?:-dll)?(?:=|$)/.test(flag))
  if (hotMode.length > 0 || flags.includes('--watch')) {
    const option = /^(--unity-hot(?:-dll)?)=(.+)$/.exec(hotMode[0] ?? '')
    if (!file || hotMode.length !== 1 || !option || programArgs.length > 0 ||
        flags.some(flag => flag !== hotMode[0] && flag !== '--watch')) {
      console.error('用法：csay 文件.csay --unity-hot=目标文件 [--watch]')
      console.error('目标扩展名为 .csaybc.json、.csayhot.dll 或 .csaycomponent.dll。DLL 可追加 .bytes 用于导入。')
      return 2
    }
    const { runHotBuild } = await import('./unity-hot.ts')
    return runHotBuild(file, option[2], flags.includes('--watch'), option[1] === '--unity-hot-dll')
  }

  if (testMode) return runTests(resolve(file ?? 'tests'), context)

  if (projectMode) {
    const dir = resolve(file ?? '.')
    const projectPath = join(dir, '项目.csayproj')
    if (!existsSync(projectPath)) {
      console.log(`项目目录里没有 项目.csayproj：${dir}`)
      return 2
    }
    let project: { entry?: string; output?: string; resources?: string[]; dependencies?: string[]; beforeBuild?: string; afterBuild?: string; targets?: Array<{ name?: string; entry?: string; output?: string }> }
    try {
      project = JSON.parse(readFileSync(projectPath, 'utf8'))
    } catch {
      console.log(`项目文件不是合法 JSON：${projectPath}`)
      return 2
    }
    const dependencies: string[] = []
    if (project.dependencies !== undefined) {
      if (!Array.isArray(project.dependencies)) {
        console.log('项目字段 dependencies 必须是路径数组')
        return 2
      }
      for (const raw of project.dependencies) {
        const rel = String(raw ?? '').trim().replace(/\\/g, '/')
        if (!rel) continue
        const dep = resolve(dir, rel)
        if (dep === dir) {
          console.log('项目不能依赖自己')
          return 2
        }
        if (!existsSync(join(dep, '项目.csayproj'))) {
          console.log(`依赖项目不存在或没有 项目.csayproj：${rel}`)
          return 2
        }
        dependencies.push(dep)
      }
    }

    const resources: string[] = []
    if (project.resources !== undefined) {
      if (!Array.isArray(project.resources)) {
        console.log('项目字段 resources 必须是路径数组')
        return 2
      }
      for (const raw of project.resources) {
        const rel = String(raw ?? '').trim().replace(/\\/g, '/').replace(/^\/+/, '')
        if (!rel || rel === '.' || rel === 'build' || rel.startsWith('build/')) {
          console.log(`项目资源路径不合法：${String(raw ?? '')}`)
          return 2
        }
        if (rel.startsWith('..') || rel.includes(':')) {
          console.log(`项目资源必须位于项目目录内：${rel}`)
          return 2
        }
        const normalized = relative(dir, resolve(dir, rel)).replace(/\\/g, '/')
        if (!normalized || normalized === '..' || normalized.startsWith('../') || normalized.includes(':')) {
          console.log(`项目资源必须位于项目目录内：${rel}`)
          return 2
        }
        const outputName = process.platform === 'win32' ? normalized.toLowerCase() : normalized
        if (outputName === 'build' || outputName.startsWith('build/')) {
          console.log(`项目资源路径不合法：${rel}`)
          return 2
        }
        if (!existsSync(resolve(dir, normalized))) {
          console.log(`项目资源不存在：${rel}`)
          return 2
        }
        resources.push(normalized)
      }
    }
    const targets: Array<{ name: string; entry: string; output: string }> = []
    const rawTargets = Array.isArray(project.targets) ? project.targets : []
    const entries = rawTargets.length > 0
      ? rawTargets
      : [{ entry: project.entry, output: project.output }]
    for (const raw of entries) {
      const entryName = String(raw?.entry ?? '').trim()
      if (!entryName) {
        console.log('项目文件没有设置 entry')
        return 2
      }
      const entry = resolve(dir, entryName)
      const rel = projectRelativePath(dir, entry)
      if (!rel) {
        console.log(`项目入口必须位于项目目录内：${entryName}`)
        return 2
      }
      if (!/\.csay$/i.test(entry)) {
        console.log(`项目入口必须是 .csay 文件：${entryName}`)
        return 2
      }
      if (!statSync(entry, { throwIfNoEntry: false })?.isFile()) {
        console.log(`项目入口不存在：${entryName}`)
        return 2
      }
      const requestedOutput = String(raw.output ?? '').trim() || (rawTargets.length === 0 ? basename(dir) : basename(entry).replace(/\.csay$/i, ''))
      const outputName = cleanFileName(requestedOutput)
      if (!outputName) {
        console.log(`项目输出名必须是有效的文件名：${requestedOutput || entryName}`)
        return 2
      }
      targets.push({ name: String(raw.name ?? '').trim() || outputName, entry: rel.replace(/\\/g, '/'), output: outputName })
    }
    const seen = new Set<string>()
    for (const target of targets) {
      const key = process.platform === 'win32' ? target.output.toLowerCase() : target.output
      if (seen.has(key)) {
        console.log(`项目目标输出名重复：${target.output}`)
        return 2
      }
      seen.add(key)
    }
    const copyResources =
      !flags.includes('--check') &&
      !flags.includes('--format') &&
      !flags.includes('--print') &&
      !flags.includes('--tokens')
    const runBuildHooks =
      !flags.includes('--check') &&
      !flags.includes('--format') &&
      !flags.includes('--print') &&
      !flags.includes('--tokens')
    const beforeBuild = typeof project.beforeBuild === 'string' ? project.beforeBuild.trim() : ''
    const afterBuild = typeof project.afterBuild === 'string' ? project.afterBuild.trim() : ''
    const dependencyFlags = flags.includes('--check') ? ['--check'] : ['--build']
    for (const f of ['--fast', '--debug', '--rebuild']) if (flags.includes(f)) dependencyFlags.push(f)
    if (!flags.includes('--format') && !flags.includes('--print') && !flags.includes('--tokens') &&
        !await runDependencyProjects(dir, dependencies, dependencyFlags, context)) return 1
    if (runBuildHooks && beforeBuild !== '' && !runProjectHook(beforeBuild, dir, '构建前命令', context.env)) return 1
    if (copyResources && !await copyProjectResources(dir, resources, buildDir, flags.includes('--rebuild'))) return 2
    if (targets.length > 1) {
      let failed = false
      for (const target of targets) {
        console.log(`\n项目目标：${target.name}（${target.entry} -> ${target.output}）`)
        if (await compileProjectTarget(dir, target, flags, context) !== 0) failed = true
      }
      if (!failed && runBuildHooks && afterBuild !== '' && !runProjectHook(afterBuild, dir, '构建后命令', context.env)) return 1
      return failed ? 1 : 0
    }
    file = resolve(dir, targets[0].entry)
    outputName = targets[0].output
    runCwd = buildDir
    if (runBuildHooks && afterBuild !== '') {
      projectAfterBuild = () => runProjectHook(afterBuild, dir, '构建后命令', context.env)
    }
  }

  if (file === undefined) return 2
  const output = context.output ?? console

  const path = resolve(file)
  const unity = flags.includes('--unity')
  const formatting = flags.includes('--format')
  const cache = prepareNativeCache(context, path, flags, outputName)
  const cached = cache && !flags.some(flag => flag === '--print' || flag === '--tokens' || flag === '--rebuild')
    ? readNativeBuild(cache) : undefined
  if (cache && cached !== undefined) {
    output.log(`文件：${file}`)
    printChecks(cached, output)
    if (projectAfterBuild !== undefined && !projectAfterBuild()) return 1
    return reuseExecutable(cache.exePath, cache.compiler.name, !flags.includes('--build'), programArgs, runCwd, context.output)
  }
  const dependencyFile = unity && !formatting ? process.env.CSAY_UNITY_DEPENDENCY_FILE : undefined
  function inputStamp(file: string) {
    const stat = statSync(file, { bigint: true })
    return { path: file, modified: Number(stat.mtimeNs / 1_000_000n), size: Number(stat.size) }
  }
  let entryInput: ReturnType<typeof inputStamp> | undefined
  let src: string
  try {
    if (cache) recordNativeInput(cache, path)
    if (dependencyFile) entryInput = inputStamp(path)
    src = readFileSync(path, 'utf8')
  } catch {
    output.log(`读不到文件：${path}`)
    return 2
  }

  output.log(`文件：${file}`)

  if (formatting) {
    const [{ parse }, { printUnit }] = await Promise.all([import('./parser.ts'), import('./printer.ts')])
    const formatted = parse(src)
    if (formatted.diags.some((d) => d.severity === 'error')) {
      output.log('')
      output.log(formatAll(formatted.diags, src))
      return 1
    }
    writeFileSync(path, printUnit(formatted.unit).trimEnd() + '\n', 'utf8')
    output.log(`已格式化：${path}`)
    return 0
  }

  const inputs: ReturnType<typeof inputStamp>[] = []
  const { loadProgramSource } = await import('./loader.ts')
  const loaded = loadProgramSource(path, src, {
    unity,
    trackSources: flags.includes('--debugger'),
    beforeRead: entryInput ? (file) => { inputs.push(file === path ? entryInput! : inputStamp(file)) }
      : cache ? (file) => { if (file !== path) recordNativeInput(cache, file) } : undefined,
  })
  const unit = loaded.unit
  const all = loaded.diags

  let diagnostics: string | null = null
  if (all.length > 0) {
    const sourceFor = (name: string): string => {
      const dep = existsSync(name) ? name : loaded.files.find((f) => basename(f) === name)
      return dep === undefined || dep === path ? src : readFileSync(dep, 'utf8')
    }
    const displayed = dependencyFile ? all.map((d) => ({ ...d, file: d.filePath ?? d.file })) : all
    diagnostics = formatAll(displayed, src, sourceFor)
  }
  printChecks(diagnostics, output)

  if (flags.includes('--print')) {
    const { printUnit } = await import('./printer.ts')
    output.log('')
    output.log('---- 语法树还原 ----')
    output.log(printUnit(unit))
  }

  if (flags.includes('--tokens')) {
    const { tokenize } = await import('./lexer.ts')
    const real = tokenize(src).tokens.filter((t) => t.kind !== 'eof')
    output.log('')
    output.log(`Token 共 ${real.length} 个：`)
    for (const t of real) {
      output.log(`  ${`${t.line}:${t.col}`.padEnd(7)}${t.kind.padEnd(9)}${describe(t)}`)
    }
  }

  if (all.some((d) => d.severity === 'error')) return 1

  // 默认就是「编译并运行」——脚本语言该有的手感：
  //   csay a.csay          编译并运行
  //   csay a.csay --build  只编译
  //   csay a.csay --check  检查语法、名字、成员和参数数量
  if (flags.includes('--check')) return 0

  if (flags.includes('--csharp') || unity) {
    const { generateCSharp, CSharpUnsupported } = await import('./csharp.ts')
    if (!existsSync(buildDir)) mkdirSync(buildDir, { recursive: true })
    const name = outputName ?? (unity ? process.env.CSAY_OUTPUT_NAME?.trim() || undefined : undefined) ?? basename(path).replace(/\.csay$/i, '')
    const outPath = join(buildDir, name + '.cs')
    try {
      if (unity) {
        const { emitUnity, readUnityLayout } = await import('./unity-emit.ts')
        const projectOutput = process.env.CSAY_UNITY_RUNTIME_DIR
        const layout = readUnityLayout(process.env.CSAY_UNITY_LAYOUT)
        const { runtimePath, scripts } = emitUnity(loaded, {
          file: path, name, directory: buildDir,
          runtimeDirectory: projectOutput === undefined ? undefined : resolve(projectOutput),
          sourcePath: process.env.CSAY_UNITY_SOURCE_PATH, layout,
        })
        if (dependencyFile) writeFileSync(dependencyFile, JSON.stringify({ inputs, layout: layout ? 1 : 0 }), 'utf8')
        output.log('')
        output.log(`已生成 Unity 共享运行时：${runtimePath}`)
        output.log(`已生成 Unity C# 源码：${scripts.join('、')}`)
        return 0
      } else {
        writeFileSync(outPath, generateCSharp(unit, { unity: false }), 'utf8')
      }
    } catch (e) {
      if (e instanceof CSharpUnsupported) {
        output.log('')
        output.log(`C# 后端暂时不支持：${e.message}`)
        return 1
      }
      throw e
    }
    output.log('')
    output.log(`已生成 C# 源码：${outPath}`)
    return 0
  }

  return build(context, unit, path, !flags.includes('--build'), flags, loaded.files, { cache, diagnostics }, outputName, runCwd, projectAfterBuild, programArgs)
}

function prepareNativeCache(context: BuildContext, file: string, flags: string[], outputName?: string): NativeBuildCache | undefined {
  if (flags.some(flag => ['--check', '--format', '--unity', '--csharp', '--debug', '--debugger'].includes(flag))) return undefined
  const stem = outputName ?? basename(file).replace(/\.csay$/i, '')
  const exe = join(context.directory, stem + '.exe')
  if (dirname(exe) !== context.directory) return undefined
  try {
    const compiler = findCompiler(undefined, flags.includes('--fast'))
    return nativeBuildCache(ROOT, file, exe, join(context.directory, stem + '.stamp'), compiler)
  } catch {
    return undefined
  }
}

function printChecks(diagnostics: string | null, output: Pick<Console, 'log'> = console): void {
  if (diagnostics === null) output.log('检查通过，没有发现问题。')
  else {
    output.log('')
    output.log(diagnostics)
  }
}

function reuseExecutable(exePath: string, compiler: string, run: boolean, args: string[] = [], cwd?: string, capture?: TestOutput): number {
  const output = capture ?? console
  if (run) {
    output.log(`没改动，直接运行已有程序（${compiler}）`)
    return runExe(exePath, args, cwd, capture)
  }
  output.log(`没改动，直接使用已有程序（${compiler}）`)
  output.log('可执行文件：' + exePath)
  return 0
}

/** exe 比所有源文件新，且编译器和编译选项都没变 */
function isUpToDate(exePath: string, stampPath: string, want: string, sources: string[]): boolean {
  if (!existsSync(exePath) || !existsSync(stampPath)) return false
  if (readFileSync(stampPath, 'utf8') !== want) return false
  const exeTime = statSync(exePath).mtimeMs
  for (const s of sources) {
    const stat = statSync(s, { throwIfNoEntry: false })
    if (!stat || stat.mtimeMs > exeTime) return false
  }
  return true
}

function runExe(exePath: string, args: string[], cwd?: string, capture?: TestOutput): number {
  const output = capture ?? console
  output.log('---- 运行输出 ----')
  const result = spawnSync(exePath, args, {
    cwd,
    encoding: 'utf8',
    stdio: capture ? 'pipe' : 'inherit',
    env: { ...process.env, CSAY_NO_PAUSE: '1' },
  })
  if (capture) {
    capture.stdout.push(result.stdout ?? '')
    capture.stderr.push(result.stderr ?? '')
  }
  if (result.error !== undefined) {
    output.error(`程序无法启动：${result.error.message}`)
  } else if (result.signal !== null) {
    output.error(`程序因信号 ${result.signal} 退出`)
  } else if (result.status !== 0) {
    output.error(`程序退出码：${result.status}`)
  }
  return result.status ?? 1
}

async function build(
  context: BuildContext, unit: CompilationUnit, file: string, run: boolean,
  flags: string[], depFiles: string[], check: { cache?: NativeBuildCache; diagnostics: string | null }, outputName?: string, runCwd?: string,
  afterBuild?: () => boolean, programArgs: string[] = [],
): Promise<number> {
  const buildDir = context.directory
  const output = context.output ?? console
  if (!existsSync(buildDir)) mkdirSync(buildDir, { recursive: true })
  const stem = outputName ?? basename(file).replace(/\.csay$/i, '')
  const cPath = join(buildDir, stem + '.c')
  const exePath = join(buildDir, stem + '.exe')
  const stampPath = join(buildDir, stem + '.stamp')

  let cc
  try {
    cc = check.cache?.compiler ?? findCompiler(undefined, flags.includes('--fast'))
  } catch (e) {
    output.log('')
    output.log((e as Error).message)
    return 1
  }

  if (flags.includes('--debug') || flags.includes('--debugger')) {
    cc = { ...cc, flags: [...cc.flags, '-g'] }
  }

  const stamp = check.cache ? undefined : JSON.stringify({
    entry: file,
    dependencies: depFiles,
    compiler: cc.path,
    flags: cc.flags,
    debugger: flags.includes('--debugger'),
  })

  const sources = depFiles[0] === file ? depFiles : [file, ...depFiles]
  if (!flags.includes('--rebuild') && (check.cache ? readNativeBuild(check.cache) !== undefined
    : stamp !== undefined && isUpToDate(exePath, stampPath, stamp, sources))) {
    if (afterBuild !== undefined && !afterBuild()) return 1
    return reuseExecutable(exePath, cc.name, run, programArgs, runCwd, context.output)
  }

  const { generate, Unsupported } = await import('./codegen.ts')
  let code: string
  try {
    const debugging = flags.includes('--debugger')
    code = generate(unit, file, flags.includes('--debug') || debugging, debugging).code
  } catch (e) {
    if (e instanceof Unsupported) {
      output.log('')
      output.log(`暂时不支持：${e.message}`)
      return 1
    }
    throw e
  }

  rmSync(stampPath, { force: true })
  if (!check.cache) writeFileSync(cPath, code, 'utf8')

  if (!existsSync(cc.path)) {
    if (check.cache) writeFileSync(cPath, code, 'utf8')
    output.log('')
    output.log(`找不到 C 编译器：${cc.path}`)
    output.log('已生成 C 源码，可手动编译：' + cPath)
    return 1
  }

  try {
    if (check.cache) compileNativeBuild(check.cache, cPath, code, sources, check.diagnostics, context.env)
    else compile(cc, cPath, exePath, buildDir, context.env)
  } catch (e) {
    const err = e as { stderr?: string; stdout?: string; message?: string }
    output.log('')
    output.log(`编译 C 失败（${cc.name}）：`)
    output.log(err.stderr ?? err.stdout ?? err.message ?? String(e))
    output.log('生成的 C 源码保留在：' + cPath)
    return 1
  }

  if (stamp !== undefined) writeFileSync(stampPath, stamp, 'utf8')

  output.log('')
  const optNote = cc.optimized ? '（-O2）' : '（未优化）'
  output.log(`已生成：${exePath}  编译器 ${cc.name}${optNote}`)

  if (afterBuild !== undefined && !afterBuild()) return 1
  if (run) return runExe(exePath, programArgs, runCwd, context.output)
  return 0
}

const context: BuildContext = {
  directory: resolve(process.env.CSAY_BUILD_DIR || 'build'),
  stack: (process.env.CSAY_PROJECT_STACK ?? '').split(';').filter(Boolean).map(x => resolve(x)),
  env: process.env,
}

if (process.argv.length === 3 && process.argv[2].startsWith('--editor-dependencies=')) {
  process.exitCode = await buildEditorDependencyBatch(resolve(process.argv[2].slice('--editor-dependencies='.length)), context)
}
else if (process.argv.length === 3 && process.argv[2].startsWith('--unity-batch=')) {
  console.log('CSAY_UNITY_BATCH_1')
  const { generateUnityBatch } = await import('./unity-emit.ts')
  generateUnityBatch(resolve(process.argv[2].slice('--unity-batch='.length)))
}
else if (process.argv.length === 3 && process.argv[2] === '--lsp') await import('../tools/语言服务.mjs')
else process.exitCode = await main(process.argv, context)
