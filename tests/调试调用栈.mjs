// 调试适配器、编辑器会话和实际原生程序一起运行，测试项目只写在临时目录。
import { strict as assert } from 'node:assert'
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { once, EventEmitter } from 'node:events'
import { startDebugSession, closeDebugSessions } from '../tools/editor-debug.mjs'
import { evaluateExpression, logText, parseCondition } from '../tools/editor/debug-expressions.js'

const root = mkdtempSync(join(tmpdir(), 'Csay 调试-'))
const entry = join(root, '主.csay')
const helper = join(root, '计价.csay')
const adapters = new Map()
function start(breakpoints = {}, stopOnEntry = false, file = entry) {
  const s = startDebugSession(file, breakpoints, stopOnEntry)
  if (!adapters.has(s.child)) adapters.set(s.child, once(s.child, 'close'))
  return s
}
async function until(s, phase, stop = 0) {
  const deadline = performance.now() + 20000
  const response = new EventEmitter()
  for (;;) {
    const state = s.snapshot()
    if (state.phase === phase && state.stop >= stop) return state
    assert.ok(!s.closed && performance.now() < deadline, '等待 ' + phase + ' 时得到 ' + JSON.stringify(state))
    await s.waitForChange(state.revision, response)
    assert.equal(response.listenerCount('close'), 0)
  }
}
const variable = (state, name) => state.variables.find(v => v.name === name)?.value
function startMeasured(everyLine, breakpoints, stopOnEntry = false) {
  const original = process.env.CSAY_DEBUG_EVERY_LINE
  try {
    process.env.CSAY_DEBUG_EVERY_LINE = everyLine ? '1' : '0'
    return start(breakpoints, stopOnEntry)
  } finally {
    if (original === undefined) delete process.env.CSAY_DEBUG_EVERY_LINE
    else process.env.CSAY_DEBUG_EVERY_LINE = original
  }
}
async function measureAsyncSteps() {
  writeFileSync(entry, [
    '异步 整数 前台() {',
    '  循环 (整数 轮次 = 0; 轮次 < 6; 轮次++) {',
    '    等待 让出();',
    '    打印(轮次);',
    '  }',
    '  返回 6;',
    '}',
    '异步 整数 后台() {',
    '  整数 计数 = 0;',
    '  循环 (整数 k = 0; k < 6; k++) {',
    '    循环 (整数 i = 0; i < 20000; i++) {',
    '      计数++;',
    '    }',
    '    等待 让出();',
    '  }',
    '  返回 计数;',
    '}',
    '任务<整数> 甲 = 前台();',
    '任务<整数> 乙 = 后台();',
    '打印(等待 甲);',
    '打印(等待 乙);',
  ].join('\n'))
  async function measure(everyLine) {
    const session = startMeasured(everyLine, { [entry]: [3] })
    const times = []
    for (let i = 0; i < 6; i++) {
      const start = await until(session, 'paused', i * 2 + 1)
      assert.equal(start.stack[0].line, 3)
      const t = performance.now()
      await session.command('next')
      const end = await until(session, 'paused', i * 2 + 2)
      if (i) times.push(performance.now() - t)
      assert.deepEqual([end.reason, end.stack[0].name, end.stack[0].line, variable(end, '轮次')],
        ['step', '前台', 4, String(i)])
      await session.command('continue')
    }
    assert.match((await until(session, 'finished')).output, /6\r?\n120000/)
    console.log(everyLine ? '异步逐行往返 ms' : '异步本地过滤 ms', times.map(t => t.toFixed(2)))
    return times.sort((a, b) => a - b)[2]
  }
  const slow = await measure(true)
  const fast = await measure(false)
  console.log('异步单步，预热后 5 批中位数', slow.toFixed(2), '→', fast.toFixed(2), 'ms，提速', (slow / fast).toFixed(1), '倍')
}
async function asyncSteps() {
  writeFileSync(entry, [
    '引 计价;',
    '任务<整数> 甲 = 查询(1);',
    '任务<整数> 乙 = 查询(2);',
    '整数 结果 = 等待 乙;',
    '打印(结果);',
    '打印(等待 甲);',
  ].join('\n'))
  writeFileSync(helper, [
    '公开 异步 整数 查询(整数 编号) {',
    '  等待 让出();',
    '  整数 中间 = 编号 + 10;',
    '  等待 让出();',
    '  返回 中间;',
    '}',
  ].join('\n'))
  async function check(s, stop, action, line, id, reason = 'step') {
    if (action) await s.command(action)
    const state = await until(s, 'paused', stop)
    const top = state.stack[0]
    assert.deepEqual([state.reason, top.source.path, top.line, variable(state, '编号')],
      [reason, id ? helper : entry, line, id])
    return state
  }
  const over = start({ [helper]: [
    { line: 2, condition: '编号 == 1' },
    { line: 3, condition: '编号 == 2', logMessage: '另一个任务{编号}' },
  ] })
  const startup = await check(over, 1, null, 2, '1', 'breakpoint')
  assert.deepEqual(startup.stack.map(f => f.name), ['查询', 'main'])
  const resumed = await check(over, 2, 'next', 3, '1')
  assert.deepEqual(resumed.stack.map(f => f.name), ['查询'])
  await check(over, 3, 'next', 4, '1')
  const last = await check(over, 4, 'next', 5, '1')
  assert.equal(variable(last, '中间'), '11')
  assert.match(last.output, /另一个任务2/)
  await check(over, 5, 'stepOut', 5)
  await over.command('continue')
  assert.match((await until(over, 'finished')).output, /12\r?\n11/)
  const into = start({ [entry]: [4] })
  await check(into, 1, null, 4, undefined, 'breakpoint')
  const waiting = await check(into, 2, 'stepIn', 3, '2')
  assert.deepEqual(waiting.stack.map(f => [f.name, f.line]), [['查询', 3], ['main', 4]])
  await check(into, 3, 'stepOut', 5)
  await into.command('continue')
  await until(into, 'finished')
  const other = start({ [entry]: [2], [helper]: [{ line: 2, condition: '编号 == 2' }] })
  await check(other, 1, null, 2, undefined, 'breakpoint')
  await check(other, 2, 'stepIn', 2, '1')
  await check(other, 3, 'next', 2, '2', 'breakpoint')
  await check(other, 4, 'next', 3, '2')
  await other.command('continue')
  await until(other, 'finished')
  writeFileSync(entry, [
    '引 计价;',
    '任务<整数> 甲 = 查询(1);',
    '任务<整数> 乙 = 查询(2);',
    '整数[] 结果 = 等待 全部完成([乙]);',
    '打印(结果[0]);',
    '任务<整数> 丙 = 查询(3);',
    '任务<整数> 丁 = 查询(4);',
    '等待 全部完成([丙, 丁]);',
    '打印(等待 甲);',
  ].join('\n'))
  const group = start({ [entry]: [4, 8] })
  await check(group, 1, null, 4, undefined, 'breakpoint')
  const only = await check(group, 2, 'stepIn', 3, '2')
  assert.deepEqual(only.stack.map(f => [f.name, f.line]), [['查询', 3], ['main', 4]])
  await check(group, 3, 'stepOut', 5)
  await group.command('continue')
  await check(group, 4, null, 8, undefined, 'breakpoint')
  await check(group, 5, 'stepIn', 9)
  await group.command('continue')
  await until(group, 'finished')
  console.log('跨文件异步单步、等待目标与并发日志点通过')

  writeFileSync(entry, [
    '引 计价;',
    '异步 整数 汇总(整数 单价) {',
    '  列表<整数> 记录 = [单价, 单价 + 1];',
    '  试 {',
    '    返回 等待 查询(单价);',
    '  } 捕获 (状态异常 错) {',
    '    返回 记录[1];',
    '  }',
    '  返回 0;',
    '}',
    '任务<整数> 请求 = 汇总(20);',
    '整数 结果 = 等待 请求;',
    '打印(结果);',
  ].join('\n'))
  writeFileSync(helper, [
    '公开 异步 整数 查询(整数 编号) {',
    '  等待 让出();',
    '  抛出 状态异常("失败");',
    '}',
  ].join('\n'))
  const nested = start({ [entry]: [12] })
  await check(nested, 1, null, 12, undefined, 'breakpoint')
  const failed = await check(nested, 2, 'stepIn', 3, '20')
  assert.deepEqual(failed.stack.map(f => [f.name, f.source.path, f.line]),
    [['查询', helper, 3], ['汇总', entry, 5], ['main', entry, 12]])
  const parent = failed.stack[1].id
  assert.equal(variable(await nested.command('frame', null, null, parent), '单价'), '20')
  assert.equal((await nested.inspect({ frame: parent, expression: '记录[1]' })).result, '21')
  const caught = await check(nested, 3, 'stepOut', 7)
  assert.deepEqual(caught.stack.map(f => f.name), ['汇总', 'main'])
  await check(nested, 4, 'stepOut', 13)
  await nested.command('continue')
  assert.match((await until(nested, 'finished')).output, /21/)
  console.log('异步等待链、上层集合、异常跳出和恢复通过')
}
async function restartDebug() {
  const code = '引 计价;\n整数 结果 = 计算(6);\n打印(结果);'
  const original = '公开 整数 计算(整数 数量) {\n  返回 数量 * 3;\n}'
  writeFileSync(entry, code)
  writeFileSync(helper, original)
  const first = start({ [helper]: [2] })
  const paused = await until(first, 'paused')
  assert.equal(paused.stack[0].source.path, helper)
  assert.deepEqual(paused.stack, (await first.request('stackTrace')).stackFrames)
  const scope = (await first.request('scopes', { frameId: paused.frame })).scopes[0]
  assert.deepEqual(paused.variables, (await first.request('variables', { variablesReference: scope.variablesReference })).variables)
  const exe = /已生成：(.+?\.exe)  编译器/.exec(paused.output)?.[1]
  assert.ok(exe && existsSync(exe), paused.output)
  assert.equal((await first.command('stop')).reason, 'stop')
  const second = start({ [entry]: [3] })
  const next = await until(second, 'paused')
  assert.equal(second.child.pid, first.child.pid)
  assert.match(next.output, /复用调试程序/)
  assert.equal(next.stack[0].source.path, entry)
  assert.equal(next.stack[0].line, 3)
  assert.equal(variable(next, '结果'), '18')
  await assert.rejects(second.request('scopes', { frameId: paused.frame }), /失效/)
  await second.command('continue')
  assert.match((await until(second, 'finished')).output, /\n18\r?\n$/)

  writeFileSync(helper, original.replace('* 3', '* 4'))
  const changed = start({ [entry]: [3] })
  const at = await until(changed, 'paused')
  assert.doesNotMatch(at.output, /复用调试程序/)
  assert.equal(variable(at, '结果'), '24')
  await changed.command('continue')
  await until(changed, 'finished')
  writeFileSync(entry, '\n' + code.replace('(6)', '(7)'))
  const shifted = start({ [entry]: [4] })
  const moved = await until(shifted, 'paused')
  assert.equal(moved.stack[0].line, 4)
  assert.equal(variable(moved, '结果'), '28')
  const simultaneous = start({ [helper]: [2] })
  assert.equal((await until(simultaneous, 'paused')).stack[0].source.path, helper)
  assert.notEqual(shifted.child.pid, simultaneous.child.pid)
  await simultaneous.command('stop')
  await shifted.command('stop')
  rmSync(helper)
  const broken = start()
  const failed = await until(broken, 'error')
  assert.match(failed.output, /计价/)
  assert.doesNotMatch(failed.output, /复用调试程序|\n28\r?\n/)
  await adapters.get(first.child)
  assert.equal(existsSync(exe), false)
  console.log('调试重启复用、手动停止、断点重置、同长依赖修改、入口换行、并发隔离和删除依赖通过')
}

async function measureRestart() {
  writeFileSync(entry, '引 计价;\n整数 结果 = 计算399(6);\n打印(结果);')
  writeFileSync(helper, Array.from({ length: 400 }, (_, i) =>
    `公开 整数 计算${i}(整数 数量) { 返回 数量 * ${i}; }`).join('\n'))
  const samples = [[], []]
  for (const warm of [false, true]) {
    for (let i = 0; i < 6; i++) {
      if (!warm) {
        closeDebugSessions()
        await Promise.all(adapters.values())
      }
      const begin = performance.now()
      const session = start({ [entry]: [3] })
      const paused = await until(session, 'paused')
      const elapsed = performance.now() - begin
      assert.equal(/复用调试程序/.test(paused.output), warm)
      assert.equal(paused.stack[0].line, 3)
      assert.equal(variable(paused, '结果'), '2394')
      await session.command('continue')
      assert.match((await until(session, 'finished')).output, /\n2394\r?\n$/)
      if (i) samples[+warm].push(elapsed)
    }
  }
  const [cold, warm] = samples.map(group => group.sort((a, b) => a - b)[2])
  console.log(`400 个函数，启动到断点和局部变量中位数，重新编译 ${cold.toFixed(2)} ms，复用 ${warm.toFixed(2)} ms，${(cold / warm).toFixed(1)} 倍`)
}

try {
  await restartDebug()
  if (process.argv.includes('--bench-restart')) await measureRestart()
  await asyncSteps()
  if (process.argv.includes('--bench-async')) await measureAsyncSteps()
  writeFileSync(entry, [
    '引 计价;',
    '整数 汇总(整数 单价) {',
    '  文本 名称 = "梨🍐子"; 文本 备注 = "一\u2028二\u2029三";',
    '  整数 数量 = 5;',
    '  整数 结果 = 计算(引用 数量, 单价 + 2);',
    '  返回 结果 + 数量;',
    '}',
    '整数 总额 = 汇总(10);',
    '打印(总额);',
  ].join('\n'))
  writeFileSync(helper, [
    '公开 整数 计算(引用 整数 件数, 整数 单价) {',
    '  件数 += 1;',
    '  整数 金额 = 件数 * 单价;',
    '  返回 金额;',
    '}',
  ].join('\n'))
  const s = start({
    [entry]: [{ line: 5, condition: '名称【１】 ＝＝ “🍐”', logMessage: '名称共｛名称.长度｝字，末字{名称[文本长度(名称) - 1]}' }],
    [helper]: [{ line: 3, logMessage: '件数 ｛件数｝' }, { line: 4, condition: '！（金额 ！＝ ７２ ｜｜ 件数 ＜ ６）' }],
  })
  const state = await until(s, 'paused')
  assert.deepEqual(state.stack.map(f => [f.name, f.line, f.source.path]),
    [['计算', 4, helper], ['汇总', 5, entry], ['main', 8, entry]])
  assert.match(state.output, /件数 6/)
  assert.match(state.output, /名称共3字，末字子/)
  assert.equal(variable(state, '单价'), '12')
  assert.equal(variable(state, '金额'), '72')
  const [top, caller, main] = state.stack.map(f => f.id)
  const frame = id => s.command('frame', null, null, id)
  const parent = await frame(caller)
  assert.equal(variable(parent, '名称'), '梨🍐子')
  assert.equal(variable(parent, '备注'), '一\u2028二\u2029三')
  assert.equal(variable(parent, '单价'), '10')
  assert.equal(variable(parent, '数量'), '6')
  assert.equal(variable(parent, '金额'), undefined)
  assert.equal(parent.variables.find(v => v.name === '数量').type, '整数')
  assert.equal(evaluateExpression('（单价 ＋ １） ／ ２', parent.variables), '5')
  assert.equal(evaluateExpression('单价 ／ ３．０', parent.variables), String(10 / 3))
  assert.equal(evaluateExpression('名称 == “梨🍐子” && (数量 == 6 || 1 / 0 == 0)', parent.variables), '真')
  assert.equal(evaluateExpression('（名称）．长度 》 ２ && 名称【０】 == “梨”', parent.variables), '真')
  assert.equal(evaluateExpression('＂Ａ１【Ｂ】＂【１】', []), '１')
  assert.equal(evaluateExpression('“a"b”.长度', []), '3')
  assert.equal(evaluateExpression('名称[-1]', parent.variables), '')
  assert.equal(evaluateExpression('名称[3]', parent.variables), '')
  assert.equal(evaluateExpression('名称[1.5]', parent.variables), null)
  assert.equal(evaluateExpression('单价.长度', parent.variables), null)
  assert.equal(evaluateExpression('名称[1', parent.variables), null)
  assert.equal(evaluateExpression('不存在.长度', parent.variables), null)
  assert.equal(evaluateExpression('名称.删除()', parent.variables), null)
  assert.equal((await s.request('evaluate', { expression: '名称【文本长度（名称）－２】', frameId: caller })).result, '🍐')
  assert.equal(evaluateExpression('假 && 不存在 == 1', []), '假')
  assert.equal(evaluateExpression('假 且 不存在 == 1 或 真', []), '真')
  assert.equal(evaluateExpression('真 或 假 且 假', []), '真')
  assert.equal(evaluateExpression('名称 == “梨🍐子” 且 （数量 == 6 或 1 / 0 == 0）', parent.variables), '真')
  assert.equal(parseCondition('真 或者假'), null)
  assert.equal(evaluateExpression('“12” + 1', []), '121')
  assert.equal(evaluateExpression('１ ＋ ２ ＋ “项” ＋ 真 ＋ 空', []), '3项真空')
  assert.equal(evaluateExpression('“单价” + 单价 + “元” == “单价10元”', parent.variables), '真')
  assert.equal(evaluateExpression('“订单” + 清单', [{ name: '清单', indexedVariables: 1 }]), null)
  assert.equal(evaluateExpression('“订单” + 不存在', []), null)
  assert.equal(evaluateExpression('9007199254740993 - 9007199254740992', []), '1')
  assert.equal(evaluateExpression('9007199254740993 == 9007199254740992', []), '假')
  assert.equal(evaluateExpression('文本(单价)', parent.variables), null)
  assert.equal(parseCondition('单价 = 1'), null)
  assert.equal(parseCondition('单价 + 1'), null)
  assert.equal(logText('{{订单}} ｛单价 × 数量｝ {1 / 0}', parent.variables), '{订单} 60 〈不可用〉')
  assert.equal(logText('｛｛字面量｝｝ {“}”.长度} {＂｛１｝＂【１】} {单价}', parent.variables), '｛字面量｝ 1 １ 10')
  assert.equal(logText('{数量} {名称[-1]} {不可用} {未闭合', parent.variables), '6  〈不可用〉 {未闭合')
  assert.equal((await s.request('evaluate', { expression: '数量 * 单价', frameId: caller })).result, '60')
  assert.equal((await s.request('evaluate', { expression: '单价', frameId: top })).result, '12')
  assert.equal(variable(await frame(main), '单价'), undefined)
  const stackPage = await s.request('stackTrace', { startFrame: 1, levels: 1 })
  assert.deepEqual(stackPage.stackFrames, [state.stack[1]])
  assert.equal(stackPage.totalFrames, 3)
  await s.command('stepOut')
  const after = await until(s, 'paused', 2)
  assert.equal(after.stack[0].line, 6)
  assert.equal(variable(after, '结果'), '72')
  await assert.rejects(frame(top))
  await assert.rejects(s.request('variables', { variablesReference: caller }), /失效/)
  await assert.rejects(s.request('evaluate', { expression: '单价', frameId: top }), /失效/)
  await s.command('continue')
  assert.match((await until(s, 'finished')).output, /78/)
  console.log('跨文件暂停、栈帧定位、变量隔离、引用参数、监视、单步跳出与旧引用失效通过')
  writeFileSync(entry, [
    '文本 拼接() {',
    '  文本 结果 = "";',
    '  遍历 (i 在 0..3) {',
    '    结果 += "甲";',
    '  }',
    '  返回 结果;',
    '}',
    '打印(拼接());',
  ].join('\n'))
  const append = start({ [entry]: [{ line: 4 }] })
  for (let i = 0; i < 3; i++) {
    const paused = await until(append, 'paused', i + 1)
    assert.equal(variable(paused, '结果'), '甲'.repeat(i))
    await append.command('continue')
  }
  assert.match((await until(append, 'finished')).output, /甲甲甲/)
  console.log('循环追加断点逐次显示当前文本通过')
  writeFileSync(entry, [
    '无符号长整数 末号 = 18446744073709551615;',
    '无符号长整数[] 记录 = [末号];',
    '打印(末号 / 2);',
  ].join('\n'))
  const wide = start({ [entry]: [{ line: 3, condition: '末号 ＋ １ == ０ && 末号 > -1' }] })
  const wideState = await until(wide, 'paused')
  assert.equal(variable(wideState, '末号'), '18446744073709551615')
  for (const [expression, want] of [
    ['末号 ÷ ２', '9223372036854775807'], ['末号 + 1 - 2', '18446744073709551614'],
    ['记录【０】 + 1', '0'], ['末号 % 2', '1'], ['末号 != -1', '真'],
    ['18446744073709551615 + 1', '0'], ['-9223372036854775808', '-9223372036854775808'],
  ]) assert.equal((await wide.request('evaluate', { expression })).result, want, expression)
  assert.equal(evaluateExpression('18446744073709551616', []), null)
  await wide.command('continue')
  assert.match((await until(wide, 'finished')).output, /9223372036854775807/)
  console.log('无符号长整数条件断点、监视和数组元素通过')
  writeFileSync(entry, [
    '引 计价;',
    '私有 整数 报价(整数 价格) {',
    '  返回 价格 + 1;',
    '}',
    '打印(报价(6) + 取价());',
  ].join('\n'))
  writeFileSync(helper, [
    '私有 整数 报价(整数 价格) {',
    '  返回 价格 + 2;',
    '}',
    '公开 整数 取价() { 返回 报价(9); }',
  ].join('\n'))
  const separate = start({ [entry]: [3], [helper]: [2] })
  const stops = []
  for (const n of [1, 2]) {
    const paused = await until(separate, 'paused', n)
    const current = paused.stack[0]
    assert.equal(current.name, '报价')
    stops.push([current.source.path, current.line, variable(paused, '价格')])
    await separate.command('continue')
  }
  assert.deepEqual(new Map(stops.map(([file, ...values]) => [file, values])), new Map([[entry, [3, '6']], [helper, [2, '9']]]))
  assert.match((await until(separate, 'finished')).output, /18/)
  console.log('同名私有函数的断点、源码名、文件和形参隔离通过')
  writeFileSync(entry, [
    '整数 递归(整数 n) {',
    '  若 (n == 0) {',
    '    返回 0;',
    '  }',
    '  返回 递归(n - 1) + 1;',
    '}',
    '打印(递归(72));',
    '打印(输入());',
    '打印(9);',
  ].join('\n'))
  const deep = start({ [entry]: [3, 9] })
  const base = await until(deep, 'paused')
  assert.equal(base.stack.length, 74)
  for (const i of [0, 1, 65, 72]) {
    assert.equal((await deep.request('evaluate', { frameId: base.stack[i].id, expression: 'n' })).result, String(i))
  }
  await deep.command('continue')
  const input = await until(deep, 'input')
  await deep.setBreakpoints(entry, [9])
  await deep.sendInput(input.input, '!调试输入')
  const final = await until(deep, 'paused', 2)
  assert.equal(final.stack.length, 1)
  assert.equal(final.stack[0].line, 9)
  await deep.command('continue')
  assert.match((await until(deep, 'finished')).output, /72\r?\n!调试输入\r?\n9/)
  console.log('超过 64 层递归、返回主程序和交互输入通过')

  writeFileSync(entry, [
    '整数 计数 = 0;',
    '循环 (整数 i = 0; i < 1000000000; i++) {',
    '  计数 += 1;',
    '}',
    '打印(计数);',
  ].join('\n'))
  const live = start({}, true)
  await until(live, 'paused')
  await live.command('continue')
  assert.equal((await until(live, 'running')).frame, null)
  await new Promise(resolve => setTimeout(resolve, 40))
  await live.command('pause')
  const interrupted = await until(live, 'paused', 2)
  assert.equal(interrupted.reason, 'pause')
  assert.equal(interrupted.stack[0].line, 3)
  await live.command('continue')
  await until(live, 'running')
  await new Promise(resolve => setTimeout(resolve, 30))
  await live.setBreakpoints(entry, [{ line: 3, hitCondition: '3' }])
  const changed = await until(live, 'paused', 3)
  assert.equal(changed.reason, 'breakpoint')
  assert.equal(changed.stack[0].line, 3)
  assert.ok(Number(variable(changed, '计数')) > Number(variable(interrupted, '计数')))
  await live.setBreakpoints(entry, [])
  await live.command('next')
  assert.equal(Number(variable(await until(live, 'paused', 4), '计数')), Number(variable(changed, '计数')) + 1)
  await live.command('stop')
  console.log('运行中暂停、动态增删断点、命中次数和逐步执行通过')

  const filters = [
    ['< 3', null, [1, 2]], ['<= 2', null, [1, 2]], ['> 8', null, [9, 10]],
    ['>= 9', null, [9, 10]], ['= 3', null, [3]], ['% 4', '次数 > 4', [8]],
    [null, '次数 ＝＝ ５', [5]], [null, '７ ＜ 次数', [8, 9, 10]],
    [null, '偶数', [2, 4, 6, 8, 10]], [null, '！偶数', [1, 3, 5, 7, 9]],
    [null, '次数 ％ ４ == 0 && 次数 > 4', [8]], ['9007199254740991', null, []],
    [null, '次数 - 5 <= -2', [1, 2, 3]], [null, '10 < 次数 + 2', [9, 10]],
    [null, '假 != 偶数', [2, 4, 6, 8, 10]], [null, '次数 % 0 == 1', []],
    [null, '次数 + 9007199254740993 == 9007199254740998', [5]],
    [null, '次数 == 1 || 次数 == 10', [1, 10]],
    ['= 4', '次数 > 4', []], ['> 5', '偶数', [6, 8, 10]],
    ['<= 7', '次数 % 3 == 0', [3, 6]], ['>= 5', '次数 > 8', [9, 10]],
  ]
  writeFileSync(helper, [
    '公开 整数 计价(整数 次数) {',
    '  真假 偶数 = 次数 % 2 == 0;',
    '  整数 结果 = 次数;',
    ...Array(filters.length).fill('  结果 += 1;'),
    '  返回 结果;',
    '}',
  ].join('\n'))
  writeFileSync(entry, [
    '引 计价;',
    '整数 和数 = 0;',
    '循环 (整数 i = 1; i <= 10; i++) {',
    '  和数 += 计价(i);',
    '  和数 += 1;',
    '}',
    '打印(和数);',
  ].join('\n'))
  const logpoints = filters.map(([hit, condition], i) => ({
    line: i + 4, hitCondition: hit ?? '', condition: condition ?? '', logMessage: '点' + i + '={次数}',
  }))
  const reconfigured = start({
    [helper]: [...logpoints, { line: filters.length + 4, hitCondition: '== 7' }],
    [entry]: [{ line: 5, hitCondition: '== 2' }],
  })
  const second = await until(reconfigured, 'paused')
  assert.equal(variable(second, 'i'), '2')
  // 当前文件重新计数，另一个文件不能因重发断点表丢失尚未满足条件的次数。
  await reconfigured.setBreakpoints(entry, [{ line: 5, hitCondition: '== 3' }])
  await reconfigured.command('continue')
  assert.equal(variable(await until(reconfigured, 'paused', 2), 'i'), '5')
  await reconfigured.command('stepIn')
  const stepping = await until(reconfigured, 'paused', 3)
  assert.equal(stepping.reason, 'step')
  await reconfigured.command('continue')
  const seventh = await until(reconfigured, 'paused', 4)
  assert.equal(seventh.stack[0].source.path, helper)
  assert.equal(seventh.stack[0].line, filters.length + 4)
  assert.equal(variable(seventh, '次数'), '7')
  await reconfigured.command('continue')
  const report = await until(reconfigured, 'finished')
  for (const [i, [, , expected]] of filters.entries()) {
    const values = [...report.output.matchAll(new RegExp('点' + i + '=(\\d+)', 'g'))].map(m => Number(m[1]))
    assert.deepEqual(values, expected, '条件日志点 ' + i)
  }
  assert.ok(report.output.trimEnd().endsWith(String(55 + 10 * (filters.length + 1))))
  console.log('跨文件保留命中次数、同文件重置、单步及条件日志点通过')

  const accessors = join(root, '配置.CSAY')
  writeFileSync(accessors, [
    '类 配置 {',
    '  公开 静态 整数 基数 = 0;',
    '  公开 静态 整数 倍率 {',
    '    取 { 返回 配置.基数 * 2; }',
    '    写 { 配置.基数 = 值 / 2; }',
    '  }',
    '}',
    '真假 已取消 = 假; 配置.倍率 = 10;',
    '打印(配置.倍率);',
  ].join('\n'))
  const prop = start({ [accessors]: [{ line: 5, condition: '!已取消 && 值 == 10' }] }, false, accessors)
  const setter = await until(prop, 'paused')
  assert.equal(setter.stack[0].name, '配置.倍率.写')
  assert.equal(variable(setter, '值'), '10')
  await prop.command('stepOut')
  assert.equal((await until(prop, 'paused', 2)).stack[0].line, 9)
  await prop.command('stepIn')
  const getter = await until(prop, 'paused', 3)
  assert.equal(getter.stack[0].name, '配置.倍率.取')
  assert.equal(variable(getter, '值'), undefined)
  await prop.command('continue')
  assert.match((await until(prop, 'finished')).output, /\n10\r?\n/)
  console.log('大写扩展名、属性取写、隐式参数和单步进入通过')

  writeFileSync(entry, [
    '整数 取数(整数[] 行) {',
    '  文本[] 名称 = ["甲", "梨🍐子", "上\\n下"];',
    '  整数[] 无内容 = 空;',
    '  列表<整数> 序号 = 0..20001;',
    '  序号.删除(0);',
    '  序号[0] = 99;',
    '  返回 行[0];',
    '}',
    '整数[][] 矩阵 = [[1, 2], [3, 4]];',
    '列表<整数[]> 行列 = 新 列表<整数[]>();',
    '行列.追加(矩阵[1]);',
    '打印(取数(矩阵[1]));',
    '打印(矩阵[0][0]);',
  ].join('\n'))
  const collections = start({ [entry]: [
    { line: 6, condition: '序号.数量 == 20000 && 序号【０】 == 1', logMessage: '首项 {序号[0]}，末项 {序号[序号.长度-1]}' },
    { line: 7, condition: '名称【１】【１】 == “🍐” && 序号[0] == 99' },
    13,
  ] })
  const at = await until(collections, 'paused')
  assert.equal(at.stack[0].line, 7)
  assert.match(at.output, /首项 1，末项 20000/)
  const list = at.variables.find(v => v.name === '序号')
  assert.equal(list.indexedVariables, 20000)
  assert.equal(list.type, '列表<整数>')
  assert.ok(list.variablesReference > 0)
  assert.ok(JSON.stringify(at.variables).length < 1024)
  const inspect = (expression, frameId = at.stack[0].id) => collections.request('evaluate', { expression, frameId })
  const page = async (variablesReference, start, count) =>
    (await collections.request('variables', { variablesReference, start, count })).variables
  const ref = list.variablesReference
  const [last, first, nested, words] = await Promise.all([
    page(ref, 19998, 32), page(ref, 0, 3), inspect('行列【０】', at.stack[1].id), inspect('名称'),
  ])
  assert.deepEqual(last.map(v => [v.name, v.value]), [['[19998]', '19999'], ['[19999]', '20000']])
  assert.deepEqual(first.map(v => v.value), ['99', '2', '3'])
  assert.equal(nested.indexedVariables, 2)
  assert.deepEqual((await page(nested.variablesReference)).map(v => v.value), ['3', '4'])
  assert.deepEqual((await page(words.variablesReference)).map(v => v.value), ['甲', '梨🍐子', '上\n下'])
  assert.deepEqual(await page(ref, 20000, 10), [])
  await assert.rejects(page(ref, -1, 1), /范围无效/)
  assert.equal((await inspect('无内容')).result, '空')
  assert.equal((await inspect('无内容.长度')).result, '0')
  assert.equal((await inspect('行[0] + 行[1]')).result, '7')
  assert.equal((await inspect('矩阵[0][1] + 行列[0][1]', at.stack[1].id)).result, '6')
  const browserFrame = { frame: at.frame }
  assert.equal((await collections.inspect({ ...browserFrame, expression: '序号【序号.数量－１】' })).result, '20000')
  assert.deepEqual((await collections.inspect({ ...browserFrame, reference: ref, start: 19998, count: 32 })).variables, last)
  await assert.rejects(collections.inspect({ ...browserFrame, reference: ref, start: 0, count: 0 }), /范围无效/)
  await assert.rejects(collections.inspect({ ...browserFrame, reference: ref, start: 0, count: 129 }), /范围无效/)
  await assert.rejects(collections.inspect({ frame: at.stack[1].id, expression: '序号[0]' }), /切换/)
  assert.equal((await inspect('真 || 序号[20000] == 0')).result, '真')
  for (const expr of ['序号[-1]', '序号[20000]', '行[1.5]', '无内容[0]', '文本长度(行)'])
    await assert.rejects(inspect(expr), /不可用/)
  if (process.argv.includes('--bench')) {
    for (const count of [20000, 32]) {
      const times = []
      let bytes
      for (let i = 0; i < 6; i++) {
        const t = performance.now()
        const values = await page(ref, 0, count)
        const elapsed = performance.now() - t
        assert.equal(values.length, count)
        assert.equal(values[0].value, '99')
        assert.equal(values.at(-1).value, String(count))
        if (i) times.push(elapsed)
        bytes = Buffer.byteLength(JSON.stringify(values))
      }
      console.log('集合读取', count, '项，预热后 5 批中位数', times.sort((a, b) => a - b)[2].toFixed(3), 'ms，变量 JSON', bytes, 'B')
    }
  }
  await collections.command('continue')
  const next = await until(collections, 'paused', 2)
  assert.equal(next.stack[0].line, 13)
  await assert.rejects(page(ref, 0, 1), /失效/)
  await assert.rejects(page(nested.variablesReference, 0, 1), /失效/)
  await collections.command('continue')
  assert.match((await until(collections, 'finished')).output, /3\r?\n1/)
  console.log('大列表分页、移除首项、嵌套下标、条件、日志、并发读取和引用失效通过')
  writeFileSync(entry, [
    '整数[] 单价 = [10, 20, 30];',
    '列表<整数> 编号 = [1, 2, 3];',
    '真假[] 入选 = [假, 真, 假];',
    '循环 (整数 i = 0; i < 3; i++) {',
    ...Array(8).fill('  打印(i);'),
    '}',
  ].join('\n'))
  const conditions = [
    ['单价【i】 >= 20', '12'], ['2 == 编号[i]', '1'], ['入选[i]', '1'], ['!入选[i]', '02'],
    ['单价.长度 == 3', '012'], ['编号.数量 == 2', ''], ['单价[３] == 0', ''], ['单价[1] == 20', '012'],
  ]
  const indexed = start({ [entry]: conditions.map(([condition], i) => ({
    line: i + 5, condition, logMessage: '条件' + i + '={i}',
  })) })
  const indexReport = await until(indexed, 'finished')
  assert.doesNotMatch(indexReport.output, /无法解析/)
  for (const [i, [condition, expected]] of conditions.entries()) {
    const hits = [...indexReport.output.matchAll(new RegExp('条件' + i + '=(\\d)', 'g'))]
    assert.equal(hits.map(m => m[1]).join(''), expected, condition)
  }
  console.log('整数数组、列表、真假数组的下标与长度条件通过')

  writeFileSync(entry, [
    '异步 整数 查询集合(整数 值) {',
    '  列表<整数> 本次 = [值, 值 + 1];',
    '  等待 让出();',
    '  返回 本次[1];',
    '}',
    '任务<整数> 甲 = 查询集合(10);',
    '任务<整数> 乙 = 查询集合(20);',
    '打印(等待 甲);',
    '打印(等待 乙);',
  ].join('\n'))
  const tasks = start({ [entry]: [4] })
  const taskValues = []
  for (let n = 1; n <= 2; n++) {
    const paused = await until(tasks, 'paused', n)
    const item = await tasks.inspect({ frame: paused.frame, expression: '本次[1]' })
    assert.equal(Number(item.result), Number(variable(paused, '值')) + 1)
    taskValues.push(item.result)
    await tasks.command('continue')
  }
  assert.deepEqual(taskValues.sort(), ['11', '21'])
  assert.match((await until(tasks, 'finished')).output, /11\r?\n21/)
  console.log('异步任务恢复后集合引用隔离通过')

  const business = [
    '结构 坐标 { 公开 整数 横; 公开 整数 纵; }',
    '类 基类 { 公开 整数 编号 = 37; }',
    '类 订单 : 基类 {',
    '  公开 整数 数量 = 3;',
    '  公开 真假 已付 = 真;',
    '  公开 坐标 位置;',
    '  公开 订单 上一笔;',
    '  公开 订单 下一笔;',
    '  公开 表<文本, 整数[]> 价格 = 新 表<文本, 整数[]>();',
    '  公开 整数 次数 = 0;',
    '  公开 整数 总价 { 取 { 自.次数 += 1; 返回 自.数量 * 6; } }',
    '  公开 整数 提交() {',
    '    返回 自.数量;',
    '  }',
    '}',
    '订单 甲 = 新 订单() { 位置 = 新 坐标() { 横 = 8, 纵 = 9 } };',
    '甲.下一笔 = 甲;',
    '甲.价格["茶"] = [6, 7];',
    '表<文本, 订单> 订单簿 = 新 表<文本, 订单>();',
    '订单簿["首单"] = 甲;',
    '订单簿[""] = 甲;',
    '订单簿["中|文\\n🍐"] = 甲;',
    '表<整数, 文本> 标签 = 新 表<整数, 文本>();',
    '标签[-7] = "负数"; 遍历 (j 在 0..100) { 标签[j] = "已登记"; }',
    '表<真假, 整数> 计数表 = 新 表<真假, 整数>();',
    '计数表[真] = 8;',
    '订单[] 全部 = [甲];',
    '打印(甲.提交());',
    '打印(甲.次数);',
    '打印(订单簿.数量);',
    '表<文本, 整数> 货号 = 新 表<文本, 整数>();',
    '货号[""] = 1; 货号["茶 ]|#\\n🍐"] = 2;',
    '打印(货号.数量);',
    '打印(计数表.数量);',
  ]
  writeFileSync(entry, business.join('\n'))
  const records = start({ [entry]: [
    { line: 13, condition: '自.已付 && 自.数量 == 3' },
    { line: 27, condition: '计数表【真】 == 8', logMessage: '计数命中' },
    { line: 28, condition: '订单簿【“首单”】.编号 == 37', logMessage: '单价 {甲.价格["茶"][1]}，合计 {甲.数量 × 甲.价格["茶"][0]}' },
    29,
    { line: 33, condition: '货号【“茶 ]|#\\n🍐”】 == 2', logMessage: '文本键命中' },
    { line: 34, condition: '货号[""] == 1', logMessage: '空键命中' },
  ] })
  const orderState = await until(records, 'paused')
  assert.equal(orderState.stack[0].line, 13, orderState.output)
  assert.match(orderState.output, /单价 7，合计 18/)
  assert.match(orderState.output, /计数命中/)
  const local = orderState.variables.find(v => v.name === '自')
  assert.equal(local.type, '订单')
  assert.equal(local.namedVariables, 8)
  const filtered = async (variable, filter) =>
    (await records.request('variables', { variablesReference: variable.variablesReference, filter })).variables
  assert.deepEqual(await filtered(local, 'indexed'), [])
  assert.equal((await filtered(local, 'named')).length, 8)
  const own = await records.inspect({ frame: orderState.frame, reference: local.variablesReference, start: 0, count: 32 })
  assert.equal(own.variables.find(v => v.name === '编号').value, '37')
  assert.equal(own.variables.find(v => v.name === '上一笔').value, '空')
  assert.ok(!own.variables.some(v => v.name === '总价'))
  const field = async (expression, frameId = orderState.stack[1].id) =>
    (await records.request('evaluate', { expression, frameId })).result
  assert.equal(await field('自.下一笔.下一笔.位置.横', orderState.frame), '8')
  assert.equal(await field('自.上一笔 == 空', orderState.frame), '真')
  assert.equal(await field('全部【０】．位置.纵'), '9')
  assert.equal(await field('订单簿["首单"].价格["茶"][1]'), '7')
  assert.equal(await field('订单簿[""].编号'), '37')
  assert.equal(await field('订单簿["中|文\\n🍐"].数量'), '3')
  assert.equal(await field('计数表[真]'), '8')
  assert.equal(await field('标签[-7]'), '负数')
  assert.equal(await field('订单簿.数量'), '3')
  for (const expr of ['甲.总价', '甲.不存在', '甲.上一笔.编号', '订单簿["缺失"]', '标签["-7"]', '计数表[1]'])
    await assert.rejects(field(expr), /不可用/)
  const callerState = await records.command('frame', null, null, orderState.stack[1].id)
  const orders = callerState.variables.find(v => v.name === '订单簿')
  assert.equal(orders.indexedVariables, 3)
  const readOrders = async (reference, start, count) =>
    (await records.inspect({ frame: callerState.frame, reference, start, count })).variables
  const labels = callerState.variables.find(v => v.name === '标签')
  assert.equal(labels.indexedVariables, 101)
  assert.deepEqual(await filtered(labels, 'named'), [])
  const pageOfLabels = start => readOrders(labels.variablesReference, start, 32)
  const paged = []
  for (let start = 0; start < 101; start += 32) {
    paged.push(...await pageOfLabels(start))
    assert.equal(await field('标签[55]'), '已登记')
  }
  assert.deepEqual(paged.map(v => Number(v.name.slice(1, -1))).sort((a, b) => a - b),
    [-7, ...Array.from({ length: 100 }, (_, i) => i)])
  assert.equal(paged.find(v => v.name === '[-7]').value, '负数')
  assert.deepEqual(await pageOfLabels(19), paged.slice(19, 51))
  assert.deepEqual(await pageOfLabels(51), paged.slice(51, 83))
  const entries = [...await readOrders(orders.variablesReference, 0, 2), ...await readOrders(orders.variablesReference, 2, 2)]
  assert.deepEqual(entries.map(v => v.name).sort(), ['[""]', '["中|文\\n🍐"]', '["首单"]'].sort())
  for (const item of entries) {
    assert.equal((await readOrders(item.variablesReference, 0, 1))[0].value, '3')
  }
  await records.command('continue')
  await until(records, 'paused', 2)
  await assert.rejects(records.request('variables', { variablesReference: entries[0].variablesReference }), /失效/)
  await records.command('continue')
  const completed = await until(records, 'finished')
  assert.match(completed.output, /3\r?\n0\r?\n3/)
  assert.match(completed.output, /文本键命中/)
  assert.match(completed.output, /空键命中/)
  console.log('实例字段、继承、循环引用、结构、表键分页、缺键与属性无副作用通过')

  if (process.argv.includes('--bench') || process.argv.includes('--bench-records')) {
    const objects = process.argv.includes('--bench-records')
    writeFileSync(entry, [
      objects
        ? '类 数据 { 公开 整数 进度; } 数据 记录 = 新 数据(); 整数 计数 = 0; 表<文本, 整数> 进度表 = 新 表<文本, 整数>(); 表<整数, 整数> 单价 = 新 表<整数, 整数>(); 遍历 (j 在 0..20000) { 单价[j] = j + 1; }'
        : '整数 计数 = 0; 列表<整数> 序号 = 0..20000;',
      '循环 (整数 k = 0; k < 6; k++) {',
      '  循环 (整数 i = 0; i < 20000; i++) {' + (objects ? ' 记录.进度 = i; 进度表["本轮"] = i;' : ''),
      '    计数 += 1;',
      '  }',
      '  打印(计数);',
      '}',
    ].join('\n'))
    async function measure(everyLine, filter) {
      // 另一个文件的同号断点不能让内层循环退回逐行往返。
      const run = startMeasured(everyLine, { [entry]: filter ? [{ line: 4, ...filter }] : [6], [helper]: [4] }, true)
      await until(run, 'paused')
      const times = []
      for (let i = 1; i <= 6; i++) {
        const t = performance.now()
        await run.command('continue')
        const stopped = await until(run, 'paused', i + 1)
        const elapsed = performance.now() - t
        assert.equal(stopped.stack[0].line, filter ? 4 : 6)
        assert.equal(variable(stopped, '计数'), String(20000 * i - (filter ? 1 : 0)))
        if (filter) assert.equal(variable(stopped, 'i'), '19999')
        if (objects) {
          assert.equal((await run.inspect({ frame: stopped.frame, expression: '记录.进度' })).result, '19999')
          assert.equal((await run.inspect({ frame: stopped.frame, expression: '单价[i]' })).result, '20000')
          assert.equal((await run.inspect({ frame: stopped.frame, expression: '进度表["本轮"]' })).result, '19999')
        }
        if (i > 1) times.push(elapsed)
      }
      await run.command('continue')
      assert.match((await until(run, 'finished')).output, /120000/)
      console.log(filter ?? '', everyLine ? '逐行往返 ms' : '本地过滤 ms', times.map(t => t.toFixed(2)))
      return times.sort((a, b) => a - b)[2]
    }
    if (!objects) {
      const slow = await measure(true)
      const fast = await measure(false)
      console.log('每批 2 万次累加，预热后 5 批中位数', slow.toFixed(2), '→', fast.toFixed(2), 'ms，提速', (slow / fast).toFixed(1), '倍')
    }
    for (const rule of objects ? [
      { condition: '记录.进度 == 19999' },
      { condition: '单价【i】 == 20000' },
      { condition: '进度表【“本轮”】 == 19999' },
    ] : [
      { hitCondition: '％ ２００００' },
      { condition: 'i ＝＝ １９９９９' },
      { hitCondition: '% 2', condition: 'i % 20000 == 19999 && 计数 > 0' },
      { condition: '序号【i】 == 19999' },
    ]) {
      const reference = await measure(true, rule)
      const optimized = await measure(false, rule)
      console.log('循环内断点，预热后 5 批中位数', rule, reference.toFixed(2), '→', optimized.toFixed(2),
        'ms，提速', (reference / optimized).toFixed(1), '倍')
    }
  }
} finally {
  closeDebugSessions()
  await Promise.all(adapters.values())
  rmSync(root, { recursive: true, force: true, maxRetries: 5 })
}
