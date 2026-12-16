// 通过真实命令行构建临时项目。--bench 比较同入口多目标强制构建和缓存命中。
import assert from 'node:assert/strict'
import { fork, spawnSync } from 'node:child_process'
import { once } from 'node:events'
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { formatSource } from '../src/format-layout.ts'
import { parse } from '../src/parser.ts'
import { printUnit } from '../src/printer.ts'
import { ProjectOutputs } from '../src/project-build.ts'

const dir = mkdtempSync(join(tmpdir(), 'Csay 项目-'))
const cli = fileURLToPath(new URL('../src/cli.ts', import.meta.url))
const build = join(dir, 'build')
const env = { ...process.env, CSAY_TIMINGS: '1', CSAY_NO_PAUSE: '1' }
for (const key of Object.keys(env)) if (/^CSAY_(?:BUILD_DIR|PROJECT_STACK|UNITY_.*|CC)$/.test(key)) delete env[key]
const write = (name, text) => writeFileSync(join(dir, name), text)
const read = name => readFileSync(join(build, name), 'utf8')
const config = (targets, options = {}) => write('项目.csayproj', JSON.stringify({ targets, ...options }))
const target = (output, entry = '主.csay') => ({ output, entry })
function run(flags, ok = true, project = dir) {
  const start = performance.now()
  const p = spawnSync(process.execPath, [cli, '--project', project, '--fast', ...flags], {
    cwd: dir, windowsHide: true, env, encoding: 'utf8', timeout: 60000, maxBuffer: 8 * 1024 * 1024,
  })
  const ms = performance.now() - start
  if (p.error) throw p.error
  assert.equal(p.status === 0, ok, p.stdout + p.stderr)
  const timings = p.stderr.split(/\r?\n/).filter(s => s.startsWith('{"csay":')).map(s => JSON.parse(s))
  return { ms, log: p.stdout + p.stderr, compiles: timings.filter(t => t.csay === 'native-compile').length }
}
function execute(name, expected) {
  const p = spawnSync(join(build, name + '.exe'), [], { cwd: build, env, windowsHide: true, encoding: 'utf8', timeout: 3000 })
  assert.equal(p.status, 0, p.stderr)
  assert.equal(p.stdout.trim(), expected)
}
function bench() {
  const count = 20
  config(Array.from({ length: count }, (_, i) => target('工具' + i)))
  const before = [], warm = []
  for (let i = 0; i < 5; i++) {
    before.push(run(['--build', '--rebuild']))
    warm.push(run(['--build']))
  }
  for (let i = 0; i < count; i++) execute('工具' + i, '1')
  for (const [name, samples] of [['强制构建', before], ['复用产物', warm]]) {
    console.log(count, '个同入口目标', name, '中位数', samples.map(x => x.ms).sort((a,b) => a-b)[2].toFixed(2),
      'ms，原生编译次数', samples.map(x => x.compiles).join('/'))
  }
}
function unityProject() {
  write('方块.csay', '公开 类 方块 : MonoBehaviour { 更新() { 自身变换().旋转(新 向量3(0, 帧间隔(), 0)); } }')
  write('计时.csay', '公开 类 计时 : MonoBehaviour { 异步 启用() { 等待 延时(20); } }')
  config([target('方块', '方块.csay'), target('计时', '计时.csay')])
  const previous = readdirSync(build)
  assert.equal(run(['--unity', '--check']).compiles, 0)
  assert.deepEqual(readdirSync(build), previous)
  const result = run(['--unity'])
  assert.equal(result.compiles, 0)
  assert.match(read('方块.cs'), /void Update\(/)
  assert.match(read('计时.cs'), /async void OnEnable\(/)
  assert.match(read('CsayUnity运行时.cs'), /UnityEngine/)
  assert.deepEqual(readdirSync(build).filter(f => !previous.includes(f)).sort(), ['方块.cs', '计时.cs', 'CsayUnity运行时.cs'].sort())
  const files = ['方块.cs', '计时.cs', 'CsayUnity运行时.cs']
  const times = () => files.map(file => statSync(join(build, file), { bigint: true }).mtimeNs)
  const first = times()
  run(['--unity'])
  assert.deepEqual(times(), first)
  write('计时.csay', '公开 类 计时 : MonoBehaviour { 异步 启用() { 等待 延时(90); } }')
  run(['--unity'])
  assert.equal(times()[0], first[0])
  assert.notEqual(times()[1], first[1])
  assert.equal(times()[2], first[2])
  config([target('CsayUnity运行时', '方块.csay'), target('计时', '计时.csay')])
  assert.match(run(['--unity'], false).log, /冲突/)
}

function dependencyProject() {
  mkdirSync(join(dir, '公共'))
  write('公共/项目.csayproj', JSON.stringify({ entry: '库.csay', output: '库', afterBuild: 'node 标记.cjs' }))
  write('公共/库.csay', '打印(55);')
  write('公共/标记.cjs', 'require("node:fs").appendFileSync("次数.txt", "1")')
  const options = { dependencies: ['公共'], beforeBuild: 'node 开始.cjs', afterBuild: 'node 结束.cjs' }
  write('开始.cjs', 'require("node:fs").appendFileSync("次序.txt", "始")')
  write('结束.cjs', 'require("node:fs").appendFileSync("次序.txt", "终")')
  config([target('一'), target('二', '另.csay')], options)
  run(['--check'])
  assert.ok(!readdirSync(dir).includes('次序.txt'))
  run(['--csharp'])
  assert.deepEqual(readdirSync(join(build, 'deps', '1-公共')), ['库.cs'])
  assert.equal(readFileSync(join(dir, '公共/次数.txt'), 'utf8'), '1')
  config([target('一')], options)
  for (const flag of ['--tokens', '--print', '--check']) assert.equal(run([flag]).compiles, 0)
  assert.equal(readFileSync(join(dir, '次序.txt'), 'utf8'), '始终')
  run(['--build'])
  assert.equal(readFileSync(join(dir, '次序.txt'), 'utf8'), '始终始终')
  execute('deps/1-公共/库', '55')
  write('公共/项目.csayproj', JSON.stringify({ entry: '库.csay', dependencies: ['..'] }))
  assert.match(run(['--check'], false).log, /循环/)
}

async function projectMoves(port, state) {
  const workspace = join(dir, '移动工作区')
  const app = join(workspace, '商店')
  const manifest = join(app, '结算.csayproj')
  const api = 'http://127.0.0.1:' + port + '/api/'
  const post = async (endpoint, body) => {
    const response = await fetch(api + endpoint, { method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body), signal: AbortSignal.timeout(30000) })
    return response.json()
  }
  const info = async query => (await fetch(api + 'project?' + new URLSearchParams({ dir: workspace, ...query }))).json()
  const rename = async (path, name) => {
    const result = await post('rename', { workspace, path, name, openFiles: [] })
    assert.equal(result.ok, true, result.error)
    return result.path
  }
  mkdirSync(join(app, '源码'), { recursive: true })
  mkdirSync(join(workspace, '共享'))
  writeFileSync(join(workspace, '共享', '库.csay'), '打印(7);')
  writeFileSync(join(workspace, '共享', '公共.csayproj'), '{"entry":"库.csay","output":"库"}')
  writeFileSync(join(app, '源码', '入口.csay'), '引 计费; 打印(计费());')
  writeFileSync(join(app, '源码', '计费.csay'), '整数 计费() { 返回 42; }')
  writeFileSync(join(app, '配置.txt'), '随包数据')
  const raw = '\uFEFF{\r\n  "name":"收银", "entry":"源码/入口.csay", "output":"收银",\r\n' +
    '  "targets":[{"name":"主","entry":"源码/入口.csay","output":"收银"}],\r\n' +
    '  "dependencies":["../共享"], "resources":["配置.txt"], "exclude":["源码/计*.csay"],\r\n' +
    '  "自定义":{"entry":"源码/入口.csay","大数":9223372036854775807}}\r\n'
  writeFileSync(manifest, raw)
  const initial = await info({ entry: join(app, '源码', '入口.csay') })
  assert.equal(initial.path, manifest)
  assert.equal(initial.source, raw)
  const folder = await rename(join(app, '源码'), '程序')
  await rename(join(folder, '入口.csay'), '结账')
  await rename(join(workspace, '共享'), '通用')
  await rename(join(app, '配置.txt'), '数据.txt')
  const expected = raw.replace('源码/入口', '程序/结账').replace('源码/入口', '程序/结账')
    .replace('源码/计', '程序/计').replace('../共享', '../通用').replace('配置.txt', '数据.txt')
  assert.equal(readFileSync(manifest, 'utf8'), expected)
  const current = await info({ path: manifest })
  assert.equal(current.project.entry, '程序/结账.csay')
  const params = ({ dir, path, project, source }) => ({ dir, path, project, source })
  for (const endpoint of ['project', 'package']) {
    assert.match((await post(endpoint, params(initial))).error, /磁盘上变化/)
    assert.equal(readFileSync(manifest, 'utf8'), expected)
  }
  run(['--build'], true, app)
  const output = join(app, 'build')
  const exe = join(output, '收银.exe')
  assert.equal(spawnSync(exe, [], { cwd: output, env, encoding: 'utf8', windowsHide: true }).stdout.trim(), '42')
  assert.equal(readFileSync(join(output, '数据.txt'), 'utf8'), '随包数据')
  assert.ok(readdirSync(join(output, 'deps', '1-通用')).includes('库.exe'))
  writeFileSync(join(app, '另一个.csayproj'), '{"entry":"无此文件.csay"}')
  assert.match(run(['--check'], false, app).log, /多个项目/)
  run(['--check'], true, manifest)
  writeFileSync(join(app, '项目.csayproj'), '{"entry":"无此文件.csay"}')
  assert.match(run(['--check'], false, app).log, /无此文件/)
  assert.equal(run(['--build'], true, manifest).compiles, 0)
  if (process.platform === 'win32') {
    const result = await post('package', params(current))
    assert.ok(result.ok, result.error)
    const stage = join(state, 'build/package/收银')
    assert.equal(readFileSync(join(stage, '结算.csayproj'), 'utf8'), expected)
    assert.equal(readFileSync(join(stage, '数据.txt'), 'utf8'), '随包数据')
    assert.deepEqual(readdirSync(join(stage, '源码', '程序')), ['结账.csay'])
    assert.equal(spawnSync(result.exe, [], { cwd: stage, env, encoding: 'utf8', windowsHide: true }).stdout.trim(), '42')
    const previousZip = readFileSync(result.zip)
    writeFileSync(join(app, '修改项目.cjs'), 'require("fs").appendFileSync("结算.csayproj", " ")')
    writeFileSync(manifest, expected.replace('{', '{"afterBuild":"node 修改项目.cjs",'))
    const changed = await post('package', params(await info({ path: manifest })))
    assert.match(changed.error, /打包期间项目文件已在磁盘上变化/)
    assert.deepEqual(readFileSync(result.zip), previousZip)
    assert.equal(readFileSync(join(stage, '结算.csayproj'), 'utf8'), expected)
  }
  console.log('子项目选择、入口和资源改名、依赖迁移、配置冲突、构建和指定项目打包通过')
}

async function editorPackage() {
  const state = join(dir, '临时编辑器')
  mkdirSync(state)
  const child = fork(fileURLToPath(new URL('../tools/editor-server.mjs', import.meta.url)), [dir, '--no-open'], {
    cwd: dir, env: { ...env, TEMP: state, TMP: state, TMPDIR: state, CSAY_EDITOR_STATE_DIR: state },
    windowsHide: true, stdio: ['ignore', 'ignore', 'inherit', 'ipc'],
  })
  const exit = once(child, 'exit')
  try {
    const [port] = await Promise.race([once(child, 'message', { signal: AbortSignal.timeout(15000) }), exit])
    assert.ok(typeof port === 'number' && port > 0)
    await projectMoves(port, state)
    const project = { name: '验收', entry: '主.csay', output: '订单', version: '1.0.0' }
    const pack = async options => {
      const res = await fetch(`http://127.0.0.1:${port}/api/package`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, signal: AbortSignal.timeout(30000),
        body: JSON.stringify({ dir, project: { ...project, ...options } }),
      })
      return res.json()
    }
    write('订单.exe', '资源文件')
    assert.match((await pack({ resources: ['订单.exe'] })).error, /重名/)
    assert.match((await pack({ targets: [target('README.txt'), target('正常')] })).error, /重名/)
    if (process.platform === 'win32') {
      write('资料.txt', '随包资源')
      const first = await pack({ resources: ['资料.txt'] })
      assert.ok(first.ok, first.error)
      const zip = readFileSync(first.zip)
      const after = await pack({ resources: ['资料.txt'] })
      assert.ok(after.ok, after.error)
      assert.equal(readFileSync(join(state, 'build/package/订单/资料.txt'), 'utf8'), '随包资源')
      const saved = readFileSync(after.zip)
      assert.ok(zip.length && saved.length)
      const exe = readFileSync(after.exe)
      write('资料.txt', '下一版')
      write('失败.cjs', 'process.exit(1)')
      assert.match((await pack({ resources: ['资料.txt'], afterBuild: 'node 失败.cjs' })).error, /构建后命令失败/)
      assert.deepEqual(readFileSync(after.zip), saved)
      assert.deepEqual(readFileSync(after.exe), exe)
      assert.equal(readFileSync(join(state, 'build/package/订单/资料.txt'), 'utf8'), '随包资源')
      write('主.csay', '打印(不存在);')
      assert.match((await pack({})).error, /编译失败/)
      assert.deepEqual(readFileSync(after.zip), saved)
      assert.deepEqual(readFileSync(after.exe), exe)
      assert.ok(!readdirSync(join(state, 'build')).some(name => name.startsWith('.csay-package-')))
    }
    console.log('编辑器打包冲突检查和旧压缩包保留通过')
  } finally {
    if (child.connected) child.send('restart')
    const timer = setTimeout(() => child.kill(), 5000)
    await exit
    clearTimeout(timer)
  }
}

function resourceRollback() {
  const targets = [target('一')]
  const resources = ['素材']
  mkdirSync(join(dir, '素材'))
  write('素材/配置.txt', '旧版')
  write('素材/保留.txt', '旧内容')
  config(targets, { resources })
  run(['--build'])
  write('build/素材/存档.txt', '玩家数据')
  write('素材/配置.txt', '新版')
  rmSync(join(dir, '素材/保留.txt'))
  write('素材/新增.txt', '新内容')
  write('检查资源.cjs', `const fs = require('node:fs')
    if (fs.readFileSync('build/素材/配置.txt', 'utf8') === '新版' &&
        !fs.existsSync('build/素材/保留.txt') && fs.existsSync('build/素材/新增.txt')) console.log('读到新版')
    process.exit(1)`)
  config(targets, { resources, afterBuild: 'node 检查资源.cjs' })
  const checkOld = () => {
    assert.equal(read('素材/配置.txt'), '旧版')
    assert.equal(read('素材/保留.txt'), '旧内容')
    assert.equal(read('素材/存档.txt'), '玩家数据')
    assert.ok(!readdirSync(join(build, '素材')).includes('新增.txt'))
    assert.ok(!readdirSync(build).some(name => name.startsWith('.csay-copy-')))
  }
  assert.match(run(['--build'], false).log, /读到新版/)
  checkOld()
  config([target('被占用')], { resources })
  assert.match(run(['--build'], false).log, /目录或链接占用/)
  checkOld()
  config(targets, { resources })
  run(['--build'])
  assert.equal(read('素材/配置.txt'), '新版')
  assert.equal(read('素材/新增.txt'), '新内容')
  assert.equal(read('素材/存档.txt'), '玩家数据')
  assert.ok(!readdirSync(join(build, '素材')).includes('保留.txt'))
  // 第二项冲突时第一项已复制，必须恢复，并且不能覆盖冲突的副本。
  config(targets, { resources: ['素材/配置.txt', '素材/新增.txt'] })
  write('素材/配置.txt', '第三版')
  write('素材/新增.txt', '第二份新内容')
  write('build/素材/新增.txt', '玩家自定义')
  assert.match(run(['--build'], false).log, /副本都已修改/)
  assert.equal(read('素材/配置.txt'), '新版')
  assert.equal(read('素材/新增.txt'), '玩家自定义')
  // 自定义命令动过刚发布的资源时保留现场，用户仍能找到之前的版本。
  write('写入.cjs', "require('node:fs').writeFileSync('build/素材/配置.txt', '临时改写'); process.exit(1)")
  config(targets, { resources: ['素材/配置.txt'], afterBuild: 'node 写入.cjs' })
  const failure = run(['--build'], false).log
  assert.match(failure, /资源在发布后被修改/)
  const backup = readdirSync(build).find(name => name.startsWith('.csay-copy-'))
  assert.ok(backup && failure.includes(backup))
  assert.ok(readdirSync(join(build, backup)).some(name => read(join(backup, name)) === '新版'))
  assert.equal(read('素材/配置.txt'), '临时改写')
  assert.equal(read('素材/新增.txt'), '玩家自定义')
  assert.equal(read('素材/存档.txt'), '玩家数据')
}

function verifyFormatting() {
  let count = 0
  for (const folder of ['tests', 'examples', 'selfhost']) {
    const base = fileURLToPath(new URL('../' + folder + '/', import.meta.url))
    for (const file of readdirSync(base, { recursive: true })) {
      if (!file.endsWith('.csay')) continue
      const text = readFileSync(join(base, file), 'utf8')
      const expected = printUnit(parse(text).unit)
      for (const preservePunctuation of [false, true]) {
        const options = { indent: '    ', braceStyle: 'same', finalNewline: true, preservePunctuation }
        const { diags, content } = formatSource(text, options)
        const parsed = parse(content)
        const description = folder + '/' + file + ' 保留标点=' + preservePunctuation
        assert.deepEqual([...diags, ...parsed.diags].filter(d => d.severity === 'error'), [], description)
        assert.equal(printUnit(parsed.unit), expected, description)
        assert.equal(formatSource(content, options).content, content, description)
      }
      count++
    }
  }
  console.log(count, '份源码两种标点设置下排版前后规范输出一致，重复排版不变')
  const original = '\uFEFF/// 计算总额\r\n整数 计算（整数 份数）「\r\n// 单价\r\n整数 总额＝份数；\r\n返回 总额； /* 备注 */\r\n」\r\n'
  write('排版.csay', original)
  config([target('排版', '排版.csay')])
  run(['--format'])
  const formatted = join(dir, '排版.csay')
  assert.equal(readFileSync(formatted, 'utf8'), '\uFEFF/// 计算总额\r\n整数 计算(整数 份数) {\r\n    // 单价\r\n    整数 总额 = 份数;\r\n    返回 总额; /* 备注 */\r\n}\r\n')
  const previous = statSync(formatted, { bigint: true })
  run(['--format'])
  assert.equal(statSync(formatted, { bigint: true }).mtimeNs, previous.mtimeNs)
  write('排版.csay', '/* 未闭合')
  run(['--format'], false)
  assert.equal(readFileSync(formatted, 'utf8'), '/* 未闭合')
  const invalid = Buffer.concat([Buffer.from('整数 数=1; // '), Buffer.from([0xff, 0x80])])
  write('排版.csay', invalid)
  assert.match(run(['--format'], false).log, /UTF-8/)
  assert.deepEqual(readFileSync(formatted), invalid)
  console.log('项目排版保留注释、BOM 与换行，无变化和语法错误时不写入')
}

function regression() {
  verifyFormatting()
  const batch = new ProjectOutputs(build)
  const sharedFile = join(dir, '被修改.csay')
  write('被修改.csay', '打印(1);')
  batch.source(sharedFile)
  write('被修改.csay', '打印(123);')
  assert.throws(() => batch.commit(() => assert.fail('输入变化后不能执行构建后命令')), /源码在构建期间发生变化/)
  batch.close()
  const targets = [target('一'), target('二', '另.csay'), target('三')]
  config(targets)
  run(['--csharp'])
  assert.deepEqual(readdirSync(build).sort(), ['一.cs', '二.cs', '三.cs'].sort())
  const previous = read('一.cs')
  write('工具.csay', '公开 整数 数值() { 返回 2; }')
  write('另.csay', '打印(缺少);')
  run(['--csharp'], false)
  assert.equal(read('一.cs'), previous)
  write('另.csay', '打印(8);')
  assert.equal(run(['--build']).compiles, 2)
  assert.equal(run(['--build']).compiles, 0)
  execute('一', '2')
  execute('二', '8')
  execute('三', '2')
  assert.notEqual(statSync(join(build, '一.exe')).ino, statSync(join(build, '三.exe')).ino)
  const stamp = read('一.stamp')
  write('工具.csay', '公开 整数 数值() { 返回 3; }')
  write('另.csay', '打印(缺少);')
  run(['--build'], false)
  assert.equal(read('一.stamp'), stamp)
  execute('一', '2')
  execute('三', '2')
  write('另.csay', '打印(9);')
  assert.equal(run(['--build']).compiles, 2)
  execute('一', '3')
  execute('二', '9')
  execute('三', '3')
  write('工具.csay', '公开 整数 数值() { 返回 4; }')
  assert.equal(run(['--build']).compiles, 1)
  execute('三', '4')
  assert.equal(run(['--build']).compiles, 0)
  assert.ok(!readdirSync(build).some(name => name.startsWith('.csay-')))
  // 第一个目标已替换，第二个目标在发布时遇到同名目录。
  mkdirSync(join(build, '被占用.exe'))
  config([target('一'), target('被占用', '另.csay')])
  write('工具.csay', '公开 整数 数值() { 返回 5; }')
  const old = [read('一.c'), read('一.stamp')]
  assert.match(run(['--build'], false).log, /目录或链接占用/)
  assert.deepEqual([read('一.c'), read('一.stamp')], old)
  assert.ok(!readdirSync(build).includes('被占用.c'))
  assert.ok(statSync(join(build, '被占用.exe')).isDirectory())
  execute('一', '4')
  config(targets, { resources: ['一.exe'] })
  write('一.exe', '保留')
  assert.match(run(['--build'], false).log, /重名/)
  execute('一', '4')
  write('失败.cjs', 'process.exit(1)')
  config(targets, { afterBuild: 'node 失败.cjs' })
  assert.match(run(['--build'], false).log, /构建后命令失败/)
  execute('一', '4')
  execute('三', '4')
  config([target('一')])
  assert.match(run([]).log, /运行输出 ----\s+5/)
  assert.match(run([]).log, /运行输出 ----\s+5/)
  assert.equal(run(['--build', '--debug']).compiles, 1)
  assert.equal(run(['--build', '--debug']).compiles, 0)
  assert.equal(run(['--build', '--debugger']).compiles, 1)
  assert.equal(run(['--build']).compiles, 1)
  resourceRollback()
  unityProject()
  dependencyProject()
  console.log('多目标原生、C#、Unity 生成、依赖失效、钩子和失败回退通过')
}
try {
  write('主.csay', '引 工具; 打印(数值());')
  write('工具.csay', '公开 整数 数值() { 返回 1; }')
  write('另.csay', '打印(8);')
  if (process.argv.includes('--bench')) bench()
  else {
    regression()
    await editorPackage()
  }
} finally {
  rmSync(dir, { recursive: true, force: true, maxRetries: 5 })
}
