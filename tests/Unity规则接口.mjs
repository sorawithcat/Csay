import assert from 'node:assert/strict'
import { fork, spawnSync } from 'node:child_process'
import { once } from 'node:events'
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import { fileURLToPath } from 'node:url'

const cli = fileURLToPath(new URL('../src/cli.ts', import.meta.url))
const root = mkdtempSync(join(tmpdir(), 'csay-rules-'))
const entry = join(root, '订单规则.csay')
const helper = join(root, '价格库.csay')
const target = join(root, 'Assets', '订单接口.cs')
const option = '--unity-bindings=' + target
const moduleFile = join(root, 'Player', '订单规则.csaybc.json')
const hot = '--unity-hot=' + moduleFile
const source = '引 价格库; 整数 私有价() { 返回 底价(); } 公开 整数 计价(整数 数量) { 返回 私有价() * 数量; }'
const read = () => readFileSync(target, 'utf8')
const modified = () => statSync(target, { bigint: true }).mtimeNs
const options = { cwd: root, env: { ...process.env, CSAY_NO_PAUSE: '1', CSAY_TIMINGS: '1' }, windowsHide: true }
function run(status, ...args) {
  const child = spawnSync(process.execPath, [cli, entry, ...args], { ...options, encoding: 'utf8', timeout: 20000 })
  assert.equal(child.status, status, child.error?.message ?? child.stderr)
  return child.stderr
}

async function watch(module) {
  const args = module ? [entry, '--unity-hot=' + module, option, '--watch'] : [entry, option, '--watch']
  const child = fork(cli, args, { ...options, stdio: ['ignore', 'pipe', 'pipe', 'ipc'] })
  child.stdout.resume()
  const exit = once(child, 'exit')
  const lines = createInterface({ input: child.stderr })[Symbol.asyncIterator]()
  async function round(expected) {
    const timeout = setTimeout(() => child.kill(), 20000)
    let output = ''
    try {
      for (;;) {
        const { done, value: line } = await lines.next()
        assert.ok(!done, '监听意外退出或等待超时\n' + output)
        output += line + '\n'
        if (!line.startsWith('{"csay":"hot-build"')) continue
        const event = JSON.parse(line)
        assert.equal(event.published, expected === 'publish', output)
        assert.equal(!!event.hit, expected === 'hit', output)
        return output
      }
    } finally { clearTimeout(timeout) }
  }
  try {
    const stamp = modified()
    await round(module ? 'publish' : 'hit')
    const initial = module && readFileSync(module)
    writeFileSync(helper, '公开 整数 底价() { 返回 3500; }')
    await round(module ? 'publish' : 'hit')
    if (module) assert.notDeepEqual(readFileSync(module), initial)
    const edited = source.replace('* 数量', '* 数量 + 8')
    writeFileSync(entry, edited)
    await round(module ? 'publish' : 'hit')
    assert.equal(modified(), stamp)
    const renamed = source.replaceAll('数量', '件数')
    writeFileSync(entry, renamed)
    await round('publish')
    assert.match(read(), /@计价\(int @件数\)/)
    const good = read()
    const bytes = module && readFileSync(module)
    if (module?.endsWith('.dll')) {
      writeFileSync(entry, edited)
      await round('publish')
      assert.match(read(), /@计价\(int @数量\)/)
      writeFileSync(entry, renamed)
      await round('publish')
      assert.equal(read(), good)
      assert.deepEqual(readFileSync(module), bytes)
    }
    writeFileSync(entry, renamed.replace('私有价() *', '不存在() *'))
    await round('error')
    assert.equal(read(), good)
    if (module) assert.deepEqual(readFileSync(module), bytes)
    assert.ok(!existsSync(target + '.error.txt'))
    writeFileSync(entry, renamed)
    await round('hit')
    if (module) assert.ok(!existsSync(module + '.error.txt'))
    writeFileSync(target, 'class 手写 {}')
    writeFileSync(entry, source)
    assert.match(await round('error'), /保留原文件/)
    assert.equal(read(), 'class 手写 {}')
    if (module) assert.deepEqual(readFileSync(module), bytes)
  } finally {
    if (child.connected) child.disconnect()
    const timer = setTimeout(() => child.kill(), 5000)
    const status = await exit
    clearTimeout(timer)
    assert.deepEqual(status, [0, null])
  }
}

try {
  writeFileSync(helper, '公开 整数 底价() { 返回 3000; }')
  writeFileSync(entry, source)
  run(0, option)
  assert.match(read(), /public int @计价\(int @数量\)/)
  assert.doesNotMatch(read(), /私有价|底价/)
  writeFileSync(target, '\uFEFF' + read().replaceAll('\n', '\r\n'))
  const stamp = modified()
  assert.match(run(0, option), /"hit":true/)
  assert.equal(modified(), stamp)
  const original = read()
  await watch()
  for (const path of [moduleFile, join(root, 'Player', '订单规则.csayhot.dll')]) {
    writeFileSync(target, original)
    writeFileSync(helper, '公开 整数 底价() { 返回 3000; }')
    await watch(path)
  }
  writeFileSync(target + '.error.txt', '手写说明')
  assert.match(run(1, option), /保留原文件/)
  assert.equal(read(), 'class 手写 {}')
  assert.equal(readFileSync(target + '.error.txt', 'utf8'), '手写说明')
  assert.match(run(1, '--unity-bindings=计价.cs'), /同名/)
  run(2, '--unity-bindings=1.cs')
  run(2, '--unity-bindings=')
  run(2, option, option)
  run(2, hot, option, hot)
  run(2, option, '--unity-hot=test.csaycomponent.dll')
  run(2, '--unity-bindings=' + entry)
  assert.equal(readFileSync(entry, 'utf8'), source)
  console.log('Unity 规则接口生成、跨文件监听、签名更新、失败恢复和手写文件保护通过')
} finally {
  rmSync(root, { recursive: true, force: true, maxRetries: 3 })
}
