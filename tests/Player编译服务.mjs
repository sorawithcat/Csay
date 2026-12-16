// node tests/Player编译服务.mjs [--bench]
import assert from 'node:assert/strict'
import { execFileSync, fork } from 'node:child_process'
import { once } from 'node:events'
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import { setTimeout as delay } from 'node:timers/promises'
import { HotCompileSession, runHotBuild } from '../src/unity-hot.ts'
import { generateCSharp } from '../src/csharp.ts'
import { loadProgram, RuleLoader } from '../src/loader.ts'
import { createDependencyCache } from '../src/source-cache.ts'

const root = mkdtempSync(join(tmpdir(), 'Csay 交替编译-'))
const managed = join(root, 'Managed')
const core = join(managed, 'UnityEngine.CoreModule.dll')
const stub = readFileSync('tests/Player~/UnityStubs.cs', 'utf8')
const rotation = readFileSync('examples/Unity/热重载/自动旋转.csay', 'utf8')
const session = new HotCompileSession()
const component = join(root, '旋转.csaycomponent.dll')
const rule = join(root, '规则.csayhot.dll')
let generated = 0
let generatedSource
const roslyn = session.compiler.compile.bind(session.compiler)
session.compiler.compile = (...args) => {
  generated++
  generatedSource = args[0]
  return roslyn(...args)
}

function engine(text, name) {
  const folder = join(root, name)
  mkdirSync(folder)
  writeFileSync(join(folder, 'UnityStubs.cs'), text)
  writeFileSync(join(folder, 'UnityEngine.CoreModule.csproj'), `<Project Sdk="Microsoft.NET.Sdk">
    <PropertyGroup><TargetFramework>net9.0</TargetFramework><NuGetAudit>false</NuGetAudit></PropertyGroup>
  </Project>`)
  execFileSync('dotnet', ['build', '-v:q', '-c', 'Release'], { cwd: folder, windowsHide: true, stdio: 'inherit' })
  return join(folder, 'bin/Release/net9.0/UnityEngine.CoreModule.dll')
}

function replace(file, dest = core) {
  copyFileSync(file, dest + '.new')
  renameSync(dest + '.new', dest)
}

async function compile(target, source, confirm = async () => true, expected = 0) {
  const entry = join(root, target === component ? '旋转.csay' : '规则.csay')
  if (source !== undefined) writeFileSync(entry, source)
  const log = []
  const player = { session, signal: new AbortController().signal, reused: false, confirm, log: text => log.push(text) }
  const code = await runHotBuild(entry, target, false, false, player)
  assert.equal(code, expected, log.join('\n'))
  return { reused: player.reused, message: log.join('\n') }
}

function turn(value) { return rotation.replace('90 *', value + ' *') }
function price(value) { return `公开 整数 单价(整数 个数) { 返回 个数 * ${value}; }` }

async function watch(target, text, valid, missing) {
  const entry = join(root, '监听.csay')
  const helper = join(root, '监听价格.csay')
  if (!valid) {
    text = '引 监听价格; ' + text.replace('90', '价格()')
    writeFileSync(helper, '整数 价格() { 返回 90; }')
  }
  writeFileSync(entry, text)
  const child = fork(new URL('../src/cli.ts', import.meta.url), [entry, '--unity-hot=' + target, '--watch'], {
    execArgv: ['--import', new URL('./固定文件时间.mjs?file=监听价格.csay', import.meta.url).href],
    cwd: root, env: { ...process.env, CSAY_TIMINGS: '1', CSAY_NO_PAUSE: '1' },
    stdio: ['ignore', 'pipe', 'pipe', 'ipc'], windowsHide: true,
  })
  const exit = once(child, 'exit')
  const lines = createInterface({ input: child.stderr })[Symbol.asyncIterator]()
  child.stdout.resume()
  const error = target + '.error.txt'
  const modified = () => statSync(target, { bigint: true }).mtimeNs
  async function round(status) {
    const timeout = setTimeout(() => child.kill(), 20000)
    try {
      for (;;) {
        const { done, value } = await lines.next()
        assert.ok(!done, '监听退出或等待超时')
        if (!value.startsWith('{"csay":"hot-build"')) continue
        const event = JSON.parse(value)
        assert.equal(event.published, status === 'publish', existsSync(error) ? readFileSync(error, 'utf8') : value)
        assert.equal(!!event.hit, status === 'same')
        assert.equal(existsSync(error), status === 'error')
        return event
      }
    } finally { clearTimeout(timeout) }
  }
  try {
    await round('publish')
    const stamp = modified()
    const bytes = readFileSync(target)
    writeFileSync(entry, text + '\n// 说明')
    assert.equal((await round('same')).skippedAnalysis, true)
    assert.equal(modified(), stamp)
    if (!valid) {
      writeFileSync(helper, '整数 价格() { 返回 90; } ／／ 价格说明')
      assert.equal((await round('same')).skippedAnalysis, true)
      assert.equal(modified(), stamp)
      for (const price of [72, 73]) {
        writeFileSync(helper, `整数 价格() { 返回 90; }\n整数 备用价() { 返回 ${price}; }`)
        await round('same')
        assert.equal(modified(), stamp)
      }
    }
    writeFileSync(entry, text + '\n/*')
    await round('error')
    writeFileSync(entry, text)
    await round('same')
    assert.equal(modified(), stamp)
    if (valid) {
      replace(missing)
      await round('error')
      assert.match(readFileSync(error, 'utf8'), /Rotate/)
      replace(valid)
      await round('same')
      assert.equal(modified(), stamp)
      renameSync(managed, managed + '.old')
      await round('error')
      renameSync(managed + '.old', managed)
      await round('same')
    }
    writeFileSync(target, '损坏')
    writeFileSync(entry, text + '\n// 重新生成')
    await round('publish')
    assert.deepEqual(readFileSync(target), bytes)
    if (valid) writeFileSync(entry, text.replace('90', '91'))
    else writeFileSync(helper, '整数 价格() { 返回 91; }')
    await round('publish')
    assert.ok(!readFileSync(target).equals(bytes))
    if (!valid) {
      writeFileSync(helper, '整数 价格() { 返回 90; }')
      await round('publish')
      assert.deepEqual(readFileSync(target), bytes)
    }
  } finally {
    if (child.connected) child.disconnect()
    const timer = setTimeout(() => child.kill(), 5000)
    const status = await exit
    clearTimeout(timer)
    assert.deepEqual(status, [0, null])
  }
}

async function playerPipe() {
  const entry = join(root, '管道.csay'), helper = join(root, '管道价格.csay')
  const target = join(root, '管道.csaybc.json')
  writeFileSync(entry, '引 管道价格; ' + price('进价()'))
  const save = value => writeFileSync(helper, `整数 进价() { 返回 ${value}; }`)
  save(90)
  const child = fork(new URL('../src/unity-player-compiler.ts', import.meta.url), [], {
    execArgv: ['--import', new URL('./固定文件时间.mjs?file=管道价格.csay', import.meta.url).href],
    env: { ...process.env, TEMP: root, TMP: root, TMPDIR: root },
    cwd: root, stdio: ['pipe', 'pipe', 'inherit', 'ipc'], windowsHide: true,
  })
  const closed = once(child, 'exit')
  const timeout = setTimeout(() => child.kill(), 20000)
  const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]()
  const request = output => ['build', ...[entry, output].map(path => Buffer.from(path).toString('base64'))].join('\t') + '\n'
  async function compile(expected, edit, output = target) {
    child.stdin.write(request(output))
    let { value } = await lines.next()
    if (value === 'ready') {
      if (edit) {
        save(edit)
        await delay(80)
      }
      child.stdin.write('publish\n')
      value = (await lines.next()).value
    }
    const [status, message] = value.split('\t')
    const text = Buffer.from(message, 'base64').toString()
    assert.equal(status, expected, text)
    return text
  }
  let before
  try {
    await compile('ok')
    before = readFileSync(target)
    await compile('cached')
    save(91)
    await delay(80)
    assert.match(await compile('error', 92), /发生变化/)
    assert.deepEqual(readFileSync(target), before)
    await compile('ok')
    assert.notDeepEqual(readFileSync(target), before)
    save(90)
    await delay(80)
    await compile('ok')
    assert.deepEqual(readFileSync(target), before)
    console.log('Player 编译管道等长覆写、发布前修改、保留旧模块与恢复通过')
    const dll = join(root, '管道.csayhot.dll')
    child.stdin.write(request(dll))
    const until = Date.now() + 10000
    const preparing = () => readdirSync(root).some(name => name.startsWith('csay-roslyn-') &&
      existsSync(join(root, name, 'Host.cs')))
    while (!preparing() && Date.now() < until) await delay(10)
    assert.ok(preparing(), '未启动本机 SDK')
    child.stdin.write('cancel\n')
    const [status, message] = (await lines.next()).value.split('\t')
    assert.equal(status, 'error')
    assert.match(Buffer.from(message, 'base64').toString(), /取消/)
    assert.ok(!existsSync(dll) && !existsSync(dll + '.error.txt'))
    await compile('ok', undefined, dll)
    assert.equal(readFileSync(dll).toString('ascii', 0, 2), 'MZ')
    await compile('cached', undefined, dll)
    console.log('Player 首次编译 DLL 中断后在同一会话恢复生成与复用通过')
    save(93)
    await delay(80)
    child.stdin.write(request(target))
    assert.equal((await lines.next()).value, 'ready')
  } finally {
    child.stdin.end()
    if (child.connected) child.disconnect()
    const result = await closed
    clearTimeout(timeout)
    assert.deepEqual(result, [0, null])
  }
  assert.deepEqual(readFileSync(target), before)
  console.log('Player 关闭编译管道时取消待发布版本并退出通过')
}

async function bench(repeat) {
  const samples = []
  const outputs = new Map()
  for (let i = 0; i < 15; i++) {
    const n = repeat ? 30 + i % 3 : 100 + i
    const start = performance.now()
    for (const [target, text] of [[component, turn(n)], [rule, price(n)]]) {
      const result = await compile(target, text)
      assert.equal(result.reused, false, '不同源码的产物必须更新')
    }
    if (i >= 4) samples.push(performance.now() - start)
    for (const target of [component, rule]) {
      const data = readFileSync(target)
      const key = target + n
      if (outputs.has(key)) assert.deepEqual(data, outputs.get(key))
      else {
        for (const earlier of outputs.values()) assert.ok(!earlier.equals(data), '修改常量应生成不同 DLL')
        outputs.set(key, data)
      }
    }
  }
  samples.sort((a, b) => a - b)
  console.log(repeat ? '三个版本来回切换' : '每轮修改两个文件', '双文件中位数', samples[5].toFixed(2), 'ms，P95', samples[10].toFixed(2), 'ms')
}

async function benchImport() {
  const helper = join(root, '优惠.csay')
  const library = join(root, '价目.csay')
  const source = '引 价目; 公开 整数 报价() { 返回 计价799(); }'
  const contents = '引 优惠;\n' + Array.from({ length: 800 }, (_, n) =>
    `公开 整数 计价${n}() { 返回 ${n} + 抵扣(); }`).join('\n')
  for (const [target, direct] of [[rule, false], [join(root, '清单.csaybc.json'), false], [rule, true]]) {
    writeFileSync(library, contents)
    const samples = []
    let expected, hits = 0
    const initial = generated
    for (let i = 0; i < 26; i++) {
      if (direct) writeFileSync(library, contents.replace('399 + 抵扣(); }', `399 + 抵扣(); } // 说明 ${i}`))
      else writeFileSync(helper, `公开 整数 抵扣() { 返回 8; } // 说明 ${i}`)
      const start = performance.now()
      const result = await compile(target, i ? undefined : source)
      const elapsed = performance.now() - start
      if (i >= 5) samples.push(elapsed)
      if (result.reused) hits++
      const data = readFileSync(target)
      if (!i) expected = data
      else assert.deepEqual(data, expected)
    }
    samples.sort((a, b) => a - b)
    console.log(target === rule ? 'DLL' : '字节码', direct ? '800 函数库中间改注释，中位数' : '800 函数间接引用只改注释，中位数', samples[10].toFixed(3),
      'ms，P95', samples[19].toFixed(3), 'ms，复用', hits, '次，C# 提交', generated - initial, '次')
  }
}

async function compareRuleEdits() {
  const incremental = new RuleLoader(createDependencyCache(8))
  const entry = join(root, '对照.csay')
  const helper = join(root, '金额.csay')
  const target = join(root, '对照.csaybc.json')
  const fresh = join(root, '完整.csaybc.json')
  let count = 0
  async function compare(text, lib, valid = true, bytecode = valid) {
    writeFileSync(entry, text)
    if (lib !== undefined) writeFileSync(helper, lib)
    const complete = loadProgram(entry, { trackSources: true })
    const changed = incremental.load(entry, {})
    assert.deepEqual(changed.diags, complete.diags, text)
    assert.deepEqual(changed.unit, complete.unit)
    assert.equal(!changed.diags.some(d => d.severity === 'error'), valid, JSON.stringify(changed.diags))
    if (valid) {
      const cs = loaded => generateCSharp(loaded.unit, { hotEntry: entry })
      assert.equal(cs(changed), cs(complete))
    }
    async function build(output, channel) {
      const log = []
      const status = await runHotBuild(entry, output, false, false, {
        session: channel, signal: new AbortController().signal, reused: false,
        log(value) { log.push(value) }, confirm: async () => true,
      })
      assert.equal(status, bytecode ? 0 : 1, log.join('\n'))
      return log
    }
    const before = existsSync(target) ? readFileSync(target) : undefined
    const log = await build(target, session)
    const cold = new HotCompileSession()
    try {
      const reference = await build(fresh, cold)
      if (bytecode) assert.deepEqual(readFileSync(target), readFileSync(fresh))
      else {
        assert.deepEqual(log, reference)
        if (before) assert.deepEqual(readFileSync(target), before)
      }
    } finally { cold.dispose() }
    count++
    return changed.unit
  }
  const text = '引 金额;\n公开 整数 报价(整数 数) { 返回 计价(数); }\n公开 整数 合计() { 返回 报价(10); }'
  const lib = '整数 计价(整数 数, 整数 单价 = 3) { 返回 数 * 单价; }\n整数 计价(文本 名称) { 返回 7; }'
  const first = await compare(text, lib)
  const fixed = first.stmts[1].body
  for (const n of [1, 22, 333, 42, 7]) {
    const next = await compare(text, lib.replace('数 * 单价', '数 * 单价 + ' + n))
    assert.equal(next, first, '只改一个函数体时应复用已检查的声明')
    assert.equal(next.stmts[1].body, fixed)
  }
  await compare(text.replace('计价(数)', '计价("茶")'))
  await compare(text.replace('计价(数)', '计价(单价: 2, 数: 数)'))
  await compare(text.replace('计价(数)', '计价(真)'), undefined, false)
  await compare(text.replace('计价(数)', '未定义(数)'), undefined, false)
  await compare(text.replace('计价(数)', '计价(数'), undefined, false)
  await compare(text, lib)
  await compare(text, lib.replace('= 3', '= 5'))
  await compare(text, lib.split('\n').reverse().join('\n'))
  await compare(text, lib.replace('{ 返回 数', '{\n 返回 数'))
  await compare(text, lib.replace('\n', ' '))
  await compare(text, lib.replace('\n', ' ').replace('数 * 单价', '数 * 单价 + 12345'))
  await compare(text.replace('报价(10)', '报价(21)'), lib.replace('返回 7', '返回 9'))
  await compare(text, lib.replace('整数 计价(整数', '私有 整数 计价(整数'), false)
  await compare(text, lib)
  const nullable = '公开 整数 长度() { 返回 读取("梨"); }\n整数 读取(文本 名) { 返回 名.长度; }'
  await compare(nullable)
  assert.equal(JSON.parse(readFileSync(target)).version, 2)
  await compare(nullable.replace('名.长度', '1'))
  assert.equal(JSON.parse(readFileSync(target)).version, 1)
  for (const [expression, format] of [
    ['(整数)9007199254740993', 3], ['(整数)18446744073709551615', 3], ['名.长度', 2],
    ['(整数)名', 3], ['1', 1],
  ]) {
    await compare(nullable.replace('名.长度', expression))
    assert.equal(JSON.parse(readFileSync(target)).version, format)
  }
  await compare('公开 整数 读取(无符号长整数 号) { 返回 1; }')
  assert.equal(JSON.parse(readFileSync(target)).version, 3)
  await compare('公开 整数 读取(长整数 号) { 返回 1; }')
  assert.equal(JSON.parse(readFileSync(target)).version, 3)
  await compare(nullable)
  await compare(nullable.replace('"梨"', '空'), undefined, false)
  await compare(nullable)
  await compare(nullable.replace('名.长度', '文本长度(名)'))
  await compare(nullable.replace('名.长度', '名[0].长度'))
  await compare(nullable.replace('名.长度', '转大写(名).长度'), undefined, true, false)
  const loop = '公开 整数 计数(文本 名) { 整数 n = 0; 遍历 (字 在 名) { n += 字.长度; } 返回 n; }'
  await compare(loop)
  await compare(loop.replace('n = 0', 'n = 1'))
  const entryPoint = '引 金额;\n公开 整数 求值() { 返回 计价(); }'
  const shared = [
    '整数 甲() { 返回 11; }',
    '整数 乙() { 返回 22; }',
    '整数 计价() { 返回 甲(); }',
    '整数 多余() { 返回 (整数)18446744073709551615; }',
  ].join('\n')
  for (const name of ['甲', '乙', '多余', '甲']) {
    await compare(entryPoint, shared.replace('返回 甲()', '返回 ' + name + '()'))
    const module = JSON.parse(readFileSync(target))
    assert.equal(module.version, name === '多余' ? 3 : 1)
    assert.deepEqual(module.functions.map(fn => fn.name).sort(), [name, '计价', '求值'].sort())
    for (const fn of module.functions) {
      const call = fn.code.find(inst => inst.op === 'call')
      if (fn.name !== name) assert.equal(module.functions[call.arg].name, fn.name === '求值' ? '计价' : name)
    }
  }
  await compare(entryPoint, shared.replace('返回 22', '返回 未定义'), false)
  await compare(entryPoint, shared)
  console.log('增量与完整编译的诊断、语法树、C# 源码及字节码一致', count, '次对照')
}

async function linkEdits(target) {
  const file = join(root, '积分库.csay')
  const source = '引 积分库;\n公开 整数 查分() { 返回 结算(); }'
  const library = '整数 新价() { 返回 10; }\n整数 旧价() { 返回 20; }\n整数 结算() { 返回 新价(); }'
  writeFileSync(file, library)
  await compile(target, source)
  const before = readFileSync(target)
  const time = statSync(target, { bigint: true }).mtimeNs
  const submissions = generated
  writeFileSync(file, library.replace('20', '30'))
  await compile(target, undefined, async () => false, 1)
  assert.ok((await compile(target)).reused, '改动入口未使用的函数不应触发游戏换版')
  assert.equal(generated, submissions, '只改未使用的函数仍然提交了 C#')
  assert.equal(statSync(target, { bigint: true }).mtimeNs, time)
  writeFileSync(file, library.replace('20', '35'))
  await compile(target, undefined, async () => {
    writeFileSync(target, '发布确认时外部覆盖')
    return true
  }, 1)
  assert.equal((await compile(target)).reused, false)
  assert.deepEqual(readFileSync(target), before)
  writeFileSync(file, library.replace('20', '40'))
  writeFileSync(target, '外部覆盖')
  assert.equal((await compile(target)).reused, false)
  assert.deepEqual(readFileSync(target), before)
  writeFileSync(file, library.replace('20', '50'))
  await compile(target, undefined, async () => {
    writeFileSync(file, library.replace('10', '12'))
    return true
  }, 1)
  assert.equal((await compile(target)).reused, false)
  assert.ok(!readFileSync(target).equals(before))
  writeFileSync(file, library)
  await compile(target)
  writeFileSync(file, library.replace('20', '缺失'))
  assert.match((await compile(target, undefined, undefined, 1)).message, /缺失/)
  assert.deepEqual(readFileSync(target), before)
  writeFileSync(file, library.replace('返回 新价()', '返回 旧价()'))
  assert.equal((await compile(target)).reused, false)
  assert.ok(!readFileSync(target).equals(before))
  writeFileSync(file, library)
  await compile(target)
  assert.deepEqual(readFileSync(target), before)
}

async function pricingEdits() {
  const file = join(root, '分档.csay')
  const entry = '引 分档; 公开 整数 报价(整数 量) { 返回 计价(量) + 折扣(量) + 折扣(-3); }'
  const source = (threshold, expr) =>
    '整数 计价(整数 数) { 若 (数 <= -3) 返回 -数; 返回 数 * 2; }\n' +
    `整数 折扣(整数 数) { 若 (数 <= ${threshold}) 返回 ${expr}; 返回 数 * 3; }`
  // 只改同一行的阈值和运算符，确保不会复用旧函数体的合并结果。
  for (const [threshold, expr, folded] of [
    [-3, '-数', true], [-4, '-数', true], [-3, '9 / 数', false], [-3, '数 * 3', true],
  ]) {
    writeFileSync(file, source(threshold, expr))
    assert.equal((await compile(rule, entry)).reused, false)
    assert.equal(!generatedSource.includes('折扣('), folded)
    if (threshold === -4) {
      assert.ok(generatedSource.includes('if (量 < -3)') && generatedSource.includes('if (量 < -2)'))
    } else if (folded) {
      assert.equal(generatedSource.split('量 <= ').length, 2)
      assert.ok(generatedSource.includes(expr === '-数' ? '(3)' : '(-9)'))
    }
  }
  console.log('连续调整分档、常量实参和切换可抛错运算通过')
}

async function benchDispatch(mode) {
  const conditions = mode === '若'
  const body = Array.from({ length: 800 }, (_, i) => {
    const label = conditions ? `若 (件 <= ${2 * i + 1})` : `情况 ${2 * i}..${2 * i + 1}:`
    return `${label} 返回 件 * ${1000 + i};`
  }).join('\n')
  const source = '公开 整数 求值(整数 件) {\n' + (conditions ? '若 (件 < 0) 返回 0;' : '选择 (件) {') +
    '\n' + body + '\n' + (conditions ? '返回 0;' : '默认: 返回 0;\n}') + '\n}'
  for (const target of [join(root, '分档.csaybc.json'), rule]) {
    const samples = []
    for (let i = 0; i < 26; i++) {
      writeFileSync(join(root, '规则.csay'), source.replace('* 1399;', '* ' + (2000 + i) + ';'))
      const start = performance.now()
      const result = await compile(target)
      if (i >= 5) samples.push(performance.now() - start)
      assert.equal(result.reused, false)
      if (target === rule) {
        const slopes = generatedSource.match(/系数 = new int\[\] \{ ([\d,]+) \}/)[1].split(',').map(Number)
        assert.equal(slopes.length, 802)
        assert.deepEqual(slopes.slice(399, 402), [1398, 2000 + i, 1400])
      } else {
        const module = JSON.parse(readFileSync(target, 'utf8'))
        assert.equal(module.version, 1)
        const code = module.functions[0].code
        assert.ok(code.some(op => op.op === 'literal' && op.text === String(2000 + i)))
        assert.equal(code[1].text, '800')
      }
    }
    samples.sort((a, b) => a - b)
    console.log(target === rule ? 'DLL' : '字节码', mode, '单函数 800 档，中位数', samples[10].toFixed(3),
      'ms，P95', samples[19].toFixed(3), 'ms，产物', statSync(target).size, 'B')
  }
}

async function benchEdits(wide = false, mode = '调用一个') {
  const library = join(root, '算法.csay')
  const type = wide ? '无符号长整数' : '整数'
  const base = wide ? 18446744073709549000n : 0n
  const all = mode !== '调用一个'
  const dynamic = all && mode !== '全部常量'
  const entry = all
    ? `引 算法; 公开 整数 求值(${dynamic ? '整数 份数' : ''}) { 整数 总分 = 0;\n` +
      Array.from({ length: 800 }, (_, i) => `总分 += 计算${i}(${dynamic ? '份数' : '10'});`).join('\n') + '\n返回 总分; }'
    : `引 算法; 公开 ${type} 求值() { 返回 计算399(10); }`
  const guard = i => mode === '相同分支' ? '若 (参数 < 0) 返回 0; '
    : mode === '不等距分支' ? `若 (参数 < ${i * i}) 返回 0; `
    : mode === '不同分支' ? `若 (参数 < ${i}) 返回 0; ` : ''
  const shared = Array.from({ length: 800 }, (_, i) =>
    `${type} 计算${i}(${type} 参数) { ${guard(i)}返回 参数 * ${base + BigInt(1000 + i)}; }`).join('\n')
  for (const target of [join(root, '计算.csaybc.json'), rule]) {
    const samples = []
    let previous
    for (let i = 0; i < 26; ++i) {
      const factor = String(base + BigInt(2000 + i))
      writeFileSync(library, shared.replace(`* ${base + 1399n};`, `* ${factor};`))
      const start = performance.now()
      const result = await compile(target, i ? undefined : entry)
      if (i >= 5) samples.push(performance.now() - start)
      assert.equal(result.reused, false)
      const bytes = readFileSync(target)
      if (previous) assert.ok(!bytes.equals(previous))
      previous = bytes
      if (target === rule && all) {
        assert.equal(generatedSource.includes('计算399('), false)
        const coefficient = 1119600 - 1399 + Number(factor)
        assert.ok(generatedSource.includes(String(dynamic ? coefficient : coefficient * 10)))
        if (mode === '不同分支' || mode === '不等距分支') {
          assert.equal(generatedSource.includes('Array.BinarySearch'), mode === '不等距分支')
          const slopes = generatedSource.match(/系数 = new int\[\] \{ ([\d,]+) \}/)[1].split(',').map(Number)
          assert.equal(slopes.length, 801)
          for (let j = 0; j < 800; ++j) assert.equal(slopes[j + 1] - slopes[j], j === 399 ? Number(factor) : j + 1000)
        }
        if (mode === '相同分支') assert.equal(generatedSource.split('份数 < ').length, 2)
      } else if (target !== rule) {
        const module = JSON.parse(bytes)
        assert.equal(module.functions.length, all ? 801 : 2)
        assert.equal(module.version, wide ? 3 : 1)
        const fn = module.functions.find(f => f.name === '计算399')
        assert.ok(fn.code.some(op => op.op === 'literal' && op.text === factor))
      }
    }
    samples.sort((a, b) => a - b)
    console.log(target === rule ? 'DLL' : '字节码', type, mode,
      '800 函数修改单个函数体，中位数', samples[10].toFixed(3),
      'ms，P95', samples[19].toFixed(3), 'ms，产物', previous.length, 'B')
    if (mode === '不同分支') {
      const extra = n => shared + `\n整数 备用() { 返回 ${n}; }`
      writeFileSync(library, extra(100))
      await compile(target)
      const submitted = generated
      const modified = statSync(target, { bigint: true }).mtimeNs
      samples.length = 0
      for (let i = 0; i < 26; i++) {
        writeFileSync(library, extra(200 + i))
        const start = performance.now()
        assert.ok((await compile(target)).reused)
        if (i >= 5) samples.push(performance.now() - start)
        assert.equal(statSync(target, { bigint: true }).mtimeNs, modified)
      }
      assert.equal(generated, submitted)
      samples.sort((a, b) => a - b)
      console.log(target === rule ? 'DLL' : '字节码', '保留 800 个函数，只修改备用函数，中位数',
        samples[10].toFixed(3), 'ms，P95', samples[19].toFixed(3), 'ms，写入 0 次')
    }
  }
}

async function importEdits(target) {
  const library = join(root, '折扣.csay')
  const nested = join(root, '底价.csay')
  const entry = '引 折扣; 公开 整数 单价(整数 个数) { 返回 个数 * 折扣价(); }'
  const middle = '引 底价; 整数 折扣价() { 返回 底价(); }'
  const base = '整数 底价() { 返回 40; }'
  writeFileSync(library, middle)
  writeFileSync(nested, base)
  await compile(target, entry)
  const original = readFileSync(target)
  const time = statSync(target, { bigint: true }).mtimeNs
  const count = generated
  writeFileSync(nested, base + ' // 第一处')
  writeFileSync(library, middle + ' /* 第二处 */')
  assert.ok((await compile(target, entry + ' ／／ 第三处')).reused)
  assert.equal(generated, count, '入口和多级引用同时改注释不应提交 C#')
  assert.equal(statSync(target, { bigint: true }).mtimeNs, time)
  writeFileSync(nested, base + ' // 第二处 /* 仍属于行注释')
  assert.ok((await compile(target)).reused)
  writeFileSync(nested, base + ' // 第二处\r/*')
  assert.match((await compile(target, undefined, undefined, 1)).message, /没有闭合/)
  writeFileSync(nested, '整数 底价() { // 价格\r\n返回 40; }')
  await compile(target)
  writeFileSync(nested, '整数 底价() { // 价格调整\r\n返回 40; }')
  assert.ok((await compile(target)).reused)
  writeFileSync(nested, '整数 底价() { // 价格调整\r\n返回 41; }')
  assert.equal((await compile(target)).reused, false, '注释下方的代码变化不能跳过')
  writeFileSync(nested, base)
  await compile(target)
  assert.deepEqual(readFileSync(target), original)
  writeFileSync(nested, base + ' /*')
  assert.match((await compile(target, undefined, undefined, 1)).message, /没有闭合/)
  assert.deepEqual(readFileSync(target), original)
  rmSync(nested)
  assert.match((await compile(target, undefined, undefined, 1)).message, /找不到/)
  writeFileSync(nested, base)
  assert.ok((await compile(target)).reused)
  writeFileSync(library, middle + ' // 再次修改')
  writeFileSync(nested, base.replace('40', '41'))
  await compile(target, undefined, async () => false, 1)
  assert.deepEqual(readFileSync(target), original, '取消时不应覆盖模块')
  assert.equal((await compile(target)).reused, false)
  assert.ok(!readFileSync(target).equals(original))
  const current = generated
  writeFileSync(nested, '\n' + base.replace('40', '41'))
  await compile(target)
  if (target === rule) assert.equal(generated, current + 1, '移动代码必须更新调试行号')
  writeFileSync(nested, base.replace('40', '42'))
  const changed = await compile(target, undefined, async () => {
    writeFileSync(library, middle.replace('底价()', '底价() + 1'))
    return true
  }, 1)
  assert.match(changed.message, /引用发生变化/)
  await compile(target)
}

async function undo() {
  const library = join(root, '折扣.csay')
  const first = '引 折扣; 公开 整数 单价(整数 个数) { 返回 个数 * 折扣价(); }'
  const second = price(25)
  writeFileSync(library, '公开 整数 折扣价() { 返回 42; }')
  await compile(rule, first)
  const original = readFileSync(rule)
  await compile(rule, second)
  const edited = readFileSync(rule)
  assert.ok(!original.equals(edited))
  const before = generated
  await compile(rule, first, async () => false, 1)
  assert.deepEqual(readFileSync(rule), edited, '取消撤销后应保留当前版本')
  await compile(rule, first)
  assert.deepEqual(readFileSync(rule), original)
  await compile(rule, second)
  assert.deepEqual(readFileSync(rule), edited)
  assert.equal(generated, before, '撤销和重做时仍然生成了 C#')
  await compile(rule, first, async () => {
    writeFileSync(library, '公开 整数 折扣价() { 返回 43; }')
    return true
  }, 1)
  assert.deepEqual(readFileSync(rule), edited)
  await compile(rule, first)
  assert.equal(generated, before + 1)
  assert.ok(!readFileSync(rule).equals(original), '撤销后使用了旧依赖')
  console.log('撤销、重做、取消发布和引用变化通过')
}

try {
  await playerPipe()
  await compareRuleEdits()
  await pricingEdits()
  for (const target of [rule, join(root, '积分.csaybc.json')]) await linkEdits(target)
  console.log('未用函数改动、错误诊断、切换依赖和恢复通过')
  process.env.CSAY_UNITY_MANAGED = managed
  process.env.CSAY_UNITY_RUNTIME = '9'
  mkdirSync(managed)
  const valid = engine(stub, '正常')
  const missing = engine(stub.replace('void Rotate(', 'void NewRotate('), '缺少旋转')
  replace(valid)
  // 同一进程里反复切换运行时模板。同步入口也可以构造组合并保存到字段。
  for (const [method, tracked] of [
    ['启动() { 工作 = 全部完成([让出()]); }', false],
    ['异步 启动() { 等待 全部完成([让出()]); }', true],
    ['启用() { 工作 = 全部完成([延时(1)]); }', false],
    ['异步 启用() { 工作 = 等待 任一完成([让出()]); }', true],
  ]) {
    await compile(component, '公开 类 旋转 : MonoBehaviour { 公开 任务 工作; ' + method + ' }')
    assert.equal(generatedSource.includes('class 等待链'), tracked)
    assert.equal(generatedSource.includes('等待链.组合('), tracked)
  }
  console.log('常驻编译服务同步与异步组件交替生成通过')
  const scoped = '命名空间 商店.界面 { ' + rotation + ' }'
  await compile(component, scoped)
  const current = readFileSync(component)
  for (const [source, reason] of [
    ['命名空间 商店 { 公开 类 账单 {} 公开 类 订单 {} }', /商店.账单、商店.订单/],
    ['命名空间 甲区 { 公开 类 旋转 {} } 命名空间 乙区 { 公开 类 旋转 {} }', /甲区.旋转、乙区.旋转/],
    ['命名空间 商店 { 公开 类 旋转 { 公开 旋转(整数 速度) {} } }', /商店.旋转.*无参构造器/],
    ['命名空间 商店 { 私有 类 旋转 {} }', /需要一个公开/],
  ]) {
    const failure = await compile(component, source, undefined, 1)
    assert.match(failure.message, reason)
    assert.deepEqual(readFileSync(component), current, '候选错误时不应覆盖可运行的组件')
  }
  await compile(component, scoped + '\n公开 类 旋转 : MonoBehaviour { 更新() {} }')
  console.log('组件入口筛选、重名歧义、构造器诊断及失败保留通过')
  await compile(component, rotation)
  if (process.argv.includes('--bench')) {
    await benchEdits()
    await benchEdits(true)
    await benchEdits(false, '全部常量')
    await benchEdits(false, '运行时参数')
    await benchEdits(false, '相同分支')
    await benchEdits(false, '不同分支')
    await benchEdits(false, '不等距分支')
    await benchDispatch('若')
    await benchDispatch('选择')
    await benchImport()
    await bench(false)
    await bench(true)
    await compile(component, rotation)
  }
  const saved = readFileSync(component)
  assert.equal((await compile(component)).reused, true)
  replace(missing)
  const broken = await compile(component, undefined, undefined, 1)
  assert.match(broken.message, /Rotate/)
  assert.deepEqual(readFileSync(component), saved)
  replace(valid)
  await compile(component)
  assert.deepEqual(readFileSync(component), saved)
  const stale = await compile(component, turn(55), async () => { replace(missing); return true }, 1)
  assert.match(stale.message, /引用/)
  assert.deepEqual(readFileSync(component), saved)
  await compile(component, undefined, undefined, 1)
  replace(valid)
  await compile(component)
  assert.ok(!readFileSync(component).equals(saved))
  const extra = join(managed, 'UnityEngine.Extra.dll')
  writeFileSync(extra, 'not a dll')
  assert.match((await compile(component, undefined, undefined, 1)).message, /Extra/)
  await compile(rule, price(56))
  rmSync(extra)
  await compile(component)
  rmSync(core)
  assert.match((await compile(component, undefined, undefined, 1)).message, /Unity 引用/)
  assert.ok(existsSync(component))
  console.log('同名引用替换、编译期间变更、增删、失败保留和恢复通过')
  replace(valid)
  await undo()
  for (const target of [rule, join(root, '折扣价.csaybc.json')]) await importEdits(target)
  console.log('多级引用同时修改、诊断、取消、调试行号和发布中改动通过')
  await watch(component, rotation, valid, missing)
  await watch(join(root, '价格.csaybc.json'), price(90))
  console.log('CLI 监听引用恢复、清理诊断、跳过相同模块、修复磁盘产物通过')
} finally {
  await session.stop()
  session.dispose()
  rmSync(root, { recursive: true, force: true, maxRetries: 5 })
}
