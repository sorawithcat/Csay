// 检查版本号、文档、运行时头文件和可重复的 C 代码生成。
//   node tools/发布校验.mjs
import { execFileSync, spawnSync } from 'node:child_process'
import { readFileSync, writeFileSync, mkdirSync, mkdtempSync, rmSync, existsSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { RUNTIME_C } from '../src/runtime.ts'

const root = fileURLToPath(new URL('..', import.meta.url))
const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))
const version = String(pkg.version)
execFileSync(process.execPath, [join(root, 'tools/生成Unity规则绑定.mjs'), '--check'], { stdio: 'inherit' })

function fail(msg) {
  throw new Error('发布校验失败：' + msg)
}

if (!/^\d+\.\d+\.\d+$/.test(version)) fail(`package.json 版本号不是 x.y.z：${version}`)

const cli = execFileSync(process.execPath, [join(root, 'src/cli.ts'), '--version'], { encoding: 'utf8' }).trim()
if (cli !== `Csay ${version}`) fail(`--version 输出「${cli}」，应为「Csay ${version}」`)

const changelog = readFileSync(join(root, 'docs/手册/38-更新日志.md'), 'utf8')
const versionHeadings = changelog.split(/\r?\n/).filter((line) => /^## \d+\.\d+\.\d+/.test(line))
const invalidHeading = versionHeadings.find((line) => !/^## \d+\.\d+\.\d+$/.test(line))
if (invalidHeading) fail(`更新日志的版本标题只写版本号：${invalidHeading}`)
if (!versionHeadings.includes(`## ${version}`)) fail(`更新日志没有 ${version} 小节`)

const wantHeader = '/* 由 tools/导出运行时.mjs 生成，勿手改 */\n' + RUNTIME_C + '\n'
const headerPath = join(root, 'selfhost/csay_runtime.h')
if (!existsSync(headerPath) || readFileSync(headerPath, 'utf8').replace(/\r\n/g, '\n') !== wantHeader) {
  fail('selfhost/csay_runtime.h 不是最新导出，请运行 node tools/导出运行时.mjs')
}

const build = join(root, 'build')
mkdirSync(build, { recursive: true })
const work = mkdtempSync(join(build, 'release-check-'))
const sample = '整数 平方(整数 x) { 返回 x * x; }\n打印(平方(7));\n'
const stems = ['_发布校验_a', '_发布校验_b']
const scaffold = join(work, '_发布校验_Unity工程')
try {
  for (const stem of stems) writeFileSync(join(work, stem + '.csay'), sample)
  for (const stem of stems) {
    execFileSync(process.execPath, [join(root, 'src/cli.ts'), '--build', '--fast', join(work, stem + '.csay')], {
      cwd: root, stdio: 'pipe', env: { ...process.env, CSAY_BUILD_DIR: work },
    })
  }
  const generated = stem => readFileSync(join(work, stem + '.c'))
  if (!generated(stems[0]).equals(generated(stems[1]))) fail('两次生成的 C 代码不一致')
  const nullLib = join(work, '_发布校验_空库.csay')
  const nullMain = join(work, '_发布校验_空主.csay')
  writeFileSync(nullLib, '公开 类 节点 { 公开 文本 名字; }\n私有 节点 空助手() { 返回 空; }\n公开 节点 取空节点() { 返回 空助手(); }\n')
  writeFileSync(nullMain, '引 "_发布校验_空库.csay"\n节点 甲 = 取空节点();\n打印(甲.名字);\n')
  const checked = spawnSync(process.execPath, [join(root, 'src/cli.ts'), nullMain, '--check'], { cwd: root, encoding: 'utf8' })
  if (checked.status === 0) fail('跨文件私有辅助函数返回 空 未被识别')
  if (!(checked.stdout + checked.stderr).includes('可能为 空')) fail('跨文件空返回值没有产生空访问错误')

  const unityDir = join(work, '_发布校验_unity')
  const unityLib = join(work, '_发布校验_Unity库.csay')
  const unityMain = join(work, '_发布校验_Unity主.csay')
  mkdirSync(unityDir, { recursive: true })
  writeFileSync(unityLib, '公开 整数 双倍(整数 x) { 返回 x * 2; }\n公开 类 工具 { 公开 静态 整数 值() { 返回 42; } }\n')
  writeFileSync(unityMain, '引 "_发布校验_Unity库.csay"\n打印(双倍(21));\n打印(工具.值());\n')
  for (const file of [unityLib, unityMain]) {
    execFileSync(process.execPath, [join(root, 'src/cli.ts'), file, '--unity'], {
      cwd: root, stdio: 'ignore', env: { ...process.env, CSAY_BUILD_DIR: unityDir },
    })
  }
  const unityRuntime = readFileSync(join(unityDir, 'CsayUnity运行时.cs'), 'utf8')
  const unityLibCs = readFileSync(join(unityDir, '_发布校验_Unity库.cs'), 'utf8')
  const unityMainCs = readFileSync(join(unityDir, '_发布校验_Unity主.cs'), 'utf8')
  if (!unityRuntime.includes('class Csay运行时')) fail('Unity 共享运行时缺少 Csay运行时')
  if (!unityLibCs.includes('class 工具')) fail('Unity 库脚本缺少自身类型')
  if (!unityLibCs.includes('public static int 双倍')) fail('Unity 库脚本缺少顶层函数')
  if (!unityMainCs.includes('using static Csay全局;')) fail('Unity 主脚本缺少全局函数导入')
  if (unityMainCs.includes('class 工具')) fail('Unity 主脚本重复生成了被引文件的类型')
  if (!unityMainCs.includes('class Csay入口__发布校验_Unity主')) fail('Unity 主脚本缺少唯一入口类')
  if (!unityRuntime.includes('#if !UNITY_WEBGL || UNITY_EDITOR')) fail('Unity 运行时缺少 WebGL 条件编译')
  if (!unityRuntime.includes('WebGL 不支持运行命令')) fail('Unity 运行时缺少 WebGL 命令桩')

  const unityRunner = join(root, 'tools', '验证Unity工程.mjs')
  if (!existsSync(unityRunner)) fail('缺少 Unity 验证脚本')
  execFileSync(process.execPath, [unityRunner, '--help'], { cwd: root, stdio: 'ignore' })

  execFileSync(process.execPath, [join(root, 'tools/初始化Unity验证工程.mjs'), scaffold], { cwd: root, stdio: 'ignore' })
  const scaffoldOut = join(scaffold, 'Assets', 'CsayGenerated')
  function generateScript(name) {
    execFileSync(process.execPath, [join(root, 'src/cli.ts'), join(scaffold, 'Assets', 'Scripts', `${name}.csay`), '--unity'], {
      cwd: root, stdio: 'pipe', env: {
        ...process.env,
        CSAY_BUILD_DIR: join(scaffoldOut, `Scripts_${name}`),
        CSAY_UNITY_RUNTIME_DIR: scaffoldOut,
        CSAY_OUTPUT_NAME: `Scripts_${name}`,
      },
    })
  }
  for (const name of ['共享', '主脚本']) generateScript(name)
  const scaffoldMain = readFileSync(join(scaffoldOut, 'Scripts_主脚本', '主脚本.cs'), 'utf8')
  if (!scaffoldMain.includes('public class 主脚本 : MonoBehaviour')) fail('Unity 验证工程缺少 主脚本 组件')
  if (!scaffoldMain.includes('void Start()') || !scaffoldMain.includes('void Update()')) fail('Unity 组件没有生成 Start 和 Update')
  if (!scaffoldMain.includes('工具.值()')) fail('Unity 验证工程没有跨文件调用')
  if (!scaffoldMain.includes('双倍(2)')) fail('Unity 验证工程没有跨文件顶层函数调用')
  if (!existsSync(join(scaffoldOut, 'Scripts_共享', '工具.cs'))) fail('Unity 验证工程没有按类名生成脚本')
  if (!existsSync(join(scaffoldOut, 'CsayUnity运行时.cs'))) fail('Unity 验证工程缺少共享运行时')
  if (!existsSync(join(scaffold, 'Assets', 'Editor', 'CsayImporter.cs'))) fail('Unity 验证工程缺少导入器')
  if (!existsSync(join(scaffold, 'ProjectSettings', 'ProjectVersion.txt'))) fail('Unity 验证工程缺少 ProjectVersion')

  writeFileSync(join(scaffold, 'Assets', 'Csay中文别名.json'), '{"类型":[],"保留命名空间":true}')
  writeFileSync(join(scaffold, 'Assets', 'Scripts', '分区.csay'), `
命名空间 北区 { 公开 类 订单 {} }
命名空间 配送.南区 { 公开 类 订单 {} }
命名空间 商店 {
    公开 类 分区 : MonoBehaviour {
        公开 北区.订单 甲;
        公开 配送.南区.订单 乙;
    }
}`)
  generateScript('分区')
  const panel = readFileSync(join(scaffoldOut, 'Scripts_分区', '分区.cs'), 'utf8')
  if (!panel.includes('namespace 商店') || !panel.includes('global::北区.订单 甲') ||
      !panel.includes('global::配送.南区.订单 乙')) fail('Unity 组件没有保留同名类型的完整路径')
  console.log(`发布校验通过：Csay ${version}，C 代码可重复，Unity 多脚本和命名空间输出正常`)
} finally {
  rmSync(work, { recursive: true, force: true, maxRetries: 5 })
}
