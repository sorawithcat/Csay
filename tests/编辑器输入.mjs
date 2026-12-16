// 使用发行版 CodeMirror.Doc 和编辑器脚本。只模拟页面挂载与计时器，不启动浏览器。
import assert from 'node:assert/strict'
import { UNITY_PRELUDE_TYPES } from '../src/unity-prelude.ts'
import { readFileSync, writeFileSync, unlinkSync, mkdtempSync, rmSync, mkdirSync, existsSync } from 'node:fs'
import { fork } from 'node:child_process'
import http from 'node:http'
import { once } from 'node:events'
import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { setTimeout as delay } from 'node:timers/promises'
import vm from 'node:vm'
import { analyzeDocument } from '../tools/editor-analysis.mjs'
import { editorVariables } from '../tools/符号索引.mjs'

const url = path => new URL('../' + path, import.meta.url)
const element = { style: {}, addEventListener() {}, setAttribute() {}, appendChild() {}, removeChild() {}, getElementsByTagName: () => [], querySelector: () => ({}) }
const document = {
  currentScript: { dataset: { nameMatch: url('src/name-match.js').href, pinyin: url('src/pinyin.js').href } },
  getElementById: () => element, body: element, documentElement: element,
  createElement: () => ({ ...element }), createTextNode: () => element, querySelectorAll: () => [], addEventListener() {},
}
const queue = []
function flush() { while (queue.length) queue.shift()() }
const context = vm.createContext({
  document, navigator: { userAgent: '', platform: '' }, console, performance, addEventListener() {},
  setTimeout(fn, delay) { if (!delay) queue.push(fn) }, clearTimeout() {},
})
context.window = context
function load(path) {
  vm.runInContext(readFileSync(url(path), 'utf8'), context, {
    filename: path, importModuleDynamically: vm.constants.USE_MAIN_CONTEXT_DEFAULT_LOADER,
  })
}
load('tools/codemirror/codemirror.js')
context.CodeMirror = Object.assign(() => ({ state: {} }), context.CodeMirror)
load('src/lexical-rules.cjs')
load('tools/editor/variable-rows.cjs')
await Promise.all([import(url('src/name-match.js')), import(url('src/pinyin.js'))])
for (const script of ['csay-highlight.cjs', 'core.js', 'hints-data.js', 'type-members.cjs', 'unity-hints.js', 'syntax.js', 'hints.js', 'hover.js', 'workspace.js', 'diagnostics.js', 'symbols.js']) {
  load('tools/editor/' + script)
}
await new Promise(resolve => setImmediate(resolve))
load('tools/editor/timeline-edits.cjs')
load('tools/editor/debug.js')
context.paintDebugEditors = () => {}
assert.equal(typeof context.createEditorNameMatcher, 'function')
assert.equal(typeof context.editorPinyinPrefix, 'function')
Object.assign(context, {
  SETTINGS: { autoFormat: false, tabCompletion: true }, refreshUnityAliasTabs() {},
  renderTabs() {}, recordEditorDraft() {}, clearEditorDraft() {}, isMarkdownTab: () => false, timelineSelection: null,
})
function tab(text) {
  const t = context.addTab({ file: '测试' + context.TABS.length + '.csay', content: text }, null, true)
  const doc = t.doc
  t.editor = {
    state: { csayTab: t }, getDoc: () => doc, getLine: i => doc.getLine(i), getValue: () => doc.getValue(),
    setCursor: p => doc.setCursor(p), replaceRange: (...args) => doc.replaceRange(...args),
    getOption: () => false, getMode: () => ({ name: 'csay' }),
    somethingSelected: () => doc.somethingSelected(), listSelections: () => doc.listSelections(),
    indexFromPos: p => doc.indexFromPos(p), getCursor: () => doc.getCursor(), getTokenAt: () => null,
  }
  return t
}
function check(t) {
  flush()
  const text = t.doc.getValue()
  assert.equal(t.docSize, text.length)
  assert.equal(t.dirty, text !== t.savedContent.replace(/\r\n?/g, '\n'))
}
function hints(t, line) {
  t.doc.setCursor(line, t.doc.getLine(line).length)
  return Array.from(context.csayHint(t.editor)?.list ?? [], item => item.label)
}
{
  const file = tab('打印(甲);\n打印(乙);\n打印(甲);')
  const lines = () => JSON.parse(JSON.stringify(context.debugBreakpointLines()[file.path] || []))
  context.changeDebugBreakpoint(file.path, 2)
  const config = { line: 2, condition: '乙 > 0', hitCondition: '== 2', logMessage: '输出 {乙}' }
  Object.assign(context.debugBreakpoints.get(context.editorPathKey(file.path)).entries[0], config)
  const doc = file.doc
  doc.replaceRange('打印(单价);\n打印(乙);\n打印(单价);', { line: 0, ch: 0 }, { line: 2, ch: 6 }, 'renameSymbol')
  check(file)
  assert.deepEqual(lines(), [config])
  doc.replaceRange('// 说明\n', { line: 1, ch: 0 })
  check(file)
  assert.deepEqual(lines(), [{ ...config, line: 3 }])
  doc.undo()
  check(file)
  assert.deepEqual(lines(), [config])
  doc.undo()
  check(file)
  assert.deepEqual(lines(), [config])
  doc.setValue('// 说明\n打印(甲);\n\n    打印(乙);\n打印(甲);')
  check(file)
  assert.deepEqual(lines(), [{ ...config, line: 4 }])
  doc.replaceRange('', { line: 3, ch: 0 }, { line: 4, ch: 0 })
  check(file)
  assert.deepEqual(lines(), [])
  context.TABS.pop()
  console.log('后台标签断点跨改名、插行、撤销、整体排版和删除跟踪通过')
}
const t = tab('甲\r\n乙\r\n丙')
const doc = t.doc
doc.replaceRange('一', { line: 0, ch: 1 })
doc.replaceRange('二', { line: 1, ch: 1 })
check(t)
doc.replaceRange('', { line: 1, ch: 1 }, { line: 1, ch: 2 })
check(t)
doc.replaceRange('', { line: 0, ch: 1 }, { line: 0, ch: 2 })
check(t)
doc.replaceRange('标题😀\n新行\n', { line: 0, ch: 0 })
check(t)
doc.undo()
check(t)
doc.redo()
check(t)
const submitted = doc.getValue()
let finishSave
context.fetch = (api, options) => new Promise(resolve => {
  assert.equal(api, '/api/save')
  assert.equal(JSON.parse(options.body).content, submitted)
  finishSave = () => resolve({ json: async () => ({ ok: true, content: submitted }) })
})
const pendingSave = context.saveTab(t)
await new Promise(resolve => setImmediate(resolve))
doc.replaceRange('继续改', { line: 0, ch: 0 })
check(t)
finishSave()
assert.ok(await pendingSave)
assert.equal(t.savedContent, submitted)
check(t)
doc.undo()
check(t)
doc.setValue('新的内容\r第二行')
check(t)

const signature = '整数 减法(整数 甲, 整数 乙) { 返回 甲 - 乙; }\n'
for (const [input, word] of [['qie', '且'], ['huo', '或']]) {
  const sample = tab('若（数量 ＞ ０ ' + input)
  sample.doc.setCursor(0, sample.doc.getLine(0).length)
  const choices = context.csayHint(sample.editor)
  const item = choices.list.find(choice => choice.name === word)
  assert.ok(item && !item.call)
  context.completeCall(sample.editor, choices, item)
  assert.equal(sample.doc.getLine(0), '若（数量 ＞ ０ ' + word + ' ')
  assert.ok(!hints(tab('真假 ' + input), 0).includes(word))
  const html = context.CsayHighlight.highlightCsay('真假 ' + word + ' = 真; 打印($"判断 {真 ' + word + ' 假}");')
  assert.ok(html.includes('class="cm-variable">' + word + '</span>') && html.includes('class="cm-keyword">' + word + '</span>'), html)
}
{
  const other = Array.from({ length: 70 }, (_, i) => '整数 费用' + i + '(){ 返回 0; }').join('\n')
  const sample = tab(other + '\n整数 订单应付金额(){ 返回 1; }\n订单实付金钱')
  sample.doc.setCursor(71, 6)
  assert.equal(context.csayHint(sample.editor)?.list[0].name, '订单应付金额')
  context.completeEditorTab(sample.editor)
  check(sample)
  assert.equal(sample.doc.getLine(71), '订单应付金额()')
}
for (const [input, output] of [['jianfa', '减法()'], ['减f', '减法()'], ['j法', '减法()'], ['减.法（９，２）', '减法（９，２）']]) {
  const sample = tab(signature + input)
  sample.doc.setCursor(1, input.indexOf('（') < 0 ? input.length : input.indexOf('（'))
  assert.equal(context.csayHint(sample.editor)?.list[0].name, '减法')
  context.completeEditorTab(sample.editor)
  check(sample)
  assert.equal(sample.doc.getLine(1), output)
  assert.equal(sample.doc.getCursor().ch, 3)
  sample.doc.undo()
  check(sample)
  assert.equal(sample.dirty, false)
}
{
  const base = '类 商店 { 公开 整数 查询价格(整数 编号) { 返回 编号; } 私有 整数 查询进货价; }\n商店 店;\n'
  const sample = tab(base + '店．')
  for (const query of ['查', '查x', '查xJ', '查xJg', '查询j', 'cx价', 'cha询jg', 'ChaxJG', 'cx价格']) {
    sample.doc.replaceRange(query, { line: 2, ch: 2 }, { line: 2, ch: sample.doc.getLine(2).length })
    sample.doc.setCursor(2, 2 + query.length)
    const choices = context.csayHint(sample.editor)
    assert.deepEqual(Array.from(choices.list, item => item.name), ['查询价格'], query)
  }
  context.completeEditorTab(sample.editor)
  assert.equal(sample.doc.getLine(2), '店．查询价格()')
  sample.doc.undo()
  assert.equal(sample.doc.getLine(2), '店．cx价格')
}
const source = [
  '类 顾客 「',
  '    公开 文本 姓名；',
  '    公开 异步 整数 取号（） 「 返回 ３； 」',
  '    公开 招呼（） 「 打印（“}”）； 」',
  '    私有 整数 余额；',
  '」',
  '／＊',
  '整数 注释假函数（整数 数） 「 返回 数； 」',
  '＊／',
  '文本 说明 = """',
  '无 字符串假函数() { }',
  '""";',
  '无 前一个（顾客 过期） 「 打印（过期）； 」',
  '无 当前（顾客 对象） 「',
  '    若 （真） 「 顾客 局部 = 对象； 」',
  '    对象．',
  '    过期．',
  '    局部．',
  '    对',
].join('\n')
const scope = tab(source)
assert.deepEqual(hints(scope, 15), ['取号() : 任务<整数>', '招呼() : 无', '姓名 : 文本'])
{
  const member = tab('顾客 对象;\n对象．')
  const people = '类 顾客 { 公开 文本 姓名; 私有 文本 密码; 公开 整数 编号; }'
  const goods = '类 商品 { 公开 文本 商品名; }'
  const dependency = name => ({ files: [{ text: people.replace('姓名', name) + '\n' + goods }] })
  member.sourceContext = dependency('姓名')
  assert.deepEqual(hints(member, 1), ['编号 : 整数', '姓名 : 文本'])
  const cached = member.editor.state.csayHintCache
  assert.ok(cached.member)
  member.doc.replaceRange('姓', { line: 1, ch: 3 })
  assert.deepEqual(hints(member, 1), ['姓名 : 文本'])
  assert.equal(member.editor.state.csayHintCache, cached)
  member.doc.undo()
  assert.deepEqual(hints(member, 1), ['编号 : 整数', '姓名 : 文本'])
  member.sourceContext = dependency('称呼')
  assert.deepEqual(hints(member, 1), ['编号 : 整数', '称呼 : 文本'])
  member.checkedVariables = { generation: member.doc.changeGeneration(), values: new context.CsayVariableRows([[0, -1, '对象', '商品']]) }
  assert.deepEqual(hints(member, 1), ['商品名 : 文本'])
  member.doc.replaceRange('商品', { line: 0, ch: 0 }, { line: 0, ch: 2 })
  assert.deepEqual(hints(member, 1), ['商品名 : 文本'])
  member.doc.undo()
  member.checkedVariables = null
  assert.deepEqual(hints(member, 1), ['编号 : 整数', '称呼 : 文本'])
  member.unitySource = true
  const beforeUnity = member.editor.state.csayHintCache
  assert.deepEqual(hints(member, 1), ['编号 : 整数', '称呼 : 文本'])
  assert.notEqual(member.editor.state.csayHintCache, beforeUnity)
  const next = tab('商品 对象;\n对象．')
  next.sourceContext = member.sourceContext
  next.unitySource = true
  next.editor.state.csayHintCache = member.editor.state.csayHintCache
  assert.deepEqual(hints(next, 1), ['商品名 : 文本'])
  const compact = tab('类 店铺 「 公开 文本 标题 = “；｝”； 公开 整数 查询（\n整数 序号）「 整数 临时 = 0； 返回 序号； 」 公开 整数 价格； 私有 整数 成本； 」\n店铺 门店；\n门店．')
  assert.deepEqual(hints(compact, 3), ['查询(整数 序号) : 整数', '标题 : 文本', '价格 : 整数'])
}
assert.deepEqual(hints(scope, 16), [])
assert.deepEqual(hints(scope, 17), [])
assert.ok(hints(scope, 18).some(label => label.startsWith('对象')))
function checkScopes() {
  check(scope)
  const text = context.allSourceText(scope.editor)
  const full = context.editorSourceView(scope.doc.getValue())
  assert.equal(text, full.text)
  assert.equal(context.sourceScans(text).masked, full.masked)
  assert.equal(full.masked.length, scope.docSize)
  return context.scanFunctions(text)
}
let functions = checkScopes()
assert.ok(!functions.注释假函数 && !functions.字符串假函数)
scope.doc.replaceRange('', { line: 6, ch: 0 }, { line: 6, ch: 2 })
assert.ok(checkScopes().注释假函数)
scope.doc.undo()
assert.ok(!checkScopes().注释假函数)
scope.doc.replaceRange('/* 变更行数\n*/\n', { line: 2, ch: 0 })
assert.ok(!checkScopes().字符串假函数)
assert.ok(hints(scope, 17).includes('姓名 : 文本'))
const overload = tab([
  '整数 查询(整数 编号) { 返回 编号; }',
  '类 仓库 {',
  '    私有 无 保密() {}',
  '    公开 文本 查询(文本 名字, 整数 个数) { 返回 名字; }',
  '    无 操作() { 查询（“),（”，７）； }',
  '}',
  '类 分仓 : 仓库 {',
  '    无 操作() {',
  '        保密',
  '    }',
  '}',
  '仓库 货架 = 新 仓库();',
  '货架.查询（“（，)”， /* , （ */ ８）；',
  '查询（９）；',
  '保密',
].join('\n'))
for (const type of ['超时异常', '取消异常', '参数异常']) {
  const caught = tab('试 { 等待 让出(); } 捕获 (' + type + ' 原因) {\n  原因.\n}\n原因.')
  assert.deepEqual(Array.from(hints(caught, 1)).sort(), ['信息 : 文本', '类型 : 文本'])
  assert.deepEqual(Array.from(hints(caught, 3)), [])
}
const jsonTab = tab('JSON解析（“[]”）．\nJSON取原文（“[1]”，“[0]”）．\nJSON解析("[]").取值("[0]", "").')
assert.ok(hints(tab('若（数据 是 列'), 0).some(item => item.startsWith('列表')))
assert.ok(hints(jsonTab, 0).some(item => item.startsWith('取值(')))
for (const line of [1, 2]) assert.ok(hints(jsonTab, line).includes('长度 : 整数'))
const ioTab = tab('输入（）．\n询问("姓名").\n命令行参数().\n命令行参数()[0].\n正则分割(输入(), ",")[0].\n读文件("订单.txt").')
assert.ok(hints(ioTab, 2).includes('数量 : 整数'))
for (const line of [0, 1, 3, 4, 5]) assert.ok(hints(ioTab, line).some(item => item.startsWith('去除空白(')), '输入输出成员 ' + line)
const products = [
  '类 商品 {', '  公开 文本 名称;', '  私有 整数 成本;', '  公开 无 购买(整数 数量) {}', '}',
  '类 容器<货物> {', '  公开 货物 内容;', '  公开 货物 取出() { 返回 内容; }', '}',
  '商品 取商品(文本 编号) { 返回 新 商品(); }', '异步 商品 读商品() { 返回 新 商品(); }',
  '任务<商品>[] 查询组 = [读商品()];',
  '无 查询(商品[] 商品组, 列表<商品> 货架, 表<文本, 商品> 编号, 容器<商品> 包, 列表<容器<商品>> 包组) {',
]
const accesses = ['商品组【０】', '货架[0]', '编号[“A]”]', '包.内容', '包.取出（）', '取商品(“)”）', '包组[0].取出()', '包组[0]?.内容',
  '（等待 限时等待（读商品（），２００））', '(等待 全部完成([读商品(), 读商品()]))[0]', '(等待 (等待 任一完成(查询组)))',
  '(等待 限时等待(全部完成(查询组), 300))[0]',
  '编号.条目()[0].值', '编号.取值(“A”, 新 商品())', '货架.切片(0, 1)[0]', '货架.映射<商品>((商品 值) => 值)[0]', '新 容器<商品>().内容', '(等待 读商品())', '打印($"名称 {货架[0]', '打印($"名 {取商品(“)”）']
const productTab = tab([...products, ...accesses.map(expr => '  ' + expr + '．'),
  '  包组【０】．内容．购买（６）；', '  包.内容.名称', '  名称不存在[0].', '}'].join('\n'))
for (let i = 0; i < accesses.length; i++) {
  const list = hints(productTab, products.length + i)
  assert.ok(list.includes('名称 : 文本') && list.some(item => item.startsWith('购买(')), accesses[i] + ' ' + list)
  assert.ok(!list.some(item => item.includes('成本')))
}
const sourceText = context.allSourceText(productTab.editor)
const mapping = products.length + accesses.findIndex(expr => expr.includes('映射'))
assert.equal(context.codeHoverItem(productTab.editor, { line: mapping, ch: 6 })?.signature, '(转换) : 列表<商品>')
const loopLines = [
  '类 书籍 { 公开 文本 书名;', '  公开 整数 编号;', '  私有 整数 库存; }',
  '列表<书籍> 取书() { 返回 新 列表<书籍>(); }',
  '无 查阅(列表<书籍[]> 书架, 表<文本, 书籍> 目录, 表<文本, 书籍[]>[] 各馆) {',
  '  遍历 (行 在 书架) { 遍历 (本 在 行) { 打印(本.书名); } }',
  '  遍历（条目 对 在 目录．条目（））「 打印（对．值．书名）； 」',
  '  遍历 (本 在 取书().切片(0, 2)) 打印(本.书名);',
  '  遍历 (书架 在 书架[0]) { 打印(书架.书名); }',
  '  遍历 (本 在 各馆[0]["甲)"]) 打印(本.书名);',
  '  遍历 (本 在 [新 书籍(), 新 书籍()]) 打印(本.书名);',
  '  遍历 (书籍 本 在 书架[0]) 打印(本.书名);',
  '  遍历 (本 在 取书().筛选((书籍 值) => 值.书名 != "")) { 打印(本.书名); }',
  '  打印(书架[0][0].书名);',
  '}',
]
const loopTab = tab(loopLines.join('\n'))
for (const checked of [false, true]) {
  if (checked) {
    const analysis = analyzeDocument('查阅.csay', loopTab.doc.getValue(), undefined, editorVariables)
    assert.deepEqual(analysis.diags.filter(d => d.severity === 'error'), [])
    loopTab.checkedVariables = { generation: loopTab.doc.changeGeneration(), values: new context.CsayVariableRows(analysis.variables) }
  }
  for (let line = 5; line < loopLines.length - 1; line++) {
    const ch = loopLines[line].lastIndexOf('书名')
    loopTab.doc.setCursor(line, ch)
    const labels = Array.from(context.csayHint(loopTab.editor)?.list ?? [], x => x.label)
    assert.ok(labels.includes('编号 : 整数') && !labels.some(x => x.includes('库存')), checked + ' ' + loopLines[line] + ' ' + labels)
    assert.equal(context.codeHoverItem(loopTab.editor, { line, ch })?.typeName, '文本')
  }
  const outer = context.scanVariables(context.allSourceText(loopTab.editor), loopTab.doc.indexFromPos({ line: loopLines.length - 2, ch: 2 }))
  assert.equal(outer.本, undefined)
  assert.equal(outer.行, undefined)
  assert.equal(outer.书架, '列表<书籍[]>')
}
for (const [expr, expected] of [['0..8', '整数'], ['["甲，乙", "丙"]', '文本'], ['[1, 2]', '整数'], ['[真, 假]', '真假'],
    ['"中😀文"', '文本'], ['“甲）乙”', '文本'], ['"甲乙".截取(0,1)', '文本']]) {
  const doc = tab('遍历 (值 在 ' + expr + ') { 打印(值); }')
  const code = context.allSourceText(doc.editor)
  for (const checked of [false, true]) {
    if (checked) {
      const result = analyzeDocument('遍历.csay', code, undefined, editorVariables)
      assert.deepEqual(result.diags.filter(d => d.severity === 'error'), [])
      doc.checkedVariables = { generation: doc.doc.changeGeneration(), values: new context.CsayVariableRows(result.variables) }
    }
    assert.equal(context.scanVariables(context.allSourceText(doc.editor), code.lastIndexOf('值')).值, expected, expr)
  }
}
const unfinished = tab(loopLines.slice(0, 5).concat('  遍历 (行 在 书架) { 遍历 (本 在 行) { 本．').join('\n'))
assert.ok(hints(unfinished, 5).includes('书名 : 文本'))
const grouped = tab([
  '整数 计价(整数 编号) => 编号;', '整数 计价(文本 商品) => 2;',
  '类 商店 {', '  公开 无 买(整数 编号) {}', '  公开 无 买(文本 名称) {}',
  '  私有 无 买(整数 编号, 文本 备注) {}', '  公开 静态 无 买(小数 金额) {}', '}',
  '商店 门店 = 新 商店();', '计', '门店.', '商店.',
].join('\n'))
for (const [line, name, label, detail] of [
  [9, '计价', '计价(整数 编号) : 整数', '2 个重载'],
  [10, '买', '买(整数 编号) : 无', '2 个重载'],
  [11, '买', '买(小数 金额) : 无', ''],
]) {
  grouped.doc.setCursor(line, grouped.doc.getLine(line).length)
  const choices = context.csayHint(grouped.editor).list.filter(item => item.name === name)
  assert.equal(choices.length, 1)
  assert.equal(choices[0].label, label)
  assert.equal(choices[0].detail, detail)
}
{
  const inherited = tab([
    '接口 查询<T> { 文本 读取(T 条件); }',
    '接口 按编号 ： 查询<整数> {}',
    '接口 分支 ： 按编号，查询<文本> {}',
    '接口 目录 ： 按编号，分支 { 文本 读取(真假 条件); }',
    '接口 环<T> : 环<列表<T>> { T 读取(); }',
    '类 父<T> { 公开 T 值; 私有 T 隐藏; }',
    '类 子 : 父<列表<整数>> {}',
    '目录 门店 = 空;', '门店．', '接口 重写 : 分支 { 文本 读取(文本 新条件); }',
  ].join('\n'))
  inherited.doc.setCursor(8, 3)
  const choices = context.csayHint(inherited.editor).list.filter(item => item.name === '读取')
  assert.equal(choices.length, 1)
  assert.equal(choices[0].detail, '3 个重载')
  const source = context.allSourceText(inherited.editor)
  const types = context.scanTypes(source)
  const members = name => context.classMembers(source, types, name)
  assert.deepEqual(Array.from(members('目录')._methods.读取.overloads, e => e.params), ['真假 条件', '整数 条件', '文本 条件'])
  assert.equal(members('按编号')._methods.读取.params, '整数 条件')
  assert.deepEqual(Array.from(members('重写')._methods.读取.overloads, e => e.params), ['文本 新条件', '整数 条件'])
  assert.equal(members('查询')._methods.读取.params, 'T 条件')
  assert.equal(members('环')._methods.读取.ret, 'T')
  assert.equal(members('子')._fields.值, '列表<整数>')
  assert.equal(members('子')._fields.隐藏, undefined)
}
{
  const chained = tab([
    '类 商店 { 私有 整数 选择(真假 隐藏) => 0; 公开 文本 选择(整数 编号) => “茶”; 公开 静态 整数 选择(文本 名称) => 1; }',
    '商店 门店 = 新 商店();', '门店.选择(7).',
  ].join('\n'))
  assert.ok(hints(chained, 2).some(label => label.startsWith('长度')))
  const source = context.allSourceText(chained.editor)
  assert.equal(context.argumentInfoAt(source, source.indexOf('7')).name, '参数「编号」')
  assert.equal(context.codeHoverItem(chained.editor, { line: 2, ch: 4 }).signature, '(整数 编号) : 文本')
}
const namedArgs = context.allSourceText(tab('无 付款(整数 价格, 整数 件数) {}\n付款（件数：7，价格：8）;').editor)
assert.equal(context.argumentInfoAt(namedArgs, namedArgs.indexOf('7')).name, '参数「件数」')
assert.equal(context.argumentInfoAt(namedArgs, namedArgs.indexOf('8')).name, '参数「价格」')
const purchase = context.argumentInfoAt(sourceText, sourceText.lastIndexOf('6'))
assert.equal(purchase?.name, '参数「数量」')
const hoverLine = products.length + accesses.length + 1
assert.equal(context.codeHoverItem(productTab.editor, { line: hoverLine, ch: 5 })?.typeName, '商品')
assert.equal(context.codeHoverItem(productTab.editor, { line: hoverLine, ch: 8 })?.typeName, '文本')
assert.deepEqual(hints(productTab, hoverLine + 1), [])
const signatures = context.allSourceText(overload.editor)
assert.equal(context.scanFunctions(signatures).查询.ret, '整数')
assert.equal(context.argumentInfoAt(signatures, signatures.indexOf('7')).name, '参数「个数」')
assert.equal(context.argumentInfoAt(signatures, signatures.indexOf('8')).name, '参数「个数」')
assert.equal(context.argumentInfoAt(signatures, signatures.indexOf('9')).name, '参数「编号」')
for (const line of [8, 14]) assert.ok(!hints(overload, line).some(label => label.startsWith('保密(')))
const changing = tab('无 当前() {\n  整数 订单甲 = 1;\n  打印(订);\n}')
function pendingHints() {
  const line = changing.doc.getLine(2)
  changing.doc.setCursor(2, line.indexOf(')'))
  return Array.from(context.csayHint(changing.editor)?.list ?? [], item => item.name)
}
assert.ok(pendingHints().includes('订单甲'))
const first = changing.editor.state.csayHintCache
assert.ok(first)
changing.checkedVariables = { generation: changing.doc.changeGeneration(), values: new context.CsayVariableRows([[0, -1, '订单乙', '文本']]) }
assert.ok(pendingHints().includes('订单乙'))
assert.ok(!pendingHints().includes('订单甲'))
changing.doc.replaceRange('单', { line: 2, ch: 6 })
assert.ok(pendingHints().includes('订单甲'))
assert.ok(changing.editor.state.csayHintCache === first)
changing.doc.replaceRange('丙', { line: 1, ch: 7 }, { line: 1, ch: 8 })
assert.ok(pendingHints().includes('订单丙'))
assert.ok(!pendingHints().includes('订单甲'))
changing.sourceContext = { files: [{ text: '整数 订单丁() { 返回 1; }' }] }
assert.ok(pendingHints().includes('订单丁'))
changing.sourceContext = null
assert.ok(!pendingHints().includes('订单丁'))
{
  const view = tab('𠮷;')
  view.checkedVariables = { generation: view.doc.changeGeneration(), values: new context.CsayVariableRows([
    [0, -1, '金额', '整数'], [0, 2, '金额', '文本'], [0, 3, '临时', '真假'],
  ]) }
  const source = context.allSourceText(view.editor)
  assert.equal(context.scanVariables(source, 2).金额, '文本')
  assert.equal(context.scanVariables(source, 3).金额, '整数')
  assert.equal(context.scanVariables(source, 3).临时, undefined)
}
const normal = tab('检测\n游戏对\n自身游\n游戏对象 对象;\n对象.')
const unity = tab(normal.doc.getValue())
unity.unitySource = true
for (const [line, name] of ['检测盒', '游戏对象', '自身游戏对象', null, '销毁'].entries()) {
  if (!name) continue
  assert.ok(hints(unity, line).some(label => label.startsWith(name)))
  assert.ok(!hints(normal, line).some(label => label.startsWith(name)))
}
{
  const names = new Set([...Object.keys(context.UNITY_TYPE_MEMBERS), ...Object.keys(context.UNITY_ENUM_MEMBERS),
    ...Object.keys(context.UNITY_DELEGATES), ...context.UNITY_STRUCT_NAMES])
  assert.deepEqual(names, UNITY_PRELUDE_TYPES)
  const view = tab('文本对齐．\n渐变 渐层;\n渐层.求\n物理材质 地板;\n地板.取动\n物理材质2D 地面;\n地面.取摩\n点击事\n浮点事件 变化;\n渐层.求值(1.0);')
  view.unitySource = true
  for (const [row, expected] of [[0, '左上'], [2, '求值'], [4, '取动态摩擦'], [6, '取摩擦'], [7, '点击事件']])
    assert.ok(hints(view, row).some(label => label.startsWith(expected)), expected)
  assert.equal(context.codeHoverItem(view.editor, { line: 8, ch: 1 }).signature, '(浮点数) : 无')
  assert.equal(context.codeHoverItem(view.editor, { line: 9, ch: 4 }).signature, '(浮点数 时间) : 颜色')
  view.unitySource = false
  assert.ok(!hints(view, 7).some(label => label.startsWith('点击事件')))
}
const calls = tab('游戏对象 对象;\n对象.设为激活(真);\n检测盒(中心, 尺寸, 旋转);')
calls.unitySource = true
const apiText = context.allSourceText(calls.editor)
assert.equal(context.argumentInfoAt(apiText, apiText.indexOf('真')).name, '参数「值」')
assert.equal(context.argumentInfoAt(apiText, apiText.indexOf('尺寸')).name, '参数「半尺寸」')
calls.unitySource = false
assert.equal(context.argumentInfoAt(context.allSourceText(calls.editor), apiText.indexOf('尺寸')), null)
const imports = tab('外部．')
imports.editor.state.csayTab.sourceContext = { files: [], globalTypes: { 外部: '文本' }, globals: ['外部'] }
assert.ok(hints(imports, 0).length)
// 同一方法内移动光标、增删局部声明时，与从头扫描的标签、排序、替换范围逐次对照。
const bodyPrefix = '整数 工单全局 = 1;\n类 车间 「\n  公开 整数 工单字段；\n  公开 无 查询（整数 工单参数） 「\n'
const bodySuffix = '\n  」\n」\n整数 工单函数() { 返回 2; }'
const changingBody = tab(bodyPrefix + bodySuffix)
function candidatesAt(t, marker) {
  const index = t.doc.getValue().lastIndexOf(marker) + marker.length
  t.doc.setCursor(t.doc.posFromIndex(index))
  const found = context.csayHint(t.editor)
  return found && { labels: Array.from(found.list, item => item.label), from: found.from.ch, to: found.to.ch }
}
let cachedBody
for (const [i, fragment] of [
  '整数 工单甲 ＝ １； 打印（工单）；',
  '文本 工单乙 ＝ “忽略」”； 打印（工单）；',
  '若（真）「 整数 工单丙 ＝ ３； 打印（工单）； 」',
  '若（真）「 整数 工单丙 ＝ ３； 」 打印（工单）；',
  '/* 」 */ 整数 工单丁 = 1;\n工单',
  '整数 工单戊 ＝ １； 打印（工单）；',
  '整数[] 编号 = [1]; 遍历 (工单子项 在 编号) { 打印（工单）； }',
  '遍历 (工单序号 在 0..4) { 打印（工单）； }',
  '列表<整数[]> 数据 = 新 列表<整数[]>(); 遍历 (行 在 数据) { 遍历 (工单项 在 行) 打印（工单）； }',
  '遍历 (工单子项 在 [1, 2]) { 打印（工单）； }',
  '整数 工单嵌套() { 返回 1; }\n打印（工单）；',
  '打印（工单）； /*',
  '文本 说明 = """\n打印（工单）；',
  '整数 工单末 ＝ １； 打印（工单）；',
].entries()) {
  const text = bodyPrefix + fragment + bodySuffix
  changingBody.doc.setValue(text)
  check(changingBody)
  const fresh = tab(text)
  const marker = fragment.endsWith('工单') ? '\n工单' : '打印（工单'
  const actual = candidatesAt(changingBody, marker)
  assert.deepEqual(actual, candidatesAt(fresh, marker), fragment)
  if (!i) {
    cachedBody = changingBody.editor.state.csayHintCache.body
    assert.ok(cachedBody)
  } else if (i < 9) assert.equal(changingBody.editor.state.csayHintCache.body, cachedBody)
  if (i === 1) {
    for (const name of ['工单乙', '工单参数', '工单全局', '工单字段', '工单函数']) assert.ok(actual.labels.some(label => label.startsWith(name)), name)
    assert.ok(!actual.labels.some(label => label.startsWith('工单甲')))
  }
  if (i === 3) assert.ok(!actual.labels.some(label => label.startsWith('工单丙')))
}
for (const [from, to] of [['工单参数', '工单新参数'], ['工单函数', '工单新函数'], ['工单字段', '工单新字段']]) {
  const text = changingBody.doc.getValue().replace(from, to)
  changingBody.doc.setValue(text)
  const actual = candidatesAt(changingBody, '打印（工单')
  assert.deepEqual(actual, candidatesAt(tab(text), '打印（工单'))
  assert.ok(actual.labels.some(label => label.startsWith(to)))
  assert.ok(!actual.labels.some(label => label.startsWith(from)))
}
console.log('CodeMirror 文档变更、撤销、异步保存、中文补全、作用域和跨行着色状态通过')

function summary(times) {
  times.sort((a, b) => a - b)
  return { median: +times[times.length >> 1].toFixed(3), p95: +times[Math.floor(times.length * 0.95)].toFixed(3) }
}
if (process.argv.includes('--bench')) {
  const count = 800
  const body = Array.from({ length: count }, (_, i) =>
    '整数 计算' + i + '（整数 参数） 「 整数 结果 ＝ 参数 ＋ ３； 返回 结果； 」').join('\n')
  const main = tab(body + '\n整数 查询（整数 货号） 「 整数 订单号 ＝ 货号； 打印（）； 」')
  main.unitySource = true
  const ch = main.doc.getLine(count).indexOf('打印（') + 3
  const changes = [], completions = []
  const words = ['订单', '计算7', '货']
  let previous = ''
  for (let i = 0; i < 40; i++) {
    const word = words[i % words.length]
    const start = performance.now()
    main.doc.replaceRange(word, { line: count, ch }, { line: count, ch: ch + previous.length })
    main.doc.setCursor({ line: count, ch: ch + word.length })
    flush()
    const at = performance.now()
    const result = context.csayHint(main.editor)
    const end = performance.now()
    assert.ok(result?.list.some(item => item.name.startsWith(word)))
    assert.ok(!result.list.some(item => item.name === '参数'))
    if (i >= 9) {
      changes.push(at - start)
      completions.push(end - at)
    }
    previous = word
  }
  console.log('800 个中文函数，31 次连续编辑，毫秒', { change: summary(changes), completion: summary(completions) })

  const rebuild = []
  for (let i = 0; i < 40; i++) {
    const name = '工单' + i
    const line = '整数 查询（整数 货号） 「 整数 ' + name + ' ＝ 货号； 打印（工单）； 」'
    main.doc.replaceRange(line, { line: count, ch: 0 }, { line: count, ch: main.doc.getLine(count).length })
    main.doc.setCursor(count, line.lastIndexOf('工单') + 2)
    flush()
    const start = performance.now()
    const hints = context.csayHint(main.editor)
    const end = performance.now()
    assert.ok(hints.list.some(item => item.name === name))
    assert.ok(!hints.list.some(item => item.name === '工单' + (i - 1)))
    if (i >= 9) rebuild.push(end - start)
  }
  console.log('修改局部声明后重新计算候选，毫秒', summary(rebuild))
  const cold = tab(body + '\n')
  const iterations = [], full = []
  for (let i = 0; i < 40; i++) {
    const name = '工单' + i
    const line = '整数 查询（整数 货号） 「 整数[] 编号 = [货号]； 遍历（' + name + ' 在 编号） 「 打印（工单）； 」 」'
    const labels = []
    for (const doc of i % 2 ? [main, cold] : [cold, main]) {
      doc.doc.replaceRange(line, { line: count, ch: 0 }, { line: count, ch: doc.doc.getLine(count).length })
      doc.doc.setCursor(count, line.lastIndexOf('工单') + 2)
      flush()
      if (doc === cold) doc.editor.state.csayHintCache = null
      const start = performance.now()
      const hints = context.csayHint(doc.editor)
      const end = performance.now()
      assert.ok(hints.list.some(item => item.name === name && item.label.includes('整数')))
      assert.ok(!hints.list.some(item => item.name === '工单' + (i - 1)))
      labels.push(Array.from(hints.list, item => item.label))
      if (i >= 9) (doc === cold ? full : iterations).push(end - start)
    }
    assert.deepEqual(labels[0], labels[1])
  }
  console.log('修改遍历变量后重新计算候选，毫秒', { full: summary(full), local: summary(iterations) })
}
{
  const bench = process.argv.includes('--bench')
  const count = bench ? 800 : 245
  const methods = Array.from({ length: count }, (_, i) => '公开 整数 计算' + i + '(整数 参数){ 返回 参数; }').join('\n')
  const left = '整数 求值(){ 返回 自．'
  const book = '类 账本 {\n' + methods + '\n' + left + '(1); }\n}'
  const steps = ['计', '计算', '计算2', '计算210', '计算2', '计算211', '计算2', '计算', '计', 'js', 'jisuan', 'js', 'js210', 'js', '计蒜', '']
  function compareMemberHints(corrections) {
    const live = tab(book), control = tab(book)
    const coldMember = [], warmMember = []
    for (let i = 0; i < (bench ? 40 : steps.length); i++) {
      const word = corrections ? steps[i % steps.length] : ['计', '计算', '计算2', '计算' + (210 + i), 'js', 'jisuan', '计蒜', ''][i % 8]
      const results = []
      for (const t of i % 2 ? [live, control] : [control, live]) {
        const line = count + 1
        t.doc.replaceRange(word, {line, ch: left.length}, {line, ch: t.doc.getLine(line).indexOf('(1)')})
        t.doc.setCursor(line, left.length + word.length)
        flush()
        if (t === control) t.editor.state.csayHintCache = null
        const start = performance.now()
        const result = context.csayHint(t.editor)
        if (i >= 9) (t === control ? coldMember : warmMember).push(performance.now() - start)
        if (i === 2 && t === live) assert.ok(t.editor.state.csayHintCache.ranks)
        results.push([result?.from, result?.to, result?.list.map(item => [item.label, item.detail, item.matchScore])])
        if (word === '计' || word === 'js') assert.equal(result.list.length, 200)
        if (word === 'js210') assert.equal(result.list[0].name, '计算210')
        if (t === live && i === 2) {
          result.list[0].label = '已被菜单修改'
          result.selectedHint = 9
          const again = context.csayHint(t.editor)
          assert.equal(again.selectedHint, undefined)
          assert.equal(again.list[0].label, results.at(-1)[2][0][0])
        }
      }
      assert.deepEqual(results[0], results[1], word)
    }
    if (bench) console.log(corrections ? '800 个成员退格与重新选字，毫秒' : '800 个成员连续输入与删除，毫秒',
      { full: summary(coldMember), incremental: summary(warmMember) })
  }
  if (bench) compareMemberHints(false)
  compareMemberHints(true)
}

async function verifyUnitySetting(root, fetch) {
  const project = { root: join(root, '游戏'), assets: join(root, '游戏', 'Assets'), name: '游戏' }
  mkdirSync(project.assets, { recursive: true })
  mkdirSync(join(project.root, 'ProjectSettings'))
  writeFileSync(join(project.root, 'ProjectSettings/ProjectVersion.txt'), 'm_EditorVersion: 6000.0.1f1')
  const file = join(project.assets, 'Csay中文别名.json')
  const controls = {}
  const control = key => controls[key] ??= { ...element, focus() {} }
  const env = vm.createContext({
    document: { getElementById: control }, fetch, SESSION_KEY: 'test', TREE_ROOT: project.root, TREE: { unityProject: project },
    window: { addEventListener() {} }, cm: { focus() {} }, projectModal: { classList: { add() {}, remove() {} } }, TABS: [], loadTree() {},
    setStatus(message) { throw new Error(message) },
  })
  for (const script of ['workspace', 'project']) vm.runInContext(readFileSync(url('tools/editor/' + script + '.js'), 'utf8'), env)
  await env.editProject()
  const toggle = control('projNamespaces')
  const error = control('projUnityError')
  assert.equal(toggle.checked, false)
  assert.equal(toggle.disabled, false, error.textContent)
  assert.ok(!existsSync(file))
  toggle.checked = true
  await env.saveProjectForm()
  assert.equal(JSON.parse(readFileSync(file, 'utf8')).保留命名空间, true)
  await env.editProject()
  assert.equal(toggle.checked, true)
  const data = { 保留命名空间: true, 类型: [{ 名称: '商品', 'C#类型': 'Shop.Item' }] }
  writeFileSync(file, JSON.stringify(data))
  toggle.checked = false
  await env.saveProjectForm()
  assert.match(error.textContent, /磁盘/)
  assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')), data)
  await env.editProject()
  toggle.checked = false
  env.TABS.push({ path: file, dirty: true })
  await env.saveProjectForm()
  assert.match(error.textContent, /先保存/)
  env.TABS.length = 0
  await env.saveProjectForm()
  assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')), { ...data, 保留命名空间: false })
  const original = '{\n\t"类型": [], "附加": {"保留命名空间": false, "编号": 9223372036854775807}\n}\n'
  writeFileSync(file, original)
  for (const enabled of [true, false]) {
    await env.editProject()
    toggle.checked = enabled
    await env.saveProjectForm()
    assert.equal(readFileSync(file, 'utf8'), original.replace('"类型"', '"保留命名空间": ' + enabled + ',\n\t"类型"'))
  }
  console.log('Unity 命名空间开关、保留中文别名、未保存内容和外部修改保护通过')
}

async function verifyNestedProject(root, fetch) {
  const workspace = join(root, '多项目')
  const app = join(workspace, '商店')
  const manifest = join(app, '商品.csayproj')
  const main = join(workspace, '项目.csayproj')
  mkdirSync(join(app, '程序'), { recursive: true })
  writeFileSync(main, '{"name":"根项目"}')
  for (const name of ['主', '新']) writeFileSync(join(app, '程序', name + '.csay'), '打印(42);')
  writeFileSync(manifest, '\uFEFF{\r\n"name":"商品","编号":9223372036854775807,\r\n' +
    '"targets":[{"entry":"程序/主.csay","output":"商店","附加":"保留"}]}\r\n')
  const controls = {}
  const control = key => controls[key] ??= { ...element, focus() {} }
  const env = vm.createContext({
    document: { getElementById: control }, fetch, SESSION_KEY: 'test', TREE_ROOT: workspace, TREE: {}, treeEl: element, TABS: [],
    window: { addEventListener() {} }, cm: { focus() {} }, projectModal: { classList: { add() {}, remove() {} } },
  })
  for (const script of ['workspace', 'tree', 'project']) vm.runInContext(readFileSync(url('tools/editor/' + script + '.js'), 'utf8'), env)
  Object.assign(env, { loadTree() {}, selectTreePath() {}, setStatus() {} })
  assert.ok(await env.openPath(manifest))
  assert.equal(control('projTitle').textContent, '项目设置 · 商店/商品.csayproj')
  assert.equal(control('projName').value, '商品')
  assert.equal(control('projEntry').value, '程序/主.csay')
  control('projEntry').value = '程序/新.csay'
  control('projOutput').value = '新输出'
  assert.ok(await env.saveProjectForm(), control('projError').textContent)
  const read = () => JSON.parse(readFileSync(manifest, 'utf8').slice(1))
  assert.equal(read().entry, '程序/新.csay')
  assert.equal(read().targets[0].entry, read().entry)
  assert.equal(read().targets[0].output, '新输出')
  assert.ok(await env.setProjectEntry(join(app, '程序', '主.csay')))
  assert.equal(read().targets[0].entry, '程序/主.csay')
  assert.equal(read().targets[0].附加, '保留')
  assert.match(readFileSync(manifest, 'utf8'), /^\uFEFF\{\r\n.*9223372036854775807/s)
  writeFileSync(manifest, '\uFEFF{"targets":[{"entry":"程序/主.csay","标记":1},{"entry":"程序/新.csay","标记":2}]}')
  await env.openPath(manifest)
  assert.equal(control('projOutput').value, '主')
  assert.equal(control('projTargets').value, '程序/主.csay=主\n程序/新.csay=新')
  control('projTargets').value = '程序/新.csay=新\n程序/主.csay=主'
  assert.ok(await env.saveProjectForm())
  assert.equal(read().output, '新')
  assert.deepEqual(read().targets.map(t => t.标记), [2, 1])
  await env.openPath(manifest)
  writeFileSync(manifest, '{"外部修改":true}')
  assert.equal(await env.saveProjectForm(), false)
  assert.match(control('projError').textContent, /磁盘/)
  assert.equal(readFileSync(manifest, 'utf8'), '{"外部修改":true}')
  assert.equal(readFileSync(main, 'utf8'), '{"name":"根项目"}')
  console.log('子项目表单、首目标同步、就近设置入口、扩展字段和外部冲突保护通过')
}

async function verifyDiskInputs() {
  const root = mkdtempSync(join(tmpdir(), 'Csay-编辑器依赖-'))
  const file = name => join(root, name + '.csay')
  const dir = { ...process.env, CSAY_EDITOR_STATE_DIR: root, CSAY_BUILD_DIR: root, LOCALAPPDATA: root, TMP: root, TEMP: root }
  const child = fork(url('tools/editor-server.mjs'), [root, '--no-open', '--background', '--editor-port=49391'], {
    execArgv: ['--import', new URL('./固定文件时间.mjs?file=价格.csay', import.meta.url).href],
    windowsHide: true, cwd: root, env: dir, stdio: ['ignore', 'ignore', 'inherit', 'ipc'],
  })
  const closed = once(child, 'exit')
  try {
    const [port] = await Promise.race([once(child, 'message', { signal: AbortSignal.timeout(15000) }), closed])
    assert.ok(port > 0)
    const send = (endpoint, options) => fetch('http://127.0.0.1:' + port + endpoint, options)
    await verifyUnitySetting(root, send)
    await verifyNestedProject(root, send)
    const pageText = await (await send('/')).text()
    for (const name of ['type-members.cjs', 'variable-rows.cjs']) {
      const asset = Array.from(pageText.matchAll(/src="(\/editor\/[^"]+\.cjs\?v=[^"]+)"/g),
        match => match[1]).find(path => path.startsWith('/editor/' + name + '?'))
      assert.ok(asset && pageText.indexOf(asset) < pageText.indexOf('/editor/hints.js'))
      const response = await send(asset)
      assert.equal(response.status, 200)
      assert.match(response.headers.get('content-type'), /javascript/)
      assert.equal(await response.text(), readFileSync(url('tools/editor/' + name), 'utf8'))
    }
    const symbolsIndex = pageText.indexOf('/editor/symbols.js')
    assert.ok(symbolsIndex >= 0 && symbolsIndex < pageText.indexOf('/editor/settings.js'),
      '设置首次应用前必须已加载符号高亮函数')
    let failure
    Object.assign(context, {
      fetch: send, AbortController, TABS: [], refreshSavedTimeline() {},
      setStatus(message, type) { if (type === 'err') failure = message },
    })
    load('tools/editor/disk-changes.js')
    load('tools/editor/tree.js')
    Object.assign(context, { renderTree() {}, renderProject() {}, connectEditorEvents() {} })
    const missing = { root: join(root, '已移走'), files: [{ path: file('已删除') }] }
    await context.restoreSessionFiles(missing)
    assert.equal(context.TREE_ROOT, root)
    assert.match(failure, /已移走.*文件夹不存在.*已删除/)
    failure = undefined
    context.TREE_ROOT = ''
    const restoring = context.restoreSessionFiles(missing)
    await Promise.all([restoring, context.loadTree(root)])
    assert.equal(context.TREE_ROOT, root)
    assert.equal(context.treeRequest, 4, '恢复不覆盖手动切换的目录')
    failure = undefined
    const post = async (name, body) => {
      const response = await send('/api/' + name, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
      })
      const data = await response.json()
      assert.ok(response.ok && !data.error, JSON.stringify(data))
      return data
    }
    {
      const workspace = join(root, '查引用')
      mkdirSync(workspace)
      const lib = join(workspace, '明细.csay')
      const caller = join(workspace, '收银.csay')
      const code = '公开 整数 小计() => 1;'
      const baseContent = '引 明细;\n打印(0);'
      const content = '引 明细;\n打印(小计());'
      writeFileSync(lib, code)
      writeFileSync(caller, baseContent)
      const select = text => ({ file: lib, text, workspace, line: 1, col: 7 })
      const references = async text => (await post('references', select(text))).refs.map(r => r.file)
      assert.deepEqual(await references(code), [lib])
      await post('save', { file: caller, baseContent, content })
      assert.deepEqual(await references(code), [lib, caller])
      const next = '合计'
      const result = await post('rename-symbol', { ...select(code), next })
      assert.equal(result.count, 2)
      assert.deepEqual(await references(code.replace('小计', next)), [lib, caller])
      assert.equal(readFileSync(caller, 'utf8'), content.replace('小计', next))
      console.log('编辑器 HTTP 保存后立即查引用、跨文件改名和重查通过')
    }
    {
      const workspace = join(root, '草稿改名')
      mkdirSync(workspace)
      const lib = join(workspace, '计价.csay'), caller = join(workspace, '订单.csay')
      const hidden = join(workspace, '日报.csay'), note = join(workspace, '说明.md')
      const code = '公开 整数 单价() => 1;'
      const initial = '引 计价;\r\n打印(单价());'
      const draft = '引 计价;\n打印(单价() + 单价());\n整数 示例(整数 单价) => 单价;'
      writeFileSync(lib, '\uFEFF' + code)
      writeFileSync(caller, '打印(0);')
      writeFileSync(hidden, '\uFEFF' + initial)
      writeFileSync(note, '原文')
      const prior = { ACTIVE: context.ACTIVE, TABS: context.TABS, WORKSPACE: context.WORKSPACE,
        cm: context.cm, askText: context.askText, fetch: context.fetch }
      Object.assign(context, { TABS: [], WORKSPACE: workspace, ACTIVE: 0, askText: async () => '售价' })
      const open = async path => {
        const data = await context.readEditorFile(path)
        return Object.assign(tab(data.content), { path, diskStamp: data.diskStamp, preview: data.preview })
      }
      const timeline = async path => (await (await send('/api/timeline?file=' + encodeURIComponent(path))).json()).versions
      const main = await open(lib), order = await open(caller), unrelated = await open(note)
      context.cm = main.editor
      const rename = async () => {
        failure = undefined
        main.doc.setCursor(0, 7)
        await context.renameSymbol()
        flush()
      }
      unrelated.doc.setValue('不应保存的笔记')
      order.doc.setValue(draft)
      flush()
      await rename()
      assert.equal(failure, undefined)
      assert.equal(context.current(), main)
      const report = context.TABS.find(t => t.path === hidden)
      assert.equal(report.doc.getValue(), '引 计价;\n打印(售价());')
      assert.equal(order.doc.getValue(), draft.replaceAll('单价()', '售价()'))
      assert.equal(main.doc.getValue(), code.replace('单价', '售价'))
      assert.equal(readFileSync(caller, 'utf8'), '打印(0);')
      assert.equal(readFileSync(hidden, 'utf8'), '\uFEFF' + initial)
      assert.equal(readFileSync(lib, 'utf8'), '\uFEFF' + code)
      assert.deepEqual(await timeline(lib), [])
      for (const t of [main, order, report]) { check(t); assert.ok(t.dirty); t.doc.undo(); check(t) }
      assert.equal(order.doc.getValue(), draft)
      assert.ok(!main.dirty && !report.dirty && order.dirty)
      context.fetch = async (...args) => {
        const response = await send(...args)
        order.doc.replaceRange('// 继续编辑\n', { line: 0, ch: 0 })
        return response
      }
      await rename()
      assert.match(failure, /改名期间已改变/)
      assert.equal(main.doc.getValue(), code)
      assert.equal(order.doc.getValue(), '// 继续编辑\n' + draft)
      assert.ok(!report.dirty)
      context.fetch = send
      order.doc.setValue('打印(0);')
      flush()
      await rename()
      assert.equal(failure, undefined)
      assert.equal(readFileSync(hidden, 'utf8'), '\uFEFF' + initial.replace('单价', '售价'))
      assert.equal(readFileSync(lib, 'utf8'), '\uFEFF' + code.replace('单价', '售价'))
      assert.ok(!main.dirty && !report.dirty && unrelated.dirty)
      assert.equal(readFileSync(note, 'utf8'), '原文')
      assert.equal((await timeline(lib)).length, 1)
      assert.equal((await timeline(hidden)).length, 1)
      assert.deepEqual(await timeline(note), [])
      main.doc.undo()
      check(main)
      assert.equal(main.doc.getValue(), code)
      assert.ok(main.dirty)
      main.doc.redo()
      check(main)
      assert.ok(!main.dirty)
      unrelated.doc.setValue('原文')
      order.doc.setValue('引 计价;\n打印(售价());')
      order.doc.setCursor(1, 4)
      order.floating = true
      flush()
      context.askText = async () => '含税价'
      await context.renameSymbol(order.editor)
      flush()
      assert.equal(failure, undefined)
      assert.equal(order.doc.getValue(), '引 计价;\n打印(含税价());')
      assert.equal(main.doc.getValue(), code.replace('单价', '含税价'))
      const writes = []
      context.fetch = (endpoint, options) => {
        if (endpoint === '/api/save') writes.push(JSON.parse(options.body).file)
        return send(endpoint, options)
      }
      assert.ok(await context.saveChangedTabs(), failure)
      assert.deepEqual(writes, [lib, caller, hidden])
      assert.ok(context.TABS.every(t => !t.dirty))
      assert.equal(readFileSync(lib, 'utf8'), '\uFEFF' + code.replace('单价', '含税价'))
      assert.equal(readFileSync(hidden, 'utf8'), '\uFEFF' + initial.replace('单价', '含税价'))
      assert.equal((await timeline(lib)).length, 2)
      assert.equal(readFileSync(caller, 'utf8'), '引 计价;\n打印(含税价());')
      context.fetch = send
      writeFileSync(hidden, initial.replace('单价', '含税价') + ' // 磁盘已变化')
      context.askText = async () => '未税价'
      await rename()
      assert.match(failure, /磁盘上的文件已修改/)
      report.diskStamp = (await context.readEditorFile(hidden)).diskStamp
      report.diskChange = 'changed'
      await rename()
      assert.match(failure, /磁盘上的文件已修改/)
      assert.equal(readFileSync(lib, 'utf8'), '\uFEFF' + code.replace('单价', '含税价'))
      assert.equal(main.doc.getValue(), code.replace('单价', '含税价'))
      assert.match(readFileSync(hidden, 'utf8'), /磁盘已变化$/)
      assert.equal((await timeline(lib)).length, 2)
      Object.assign(context, prior)
      failure = undefined
      console.log('F2 草稿、作用域、后台标签、撤销、保存范围与并发冲突通过')
    }
    {
      const prior = Object.fromEntries(['TABS', 'ACTIVE', 'tab', 'pollEditorDebug', 'showDebugDetails', 'openPath', 'saveSession']
        .map(key => [key, context[key]]))
      let paused, opened
      Object.assign(context, { TABS: [], ACTIVE: 0, tab() {}, pollEditorDebug() {}, saveSession() {},
        showDebugDetails(state) { paused = state }, openPath(path) { opened = path } })
      const folder = join(root, '重新调试')
      mkdirSync(folder)
      const entry = join(folder, '主.csay'), helper = join(folder, '定价.csay'), note = join(folder, '笔记.md')
      writeFileSync(entry, '引 定价;\n打印(计算(6));')
      writeFileSync(helper, '公开 整数 计算(整数 数量) {\n  整数 结果 = 数量 * 3;\n  返回 结果;\n}')
      writeFileSync(note, '原文')
      const open = async path => context.addTab(await context.readEditorFile(path), null, true)
      const main = await open(entry), lib = await open(helper), draft = await open(note)
      draft.doc.setValue('临时笔记')
      flush()
      context.changeDebugBreakpoint(entry, 2)
      context.changeDebugBreakpoint(helper, 3)
      const pause = async (path, line, stop = 1) => {
        const session = context.debugSession
        assert.ok(session?.id, failure)
        const deadline = performance.now() + 15000
        while (context.debugPhase !== 'paused' || session.stop < stop) {
          assert.ok(context.debugSession && performance.now() < deadline, JSON.stringify(paused))
          const state = await context.debugRequest('/api/debug?session=' + session.id + '&revision=' + session.revision + '&wait=1')
          context.applyDebugState(session, state)
        }
        assert.equal(opened, path)
        assert.equal(paused.stack[0].line, line)
      }
      await context.startEditorDebug()
      await pause(entry, 2)
      await context.editorDebugCommand('continue')
      await pause(helper, 3, 2)
      context.ACTIVE = 1
      context.changeDebugBreakpoint(entry, 2)
      lib.doc.replaceRange('// 新价格\n', { line: 1, ch: 0 })
      lib.doc.replaceRange('4', { line: 2, ch: 15 }, { line: 2, ch: 16 })
      flush()
      assert.equal(context.debugLocation, null)
      const first = context.debugSession
      lib.diskChange = 'changed'
      await context.restartEditorDebug()
      assert.match(failure, /磁盘/)
      assert.equal(context.debugSession, first)
      assert.equal(context.debugPhase, 'paused')
      lib.diskChange = null
      failure = undefined
      context.changeDebugBreakpoint(entry, 2)
      await context.restartEditorDebug()
      assert.equal(failure, undefined)
      assert.notEqual(context.debugSession.id, first.id)
      await pause(entry, 2)
      await context.editorDebugCommand('continue')
      await pause(helper, 4, 2)
      assert.equal(paused.variables.find(item => item.name === '结果')?.value, '24')
      assert.equal(readFileSync(note, 'utf8'), '原文')
      assert.ok(draft.dirty && !main.dirty && !lib.dirty)
      await context.restartEditorDebug()
      await pause(entry, 2)
      assert.match(paused.output, /复用调试程序/)
      await context.editorDebugCommand('stop')
      assert.equal(context.debugSession, null)
      context.debugBreakpoints.clear()
      Object.assign(context, prior)
      console.log('HTTP 调试从调用文件重新启动原入口、保存冲突保留会话、断点随行、跳过笔记与复用调试程序通过')
    }
    const page = randomUUID()
    const main = '引 中转;\n打印(原价());'
    const before = '整数 原价() { 返回 1; }'
    const after = '整数 现价() { 返回 2; }'
    const price = file('价格')
    writeFileSync(file('中转'), '引 价格;')
    writeFileSync(price, before)
    function create(name, text) {
      const t = tab(text)
      t.path = file(name)
      t.name = name + '.csay'
      context.scheduleCheck(t)
      return t
    }
    const caller = create('主', main)
    const other = create('副', main)
    async function diagnose(t) {
      await context.checkSourceTab(t, t.checkRevision)
      assert.equal(t.problems.state, 'ready', t.problems.error)
      return t.problems.diagnostics
    }
    const count = context.TABS.length
    const grade = create('分档', '打印("😀"); 选择 (3) { 情况 ８．．２: 打印("命中"); }')
    const [issue] = await diagnose(grade)
    const fix = issue.quickFix
    assert.equal(fix.text, '２．．８')
    assert.equal(grade.doc.getValue().slice(fix.start, fix.end), '８．．２')
    grade.doc.replaceRange(fix.text, { line: 0, ch: fix.start }, { line: 0, ch: fix.end })
    check(grade)
    assert.equal((await diagnose(grade)).length, 0)
    console.log('内置编辑器范围修复位置和修改后复查通过')
    const pollingTab = create('轮询', '任务 订单 = 让出(); 只要（！任务完成（订单））「」')
    const [warning] = await diagnose(pollingTab)
    assert.equal(warning.severity, 'warning')
    const insert = warning.quickFix
    assert.equal(insert.text, '等待 任一完成([订单]);')
    pollingTab.doc.replaceRange(insert.text, { line: 0, ch: insert.start }, { line: 0, ch: insert.end })
    check(pollingTab)
    assert.equal((await diagnose(pollingTab)).length, 0)
    console.log('内置编辑器任务轮询警告和快速修复通过')
    const rates = '整数 计价(整数 编号, 整数 件数 = 1) { 返回 件数; }\n整数 计价(文本 商品, 整数 件数 = 2) { 返回 件数; }'
    writeFileSync(file('报价'), rates)
    const query = create('调用提示', '引 报价;\n//' + '注'.repeat(600) + '\n打印(计价(“甲”, 1));')
    const position = { line: 2, character: query.doc.getLine(2).lastIndexOf('1') }
    const ask = () => context.requestEditorSource(query, query.doc.getValue(), undefined, '/api/signature-help', position)
    assert.equal((await diagnose(query)).length, 0)
    const snapshot = query.checkedDocument
    assert.ok(snapshot.version)
    const { help } = await ask()
    assert.equal(help.activeSignature, 1)
    assert.equal(help.activeParameter, 1)
    assert.equal(help.signatures[1].parameters[1].label, '整数 件数 = 2')
    query.doc.setCursor(position.line, position.character)
    query.editor.hasFocus = () => true
    query.editor.cursorCoords = () => ({ left: 50, top: 250, bottom: 265 })
    Object.assign(element, { append() {}, remove() {} })
    const pendingHelp = context.showCallSignature(query.editor, true)
    context.scheduleCheck(query)
    await pendingHelp
    assert.equal(query.editor.state.csaySignature, null, '已失效的检查版本不显示旧提示')
    await context.showCallSignature(query.editor, true)
    assert.equal(query.editor.state.csaySignature.index, 1)
    await context.showCallSignature(query.editor, true)
    assert.equal(query.editor.state.csaySignature.index, 0)
    context.hideCallSignature(query.editor)
    await context.showCallSignature(query.editor, false)
    assert.equal(query.editor.state.csaySignature, null, '关闭自动提示后仍能手动查看和切换')
    await post('check', { file: query.path, text: '打印(2);' })
    assert.deepEqual((await ask()).help, help)
    assert.equal(query.checkedDocument, snapshot)
    const prices = create('报价', rates)
    prices.doc.setValue(rates.replace('件数 = 2', '件数 = 5'))
    check(prices)
    assert.equal((await ask()).help.signatures[1].parameters[1].label, '整数 件数 = 5')
    query.doc.replaceRange('', { line: 2, ch: position.character }, { line: 2, ch: position.character + 1 })
    assert.equal((await ask()).help.activeParameter, 1)
    assert.ok((await diagnose(query)).some(d => d.message.includes('多余的逗号')))
    const badPosition = await send('/api/signature-help', { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ file: query.path, position: { line: -1, character: 0 } }) })
    assert.equal(badPosition.status, 400)
    context.TABS.splice(count)
    const fn = () => context.scanFunctions(context.allSourceText(caller.editor))
    const watch = () => context.collectEditorDiskFiles()
    const poll = async items => {
      const files = items.map(({ file, diskStamp }) => ({ file, diskStamp }))
      const { changes } = await post('editor-session', { page, files })
      context.checkEditorDiskChanges(items, changes)
      return changes
    }
    async function waitForChange() {
      const end = performance.now() + 10000
      while (performance.now() < end) {
        if ((await poll(watch())).length) return
        await delay(30)
      }
      assert.fail('未收到磁盘变更')
    }
    for (const t of [caller, other]) assert.equal((await diagnose(t)).length, 0)
    assert.equal(watch().length, 2)
    assert.equal((await poll(watch())).length, 0)
    assert.ok(fn().原价)
    const initial = caller.sourceContext
    caller.doc.replaceRange(' ', { line: 1, ch: 0 })
    check(caller)
    await diagnose(caller)
    assert.ok(caller.sourceContext === initial)
    const stale = watch()
    const streams = []
    try {
      for (let i = 0; i < 2; i++) {
        const response = await send('/api/editor-events?disk=1', { signal: AbortSignal.timeout(10000) })
        assert.equal(response.status, 200)
        const reader = response.body.pipeThrough(new TextDecoderStream()).getReader()
        streams.push(reader)
        assert.match((await reader.read()).value, /^: ready/)
      }
      assert.equal((await send('/api/editor-events?disk=1')).status, 204)
      assert.equal((await send('/api/editor-events?workspace=wrong&disk=1')).status, 404)
      const notified = streams.map(async reader => {
        let message = ''
        while (!message.includes('\n\n')) {
          const part = await reader.read()
          assert.ok(!part.done)
          message += part.value
        }
        assert.equal(message.split('\n\n')[0], 'event: disk\ndata: 1')
      })
      writeFileSync(price, after)
      await Promise.all(notified)
      assert.ok((await poll(watch())).some(item => item.file === price))
    } finally {
      await Promise.all(streams.map(reader => reader.cancel()))
    }
    for (const t of [caller, other]) {
      assert.equal(t.problems.state, 'pending')
      assert.ok((await diagnose(t)).some(d => d.message.includes('原价')))
    }
    assert.ok(fn().现价 && !fn().原价)
    const repeated = await poll(stale)
    assert.equal(repeated.length, 1)
    assert.equal(repeated[0].file, price)
    assert.deepEqual(await poll(watch()), [])
    assert.equal(caller.problems.state, 'ready')
    assert.equal(caller.doc.getValue(), main.replace('打印', ' 打印'))
    assert.ok(caller.dirty)
    const definition = await post('definition', { file: caller.path, text: main.replace('原价', '现价'), line: 2, col: 4 })
    assert.equal(definition.definition.file, price)
    unlinkSync(price)
    await waitForChange()
    assert.ok((await diagnose(caller)).some(d => d.message.includes('找不到对应文件')))
    assert.ok(!fn().现价)
    writeFileSync(price, before)
    await waitForChange()
    assert.equal((await diagnose(caller)).length, 0)
    assert.ok(fn().原价)

    const edited = create('价格', before)
    edited.doc.setValue(after)
    check(edited)
    assert.ok((await diagnose(caller)).some(d => d.message.includes('原价')))
    assert.ok(fn().现价 && !fn().原价)
    assert.ok(!caller.diskInputs.some(([path]) => path === price))
    assert.ok(await context.saveTab(edited), failure)
    assert.equal(caller.problems.state, 'pending')
    await diagnose(caller)
    assert.ok(caller.diskInputs.some(([path]) => path === price))
    assert.equal(watch().filter(item => item.file === price).length, 1)
    const local = '引 店内;\n私有 整数 取号(整数 序号) { 返回 序号; }\n打印(取号(3));'
    const internal = ['私有 文本 取号(文本 代号) { 返回 代号; }', '私有 类 内部账本 { 公开 整数 余额; }',
      '私有 枚举 内部状态 { 待售, 售出 }', '公开 整数 读数() { 返回 1; }'].join('\r\n')
    writeFileSync(file('店内'), internal)
    const scoped = create('柜台', local)
    assert.deepEqual(Array.from(await diagnose(scoped)), [])
    const view = context.allSourceText(scoped.editor)
    assert.equal(context.scanFunctions(view).取号.params, '整数 序号')
    assert.ok(context.scanFunctions(view).读数)
    assert.ok(!context.scanTypes(view).内部账本 && !context.scanEnums(view).内部状态)
    assert.ok(!scoped.sourceContext.hidden.has('取号'))
    for (const changed of [internal.replace('返回 代号;', '打印(代号);\r\n返回 代号;'), internal + '\r\n打印(;']) {
      const data = await post('check', { file: scoped.path, text: local, sourceVersion: '',
        buffers: { [file('店内')]: changed } })
      assert.doesNotMatch(data.sources.files[0].text, /取号|内部账本|内部状态/)
      assert.match(data.sources.files[0].text, /公开 整数 读数/)
      assert.equal(data.diags.some(item => item.severity === 'error'), changed.endsWith('打印(;'))
    }
    const batch = file('批量')
    const blocks = ['一', '二', '三', '四']
    const perFile = process.argv.includes('--bench') ? 200 : 2
    for (const part of blocks) {
      writeFileSync(file(part), Array.from({ length: perFile }, (_, i) =>
        '整数 计算' + part + i + '(整数 数量) { 返回 数量 + ' + i + '; }').join('\n'))
    }
    const makeText = names => [...names.map(n => '引 ' + n + ';'), '引 价格;', '打印(现价());'].join('\n')
    const text = makeText(blocks)
    const baseline = await post('check', { file: batch, text, sourceVersion: '' })
    assert.deepEqual(baseline.diags, [])
    assert.equal(baseline.sources.files.length, 5)
    const swapped = await post('check', { file: batch, text: makeText([...blocks].reverse()), sourceVersion: baseline.sources.version })
    assert.deepEqual(swapped.sources.files, [3, 2, 1, 0, 4])
    const delta = await post('check', { file: batch, text, sourceVersion: swapped.sources.version, buffers: { [price]: after.replace('2', '3') } })
    assert.deepEqual(delta.sources.files.slice(0, 4), [3, 2, 1, 0])
    assert.match(delta.sources.files[4].text, /返回 3;/)
    const staleClient = await post('check', { file: batch, text, sourceVersion: baseline.sources.version, buffers: { [price]: after.replace('2', '3') } })
    assert.ok(staleClient.sources.files.every(item => item.path))
    const state = context.editorSourceContext(delta.sources, context.editorSourceContext(swapped.sources, context.editorSourceContext(baseline.sources)))
    assert.deepEqual(state.files.map(item => item.text), staleClient.sources.files.map(item => item.text))
    assert.deepEqual((await post('check', { file: batch, text: '打印(1);', sourceVersion: delta.sources.version })).sources.files, [])
    if (process.argv.includes('--bench')) {
      const body = { file: batch, text, buffers: { [price]: after.replace('2', '5') } }
      const snapshot = await post('check', { ...body, sourceVersion: '' })
      const changed = { ...body, buffers: { [price]: after.replace('2', '6') } }
      const incremental = await post('check', { ...changed, sourceVersion: snapshot.sources.version })
      const full = await post('check', { ...changed, sourceVersion: '' })
      const unchanged = await post('check', { ...changed, sourceVersion: full.sources.version })
      assert.deepEqual(incremental.diags, [])
      assert.deepEqual(incremental.sources.files.slice(0, 4), [0, 1, 2, 3])
      assert.deepEqual(incremental.sources.files[4], full.sources.files[4])
      assert.equal(unchanged.sources, undefined)
      const bytes = response => Buffer.byteLength(JSON.stringify(response))
      console.log('800 个函数分在 4 个依赖，另改 1 个小文件，HTTP 诊断响应正文（字节）',
        { full: bytes(full), delta: bytes(incremental), unchanged: bytes(unchanged) })
    }
    console.log('真实 HTTP 检查、两层引用的增删改、过期响应、未保存文件、保存后恢复监听和跳转通过')

    context.TABS = []
    const benchmark = process.argv.includes('--bench')
    const functions = Array.from({ length: benchmark ? 800 : 24 }, (_, i) =>
      '整数 计价' + i + '(整数 单价) { 整数 合计 = 单价 + 1; 返回 合计; }')
    const large = create('增量', functions.join('\n'))
    const calls = []
    let transport = 'fetch'
    context.fetch = async (endpoint, options) => {
      let payload, status
      if (transport === 'fetch') {
        const response = await send(endpoint, options)
        payload = await response.text()
        status = response.status
      } else {
        payload = await new Promise((resolve, reject) => {
          const req = http.request('http://127.0.0.1:' + port + endpoint, options, res => {
            status = res.statusCode
            let text = ''
            res.setEncoding('utf8')
            res.on('data', chunk => { text += chunk })
            res.on('error', reject)
            res.on('end', () => resolve(text))
          })
          req.on('error', reject)
          req.end(options.body)
        })
      }
      calls.push({ request: options.body, payload, status })
      return { ok: status === 200, status, json: () => JSON.parse(payload) }
    }
    const verify = async (source, stale = false) => {
      large.doc.setValue(source)
      check(large)
      calls.length = 0
      const reports = await diagnose(large)
      const full = await post('check', { file: large.path, text: source })
      assert.deepEqual(reports, full.diags)
      assert.deepEqual(structuredClone(large.checkedVariables?.values.toArray()), full.variables)
      assert.equal(large.checkedDocument.text, source)
      assert.deepEqual(calls.map(c => c.status), stale ? [409, 200] : [200])
      if (stale) assert.equal(JSON.parse(calls[1].request).text, source)
      return JSON.parse(calls.at(-1).payload)
    }
    const src = large.doc.getValue()
    await verify(src)
    assert.ok((await verify(src.replace('合计 = 单价', '合计 = 单价 + 9'))).variableEdit)
    assert.equal((await verify(src.replace('合计 = 单价', '合计 = 单价 + 8'))).variableEdit, null)
    const moved = src.replace('合计 = 单价', '金额 = 单价').replace('返回 合计', '打印("😀");\n返回 金额')
    await verify(moved)
    await verify(moved.replace('😀', '😄'))
    await verify(src.replace('单价 + 1;', '单价 + ;'))
    assert.equal(large.checkedVariables, undefined)
    await verify(src.replace('单价 + 1;', '(单价 + 1;'))
    assert.ok((await verify(src)).variableEdit)
    const gap = src.replace('单价 + 1;', '(单价 + 1;')
    await verify(gap)
    assert.equal((await verify(src)).variableEdit, null)
    await verify(gap)
    large.checkedDocument.variableVersion = '过期版本'
    assert.ok((await verify(src)).variables)
    await post('check', { file: large.path, text: src.replace('计价0', '别处修改') })
    await verify(moved, true)
    const bad = await send('/api/check', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ file: large.path,
      documentVersion: large.checkedDocument.version, edit: { start: -1, end: 100, insert: '错' } }) })
    await bad.text()
    assert.equal(bad.status, 400)
    await verify(src)
    await verify(src.replace('计价0', '重新计价'))
    const useBuffer = create('使用', '引 增量;\n打印(计价0(2));')
    useBuffer.doc.setValue('引 增量;\n打印(重新计价(2));\n//' + '注'.repeat(520))
    check(useBuffer)
    calls.length = 0
    assert.equal((await diagnose(useBuffer)).length, 0)
    const reused = JSON.parse(calls[0].request)
    assert.equal(reused.bufferVersions[large.path], large.checkedDocument.version)
    assert.equal(reused.buffers[large.path], undefined)
    const symbol = (endpoint, entry = useBuffer, position = { line: 1, character: 4 }) =>
      context.requestEditorSource(entry, entry.doc.getValue(), undefined, '/api/' + endpoint, position, root)
    assert.equal((await symbol('definition')).definition.file, large.path)
    assert.deepEqual((await symbol('highlights')).positions, [[1, 3, 2]])
    assert.equal((await symbol('references')).total, 2)
    assert.equal((await symbol('references', large, { line: 0, character: 4 })).total, 2)
    const payload = JSON.parse(calls.at(-1).request)
    assert.equal(payload.text, undefined)
    assert.equal(payload.bufferVersions[useBuffer.path], useBuffer.checkedDocument.version)
    assert.equal(payload.documentVersion, large.checkedDocument.version)
    if (benchmark) console.log('800 函数查引用，单独发送源码与实际请求字节', Buffer.byteLength(large.doc.getValue()), Buffer.byteLength(calls.at(-1).request))
    {
      writeFileSync(large.path, src)
      writeFileSync(useBuffer.path, useBuffer.savedContent)
      const options = { next: '计算费用', openFiles: { [large.path]: null, [useBuffer.path]: null } }
      const plan = await context.requestEditorSource(large, large.doc.getValue(), undefined,
        '/api/plan-rename-symbol', { line: 0, character: 4 }, root, options)
      assert.equal(plan.count, 2)
      const transfer = calls.at(-1)
      const body = JSON.parse(transfer.request)
      assert.equal(body.text, undefined)
      assert.equal(body.bufferVersions[useBuffer.path], useBuffer.checkedDocument.version)
      for (const entry of [large, useBuffer]) {
        const edit = plan.changed.find(change => change.file === entry.path)
        assert.equal(edit.content, undefined)
        assert.equal(edit.tab, undefined)
        const text = entry.doc.getValue()
        assert.deepEqual(edit.offsets, [text.indexOf('重新计价')])
        const { start, end, insert } = context.renameDraftEdit(text, edit.offsets, '重新计价', options.next)
        assert.equal(text.slice(0, start) + insert + text.slice(end), text.replace('重新计价', options.next))
      }
      assert.equal(readFileSync(large.path, 'utf8'), src)
      if (benchmark) {
        const full = JSON.stringify({ ...body, edit: undefined, bufferVersions: undefined,
          text: large.doc.getValue(), buffers: { [useBuffer.path]: useBuffer.doc.getValue() } })
        const oldText = [large, useBuffer].map(t => t.doc.getValue().replace('重新计价', options.next))
        console.log('800 函数未保存改名，完整正文与实际请求字节', Buffer.byteLength(full), Buffer.byteLength(transfer.request),
          '改名后全文与实际响应字节', Buffer.byteLength(JSON.stringify(oldText)), Buffer.byteLength(transfer.payload))
      }
    }
    const references = await symbol('highlights', large, { line: 1, character: functions[1].lastIndexOf('合计') })
    assert.deepEqual(references.positions, [[1, functions[1].indexOf('合计'), 3], [1, functions[1].lastIndexOf('合计'), 2]])
    await post('check', { file: large.path, text: src })
    calls.length = 0
    assert.equal((await symbol('definition')).definition.file, large.path)
    assert.deepEqual(calls.map(c => c.status), [409, 200])
    calls.length = 0
    assert.equal((await diagnose(useBuffer)).length, 0)
    assert.deepEqual(calls.map(c => c.status), [409, 200])
    assert.equal(JSON.parse(calls[1].request).buffers[large.path], large.doc.getValue())
    large.doc.undo()
    check(large)
    calls.length = 0
    assert.ok((await diagnose(useBuffer)).length)
    assert.equal(JSON.parse(calls[0].request).bufferVersions, undefined)
    const highlighted = create('读取写入', '整数 分数 = 0;\n分数 += 1;\n打印(分数);\n// 分数')
    await diagnose(highlighted)
    const { editor } = highlighted
    let viewport = { from: 0, to: 2 }
    Object.assign(editor, { getViewport: () => viewport, operation: fn => fn(),
      markText: (...args) => highlighted.doc.markText(...args) })
    const classes = () => highlighted.doc.getAllMarks().map(m => m.className).sort()
    const timer = context.setTimeout
    let fire
    context.setTimeout = (fn, ms) => { if (ms === 140) fire = fn; else return timer(fn, ms) }
    context.SETTINGS.symbolHighlights = true
    try {
      editor.setCursor({ line: 1, ch: 1 })
      context.scheduleSymbolHighlights(editor)
      await fire()
      assert.deepEqual(Array.from(classes()), ['csay-symbol-write', 'csay-symbol-write'])
      viewport = { from: 2, to: 4 }
      context.paintSymbolHighlights(editor)
      assert.deepEqual(Array.from(classes()), ['csay-symbol-read'])
      fire = null
      editor.setCursor({ line: 2, ch: 4 })
      context.scheduleSymbolHighlights(editor)
      assert.equal(fire, null, '移动到同一符号的其他引用时复用已有位置')
      assert.deepEqual(Array.from(classes()), ['csay-symbol-read'])
      editor.setCursor({ line: 3, ch: 4 })
      context.scheduleSymbolHighlights(editor)
      await fire()
      assert.equal(classes().length, 0, '注释里的同名文本不高亮')
      editor.setCursor({ line: 1, ch: 1 })
      context.scheduleSymbolHighlights(editor)
      const delayed = fire()
      context.SETTINGS.symbolHighlights = false
      context.scheduleSymbolHighlights(editor)
      await delayed
      assert.equal(classes().length, 0, '关闭后过期响应不能恢复高亮')
    } finally {
      context.setTimeout = timer
      context.clearSymbolHighlights(editor)
    }
    console.log('符号请求复用文档和未保存引用，读写高亮、滚动、注释与关闭设置通过')
    const layout = create('格式', '/// 文档\n整数 计算（整数 数量）「\n整数 小计＝数量； // 备注\n返回 小计；\n」')
    const priorEditor = context.cm, priorTab = context.ACTIVE
    try {
      context.cm = layout.editor
      context.ACTIVE = context.TABS.indexOf(layout)
      layout.doc.setSelection({ line: 3, ch: 0 }, { line: 2, ch: 0 })
      await context.formatSelection()
      assert.equal(layout.doc.getValue(), '/// 文档\n整数 计算（整数 数量）「\n    整数 小计 = 数量; // 备注\n返回 小计；\n」')
      layout.doc.undo()
      assert.equal(layout.doc.getValue(), layout.savedContent)
      const full = await context.requestFormat(layout.doc.getValue())
      assert.equal(full.content, '/// 文档\n整数 计算(整数 数量) {\n    整数 小计 = 数量; // 备注\n    返回 小计;\n}\n')
      const raw = '文本 原文＝"""\n a＝b；\n// 原样保留\n""";\n打印(原文);'
      const formattedRaw = (await context.requestFormat(raw)).content
      assert.equal(formattedRaw, raw.replace('原文＝', '原文 = ') + '\n')
      assert.equal((await context.requestFormat(formattedRaw)).content, formattedRaw)
      const first = raw.indexOf(' a'), last = raw.indexOf('保留') + 2
      const part = await context.requestFormat(raw, { start: first, end: last })
      assert.equal(part.content, raw.slice(first, last))
      const windows = '\uFEFF/// 😀\r\n打印(1);\r\n整数 数＝1；\r\n打印(数);'
      const middle = await context.requestFormat(windows, { start: windows.indexOf('整数'), end: windows.lastIndexOf('\r') })
      assert.equal(middle.content, '整数 数 = 1;')
      assert.equal((await context.requestFormat(windows, { start: 0, end: windows.indexOf('\r') })).content, '\uFEFF/// 😀')
      const existing = '整数 甲=1;\n打印($"{甲 /* 解释 */}");'
      assert.ok((await context.requestFormat(existing)).content.includes('甲 /* 解释 */'))
    } finally {
      context.cm = priorEditor
      context.ACTIVE = priorTab
    }
    console.log('编辑器选中行排版、逆向选择、撤销、文档注释和多行文本保留通过')
    console.log('入口全量与差异往返一致，覆盖变量移动、表情、语法恢复、未保存引用、撤销、多窗口版本冲突和越界拒绝')

    if (benchmark) await measureChecks()
    async function measureChecks() {
      context.TABS = [large]
      await verify(src, true)
      const original = create('完整', src)
      for (transport of ['fetch', 'http']) {
        const functions = src.split('\n')
        const times = { full: [], delta: [] }, sizes = { full: [], delta: [] }
        // 同一组输入、独立路径、均预热增量解析。只切换 HTTP 同步方式。
        for (let i = 0; i < 40; i++) {
          const line = (i * 317) % functions.length
          functions[line] = functions[line].replace('+ 1', i % 2 ? '+ 2' : '+ 10')
          const text = functions.join('\n')
          for (const mode of i % 2 ? ['full', 'delta'] : ['delta', 'full']) {
            const t = mode === 'full' ? original : large
            context.TABS = [t]
            t.doc.setValue(text)
            check(t)
            if (mode === 'full') t.checkedDocument = null
            calls.length = 0
            const start = performance.now()
            assert.equal((await diagnose(t)).length, 0)
            const elapsed = performance.now() - start
            assert.equal(calls.length, 1)
            if (i >= 9) {
              const { request, payload } = calls[0]
              times[mode].push(elapsed)
              sizes[mode].push(Buffer.byteLength(request) + Buffer.byteLength(payload))
              if (mode === 'delta') {
                assert.ok(JSON.parse(request).edit)
                assert.equal(JSON.parse(payload).variables, undefined)
              }
            }
          }
          assert.deepEqual(structuredClone(large.checkedVariables.values.toArray()), structuredClone(original.checkedVariables.values.toArray()))
        }
        for (const mode of ['full', 'delta']) {
          const ms = times[mode].sort((a, b) => a - b)
          console.log('800 个函数，31 次本机 HTTP 诊断往返', transport, mode, {
            medianBytes: sizes[mode].sort((a, b) => a - b)[15], medianMs: +ms[15].toFixed(3), p95Ms: +ms[29].toFixed(3) })
        }
      }
    }
    load('tools/editor/project.js')
    let notice, received, sent, duringRename
    Object.assign(context, {
      TABS: [], TREE_ROOT: root, timelineTab: null, askText: async () => '新仓库',
      moveDebugBreakpoints() {}, updateTitle() {}, loadTree: async () => {},
      setStatus(message) { notice = message },
      async fetch(path, options) {
        const response = await send(path, options)
        if (path !== '/api/rename') return response
        sent = JSON.parse(options.body)
        received = await response.json()
        duringRename?.()
        return { json: async () => received }
      },
    })
    writeFileSync(file('原仓库'), '整数 取库存() { 返回 12; }')
    const saved = '引 原仓库;\r\n打印(取库存());'
    const normalized = saved.replace('\r\n', '\n')
    const updated = saved.replace('原仓库', '"新仓库.csay"')
    const cleanTab = create('已保存', saved)
    const dirtyTab = create('未保存', saved)
    writeFileSync(cleanTab.path, '\uFEFF' + saved)
    writeFileSync(dirtyTab.path, saved)
    const unsaved = '引 “原仓库”；\n引 原仓库; // 未保存\n打印(取库存());'
    dirtyTab.doc.setValue(unsaved)
    check(dirtyTab)
    const pad = '// ' + '注'.repeat(50000)
    writeFileSync(file('已关闭'), saved + '\r\n' + pad)
    const reader = create('二级引用', '引 已关闭;')
    assert.equal((await diagnose(reader)).length, 0)
    await context.renameNode({ path: file('原仓库'), name: '原仓库.csay' })
    assert.match(notice, /更新 3 个文件/)
    assert.equal(received.changes.length, 2)
    assert.ok(!JSON.stringify(received).includes(pad))
    assert.deepEqual(sent.openFiles.filter(item => item.text !== undefined), [{ path: dirtyTab.path, text: unsaved }])
    assert.equal(readFileSync(file('已关闭'), 'utf8'), updated + '\r\n' + pad)
    assert.equal(readFileSync(cleanTab.path, 'utf8'), '\uFEFF' + updated)
    assert.equal(readFileSync(dirtyTab.path, 'utf8'), updated)
    assert.equal(reader.problems.state, 'pending')
    assert.equal((await diagnose(reader)).length, 0)
    assert.equal(cleanTab.doc.getValue(), updated.replace('\r\n', '\n'))
    assert.equal(cleanTab.dirty, false)
    assert.equal(dirtyTab.doc.getValue(), '引 "新仓库.csay"；\n引 "新仓库.csay"; // 未保存\n打印(取库存());')
    assert.ok(dirtyTab.dirty)
    dirtyTab.doc.undo()
    cleanTab.doc.undo()
    check(dirtyTab)
    check(cleanTab)
    assert.equal(dirtyTab.doc.getValue(), unsaved)
    assert.equal(cleanTab.doc.getValue(), normalized)
    assert.ok((await diagnose(cleanTab)).some(issue => issue.message.includes('找不到对应文件')))
    cleanTab.doc.redo()
    check(cleanTab)
    assert.equal(cleanTab.dirty, false)
    assert.equal((await diagnose(cleanTab)).length, 0)
    context.askText = async () => '原仓库'
    duringRename = () => cleanTab.doc.replaceRange('// 正在输入\n', { line: 0, ch: 0 })
    await context.renameNode({ path: file('新仓库'), name: '新仓库.csay' })
    check(cleanTab)
    assert.match(notice, /请核对引路径/)
    assert.equal(cleanTab.doc.getValue(), '// 正在输入\n' + updated.replace('\r\n', '\n'))
    assert.ok(cleanTab.dirty)
    assert.equal(readFileSync(cleanTab.path, 'utf8'), '\uFEFF引 "原仓库.csay";\r\n打印(取库存());')
    console.log('文件树改名、未保存修改、单次撤销、重做、后台依赖和精简传输通过')
    // 页面退出时调试器仍在断点上，服务必须等临时程序退出和目录释放。
    const pausedEntry = file('退出调试')
    const content = '打印(42);'
    writeFileSync(pausedEntry, content)
    const running = await post('debug/start', { file: pausedEntry, content, stopOnEntry: true })
    let debugState = running
    while (debugState.phase !== 'paused') {
      assert.ok(debugState.phase === 'starting' || debugState.phase === 'running', JSON.stringify(debugState))
      debugState = await (await send('/api/debug?session=' + running.session + '&revision=' + debugState.revision + '&wait=1')).json()
    }
    const executable = /已生成：(.+?\.exe)  编译器/.exec(debugState.output)?.[1]
    assert.ok(executable && existsSync(executable), debugState.output)
    // 第一个页面有迟到的心跳，另一个页面的连接重建后异常断开，没有送达关闭通知。
    const secondPage = randomUUID()
    await post('editor-session', { page: secondPage, files: [] })
    assert.equal((await send('/api/editor-events?disk=1&page=invalid')).status, 400)
    const stream = await send('/api/editor-events?disk=1&page=' + page, { signal: AbortSignal.timeout(40000) })
    assert.equal(stream.status, 200)
    const reconnect = () => send('/api/editor-events?disk=1&page=' + secondPage, { signal: AbortSignal.timeout(40000) })
    const lost = await reconnect()
    assert.equal(lost.status, 200)
    await lost.body.cancel()
    await delay(100)
    const reopened = await reconnect()
    assert.equal(reopened.status, 200)
    const idle = once(child, 'message', { signal: AbortSignal.timeout(40000) })
    await post('editor-session', { page, closed: true })
    await post('editor-session', { page, files: [] })
    await delay(13000)
    assert.equal((await send('/api/health')).status, 200)
    const disconnected = performance.now()
    await reopened.body.cancel()
    assert.match(await stream.text(), /^: ready/)
    assert.equal((await idle)[0], 'idle')
    assert.ok(performance.now() - disconnected >= 16000)
    assert.deepEqual(await closed, [0, null])
    assert.equal(existsSync(executable), false)
    console.log('关闭通知、迟到心跳、后台连接重建与丢失关闭通知后的服务退出通过')
  } finally {
    if (child.connected) child.disconnect()
    const timeout = setTimeout(() => child.kill(), 4000)
    await closed
    clearTimeout(timeout)
    rmSync(root, { recursive: true, force: true, maxRetries: 5 })
  }
}
await verifyDiskInputs()
