import { execFileSync, spawnSync } from 'node:child_process'
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { randomUUID } from 'node:crypto'

const root = fileURLToPath(new URL('../', import.meta.url))
const args = process.argv.slice(2)
if (args.includes('--help')) {
  console.log('用法：node tools/验证UnityPlayer热重载.mjs --unity-version=完整版本 --package=Csay离线包.tgz [--prepare-only]')
  console.log('正式验收需要已激活的 Unity 7 Windows Editor、Windows x64 构建模块和 .NET SDK 8 或更新版。可用 UNITY_PATH 指定 Editor。')
  process.exit(0)
}

const version = args.find(arg => arg.startsWith('--unity-version='))?.slice('--unity-version='.length)
const archiveArgument = args.find(arg => arg.startsWith('--package='))?.slice('--package='.length)
if (args.some(arg => arg !== '--prepare-only' && !/^--(?:unity-version|package)=/.test(arg)) ||
    !/^\d+\.\d+\.\d+[abfp]\d+(?:[a-z]\d+)?$/.test(version ?? '') || Number(version.split('.')[0]) < 7000) {
  throw new Error('请用 --unity-version 指定本机 Unity 7 或更新版的完整版本。')
}
if (!archiveArgument) throw new Error('请用 --package 指向包含本次改动的 Csay Unity 离线包。')
const archive = resolve(archiveArgument)
if (!archive.endsWith('.tgz') || !statSync(archive, { throwIfNoEntry: false })?.isFile()) throw new Error('找不到 Unity 离线包。')
if (process.platform !== 'win32') throw new Error('此验收流程使用 Windows x64 Player。')

const possibleEditors = [
  process.env.UNITY_PATH,
  join(process.env.ProgramFiles ?? 'C:\\Program Files', 'Unity', 'Hub', 'Editor', version, 'Editor', 'Unity.exe'),
]
const unity = possibleEditors.find(file => file && statSync(file, { throwIfNoEntry: false })?.isFile())
if (!unity && !args.includes('--prepare-only')) {
  console.error(`未找到 Unity ${version}。可提供已激活的 Unity 7 Editor 路径 UNITY_PATH。`)
  process.exit(2)
}

const reportsRoot = join(root, 'build', 'unity-player-validation')
mkdirSync(reportsRoot, { recursive: true })
const run = mkdtempSync(join(reportsRoot, version + '-'))
const project = join(run, 'Project')
const assets = join(project, 'Assets')
const fixture = join(root, 'tools', 'UnityPlayer验证')
const archived = join(run, 'archive')
for (const dir of [join(assets, 'Editor'), join(project, 'ProjectSettings'), join(project, 'Packages'), archived]) {
  mkdirSync(dir, { recursive: true })
}

const entries = execFileSync('tar.exe', ['-tf', archive], { encoding: 'utf8' }).split(/\r?\n/)
for (const name of ['Runtime/CsayHotBehaviour.cs.meta', 'Runtime/CsayComponentModule.cs.meta',
  'Runtime/CsayHotScript.Bindings.g.cs', 'Runtime/CsayHotScript.Bindings.g.cs.meta',
  'Runtime/CsayAttachedBehaviour.cs.meta', 'Editor/CsayPlayerCompilerBuild.cs.meta', 'Toolchain~/src/cli.ts',
  'Toolchain~/src/unity-player-compiler.ts', 'Toolchain~/src/prepare-player-compiler.ts',
  'Toolchain~/src/roslyn-host.ts', 'Toolchain~/src/roslyn-host.cs.txt', 'Toolchain~/src/hot-async.ts',
  'Toolchain~/src/hot-formulas.ts', 'Toolchain~/src/task-waits.ts']) {
  if (!entries.includes('package/' + name)) throw new Error('离线包缺少组件热重载文件：' + name)
}
execFileSync('tar.exe', ['-xf', archive, '-C', archived], { stdio: 'inherit' })
const manifest = JSON.parse(readFileSync(join(archived, 'package', 'package.json'), 'utf8'))
if (manifest.name !== 'com.sorawithcat.csay') throw new Error('验证包必须是 com.sorawithcat.csay。')
const toolchain = join(archived, 'package', 'Toolchain~')
const cli = join(toolchain, 'src', 'cli.ts')
const compile = (source, output) => execFileSync(process.execPath, [cli, source, '--unity-hot=' + output], { stdio: 'inherit' })

writeFileSync(join(project, 'Packages', 'manifest.json'), JSON.stringify({
  dependencies: { 'com.sorawithcat.csay': 'file:' + archive.replaceAll('\\', '/') },
}, null, 2) + '\n')
writeFileSync(join(project, 'ProjectSettings', 'ProjectVersion.txt'), `m_EditorVersion: ${version}\n`)
copyFileSync(join(fixture, 'CsayPlayer验证构建.cs'), join(assets, 'Editor', 'CsayPlayer验证构建.cs'))
copyFileSync(join(fixture, 'CsayPlayer验证探针.cs'), join(assets, 'CsayPlayer验证探针.cs'))
const componentSource = join(run, '组件.csay')
const ruleSource = join(run, '规则.csay')
copyFileSync(join(fixture, '组件.csay'), componentSource)
const samples = join(toolchain, 'examples', 'Unity', '热重载')
copyFileSync(join(samples, '订单规则.csay'), ruleSource)
copyFileSync(join(samples, '自动旋转.csay'), join(assets, 'SpinSource.txt'))
copyFileSync(componentSource, join(assets, 'ComponentSource.txt'))
copyFileSync(ruleSource, join(assets, 'RuleSource.txt'))
execFileSync(process.execPath, [cli, ruleSource, '--unity-bindings=' + join(assets, '验收订单接口.cs'),
  '--unity-hot=' + join(assets, 'Rule.csaybc.json')], { stdio: 'inherit' })
compile(componentSource, join(assets, 'Component.csaycomponent.dll.bytes'))
compile(ruleSource, join(assets, 'Rule.csayhot.dll.bytes'))

console.log('独立验收工程：' + project)
if (args.includes('--prepare-only')) {
  console.log('已准备工程、规则调用接口与三个初始模块。尚未启动 Unity。')
  process.exit(0)
}

function runProcess(command, args, log, timeout, env = process.env) {
  const result = spawnSync(command, [...args, '-logFile', log], { stdio: 'ignore', timeout, windowsHide: true, env })
  if (result.error || result.status !== 0) {
    throw new Error(`进程失败：${result.error?.message ?? result.status}。日志：${log}`)
  }
  return readFileSync(log, 'utf8')
}

const editorArgs = ['-batchmode', '-nographics', '-quit', '-buildTarget', 'StandaloneWindows64', '-projectPath', project]
const setupLog = join(run, 'Editor-setup.log')
const setup = runProcess(unity, [...editorArgs, '-executeMethod', 'CsayPlayer验证构建.Prepare'], setupLog, 600000)
const actual = /Initialize engine version:\s*(\S+)/.exec(setup)?.[1]
if (actual !== version || !setup.includes('CSAY_PLAYER_SETUP_OK')) throw new Error('Unity 工程准备未通过：' + setupLog)

const player = join(run, 'Player', 'CsayPlayerValidation.exe')
const buildLog = join(run, 'Editor-build.log')
const built = runProcess(unity, [...editorArgs, '-executeMethod', 'CsayPlayer验证构建.Build',
  '-csay-validation-build=' + player], buildLog, 900000)
if (!built.includes('CSAY_PLAYER_BUILD_OK') || !existsSync(player) ||
    !existsSync(join(dirname(player), 'CsayCompiler', 'node.exe')) ||
    !existsSync(join(dirname(player), 'CsayCompiler', 'Roslyn', 'Host.dll'))) {
  throw new Error('没有构建出含 Csay 编译器的 Player：' + buildLog)
}

function verifyPlayer(name, expected, extraArgs = []) {
  const resultFile = join(run, name + '-evidence.json')
  const runId = randomUUID()
  const playerLog = join(run, name + '.log')
  const env = { ...process.env }
  for (const key of Object.keys(env)) if (/^(path|dotnet_root.*|dotnet_host_path)$/i.test(key)) delete env[key]
  env.PATH = join(process.env.SystemRoot, 'System32')
  env.DOTNET_MULTILEVEL_LOOKUP = '0'
  const output = runProcess(player, ['-batchmode', '-nographics', '-csay-validation-evidence=' + resultFile,
    '-csay-validation-id=' + runId, ...extraArgs], playerLog, 180000, env)
  const report = JSON.parse(readFileSync(resultFile, 'utf8'))
  if (!report.passed || report.runId !== runId || report.editor || report.platform !== 'WindowsPlayer' ||
      report.unityVersion !== version || report.steps?.join('|') !== expected.join('|') ||
      !output.includes('CSAY_PLAYER_VALIDATION_OK')) {
    throw new Error('Player 验收记录不完整：' + resultFile)
  }
  console.log('真实 Player 验收通过：' + resultFile)
  console.log('Player 日志：' + playerLog)
}

verifyPlayer('Player', ['standalone', 'component-baseline', 'component-swap', 'compile-failure', 'migration-failure',
  'first-frame-rollback', 'bytecode-rule', 'bytecode-text', 'bytecode-int64', 'dll-rule', 'dll-text', 'dll-int64',
  'compiler-restart', 'dynamic-component', 'hosted-frame-confirmation', 'hosted-startup-rollback',
  'native-startup', 'native-shared-update', 'native-path-reuse', 'native-state-swap', 'native-frame-rollback',
  'native-async-lifetime', 'native-wait-cycle-rollback', 'native-host-waits', 'native-destroy'])
verifyPlayer('Player-restart', ['standalone', 'restart-recovered', 'failed-update-rejected'], ['-csay-validation-resume=1'])
