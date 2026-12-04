import { execFileSync, spawnSync } from 'node:child_process'
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const args = process.argv.slice(2)
const target = args.find((a) => !a.startsWith('--')) ?? join(root, 'build', 'Unity验证工程')

if (args.includes('--help')) {
  console.log('用法：node tools/验证Unity工程.mjs [工程目录]')
  console.log('用 UNITY_PATH 指定 Unity 可执行文件；未指定时查找 Unity Hub 安装。')
  process.exit(0)
}

if (!existsSync(join(target, 'Assets', 'Editor', 'CsayImporter.cs'))) {
  execFileSync(process.execPath, [join(root, 'tools', '初始化Unity验证工程.mjs'), target], { stdio: 'inherit' })
}

function findUnity() {
  const found = []
  if (process.env.UNITY_PATH) found.push(process.env.UNITY_PATH)
  if (process.platform === 'win32') {
    const hub = 'C:\\Program Files\\Unity\\Hub\\Editor'
    if (existsSync(hub)) {
      for (const version of readdirSync(hub).sort().reverse()) found.push(join(hub, version, 'Editor', 'Unity.exe'))
    }
    found.push('C:\\Program Files\\Unity\\Editor\\Unity.exe')
  } else if (process.platform === 'darwin') {
    const hub = '/Applications/Unity/Hub/Editor'
    if (existsSync(hub)) {
      for (const version of readdirSync(hub).sort().reverse()) found.push(join(hub, version, 'Unity.app', 'Contents', 'MacOS', 'Unity'))
    }
    found.push('/Applications/Unity/Unity.app/Contents/MacOS/Unity')
  } else {
    found.push('/opt/Unity/Editor/Unity')
  }
  return found.find((path) => existsSync(path))
}

const unity = findUnity()
if (!unity) {
  console.error('未找到 Unity。请安装 Unity 2021.3.33f1，或用 UNITY_PATH 指向 Unity 可执行文件。')
  console.error(`验证工程已生成：${target}`)
  process.exit(2)
}

const log = join(target, 'unity-验证.log')
const result = spawnSync(unity, [
  '-batchmode',
  '-quit',
  '-projectPath', target,
  '-executeMethod', 'CsayEditor.GenerateAll',
  '-logFile', log,
], { stdio: 'inherit', timeout: 600000 })

const output = existsSync(log) ? readFileSync(log, 'utf8') : ''
const compileError = /error CS\d+|Scripts have compiler errors/i.test(output)
const generationError = /Csay 生成失败|Csay：\d+ 个源码文件生成失败/.test(output)
if (result.error) {
  console.error(`Unity 启动失败：${result.error.message}`)
  process.exit(1)
}
if (result.status !== 0 || compileError || generationError) {
  console.error(`Unity 验证失败，退出码 ${result.status}。日志：${log}`)
  console.error(output.split('\n').filter((line) => /error CS\d+|Exception|compiler errors/i.test(line)).slice(-20).join('\n'))
  process.exit(1)
}

const expected = ['CsayGenerated/CsayUnity运行时.cs', 'Scripts/共享.Csay全局.cs', 'Scripts/工具.cs', 'Scripts/主脚本.cs']
const missing = expected.filter((name) => !existsSync(join(target, 'Assets', name)))
if (missing.length > 0) {
  console.error(`Unity 已退出，但缺少生成文件：${missing.join('、')}`)
  console.error(`请检查日志：${log}`)
  process.exit(1)
}

console.log(`Unity 验证通过：${target}`)
console.log('已确认运行时和两个脚本生成，Unity 编译无 error CS。')
console.log('组件挂载和 启动/更新 生命周期仍需在编辑器中进入 Play 验证。')
