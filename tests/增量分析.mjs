// node tests/增量分析.mjs [--bench 或 --bench=场景名]。所有待编辑源码均在内存中。
import assert from 'node:assert/strict'
import { basename, resolve } from 'node:path'
import { mkdirSync, mkdtempSync, readFileSync, rmdirSync, unlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { generate } from '../src/codegen.ts'
import { generateCSharp } from '../src/csharp.ts'
import { Lexer } from '../src/lexer.ts'
import { Parser, ParseError, parse } from '../src/parser.ts'
import { formatSource } from '../src/format-layout.ts'
import { diagnoseSource, getUnityPrelude, loadProgramSource } from '../src/loader.ts'
import { createListMatcher, createNameMatcher, hanCandidates, matchName, MemberRankCache } from '../src/name-match.js'
import { pinyinPrefix } from '../src/pinyin.js'
import { createDependencyCache, lastBodyEdit } from '../src/source-cache.ts'
import { completeCsay, signatureHelp } from '../tools/editor-language.mjs'
import { analyzeDocument } from '../tools/editor-analysis.mjs'
import { describeSymbol, documentHighlights, documentSymbols, editorVariables, findDefinition, parseSymbolTokens, symbolText } from '../tools/符号索引.mjs'

const entry = resolve('examples/多文件/主.csay')
const helper = resolve('examples/多文件/工具.csay')
const cache = createDependencyCache(64)
{
  // 嵌套恢复保留每一处修复位置。错误表达式之后仍能读取合法声明。
  const source = '无 计算(){ 打印（1;\n打印($"合计 {取值(}");\n打印(1,,2);\n}\n整数 下一项() => 3;'
  const { unit, diags } = parse(source, true, true)
  assert.deepEqual(unit.stmts.map(s => s.name), ['计算', '下一项'])
  assert.deepEqual(diags.map(d => d.line), [1, 2, 3])
  assert.equal(diags[0].quickFix.text, '）')
  assert.equal(diags[0].quickFix.start, source.indexOf(';'))
  assert.equal(diags[2].quickFix.start, source.indexOf(',,') + 1)
  // 公开解析入口抛出的异常仍可检查类型和诊断。无关异常必须穿过恢复边界。
  const direct = new Parser(new Lexer('(').tokenize().tokens, [], undefined, true)
  assert.throws(() => direct.parseExpr(), e => e instanceof ParseError && e.diag.message === e.message)
  const unexpected = new Error('外部词元读取失败')
  const broken = new Parser(new Lexer('打印').tokenize().tokens.slice(0, -1), [], undefined, true, () => { throw unexpected })
  assert.throws(() => broken.parseUnit(), error => error === unexpected)
}
{
  const source = '😀 ＄ ／＊略＊／ 𠮷名2 ＝ １２；\n_数3 = 4;'
  const { tokens, diags } = new Lexer(source).tokenize(true)
  assert.equal(diags.length, 2)
  assert.deepEqual(tokens.map(t => t.text), ['𠮷名2', '=', '12', ';', '_数3', '=', '4', ';', ''])
  assert.deepEqual(tokens.map(t => source.slice(t.range.start, t.range.end)), ['𠮷名2', '＝', '１２', '；', '_数3', '=', '4', ';', ''])
  assert.equal(tokens[0].col, [...source.slice(0, source.indexOf('𠮷'))].length + 1)
  assert.equal(tokens[1].col, tokens[0].col + 4)
  const trailing = new Lexer('余数 😀 ').tokenize(true)
  assert.deepEqual(trailing.tokens.at(-1).range, { start: 6, end: 6 })
}
{
  const source = '类 工具 { T 原样<T>(T 甲) { 返回 甲; }\n整数 读(){ 返回 自.原样(1); }'
  for (const [tail, moves, newline] of [
    [' } // 说明', false, false], ['\n}', false, true], [' 整数 编号; }', true, false],
    ['\n整数 乙(){ 返回 1; } }', true, true], [' // 注释\n整数 序号; }', false, false],
  ]) {
    const parser = createDependencyCache(1, true)
    parser.syntaxView(entry, source + tail, true)
    const edited = source.replace('(1);', newline ? '(2);\n' : '(100);') + tail
    const result = parser.syntaxView(entry, edited, true)
    assert.deepEqual(result.diags, [])
    assert.equal(lastBodyEdit(result.unit)?.movesCode, moves, tail)
    assert.deepEqual(parser.parseEntry(entry, edited).unit, createDependencyCache(1).parseEntry(entry, edited).unit)
  }
}
let count = 0
function compare(text, library, unity = false) {
  const options = { unity, unityPrelude: unity ? getUnityPrelude() : undefined, trackSources: true,
    sourceOverride: file => file === helper ? library : undefined }
  const cold = loadProgramSource(entry, text, options)
  const warm = loadProgramSource(entry, text, { ...options, ...cache })
  assert.deepEqual(warm.diags, cold.diags)
  const borrowed = diagnoseSource(entry, text, options).diags
  // 独立路径强制普通诊断从头解析，保留快速修复和精确范围。
  const unique = resolve('build', '增量对照-' + count, basename(entry))
  const fresh = diagnoseSource(unique, text, { unity, sourceOverride: path => basename(path) === '工具.csay' ? library : undefined }).diags
  const normalized = diags => diags.map(d => ({ ...d, filePath: d.filePath && basename(d.filePath) }))
  assert.deepEqual(normalized(borrowed), normalized(fresh))
  assert.deepEqual(warm.unit, cold.unit)
  if (!warm.diags.some(d => d.severity === 'error')) {
    const cs = program => unity
      ? generateCSharp(program.entryUnit, { unity: true, runtime: false, importedDecls: program.importedDecls,
        preserveNamespaces: program.preserveNamespaces, skipDecls: new Set(program.preludeUnit.decls.map(d => d.name)) })
      : generateCSharp(program.unit)
    assert.equal(cs(warm), cs(cold))
    if (!unity) assert.equal(generate(warm.unit, entry).code, generate(cold.unit, entry).code)
  }
  count++
  return borrowed
}

for (const n of [1, 2, 1]) {
  assert.deepEqual(compare(`文本 标签(整数 值) { 文本 行 = "项"; 行 += 值; 返回 行 + 真 + (值 + 2); }
整数 取值() { 返回 ${n}; }`), [])
}
assert.ok(compare('文本 行 = ""; 行 = 1;').some(d => d.message.includes('不能当成「文本」')))
for (const expr of ['"项" + 数', '数 + "项"', '行 += 数']) {
  const source = `整数[] 数 = [1]; 文本 行 = ""; ${expr};`
  const issue = compare(source).find(d => d.message.includes('不能直接拼接'))
  assert.equal(issue?.col, source.lastIndexOf('数') + 1)
}
assert.ok(compare('异步 整数 读() { 返回 1; } 文本 行 = ""; 行 += 读();').some(d => d.quickFix && d.message.includes('任务')))
for (const n of [1, 3, 1]) {
  assert.deepEqual(compare(`无符号长整数 后一个(无符号长整数 编号, 整数 步长) {
    若 (步长 <= 编号) 编号 /= 步长;
    返回 步长 + 编号;
}
长整数 取段(无符号长整数 编号) {
    选择 (编号) {
        情况 9223372036854775808..18446744073709551615: 返回 编号;
        默认: 返回 0;
    }
}
整数 间隔() { 返回 ${n}; }`), [])
}
for (const n of ['18446744073709551616', '１８４４６７４４０７３７０９５５１６１６', '9'.repeat(40)]) {
  const source = '打印(' + n + ');'
  assert.ok(compare(source).some(d => d.col === 4 && d.message.includes('超出 64 位范围')))
}
assert.ok(compare('打印(-9223372036854775809);').some(d => d.message.includes('取负')))
const wideCase = label => `整数 查(无符号长整数 号) { 选择 (号) { ${label} 默认: 返回 0; } }`
assert.deepEqual(compare(wideCase('情况 18446744073709551614, 18446744073709551615: 返回 1;')), [])
assert.ok(compare(wideCase('情况 18446744073709551613..18446744073709551615, 18446744073709551614: 返回 1;'))
  .some(d => d.message.includes('都包含整数「18446744073709551614」')))
assert.ok(compare(wideCase('情况 -1: 返回 1;')).some(d => d.message.includes('超出「无符号长整数」的范围')))
const reversedWide = wideCase('情况 18446744073709551615..18446744073709551614: 返回 1;')
assert.equal(compare(reversedWide)[0].quickFix?.text, '18446744073709551614..18446744073709551615')

const grade = (labels) => `整数 分档(整数 数) {\n    选择 (数) { ${labels} 默认: 返回 0; }\n}`
for (const label of ['1..1000000', '1000000..1', '1..1000000', '－２．．－５', '－５．．－２']) {
  const text = grade(`情况 ${label}: 返回 1;`)
  const issues = compare(text)
  if (label === '1000000..1' || label === '－２．．－５') {
    const fix = issues[0].quickFix
    assert.equal(fix.kind, 'replace')
    assert.equal(text.slice(fix.start, fix.end), label)
    assert.equal(fix.text, label === '1000000..1' ? '1..1000000' : '－５．．－２')
    assert.deepEqual(compare(text.slice(0, fix.start) + fix.text + text.slice(fix.end)), [])
  } else assert.deepEqual(issues, [])
}
assert.ok(compare(grade('情况 1..5: 返回 1; 情况 5..9: 返回 2;')).some(d => d.message.includes('都包含整数「5」')))
assert.ok(compare(grade('情况 8: 情况 9..7: 返回 1;')).some(d => d.message.includes('起点') && !d.quickFix))
assert.ok(compare(grade('情况 2..数: 返回 1;')).some(d => d.message.includes('整数字面量')))
assert.ok(compare(grade('默认: 返回 1;')).some(d => d.message.includes('一个默认')))
const duplicate = grade('情况 4, 4: 返回 1;')
assert.equal(compare(duplicate)[0].col, duplicate.split('\n')[1].lastIndexOf('4') + 1)
assert.ok(compare('选择 ("甲") { 情况 "甲", "甲": 跳出; }').some(d => d.message.includes('重复的文本')))
assert.ok(compare('选择 ("甲") { 情况 ("甲"), "甲": 跳出; }').some(d => d.message.includes('重复的文本')))

for (const n of [1, 2, 3]) {
  assert.deepEqual(compare(`类 规则 { 公开 常 整数 起价 = 15; 公开 静态 常 整数 份数 = 2; }
    整数 单价(规则 项) { 返回 项.起价 * 规则.份数; }
    整数 折扣() { 返回 ${n}; }`), [])
}

for (const type of ['列表<整数>', '整数[]']) {
  for (const value of [1, 2]) {
    assert.deepEqual(compare(`整数 读取(${type} 数) { 数.插入(0, 2); 数.删除(1); 返回 数[0]; }
      真假 判断(列表<整数> 数) { 返回 数.任一((整数 项) => 项 > 0); }
      整数 累加(${type} 表格) { 整数 和 = 0; 遍历 (值 在 表格) 和 += 值; 返回 和; }
      整数 初值() { 返回 ${value}; }`), [])
  }
}
assert.ok(compare('遍历 (值 在 123) 打印(值);').some(d => d.message.includes('遍历需要数组、列表或文本')))
assert.ok(compare('遍历 (字符 值 在 "甲😀") 打印(值);').some(d => d.message.includes('遍历元素')))
assert.ok(compare('遍历 (条目 值 在 "甲") 打印(值);').some(d => d.message.includes('遍历文本')))
for (const expr of ['词[0] = "甲"', '词[0] += "甲"', '词[0]++', '--词[0]']) {
  assert.ok(compare('文本 词 = "乙"; ' + expr + ';').some(d => d.message.includes('文本下标是只读的')), expr)
}
for (const expr of ['文本 词 = "甲"; 词.长度++;', '整数[] 数 = [1]; 数.长度 = 0;',
  '列表<整数> 数 = [1]; 数.数量 -= 1;', '表<文本, 整数> 数 = 新 表<文本, 整数>(); 数.数量 = 0;']) {
  assert.ok(compare(expr).some(d => d.message.includes('只读')), expr)
}
assert.ok(compare('整数[] 数 = [1]; 数?.长度 = 3;').some(d => d.message.includes('不能通过 ?.')))
assert.deepEqual(compare('类 商品 { 公开 整数 数量; } 商品 茶 = 新 商品(); 茶.数量 = 3; 茶.数量++;'), [])
for (const unity of [false, true]) {
  for (const n of [1, 2, 1]) {
    assert.deepEqual(compare(`类 商品 { 公开 整数 数量 = 3; }
整数 读取(列表<商品> 货架) { 返回 货架[0].数量 + 货架.数量; }
整数 单价() { 返回 ${n}; }`, undefined, unity), [])
  }
}
for (const type of ['文本', '文本[]', '文本']) {
  for (const n of [1, 2]) assert.deepEqual(compare(`整数 计数(${type} 数据) {
    整数 和 = 0; 遍历 (字 在 数据) 和 += 字.长度; 返回 和;
  } 整数 初值() { 返回 ${n}; }`), [])
}
assert.ok(compare('遍历 (值 在 []) 打印(值);').some(d => d.message.includes('空数组推断')))
assert.ok(compare('遍历 (文本 值 在 [1, 2]) 打印(值);').some(d => d.message.includes('遍历元素')))
assert.ok(compare('类 书籍 {} 遍历 (本 在 [新 书籍()]) 打印(本.不存在);').some(d => d.message.includes('没有成员')))
assert.ok(compare('类 书籍 {} 打印([新 书籍()][0].不存在);').some(d => d.message.includes('没有成员')))
assert.ok(compare('打印("你好"["甲"]);').some(d => d.message.includes('下标应为整数')))
const checkedArray = '整数 取首项(整数[] 数) { 若 (数 == 空) 返回 0; 返回 数[0]; } 打印(取首项(空));'
assert.deepEqual(compare(checkedArray), [])
assert.ok(compare(checkedArray.replace('==', '!=')).some(d => d.message.includes('不能用 []')))
assert.ok(compare(checkedArray.replace('若 (数 == 空) 返回 0;', '')).some(d => d.message.includes('不能用 []')))
assert.deepEqual(compare('整数 数量(整数[] 数) { 返回 数.长度; } 打印(数量(空));'), [])
const checkedMember = '类 商品 { 公开 整数 价格; } 整数 读取(商品 项) { 若 (项 != 空) { 返回 项.价格; } 返回 项.价格; }'
assert.ok(compare(checkedMember).some(d => d.message.includes('不能用 .')))
assert.deepEqual(compare(checkedMember.replace('} 返回 项.价格;', '} 返回 0;')), [])
assert.deepEqual(compare('整数 取值(表<文本, 整数[]> 表格) { 返回 表格["甲"][1]; }'), [])
for (const type of ['整数[]', '列表<整数>']) {
  assert.ok(compare(`整数 取值(${type} 数) { 返回 数["一"]; }`).some(d => d.message.includes('下标应为整数')))
}
assert.deepEqual(compare('等待 全部完成([让出(), 延时(0)]);'), [])
for (const loop of ['只要 (!任务完成(信号)) {}', '只要（！任务完成（信号））「/*继续*/」',
  '循环 (;任务完成(信号) == 假;) { 跳过; }', '做 {} 只要 (真 != 任务完成(信号));']) {
  const source = '任务 信号 = 让出(); 打印("😀"); ' + loop
  const [issue] = compare(source)
  assert.equal(issue?.severity, 'warning', source)
  assert.equal(source.slice(issue.range.start, issue.range.end), '任务完成')
  const fix = issue.quickFix
  assert.equal(fix?.text, '等待 任一完成([信号]);', source)
  assert.deepEqual(compare(source.slice(0, fix.start) + fix.text + source.slice(fix.end)), [])
}
assert.deepEqual(compare('任务 信号 = 让出(); 只要 (!任务完成(信号)) { 跳出; }'), [])
assert.deepEqual(compare('真假 任务完成(整数 数) { 返回 真; } 只要 (!任务完成(1)) {}'), [])
assert.equal(compare('整数 任一完成() { 返回 1; } 任务 信号 = 让出(); 只要 (!任务完成(信号)) {}')[0].quickFix, undefined)
assert.equal(compare('无 检查(任务 信号) { 只要 (!任务完成(信号)) {} }')[0].quickFix, undefined)
for (const expression of ['JSON取原文("[]")', 'JSON取值("[]", 1)', 'JSON解析(1)', 'JSON设置("[]", "[0]", 5)', 'JSON序列化()', 'JSON序列化(断言(真))', 'JSON序列化(让出())']) {
  assert.ok(compare('打印(' + expression + ');').some(d => d.severity === 'error'), expression)
}
assert.deepEqual(compare('文本 读(文本 存档) { 返回 JSON取原文(存档, "[0]"); }'), [])
for (const type of ['任意', '整数?', '任意', '整数', '任意']) {
  const source = `文本 保存() { 表<文本, ${type}> 数据 = 新 表<文本, ${type}>(); 数据.设置("商品", "茶"); 返回 JSON序列化(数据); }`
  const errors = compare(source).filter(d => d.severity === 'error')
  assert.equal(errors.length === 0, type === '任意', JSON.stringify(errors))
}
assert.ok(compare('表<文本, 任务> 记录 = 新 表<文本, 任务>();').some(d => d.message.includes('表的值')))
for (const access of ['公开', '私有', '公开']) {
  assert.deepEqual(compare('引 工具; 打印(JSON序列化(新 订单()));', `公开 类 订单 { ${access} 文本 名称; 公开 订单 关联; }`), [])
}
for (const output of ['打印', 'JSON序列化']) {
  const program = `异步 整数 读取() => 1; ${output}(读取());`
  const [issue] = compare(program)
  assert.ok(issue?.quickFix && issue.message.includes('任务'), JSON.stringify(issue))
  assert.deepEqual(compare(program.replace('(读取());', '(等待 读取());')), [])
}
assert.ok(compare('整数 读(文本 存档) { 返回 JSON取原文(存档, "[0]"); }').some(d => d.severity === 'error'))
assert.deepEqual(compare('任务 等完(任务[] 输入) { 返回 全部完成(输入); }'), [])
assert.deepEqual(compare('整数 全部完成(整数 数) { 返回 数; } 打印(全部完成(1));'), [])
for (const arg of ['[]', '[1, 2]', '延时(0)', '[1, 让出()]', '[让出(), 1]']) {
  assert.ok(compare(`等待 全部完成(${arg});`).some(d => d.message.includes('同一种任务')))
}
assert.ok(compare('等待 任一完成();').some(d => d.severity === 'error'))
assert.deepEqual(compare('异步 文本 查() { 返回 "已完成"; } 文本 结果 = 等待 限时等待(查(), 500);'), [])
assert.deepEqual(compare('整数 限时等待(整数 数) { 返回 数; } 打印(限时等待(1));'), [])
for (const args of ['', '让出()', '1, 2', '让出(), 0.1', '让出(), "x"', '让出(), 10, 1', '让出(), 1, 新 取消源(), 2']) {
  assert.ok(compare(`等待 限时等待(${args});`).some(d => d.severity === 'error'), args)
}
assert.ok(compare('任务 取回(任务 输入项) { 区域 { 返回 限时等待(输入项, 10); } }').some(d => d.message.includes('区域外')))
for (const bad of ['任务[] 组 = [1];', '列表<任务> 组 = [1];', '类 例 { 任务[] 组 = [1]; }', '任务[] 组 = []; 组 = [1];']) {
  assert.ok(compare(bad).some(d => d.message.includes('需要任务')), bad)
}
assert.ok(compare('异步 整数 查() { 返回 1; } 等待 任一完成([查(), 让出()]);').some(d => d.message.includes('同一种任务')))
assert.ok(compare('任务 结果 = 任一完成([延时(0)]);').some(d => d.severity === 'error'))

for (const jump of ['返回', '跳出', '跳过']) {
  const bad = `无 检查() { 循环 (整数 i = 0; i < 2; i++) { 试 { 打印(i); } 最终 { ${jump}; } } }`
  assert.ok(compare(bad, '').some(d => d.severity === 'error' && d.message.includes('最终')))
}
assert.deepEqual(compare('无 检查() { 试 { 返回; } 最终 { 循环 (整数 i = 0; i < 2; i++) { 跳出; } } }', ''), [])

const source = `引 工具;
整数 计算(整数 输入值) { 返回 输入值 + 1; }
整数 取值() { 节点 项 = 读取(); 返回 项.值; }
整数 选项(整数 甲) { 返回 甲; }
整数 选项(文本 甲) { 返回 文本长度(甲); }
整数 组合() { 函数<整数, 整数> 翻倍 = (整数 数) => 数 * 2; 返回 翻倍(选项("字")); }
打印(计算(取值()) + 组合());`
const lib = `公开 类 节点 { 公开 整数 值; }
私有 节点 创建() { 返回 新 节点(); }
公开 节点 读取() { 返回 创建(); }`
const north = '命名空间 北区 { 公开 类 订单 { 公开 静态 整数 计价(整数 单价) => 单价; } }'
const branches = north + '\n' + north.replace('北区', '南区').replace('单价;', '单价 + 1;')
const priced = '引 工具; 打印(南区.订单.计价(3));'
const suggestions = suffix => {
  const text = branches.replace('命名空间 南区', '命名空间 配送.南区') + '\n' + suffix
  return completeCsay(entry, text, { line: 2, character: suffix.length }).map(i => i.textEdit.newText)
}
assert.deepEqual(suggestions('配送．'), ['南区'])
assert.deepEqual(suggestions('配送．南区.'), ['订单'])
assert.deepEqual(suggestions('配送.南区.订单.'), ['计价'])
assert.ok(suggestions('若 (包装 是 列').includes('列表'))
const matchSource = '读取(任意 包装){若(包装 是 表<文本,列表<整数>> 订单){打印(订单.数量);}}'
for (const price of [1, 2, 3]) {
  const unchanged = `整数 读取(整数[] 价格) {
    表<文本, 任意> 数据 = 新 表<文本, 任意>();
    数据["价格"] = 价格.长度 == 0 ? 空 : 价格;
    整数[] 取回 = (整数[])数据["价格"];
    返回 取回[0];
}
整数 其他() { 返回 ${price}; }`
  assert.deepEqual(compare(unchanged), [])
}
const formattedMatch = formatSource(matchSource, {}).content
assert.match(formattedMatch, /包装 是 表<文本,\s*列表<整数>> 订单/)
assert.equal(formatSource(formattedMatch, {}).content, formattedMatch)
for (const target of ['表<文本,列表<整数>>', '整数[]', '列表<整数>', '表<文本,整数[]>']) {
  const match = matchSource.replace('表<文本,列表<整数>>', target).replace('订单.数量', '订单')
  assert.deepEqual(compare(match), [])
  for (const bad of ['表<文本>', '列表<整数,文本>', '列表<未声明>', '表<长小数,整数>', '表<未声明,整数>', '列表<无>']) {
    assert.ok(compare(match.replace(target, bad)).some(d => d.severity === 'error'), bad)
  }
  assert.deepEqual(compare(match), [])
}
for (const prefix of ['订', '若 (包装 是 订']) {
  assert.deepEqual(suggestions(prefix).filter(i => i.endsWith('订单')).sort(), ['北区.订单', '配送.南区.订单'])
}
assert.deepEqual(compare(priced, branches), [])
assert.ok(compare(priced.replace('计价', '计件'), branches).some(d => d.message.includes('计件')))
assert.ok(compare(priced.replace('订单', '订但'), branches).some(d => d.message.includes('南区.订但') && d.hint.includes('订单')))
assert.ok(compare('引 工具; 北区.订但 单;', branches).some(d => d.message.includes('北区.订但')))
assert.deepEqual(compare('引 工具; 类 票 { 公开 整数 订单; } 整数 数量(票 北区) => 北区.订单;', branches), [])
const compact = '整数 平方(整数 数)=>数*数;\n显示平方(整数 数)=>打印(平方(数));\n显示平方(5);'
const layout = { indent: '    ', braceStyle: 'next' }
const expanded = formatSource(compact, layout).content
assert.match(expanded, /整数 平方\(整数 数\) => 数 \* 数;/)
assert.match(expanded, /显示平方\(整数 数\) => 打印\(平方\(数\)\);/)
assert.equal(formatSource(expanded, layout).content, expanded)
const logicalWords = '真假 继续执行 = 真 或 假 且 假;'
assert.equal(formatSource(logicalWords, { ...layout, preservePunctuation: false }).content.trim(), logicalWords)
const logicSource = op => '真假 核对(真假 且, 真假 或) { 返回 且 ' + op + ' 或; }'
for (const op of ['且', '或', '&&', '||', '且']) assert.deepEqual(compare(logicSource(op)), [])
assert.ok(compare(logicSource('且').replace('且 或;', '且 ;')).some(d => d.severity === 'error'))
assert.deepEqual(compare(logicSource('且')), [])
assert.deepEqual(compare(expanded), [])
assert.ok(compare(expanded.replace('数 * 数', '数 * 漏写')).some(d => d.message.includes('漏写')))
assert.deepEqual(compare(expanded), [])
assert.ok(compare(priced.replace('南区.', ''), branches).some(d => d.hint?.includes('南区.订单')))
assert.ok(compare('引 工具; 订单 单 = 新 订单();', branches).some(d => d.hint?.includes('北区.订单')))
assert.ok(compare(priced, branches + '\n' + north).some(d => d.message.includes('北区.订单」重复定义')))
assert.ok(compare(priced, branches, true).some(d => d.message.includes('Unity 脚本类型')))
const uniqueBranch = north.replace('北区', '南区')
assert.deepEqual(compare(priced, uniqueBranch, true), [])
const unityOrder = loadProgramSource(entry, priced, { unity: true, sourceOverride: () => uniqueBranch })
assert.match(generateCSharp(unityOrder.entryUnit, { unity: true, runtime: false }), /(?<!南区\.)订单\.计价\(/)
assert.deepEqual(compare(priced, branches), [])
assert.deepEqual(compare(source, lib), [])
const edit = source.replace('输入值 + 1;', '输入值 + 2;\n\n')
assert.deepEqual(compare(edit, lib), [])
assert.ok(compare(edit, lib.replace('新 节点()', '空')).some(d => d.message.includes('可能为 空')))
assert.deepEqual(compare(edit, lib), [])
assert.ok(compare(edit.replace('翻倍(选项', '翻倍(选'), lib).length)
assert.ok(compare(edit.replace('输入值 + 2;', '输入值 + ;'), lib).length)
assert.deepEqual(compare(edit.replace('输入值 + 2;', '输入值 + 3;'), lib), [])
assert.ok(compare(edit, lib.replace('公开 节点 读取', '私有 节点 读取')).length)
const region = '类 节点 { 公开 整数 值; }\n节点 传递(节点 值) { 返回 新 节点(); }\n无 处理() { 区域 { 节点 项 = 新 节点(); 传递(项); } }\n处理();'
assert.deepEqual(compare(region), [])
assert.ok(compare(region.replace('返回 新 节点()', '返回 值')).some(d => d.severity === 'warning'))
assert.deepEqual(compare(region), [])

// 复用全局声明时，函数形参和局部变量仍有各自的类型。
const globals = [
  '整数 倍率 = 2;',
  '整数 折算(整数 基数 = 3) { 返回 基数 * 倍率; }',
  '文本 标题 = "账单";',
  '文本 格式(文本 前缀) { 返回 前缀 + 标题; }',
  '打印(折算());',
].join('\n')
assert.deepEqual(compare(globals), [])
assert.deepEqual(compare(globals.replace('基数 * 倍率', '基数 + 倍率')), [])
assert.ok(compare(globals.replace('基数 * 倍率', '倍率.长度')).some(d => d.message.includes('类型「整数」没有成员「长度」')))
assert.ok(compare(globals.replace('基数 * 倍率', '倍率.数量()')).some(d => d.message.includes('类型「整数」没有成员「数量」')))
assert.deepEqual(compare(globals), [])
assert.ok(compare(globals.replace('前缀 + 标题', '标题.长度')).length)
assert.deepEqual(compare(globals), [])
assert.deepEqual(compare(globals.replace('前缀 + 标题', '标题 + 前缀')), [])
assert.ok(compare(globals.replace('基数 = 3', '基数 = "三"')).length)
assert.deepEqual(compare(globals), [])

const stock = '引 工具;\n整数 查询() { 返回 库存[0] + 库存.长度; }\n打印(查询());'
const stockLib = '整数[] 库存 = [1, 2];'
assert.deepEqual(compare(stock, stockLib), [])
assert.deepEqual(compare(stock.replace('库存[0]', '库存[1]'), stockLib), [])
assert.ok(compare(stock, '文本[] 库存 = ["茶"];').some(d => d.severity === 'error'))
assert.deepEqual(compare(stock, stockLib), [])
const forward = stock.replace('引 工具;', '').replace('打印(查询());', stockLib + '\n打印(查询());')
assert.deepEqual(compare(forward), [])
assert.ok(compare(forward.replace('库存.长度', '库存.错误字段')).some(d => d.message.includes('错误字段')))
assert.deepEqual(compare(stock, stockLib), [])

const scopedEntry = '引 工具;\n整数 合计(整数 数) { 返回 明价(数); }\n打印(合计(3));'
const scopedLibrary = [
  '私有 类 明细 { 公开 整数 金额; }',
  '私有 整数 内价(整数 数) { 返回 数 * 2; }',
  '公开 整数 明价(整数 数) { 返回 内价(数); }',
].join('\n')
assert.deepEqual(compare(scopedEntry, scopedLibrary), [])
assert.ok(compare(scopedEntry.replace('明价(数)', '内价(数)'), scopedLibrary).some(d => d.message.includes('内价')))
assert.deepEqual(compare(scopedEntry, scopedLibrary), [])
assert.ok(compare(scopedEntry.replace('返回', '明细 项; 返回'), scopedLibrary).some(d => d.message.includes('私有类型')))
assert.deepEqual(compare(scopedEntry, scopedLibrary), [])
const scopedEdit = scopedLibrary.replace('返回 数 * 2;', '明细 项 = 新 明细();\n返回 数 + 项.金额;')
assert.deepEqual(compare(scopedEntry, scopedEdit), [])
assert.ok(compare(scopedEntry, scopedEdit.replace('项.金额', '项.价格')).length)
assert.deepEqual(compare(scopedEntry, scopedEdit), [])
assert.deepEqual(compare(scopedEntry.replace('明价(数)', '明价(数 + 1)'), scopedEdit), [])
assert.ok(compare(scopedEntry, scopedLibrary.replace('内价(数)', '内价("错")')).length)

// 两个文件的同名私有函数参数不同，切换编辑文件后不能用错签名。
const localEntry = '引 工具;\n私有 整数 内价(文本 名称) { 返回 名称.长度; }\n整数 报价() { 返回 内价("果汁"); }'
assert.deepEqual(compare(localEntry, scopedLibrary), [])
assert.ok(compare(localEntry.replace('内价("果汁")', '内价(1)'), scopedLibrary).length)
assert.deepEqual(compare(localEntry, scopedLibrary), [])
assert.ok(compare(localEntry, scopedLibrary.replace('内价(数)', '内价("果汁")')).length)
assert.deepEqual(compare(localEntry, scopedLibrary), [])

const privateClass = '私有 类 样本 { 公开 静态 整数 号码 = 5; }'
const localClass = '引 工具;\n' + privateClass + '\n整数 查询() { 返回 样本.号码; }'
const remoteClass = privateClass.replace('5;', '6;') + '\n整数 查库() { 返回 样本.号码; }'
assert.deepEqual(compare(localClass, remoteClass), [])
assert.deepEqual(compare(localClass, remoteClass), [])
assert.deepEqual(compare(localClass.replace('号码;', '号码 + 1;'), remoteClass), [])
assert.deepEqual(compare(localClass, remoteClass.replace('6;', '9;')), [])
assert.ok(compare(localClass.replace('样本.号码;', '样本.其他;'), remoteClass).length)

assert.deepEqual(compare(localClass, remoteClass.replace('私有', '公开')), [])
assert.deepEqual(compare(localClass.replace('私有', '公开'), remoteClass), [])
assert.ok(compare(localClass, remoteClass.replace('样本.号码;', '样本.其他;')).length)

assert.ok(compare(localClass.replace('私有', '公开'), remoteClass.replace('私有', '公开')).some(d => d.message.includes('重复定义')))
assert.ok(compare(privateClass + '\n' + privateClass).some(d => d.message.includes('重复定义')))
assert.ok(compare(privateClass + '\n公开 类 样本 {}').some(d => d.message.includes('重复定义')))

// 同名私有函数之间不传递空值，经过公开函数调用时仍须追踪真正的返回来源。
const nullableEntry = '引 工具;\n私有 节点 创建() { 返回 空; }\n整数 取值() { 节点 项 = 读取(); 返回 项.值; }'
assert.deepEqual(compare(nullableEntry, lib), [])
assert.ok(compare(nullableEntry, lib.replace('新 节点()', '空')).some(d => d.message.includes('可能为 空')))
assert.deepEqual(compare(nullableEntry, lib), [])
const nullArgsLib = '公开 类 节点 { 公开 整数 值; }\n私有 整数 取数(节点 项) { 返回 项.值; }\n整数 查看() { 返回 取数(新 节点()); }'
const nullArgsMain = '引 工具;\n私有 整数 取数(节点 项) { 返回 0; }\n打印(取数(空));'
assert.deepEqual(compare(nullArgsMain, nullArgsLib), [])
assert.ok(compare(nullArgsMain, nullArgsLib.replace('新 节点()', '空')).some(d => d.message.includes('可能为 空')))
assert.deepEqual(compare(nullArgsMain, nullArgsLib), [])

// 同一份声明下轮换不同成员。更改方法的返回值或调用处的空实参时，其他方法也可能新增诊断。
const invoice = `公开 类 明细 { 公开 整数 价格; }
公开 类 账单 {
  私有 整数 折扣 = 1;
  公开 账单(整数 初值) { 自.折扣 = 初值; }
  私有 明细 创建() { 返回 新 明细(); }
  公开 整数 计算(明细 条目) { 返回 条目.价格 - 自.折扣; }
  公开 整数 读取() { 明细 本项 = 自.创建(); 返回 本项.价格; }
  公开 整数 示例() { 返回 自.计算(新 明细()); }
}`
assert.deepEqual(compare(invoice), [])
for (const [old, next, reason] of [
  ['= 初值;', '= 初值 + 1;\n', ''],
  ['= 初值;', '= 初值1;', '初值1'],
  ['返回 新 明细()', '返回 空', '可能为 空'],
  ['自.计算(新 明细())', '自.计算(空)', '可能为 空'],
  ['条目.价格', '条目.售价', '售价'],
  ['返回 本项.价格', '打印("😀");\n 返回 本项1.价格', '本项1'],
]) {
  const diagnostics = compare(invoice.replace(old, next))
  if (reason) assert.ok(diagnostics.some(issue => issue.message.includes(reason)), JSON.stringify(diagnostics))
  else assert.deepEqual(diagnostics, [])
  assert.deepEqual(compare(invoice), [])
}
const rates = '公开 结构 费率 { 公开 整数 比率; 公开 整数 折算(整数 价值) { 返回 价值 * 自.比率; } }'
const linked = '引 工具;\n整数 原价() { 返回 42; }'
assert.deepEqual(compare(linked, rates), [])
assert.ok(compare(linked, rates.replace('自.比率', '自.比列')).some(d => d.filePath === helper))
assert.deepEqual(compare(linked, rates.replace('价值 *', '价值 +')), [])
const inherited = '类 基表 { 公开 整数 编号; }\n类 分表 : 基表 { 公开 整数 取号() { 返回 自.编号; } }'
assert.deepEqual(compare(inherited), [])
assert.deepEqual(compare(inherited.replace('自.编号', '自.编号 + 1')), [])
assert.ok(compare(inherited.replace('自.编号', '自.序号')).some(d => d.message.includes('序号')))
{
  const source = `引 工具;
类 货品 : 商品 {
    公开 文本 名称 => "茶";
    公开 整数 价格(整数 件数) => 3 * 件数;
}
商品 甲 = 新 货品();
报价 乙 = 甲;
打印(甲.名称, 乙.价格(2));`
  const contract = '接口 报价 { 整数 价格(整数 数量); 文本 名称 { 取; } } 接口 商品 : 报价 {}'
  assert.deepEqual(compare(source, contract), [])
  for (const [before, after, expected] of [
    ['取;', '取; 写;', '缺少 写'],
    ['整数 价格', '文本 价格', '返回类型'],
    ['整数 数量', '引用 整数 数量', '没有实现'],
    ['整数 数量', '文本 数量', '没有实现'],
    ['接口 商品 : 报价 {}', '接口 商品 : 报价 { 整数 编号(); }', '编号'],
  ]) {
    assert.ok(compare(source, contract.replace(before, after)).some(d => d.message.includes(expected)))
    assert.deepEqual(compare(source, contract), [])
  }
  for (const change of ['私有', '公开 静态'])
    assert.ok(compare(source.replace('公开 整数', change + ' 整数'), contract).some(d => d.message.includes('公开实例')))
  const base = '类 基价 { 公开 虚拟 整数 定价() => 3; }'
  const child = '类 促销 : 基价 { 公开 覆盖 整数 定价() => 5; }'
  assert.deepEqual(compare(base + child), [])
  for (const [code, expected] of [
    [base.replace('虚拟', '') + child, '可覆盖'],
    [base.replace('类 基价', '结构 基价'), '结构方法'],
    ['类 文件页 { 公开 无 关闭(整数 标记) {} } 使用 (新 文件页()) {}', '关闭 方法不能带参数'],
    [base.replace('整数 定价() => 3', '文本 定价() => "茶"') + child, '返回类型'],
    ['密封 ' + base + child, '密封类'],
    ['类 促销 : 缺失 {}', '找不到基类型'],
    ['接口 商品 {} 商品 茶 = 新 商品();', '接口「商品」不能实例化'],
    ['抽象 类 基价 {} 基价 茶 = 新 基价();', '抽象类「基价」不能实例化'],
    ['抽象 类 基价 { 公开 抽象 整数 定价(); } 类 促销 : 基价 {}', '没有实现抽象方法'],
    ['接口 读数<T> { T 读取(); } 类 计价 : 读数<整数> { 公开 文本 读取() => "甲"; }', '返回类型'],
    ['接口 标签 { 文本 名称 { 取; } } 无 修改(标签 项) { 项.名称 = "红"; }', '只读属性'],
    ['接口 库存 { 整数 数量 { 写; } } 无 修改(库存 项) { 项.数量 += 1; }', '只写属性'],
    ['类 商品 { 公开 整数 数量 => 3; 公开 无 修改() { 数量++; } }', '只读属性'],
    ['类 商品 { 公开 整数 数量 { 取 { 返回 "错"; } } }', '不能当成「整数」'],
    ['类 商品 { 公开 整数 数量 { 写 { 文本 内容 = 值; } } }', '不能当成「文本」'],
  ]) assert.ok(compare(code).some(d => d.message.includes(expected)), code)
  assert.deepEqual(compare('类 商品 { 公开 整数 数量 => 3; 公开 整数 修改(整数 数量) { 数量++; 返回 数量; } }'), [])
  assert.deepEqual(compare('接口 库存 { 整数 数量 { 写; } } 无 修改(库存 项) { 项.数量 = 1; }'), [])
  const lookup = `引 工具;
类 商品 : 检索 {
    公开 文本 读取(整数 编号) => "商品";
    公开 文本 读取(文本 名称) => 名称;
}
文本 查询名称(检索 来源) => 来源.读取("茶");`
  const types = '接口 查询<T> { 文本 读取(T 条件); } 接口 检索 : 查询<整数>, 查询<文本> {}'
  for (const arg of ['"茶"', '1', '"红茶"']) assert.deepEqual(compare(lookup.replace('"茶"', arg), types), [])
  assert.ok(compare(lookup, types.replace('查询<文本>', '查询<真假>')).some(d => d.message.includes('没有实现')))
  assert.deepEqual(compare(lookup, types), [])
  const counter = '引 工具;\n公开 类 结账 { 公开 文本 报价(计价台 甲){ 返回 甲.计价(2); } 公开 数量 取货() => 新 数量(); }'
  const prices = '公开 接口 按件 { 文本 计价(整数 件数); } 公开 接口 计价台 : 按件 { 文本 计价(长小数 重量); }'
  for (const body of ['', '公开 整数 件数 = 3;', '公开 整数 件数; 公开 数量() { 件数 = 5; }', '']) {
    const contract = prices + ' 公开 结构 数量 { ' + body + ' }'
    for (const arg of ['2', '2.5', '件数: 1']) {
      assert.deepEqual(compare(counter.replace('计价(2)', '计价(' + arg + ')'), contract, true), [])
    }
  }
  const many = `接口 计价 { 整数 价格(); }
类 原价 : 计价 { 公开 虚拟 整数 价格() => 8; }
${Array.from({ length: 800 }, (_, i) => `类 分店${i} : 原价 {}`).join('\n')}
原价 商品 = 新 分店799();
计价 订单 = 商品;
断言(订单.价格() == 8, "继承计价");`
  const program = loadProgramSource(entry, many)
  assert.deepEqual(program.diags, [])
  const code = generate(program.unit, entry).code
  assert.equal(code.match(/static Csay_计价_VT Csay_[^\s]*_impl_计价_VT =/gu)?.length, 1)
  assert.equal(code.match(/static CsayInt Csay_[^\s]*_impl_计价_m0\(/gu)?.length, 1)
  const dispatch = code.match(/static CsayInt Csay_dispatch_[^;\n]+\{[\s\S]*?\n\}/u)?.[0]
  assert.ok(dispatch)
  assert.equal(dispatch.match(/return Csay_原价_价格\(/gu)?.length, 1)
  if (process.argv.includes('--dispatch')) {
    const { compareDispatch } = await import('./虚方法分派基准.mjs')
    compareDispatch(code, dispatch, 800)
  }
}
const unityComponent = '公开 类 旋转 : MonoBehaviour { 私有 整数 步长 = 1; 更新() { 自.步长 += 1; } }'
const accessModel = `类 货架 {
  私有 整数 成本 = 1; 保护 整数 上限; 私有 静态 整数 底价 = 1;
  私有 整数 进价 { 取 { 返回 自.成本; } }
  私有 整数 报价(文本 名称) { 返回 自.进价; }
  公开 整数 报价(整数 数量) { 返回 自.报价("内部") * 数量; }
}
类 分店 : 货架 { 整数 余额() { 返回 自.上限; } }
类 顾客 { 无 查看(货架 商品) { 打印(商品.报价(1)); } }`
for (const unity of [false, true]) {
  assert.deepEqual(compare(accessModel, undefined, unity), [])
  for (const [body, message] of [
    ['打印(商品.成本);', '私有字段「成本」'], ['商品.成本 = 1;', '私有字段「成本」'],
    ['打印(商品.上限);', '保护字段「上限」'], ['打印(货架.底价);', '私有字段「底价」'],
    ['打印(商品.进价);', '私有属性「进价」'], ['打印(商品.报价("茶"));', '私有方法「报价」'],
    ['货架 乙 = 新 货架() { 成本 = 3 };', '私有字段「成本」'],
    ['货架 乙 = 商品 复制 { 成本 = 3 };', '私有字段「成本」'],
  ]) {
    const changed = accessModel.replace('打印(商品.报价(1));', body)
    const diags = compare(changed, undefined, unity)
    assert.deepEqual(diags.map(d => d.message), ['不能访问' + message], body)
    assert.deepEqual(compare(accessModel, undefined, unity), [])
  }
  for (const expr of ['成本', '自.成本', '基.成本', '报价("茶")']) {
    assert.ok(compare(accessModel.replace('返回 自.上限', '返回 ' + expr), undefined, unity)
      .some(d => d.message.startsWith('不能访问私有')), expr)
  }
  const typo = compare(accessModel.replace('商品.报价(1)', '商品.报'), undefined, unity)
  assert.equal(typo[0].hint, '可用成员：报价')
}
const factory = '类 工厂 { 私有 工厂() {} 公开 静态 工厂 创建() { 返回 新 工厂(); } }'
const storeSource = `类 商店 {
  公开 整数 查询价格(整数 编号) { 返回 编号; }
  私有 整数 查询价格(文本 商品) { 返回 1; }
  公开 整数 订单编号;
  公开 整数 商品库存;
  公开 整数 商品价格;
  私有 整数 门店编号;
  公开 静态 整数 查询件数() { 返回 1; }
}
商店 店 = 新 商店();
`
for (const [bad, word, replacement] of [
  ['打印（“🐉”，店．cx价格（编号：1））；', 'cx价格', '查询价格'],
  ['打印(店.查询价(3));', '查询价', '查询价格'],
  ['店.订danbh = 3;', '订danbh', '订单编号'],
  ['打印(商店.查询件());', '查询件', '查询件数'],
  ['枚举 天气 { 晴天, 雨天 } 打印(天气.晴);', '晴', '晴天'],
  ['打印("茶".cd);', 'cd', '长度'],
  ['打印("茶".tih("茶", "水"));', 'tih', '替换'],
  ['整数[] 数 = [1]; 数.添(2);', '添', '添加'],
  ['整数 应付金额(整数 价){返回 价;} 打印(应付je(1));', '应付je', '应付金额'],
  ['dayin(1);', 'dayin', '打印'],
  ['dayin(1, 2);', 'dayin', '打印'],
  ['打印(命令行参数().sl);', 'sl', '数量'],
  ['打印(询问("提示").cd);', 'cd', '长度'],
]) {
  const input = (storeSource + bad).replaceAll('\n', '\r\n')
  const [issue] = compare(input)
  const fix = issue?.quickFix
  assert.equal(fix?.text, replacement, bad + JSON.stringify(issue))
  const normalized = input.replaceAll('\r\n', '\n')
  assert.equal(normalized.slice(fix.start, fix.end), word, bad)
  assert.deepEqual(compare(normalized.slice(0, fix.start) + fix.text + normalized.slice(fix.end)), [], bad)
}
for (const bad of ['店.cx价格("茶")', '店.cxjg()', '店.查xjg(错误:1)', '店.查询价(未声明)', '店.查询价',
  '商店.cxjg(3)', '店.cxjs()', '店.门店编', '店.商品', '店.订单编()', '店?.订单编', '店.订单b',
  '"茶".tihua("茶", "水")', '"茶".tih("茶")', '[1].添("茶")', '[1].添(2)']) {
  const issue = compare(storeSource + '打印(' + bad + ');').find(item => item.message.includes('没有成员'))
  assert.ok(issue && !issue.quickFix, bad + JSON.stringify(issue))
  if (bad === '店.商品') assert.match(issue.hint, /可能是/)
}
for (const code of ['dayin(1, 断言(真));', 'dayin(提示: 2);']) {
  const issue = compare(code).find(item => item.message.includes('dayin'))
  assert.ok(issue && !issue.quickFix, code)
}
// 名称没变时只修改实参、引用文件的签名或另一个函数，不能复用旧替换建议。
const calls = '引 工具;\n整数 买() { 返回 查xjg(编号: 1); }\n整数 读(){ 返回 1; }'
const catalog = '公开 整数 查询价格(整数 编号) { 返回 1; }'
for (const [code, dependency, offered] of [
  [calls, catalog, true],
  [calls, catalog.replace('整数 编号', '文本 编号'), false],
  [calls.replace('返回 1', '返回 2'), catalog.replace('整数 编号', '文本 编号'), false],
  [calls, catalog, true],
  [calls.replace('编号: 1', '编号: "茶"'), catalog, false],
  [calls.replace('编号: 1', '错误: 1'), catalog, false],
  [calls, catalog, true],
]) {
  const issue = compare(code, dependency).find(item => item.message.includes('查xjg'))
  assert.ok(issue)
  assert.equal(issue.quickFix?.text, offered ? '查询价格' : undefined)
}
const overloadedMethod = `类 货架 {
  公开 整数 识别(字节 编号) => 1;
  公开 整数 识别(文本 编号) => 2;
  公开 整数 默认项() => 识别("茶");
}
类 陈列架 : 货架 {}
整数 查找(陈列架 架) { 返回 架.识别(编号: "茶"); }
整数 计价() { 返回 3; }`
for (const unity of [false, true]) {
  for (const value of ['"茶"', '(字节)42', '"茶"']) {
    const code = overloadedMethod.replace('编号: "茶"', '编号: ' + value)
    assert.deepEqual(compare(code, undefined, unity), [])
    assert.deepEqual(compare(code.replace('返回 3;', '返回 4;'), undefined, unity), [])
  }
}
const overloadedCtor = `类 标签 {
  公开 标签(整数 编号) {}
  公开 标签(文本 编号) {}
  公开 标签(文本 编号, 整数 次数 = 1) {}
  私有 标签(真假 编号) {}
}
类 折扣 : 标签 { 折扣(文本 编号) : 基(编号: 编号) {} }
标签 制作() { 返回 新 标签(编号: "茶"); }
整数 计价() { 返回 1; }`
for (const unity of [false, true]) {
  for (const value of ['"茶"', '42', '"茶"', '次数: 3, 编号: "茶"']) {
    const code = overloadedCtor.replace('编号: "茶"', value)
    assert.deepEqual(compare(code, undefined, unity), [])
    assert.deepEqual(compare(code.replace('返回 1;', '返回 2;'), undefined, unity), [])
  }
  for (const [from, to, message] of [
    ['编号: "茶"', '编号: 真', '不能访问私有构造器'],
    ['编号: "茶"', '编号: 2, 次数: 1', '找不到匹配'],
    ['编号: "茶"', '不存在: "茶"', '找不到匹配'],
    ['编号: "茶"', '', '找不到匹配'],
    ['文本 编号) {}', '整数 别名) {}', '构造器「标签」的重载签名重复'],
    ['基(编号: 编号)', '基(假)', '不能访问私有构造器'],
  ]) {
    const result = compare(overloadedCtor.replace(from, to), undefined, unity)
    assert.ok(result.some(d => d.message.includes(message)), JSON.stringify(result))
  }
}
assert.ok(compare('类 甲 {} 类 乙 {} 类 框 { 框(甲 物品) {} 框(乙 物品) {} } 框 盒 = 新 框(空);')
  .some(d => d.message.includes('多个匹配的重载')))
assert.ok(compare('类 盒<T> { 盒(T 数据) {} 盒(T 数据, 整数 件数) {} } 盒<文本> 甲 = 新 盒<文本>(1);')
  .some(d => d.message.includes('找不到匹配')))
{
  const library = `公开 类 盒<T> {
    公开 T 内容;
    公开 盒(T 数据) { 内容 = 数据; }
    公开 T 读取() => 内容;
    公开 无 放入(T 数据) { 内容 = 数据; }
  }`
  const edit = (body, lib = library) => compare(`引 工具;
整数 计数() { ${body} 返回 项.读取(); }
整数 处理(盒<整数> 目标) { 返回 目标.读取(); }`, lib)
  const init = '盒<整数> 项 = 新 盒<整数>(1);'
  for (const body of [init, init + ' 项.放入(数据: 3);', '盒 项 = 新 盒(3);', init,
    '盒<整数> 项 = 新 盒(4);', init, init + ' 盒 副本 = 项;', init]) assert.deepEqual(edit(body), [])
  for (const [body, reason] of [
    [init + ' 项.内容 = "错";', '不能当成「整数」'],
    [init + ' 项.放入(数据: "错");', '整数'],
    [init + ' 项.读错();', '没有成员'],
    [init + ' 打印(新 盒<缺失>(1));', '找不到类型'],
    [init + ' 打印(新 盒<列表<缺失>>(空));', '找不到类型「缺失」'],
    [init + ' 盒<整数> 副本 = 新 盒<文本>("错");', '「盒<文本>」，不能当成「盒<整数>」'],
    [init + ' 打印(新 盒<整数, 文本>(1));', '需要 1 个类型参数'],
    [init + ' 盒<文本?> 空盒 = 新 盒<文本?>(空); 空盒.内容 = 1;', '不能当成'],
    ['盒 项 = 新 盒("错");', '不能当成「整数」'],
  ]) {
    const issues = edit(body)
    assert.ok(issues.some(d => d.message.includes(reason)), JSON.stringify({ body, issues }))
    assert.deepEqual(edit(init), [])
  }
  const changed = edit(init, library.replace('T 读取() => 内容', '文本 读取() => "甲"'))
  assert.deepEqual(changed.map(d => d.line), [2, 3])
  assert.deepEqual(edit(init), [])
  assert.deepEqual(compare('引 工具; 盒 项 = 新 盒(空);', library).map(d => d.message), ['无法推断「盒」的类型参数'])
  // 同一份调用源码在依赖返回类型变动后必须重新推断，命名实参的嵌套泛型也要隔离。
  for (const type of ['整数', '文本', '整数']) {
    const value = type === '整数' ? '1' : '"甲"'
    const issues = compare('引 工具;\n整数 获取(){ 盒 项 = 新 盒(数据: 原样(取数())); 返回 项.读取(); }',
      library + '\nT 原样<T>(T 项) => 项;\n' + type + ' 取数() => ' + value + ';')
    if (type === '整数') assert.deepEqual(issues, [])
    else assert.ok(issues.some(d => d.message.includes('不能当成「整数」')), JSON.stringify(issues))
  }
  const factory = library + '\n盒<整数> 造盒() { 返回 新 盒<整数>(1); }\n私有 整数 默认值() => 1;'
  for (const value of ['1', '"错"', '2']) {
    const issues = compare(`引 工具;\n整数 获取() { 返回 造盒().读取(); }\n无 修改() { 造盒().放入(${value}); }`, factory)
    if (value === '"错"') assert.deepEqual(issues.map(d => d.message), ['「放入」第 1 个参数的类型是「文本」，不能当成「整数」使用'])
    else assert.deepEqual(issues, [])
  }
  const inherited = '类 基础<T> { 公开 T 内容; 保护 T 取值() => 内容; } 类 整盒 : 基础<整数> { 公开 整数 获取() => 自.取值(); } 整盒 项 = 新 整盒();'
  assert.deepEqual(compare(inherited), [])
  assert.ok(compare(inherited + '项.内容 = "错";').some(d => d.message.includes('不能当成「整数」')))
  assert.ok(compare(inherited + '项.取值();').some(d => d.message.includes('不能访问保护方法')))
  const constraint = '类 容器<T> {} 类 子容器<T> : 容器<T> {} 类 仓<T: 容器<U>, U> {}'
  assert.ok(compare(constraint + ' 类 错误 : 容器<缺失> {}').some(d => d.message.includes('找不到类型「缺失」')))
  assert.ok(compare(constraint + ' 类 错误 : 容器<整数, 文本> {}').some(d => d.message.includes('需要 1 个类型参数')))
  assert.ok(compare(constraint + ' 类 错误 : 仓<子容器<整数>, 文本> {}').some(d => d.message.includes('约束「容器<文本>」')))
  assert.deepEqual(compare(constraint + ' 类 货架 : 仓<子容器<整数>, 整数> {}'), [])
  for (const type of ['整数', '文本', '整数']) {
    const issues = compare(constraint + ` 无 创建() { 仓<子容器<整数>, ${type}> 货架 = 新 仓<子容器<整数>, ${type}>(); }`)
    if (type === '文本') assert.ok(issues.some(d => d.message.includes('不满足泛型参数「T」的约束「容器<文本>」')))
    else assert.deepEqual(issues, [])
  }
}
{
  const box = '类 盒<T> { 公开 T 内容; 公开 盒(T 数据) { 内容 = 数据; } }'
  const template = 'T 原样<T>(T 数据) { 返回 数据; }'
  const calls = `类 转换器 { 公开 ${template} }\n转换器 工 = 新 转换器();\n工.原样(1); 工.原样("甲");\n`
  for (const arg of ['1', '"甲"']) {
    const broken = calls + `整数 读() { 工.原洋(${arg}); 返回 1; }`
    const [issue] = compare(broken)
    const fix = issue.quickFix
    assert.equal(fix?.text, '原样')
    assert.deepEqual(compare(broken.slice(0, fix.start) + fix.text + broken.slice(fix.end)), [])
  }
  for (const code of [template + ' 原样<整数>("错");', calls + '工.原样<整数>("错");']) {
    const [issue] = compare(code)
    assert.ok(issue.message.includes('「原样」第 1 个参数'), issue.message)
  }
  const expressions = ['1', '值', '真', '错名', '9', '空', '1', '"甲"', '值 + 2']
  for (const unity of [false, true]) {
    for (const method of [false, true]) {
      const code = (value, statement) => {
        const body = `整数 计算(整数 值) { ${statement(value)} }`
        return method ? `类 统计 {\n${template}\n${body}\n}` : `${template}\n${body}`
      }
      const call = method ? '自.原样' : '原样'
      const invoke = value => `返回 ${call}(数据: ${value});`
      for (const expr of expressions) {
        const issues = compare(code(expr, invoke), undefined, unity)
        if (['真', '"甲"', '空', '错名'].includes(expr)) assert.ok(issues.length, expr)
        else assert.deepEqual(issues, [])
      }
      for (const expr of ['1', '2', '假', '1', '值 + 3', '值 + 4']) {
        const source = box + '\n' + code(expr, v => `盒 项 = 新 盒(${call}(${v})); 返回 项.内容;`)
        const issues = compare(source, undefined, unity)
        if (expr === '假') assert.ok(issues.some(d => d.message.includes('真假')))
        else assert.deepEqual(issues, [])
      }
      const ok = code('值', invoke)
      assert.deepEqual(compare(ok, undefined, unity), [])
      assert.ok(compare(ok.replace('返回 数据;', '返回 "错";'), undefined, unity).length)
      assert.deepEqual(compare(ok, undefined, unity), [])
      assert.deepEqual(compare(code('值', () => '返回 值;'), undefined, unity), [])
      assert.deepEqual(compare(ok, undefined, unity), [])
      assert.ok(compare(ok.replace('值);', '值;'), undefined, unity).some(d => d.syntax))
      assert.deepEqual(compare(ok, undefined, unity), [])
    }
  }
  const use = '引 工具;\n整数 甲() { 返回 读取(1); }\n整数 乙() { 返回 读取(2); }'
  const constrained = `接口 可取 { 整数 取值(); }
类 样品 : 可取 { 公开 整数 取值() => 1; }
类 展台 { 公开 T 展示<T: 可取>(T 商品) { 返回 商品; } }`
  for (const [arg, reason] of [
    ['(新 样品())', ''], ['(商品: 新 样品())', ''], ['(3)', '不满足泛型参数'],
    ['(空)', '无法推断泛型方法'], ['<样品, 整数>(新 样品())', '需要 1 个类型实参'],
    ['(物品: 新 样品())', '命名参数「物品」不存在'], ['(新 样品())', ''],
  ]) {
    const issues = compare('引 工具;\n无 使用展台() { 展台 台 = 新 展台(); 台.展示' + arg + '; }', constrained)
    assert.equal(issues.length, reason ? 1 : 0, JSON.stringify(issues))
    if (reason) {
      assert.equal(issues[0].line, 2)
      assert.equal(issues[0].filePath, entry)
      assert.ok(issues[0].message.includes(reason), issues[0].message)
    }
  }
  const namedBox = `命名空间 商店 { ${box} }`
  for (const sameFile of [true, false]) {
    for (const value of ['件数', '件数 + 1', '假', '件数', '件数 + 2']) {
      const source = `引 工具;\n整数 计数() { 商店.盒 项 = 新 商店.盒(${value}); 返回 项.内容; }`
      const global = '整数 件数 = 3;'
      const issues = compare(sameFile ? source + '\n' + global : source, sameFile ? namedBox : namedBox + '\n' + global)
      if (value === '假') assert.ok(issues.some(d => d.message.includes('真假')))
      else assert.deepEqual(issues, [])
    }
  }
  const lib = expr => `${box}\n${template}\n整数 读取(整数 值) { 盒 项 = 新 盒(原样(${expr})); 返回 项.内容; }`
  for (const expr of ['值', '1', '真', '值', '值 + 1', '值 + 2']) {
    const issues = compare(use, lib(expr))
    if (expr === '真') assert.ok(issues.some(d => d.file === '工具.csay' && d.message.includes('真假')))
    else assert.deepEqual(issues, [])
  }
  for (const value of ['1', '真', '2', '3']) {
    const source = `${box}\n整数 计算() { 盒 项 = 新 盒(${value}); 返回 项.内容; }`
    let raw
    const result = diagnoseSource(entry, source, { onEntrySyntax(unit) { raw = unit } })
    const item = raw.stmts[0].body.stmts[0]
    assert.deepEqual(item.type.typeArgs, [])
    assert.deepEqual(item.init.type.typeArgs, [])
    assert.equal(result.diags.length, value === '真' ? 1 : 0)
  }
}
assert.deepEqual(compare(factory), [])
for (const use of ['工厂 甲 = 新 工厂();', '类 车间 : 工厂 {}', '类 车间 : 工厂 { 车间() : 基() {} }']) {
  assert.ok(compare(factory + use).some(d => d.message === '不能访问私有构造器「工厂」'))
}
assert.deepEqual(compare(factory.replace('私有', '保护') + '类 车间 : 工厂 { 车间() : 基() {} }'), [])
const baseCtor = '类 货品 { 保护 货品(整数 编号, 文本 名称 = "茶") {} } 类 茶叶 : 货品 { 茶叶(整数 货号) : 基(编号: 货号) {} }'
assert.deepEqual(compare(baseCtor), [])
assert.ok(compare('类 货品 { 货品() : 基(1) {} }').some(d => d.message.includes('基类构造器')))
assert.ok(compare('类 资源 { 私有 无 关闭() {} } 使用 (新 资源()) {}')
  .some(d => d.message === '不能访问私有方法「关闭」'))
for (const [modifier, message] of [['私有', '不能访问私有字段'], ['只读', '只读字段'], ['常', '常字段'], ['静态', '静态字段']]) {
  const prefix = `类 原单 { ${modifier} 整数 编号 = 1; } 类 复单 : 原单 {} 复单 甲 = 新 复单();`
  for (const creation of ['新 复单()', '甲 复制']) {
    assert.ok(compare(prefix + '复单 乙 = ' + creation + ' { 编号 = 2 };').some(d => d.message.includes(message)))
  }
}
for (const [replacement, reason] of [['', '构造器'], [' : 基("茶")', '构造器'], [' : 基(货号错)', '未定义'],
  [' : 基(参数错: 货号)', '参数错']]) {
  const diags = compare(baseCtor.replace(' : 基(编号: 货号)', replacement))
  assert.ok(diags.some(d => d.message.includes(reason)), JSON.stringify(diags))
}
assert.deepEqual(compare(unityComponent, '', true), [])
assert.deepEqual(compare(unityComponent.replace('+= 1', '+= 2'), '', true), [])
assert.ok(compare(unityComponent.replace('自.步长', '自.步数'), '', true).some(d => d.message.includes('步数')))

const simple = '引 工具;\n整数 结果() { 返回 取数(9); }\n打印(结果());'
const tool = '整数 取数(整数 甲) { 返回 甲 + 2; } 整数 另取() { 返回 1; }\n整数 三取() { 返回 另取(); }'
assert.deepEqual(compare(simple, tool), [])
const spaced = tool.replace('甲 + 2', '甲 + 123')
assert.deepEqual(compare(simple, spaced), [])
const multiline = spaced.replace('甲 + 123;', '甲 + 123;\n\n')
assert.deepEqual(compare(simple, multiline), [])
const later = multiline.replace('返回 1;', '\n返回 2;')
assert.deepEqual(compare(simple, later), [])
assert.deepEqual(compare(simple, later.replace('123;\n\n', '123;')), [])
assert.ok(compare(simple.replace('取数(9)', '取数("九")'), tool.replace('甲 + 2', '不存在')).length >= 2)
assert.deepEqual(compare(simple, tool), [])
// 同一块内的错误、修正和跨块继续编辑，都必须与独立全量检查的修复范围一致。
const totals = '整数 单笔(整数 单价) { 整数 合计 = 单价 + 1; 返回 合计; }\n整数 总额() { 返回 2; }'
const typo = totals.replace('返回 合计', '打印("😀");\n返回 合计1')
assert.deepEqual(compare(totals, ''), [])
assert.ok(compare(typo, '').some(d => d.message.includes('合计1')))
assert.ok(compare(typo.replace('合计1', '不认识'), '').some(d => d.message.includes('不认识')))
assert.deepEqual(compare(totals, ''), [])
assert.ok(compare(totals.replace('返回 合计', '返回 "金额"'), '').length)
assert.deepEqual(compare(totals, ''), [])
assert.ok(compare(typo, '').length)
const both = typo.replace('返回 2', '返回 无此值')
assert.ok(compare(both, '').length >= 2)
assert.ok(compare(totals.replace('返回 2', '返回 无此值'), '').some(d => d.message.includes('无此值')))
assert.deepEqual(compare(totals, ''), [])
assert.deepEqual(compare(simple, tool), [])
assert.ok(compare(simple, tool.replace('甲 + 2', '错误值 + 2')).some(d => d.filePath === helper))
assert.deepEqual(compare(simple, tool), [])
for (const newline of ['\n', '\r\n', '\r']) {
  const normalized = '整数 头() { 返回 0; }\n整数 末() { 整数 合计 = 0; 打印("😀"); 返回 合计; }'
  const base = '\uFEFF' + normalized.replaceAll('\n', newline)
  assert.deepEqual(compare(base, ''), [])
  for (const word of ['计合', '合计1', '合记']) {
    const bad = base.replace('返回 合计', '返回 ' + word)
    const fix = compare(bad, '')[0].quickFix
    assert.equal(fix.text, '合计')
    assert.equal(fix.start, normalized.lastIndexOf('合计'))
    assert.equal(fix.end, fix.start + word.length)
  }
  assert.deepEqual(compare(base, ''), [])
}
for (const [query, candidate, score] of [
  ['金额', '金钱', 32], ['甲乙丙', '甲丙乙', 32], ['合计1', '合计', 33],
  ['查询', '𠮷询', 32], ['单价', '单𠮷', 32], ['合计', '计合', 32],
  ['订单应付金额', '订单实付金钱', 40], ['订单应付金额', '应付金额', 42],
  ['订单应付金额', '𠮷𠮷订单应付金额', 42], ['订单应付金额', '单订应付额金', 40],
  ['订单应付金额', '取值求付金额', null],
  ['实付210', '处理210', 40], ['实付210', '处理211', null], ['实付210', '收210', 41],
  ['实付A10', '收款a10', 40], ['实付_金额', '订单_金额', 40],
  ['简', '减𠮷', 18], ['简法', '减法𠮷', 18], ['𠮷简法', '𠮷减法', 17],
  ['简法', '减法' + '𠮷'.repeat(64), 23], ['简法', '减数' + '𠮷'.repeat(64), null],
  ['𠮷'.repeat(64) + '简法', '𠮷'.repeat(64) + '减法𠮷', 18],
  ['𠮷'.repeat(63) + '甲', '𠮷'.repeat(63) + '乙', 32],
  ['𠮷'.repeat(64) + '甲', '𠮷'.repeat(64) + '乙', null],
  ['查询', '总查询', 33], ['查询', '查单询', 33], ['价钱', '总价钱', 33], ['甲𠮷', '𠮷甲', 32], ['合甲', '乙计', null], ['合计', '计合1', null],
]) assert.equal(matchName(query, candidate)?.score ?? null, score, query + ' → ' + candidate)
// 枚举两次增删、替换或相邻交换，初筛不能丢掉可纠正的名字。
function variants(word) {
  const result = new Set([word])
  for (let i = 0; i <= word.length; i++) {
    const left = word.slice(0, i), right = word.slice(i)
    result.add(left + '甲' + right)
    if (right) {
      result.add(left + right.slice(1))
      result.add(left + '乙' + right.slice(1))
    }
    if (right.length > 1) result.add(left + right[1] + right[0] + right.slice(2))
  }
  return [...result]
}
function mutationsOf(input) {
  const items = [...new Set(variants(input).flatMap(variants))].map(name => ({ name }))
  assert.deepEqual(hanCandidates(input, items, 'name'), items)
  return items
}
const nearby = mutationsOf('订单应付金额')
{
  const items = ['处理', '𠮷号', '名称', 'Min', '集成_接口', '处理'.repeat(68)].flatMap(prefix =>
    Array.from({ length: 80 }, (_, i) => ({ name: prefix + (i + 200) })))
  for (const word of ['处l212', '𠮷号20', '名称', '明称211', '处', 'CL', 'chul', 'Min2', 'min21', '集成_jk', '处理'.repeat(67)]) {
    const symbols = hanCandidates(word, items, 'name')
    const matchAt = createListMatcher(word, symbols, 'name', pinyinPrefix)
    const match = createNameMatcher(word, pinyinPrefix)
    assert.deepEqual(symbols.map((item, i) => matchAt(item.name, i)), symbols.map(item => match(item.name)), word)
    assert.deepEqual(matchAt('处理212', 2), match('处理212'))
  }
}
mutationsOf('实付210')
mutationsOf('实付_总额')
// 用完整编辑距离矩阵核对两次相邻交换、增删与替换的组合，包含重复字符和扩展汉字。
function editDistance(a, b) {
  const rows = Array.from({ length: a.length + 1 }, (_, i) => [i])
  for (let j = 1; j <= b.length; j++) rows[0][j] = j
  for (let i = 1; i <= a.length; i++) for (let j = 1; j <= b.length; j++) {
    rows[i][j] = Math.min(rows[i - 1][j] + 1, rows[i][j - 1] + 1, rows[i - 1][j - 1] + Number(a[i - 1] !== b[j - 1]))
    if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1])
      rows[i][j] = Math.min(rows[i][j], rows[i - 2][j - 2] + 1)
  }
  return rows[a.length][b.length]
}
const endings = [[]]
for (let i = 0; i < 4; i++) {
  for (const part of endings.filter(chars => chars.length === i))
    for (const ch of ['甲', '乙', '𠮷']) endings.push([...part, ch])
}
for (const a of endings) for (const b of endings) {
  const query = '应付金额表' + a.join(''), candidate = '应付金额表' + b.join('')
  if (candidate.startsWith(query)) continue
  const distance = editDistance(a, b)
  const expected = distance > 2 ? null : 24 + distance * 8 + Math.abs(a.length - b.length)
  assert.equal(matchName(query, candidate)?.score ?? null, expected, query + ' → ' + candidate)
}
for (const input of ['订单应付金额', '订单应付金额长', '订单应收', '订单应', '订单', '金额', '金额计', '金额统计报表', 'dingdan']) {
  const matches = item => !!matchName(input, item.name)
  assert.deepEqual(hanCandidates(input, nearby, 'name').filter(matches), nearby.filter(matches), input)
  const matcher = createNameMatcher(input)
  for (const item of nearby) assert.deepEqual(matcher(item.name, item), matchName(input, item.name))
}
const reusedName = {}
for (const word of ['𠮷询', '查单询', '查旬', '查x', '查询']) {
  const matcher = createNameMatcher('查询')
  assert.deepEqual(matcher(word, reusedName), matchName('查询', word))
}
// 全局候选可复用，但词法作用域、签名和依赖变化必须重新参与排名。
const spellings = '引 工具;\n整数 查看() { 整数 本地 = 3; 返回 本地; }'
const spellLib = '整数 远端 = 1;'
for (const [local, word, dependency] of [
  ['本地', '本地', spellLib], ['本地', '本地甲', spellLib],
  ['本地乙', '本地甲', spellLib], ['本地', '远端甲', spellLib],
  ['本地', '远端甲', '整数 远端乙 = 2;'], ['本地', '本地', spellLib],
]) {
  const list = compare(spellings.replace('本地 =', local + ' =').replace('返回 本地', '返回 ' + word), dependency)
  if (local === word) assert.deepEqual(list, [])
  else assert.equal(list[0].quickFix.text, word.startsWith('本地') ? local : dependency.split(' ')[1])
}

const visible = lib.replace('私有', '公开')
assert.deepEqual(compare(source, visible), [])
assert.ok(compare(source, visible.replace('新 节点()', '空')).some(d => d.message.includes('可能为 空')))
assert.deepEqual(compare(source, visible), [])

// 连续只做隔离诊断后，切回完整分析或请求带作用域的语法树，核对所有节点。
const sampleFile = resolve('build', '行列移动', '主.csay')
const initial = '整数 首() { 返回 1; } 整数 中() { 返回 2; } 整数 末() { 返回 3; }\n' +
  '类 示例 { 公开 整数 后续(整数 参数) { 整数 局部 = 参数; 返回 局部; } }\n打印(末());'
for (const read of ['复制', '变量', '错误']) {
  let text = initial
  assert.deepEqual(diagnoseSource(sampleFile, text, { onEntrySyntax() {} }).diags, [])
  for (const [before, after] of [['1;', '10;\n\n'], ['2;', '22;\n'], ['10;\n\n', '1;'], ['22;\n', '22;\n\n\n'], ['1;', '1;\n']]) {
    text = text.replace(before, after)
    assert.deepEqual(diagnoseSource(sampleFile, text).diags, [])
  }
  if (read === '错误') {
    const broken = text.replace('3;', '未声明;')
    const diagnostics = diagnoseSource(sampleFile, broken).diags
    assert.ok(diagnostics.some(d => d.message.includes('未声明')))
    assert.deepEqual(diagnostics, loadProgramSource(sampleFile, broken).diags)
  } else if (read === '复制') {
    assert.deepEqual(loadProgramSource(sampleFile, text, { quickFixes: true }).unit, loadProgramSource(sampleFile, text).unit)
  } else {
    let actual, expected
    diagnoseSource(sampleFile, text, { onEntrySyntax(unit) { actual = structuredClone(unit) } })
    diagnoseSource(resolve('build', '位置对照', '主.csay'), text, { onEntrySyntax(unit) { expected = unit } })
    assert.deepEqual(actual, expected)
  }
}

// 浏览器端直接使用诊断附带的变量区间。前一函数长度变化时后面所有区间都应随之移动。
const changes = [
  '整数 局部 = 参数;',
  '整数 改名 = 参数 + 100;\n打印("😀");',
  '循环 (整数 序号 = 0; 序号 < 2; 序号++) 打印(序号);',
  '遍历 (项 在 [1,2]) { 打印(项); }',
  '整数 未完成 = ;',
  '整数 局部 = 参数;',
  '整数 局部 = 参数 + 1;',
]
for (const [i, body] of changes.entries()) {
  const text = '整数 首个(整数 参数) { ' + body + ' 返回 参数; }\n整数 后续(整数 第二) { 整数 副本 = 第二; 返回 副本; }'
  const result = analyzeDocument(entry, text, undefined, editorVariables)
  const cold = analyzeDocument(resolve('build', '范围对照-' + i, '主.csay'), text, undefined, editorVariables)
  assert.deepEqual(result.variables, cold.variables)
  if (body.includes('未完成')) {
    assert.equal(result.variables, undefined)
    continue
  }
  const variable = name => result.variables.find(v => v[2] === name)
  const [start, end] = variable('第二')
  assert.equal(text.slice(start, end), '{ 整数 副本 = 第二; 返回 副本; }')
  if (body.includes('序号')) assert.equal(variable('序号')[1], text.indexOf(' 返回 参数'))
  if (body.includes('改名')) assert.equal(variable('局部'), undefined)
}
// 改动嵌套块时同时核对声明和函数体共用的右括号，以及后续私有类、方法的边界。
const hiddenSource = [
  '私有 整数 计价(整数 单价) { 返回 单价; }',
  '私有 类 库存 { 公开 整数 读取(整数 数量) { 返回 数量; } }',
  '公开 整数 查询(整数 编号) { 返回 计价(编号); }',
].join('\n')
let hidden = hiddenSource
for (const [i, [word, replacement]] of [
  ['单价', '单价'], ['单价', '单价 + 1'], ['数量', '数量 + 2'],
  ['单价 + 1', '单价 + 123'], ['计价(编号)', '计价(编号) + 3'],
  ['数量 + 2', '数量'], ['单价 + 123', '单价'],
].entries()) {
  hidden = hidden.replace('返回 ' + word + ';', '返回 ' + replacement + ';')
  const body = i === 2 || i === 3 ? hidden.replace('返回 数量 + 2;', '若 (数量 > 0) { 整数 值 = 数量; 返回 值; }\n返回 数量 + 2;') : hidden
  const text = '引 工具;\n打印(查询(1));'
  const result = analyzeDocument(entry, text, () => body, editorVariables)
  assert.deepEqual(result.diags, [])
  assert.deepEqual(result.sources.files[0].text.trim(), body.slice(body.indexOf('公开 整数 查询')))
  const local = analyzeDocument(helper, body, undefined, editorVariables)
  const cold = analyzeDocument(resolve('build', '私有范围-' + i, '工具.csay'), body, undefined, editorVariables)
  assert.deepEqual(local.variables, cold.variables)
}

// 诊断和试验修复都不能污染上一版。带 BOM、中文括号和插值时偏移仍按 LF 和 UTF-16 计算。
const original = '整数 头() { 返回 1; }\n整数 计价(整数 单价) { 打印("😀"); 返回 单价; }\n整数 尾() { 返回 2; }'
const repairSequence = [
  ['返回 （单价;', '）'], ['返回 ((单价;', '))'], ['返回 (单价];', ')'],
  ['打印.(单价); 返回 单价;', ''], ['打印(1,,2); 返回 单价;', ''],
  ['打印($"金额 {头(}"); 返回 单价;'], ['打印(1 2); 返回 单价;', ','],
  ['返回 单价 + ;'], ['返回 (单价; 打印(单价;'], ['返回 (单价;\n'],
  ['若 (真) { 返回 单价;'], ['返回 单价; } 整数 插入() { 返回 4;'],
]
for (const [i, [fragment, expected]] of repairSequence.entries()) {
  const program = original.replace('返回 单价;', fragment)
  const text = '\uFEFF' + program.replaceAll('\n', '\r\n')
  const before = analyzeDocument(entry, original, undefined, editorVariables)
  const partial = analyzeDocument(entry, text, undefined, editorVariables)
  const full = analyzeDocument(resolve('build', '修复对照-' + i, '主.csay'), text, undefined, editorVariables)
  const issues = result => result.diags.map(({ filePath, ...diagnostic }) => diagnostic)
  assert.deepEqual(issues(partial), issues(full), fragment)
  assert.deepEqual(partial.variables, full.variables)
  if (expected !== undefined) {
    const fix = partial.diags[0].quickFix
    assert.equal(fix?.text, expected, fragment)
    const fixed = program.slice(0, fix.start) + fix.text + program.slice(fix.end)
    assert.deepEqual(analyzeDocument(entry, fixed, undefined, editorVariables).diags, [], fragment)
  }
  const undo = analyzeDocument(entry, original, undefined, editorVariables)
  assert.deepEqual(undo.diags, [])
  assert.deepEqual(undo.variables, before.variables)
}
// 明确命中块内试算，并拒绝整个块以外的修复。试算后仍能直接撤销回上一版。
let tryEdit
const incomplete = original.replace('返回 单价;', '返回 ((单价;')
const repaired = diagnoseSource(entry, incomplete, { onEntryRecovery(probe) { tryEdit = probe } })
assert.equal(typeof tryEdit, 'function')
assert.ok(repaired.diags.some(d => d.syntax))
const missing = incomplete.indexOf('单价;') + 2
const closing = { kind: 'insert', start: missing, end: missing, text: '))' }
assert.deepEqual(tryEdit(closing), [])
assert.ok(tryEdit({ ...closing, text: ')' }).some(d => d.syntax))
for (const position of [0, incomplete.indexOf('{ 打印'), incomplete.lastIndexOf('}')]) {
  assert.equal(tryEdit({ ...closing, start: position, end: position }), undefined)
}
assert.deepEqual(diagnoseSource(entry, original).diags, [])

for (const [i, head] of ['公开 整数 计价(整数 单价)', '公开 账本(整数 单价)', '更新()'].entries()) {
  const value = i === 2 ? '自.单价' : '单价'
  const owner = i === 2 ? '公开 类 账本 : MonoBehaviour' : '类 账本'
  const base = `${owner} { 公开 整数 单价;\n${head} { 打印("😀"); 打印(${value});\n${i ? '' : '返回 单价;'} }\n整数 末项() { 返回 1; }\n}`
  const text = base.replace('打印(' + value + ');', '打印（' + value + ';')
  const location = resolve('build', '方法纠错-' + i, '主.csay')
  const options = { detectUnityBehaviour: true }
  assert.deepEqual(diagnoseSource(location, base, options).diags, [])
  let probe
  const diagnostic = diagnoseSource(location, text, { ...options, onEntryRecovery(edit) { probe = edit } })
  assert.equal(typeof probe, 'function')
  const fix = diagnostic.diags[0].quickFix
  assert.equal(fix.text, '）')
  assert.deepEqual(probe(fix), [])
  assert.equal(probe({ ...fix, start: 0, end: 0 }), undefined)
  for (const candidate of [base, text, text.replace('打印（', '打印(('), text.replace('打印("😀")', '打("😀")'), base]) {
    const current = analyzeDocument(location, candidate, undefined, editorVariables)
    const cold = analyzeDocument(resolve('build', '方法对照-' + count++, '主.csay'), candidate, undefined, editorVariables)
    const issues = result => result.diags.map(({ filePath, ...rest }) => rest)
    assert.deepEqual(issues(current), issues(cold))
    assert.deepEqual(current.variables, cold.variables)
  }
}

const large = '// ' + '字'.repeat(512 * 1024) + '\n整数 查询(整数 编号) { 整数 值 = 编号; 返回 值; }'
const largeResult = analyzeDocument(entry, large, undefined, editorVariables)
assert.deepEqual(largeResult.variables.map(row => row[2]), ['编号', '值'])
assert.equal(largeResult.variables[0][0], large.indexOf('{'))

const fields = '类 账本 { 公开 整数 加(整数 甲, 整数 乙) { 返回 甲 + 乙; } }\n整数 总数 = 0;'
const originals = []
for (const [i, replacement] of ['', '整数 和 = 甲 + 乙;\n', '整数 临时 = 0;', ''].entries()) {
  const text = fields.replace('返回', replacement + '返回')
  const result = analyzeDocument(entry, text, undefined, editorVariables)
  const cold = analyzeDocument(resolve('build', '成员范围-' + i, '主.csay'), text, undefined, editorVariables)
  assert.deepEqual(result.variables, cold.variables)
  originals.push([result.variables, structuredClone(cold.variables)])
}
for (const [rows, saved] of originals) assert.deepEqual(rows, saved)
const button = readFileSync(new URL('../examples/Unity/按钮计数.csay', import.meta.url), 'utf8')
{
  const standalone = resolve('build', '独立组件.csay')
  assert.deepEqual(analyzeDocument(standalone, branches + '\n' + button, undefined, editorVariables).diags, [])
  for (const script of [button, '命名空间 界面 {\n' + button + '\n}',
    '命名空间 游戏 { 命名空间 界面 {\r\n' + button + '\r\n} }']) {
    const analysis = analyzeDocument(standalone, script, undefined, editorVariables)
    assert.equal(analysis.unitySource, true)
    assert.deepEqual(analysis.diags, [])
    const before = script.slice(0, script.indexOf('绑定点击') + 1).split(/\r\n?|\n/)
    assert.ok(completeCsay(standalone, script, { line: before.length - 1, character: before.at(-1).length })
      .some(item => item.label === '绑定点击'))
    assert.equal(analyzeDocument(standalone, '命名空间 游戏 { 类 订单 {} }', undefined, editorVariables).unitySource, false)
  }
}
const component = button.replace('启动()', '预备() { 打印("测试"); }\n    公开 无 启动()')
assert.deepEqual(compare(component, undefined, true), [])
assert.deepEqual(compare(component.replace('测试', '测试二'), undefined, true), [])
assert.ok(compare(component.replace('自.按钮控件', '自.不存在'), undefined, true).length)
assert.deepEqual(compare(component, undefined, true), [])

const root = mkdtempSync(resolve(tmpdir(), 'csay-alias-'))
const assets = resolve(root, 'Assets')
const settings = resolve(root, 'ProjectSettings')
const config = resolve(assets, 'Csay中文别名.json')
const version = resolve(settings, 'ProjectVersion.txt')
const script = resolve(assets, '面板.csay')
const panel = '公开 类 面板 : MonoBehaviour {\n公开 控件 部件;\n公开 无 启动() {\n自.部件.数值'
const view = input => diagnoseSource(script, panel + input + ';\n}\n}', { unity: true }).diags
mkdirSync(assets)
mkdirSync(settings)
try {
  writeFileSync(version, 'm_EditorVersion: 2021.3.33f1\n')
  for (const readonly of [false, true, false]) {
    writeFileSync(config, JSON.stringify({ 类型: [{ 名称: '控件', 'C#类型': 'Demo.Widget',
      成员: [{ 名称: '数值', 'C#成员': 'Value', 类型: '整数', 只读: readonly }] }] }))
    for (const op of [' = 1', '++', ' -= 1']) {
      assert.equal(view(op).some(d => d.message.includes('只读')), readonly)
    }
    for (const input of [panel, panel.slice(0, -2), panel.replace('自.部件.数值', '自．部件．')]) {
      assert.ok(completeCsay(script, input, { line: 3, character: 5 }).some(item => item.label === '数值'))
      assert.ok(diagnoseSource(script, input, { unity: true }).diags.some(d => d.severity === 'error'))
    }
  }
} finally {
  for (const file of [version, config]) {
    try { unlinkSync(file) } catch (error) { if (error.code !== 'ENOENT') throw error }
  }
  for (const dir of [settings, assets, root]) rmdirSync(dir)
}

const key = {}
function complete(word) {
  const line = '引 工具;\n打印(' + word + ');'
  return completeCsay(entry, line, { line: 1, character: 3 + word.length }, undefined, key)
}
for (const word of ['减', 'jianfa', 'jf']) assert.ok(complete(word).some(x => x.label === '减法'), word)
for (const word of ['全部完成', '任一完成', '限时等待', '超时异常']) assert.ok(complete(word.slice(0, 2)).some(x => x.label === word), word)
for (const type of ['异常', '超时异常', '取消异常', '状态异常', '参数异常', '格式异常', '文件异常', '越界异常']) {
  assert.equal(complete(type).filter(x => x.label === type).length, 1)
  const first = '试 { 等待 让出(); } 捕获 (' + type + ' 原因) { 打印(原因.'
  const names = completeCsay(entry, first + '); }', { line: 0, character: first.length }, undefined, key).map(x => x.label)
  assert.deepEqual(names.sort(), ['信息', '类型'])
}
for (const expression of ['(等待 限时等待(查(), 20))', '(等待 全部完成([查()]))[0]', '(等待 (等待 任一完成(查询组)))',
  '(等待 限时等待(全部完成(查询组), 50))[0]']) {
  const prefix = '类 货物 { 公开 文本 名称; 私有 整数 编号; } 异步 货物 查() { 返回 新 货物(); } 任务<货物>[] 查询组 = [查()];\n'
  const items = completeCsay(entry, prefix + expression + '.;', { line: 1, character: expression.length + 1 }, undefined, key)
  assert.ok(items.some(x => x.label === '名称') && !items.some(x => x.label === '编号'), expression)
}

// 同一入口逐步编辑，对照独立路径的全文解析，不能只比较首个推荐的名字。
function hintInput(marked) {
  const before = marked.slice(0, marked.indexOf('|')).split(/\r\n?|\n/)
  const position = { line: before.length - 1, character: before.at(-1).length }
  return { source: marked.replace('|', ''), position }
}
function hints(query, file, input, key, library) {
  const { source, position } = input
  if (query === documentHighlights) return query(file, source, position.line + 1, position.character + 1)
  return query(file, source, position, path => basename(path) === '单据.csay' ? library : undefined, key)
}

const classBody = body => '\uFEFF引 单据;\r\n类 收银台 { 公开 整数 单价; 私有 整数 减免(整数 数量, 整数 折扣){ 返回 数量 - 折扣; }\r\n' +
  '公开 整数 实付(整数 数量) 「' + body + '」 }\r\n/// 附加费用\r\n整数 运费(整数 件数){ 返回 件数; }'
const use = resolve('build', '局部提示.csay')
const clean = resolve('build', '完整提示.csay')
let hintChecks = 0
{
  const key = {}
  for (const [fragment, receiver, member] of [
    ['|', '甲', '订单总额'], ['订|', '甲', '订单总额'], ['订单|', '甲', '订单总额'],
    ['订单总|额', '甲', '订单总额'], ['订|单总额', '甲', '订单总额'], ['|', '乙', '订单编号'],
    ['订单|', '乙', '订单编号'], ['订单|', '乙', '订单税率'], ['订单税|', '乙', '订单税率'],
  ]) {
    const source = hintInput(`\uFEFF类 单据 { 公开 整数 订单总额; }\r\n类 清单 { 公开 整数 ${receiver === '乙' ? member : '订单编号'}; }\r\n整数 读(单据 甲, 清单 乙){ 返回 ${receiver}．${fragment}; }\r\n`)
    const actual = hints(completeCsay, use, source, key)
    documentSymbols(clean, '')
    signatureHelp(clean, '', { line: 0, character: 0 }, undefined, {})
    assert.deepEqual(actual, hints(completeCsay, clean, source, {}))
    assert.equal(actual[0].label, member)
    const range = actual[0].textEdit.range
    assert.equal(range.end.character - range.start.character, fragment.length - 1)
    hintChecks++
  }
}
{
  const key = {}
  for (const [expression, visible] of [
    ['／＊\n订单金|\n＊／', false], ['／＊说明＊／\n订单金|', true],
    ['"""\n订单金|\n"""', false], ['"""说明"""\n订单金|', true],
    ['／／ 订单金|', false], ['“订单金|”', false], ['＄＂{订单金|}＂', true], ['订单金|', true],
    ['／＊\n' + '说明\n'.repeat(30) + '订单金|\n＊／', false],
    ['\n' + '打印("商品");\n'.repeat(30) + '订单金|', true],
    ['"""\n' + '说明\n'.repeat(30) + '订单金|\n"""', false],
    ['\n' + '打印("／＊");\n'.repeat(30) + '订单金|', true],
  ]) {
    const input = hintInput('整数 订单金额 = 10;\n' + expression + ';')
    const actual = hints(completeCsay, use, input, key)
    assert.equal(actual.some(item => item.label === '订单金额'), visible, expression)
    assert.deepEqual(actual, hints(completeCsay, clean, input, {}))
    hintChecks++
  }
}
{
  const key = {}
  const overloads = ['整数', '长整数', '无符号长整数'].map(t => `整数 查号(${t} 单号) { 返回 1; }`).join('\n')
  for (const [value, type] of [
    ['2147483647', '整数'], ['2147483648', '长整数'], ['-2147483648', '整数'],
    ['-9223372036854775808', '长整数'], ['9223372036854775808', '无符号长整数'],
    ['１ ＋ １８４４６７４４０７３７０９５５１６１４', '无符号长整数'], ['1', '整数'],
  ]) {
    const input = hintInput(classBody(`返回 查号(|${value});`))
    const result = hints(signatureHelp, use, input, key, overloads)
    assert.deepEqual(result, hints(signatureHelp, clean, input, {}, overloads))
    assert.equal(result.signatures[result.activeSignature].label, `查号(${type} 单号)：整数`, value)
    hintChecks++
  }
}
{
  const ranks = new MemberRankCache()
  for (let i = 0; i < 6; i++) ranks.set('处理' + i, [i])
  assert.deepEqual(ranks.get('处理0'), [0])
  ranks.set('处理6', [])
  assert.equal(ranks.get('处理1'), undefined)
  assert.deepEqual(ranks.get('处理0'), [0])
  ranks.set('处理0', new Array(2048))
  assert.equal(ranks.size, 2048)
  ranks.set('处理', new Array(3000))
  assert.equal(ranks.get('处理0'), undefined)
  ranks.set('空', [])
  assert.equal(ranks.size, 0)
}
{
  // 同一个大类在不同位置使用。按真实声明独立计算排序，避免两条路径同时漏掉重载或提前截断。
  const key = {}
  const names = Array.from({ length: 268 }, (_, i) => '处理' + ((i * 73) % 268))
  const methods = names.map(name => '公开 整数 ' + name + '(整数 值) => 值;')
  const source = ['\uFEFF类 大表 {', '私有 整数 处理() => 0;', '公开 静态 整数 处理入口() => 0;',
    ...methods, '公开 文本 处理210(文本 值) => 值;', '}', '大表 表格 = 新 大表();'].join('\r\n')
  const nameOrder = new Intl.Collator('zh').compare
  for (const [word, tail, indent] of [['', '', 0], ['处理210', '', 0], ['处理21', '0', 3],
    ['处理', '210', 1], ['处理', '88', 5], ['处理201', '', 0], ['处理210', '', 1],
    ['处理21', '2', 4], ['处理', '21', 0], ['处理21', '', 1], ['', '', 0]]) {
    const input = hintInput(source + '\r\n整数 查询(){ 打印("😀"); 返回 ' + ' '.repeat(indent) + '表格．' + word + '|' + tail + '(1); }')
    const actual = hints(completeCsay, use, input, key)
    const expected = names.concat('处理210').map((label, i) =>
      ({ label, score: matchName(word, label)?.score, type: i === names.length ? '文本' : '整数' }))
      .filter(item => item.score !== undefined)
      .sort((a, b) => a.score - b.score || nameOrder(a.label, b.label)).slice(0, 200)
    assert.deepEqual(actual.map(x => x.label), expected.map(x => x.label))
    const { line, character } = input.position
    actual.forEach((item, i) => {
      assert.equal(item.detail, '(' + expected[i].type + ' 值)：' + expected[i].type + ' · 大表')
      assert.deepEqual(item.textEdit, { newText: item.label, range: {
        start: { line, character: character - word.length }, end: { line, character: character + tail.length },
      } })
    })
    hintChecks++
  }
}
// 单独的 CR 和 LF 可能在接缝处合并，同一行删除和跨行粘贴都要对照全文。
for (const left of ['\r', '\r\n', '\n']) for (const right of ['\r', '\r\n', '\n', '']) {
  const owner = {}
  for (const middle of ['中文', '😀中文', '😀', '', '值', '一\r\n二', '三\r四', '五\n六', '七']) {
    const raw = '\uFEFF甲\r\n乙' + left + middle + right + (right ? '丙' : '')
    assert.equal(symbolText(undefined, raw, 2, owner), raw.replace(/\r\n?/g, '\n'))
    assert.equal(symbolText(undefined, raw, undefined, owner), raw.replace(/\r\n?/g, '\n'))
  }
}
const typoHint = hintInput('整数 订单应付金额(){ 返回 1; }\n打印(订单实付金钱|);')
assert.ok(completeCsay(use, typoHint.source, typoHint.position).some(item => item.label === '订单应付金额'))
for (const [query, rows] of [
  [signatureHelp, [
    ['返回 自.减免(数量，|2);', '收银台.减免'],
    ['整数 临时 = 2; 返回 自.减免(折扣: 临时，数量: |3);', '收银台.减免'],
    ['打印($"😀 {自.减免(1, |2)}"); 返回 1;', '收银台.减免'],
    ['\r\n整数 临时 = 2;\r\n返回 运费(|临时);', '运费'],
    ['返回 读单(|1);', '读单(整数'],
    ['返回 读单(|“订单”);', '读单(文本'],
    ['返回 自.减免(1，|', '收银台.减免'],
    ['/* 读单(|1) */ 返回 0;', null],
    ['打印("""\r\n读单(|1)\r\n"""); 返回 0;', null],
    ['返回 运费(|数量);', '运费'],
  ]],
  [completeCsay, [
    ['返回 自.单|;', '单价'], ['返回 自.减|;', '减免'],
    ['整数 本地价格=1; 返回 本地|;', '本地价格'],
    ['整数 账单金额=1; 返回 账单|;', '账单金额'],
    ['返回 数|;', '数量'], ['\r\n返回 自．单|;', '单价'],
    ['文本 内容="😀"; 返回 内容.长|;', '长度'],
    ['返回 运|;', '运费'],
  ]],
]) {
  const doc = {}
  for (const [body, label] of rows) {
    const marked = hintInput(classBody(body))
    const dependency = '整数 读单(' + (body.includes('订单') ? '文本' : '整数') + ' 编号) { 返回 1; }'
    const actual = hints(query, use, marked, doc, dependency)
    const expected = hints(query, resolve('build', '重新分析' + hintChecks + '.csay'), marked, {}, dependency)
    assert.deepEqual(actual, expected, body)
    if (query === completeCsay) assert.ok(actual.some(item => item.label === label), body)
    else if (label) assert.ok(actual?.signatures[actual.activeSignature].label.startsWith(label), body)
    else assert.equal(actual, null, body)
    hintChecks++
  }
}
// 同一个大型声明接收不同泛型实参、可见性和前缀，不能把上次的签名或替换范围带过来。
const filler = Array.from({ length: 75 }, (_, i) => '公开 整数 项目' + i + ';').join('\n')
const inventory = `类 基础仓 { 公开 整数 编号; 保护 整数 上限; 私有 整数 密钥; }
类 仓库<T> : 基础仓 {
${filler}
公开 T 货物; 私有 整数 进价; 公开 静态 整数 容量;
公开 T 读取(T 默认值) { 返回 默认值; }
公开 无 内查() { 打印(自.编号); }
}
无 外查(仓库<文本> 甲, 仓库<整数> 乙) { 打印(甲.编号); }`
const memberKey = {}
for (const [expression, wanted, hidden] of [
  ['自.|', ['上限', '编号', '进价', '货物'], ['密钥', '容量']],
  ['甲.|', ['读取', '货物', '编号'], ['上限', '进价', '密钥', '容量']],
  ['乙．|', ['读取', '货物'], ['进价', '容量']],
  ['仓库.|', ['容量'], ['读取', '编号', '进价', '货物']],
  ['乙.dq|', ['读取'], ['进价']],
  ['甲.项目2|', ['项目2', '项目20'], ['读取']],
  ['自.|', ['上限', '进价'], ['密钥']],
]) {
  const marked = hintInput(inventory.replace(expression.startsWith('自') ? '自.编号' : '甲.编号', expression))
  const actual = hints(completeCsay, use, marked, memberKey)
  const fresh = hints(completeCsay, resolve('build', '成员对照' + hintChecks + '.csay'), marked, {})
  assert.deepEqual(actual, fresh)
  for (const label of wanted) assert.ok(actual.some(item => item.label === label), expression + label)
  for (const label of hidden) assert.ok(!actual.some(item => item.label === label), expression + label)
  if (wanted.includes('读取')) {
    const type = expression[0] === '甲' ? '文本' : '整数'
    assert.equal(actual.find(item => item.label === '读取').detail, '(' + type + ' 默认值)：' + type + ' · 仓库')
  }
  hintChecks++
}
for (const [base, expected] of [['', false], [' : 上级', true]]) {
  const marked = hintInput('类 总店 { 保护 整数 上限; 公开 整数 编号; } 类 上级 : 总店 {} 类 分店' +
    base + ' { 总店 关联; 无 查看() { 打印(自.关联.|); } }')
  const actual = hints(completeCsay, use, marked, memberKey)
  assert.ok(actual.some(item => item.label === '编号'))
  assert.equal(actual.some(item => item.label === '上限'), expected)
  hintChecks++
}
{
  const key = {}
  for (const [receiver, other] of [['自', '1'], ['基', '1'], ['自', '100'], ['基', '100'], ['自', '2']]) {
    const input = hintInput('类 上级<T> { 保护 T 标签; 私有 整数 密钥; }\n' +
      '命名空间 北区 { 类 订单 : 上级<文本> { 私有 整数 成本; 整数 价格(){ 返回 ' + other + '; }\n' +
      '无 查看(){ 打印(' + receiver + '．|标签); } } }\n命名空间 南区 { 类 订单 { 公开 整数 其他; } }')
    const items = hints(completeCsay, use, input, key)
    assert.deepEqual(items, hints(completeCsay, resolve('build', '跨块成员' + hintChecks + '.csay'), input, {}))
    assert.ok(items.find(m => m.label === '标签')?.detail.includes('文本'))
    assert.equal(items.some(m => m.label === '成本'), receiver === '自')
    assert.ok(!items.some(m => ['密钥', '其他'].includes(m.label)))
    hintChecks++
  }
}
{
  // 两条路径共享查询<整数>，查询<文本> 则是同一声明的另一组实参。
  const library = [
    '接口 查询<T> { 文本 读取(T 条件); }',
    '接口 按编号 : 查询<整数> {}',
    '接口 按名字 : 查询<文本> {}',
    '接口 分支 : 按编号, 按名字 {}',
    '接口 目录 : 按编号, 分支 { 文本 读取(真假 条件); }',
  ].join('\n')
  const key = {}
  const main = '引 单据;\n文本 查(目录 店) { 返回 店.读取('
  const input = hintInput(main.replace('读取', '|读取') + '“甲”); }')
  for (const type of ['文本', '长小数', '文本']) {
    const lib = library.replace('查询<文本>', '查询<' + type + '>')
    const items = hints(completeCsay, use, input, key, lib)
    assert.deepEqual(items, hints(completeCsay, clean, input, {}, lib))
    assert.deepEqual(items.map(m => m.detail), ['(真假 条件)：文本 · 目录', '(整数 条件)：文本 · 查询', '(' + type + ' 条件)：文本 · 查询'])
    hintChecks++
  }
  for (const [argument, type, line] of [['“甲”', '文本', 1], ['1', '整数', 1], ['真', '真假', 5]]) {
    const call = hintInput(main + argument + '|); }')
    const help = hints(signatureHelp, use, call, key, library)
    assert.deepEqual(help, hints(signatureHelp, clean, call, {}, library))
    assert.equal(help.signatures.length, 3)
    const signature = (line === 1 ? '查询' : '目录') + '.读取(' + type + ' 条件)：文本'
    assert.equal(help.signatures[help.activeSignature].label, signature)
    const loc = [use, call.source, 2, input.position.character + 1, path => basename(path) === '单据.csay' ? library : undefined]
    assert.equal(findDefinition(...loc).definition.line, line)
    assert.equal(describeSymbol(...loc).signature, '方法 ' + signature)
    hintChecks++
  }
  const cycle = hintInput('接口 环<T> : 环<列表<T>> { T 读取(); }\n整数 看(环<整数> 入口) => 入口.|读取();')
  assert.deepEqual(hints(completeCsay, use, cycle, key).map(m => m.detail), ['()：整数 · 环'])
  const redeclared = library.replace('真假 条件', '文本 新条件')
  assert.deepEqual(hints(completeCsay, use, input, key, redeclared).map(m => m.detail),
    ['(文本 新条件)：文本 · 目录', '(整数 条件)：文本 · 查询'])
  assert.equal(hints(signatureHelp, use, hintInput(main + '“甲”|); }'), key, redeclared).signatures.length, 2)
  const concrete = hintInput('引 单据;\n类 总店 { 公开 文本 读取(整数 号) => “一”; 公开 文本 读取(文本 名) => 名; ' +
    '公开 文本 读取(真假 值) => “是”; }\n类 书店 : 总店, 目录 {}\n文本 查(书店 店) => 店.|读取(1);')
  assert.deepEqual(hints(completeCsay, use, concrete, key, library).map(m => m.detail),
    ['(整数 号)：文本 · 总店', '(文本 名)：文本 · 总店', '(真假 值)：文本 · 总店'])
}
console.log('参数提示和补全与完整解析一致，', hintChecks, '次对照')

let localChecks = 0
const charge = body => '\uFEFF整数 计费(整数 单价){\r\n' + body + '\r\n}\r\n整数 取值(整数 单价){ 返回 单价; }'
for (const query of [documentHighlights, findDefinition, describeSymbol]) {
  for (const marked of [
    charge('整数 金额 = 单价; 金额 += 2; 返回 金|额;'),
    charge('打印($"😀 {单|价}"); 返回 单价;'),
    charge('整数 金额 = 单价; { 整数 金额=1; 打印(金|额); } 返回 金额;'),
    charge('整数 金额 = 单价; { 整数 金额=1; 打印(金额); } 返回 金|额;'),
    charge('整数 金额 = 单价; // 金|额\r\n返回 金额;'),
    charge('整数 旧价 = 1; 返回 单|价;') + '\r\n打印(计费(单价: 1));',
    classBody('整数 金额 = 数量; 打印($"😀 {金|额}"); 返回 金额;'),
    classBody('打印(数量); 返回 数|量;'),
    classBody('遍历 (件数 在 [1,2]) { 打印(件|数); } 返回 数量;'),
    classBody('返回 数|量;').replace('整数 数量) 「', '文本 数量) 「'),
  ]) {
    const { source, position } = hintInput(marked)
    const args = [position.line + 1, position.character + 1]
    // 用同一路径先建立上版索引，再清除该路径的缓存与完整结果对照。
    const base = marked.includes('收银台') ? classBody('返回 数量;') :
      charge('返回 单价;') + (marked.includes('计费(单价:') ? '\r\n打印(计费(单价: 1));' : '')
    documentSymbols(use, '')
    query(use, base, 2, 4)
    const actual = query(use, source, ...args)
    documentSymbols(use, '')
    assert.deepEqual(actual, query(use, source, ...args), marked)
    localChecks++
  }
}
console.log('局部高亮、跳转和悬浮与完整解析一致，', localChecks, '次对照')
// 记录实参范围不能让正式索引接受补全专用的占位表达式。
for (const call of ['计价(,2)', '计价(1,,2)', '计价(单价:)', '计价(1']) {
  const { tokens, diags } = new Lexer('整数 结算(){ 返回 ' + call + '; }').tokenize(true)
  assert.equal(parseSymbolTokens(tokens, diags, false, new Map(), []).incomplete, true, call)
}
for (const windows of [false, true]) {
  const file = resolve('build', '联查' + Number(windows) + '.csay')
  const key = {}
  const code = body => (windows ? '\uFEFF' : '') + ('引 单据;\n整数 结算(整数 数量){\n' +
    '整数 金额 = 计价(1, 数量); ' + body + '返回 金|额;\n}\n整数 尾(){ 返回 计价(2, 3); }')
    .replaceAll('\n', windows ? '\r\n' : '\n')
  for (const body of ['', '打印("😀"); 金额 += 2; ', '\n金额 += 1;\n', '']) {
    const marked = code(body)
    const { source, position } = hintInput(marked)
    if (!body) documentSymbols(file, source)
    const args = [file, source, position.line + 1, position.character + 1]
    assert.ok(describeSymbol(...args).signature.includes('金额'))
    assert.equal(findDefinition(...args).definition.line, 3)
    const highlights = documentHighlights(...args)
    assert.deepEqual(highlights.positions.map(p => p[2]), body ? [3, 3, 2] : [3, 2])
    const fresh = resolve('build', '联查对照.csay')
    documentSymbols(fresh, '')
    assert.deepEqual(highlights, documentHighlights(fresh, ...args.slice(1)))
    assert.deepEqual(documentSymbols(file, source), documentSymbols(fresh, source).map(s => ({ ...s, file })))
    // 入口原文不动，只修改依赖缓冲区。交换查询顺序也不能用到上一次的签名。
    for (const param of ['份数', '件数']) {
      const library = '整数 计价(整数 单价, 整数 ' + param + '){ 返回 单价 * ' + param + '; }'
      for (const [call, index] of [['计价(1, |数量)', 1], ['计价(|1, 数量)', 0], ['计价(2, |3)', 1]]) {
        const input = hintInput(source.replace(call.replace('|', ''), call))
        const help = hints(signatureHelp, file, input, key, library)
        assert.equal(help?.activeParameter, index, marked)
        assert.equal(help.signatures[0].label, '计价(整数 单价, 整数 ' + param + ')：整数')
      }
    }
  }
}
{
  const file = resolve('build', '先定位后输入.csay')
  const prefix = '整数 计价(整数 单价, 整数 数量){ 返回 单价 * 数量; }\n整数 结算(){ 返回 '
  const base = prefix + '计价(2, 3); }\n整数 尾(){ 返回 计价(4, 5); }'
  const key = {}
  const column = base.split('\n')[1].indexOf('计价') + 1
  assert.equal(findDefinition(file, base, 2, column).definition.line, 1)
  for (const [call, index] of [['计价(2, |)', 1], ['计价(|2, )', 0], ['计价(单价: |)', 0], ['计价(2, 3|)', 1]]) {
    const input = hintInput(prefix + call + '; }\n整数 尾(){ 返回 计价(4, 5); }')
    const result = hints(signatureHelp, file, input, key)
    assert.equal(result?.activeParameter, index, call)
    assert.deepEqual(result, hints(signatureHelp, clean, input, {}))
  }
  assert.equal(findDefinition(file, base, 2, column).definition.line, 1)
}
{
  // 基础文件和一次局部修改合计超过缓存上限，仍需正确返回当前请求。
  const file = resolve('build', '大文件联查.csay')
  const prefix = '//' + '甲'.repeat(530000) + '\n整数 折扣(整数 原价){ 返回 原价; }\n'
  const key = {}
  for (const count of [1, 12, 123, 1]) {
    const input = hintInput(prefix + '整数 结算(){ 整数 金额 = 折扣(' + count + '|); 返回 金额; }')
    const col = input.source.lastIndexOf('金额') - input.source.lastIndexOf('\n')
    assert.deepEqual(documentHighlights(file, input.source, 3, col).positions.map(p => p[2]), [3, 2])
    assert.equal(hints(signatureHelp, file, input, key).signatures[0].label, '折扣(整数 原价)：整数')
  }
}
{
  const file = resolve('build', '同名类型联查.csay')
  const key = {}
  const declarations = '命名空间 商场 { 命名空间 北区 { 公开 类 订单 { 公开 整数 计价(整数 北价) => 北价; } }\n' +
    '命名空间 南区 { 公开 类 订单 { 公开 订单(整数 南单) {} 公开 整数 计价(整数 南价) => 南价;\n'
  const global = '类 订单 { 公开 订单(整数 总单) {} 公开 整数 计价(整数 总价) => 总价; }\n'
  for (const other of ['', global]) {
    for (const call of ['自.计价(1|)', '自.计价(22|)', '计价(33|)']) {
      const input = hintInput(declarations + '公开 整数 结算(){ 返回 ' + call + '; } } } }\n' + other)
      const result = hints(signatureHelp, file, input, key)
      assert.deepEqual(result.signatures.map(s => s.label), ['订单.计价(整数 南价)：整数'])
      assert.deepEqual(result, hints(signatureHelp, clean, input, {}))
    }
  }
  const types = declarations + '} } }\n' + global
  for (const [call, param] of [['新 订单(1|)', '总单'], ['新 商场.南区.订单(1|)', '南单'], ['新 订单(1).计价(2|)', '总价']]) {
    const result = hints(signatureHelp, file, hintInput(types + call + ';'), key)
    assert.deepEqual(result.signatures.map(s => s.parameters[0].label), ['整数 ' + param])
  }
}
const outline = body => '\uFEFF整数 甲(){' + body + '} 整数 乙(){ 返回 2; }\r\n类 价格 { 公开 整数 值; }'
const outlineBase = outline('打印("😀"); 返回 1;')
documentSymbols(use, outlineBase)
for (const source of [
  outline('返回 ３;'), outline('打印("😀😀"); 返回 1;'),
  outline('\r\n打印("😀");\r\n返回 4;'), outline('整数 内层(){ 返回 0; } 返回 内层();'),
  outlineBase, outline('返回 1;').replace('整数 乙', '整数 新名'), outline('/*'),
]) {
  documentSymbols(clean, '')
  const expected = documentSymbols(clean, source).map(item => ({ ...item, file: use }))
  assert.deepEqual(documentSymbols(use, source), expected, source)
}
console.log(`增量与完整分析一致，${count} 次对照，中文和拼音补全通过`)

const benchmark = process.argv.slice(2).find(arg => arg === '--bench' || arg.startsWith('--bench='))
if (benchmark) {
  const selected = benchmark === '--bench' ? undefined : benchmark.slice('--bench='.length)
  let runs = 0, reached = 0
  function report(scenario, baseline, edits) {
    function summary(samples) {
      samples.sort((a, b) => a - b)
      return { median: samples[15], p95: samples[29] }
    }
    const full = summary(baseline), incremental = summary(edits)
    const ratio = full.median / incremental.median
    if (ratio >= 100) reached++
    runs++
    const ms = t => ({ median: +t.median.toFixed(3), p95: +t.p95.toFixed(3) })
    console.log({ scenario, functions: 800, samples: 31, full: ms(full), incremental: ms(incremental), speedup: +ratio.toFixed(2) })
  }
  const prefix = Array.from({ length: 800 }, (_, i) => '整数 处理' + i + '(整数 值){ 返回 值+1; }').join('\n') + '\n'
  // 新文件中先跳转定义，再编辑调用。计时只包含编辑后第一次请求参数提示。
  const firstCall = '跳转后首次改实参'
  if (selected === undefined || selected === firstCall) {
    const samples = [[], []]
    for (let i = 0; i < 40; i++) {
      const file = resolve('build', '已定位' + i + '.csay')
      const fresh = resolve('build', '新文档' + i + '.csay')
      const base = prefix + '整数 结算(整数 数量){ 返回 处理1(数量); }'
      const pos = base.lastIndexOf('处理1') - base.lastIndexOf('\n')
      assert.equal(findDefinition(file, base, 801, pos).definition.line, 2)
      const input = hintInput(base.replace('处理1(数量)', '处理1(数量+' + i + '|)'))
      const results = []
      for (const n of i % 2 ? [0, 1] : [1, 0]) {
        const start = performance.now()
        results[n] = hints(signatureHelp, n ? file : fresh, input, {})
        if (i >= 9) samples[n].push(performance.now() - start)
      }
      assert.equal(results[1].signatures[0].label, '处理1(整数 值)：整数')
      assert.deepEqual(results[0], results[1])
    }
    report(firstCall, ...samples)
  }
  const members = '类 账本 {\n' + prefix
  function mixed(file, source, position, override, key) {
    const arg = { line: position.line, character: source.lastIndexOf(')') - source.lastIndexOf('\n') - 1 }
    return [completeCsay(file, source, position, override, key),
      documentHighlights(file, source, position.line + 1, position.character + 1),
      signatureHelp(file, source, arg, override, key), documentSymbols(file, source)]
  }
  for (const [scenario, query] of [['连续修改实参', signatureHelp], ['连续修改局部变量', completeCsay],
    ['带编号的中文补全', completeCsay], ['成员点号补全', completeCsay], ['成员编号补全', completeCsay],
    ['成员拼音补全', completeCsay], ['成员混输补全', completeCsay], ['成员退格改字', completeCsay], ['连续修改后高亮', documentHighlights], ['补全、高亮、参数和大纲', mixed]]) {
    if (selected !== undefined && selected !== scenario) continue
    const samples = [[], []], keys = [{}, {}]
    for (let i = 0; i < 40; i++) {
      const name = scenario === '带编号的中文补全' ? '实付' + (210 + i) : '订单实付金额' + i
      const memberWord = scenario === '成员点号补全' ? '' : scenario === '成员拼音补全' ? 'cl'
        : scenario === '成员混输补全' ? '处l' + (210 + i)
        : scenario === '成员退格改字' ? '处理' + [2, 21, 210, 21, 211, 21, 2, 23, 2][i % 9] : '处理' + (210 + i)
      const input = scenario.startsWith('成员')
        ? hintInput(members + '整数 结算(){ 整数 数量 = ' + i + '; 返回 自.' + memberWord + '|(数量); }\n}')
        : hintInput((query === mixed ? prefix.replaceAll('\n', '\r\n') : prefix) + '整数 结算(整数 份数){ 整数 ' + name + ' = 处理1(份数+' + i +
        (query === signatureHelp ? '|); 返回 ' + name : '); 返回 ' + name + '|') + '; }')
      // 两种语法缓存分别清空。单独的文档键避免干扰两边已预热的行索引。
      documentSymbols(clean, '')
      signatureHelp(clean, '', { line: 0, character: 0 }, undefined, {})
      const results = []
      for (const n of i % 2 ? [0, 1] : [1, 0]) {
        const start = performance.now()
        results[n] = hints(query, n ? use : clean, input, keys[n])
        if (i >= 9) samples[n].push(performance.now() - start)
      }
      if (query === mixed) {
        results[0][3] = results[0][3].map(item => ({ ...item, file: use }))
        assert.equal(results[1][0][0].label, name)
        assert.deepEqual(results[1][1].positions.map(p => p[2]), [3, 2])
        assert.equal(results[1][2].signatures[0].label, '处理1(整数 值)：整数')
        assert.equal(results[1][3].length, 801)
      }
      assert.deepEqual(results[0], results[1])
      if (query === signatureHelp) assert.equal(results[1].signatures[0].label, '处理1(整数 值)：整数')
      else if (query === documentHighlights) assert.deepEqual(results[1].positions.map(p => p[2]), [3, 2])
      else if (scenario.startsWith('成员')) {
        if (scenario === '成员混输补全') assert.equal(results[1][0].label, '处理' + (210 + i))
        else if (scenario === '成员编号补全' || scenario === '成员退格改字') assert.equal(results[1][0].label, memberWord)
        else assert.equal(results[1].length, 200)
        assert.ok(results[1][0].detail.includes('整数 值'))
      } else if (query === completeCsay) {
        assert.equal(results[1][0].label, name)
        if (scenario === '带编号的中文补全') {
          assert.ok(results[1].some(item => item.label === '处理' + (210 + i)))
          assert.ok(!results[1].some(item => item.label === '处理' + (211 + i)))
        }
      }
    }
    report(scenario, samples[0], samples[1])
  }
  const scenarios = ['普通', 'Unity预置声明', '插入换行', '引用文件', '顶层变量', '大量顶层变量', '跨文件顶层数组', '私有作用域', '大量私有函数', '默认参数', '网页换行', '网页编辑', '网页纠错', '网页连错', '网页补括号',
    '类方法', '多类换行', 'Unity组件方法', '大量字段', '网页方法补括号', '构造器重载', '继承方法重载', '大编号分组', '显式泛型类',
    '泛型构造推断', '方法内泛型推断', '泛型函数调用', '泛型方法调用', '末尾泛型换行']
  for (const scenario of scenarios) {
    if (selected !== undefined && selected !== scenario) continue
    const web = scenario.startsWith('网页')
    const missingParen = scenario.endsWith('补括号')
    const unity = scenario === 'Unity预置声明' || scenario === 'Unity组件方法'
    const program = Array.from({ length: 800 }, (_, i) =>
      `整数 计算${i}(整数 甲) { 整数 乙 = 甲 + 3; 返回 乙 * 2; }`)
    if (scenario === '显式泛型类') {
      for (let i = 0; i < program.length; i++)
        program[i] = `整数 计算${i}(盒<整数> 数据) { 整数 甲 = 数据.读取(); 返回 甲 + 3; }`
      program[0] = '类 盒<T> { 公开 T 内容; 公开 T 读取() => 自.内容; }\n' + program[0]
    }
    if (scenario === '泛型构造推断' || scenario === '方法内泛型推断') {
      for (let i = 0; i < program.length; i++)
        program[i] = `整数 计算${i}(整数 甲) { 盒 数据 = 新 盒(甲 + 3); 返回 数据.内容; }`
      if (scenario === '方法内泛型推断') {
        program[0] = '类 统计 {\n' + program[0]
        program[799] += '\n}'
      }
      program[0] = '类 盒<T> { 公开 T 内容; 公开 盒(T 值) { 内容 = 值; } }\n' + program[0]
    }
    if (scenario === '泛型函数调用' || scenario === '泛型方法调用' || scenario === '末尾泛型换行') {
      const method = scenario !== '泛型函数调用'
      for (let i = 0; i < program.length; i++)
        program[i] = `整数 计算${i}(整数 甲) { 返回 ${method ? '自.' : ''}原样(甲 + 3); }`
      program[0] = (method ? '类 工具 {\n' : '') + 'T 原样<T>(T 项) { 返回 项; }\n' + program[0]
      if (method) program[799] += '\n}'
    }
    if (scenario === '大编号分组') {
      for (let i = 0; i < program.length; i++)
        program[i] = `长整数 计算${i}(无符号长整数 甲) { 无符号长整数 乙 = 甲 + 3; 选择 (乙) { 情况 9223372036854775808..18446744073709551615: 返回 乙 % 10; 默认: 返回 0; } }`
    }
    let arrays
    if (scenario === '跨文件顶层数组') {
      arrays = program.map((_, i) => `整数[] 库存${i} = [3, 7];`).join('\n')
      for (let i = 0; i < program.length; i++) program[i] = program[i].replace('乙 * 2', `乙 * 库存${i}[0]`)
      program[0] = '引 工具;\n' + program[0]
    }
    if (scenario === '顶层变量') {
      for (let i = 0; i < program.length; i++) program[i] = program[i].replace('乙 * 2', '乙 * 倍数')
      program[0] = '整数 倍数 = 2;\n' + program[0]
    }
    if (scenario === '私有作用域') program[0] = '私有 类 明细 { 公开 整数 编号; }\n私有 ' + program[0]
    if (scenario === '大量私有函数') {
      for (let i = 0; i < program.length; i++) program[i] = '私有 ' + program[i]
    }
    if (scenario === '大量顶层变量') {
      for (let i = 0; i < program.length; i++) program[i] = program[i].replace('乙 * 2', '乙 * 倍数' + i)
      program[0] = program.map((_, i) => '整数 倍数' + i + ' = 2;').join('\n') + '\n' + program[0]
    }
    if (scenario === '默认参数') program[0] = program[0].replace('整数 甲)', '整数 甲 = 1)')
    if (scenario === '构造器重载') {
      for (let i = 0; i < program.length; i++)
        program[i] = `标签 计算${i}() { 返回 新 标签(编号: "茶"); }`
      program[0] = '类 标签 { 标签(整数 编号) {} 标签(文本 编号) {} }\n' + program[0]
    }
    if (scenario === '继承方法重载') {
      for (let i = 0; i < program.length; i++)
        program[i] = `整数 计算${i}(陈列架 架) { 返回 架.识别(编号: "茶"); }`
      program[0] = '类 货架 { 公开 整数 识别(整数 编号) => 1; 公开 整数 识别(文本 编号) => 2; }\n类 陈列架 : 货架 {}\n' + program[0]
    }
    if (scenario === '多类换行') {
      for (let i = 0; i < program.length; i++) program[i] = '类 服务' + i + ' { ' + program[i] + ' }'
    } else if (['类方法', 'Unity组件方法', '大量字段'].includes(scenario)) {
      const fields = scenario === '大量字段' ? program.map((_, i) => '整数 金额' + i + ' = 2;').join('\n') : '整数 金额 = 2;'
      for (let i = 0; i < program.length; i++)
        program[i] = program[i].replace('乙 * 2', '乙 * 自.金额' + (scenario === '大量字段' ? i : ''))
      program[0] = '公开 类 计价' + (unity ? ' : MonoBehaviour' : '') + ' {\n' + fields + '\n' + program[0]
      program[799] += '\n}'
    }
    if (scenario === '网页纠错' || scenario === '网页连错') program[799] = program[799].replaceAll('乙', '合计')
    const prelude = unity ? getUnityPrelude() : undefined
    const changes = Array.from({ length: 40 }, (_, i) => {
      const index = (i * 317) % program.length
      if (scenario === '末尾泛型换行') {
        program[799] = '整数 计算799(整数 甲) { 返回 自.原样(甲 + ' + i + ');' + (i % 2 ? '\n' : '') + ' }\n}'
      } else if (scenario === '构造器重载' || scenario === '继承方法重载') {
        program[index] = program[index].replace('"茶"', '123')
      } else if (missingParen) {
        program[799] = '整数 计算799(整数 甲) { 整数 乙 = 甲 + 3; 返回 (乙 * ' + i + '; }'
      } else if (scenario === '网页连错') {
        program[799] = program[799].replace(/返回 合计[A-Za-z]? /, '返回 合计' + 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ'[i] + ' ')
      } else if (scenario === '网页纠错') {
        program[799] = program[799].replace(/返回 合计1? /, i % 2 ? '返回 合计1 ' : '返回 合计 ')
      } else program[index] = program[index].replace('甲 + 3;', scenario.endsWith('换行') ? '甲 + 3;\n' : '甲 + 9;')
      const text = program.join('\n')
      return scenario === '网页方法补括号' ? '类 账本 { ' + text + '\n}' : text
    })
    const path = resolve('build', scenario, '主.csay')
    if (missingParen || scenario === '网页连错') {
      const valid = changes[0].replace('返回 (乙', '返回 乙').replace('返回 合计a', '返回 合计')
      assert.deepEqual(analyzeDocument(path, valid, undefined, editorVariables).diags, [])
    }
    const timings = { full: [], incremental: [] }
    // 同一进程、相同文本、同一预置声明。对照组每次使用新路径，强制从头解析和检查。
    for (const [i, text] of changes.entries()) {
      let previousVariables, previousDiagnostics
      for (const mode of i % 2 ? ['full', 'incremental'] : ['incremental', 'full']) {
        const file = mode === 'full' ? resolve(path, '..', String(i), '主.csay') : path
        const dependency = scenario === '引用文件' || scenario === '私有作用域'
        const sourceOverride = dependency ? () => text : arrays ? () => arrays : undefined
        const start = performance.now()
        const result = web ? analyzeDocument(file, text, undefined, editorVariables)
          : diagnoseSource(file, dependency ? '引 工具;\n打印(计算1(1));' : text, { unity, unityPrelude: prelude, sourceOverride })
        const ms = performance.now() - start
        if (missingParen || scenario === '网页连错' || scenario === '网页纠错' && i % 2) {
          const diagnostics = result.diags.map(({ filePath, ...issue }) => issue)
          assert.equal(diagnostics[0].line, 800)
          assert.equal(diagnostics[0].quickFix.text, missingParen ? ')' : '合计')
          if (previousDiagnostics) assert.deepEqual(diagnostics, previousDiagnostics)
          previousDiagnostics = diagnostics
        } else assert.deepEqual(result.diags, [])
        if (missingParen) assert.equal(result.variables, undefined)
        else if (web) {
          assert.equal(result.variables.length, 1600)
          if (previousVariables) assert.deepEqual(result.variables, previousVariables)
          previousVariables = result.variables
        }
        if (i >= 9) timings[mode].push(ms)
      }
    }
    report(scenario, timings.full, timings.incremental)
  }
  assert.ok(runs, '没有这个基准场景「' + selected + '」')
  console.log('完整分析与增量分析的中位耗时比达到 100 倍的场景', reached, '/', runs)
}
