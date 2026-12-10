import { execFileSync, spawnSync } from 'node:child_process'
import { copyFileSync, existsSync, readFileSync, statSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const args = process.argv.slice(2)
const target = resolve(args.find((a) => !a.startsWith('--')) ?? join(root, 'build', 'Unity验证工程'))

if (args.includes('--help')) {
  console.log('用法：node tools/验证Unity工程.mjs [工程目录] [--unity-version=完整版本] [--package=Csay离线包.tgz] [--assemblies] [--legacy-compilation]')
  console.log('可用 UNITY_PATH 指定同版本 Unity。--assemblies 生成跨程序集示例，--legacy-compilation 使用 Unity 7 的旧编译管线。')
  process.exit(0)
}

const versionFile = join(target, 'ProjectSettings', 'ProjectVersion.txt')
const installedProjectVersion = existsSync(versionFile) ? /^m_EditorVersion:\s*(\S+)/m.exec(readFileSync(versionFile, 'utf8'))?.[1] : undefined
const requestedVersion = args.find(arg => arg.startsWith('--unity-version='))?.split('=')[1]
const version = requestedVersion ?? installedProjectVersion ?? '2021.3.33f1'
if (!/^\d+\.\d+\.\d+[abfp]\d+(?:[a-z]\d+)?$/.test(version)) throw new Error('请提供完整 Unity 版本，例如 2021.3.33f1。')
if (installedProjectVersion && installedProjectVersion !== version) throw new Error(`当前工程记录使用 ${installedProjectVersion}。请用独立工程目录验证 ${version}。`)
const assemblies = args.includes('--assemblies')
const compilation = args.includes('--legacy-compilation') ? ['-disable-msbuild'] : []
if (compilation.length && Number(version.split('.')[0]) < 7000) throw new Error('--legacy-compilation 用于验证 Unity 7 的旧编译管线。')

const packageArgument = args.find(arg => arg.startsWith('--package='))
const archive = packageArgument === undefined ? undefined : resolve(packageArgument.slice('--package='.length))
if (archive !== undefined && (!archive.endsWith('.tgz') || !statSync(archive, { throwIfNoEntry: false })?.isFile())) {
  throw new Error('请用 --package 指向要验证的 Csay Unity .tgz 文件。')
}
const manifestFile = join(target, 'Packages', 'manifest.json')
const manifest = existsSync(manifestFile) ? JSON.parse(readFileSync(manifestFile, 'utf8')) : {}
const installedPackage = manifest.dependencies?.['com.sorawithcat.csay']
const importer = join(target, 'Assets', 'Editor', 'CsayImporter.cs')
const referenceFixture = join(target, 'Csay引用验证.cs.txt')
const packageMode = archive !== undefined || !!installedPackage
if (installedProjectVersion && !existsSync(referenceFixture)) throw new Error('所选目录已有 Unity 工程，请使用独立的验证目录。')
if (packageMode && (existsSync(importer) || (archive !== undefined && installedPackage &&
    installedPackage !== 'file:' + archive.replaceAll('\\', '/')))) {
  throw new Error('请为不同的 Csay 接入方式或包文件使用新的验证目录。')
}
if (!(packageMode ? installedPackage : existsSync(importer))) {
  const options = assemblies ? ['--assemblies'] : []
  if (archive !== undefined) options.push('--package=' + archive)
  execFileSync(process.execPath, [join(root, 'tools', '初始化Unity验证工程.mjs'), target, '--unity-version=' + version, ...options], { stdio: 'inherit' })
}
const library = existsSync(join(target, 'Assets', 'CsayLibrary', 'Csay.Validation.Library.asmdef')) ? 'CsayLibrary' : 'Scripts'
if (assemblies && library !== 'CsayLibrary') throw new Error('工程没有跨程序集示例，请为 --assemblies 使用新的验证目录。')

function findUnity() {
  const found = []
  if (process.env.UNITY_PATH) found.push(process.env.UNITY_PATH)
  if (process.platform === 'win32') {
    const hub = 'C:\\Program Files\\Unity\\Hub\\Editor'
    found.push(join(hub, version, 'Editor', 'Unity.exe'))
  } else if (process.platform === 'darwin') {
    const hub = '/Applications/Unity/Hub/Editor'
    found.push(join(hub, version, 'Unity.app', 'Contents', 'MacOS', 'Unity'))
  }
  return found.find((path) => existsSync(path))
}

const unity = findUnity()
if (!unity) {
  console.error(`未找到 Unity ${version}。可用 UNITY_PATH 指向同版本 Editor。`)
  console.error(`验证工程已生成：${target}`)
  process.exit(2)
}

const env = { ...process.env }
if (!packageMode && process.platform === 'win32' && !env.CSAY_CLI) env.CSAY_CLI = join(root, 'csay.bat')
function runUnity(logName, extraArgs) {
  const log = join(target, logName)
  const result = spawnSync(unity, [
    '-batchmode', '-quit', '-projectPath', target, ...compilation, ...extraArgs, '-logFile', log,
  ], { env, stdio: 'inherit', timeout: 600000 })
  if (result.error) throw new Error(`Unity 启动失败：${result.error.message}`)
  const output = readFileSync(log, 'utf8')
  const actualVersion = /Initialize engine version:\s*(\S+)/.exec(output)?.[1]
  if (actualVersion && actualVersion !== version) throw new Error(`实际运行 Unity ${actualVersion}，预期 ${version}。`)
  const errors = output.split('\n').filter(line => /error (?:CS|MSB)\d+|Scripts have compiler errors|Csay 生成失败|Csay：\d+ 个源码文件生成失败/i.test(line))
  if (result.status !== 0 || errors.length) {
    throw new Error(`Unity 验证失败，退出码 ${result.status}。日志：${log}\n${errors.slice(-20).join('\n')}`)
  }
  return log
}

const generate = packageMode ? 'Csay.UnityIntegration.CsayEditor.GenerateAll' : 'CsayEditor.GenerateAll'
const generationLog = runUnity('unity-生成.log', ['-executeMethod', generate])
const expected = ['CsayGenerated/CsayUnity运行时.cs', library + '/共享.Csay全局.cs', library + '/工具.cs', 'Scripts/主脚本.cs']
if (library === 'CsayLibrary') expected.push('CsayGenerated/Csay.Unity.Runtime.asmdef')
const missing = expected.filter((name) => !existsSync(join(target, 'Assets', name)))
if (missing.length > 0) {
  console.error(`Unity 已退出，但缺少生成文件：${missing.join('、')}`)
  console.error(`请检查日志：${generationLog}`)
  process.exit(1)
}

const referenceScript = join(target, 'Assets', 'Scripts', 'Csay引用验证.cs')
if (existsSync(referenceFixture) && !existsSync(referenceScript)) copyFileSync(referenceFixture, referenceScript)
const buildLog = runUnity('unity-编译.log', [])
console.log(`Unity ${version} 生成和再次打开工程编译通过。日志：${buildLog}`)
console.log('组件挂载和 启动/更新 生命周期仍需在编辑器中进入 Play 验证。')
