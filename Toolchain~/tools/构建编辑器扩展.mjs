import { execFileSync } from 'node:child_process'
import { cpSync, mkdirSync, mkdtempSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('../', import.meta.url))
const output = join(root, 'build', 'editor-extensions')
const targets = process.argv.slice(2)
if (targets.some(target => target !== 'vscode' && target !== 'visualstudio')) {
  throw new Error('编辑器扩展构建目标可选 vscode 和 visualstudio。')
}
mkdirSync(output, { recursive: true })

if (!targets.length || targets.includes('vscode')) {
  const npm = process.env.npm_execpath
  if (!npm) throw new Error('请通过 npm run build:editor-extensions 启动。')
  const source = join(root, 'editors', 'VSCode')
  const stage = join(output, 'vscode-source')
  mkdirSync(stage, { recursive: true })
  for (const file of ['package.json', 'package-lock.json', 'extension.cjs', 'language-configuration.json', 'README.md', 'syntaxes']) {
    cpSync(join(source, file), join(stage, file), { recursive: true })
  }
  cpSync(join(root, 'LICENSE'), join(stage, 'LICENSE'))
  execFileSync(process.execPath, [npm, 'ci', '--ignore-scripts', '--no-audit', '--no-fund'], { cwd: stage, stdio: 'inherit' })
  execFileSync(process.execPath, [npm, 'exec', '--yes', '--ignore-scripts', '--package=@vscode/vsce@3.6.0', '--', 'vsce', 'package',
    '--allow-missing-repository', '--out', join(output, 'Csay.VSCode.vsix')], { cwd: stage, stdio: 'inherit' })
}

if (!targets.length || targets.includes('visualstudio')) {
  const programFiles = process.env['ProgramFiles(x86)']
  if (!programFiles) throw new Error('Visual Studio 扩展须在具有 Visual Studio 2022 17.14 SDK 的 Windows 上构建。')
  const vswhere = join(programFiles, 'Microsoft Visual Studio', 'Installer', 'vswhere.exe')
  const msbuild = execFileSync(vswhere, ['-products', '*', '-version', '[17.14,18.0)', '-latest', '-utf8',
    '-find', 'MSBuild\\Current\\Bin\\MSBuild.exe'], { encoding: 'utf8' }).trim()
  if (!msbuild) throw new Error('找不到 Visual Studio 2022 17.14 的 MSBuild。')
  const project = join(root, 'editors', 'VisualStudio', 'Csay.VisualStudio.csproj')
  const staging = mkdtempSync(join(output, 'vsix-'))
  for (const [directory, artifact, args] of [
    ['VisualStudio', 'Csay.VisualStudio.vsix', []],
    ['VisualStudioLegacy', 'Csay.VisualStudio.Legacy.vsix', ['/restore', '/p:LegacyVisualStudio=true']],
  ]) {
    const target = join(staging, directory)
    const intermediate = join(target, 'obj')
    execFileSync(msbuild, [project, '/nologo', '/t:Build', '/v:minimal',
      `/p:OutputPath=${target}\\`, `/p:IntermediateOutputPath=${intermediate}\\`,
      `/p:BaseIntermediateOutputPath=${intermediate}\\`, ...args], { stdio: 'inherit' })
    const destination = join(output, directory)
    mkdirSync(destination, { recursive: true })
    cpSync(join(target, artifact), join(destination, artifact))
  }
}
