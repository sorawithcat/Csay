import { execFileSync } from 'node:child_process'
import { copyFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { packageFiles, verifyToolchainFiles } from './包校验.mjs'

const root = fileURLToPath(new URL('../', import.meta.url))
const unity = join(root, 'editors', 'Unity')
const template = join(unity, 'UPM~')
const manifest = JSON.parse(readFileSync(join(template, 'package.json'), 'utf8'))
const version = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).version
if (manifest.name !== 'com.sorawithcat.csay') throw new Error('Unity 包必须使用 com.sorawithcat.csay 作为包名。')
if (manifest.version !== version) throw new Error('Unity 包和 Csay 的版本号必须一致。')
if (process.platform !== 'win32') throw new Error('请在 Windows 上构建包含 Windows 工具链的 Unity 包。')

const installer = readFileSync(join(root, 'install.ps1'), 'utf8')
const nodeVersion = installer.match(/^\$NodeVersion = '(v\d+\.\d+\.\d+)'\r?$/m)?.[1]
if (!nodeVersion) throw new Error('安装脚本没有指定可打包的 Node.js 版本。')
const nodeName = 'node-' + nodeVersion + '-win-x64'
const output = join(root, 'build', 'unity-packages')
mkdirSync(output, { recursive: true })
const build = mkdtempSync(join(output, version + '-'))
const run = (command, args, options = {}) => execFileSync(command, args, { stdio: 'inherit', windowsHide: true, ...options })

const downloads = join(output, 'downloads')
mkdirSync(downloads, { recursive: true })
const nodeArchive = join(downloads, nodeName + '.zip')
if (!existsSync(nodeArchive)) {
  const download = join(build, 'node-download.zip')
  run('curl.exe', ['--fail', '--location', '--silent', '--show-error', '--retry', '2', '--output', download,
    `https://nodejs.org/dist/${nodeVersion}/${nodeName}.zip`])
  renameSync(download, nodeArchive)
}

const packageRoot = join(build, 'package')
cpSync(template, packageRoot, { recursive: true })
const importer = readFileSync(join(unity, 'CsayImporter.cs'), 'utf8').replace(/^\uFEFF/, '')
writeFileSync(join(packageRoot, 'Editor', 'CsayImporter.cs'), '#define CSAY_UPM\n' + importer, 'utf8')
copyFileSync(join(root, 'LICENSE'), join(packageRoot, 'LICENSE.md'))

const toolchain = join(packageRoot, 'Toolchain~')
mkdirSync(toolchain)
for (const name of ['package.json', 'src', 'tools', 'docs', 'examples']) {
  cpSync(join(root, name), join(toolchain, name), { recursive: true })
}
verifyToolchainFiles(packageFiles(toolchain, true))

const nodeStage = join(build, 'node')
mkdirSync(nodeStage)
run('tar.exe', ['-xf', nodeArchive, '-C', nodeStage, '--strip-components', '1', nodeName + '/node.exe', nodeName + '/LICENSE'])
copyFileSync(join(nodeStage, 'LICENSE'), join(packageRoot, 'Third Party Notices.md'))
checkUnityAssetMetadata(packageRoot)
const nodeExecutable = join(nodeStage, 'node.exe')
const actualVersion = execFileSync(nodeExecutable, ['--version'], { encoding: 'utf8', windowsHide: true }).trim()
if (actualVersion !== nodeVersion) throw new Error('便携 Node.js 的版本与安装脚本不一致。')
run('tar.exe', ['-a', '-cf', join(toolchain, nodeName + '.zip'), '-C', nodeStage, 'node.exe'])

const bundledVersion = execFileSync(nodeExecutable, [join(toolchain, 'src', 'cli.ts'), '--version'],
  { encoding: 'utf8', windowsHide: true }).trim()
if (bundledVersion !== 'Csay ' + version) throw new Error('包内 Csay 的版本与发行版本不一致。')

const tarball = join(build, manifest.name + '-' + version + '.tgz')
run('tar.exe', ['-czf', tarball, '-C', build, 'package'])
console.log('Unity 包目录：' + packageRoot)
console.log('Unity 离线安装包：' + tarball)

function checkUnityAssetMetadata(directory, relative = '', guids = new Set()) {
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    if (entry.name.startsWith('.') || entry.name.endsWith('~') || entry.name.endsWith('.meta')) continue
    const path = join(directory, entry.name)
    const asset = relative + entry.name
    const metadata = path + '.meta'
    if (!existsSync(metadata)) throw new Error('Unity 包资产缺少 .meta：' + asset)
    const guid = /^guid: ([0-9a-f]{32})\r?$/mi.exec(readFileSync(metadata, 'utf8'))?.[1]?.toLowerCase()
    if (!guid || guids.has(guid)) throw new Error('Unity 包资产的 .meta GUID 无效或重复：' + asset)
    guids.add(guid)
    if (entry.isDirectory()) checkUnityAssetMetadata(path, asset + '/', guids)
  }
}
