// 在临时工作区通过真实命令行检测变更。--bench 记录进程启动、文件通知和进程内耗时。
import assert from 'node:assert/strict'
import { fork, spawnSync } from 'node:child_process'
import { once } from 'node:events'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import { setTimeout as delay } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'

const root = mkdtempSync(join(tmpdir(), 'Csay 自动构建-'))
const cli = fileURLToPath(new URL('../src/cli.ts', import.meta.url))
const path = file => join(root, file)
const env = { ...process.env, CSAY_TIMINGS: '1', CSAY_NO_PAUSE: '1' }
for (const key of Object.keys(env)) if (/^CSAY_(?:BUILD_DIR|PROJECT_STACK|UNITY_.*|CC)$/.test(key)) delete env[key]
const options = { cwd: root, windowsHide: true, env, encoding: 'utf8', timeout: 30000 }
const write = (file, text) => writeFileSync(path(file), text)
const read = file => readFileSync(path(file), 'utf8')
const remove = file => rmSync(path(file), { force: true })
function replace(file, text) {
  write(file + '.tmp', text)
  renameSync(path(file + '.tmp'), path(file))
}

async function watch(args, check) {
  const clock = new URL('./固定文件时间.mjs?file=工具.csay', import.meta.url)
  const child = fork(cli, [...args, '--watch'], { cwd: root, env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe', 'ipc'],
    execArgv: process.argv.includes('--bench') ? [] : ['--import', clock.href] })
  const exit = once(child, 'exit')
  const lines = createInterface({ input: child.stderr })[Symbol.asyncIterator]()
  let output = ''
  child.stdout.setEncoding('utf8').on('data', text => { output += text })
  let number = 0
  async function round(status = 0) {
    const events = []
    const timeout = setTimeout(() => child.kill(), 25000)
    try {
      for (;;) {
        const { value, done } = await lines.next()
        assert.ok(!done, '监听意外停止或超时\n' + output)
        if (!value.startsWith('{"csay":')) { output += value + '\n'; continue }
        const item = JSON.parse(value)
        if (item.csay === 'watch-build') {
          assert.equal(item.round, ++number)
          assert.equal(item.status, status, output)
          output = ''
          return { ...item, events, count: stage => events.filter(e => e.csay === stage).length }
        }
        events.push(item)
      }
    } finally { clearTimeout(timeout) }
  }
  let result
  try { await check(round) }
  finally {
    if (child.connected) child.disconnect()
    const timer = setTimeout(() => child.kill(), 5000)
    result = await exit
    clearTimeout(timer)
  }
  assert.deepEqual(result, [0, null], '监听服务未正常关闭')
}

function execute(file, expected) {
  const p = spawnSync(path(file), [], options)
  assert.equal(p.status, 0, p.stderr)
  assert.equal(p.stdout.trim(), String(expected))
}

async function regression() {
  mkdirSync(path('候选'))
  write('候选/入口.csay', '打印(1);')
  const choice = '{"entry":"入口.csay"}'
  await watch(['--project', '候选', '--check'], async round => {
    await round(2)
    write('候选/主.csayproj', choice)
    await round()
    write('候选/无关.txt', '')
    await delay(120)
    write('候选/次.csayproj', choice)
    await round(2)
    remove('候选/次.csayproj')
    await round()
    write('候选/项目.csayproj', '{"entry":"未创建.csay"}')
    await round(2)
    remove('候选/项目.csayproj')
    await round()
  })
  const value = n => `公开 整数 读取() { 返回 ${n}; }`
  await watch(['主.csay', '--check'], async round => {
    await round(2)
    write('主.csay', '引 工具; 打印(读取());')
    await round(1)
    write('工具.csay', value(1))
    await round()
    write('工具.csay', value('x'))
    await round(1)
    write('工具.csay', value(1))
    await round()
    replace('工具.csay', value('缺失'))
    await round(1)
    replace('工具.csay', value(9))
    await round()
    remove('工具.csay')
    await round(1)
    write('工具.csay', value(2))
    await round()
    write('主.csay', '打印(123);')
    const detached = await round()
    assert.equal(detached.inputs, 1)
    write('工具.csay', value(3))
    await delay(120)
    write('主.csay', '打印(漏报);')
    await round(1)
    assert.ok(!existsSync(path('build')))
  })
  const config = options => write('项目.csayproj', JSON.stringify({
    targets: [{ output: '甲', entry: '主.csay' }, { output: '乙', entry: '次.csay' }],
    resources: ['资料'], dependencies: ['公共'], ...options,
  }))
  write('主.csay', '引 工具; 打印(读取());')
  write('次.csay', '打印(10);')
  mkdirSync(path('资料'))
  write('资料/配置.txt', '初版')
  mkdirSync(path('公共'))
  write('公共/库.csay', '打印(123);')
  write('公共/项目.csayproj', JSON.stringify({ entry: '库.csay', output: '库' }))
  config()
  await watch(['--project', '.', '--fast'], async round => {
    assert.equal((await round()).count('native-compile'), 3)
    execute('build/甲.exe', 3)
    write('工具.csay', value(4))
    assert.equal((await round()).count('native-compile'), 1)
    execute('build/甲.exe', 4)
    replace('工具.csay', value('出错'))
    await round(1)
    execute('build/甲.exe', 4)
    replace('工具.csay', value(5))
    await round()
    execute('build/甲.exe', 5)
    replace('公共/库.csay', '打印(321);')
    assert.equal((await round()).count('native-compile'), 1)
    execute('build/deps/1-公共/库.exe', 321)
    replace('资料/配置.txt', '新版')
    assert.equal((await round()).count('native-compile'), 0)
    assert.equal(read('build/资料/配置.txt'), '新版')
    replace('build/甲.stamp', '{}')
    write('资料/配置.txt', '二次更新')
    assert.equal((await round()).count('native-compile'), 1)
    execute('build/甲.exe', 5)
    remove('build/乙.exe')
    write('资料/配置.txt', '三次更新')
    assert.equal((await round()).count('native-compile'), 1)
    execute('build/乙.exe', 10)
    write('资料/新增.txt', '新')
    await round()
    assert.equal(read('build/资料/新增.txt'), '新')
    mkdirSync(path('资料/空目录'))
    await round()
    write('资料/空目录/首份.txt', '空目录新增')
    await round()
    assert.equal(read('build/资料/空目录/首份.txt'), '空目录新增')
    remove('资料/新增.txt')
    await round()
    assert.ok(!existsSync(path('build/资料/新增.txt')))
    write('项目.csayproj', '{')
    await round(2)
    config({ dependencies: [] })
    await round()
    write('次.csay', '打印(20);')
    await round()
    execute('build/乙.exe', 20)
    for (let i = 0; i < 12; i++) write('次.csay', `打印(${i});`)
    await round()
    execute('build/乙.exe', 11)
  })
  config({ dependencies: [] })
  await watch(['--project', '.', '--csharp'], async round => {
    assert.equal((await round()).count('csharp-emit'), 2)
    write('工具.csay', value(6))
    assert.equal((await round()).count('csharp-emit'), 1)
    const old = read('build/甲.cs')
    write('工具.csay', value('x'))
    await round(1)
    assert.equal(read('build/甲.cs'), old)
    replace('工具.csay', value('丢失'))
    await round(1)
    assert.equal(read('build/甲.cs'), old)
    replace('工具.csay', value(7))
    await round()
    assert.notEqual(read('build/甲.cs'), old)
  })
  mkdirSync(path('Assets'))
  mkdirSync(path('ProjectSettings'))
  write('ProjectSettings/ProjectVersion.txt', 'm_EditorVersion: 7000.0')
  write('Assets/移动.csay', '公开 类 移动 : MonoBehaviour { 更新() { 打印(帧间隔()); } }')
  await watch(['Assets/移动.csay', '--unity'], async round => {
    assert.equal((await round()).count('unity-emit'), 1)
    const old = read('build/移动.cs')
    write('Assets/Csay中文别名.json', '{')
    await round(1)
    assert.equal(read('build/移动.cs'), old)
    write('Assets/Csay中文别名.json', '{"类型":[]}')
    await round()
    remove('Assets/Csay中文别名.json')
    await round()
    replace('Assets/移动.csay', '公开 类 移动 : MonoBehaviour { 更新() { 打印(42); } }')
    await round()
    assert.notEqual(read('build/移动.cs'), old)
  })
  // 首轮构建后命令等长改写依赖，必须在下一轮读到新版本。
  write('补写.cjs', `const fs = require('node:fs'); if (!fs.existsSync('完成')) {
    fs.writeFileSync('完成','1'); fs.writeFileSync('工具.csay', ${JSON.stringify(value(8))})
  }`)
  config({ dependencies: [], afterBuild: 'node 补写.cjs' })
  await watch(['--project', '.', '--fast'], async round => {
    await round()
    assert.equal((await round()).count('native-compile'), 1)
    execute('build/甲.exe', 8)
  })
  console.log('单文件与项目监听、引用切换、删除重建、依赖项目、资源、Unity 别名、构建中改动和失败恢复通过')
}

async function benchmark() {
  const median = numbers => numbers.sort((a, b) => a - b)[Math.floor(numbers.length / 2)]
  const functions = Array.from({ length: 800 }, (_, i) => `整数 计算${i}(整数 值) { 返回 值 + 1; }`)
  write('主.csay', functions.join('\n'))
  mkdirSync(path('资料'))
  write('资料/参数.txt', '0')
  const profile = async (name, args, change, verify) => {
    const cold = [], warm = [], inside = []
    await watch(args, async round => {
      await round()
      for (let i = 1; i <= 9; i++) {
        const start = performance.now()
        change(i)
        const result = await round()
        const total = performance.now() - start
        verify(result, i)
        const baseline = performance.now()
        const p = spawnSync(process.execPath, [cli, ...args, '--build'], options)
        const elapsed = performance.now() - baseline
        assert.equal(p.status, 0, p.stdout + p.stderr)
        if (i > 2) {
          cold.push(elapsed)
          warm.push(total)
          inside.push(result.ms)
        }
      }
    })
    console.log(name, '独立进程', median(cold).toFixed(2), 'ms，保存至完成', median(warm).toFixed(2),
      'ms，监听进程内', median(inside).toFixed(2), 'ms')
  }
  await profile('800 函数检查', ['主.csay', '--check'], i => {
    functions[i] = functions[i].replace('+ 1;', '+ 2;')
    write('主.csay', functions.join('\n'))
  }, result => assert.ok(result.events.some(e => e.csay === 'body-check' && e.isolated)))
  write('主.csay', '打印(0);')
  write('项目.csayproj', JSON.stringify({
    resources: ['资料'], targets: Array.from({ length: 20 }, (_, i) => ({ entry: '主.csay', output: '测试' + i })),
  }))
  await profile('20 目标资源更新', ['--project', '.', '--fast'], i => write('资料/参数.txt', String(i)), (result, i) => {
    assert.equal(result.count('native-compile'), 0)
    assert.equal(read('build/资料/参数.txt'), String(i))
  })
  const imports = Array.from({ length: 200 }, (_, i) => {
    write('共享' + i + '.csay', '整数 取值' + i + '() { 返回 ' + i + '; }')
    return '引 共享' + i + ';'
  })
  write('主.csay', imports.join('\n') + '\n打印(取值199());')
  await profile('20 目标共用 200 个依赖的资源更新', ['--project', '.', '--fast'], i => write('资料/参数.txt', '共享' + i), (result, i) => {
    assert.equal(result.count('native-compile'), 0)
    assert.equal(read('build/资料/参数.txt'), '共享' + i)
  })
  execute('build/测试19.exe', 199)
  write('主.csay', '打印(0);')
  // 使用两个构建目录，让独立命令也确实经历源码变化和编译。
  env.CSAY_BUILD_DIR = path('监听构建')
  const args = ['主.csay', '--fast']
  const independent = [], watched = [], compile = []
  await watch(args, async round => {
    await round()
    for (let i = 1; i <= 9; i++) {
      const start = performance.now()
      write('主.csay', `打印(${i});`)
      const result = await round()
      const saved = performance.now() - start
      assert.equal(result.count('native-compile'), 1)
      execute('监听构建/主.exe', i)
      const baseline = performance.now()
      const p = spawnSync(process.execPath, [cli, ...args, '--build'], { ...options, env: { ...env, CSAY_BUILD_DIR: path('单独构建') } })
      const elapsed = performance.now() - baseline
      assert.equal(p.status, 0, p.stdout + p.stderr)
      assert.match(p.stderr, /"csay":"native-compile"/)
      execute('单独构建/主.exe', i)
      if (i > 2) { independent.push(elapsed); watched.push(saved); compile.push(result.ms) }
    }
  })
  console.log('单文件原生重编', '独立进程', median(independent).toFixed(2), 'ms，保存至完成', median(watched).toFixed(2),
    'ms，监听进程内', median(compile).toFixed(2), 'ms')
}

try {
  if (process.argv.includes('--bench')) await benchmark()
  else await regression()
} finally { rmSync(root, { recursive: true, force: true, maxRetries: 5 }) }
