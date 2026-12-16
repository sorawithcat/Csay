// 从真实 stdio 接口验证未保存缓冲区、跨文件索引、版本化编辑和 UTF-16 跳转。
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { Writable } from 'node:stream'
import fs from 'node:fs'
import { syncBuiltinESMExports } from 'node:module'
import { mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync, unlinkSync, mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import framing from '../tools/lsp-framing.cjs'
import { findDefinition, findReferences } from '../tools/符号索引.mjs'
import { planRename, renameSymbol } from '../tools/改名.mjs'
import { planImportRename } from '../tools/editor-imports.mjs'
import { replaceSourceFile } from '../tools/editor-source-file.mjs'
import { loadProgram } from '../src/loader.ts'
import { closeSymbolWorkspace, invalidateSymbols, searchSymbols, workspaceReferences } from '../tools/workspace-symbols.mjs'

const root = mkdtempSync(join(tmpdir(), 'Csay 语言服务-'))
const uri = file => pathToFileURL(join(root, file)).href
const write = (file, text) => writeFileSync(join(root, file), text)
const clock = new URL('./固定文件时间.mjs?file=系数.csay', import.meta.url)
const client = spawn(process.execPath, ['--import', clock.href, fileURLToPath(new URL('../src/cli.ts', import.meta.url)), '--lsp'], {
  windowsHide: true, cwd: root, stdio: ['pipe', 'pipe', 'inherit'], env: { ...process.env, LOCALAPPDATA: root },
})
const closed = once(client, 'close')
const pending = new Map()
const waiting = new Map()
function nextDiagnostics(file, matches) {
  const key = uri(file)
  assert.ok(!waiting.has(key))
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      waiting.delete(key)
      reject(new Error(file + ' 未收到预期诊断'))
    }, 12000)
    waiting.set(key, params => {
      if (!matches(params.diagnostics)) return
      clearTimeout(timer)
      waiting.delete(key)
      resolve(params)
    })
  })
}
let next = 0
framing.readMessages(client.stdout, ({ id, result, error, method, params }) => {
  if (method === 'textDocument/publishDiagnostics') waiting.get(params.uri)?.(params)
  if (!pending.has(id)) return
  const job = pending.get(id)
  pending.delete(id)
  clearTimeout(job.timer)
  if (error) job.reject(Object.assign(new Error(error.message), { code: error.code }))
  else job.resolve(result)
})
function send(method, params, id) { framing.sendMessage(client.stdin, { id, method, params }) }
function request(method, params, id = ++next) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(method + ' 请求超时')), 15000)
    pending.set(id, { resolve, reject, timer })
    send(method, params, id)
  })
}
const symbols = query => request('workspace/symbol', { query })
const doc = file => ({ uri: uri(file) })
const open = (file, text) => send('textDocument/didOpen', { textDocument: { ...doc(file), version: 1, languageId: 'csay', text } })
const main = '引 订单;\r\n打印(计算总价(1));'
const at = { textDocument: doc('主.csay'), position: { line: 1, character: 4 } }
const refs = () => request('textDocument/references', { ...at, context: { includeDeclaration: true } })
const watched = (file, type) => send('workspace/didChangeWatchedFiles', { changes: [{ uri: uri(file), type }] })

try {
  if (process.platform === 'win32') {
    const path = join(root, '替换冲突.csay')
    const original = fs.renameSync
    let attempts = 0, external = false, staged
    try {
      fs.renameSync = (source, destination) => {
        if (destination === path && ++attempts === 1) {
          staged = source
          if (external) writeFileSync(path, '外部保存')
          throw Object.assign(new Error('占用'), { code: 'EPERM' })
        }
        return original(source, destination)
      }
      syncBuiltinESMExports()
      writeFileSync(path, '旧值')
      replaceSourceFile(path, '旧值', '新值')
      assert.equal(attempts, 2)
      assert.equal(readFileSync(path, 'utf8'), '新值')
      attempts = 0
      external = true
      assert.throws(() => replaceSourceFile(path, Buffer.from('新值'), '覆盖'), { status: 409 })
      assert.equal(attempts, 1)
      assert.equal(readFileSync(path, 'utf8'), '外部保存')
      assert.equal(fs.existsSync(staged), false)
      unlinkSync(path)
    } finally {
      fs.renameSync = original
      syncBuiltinESMExports()
    }
    console.log('短暂占用、替换前磁盘冲突和暂存清理通过')
  }
  write('主.csay', main)
  write('订单.csay', '公开 整数 计算总价(整数 单价) { 返回 单价; }')
  mkdirSync(join(root, 'Library'))
  write('Library/忽略.csay', '公开 类 忽略此处 {}')
  const init = await request('initialize', { rootUri: uri(''), capabilities: { workspace: {
    workspaceEdit: { documentChanges: true }, fileOperations: { willRename: true, didRename: true },
  }, textDocument: { publishDiagnostics: { relatedInformation: true }, rename: { prepareSupport: true } } } })
  for (const event of ['willRename', 'didRename']) {
    const { filters } = init.capabilities.workspace.fileOperations[event]
    assert.deepEqual(filters.map(item => item.pattern.matches), ['file', 'folder'])
  }
  assert.ok(init.capabilities.documentHighlightProvider && init.capabilities.renameProvider.prepareProvider)
  assert.ok(init.capabilities.documentFormattingProvider && init.capabilities.documentRangeFormattingProvider)
  assert.ok(init.capabilities.workspaceSymbolProvider && init.capabilities.documentSymbolProvider && init.capabilities.hoverProvider)
  send('initialized', {})
  await verifyMoves()
  async function verifyMoves() {
    const base = '改路径/'
    const dir = base + '商品'
    const target = base + '库存{旧}'
    const entry = base + '入口.CSAY'
    const pricing = dir + '/计价.csay'
    const discount = base + '折扣.csay'
    const catalog = dir + '/目录.csay'
    const movedDiscount = base + '折后价.csay'
    const move = (from, to) => ({ oldUri: uri(from), newUri: uri(to) })
    const moves = { files: [move(dir, target), move(discount, movedDiscount)] }
    mkdirSync(join(root, dir), { recursive: true })
    const prefix = '\uFEFF/*😀*/ 引 '
    const disk = prefix + '"商品/计价.csay";\r\n打印(售价());'
    const draft = prefix + '“商品/计价.csay”；\r\n引 折扣; // 引 折扣;\r\n打印("引 折扣");'
    const linked = '引 "../折扣";\r\n引 目录;\r\n整数 售价() { 返回 折后(); }'
    write(entry, disk)
    write(pricing, linked)
    write(discount, '整数 折后() { 返回 4; }')
    write(catalog, '')
    write('Library/忽略.csay', '引 "../改路径/折扣";')
    open(entry, disk)
    const change = (text, version) => send('textDocument/didChange', {
      textDocument: { ...doc(entry), version }, contentChanges: [{ text }],
    })
    change(draft, 2)
    const edit = await request('workspace/willRenameFiles', moves)
    const changes = new Map(edit.documentChanges.map(g => [g.textDocument.uri, g]))
    assert.equal(changes.size, 2)
    const active = changes.get(uri(entry))
    assert.equal(active.textDocument.version, 2)
    const quoted = '"库存\\{旧}/计价.csay"'
    assert.deepEqual(active.edits, [
      { range: { start: { line: 0, character: prefix.length }, end: { line: 0, character: prefix.length + '“商品/计价.csay”'.length } }, newText: quoted },
      { range: { start: { line: 1, character: 2 }, end: { line: 1, character: 4 } }, newText: '"折后价.csay"' },
    ])
    const closedFile = changes.get(uri(pricing))
    assert.equal(closedFile.textDocument.version, null)
    assert.equal(closedFile.edits.length, 1)
    assert.equal(closedFile.edits[0].newText, '"../折后价.csay"')
    assert.equal(readFileSync(join(root, entry), 'utf8'), disk)
    assert.equal(readFileSync(join(root, pricing), 'utf8'), linked)
    assert.equal(await request('workspace/willRenameFiles', { files: [move(discount, '../越界.csay')] }), null)
    const swapped = await request('workspace/willRenameFiles', { files: [move(discount, pricing), move(pricing, discount)] })
    assert.deepEqual(swapped.documentChanges.find(g => g.textDocument.uri === uri(entry)).edits.map(e => e.newText),
      ['"折扣.csay"', '"商品/计价.csay"'])
    const outside = { files: [move(pricing, base + '外部.csay')] }
    const outgoing = await request('workspace/willRenameFiles', outside)
    assert.deepEqual(outgoing.documentChanges.find(item => item.textDocument.uri === uri(pricing)).edits.map(e => e.newText),
      ['"折扣.csay"', '"商品/目录.csay"'])
    // 内置编辑器需要分别更新磁盘原文和有未保存内容的缓冲区。
    const [builtin] = planImportRename(root, join(root, dir), join(root, target),
      [{ path: join(root, entry), text: draft + '\r\n打印("未写完' }])
    assert.equal(builtin.after, disk.replace('"商品/计价.csay"', quoted))
    assert.deepEqual(builtin.edits, [{ start: prefix.length - 1, end: prefix.length - 1 + '“商品/计价.csay”'.length, quoted }])
    write(base + '分店.金额.csay', '整数 总额 = 1;')
    write(base + '保留注释.csay', '引 分店 /* 说明 */ .金额；\r\n打印(总额);')
    write(base + '错误路径.csay', '引 "分店.金额')
    const dotted = planImportRename(root, join(root, base, '分店.金额.csay'), join(root, base, '金额.csay'))
    assert.deepEqual(dotted.map(item => item.after), ['引 "金额.csay" /* 说明 */ ；\r\n打印(总额);'])
    const project = base + '项目.csayproj'
    const config = '{"entry":"商品/计价.csay","targets":[{"entry":"折扣.csay","output":"折扣.csay"}],\r\n' +
      '"exclude":["商品/*.csay"], "resources":["说明.txt"], "扩展":{"entry":"折扣.csay"}}'
    write(project, config)
    write(base + '说明.txt', '商品价格')
    const projectPlan = async files => {
      const plan = await request('workspace/willRenameFiles', { files })
      return plan.documentChanges.find(item => item.textDocument.uri === uri(project))
    }
    const closedProject = await projectPlan(moves.files)
    assert.equal(closedProject.textDocument.version, null)
    assert.deepEqual(closedProject.edits.map(e => e.newText), ['"库存{旧}/计价.csay"', '"折后价.csay"', '"库存{旧}/*.csay"'])
    open(project, config)
    send('textDocument/didChange', { textDocument: { ...doc(project), version: 2 },
      contentChanges: [{ text: '{"😀":1, "entry":"折扣.csay"}' }] })
    const activeProject = await projectPlan(moves.files)
    assert.deepEqual(activeProject.textDocument, { ...doc(project), version: 2 })
    assert.deepEqual(activeProject.edits.map(e => e.newText), ['"折后价.csay"'])
    assert.equal(activeProject.edits[0].range.start.character, '{"😀":1, "entry":'.length)
    send('textDocument/didClose', { textDocument: doc(project) })
    const resource = await projectPlan([move(base + '说明.txt', base + '用法.txt')])
    assert.deepEqual(resource.edits.map(e => e.newText), ['"用法.txt"'])
    assert.equal(readFileSync(join(root, project), 'utf8'), config)
    const rewritten = draft.replace('“商品/计价.csay”', quoted).replace('引 折扣;', '引 "折后价.csay";')
    const missing = nextDiagnostics(entry, items => items.some(item => item.message.includes('找不到对应文件')))
    change(rewritten, 3)
    await missing
    write(pricing, linked.replace('"../折扣"', '"../折后价.csay"'))
    renameSync(join(root, dir), join(root, target))
    renameSync(join(root, discount), join(root, movedDiscount))
    const restored = nextDiagnostics(entry, items => !items.length)
    send('workspace/didRenameFiles', moves)
    assert.equal((await restored).version, 3)
    send('textDocument/didClose', { textDocument: doc(entry) })
    write('Library/忽略.csay', '公开 类 忽略此处 {}')
    rmSync(join(root, base), { recursive: true })
    console.log('文件及目录批量改名、未保存引用、同目录依赖、UTF-16 范围与移动后诊断通过')
  }
  await verifyFormatting()
  async function verifyFormatting() {
    const layoutFile = '排版.csay'
    const lines = ['\uFEFF/// 总计', '整数 结算（整数 份数）「', '／／ 保留中文', '打印（“😀，｛原文｝”）；整数 金额＝份数；',
      '返回 金额； /* 单价 */', '」']
    const layoutText = lines.join('\r\n')
    open(layoutFile, layoutText)
    const formatting = { textDocument: doc(layoutFile), options: { insertSpaces: true, tabSize: 2, insertFinalNewline: true } }
    function applyFormat(edits) {
      const offset = p => lines.slice(0, p.line).reduce((n, row) => n + row.length + 2, 0) + p.character
      return edits.slice().reverse().reduce((text, e) =>
        text.slice(0, offset(e.range.start)) + e.newText + text.slice(offset(e.range.end)), layoutText)
    }
    const formatted = applyFormat(await request('textDocument/formatting', formatting))
    assert.equal(formatted, [lines[0], '整数 结算（整数 份数） 「', '  ' + lines[2], '  ' + lines[3].replace('＝', ' ＝ '), '  ' + lines[4], '」', ''].join('\r\n'))
    const rangeEdits = await request('textDocument/rangeFormatting', { ...formatting,
      range: { start: { line: 3, character: 0 }, end: { line: 4, character: 0 } }, options: { tabSize: 4, insertSpaces: false } })
    assert.equal(applyFormat(rangeEdits), layoutText.replace(lines[3], '\t' + lines[3].replace('＝', ' ＝ ')))
    for (const [version, text] of [[2, formatted], [3, '打印("未闭合']]) {
      send('textDocument/didChange', { textDocument: { ...doc(layoutFile), version }, contentChanges: [{ text }] })
      assert.deepEqual(await request('textDocument/formatting', formatting), [])
    }
    send('textDocument/didClose', { textDocument: doc(layoutFile) })
    console.log('LSP 全文和选区排版、全角符号、UTF-16 位置、换行与重复排版通过')
  }
  {
    const file = '范围修复.csay', label = '９０ ．． ６０'
    const row = '打印("😀"); 选择 (成绩) { 情况 ' + label + '： 打印(成绩); }'
    const source = '整数 成绩 = 70;\r\n' + row
    const problem = nextDiagnostics(file, items => items.some(d => d.message.includes('起点不能大于终点')))
    open(file, source)
    const [issue] = (await problem).diagnostics
    const range = { start: { line: 1, character: row.indexOf(label) }, end: { line: 1, character: row.indexOf(label) + label.length } }
    assert.deepEqual(issue.range, range)
    const [action] = await request('textDocument/codeAction', {
      textDocument: doc(file), range, context: { diagnostics: [issue] },
    })
    const [change] = action.edit.documentChanges
    assert.deepEqual(change.textDocument, { ...doc(file), version: 1 })
    assert.deepEqual(change.edits, [{ range, newText: '６０ ．． ９０' }])
    const clear = nextDiagnostics(file, items => !items.length)
    send('textDocument/didChange', { textDocument: { ...doc(file), version: 2 },
      contentChanges: [{ text: source.replace(label, change.edits[0].newText) }] })
    await clear
    send('textDocument/didClose', { textDocument: doc(file) })
    console.log('LSP 范围反向修复、全角数字、UTF-16 位置和清除诊断通过')
  }
  {
    const file = '成员修复.csay'
    const row = '打印（“🐉”）；打印（店．cx价格（编号：1））；'
    const source = ['类 商店 {', '公开 整数 查询价格(整数 编号) { 返回 编号; }',
      '私有 整数 查询价格(文本 名称) { 返回 0; }', '}', '商店 店 = 新 商店();', row].join('\r\n')
    const problem = nextDiagnostics(file, items => items.some(d => d.message.includes('cx价格')))
    open(file, source)
    const [issue] = (await problem).diagnostics
    const start = row.indexOf('cx价格')
    const range = { start: { line: 5, character: start }, end: { line: 5, character: start + 'cx价格'.length } }
    assert.deepEqual(issue.range, range)
    const [action] = await request('textDocument/codeAction', {
      textDocument: doc(file), range, context: { diagnostics: [issue] },
    })
    const [change] = action.edit.documentChanges
    assert.deepEqual(change.textDocument, { ...doc(file), version: 1 })
    assert.deepEqual(change.edits, [{ range, newText: '查询价格' }])
    const clear = nextDiagnostics(file, items => !items.length)
    send('textDocument/didChange', { textDocument: { ...doc(file), version: 2 },
      contentChanges: [{ range, text: change.edits[0].newText }] })
    await clear
    const denied = nextDiagnostics(file, items => items.some(d => d.message.includes('cx价格')))
    send('textDocument/didChange', { textDocument: { ...doc(file), version: 3 },
      contentChanges: [{ text: source.replace('编号：1', '“茶”') }] })
    const { diagnostics } = await denied
    const actions = await request('textDocument/codeAction', { textDocument: doc(file), range, context: { diagnostics } })
    assert.ok(!actions.some(a => a.edit))
    send('textDocument/didClose', { textDocument: doc(file) })
    console.log('LSP 中文拼音混输修复、私有重载、UTF-16 范围和重新检查通过')
  }
  {
    const file = '轮询.csay'
    const row = '打印("😀"); 只要（！任务完成（订单））'
    const source = '任务 订单 = 让出();\r\n' + row + '\r\n「/*保持注释*/」'
    const problem = nextDiagnostics(file, items => items.some(d => d.message.includes('空循环')))
    open(file, source)
    const [issue] = (await problem).diagnostics
    assert.equal(issue.severity, 2)
    assert.deepEqual(issue.range.start, { line: 1, character: row.indexOf('任务完成') })
    const [action] = await request('textDocument/codeAction', {
      textDocument: doc(file), range: issue.range, context: { diagnostics: [issue] },
    })
    const [edit] = action.edit.documentChanges[0].edits
    const at = { line: 2, character: 1 }
    assert.deepEqual(edit, { range: { start: at, end: at }, newText: '等待 任一完成([订单]);' })
    const clear = nextDiagnostics(file, items => !items.length)
    send('textDocument/didChange', { textDocument: { ...doc(file), version: 2 },
      contentChanges: [{ range: edit.range, text: edit.newText }] })
    await clear
    send('textDocument/didClose', { textDocument: doc(file) })
    console.log('LSP 任务轮询警告、跨行快速修复与复查通过')
  }
  // 不发 didChangeWatchedFiles，检验客户端未登记监听时跨两层引用的实际推送。
  const callerFile = '依赖入口.csay', dep = '系数.csay'
  const broken = '\uFEFF整数 取系数() { 打印("😀"); 返回 价格有误; }'
  const good = broken.replace('价格有误', '10')
  const clean = items => !items.length
  const brokenImport = items => items.some(item => item.message.includes('价格有误'))
  write('中转.csay', '引 系数;')
  write(dep, broken)
  let received = nextDiagnostics(callerFile, brokenImport)
  open(callerFile, '\uFEFF引 中转;\r\n打印(取系数());')
  const issue = (await received).diagnostics.find(item => item.message.includes('价格有误'))
  assert.deepEqual(issue.range, { start: { line: 0, character: 3 }, end: { line: 0, character: 5 } })
  const related = issue.relatedInformation[0].location
  assert.equal(related.uri, uri(dep))
  assert.equal(related.range.start.character, broken.indexOf('价格有误'))
  if (process.argv.includes('--bench-disk')) {
    const times = []
    for (let i = 0; i < 8; i++) {
      const name = i % 2 ? '价格有误' : '单价有误'
      const refreshed = nextDiagnostics(callerFile, items => items.some(item => item.message.includes(name)))
      const start = performance.now()
      write(dep, broken.replace('价格有误', name))
      const report = await refreshed
      if (i) times.push(performance.now() - start)
      assert.equal(report.version, 1)
      assert.equal(report.diagnostics.find(item => item.message.includes(name)).relatedInformation[0].location.uri, uri(dep))
    }
    console.log('跨两层依赖保存到诊断推送 ms', times.map(t => t.toFixed(2)), '中位数', times.sort((a, b) => a - b)[3].toFixed(2))
  }
  assert.deepEqual(await request('textDocument/codeAction', {
    textDocument: doc(callerFile), range: issue.range, context: { diagnostics: [issue] },
  }), [])
  received = nextDiagnostics(callerFile, clean)
  write(dep, good)
  // 请求快速修复会重新分析磁盘依赖，但不应把本次分析当成已推送的诊断。
  assert.deepEqual(await request('textDocument/codeAction', {
    textDocument: doc(callerFile), range: issue.range, context: { diagnostics: [issue] },
  }), [])
  assert.equal((await received).version, 1)
  received = nextDiagnostics(callerFile, items => items.some(item => item.message.includes('xy')))
  write(dep, good.replace('10', 'xy'))
  await received
  received = nextDiagnostics(callerFile, clean)
  write(dep, good)
  watched(dep, 2)
  await received
  received = nextDiagnostics(callerFile, items => items.some(item => item.message.includes('找不到对应文件')))
  unlinkSync(join(root, dep))
  await received
  received = nextDiagnostics(callerFile, clean)
  write(dep, good)
  await received
  received = nextDiagnostics(callerFile, brokenImport)
  open(dep, broken)
  await received
  received = nextDiagnostics(callerFile, clean)
  send('textDocument/didClose', { textDocument: doc(dep) })
  await received
  const second = '直接入口.csay'
  const shared = '引 系数;\n打印(取系数());'
  const missingCall = items => items.some(item => item.message.includes('取系数'))
  const both = matches => Promise.all([callerFile, second].map(file => nextDiagnostics(file, matches)))
  async function checkFunctions(expected, absent) {
    const result = await request('textDocument/completion', {
      textDocument: doc(second), position: { line: 1, character: 4 },
    })
    assert.ok(result.items.some(item => item.label === expected), expected)
    assert.ok(!result.items.some(item => item.label === absent), absent)
    const target = await request('textDocument/definition', {
      textDocument: doc(second), position: { line: 1, character: 5 },
    })
    assert.equal(target?.uri, expected === '取系数' ? uri(dep) : undefined)
  }
  received = nextDiagnostics(second, clean)
  open(second, shared)
  await received
  await checkFunctions('取系数', '取折扣')
  received = both(missingCall)
  write(dep, good.replace('取系数', '取折扣'))
  await received
  await checkFunctions('取折扣', '取系数')
  received = both(clean)
  open(dep, good)
  await received
  await checkFunctions('取系数', '取折扣')
  received = both(missingCall)
  send('textDocument/didClose', { textDocument: doc(dep) })
  await received
  await checkFunctions('取折扣', '取系数')
  received = nextDiagnostics(second, clean)
  send('textDocument/didChange', { textDocument: { ...doc(second), version: 2 }, contentChanges: [{ text: '打印(1);' }] })
  assert.equal((await received).version, 2)
  received = nextDiagnostics(callerFile, clean)
  write(dep, good)
  await received
  send('textDocument/didClose', { textDocument: doc(second) })
  send('textDocument/didClose', { textDocument: doc(callerFile) })
  console.log('跨层及共享依赖、删除补建、缓冲区优先、补全、定义与关联位置通过')
  // 缺失的父目录无法监听。创建后先请求快速修复，再等待定期复查清除旧诊断。
  {
    const name = '待补建入口.csay'
    const missing = nextDiagnostics(name, items => items.some(item => item.message.includes('找不到对应文件')))
    open(name, '引 "待补建/工具";\n打印(取系数());')
    const before = (await missing).diagnostics[0]
    received = nextDiagnostics(name, clean)
    mkdirSync(join(root, '待补建'))
    write('待补建/工具.csay', good)
    assert.deepEqual(await request('textDocument/codeAction', {
      textDocument: doc(name), range: before.range, context: { diagnostics: [before] },
    }), [])
    assert.equal((await received).version, 1)
    send('textDocument/didClose', { textDocument: doc(name) })
    unlinkSync(join(root, '待补建/工具.csay'))
    console.log('缺失目录补建后查询快速修复不会吞掉定期诊断通过')
  }
  open('主.csay', main)
  open('草稿.csay', '引 订单;\n打印(计算总价(3));')
  assert.equal((await symbols('忽略此处')).length, 0)
  const imported = await request('textDocument/hover', { textDocument: doc('主.csay'), position: { line: 0, character: 3 } })
  assert.equal(imported.contents.value, '引 ' + join(root, '订单.csay'))
  assert.deepEqual(imported.range, { start: { line: 0, character: 2 }, end: { line: 0, character: 4 } })
  for (const query of ['计算总价', 'jszj', 'jisuanzongjia', '总价', '计s总j', 'js总价', 'JIsuanZJ', '计算zjia']) {
    const found = await symbols(query)
    assert.equal(found[0]?.name, '计算总价', query)
    assert.equal(found[0].location.range.start.character, 6)
  }
  assert.equal((await refs()).length, 3)
  {
    const file = '混输.csay'
    const prefix = '打印（“🐉”）；打印（'
    open(file, '引 订单;')
    let version = 1
    for (const query of ['计s总j', '计算zj', 'ji算zj', 'js总价', 'JIsuanZJ', '计算zji']) {
      const text = '引 订单;\r\n' + prefix + query + '旧（1））；'
      send('textDocument/didChange', { textDocument: { ...doc(file), version: ++version }, contentChanges: [{ text }] })
      const position = { line: 1, character: prefix.length + query.length }
      const items = (await request('textDocument/completion', { textDocument: doc(file), position })).items
      const choice = items.find(item => item.label === '计算总价')
      assert.ok(choice?.filterText?.startsWith(query.toLowerCase()), query)
      assert.deepEqual(choice.textEdit, { range: { start: { line: 1, character: prefix.length },
        end: { line: 1, character: position.character + 1 } }, newText: '计算总价' })
    }
    send('textDocument/didClose', { textDocument: doc(file) })
  }
  const here = await request('textDocument/documentHighlight', at)
  assert.deepEqual(here, [{ range: { start: { line: 1, character: 3 }, end: { line: 1, character: 7 } }, kind: 2 }])
  assert.deepEqual(await request('textDocument/prepareRename', at), { range: here[0].range, placeholder: '计算总价' })
  assert.equal(await request('textDocument/prepareRename', { ...at, position: { line: 0, character: 3 } }), null)
  const rename = await request('textDocument/rename', { ...at, newName: '应付金额' })
  assert.equal(rename.documentChanges.length, 3)
  assert.equal(rename.documentChanges.find(c => c.textDocument.uri === uri('草稿.csay')).textDocument.version, 1)
  send('textDocument/didClose', { textDocument: doc('草稿.csay') })
  assert.equal((await refs()).length, 2)
  const dirty = '\uFEFF公开 类 订单簿 { 公开 整数 次数; 公开 无 重置() { 整数 局部 = 0; } }\r\n公开 整数 计算总价(整数 单价) { 返回 单价; }'
  open('订单.csay', dirty)
  const outline = await request('textDocument/documentSymbol', { textDocument: doc('订单.csay') })
  assert.deepEqual(outline.map(s => s.name), ['订单簿', '次数', '重置', '计算总价'])
  assert.equal(outline[0].location.range.start.character, dirty.indexOf('订单簿'))
  assert.equal(outline[2].containerName, '订单簿')
  {
    const name = '连续大纲.csay'
    const textDocument = doc(name)
    const get = () => request('textDocument/documentSymbol', { textDocument })
    const base = '\uFEFF整数 实付(){ 返回 1; } 整数 余额(){ 返回 2; }\r\n整数 总计(){ 返回 3; }'
    write(name, base)
    const disk = await get()
    assert.deepEqual(disk.map(x => x.name), ['实付', '余额', '总计'])
    open(name, base)
    assert.deepEqual(await request('textDocument/documentSymbol', { textDocument }, '大纲"😀\n'), disk)
    const edit = (version, start, end, text) => send('textDocument/didChange', {
      textDocument: { ...textDocument, version }, contentChanges: [{ range: { start, end }, text }],
    })
    const first = { line: 0, character: base.indexOf('返回') }
    const insert = '打印("😀");\r\n'
    edit(2, first, first, insert)
    const shifted = await get()
    assert.deepEqual(shifted[1].location.range.start, { line: 1, character: base.indexOf('余额') - first.character })
    assert.equal(shifted[2].location.range.start.line, 2)
    assert.ok(shifted.every(s => s.location.uri === textDocument.uri))
    edit(3, first, { line: 1, character: 0 }, '')
    assert.deepEqual(await get(), disk)
    edit(4, first, first, '打印("😀");')
    assert.equal((await get())[1].location.range.start.character, base.indexOf('余额') + '打印("😀");'.length)
    const col = base.indexOf('余额') + '打印("😀");'.length
    edit(5, { line: 0, character: col }, { line: 0, character: col + 2 }, '余款')
    assert.deepEqual((await get()).map(x => x.name), ['实付', '余款', '总计'])
    send('textDocument/didClose', { textDocument })
    assert.deepEqual(await get(), disk)
    unlinkSync(join(root, name))
  }
  assert.equal((await request('textDocument/definition', at)).range.start.line, 1)
  const start = dirty.indexOf('重置')
  send('textDocument/didChange', { textDocument: { ...doc('订单.csay'), version: 2 }, contentChanges: [{
    range: { start: { line: 0, character: start }, end: { line: 0, character: start + 2 } }, text: '清零',
  }] })
  assert.equal((await symbols('重置')).length, 0)
  assert.equal((await symbols('清零')).length, 1)
  send('textDocument/didClose', { textDocument: doc('订单.csay') })
  assert.equal((await symbols('清零')).length, 0)
  write('收银.csay', '引 订单;\n打印(计算总价(4));\n公开 类 收银台 {}')
  watched('收银.csay', 1)
  assert.equal((await refs()).length, 3)
  assert.equal((await symbols('收银台')).length, 1)
  write('收银.csay', '公开 类 收银机 {}')
  watched('收银.csay', 2)
  assert.equal((await refs()).length, 2)
  assert.equal((await symbols('收银机')).length, 1)
  write('收银.csay', '引 订单;\n打印(计算总价(2));')
  watched('收银.csay', 2)
  assert.equal((await refs()).length, 3)
  unlinkSync(join(root, '收银.csay'))
  watched('收银.csay', 3)
  assert.equal((await symbols('收银')).length, 0)
  assert.equal((await refs()).length, 2)
  const extra = { uri: uri('Library'), name: '额外根目录' }
  send('workspace/didChangeWorkspaceFolders', { event: { added: [extra], removed: [] } })
  assert.equal((await symbols('忽略此处')).length, 1)
  send('workspace/didChangeWorkspaceFolders', { event: { added: [], removed: [extra] } })
  assert.equal((await symbols('忽略此处')).length, 0)
  const lines = ['公开 类', '订单簿 {', '  公开 整数 /*😀读单*/', '    读单() { 返回 3; }', '}',
    '遍历 (值 在 [1,2]) { 打印(值); }', '遍历 (值 在 [3,4]) { 打印(值); }',
    '公开 整数 /*😀结算*/ 结算() { 返回 5; }']
  open('多行.csay', lines.join('\r\n'))
  const split = await request('textDocument/documentSymbol', { textDocument: doc('多行.csay') })
  assert.deepEqual(split.map(s => s.location.range.start), [
    { line: 1, character: 0 }, { line: 3, character: 4 }, { line: 7, character: lines[7].lastIndexOf('结算') },
  ])
  const hoverOnLine = character => request('textDocument/hover', { textDocument: doc('多行.csay'), position: { line: 7, character } })
  assert.deepEqual((await hoverOnLine(lines[7].lastIndexOf('结算'))).range, split[2].location.range)
  assert.equal(await hoverOnLine(lines[7].indexOf('结算')), null)
  const edits = await request('textDocument/rename', { textDocument: doc('多行.csay'),
    position: { line: 5, character: 4 }, newName: '当前项' })
  assert.deepEqual(edits.documentChanges[0].edits.map(e => e.range.start.line), [5, 5])
  send('textDocument/didClose', { textDocument: doc('多行.csay') })
  const localFile = '作用域.csay'
  const localDoc = doc(localFile)
  const scoped = [
    '\uFEFF委托 取值(整数): 整数; 取值 甲 = (整数 数量) => 数量; 取值 乙 = (整数 数量) => 数量;',
    '整数 处理(整数 数量) { 打印($"😀数量{数量}"); { 整数 数量 = 2; 打印(数量); } 返回 数量; } // 数量',
    '循环 (整数 序号 = 0; 序号 < 4; 序号++) 打印(序号); 打印(序号);',
    '整数[] 列表项 = [1,2]; 遍历 (列表项 在 列表项) 打印(列表项);',
    '类 货物 { 公开 整数 数量; 公开 整数 报价(整数 单价) => 单价 * 2; }',
    '整数 装货(整数 数量) { 货物 箱 = 新 货物 { 数量 = 数量 }; 返回 箱.数量; }',
    '试 { 抛出 新 异常("啊"); } 捕获 (异常 故障) 若 故障 != 空 { 打印(故障); }',
    '整数 测试(整数 输入) { 整数 结果 = 输入; 返回 结果; }',
    '整数 折扣 = 1; 类 报价 { 公开 整数 折扣; 公开 整数 取值(整数 原价) { 返回 原价 - 折扣; } } 打印(折扣);',
    '整数 总额 = 2; 类 汇款 { 公开 整数 金额; 公开 整数 计费() { 返回 总额; } }',
    '真假 或 = 假; 真假 且(真假 值) { 返回 值; } 打印(且(真) 且 !或 或 真);',
  ]
  open(localFile, scoped.join('\r\n'))
  const place = (line, word, n) => ({ line, character: [...scoped[line].matchAll(new RegExp(word, 'g'))][n].index })
  const query = (op, position, extra) => request('textDocument/' + op, { textDocument: localDoc, position, ...extra })
  async function checkGroup(row, word, ...indices) {
    const points = indices.map(n => place(row, word, n))
    const cursor = points.at(-1)
    assert.deepEqual((await query('definition', cursor))?.range.start, points[0], scoped[row])
    const refs = await query('references', cursor, { context: { includeDeclaration: true } })
    assert.deepEqual(refs.map(r => r.range.start), points, scoped[row])
    assert.deepEqual((await query('documentHighlight', cursor)).map(h => h.range), refs.map(r => r.range))
    assert.deepEqual(await query('prepareRename', cursor), { range: refs.at(-1).range, placeholder: word })
    const changes = await query('rename', cursor, { newName: '新名字' })
    assert.equal(changes.documentChanges.length, 1)
    assert.deepEqual(changes.documentChanges[0].edits.map(e => e.range.start), points)
  }
  await checkGroup(0, '数量', 0, 1)
  await checkGroup(0, '数量', 2, 3)
  await checkGroup(1, '数量', 0, 2, 5)
  await checkGroup(1, '数量', 3, 4)
  for (const n of [1, 6]) assert.equal(await query('definition', place(1, '数量', n)), null)
  await checkGroup(2, '序号', 0, 1, 2, 3)
  assert.deepEqual((await query('documentHighlight', place(2, '序号', 0))).map(h => h.kind), [3, 2, 3, 2])
  assert.deepEqual((await query('documentHighlight', place(5, '数量', 2))).map(h => h.kind), [3, 2])
  assert.deepEqual((await query('documentHighlight', place(5, '数量', 3))).map(h => h.kind), [3, 3, 2])
  assert.deepEqual(await query('documentHighlight', place(1, '数量', 6)), [])
  assert.equal(await query('prepareRename', place(1, '数量', 1)), null)
  assert.equal(await query('definition', place(2, '序号', 4)), null)
  await checkGroup(3, '列表项', 0, 2)
  await checkGroup(3, '列表项', 1, 3)
  await checkGroup(4, '单价', 0, 1)
  await checkGroup(5, '数量', 0, 2)
  await checkGroup(6, '故障', 0, 1, 2)
  await checkGroup(8, '折扣', 0, 3)
  await checkGroup(8, '折扣', 1, 2)
  for (const word of ['且', '或']) {
    await checkGroup(10, word, 0, 1)
    const op = place(10, word, 2)
    assert.equal(await query('definition', op), null)
    assert.deepEqual(await query('documentHighlight', op), [])
    assert.equal(await query('prepareRename', op), null)
  }
  await assert.rejects(query('rename', place(8, '折扣', 1), { newName: '原价' }), /已有局部名称/)
  await assert.rejects(query('rename', place(9, '总额', 0), { newName: '金额' }), /已有同名成员/)
  await assert.rejects(query('rename', place(7, '输入', 0), { newName: '结果' }), /已有「结果」/)
  for (const [row, word, n, expected] of [[0, '数量', 1, true], [2, '序号', 3, true], [2, '序号', 4, false],
    [4, '单价', 1, true], [6, '故障', 1, true]]) {
    const position = place(row, word, n)
    position.character++
    const result = await query('completion', position)
    assert.equal(result.items.some(item => item.label === word), expected, scoped[row])
  }
  const call = '引 订单;\n整数 汇总(整数 单价) { 返回 计算总价(单价: 单价); }'
  send('textDocument/didChange', { textDocument: { ...localDoc, version: 2 }, contentChanges: [{ text: call }] })
  const row = call.split('\n')[1]
  const label = { line: 1, character: row.indexOf('单价:') }
  assert.equal((await query('definition', label)).uri, uri('订单.csay'))
  const named = await query('rename', label, { newName: '结算价' })
  assert.equal(named.documentChanges.length, 2)
  assert.deepEqual(named.documentChanges.find(c => c.textDocument.uri === localDoc.uri).edits.map(e => e.range.start), [label])
  const variable = await query('rename', { line: 1, character: row.lastIndexOf('单价') }, { newName: '原价' })
  assert.equal(variable.documentChanges.length, 1)
  assert.deepEqual(variable.documentChanges[0].edits.map(e => e.range.start.character), [row.indexOf('单价'), row.lastIndexOf('单价')])
  const members = [
    '类 商品 { 公开 整数 数量; 公开 整数 读取(整数 单价) => 自.数量 * 单价; }',
    '类 订单项 { 公开 整数 数量; 公开 商品 物品; 公开 整数 读取(整数 单价) => 自.数量 * 单价; }',
    '类 子单 : 订单项 { 公开 整数 读数() { 返回 基.数量; } }',
    '订单项 主单 = 新 订单项 { 数量 = 1 };',
    '商品 产品 = 新 商品 { 数量 = 4 };',
    '打印(主单.数量 + 产品.数量 + 主单.物品.数量);',
    '打印(主单.读取(单价: 1) + 产品.读取(单价: 2));',
    '子单 小单 = 新 子单();',
    '打印(小单.数量);',
  ]
  send('textDocument/didChange', { textDocument: { ...localDoc, version: 3 }, contentChanges: [{ text: members.join('\n') }] })
  for (const [line, word, rows] of [[5, '数量', [0, 0, 4, 5, 5]], [8, '数量', [1, 1, 2, 3, 5, 8]],
    [6, '读取', [0, 6]], [6, '单价', [0, 0, 6]]]) {
    const point = { line, character: members[line].lastIndexOf(word) }
    assert.equal((await query('definition', point)).range.start.line, rows[0])
    const changes = await query('rename', point, { newName: '新名字' })
    assert.deepEqual(changes.documentChanges[0].edits.map(e => e.range.start.line), rows)
  }
  const base = await query('completion', { line: 2, character: members[2].indexOf('基.数量') + 3 })
  assert.ok(base.items.some(item => item.label === '数量'))
  const shadow = '引 订单;\n整数 计算(整数 价格) { 返回 计算总价(价格); }'
  send('textDocument/didChange', { textDocument: { ...localDoc, version: 4 }, contentChanges: [{ text: shadow }] })
  await assert.rejects(query('rename', { line: 1, character: 10 }, { newName: '计算总价' }), /遮蔽/)
  send('textDocument/didClose', { textDocument: localDoc })
  const internal = '私有 整数 取号(整数 次数) { 返回 次数; }\n打印(取号(次数: 1));'
  const external = '引 店内;\n打印(取号(次数: 2));'
  write('店内.csay', internal)
  write('店外.csay', external)
  const inside = doc('店内.csay'), outside = doc('店外.csay')
  const position = { line: 1, character: 3 }
  open('店内.csay', internal)
  open('店外.csay', external)
  assert.equal(await request('textDocument/definition', { textDocument: outside, position }), null)
  assert.equal(await request('textDocument/definition', { textDocument: outside, position: { line: 1, character: 6 } }), null)
  for (const character of [3, 6]) {
    const target = { textDocument: inside, position: { line: 1, character } }
    const plan = await request('textDocument/rename', { ...target, newName: '店内编号' })
    assert.deepEqual(plan.documentChanges.map(item => item.textDocument.uri), [inside.uri])
    assert.equal(plan.documentChanges[0].edits.length, character === 3 ? 2 : 3)
  }
  // 两边的同名私有声明都处于编辑中，查找和改名只应落到当前文件。
  for (const [document, prefix] of [[inside, ''], [outside, '引 店内;\n']]) {
    const text = prefix + internal + '\n私有 类 签号 { 公开 整数 位置; }\n签号 单据 = 新 签号();'
    send('textDocument/didChange', { textDocument: { ...document, version: 2 }, contentChanges: [{ text }] })
  }
  for (const [document, offset] of [[inside, 0], [outside, 1]]) {
    for (const [line, character, count] of [[1, 3, 2], [3, 0, 3]]) {
      const target = { textDocument: document, position: { line: line + offset, character } }
      assert.equal((await request('textDocument/definition', target)).uri, document.uri)
      const refs = await request('textDocument/references', { ...target, context: { includeDeclaration: true } })
      assert.equal(refs.length, count)
      assert.ok(refs.every(r => r.uri === document.uri))
      const plan = await request('textDocument/rename', { ...target, newName: '新签号' })
      assert.deepEqual(plan.documentChanges.map(item => item.textDocument.uri), [document.uri])
      assert.equal(plan.documentChanges[0].edits.length, count)
    }
  }
  send('textDocument/didClose', { textDocument: inside })
  send('textDocument/didClose', { textDocument: outside })
  const publicFn = '公开 整数 编号(整数 数值) { 返回 数值; }'
  const mixed = ['引 公用;', '私有 整数 编号(整数 数值, 整数 倍率) { 返回 数值 * 倍率; }',
    '打印(编号(数值: 2));', '打印(编号(2, 3));'].join('\n')
  write('公用.csay', publicFn)
  write('混合.csay', mixed)
  const mixedDoc = doc('混合.csay')
  open('混合.csay', mixed)
  for (const [line, character, file] of [[2, 3, '公用.csay'], [2, 6, '公用.csay'], [3, 3, '混合.csay']]) {
    const target = { textDocument: mixedDoc, position: { line, character } }
    assert.equal((await request('textDocument/definition', target)).uri, uri(file))
    const plan = await request('textDocument/rename', { ...target, newName: '新编号' })
    const group = plan.documentChanges.find(item => item.textDocument.uri === mixedDoc.uri)
    assert.deepEqual(group.edits.map(e => e.range.start.line), line === 2 ? [2] : [1, 3])
  }
  const methods = ['引 公用;', '类 仓库 {', '  公开 整数 编号(整数 货架) => 货架;',
    '  公开 整数 编号(整数 货架, 整数 层) => 货架 + 层;', '  公开 整数 默认编号() => 编号(货架: 1);',
    '}', '仓库 仓 = 新 仓库();', '打印(仓.编号(2));', '打印(仓.编号(货架: 3, 层: 5));', '打印(编号(7));']
  send('textDocument/didChange', { textDocument: { ...mixedDoc, version: 2 }, contentChanges: [{ text: methods.join('\n') }] })
  for (const [line, word, expected] of [[7, '编号', [2, 4, 7]], [8, '编号', [3, 8]],
    [8, '货架', [3, 3, 8]], [4, '货架', [2, 2, 4]], [9, '编号', [9]]]) {
    const target = { textDocument: mixedDoc, position: { line, character: methods[line].lastIndexOf(word) } }
    const plan = await request('textDocument/rename', { ...target, newName: '新标记' })
    const group = plan.documentChanges.find(item => item.textDocument.uri === mixedDoc.uri)
    assert.deepEqual(group.edits.map(e => e.range.start.line), expected)
  }
  send('textDocument/didClose', { textDocument: mixedDoc })
  const overloadLibrary = [
    '/// 数值入口。', '公开 整数 选项(整数 值, 整数 次数 = 5) { 返回 值 * 次数; }',
    '/// 文字入口。', '公开 文本 选项(文本 值, 整数 次数 = 6) { 返回 值; }',
    '公开 类 操作 {', '  公开 整数 处理(整数 输入值) => 输入值;', '  公开 文本 处理(文本 输入值) => 输入值;',
    '  公开 静态 整数 加倍(整数 值) => 值 * 2;', '  公开 静态 文本 加倍(文本 值) => 值 + 值;', '}',
    '公开 类 盒<T> { 公开 T 当前; 公开 盒(T 项) { 当前 = 项; } 公开 T 读取(T 缺省) => 当前; }',
    '公开 T 回传<T>(T 数据) { 返回 数据; }',
  ].join('\r\n')
  const useLines = ['引 重载库;', '整数 数量 = 3;', '操作 算 = 新 操作();', '打印(选项(数量 + 1));',
    '打印(选项(次数: 3, 值: "a"));', '打印(算.处理(输入值: 选项(-3)));', '打印(算.处理(输入值: 选项("b")));',
    '打印(操作.加倍(值: 数量));', '打印(操作.加倍(值: "a"));', '打印(选项(值: 9));',
    '盒<整数> 盒子 = 新 盒<整数>(2);', '函数<整数, 文本> 回调 = (整数 号) => "ok";']
  const useDoc = doc('调用重载.csay')
  const usePath = join(root, '调用重载.csay')
  const useCode = useLines.join('\r\n')
  write('重载库.csay', overloadLibrary)
  write('调用重载.csay', useCode)
  const checkUse = () => assert.deepEqual(loadProgram(usePath).diags.filter(d => d.severity === 'error'), [])
  checkUse()
  open('调用重载.csay', useCode)
  const atCall = (line, word) => ({ textDocument: useDoc, position: { line, character: useLines[line].indexOf(word) } })
  for (const [line, word, target, uses] of [
    [3, '选项', 1, [3, 5, 9]], [4, '选项', 3, [4, 6]], [4, '值', 3, [4]], [9, '值', 1, [9]],
    [5, '处理', 5, [5]], [6, '输入值', 6, [6]], [7, '加倍', 7, [7]], [8, '值', 8, [8]],
  ]) {
    const at = atCall(line, word)
    const found = await request('textDocument/definition', at)
    assert.equal(found?.uri, uri('重载库.csay'), useLines[line])
    assert.equal(found.range.start.line, target)
    const edits = await request('textDocument/rename', { ...at, newName: '新名称' })
    const editedLines = edits.documentChanges.find(c => c.textDocument.uri === useDoc.uri).edits.map(e => e.range.start.line)
    assert.deepEqual(editedLines, uses)
    const refs = await request('textDocument/references', { ...at, context: { includeDeclaration: true } })
    assert.deepEqual(refs.filter(r => r.uri === useDoc.uri).map(r => r.range.start.line), uses)
  }
  assert.match((await request('textDocument/hover', atCall(4, '选项'))).contents.value, /文本 值.*文字入口/s)
  assert.ok(init.capabilities.signatureHelpProvider.triggerCharacters.includes('，'))
  let version = 1
  async function callHint(fragment) {
    const text = useCode + '\r\n' + fragment.replace('|', '')
    const before = text.slice(0, useCode.length + 2 + fragment.indexOf('|')).split(/\r?\n/)
    send('textDocument/didChange', { textDocument: { ...useDoc, version: ++version }, contentChanges: [{ text }] })
    return request('textDocument/signatureHelp', { textDocument: useDoc, position: { line: before.length - 1, character: before.at(-1).length } })
  }
  for (const [fragment, label, active] of [
    ['选项（|', '选项(整数 值', 0], ['选项（“a，）”，|）;', '选项(文本 值', 1],
    ['选项（“😀”，|', '选项(文本 值', 1], ['选项(“a”,|;', '选项(文本 值', 1],
    ['选项(次数: |, 值: "1");', '选项(文本 值', 1], ['选项（次数：3、|）；', '选项(整数 值', 0],
    ['选项(回传(“a”),\r\n /* , */ |);', '选项(文本 值', 1],
    ['打印($"结果 {选项（3，|4）}");', '选项(整数 值', 1], ['选项(回传(1|), 3);', '回传<整数>(整数 数据)：整数', 0],
    ['算.处理("a"|);', '操作.处理(文本 输入值)：文本', 0],
    ['新 盒<整数>(|);', '新 盒<整数>(整数 项)', 0], ['盒子.读取(|);', '盒.读取(整数 缺省)：整数', 0],
    ['类 货品 { 保护 货品(整数 编号) {} } 类 茶叶 : 货品 { 茶叶(整数 货号) : 基（|货号） {} }', '基(整数 编号)', 0],
    ['回调(|);', '回调(整数', 0], ['选项("a").切分(|);', '文本.切分(分隔符)：列表<文本>', 0],
    ['写文件("路径", |);', '写文件(路径, 内容)', 1], ['无 测试() { 选项(1,| }', '选项(整数 值', 1],
    ['等待 限时等待（延时（10），|', '限时等待(任务, 毫秒数, 可选取消源)', 1],
    ['等待 限时等待(让出(), 50, |);', '限时等待(任务, 毫秒数, 可选取消源)', 2],
    ['JSON取原文（“[]”，|）；', 'JSON取原文(文本, 路径)：文本', 1],
  ]) {
    const help = await callHint(fragment)
    const sig = help?.signatures[help.activeSignature]
    assert.ok(sig?.label.startsWith(label), fragment + ' ' + JSON.stringify(help))
    assert.equal(help.activeParameter, active, fragment)
    assert.equal(sig.activeParameter, active)
    if (label.startsWith('选项(文本')) {
      assert.equal(help.signatures.length, 2)
      assert.equal(sig.parameters[1].label, '整数 次数 = 6')
      assert.equal(sig.documentation, '文字入口。')
    }
  }
  for (const fragment of ['选项(1,3)|;', '// 选项(|', '打印("选项(|");', '未知(|);', '若 (|真) {}'])
    assert.equal(await callHint(fragment), null, fragment)
  for (const [fragment, label] of [
    ['自.按钮控件.绑定点击（|）', '按钮.绑定点击(点击事件 回调)：无'],
    ['找对象(|)', '找对象(文本 名称)：游戏对象'],
    ['找对象(“面板”).设为激活(|)', '游戏对象.设为激活(真假 值)：无'],
  ]) {
    const script = '公开 类 按钮计数 : MonoBehaviour { 公开 按钮 按钮控件; 公开 无 启动() { ' + fragment + '; } }'
    for (const source of [script, '命名空间 游戏 { 命名空间 界面 { ' + script + ' } }']) {
      const help = await callHint(source)
      assert.equal(help?.signatures[help.activeSignature].label, label)
    }
  }
  const mixedMethods = '类 货架 { 公开 无 买(整数 数量) {} 私有 无 买(文本 代号) {} 公开 静态 无 买(真假 拼团) {} } '
  {
    const model = ['命名空间 仓储 { 类 票号 {', '公开 票号(整数 编码) {}', '公开 票号(文本 编码) {}', '私有 票号(真假 编码) {}', '} }']
    const help = await callHint(model.join('\n') + '\n票号 丙 = 新 票号(编码: "茶"|);')
    assert.deepEqual(help.signatures.map(s => s.label), ['新 票号(整数 编码)', '新 票号(文本 编码)'])
    assert.equal(help.activeSignature, 1)
    const file = '票号使用.csay', textDocument = doc(file)
    const rows = ['引 票号定义;', '票号 甲 = 新 票号(编码: 1);', '仓储.票号 乙 = 新 仓储.票号(编码: "茶");',
      '类 流水号 : 票号 { 流水号(文本 名称) : 基(编码: 名称) {} }']
    write('票号定义.csay', model.join('\n'))
    open(file, rows.join('\r\n'))
    for (const [line, declaration, uses] of [[1, 1, [1]], [2, 2, [2, 3]], [3, 2, [2, 3]]]) {
      const at = { textDocument, position: { line, character: rows[line].indexOf('编码') } }
      const found = await request('textDocument/definition', at)
      assert.equal(found?.uri, uri('票号定义.csay'))
      assert.equal(found.range.start.line, declaration)
      const plan = await request('textDocument/rename', { ...at, newName: '新编码' })
      const edits = plan.documentChanges.find(c => c.textDocument.uri === textDocument.uri).edits
      assert.deepEqual(edits.map(e => e.range.start.line), uses)
    }
    send('textDocument/didClose', { textDocument })
  }
  {
    const file = '继承.csay', textDocument = doc(file)
    const rows = ['类 货品 { 保护 货品(整数 编号) {} }', '类 茶叶 : 货品 { 茶叶(整数 货号)',
      ' : 基（编号：货号） { 打印(货号); } }']
    open(file, rows.join('\r\n'))
    for (const [word, line, count] of [['编号', 0, 2], ['货号', 1, 3]]) {
      const at = { textDocument, position: { line: 2, character: rows[2].indexOf(word) } }
      const found = await request('textDocument/definition', at)
      assert.deepEqual(found?.range.start, { line, character: rows[line].indexOf(word) })
      const plan = await request('textDocument/rename', { ...at, newName: '新' + word })
      assert.equal(plan.documentChanges.find(c => c.textDocument.uri === textDocument.uri).edits.length, count)
    }
    send('textDocument/didClose', { textDocument })
  }
  for (const [call, labels] of [['货架.买(|);', ['货架.买(真假 拼团)：无']],
    ['货架 架 = 新 货架(); 架.买(|);', ['货架.买(整数 数量)：无']],
    ['货架 货架 = 新 货架(); 货架.买(|);', ['货架.买(整数 数量)：无']]]) {
    const help = await callHint(mixedMethods + call)
    assert.deepEqual(help?.signatures.map(sig => sig.label), labels, call)
  }
  const unityFile = '示例/Assets/商店.csay'
  {
    const file = '界面脚本.csay'
    const textDocument = doc(file)
    const code = '命名空间 游戏 { 公开 类 面板 : MonoBehaviour { 公开 按钮 确定; 启动() { 自.确定.绑定点击(() => { 打印("😀"); }); 找对象("商店").设为激活(真); } } }'
    open(file, code)
    for (const [word, label] of [['按钮', '类 按钮'], ['绑定点击', '方法 按钮.绑定点击(点击事件 回调)：无'],
      ['打印', '函数 打印(值…)'], ['找对象', '函数 找对象(文本 名称)：游戏对象'], ['设为激活', '方法 游戏对象.设为激活(真假 值)：无']]) {
      const at = { textDocument, position: { line: 0, character: code.indexOf(word) } }
      const hover = await request('textDocument/hover', at)
      assert.equal(hover?.contents.value.split('\n')[0], label, word)
      assert.equal(hover.range.end.character, code.indexOf(word) + word.length)
      assert.equal(await request('textDocument/definition', at), null)
      assert.equal(await request('textDocument/prepareRename', at), null)
    }
    const plain = '找对象("商店").设为激活(真);'
    send('textDocument/didChange', { textDocument: { ...textDocument, version: 2 }, contentChanges: [{ text: plain }] })
    assert.equal(await request('textDocument/hover', { textDocument, position: { line: 0, character: 0 } }), null)
    send('textDocument/didClose', { textDocument })
  }
  mkdirSync(join(root, '示例/Assets'), { recursive: true })
  mkdirSync(join(root, '示例/ProjectSettings'))
  write('示例/ProjectSettings/ProjectVersion.txt', 'm_EditorVersion: 6000.3.0f1')
  const aliases = name => write('示例/Assets/Csay中文别名.json', JSON.stringify({
    类型: [{ 名称: '商店接口', 'C#类型': 'Shop', 成员: [{ 名称: '订购', 'C#成员': 'Order', 类型: '无',
      说明: '提交订单。', 静态: true, 参数: [{ 名称: name, 类型: '整数' }] }] }],
  }))
  const order = '商店接口.订购(2);'
  open(unityFile, order)
  for (const name of ['数量', '购买数']) {
    aliases(name)
    const help = await request('textDocument/signatureHelp', { textDocument: doc(unityFile),
      position: { line: 0, character: order.indexOf('2') } })
    assert.equal(help?.signatures[0].label, '商店接口.订购(整数 ' + name + ')：无')
    assert.equal(help.signatures[0].documentation, '提交订单。')
    const hover = await request('textDocument/hover', { textDocument: doc(unityFile),
      position: { line: 0, character: order.indexOf('订购') } })
    assert.equal(hover?.contents.value, '方法 商店接口.订购(整数 ' + name + ')：无\n\n提交订单。')
  }
  send('textDocument/didClose', { textDocument: doc(unityFile) })
  send('textDocument/didClose', { textDocument: useDoc })
  assert.equal(renameSymbol(usePath, useCode.replaceAll('\r\n', '\n'), 4, 4, '计数选项', root).count, 4)
  checkUse()
  assert.ok(readFileSync(usePath, 'utf8').includes(useLines[4]))
  const ambiguous = '整数 选项(整数 值) { 返回 值; }\n整数 选项(文本 值) { 返回 1; }\n打印(选项(未知变量));'
  assert.throws(() => planRename(join(root, '同名.csay'), ambiguous, 1, 4, '新选项', root), /无法确定重载/)
  const tied = ambiguous.replace('整数 值', '长整数 值').replace('文本 值', '浮点数 值').replace('未知变量', '3')
  assert.throws(() => planRename(join(root, '同名.csay'), tied, 1, 4, '新选项', root), /无法确定重载/)
  console.log('按类型选择重载、调用签名、命名实参、未完成调用与歧义改名保护通过')
  const catalog = '公开 类 书籍 { 公开 文本 书名; 私有 整数 库存; }\n公开 列表<书籍> 取书() { 返回 新 列表<书籍>(); }'
  {
    const file = '馆藏.csay'
    const row = '打印("😀"); 打印(本.库存);'
    const source = catalog + '\r\n书籍 本 = 新 书籍();\r\n' + row
    const problem = nextDiagnostics(file, items => items.some(d => d.message.includes('不能访问私有字段')))
    open(file, source)
    const [issue] = (await problem).diagnostics
    assert.deepEqual(issue.range.start, { line: 3, character: row.indexOf('库存') })
    assert.deepEqual(issue.range.end, { line: 3, character: row.indexOf('库存') + 2 })
    const cleared = nextDiagnostics(file, clean)
    send('textDocument/didChange', { textDocument: { ...doc(file), version: 2 },
      contentChanges: [{ text: source.replace('私有 整数 库存', '公开 整数 库存') }] })
    assert.equal((await cleared).version, 2)
    send('textDocument/didClose', { textDocument: doc(file) })
  }
  const loopRows = [
    '引 书库;', '无 查阅(列表<书籍[]> 书架, 表<文本, 书籍> 目录, 表<文本, 书籍[]>[] 各馆) {',
    '  遍历 (行 在 书架) { 遍历 (本 在 行) { 打印(本.书名); } }',
    '  遍历（条目 对 在 目录．条目（））「 打印（对．值．书名）； 」',
    '  遍历 (本 在 取书().切片(0, 2)) 打印(本.书名);',
    '  遍历 (书架 在 书架[0]) { 打印(书架.书名); }',
    '  打印(各馆[0]["甲"][0].书名);',
    '  遍历 (本 在 各馆[0]["甲"]) 打印(本.书名);',
    '  遍历 (本 在 [新 书籍(), 新 书籍()]) 打印(本.书名);',
    '}',
  ]
  write('书库.csay', catalog)
  write('查阅.csay', loopRows.join('\r\n'))
  assert.deepEqual(loadProgram(join(root, '查阅.csay')).diags.filter(d => d.severity === 'error'), [])
  const reader = doc('查阅.csay')
  open('查阅.csay', loopRows.join('\r\n'))
  const point = (line, word) => ({ textDocument: reader, position: { line, character: loopRows[line].lastIndexOf(word) } })
  for (let i = 2; i < loopRows.length - 1; i++) {
    const at = point(i, '书名')
    assert.equal((await request('textDocument/definition', at))?.uri, uri('书库.csay'), loopRows[i])
    assert.deepEqual((await request('textDocument/completion', at)).items.map(x => x.label), ['书名'], loopRows[i])
    assert.match((await request('textDocument/hover', at)).contents.value, /书名：文本/)
  }
  for (const [line, word, type] of [[2,'本','书籍'], [3,'对','条目<文本, 书籍>'], [4,'本','书籍'], [5,'书架','书籍']]) {
    const hover = await request('textDocument/hover', point(line, word))
    assert.ok(hover?.contents.value.includes(word + '：' + type), hover?.contents.value)
  }
  const renamed = await request('textDocument/rename', { ...point(4, '书名'), newName: '标题' })
  assert.deepEqual(renamed.documentChanges.map(g => g.edits.length).sort((a, b) => a-b), [1, loopRows.length - 3])
  open('书库.csay', catalog.replace('书名', '标题'))
  assert.deepEqual((await request('textDocument/completion', point(4, '书名'))).items.map(x => x.label), ['标题'])
  for (const file of ['查阅.csay', '书库.csay']) send('textDocument/didClose', { textDocument: doc(file) })
  console.log('隐式遍历变量、条目、嵌套容器与跨文件重命名通过')
  const scanText = '文本 正文 = "甲😀乙"; 遍历 (字 在 正文) { 打印(字.长度); }'
  open('逐字.csay', scanText)
  const atText = word => ({ textDocument: doc('逐字.csay'), position: { line: 0, character: scanText.lastIndexOf(word) } })
  assert.match((await request('textDocument/hover', atText('字'))).contents.value, /字：文本/)
  assert.ok((await request('textDocument/completion', atText('长度'))).items.some(x => x.label === '长度'))
  send('textDocument/didClose', { textDocument: doc('逐字.csay') })
  const models = ['公开 类 商品 { 公开 文本 名称; 私有 文本 成本; }',
    '公开 类 标签 { 公开 文本 名称; }', '公开 类 容器<T> { 公开 T 内容; 公开 T 取出() => 内容; }',
    '/// 读取商品资料。', '公开 商品 取商品() { 返回 新 商品(); }', '公开 T 原样<T>(T 数据) { 返回 数据; }',
    '公开 异步 商品 取异步() { 返回 新 商品(); }',
    '公开 类 货箱<T> { 公开 T 商品项; 公开 货箱(T 项) { 商品项 = 项; } }'].join('\r\n')
  const expressions = ['商品组【０】', '货架[0]', '编号[“A]”]', '包.内容', '包.取出（）', '取商品()',
    '原样(货架[0])', '原样(数据: 商品组[0])', '原样<商品>(商品组[0])', '新 货箱(商品组[0]).商品项',
    '箱.商品项', '(等待 取异步())', '(等待 限时等待(取异步(), 25))',
    '(等待 限时等待(全部完成([取异步()]), 50))[0]', '(等待 (等待 任一完成([取异步()])))', '单']
  const rows = ['引 模型;', '异步 无 查询(商品[] 商品组, 列表<商品> 货架, 表<文本, 商品> 编号, 容器<商品> 包, 标签 单){ 货箱 箱 = 新 货箱(商品组[0]);',
    ...expressions.map(x => '打印(' + x + '．名称);'), '}']
  write('模型.csay', models)
  write('查询.csay', rows.join('\r\n'))
  const validateQuery = () => assert.deepEqual(loadProgram(join(root, '查询.csay')).diags.filter(d => d.severity === 'error'), [])
  validateQuery()
  const consumer = doc('查询.csay')
  open('查询.csay', rows.join('\r\n'))
  const memberPos = (line, length = 0) => ({ line, character: rows[line].indexOf('名称') + length })
  const memberHints = async (line, length) => (await request('textDocument/completion',
    { textDocument: consumer, position: memberPos(line, length) })).items
  for (let line = 2; line < rows.length - 1; line++) {
    const result = await request('textDocument/definition', { textDocument: consumer, position: memberPos(line) })
    assert.equal(result?.uri, uri('模型.csay'), rows[line])
    assert.equal(result.range.start.line, line === rows.length - 2 ? 1 : 0)
    for (const length of [0, 1, 2]) {
      const list = await memberHints(line, length)
      assert.deepEqual(list.map(item => item.label), ['名称'], rows[line])
      assert.deepEqual(list[0].textEdit.range, { start: memberPos(line), end: memberPos(line, 2) })
    }
  }
  const hoverAt = (line, word) => request('textDocument/hover', { textDocument: consumer,
    position: { line, character: rows[line].indexOf(word) + 1 } })
  for (const [line, word, expected] of [[2, '名称', '字段 商品.名称：文本'], [6, '取出', '方法 容器.取出()：商品'],
    [7, '取商品', '函数 取商品()：商品'], [8, '原样', '函数 原样<商品>(商品 数据)：商品'],
    [9, '数据', '参数 原样.数据：商品'], [12, '箱', '变量 箱：货箱<商品>'], [13, '取异步', '函数 取异步()：任务<商品>']]) {
    const hover = await hoverAt(line, word)
    assert.equal(hover.contents.kind, 'plaintext')
    assert.equal(hover.contents.value.split('\n')[0], expected)
    assert.deepEqual(hover.range.start, { line, character: rows[line].indexOf(word) })
    assert.equal(hover.range.end.character, rows[line].indexOf(word) + word.length)
    if (word === '取商品') assert.match(hover.contents.value, /读取商品资料。.*模型\.csay · 第 5 行/s)
  }
  assert.equal(await hoverAt(4, 'A'), null)
  const calls = ['引 模型;', '文本 名 = "示例";', '打印(名.切分("A"));', '打印(原样(42));', '打印(原样(3.5));',
    '无 转换(列表<商品> 货架) { 打印(货架.映射<文本>((商品 项) => 项.名称)); }']
  open('调用.csay', calls.join('\n'))
  for (const [line, word, expected] of [[2, '切分', '文本.切分(分隔符)：列表<文本>'],
    [3, '原样', '函数 原样<整数>(整数 数据)：整数'], [4, '原样', '函数 原样<长小数>(长小数 数据)：长小数'],
    [5, '映射', '列表.映射(转换)：列表<文本>']]) {
    const hover = await request('textDocument/hover', { textDocument: doc('调用.csay'),
      position: { line, character: calls[line].indexOf(word) } })
    assert.equal(hover?.contents.value.split('\n')[0], expected)
  }
  send('textDocument/didClose', { textDocument: doc('调用.csay') })
  const chainTarget = { textDocument: consumer, position: memberPos(4) }
  const chainEdits = await request('textDocument/rename', { ...chainTarget, newName: '品名' })
  assert.deepEqual(chainEdits.documentChanges.map(g => g.edits.length).sort((a, b) => a - b), [1, expressions.length - 1])
  assert.equal((await request('textDocument/references', { ...chainTarget, context: { includeDeclaration: true } })).length, expressions.length)
  open('模型.csay', models.replace('文本 名称', '文本 新名'))
  assert.deepEqual((await memberHints(6, 0)).map(item => item.label), ['新名'])
  assert.equal(await request('textDocument/definition', chainTarget), null)
  assert.equal(await request('textDocument/hover', chainTarget), null)
  send('textDocument/didClose', { textDocument: doc('模型.csay') })
  assert.deepEqual((await memberHints(6, 0)).map(item => item.label), ['名称'])
  unlinkSync(join(root, '模型.csay'))
  assert.deepEqual(await memberHints(6, 0), [])
  assert.equal(await request('textDocument/definition', chainTarget), null)
  write('模型.csay', models)
  const chains = [
    ['包.取出().名称.', '去除空白', '文本'], ['商品组．', '长度', '整数'], ['编号.', '取值', '商品'],
    ['编号.取值(“甲”, 新 商品()).', '名称', '文本'], ['编号.条目()[0].值.', '名称', '文本'],
    ['货架.切片(0,1)[0].', '名称', '文本'], ['货架.映射<商品>((商品 值) => 值)[0].', '名称', '文本'],
    ['包.内容.名', '名称', '文本'], ['包.内容.ming', '名称', '文本'],
    ['JSON解析("[]").', '取值', '文本'], ['JSON取原文("[1]", "[0]").', '长度', '整数'],
    ['输入().', '长度', '整数'], ['询问("姓名").', '去除空白', '文本'],
    ['命令行参数().', '数量', '整数'], ['命令行参数()[0].', '去除空白', '文本'],
    ['正则分割(输入(), ",")[0].', '长度', '整数'], ['读文件("订单.txt").', '转大写', '文本'],
  ]
  for (const [i, [tail, label, expected]] of chains.entries()) {
    const line = '打印(' + tail
    send('textDocument/didChange', { textDocument: { ...consumer, version: i + 2 },
      contentChanges: [{ text: rows.slice(0, 2).concat(line).join('\r\n') }] })
    const result = await request('textDocument/completion', { textDocument: consumer, position: { line: 2, character: line.length } })
    const item = result.items.find(x => x.label === label)
    assert.ok(item?.detail.includes('：' + expected), line + ' ' + item?.detail)
    assert.ok(!result.items.some(x => x.label === '成本' || x.label === '打印'))
  }
  for (const [i, [input, word]] of [['qie', '且'], ['huo', '或']].entries()) {
    const line = '若（数量 ＞ ０ ' + input
    send('textDocument/didChange', { textDocument: { ...consumer, version: chains.length + i + 2 },
      contentChanges: [{ text: line }] })
    const result = await request('textDocument/completion', { textDocument: consumer, position: { line: 0, character: line.length } })
    const operator = result.items.find(x => x.label === word)
    assert.equal(operator?.kind, 14)
    assert.equal(operator.textEdit.newText, word + ' ')
  }
  send('textDocument/didClose', { textDocument: consumer })
  const input = join(root, '查询.csay')
  assert.equal(renameSymbol(input, rows.join('\n'), 5, memberPos(4).character + 1, '品名', root).count, expressions.length)
  validateQuery()
  assert.equal(readFileSync(input, 'utf8').split('名称').length, 2)
  console.log('数组、列表、表、泛型和函数调用的跨文件补全、悬浮、定位、引用、改名与重查通过')
  console.log('语言服务协议、词法作用域、命名参数、未保存符号、跨文件引用与改名、磁盘变化通过')

  const typeLibrary = [
    '公开 类 包裹 { 公开 包裹() {} 公开 静态 整数 数量() => 9; }',
    '公开 类 标签纸 { 公开 整数 包裹 = 1; }',
    '命名空间 北区 { 公开 类 订单 { 公开 整数 北件; 公开 整数 编号; 公开 静态 整数 计价(整数 北价) => 北价; } }',
    '命名空间 南区 { 公开 类 订单 { 公开 整数 南件; 公开 整数 编号; 公开 静态 整数 计价(整数 南价) => 南价; } }',
  ]
  const typeUse = [
    '引 分区;',
    '打印("🎁"); 包裹 货物 = 新 包裹();',
    '标签纸 标签一 = 新 标签纸();',
    '打印(标签一.包裹);',
    '打印(包裹.数量());',
    '整数 取数(整数 包裹) { 返回 包裹; }',
    '打印(取数(包裹: 1));',
    '包裹 复制<包裹>(包裹 原件) => 原件;',
    '北区.订单 甲 = 新 北区.订单();',
    '南区．订单 乙 = 新 南区．订单();',
    '打印(甲.编号 + 乙.编号);',
    '打印(南区.订单.计价(3));',
    '列表<包裹> 货架 = 新 列表<包裹>();',
    '包裹 取件<类别>(类别 数据, 包裹 物品) { 返回 物品; }',
    '任意 包装 = 乙;',
    '若 (包装 是 南区.订单 当前) { 打印(当前.编号); }',
    '若 (包装 是 列表<南区.订单> 货品) { 打印(货品[0].编号); }',
    '打印(包装 是 表<文本, 南区.订单[]>);',
  ]
  const typeDoc = doc('分区使用.csay')
  write('分区.csay', typeLibrary.join('\r\n'))
  write('分区使用.csay', typeUse.join('\r\n'))
  const validTypes = () => assert.deepEqual(loadProgram(join(root, '分区使用.csay')).diags.filter(d => d.severity === 'error'), [])
  validTypes()
  open('分区使用.csay', typeUse.join('\r\n'))
  const atType = (line, word, offset = 0) => ({ textDocument: typeDoc,
    position: { line, character: typeUse[line].indexOf(word) + offset } })
  const typeLabels = async (line, word, offset) => (await request('textDocument/completion', atType(line, word, offset))).items.map(i => i.label)
  assert.deepEqual(await typeLabels(10, '编号'), ['北件', '编号'].sort((a,b) => a.localeCompare(b, 'zh')))
  assert.deepEqual(await typeLabels(10, '乙.编号', 2), ['编号', '南件'])
  assert.deepEqual(await typeLabels(11, '订单'), ['订单'])
  assert.deepEqual(await typeLabels(11, '计价'), ['计价'])
  assert.match((await request('textDocument/signatureHelp', atType(11, '3'))).signatures[0].label, /南价/)
  assert.match((await request('textDocument/hover', atType(7, '包裹'))).contents.value, /类型参数 包裹/)
  await assert.rejects(request('textDocument/rename', { ...atType(1, '包裹'), newName: '类别' }), /遮蔽/)
  await assert.rejects(request('textDocument/rename', { ...atType(13, '类别'), newName: '包裹' }), /遮蔽/)
  for (const [line, word, offset, declaration, localLines, libraryLines] of [
    [1, '包裹', 0, 0, [1, 1, 4, 12, 12, 13, 13], [0, 0]],
    [3, '包裹', 0, 1, [3], [1]],
    [6, '包裹', 0, 5, [5, 5, 6], []],
    [7, '包裹', 0, 7, [7, 7, 7], []],
    [8, '订单', 0, 2, [8, 8], [2]],
    [9, '订单', 0, 3, [9, 9, 11, 15, 16, 17], [3]],
    [15, '订单', 0, 3, [9, 9, 11, 15, 16, 17], [3]],
    [17, '订单', 0, 3, [9, 9, 11, 15, 16, 17], [3]],
    [10, '乙.编号', 2, 3, [10, 15, 16], [3]],
  ]) {
    const point = atType(line, word, offset)
    const location = await request('textDocument/definition', point)
    assert.equal(location?.range.start.line, declaration, typeUse[line])
    assert.equal(location.uri, libraryLines.length ? uri('分区.csay') : typeDoc.uri)
    const uses = await request('textDocument/references', { ...point, context: { includeDeclaration: true } })
    const plan = await request('textDocument/rename', { ...point, newName: '新记号' })
    for (const [file, wanted] of [[typeDoc.uri, localLines], [uri('分区.csay'), libraryLines]]) {
      const edits = plan.documentChanges.find(c => c.textDocument.uri === file)?.edits ?? []
      assert.deepEqual(edits.map(edit => edit.range.start.line), wanted, typeUse[line])
      assert.deepEqual(uses.filter(use => use.uri === file).map(use => use.range), edits.map(edit => edit.range))
    }
  }
  send('textDocument/didClose', { textDocument: typeDoc })
  const typeEntry = join(root, '分区使用.csay')
  const renameType = (line, name, next) => renameSymbol(typeEntry, readFileSync(typeEntry, 'utf8'),
    line + 1, typeUse[line].indexOf(name) + 1, next, root)
  assert.equal(renameType(1, '包裹', '收货记录').count, 9)
  assert.equal(renameType(9, '订单', '南单').count, 7)
  assert.equal(renameType(7, '包裹', '资料').count, 3)
  validTypes()
  const actualTypes = readFileSync(typeEntry, 'utf8').split('\r\n')
  for (const line of [2, 3, 5, 6, 8, 10]) assert.equal(actualTypes[line], typeUse[line])
  assert.equal(actualTypes[7], typeUse[7].replaceAll('包裹', '资料'))
  assert.equal(actualTypes[9], typeUse[9].replaceAll('订单', '南单'))
  const namedTypes = '命名空间 甲区 { 类 货单 {} }\n命名空间 乙区 { 类 订单 {} }\n'
  const changeType = statement => planRename(join(root, '同名.csay'), namedTypes + statement,
    1, namedTypes.indexOf('货单') + 1, '订单')
  assert.throws(() => changeType('货单 甲 = 新 货单();'), /完整类型名/)
  assert.throws(() => changeType('订单 乙 = 新 订单();'), /完整类型名/)
  assert.equal(changeType('甲区.货单 甲 = 新 甲区.货单(); 乙区.订单 乙 = 新 乙区.订单();').count, 3)
  const repeated = '引 订单库;\n' + '打印(取单().编号);\n'.repeat(70)
  for (const owner of ['甲类', '乙类', '甲类']) {
    const buffer = '公开 类 甲类 { 公开 整数 编号; }\n公开 类 乙类 { 公开 整数 编号; }\n' +
      '公开 ' + owner + ' 取单() { 返回 新 ' + owner + '(); }'
    const refs = findReferences(join(root, '重复读取.csay'), repeated, 2, 9, undefined, {
      sourceOverride: file => file === join(root, '订单库.csay') ? buffer : undefined,
    })
    assert.equal(refs.definition.container, owner)
    assert.equal(refs.total, 71)
    assert.equal(refs.refs.find(r => r.definition).line, owner === '甲类' ? 1 : 2)
  }
  console.log('类型、构造器、泛型形参和命名空间的补全、定位、改名及重查通过')

  {
    const files = {
      '价格约定.csay': ['公开 接口 有价格 { 整数 算价(整数 件); }'],
      '基础价.csay': [
        '公开 类 基础价 {',
        '    公开 虚拟 整数 算价(整数 件) => 件;',
        '    公开 整数 算价(文本 名) => 1;',
        '}',
        '整数 原价(基础价 甲) => 甲.算价(2) + 甲.算价("茶");',
      ],
      '中间价.csay': ['引 基础价;', '引 价格约定;', '公开 类 中间价 : 基础价, 有价格 {}'],
      '活动价.csay': ['引 中间价;', '公开 类 活动价 : 中间价 {',
        '    公开 覆盖 整数 算价(整数 件) => 基.算价(件) + 1;', '    公开 整数 折后 = 2;', '}'],
      '另一价.csay': ['引 价格约定;', '公开 类 单价 : 有价格 { 公开 整数 算价(整数 个数) => 个数; }'],
      '询价.csay': ['引 活动价;', '引 另一价;', '类 无关价 { 公开 整数 算价(整数 件) => 件; }',
        '整数 询价(有价格 甲, 活动价 乙, 单价 丙, 无关价 丁, 中间价 戊) {',
        '    返回 甲.算价(1) + 乙.算价(2) + 丙.算价(3) + 丁.算价(4) + 戊.算价(5);', '}'],
    }
    for (const [file, lines] of Object.entries(files)) write(file, lines.join('\n'))
    const valid = () => assert.deepEqual(loadProgram(join(root, '询价.csay')).diags.filter(d => d.severity === 'error'), [])
    valid()
    const point = (file, line) => ({ textDocument: doc(file), position: { line, character: files[file][line].indexOf('算价') } })
    const expected = { '价格约定.csay': 1, '基础价.csay': 2, '活动价.csay': 2, '另一价.csay': 1, '询价.csay': 4 }
    const at = point('另一价.csay', 1)
    const refs = await request('textDocument/references', { ...at, context: { includeDeclaration: false } })
    assert.equal(refs.length, 6)
    const inherited = { textDocument: doc('询价.csay'), position: { line: 4, character: files['询价.csay'][4].lastIndexOf('算价') } }
    assert.equal((await request('textDocument/definition', inherited))?.uri, uri('基础价.csay'))
    for (const cursor of [at, point('活动价.csay', 2), point('基础价.csay', 1), point('询价.csay', 4)]) {
      assert.equal((await request('textDocument/prepareRename', cursor))?.placeholder, '算价')
      const edit = await request('textDocument/rename', { ...cursor, newName: '求价' })
      assert.deepEqual(Object.fromEntries(edit.documentChanges.map(g => [fileURLToPath(g.textDocument.uri).slice(root.length + 1), g.edits.length])), expected)
    }
    await assert.rejects(request('textDocument/rename', { ...at, newName: '折后' }), /折后/)
    open('另一价.csay', files['另一价.csay'].join('\n').replace(' : 有价格', ''))
    const detached = await request('textDocument/references', { ...at, context: { includeDeclaration: true } })
    assert.equal(detached.length, 2)
    send('textDocument/didClose', { textDocument: at.textDocument })
    const edit = await request('textDocument/rename', { ...at, newName: '求价' })
    for (const group of edit.documentChanges) {
      const file = fileURLToPath(group.textDocument.uri)
      const lines = readFileSync(file, 'utf8').split('\n')
      for (const { range: { start, end }, newText } of group.edits.reverse()) {
        const row = lines[start.line]
        assert.equal(row.slice(start.character, end.character), '算价')
        lines[start.line] = row.slice(0, start.character) + newText + row.slice(end.character)
      }
      writeFileSync(file, lines.join('\n'))
    }
    assert.match(readFileSync(join(root, '基础价.csay'), 'utf8'), /甲\.求价\(2\) \+ 甲\.算价\("茶"\)/)
    assert.match(readFileSync(join(root, '询价.csay'), 'utf8'), /丁\.算价\(4\)/)
    valid()
    const path = join(root, '活动价.csay')
    const updated = readFileSync(path, 'utf8')
    const fromEditor = renameSymbol(path, updated, 3, updated.split('\n')[2].indexOf('求价') + 1, '计算价格', root)
    assert.equal(fromEditor.count, 10)
    assert.match(readFileSync(join(root, '询价.csay'), 'utf8'), /丁\.算价\(4\) \+ 戊\.计算价格\(5\)/)
    assert.match(readFileSync(path, 'utf8'), /基\.计算价格\(件\)/)
    valid()
    console.log('跨文件接口、继承实现、覆盖方法、重载隔离、未保存基类变化和改名后重查通过')
  }
  {
    const file = '泛型查询.csay'
    const lines = [
      '接口 检索<T> { 整数 查找(T 条件); }',
      '接口 数字检索 : 检索<整数> {}',
      '接口 文字检索 : 检索<文本> {}',
      '接口 联合检索 : 数字检索, 文字检索 {}',
      '类 目录 : 联合检索 {',
      '    公开 整数 查找(整数 编号) => 编号;',
      '    公开 整数 查找(文本 品名) => 1;',
      '    公开 整数 查找(真假 全部) => 2;',
      '}',
      '整数 查看(联合检索 甲, 目录 乙) => 甲.查找(1) + 甲.查找("茶") + 乙.查找(2) + 乙.查找("水") + 乙.查找(真);',
    ]
    write(file, lines.join('\n'))
    const valid = () => assert.deepEqual(loadProgram(join(root, file)).diags.filter(d => d.severity === 'error'), [])
    valid()
    for (const line of [0, 5, 6, 9]) {
      const at = { textDocument: doc(file), position: { line, character: lines[line].indexOf('查找') } }
      const edit = await request('textDocument/rename', { ...at, newName: '搜索' })
      assert.equal(edit.documentChanges.length, 1)
      assert.deepEqual(edit.documentChanges[0].edits.map(e => e.range.start.line).sort(), [0, 5, 6, 9, 9, 9, 9])
    }
    const path = join(root, file)
    assert.equal(renameSymbol(path, lines.join('\n'), 7, lines[6].indexOf('查找') + 1, '搜索', root).count, 7)
    assert.match(readFileSync(path, 'utf8'), /乙\.搜索\("水"\) \+ 乙\.查找\(真\)/)
    valid()
    console.log('同一泛型接口的多组实参、实现方法和调用同步改名通过')
  }
  {
    const preview = code => planRename(join(root, '成员预览.csay'), code, 1, code.indexOf('售价') + 1, '货价')
    assert.equal(preview('接口 资料<T> { T 售价 { 取; } } 类 店铺 : 资料<整数> { 公开 整数 售价 => 3; } ' +
      '整数 读(店铺 甲, 资料<整数> 乙) => 甲.售价 + 乙.售价;').count, 4)
    assert.equal(preview('接口 资料 { 整数 售价(); } 类 商店 : 资料 { 公开 整数 售价() => 1; } ' +
      '类 店铺 : 商店 { 公开 整数 售价() => 2; }').count, 2)
    assert.throws(() => preview('类 甲 { 公开 整数 货价; } 类 乙 : 甲 { 公开 整数 售价; }'), /已有同名成员/)
    assert.throws(() => preview('整数 货价() => 9; 类 甲 { 公开 整数 售价() => 1; 公开 整数 读() => 货价(); }'), /遮蔽/)
    assert.throws(() => preview('类 甲 : 未知类 { 公开 覆盖 整数 售价() => 1; }'), /基类方法/)
    assert.throws(() => preview('接口 契约 { 整数 售价(); } 类 甲 : 契约 { 公开 整数 售价() => 1; 公开 整数 售价() => 2; }'), /多个实现/)
  }
  if (process.argv.includes('--bench')) {
    for (let n = 0; n < 500; n++) {
      write('商品' + n + '.csay', Array.from({ length: 20 }, (_, i) =>
        `公开 整数 查询价格${20*n+i}() { 返回 ${n}; }`).join('\n'))
    }
    watched('商品0.csay', 1)
    const initial = performance.now()
    assert.equal((await symbols('查询价格9999'))[0]?.name, '查询价格9999')
    console.log('首次查找含目录与源码读取', (performance.now() - initial).toFixed(2), 'ms')
    const indexing = performance.now()
    assert.equal((await symbols('cxjg')).length, 200)
    console.log('一万符号首次拼音查找含候选筛选与解析', (performance.now() - indexing).toFixed(2), 'ms')
    async function bench(name, run) {
      const times = []
      for (let i = 0; i < 36; i++) {
        const start = performance.now()
        await run(i)
        if (i >= 5) times.push(performance.now() - start)
      }
      times.sort((a,b) => a-b)
      console.log(name, '中位数', times[15].toFixed(3), 'ms，P95', times[29].toFixed(3), 'ms')
      return times[15]
    }
    await bench('一万符号拼音宽泛查询', async () => assert.equal((await symbols('cxjg')).length, 200))
    await bench('一万符号中文搜索', async i => assert.equal((await symbols('查询价格' + (9900+i)))[0].name, '查询价格' + (9900+i)))
    await bench('一万符号拼音搜索', async i => assert.equal((await symbols('cxjg' + (9900+i)))[0].name, '查询价格' + (9900+i)))
    await bench('一万符号混输搜索', async i => assert.equal((await symbols('查x价g' + (9900+i)))[0].name, '查询价格' + (9900+i)))
    const args = [join(root, '主.csay'), main, 2, 5, root]
    assert.deepEqual(workspaceReferences(...args), findReferences(...args))
    const scan = await bench('逐文件查引用（进程内）', () => assert.equal(findReferences(...args).total, 2))
    const indexed = await bench('重复索引查引用（进程内）', () => assert.equal(workspaceReferences(...args).total, 2))
    console.log('同一符号重复查引用中位数比值', (scan / indexed).toFixed(2))
    await bench('索引查引用（含协议）', async () => assert.equal((await refs()).length, 2))
    await bench('500 个文件中移动单个依赖（含协议）', async i => {
      const newUri = uri('改名' + i + '.csay')
      const edits = await request('workspace/willRenameFiles', { files: [{ oldUri: uri('订单.csay'), newUri }] })
      const change = edits.documentChanges.find(group => group.textDocument.uri === uri('主.csay'))
      assert.equal(change.edits[0].newText, '"改名' + i + '.csay"')
    })
    await bench('中文补全（含协议）', async () => {
      const result = await request('textDocument/completion', { ...at, position: { line: 1, character: 5 } })
      assert.ok(result.items.some(item => item.label === '计算总价'))
    })
    const functions = Array.from({ length: 800 }, (_, i) => '整数 处理' + i + '(整数 值){ 返回 值+1; }')
    const many = functions.join('\n')
    const local = i => [join(root, '大文件.csay'), many, 701 + i, functions[700+i].lastIndexOf('值') + 1]
    await bench('800 个同名参数定位（进程内）', i => assert.equal(findDefinition(...local(i)).definition.line, 701 + i))
    await bench('800 个同名参数引用（进程内）', i => assert.equal(findReferences(...local(i)).total, 2))
    await bench('800 个同名参数改名（进程内）', i => assert.equal(planRename(...local(i), '新值').count, 2))
    const branches = Array.from({ length: 800 }, (_, n) => `命名空间 分店${n} { 公开 类 订单 { 公开 整数 编号; } }`)
    const usages = branches.map((_, n) => `分店${n}.订单 单${n} = 新 分店${n}.订单(); 打印(单${n}.编号);`)
    const orders = ['引 分店配置;', ...branches, ...usages].join('\n')
    const orderFile = join(root, '同名类.csay')
    for (const word of ['订单', '编号']) {
      for (const change of [true, false]) {
        await bench(`800 个命名空间改名「${word}」（${change ? '依赖变化' : '复用绑定'}，进程内）`, i => {
          const row = branches.length + i + 2
          const override = path => path.endsWith('分店配置.csay') ? `整数 配置号 = ${change ? i : 0};` : undefined
          const plan = planRename(orderFile, orders, row, usages[i].indexOf(word) + 1, '新名字', undefined, override)
          assert.deepEqual(plan.groups.get(orderFile).refs.map(r => r.line), word === '订单' ? [i + 2, row, row] : [i + 2, row])
        })
      }
    }
    const prefix = '整数 计算(整数 单价) { 返回 '
    const position = length => ({ line: 800, character: prefix.length + length })
    let length = 1
    open('大文件.csay', functions.join('\n') + '\n' + prefix + '单; }')
    await bench('800 函数局部引用高亮（含协议）', async i => {
      const line = 700 + i
      const items = await request('textDocument/documentHighlight', { textDocument: doc('大文件.csay'),
        position: { line, character: functions[line].lastIndexOf('值') } })
      assert.deepEqual(items.map(h => [h.range.start.line, h.kind]), [[line, 3], [line, 2]])
    })
    await bench('800 函数局部参数悬浮（含协议）', async i => {
      const line = 700 + i
      const hover = await request('textDocument/hover', { textDocument: doc('大文件.csay'),
        position: { line, character: functions[line].lastIndexOf('值') } })
      assert.equal(hover.contents.value.split('\n')[0], '参数 处理' + line + '.值：整数')
    })
    await bench('800 函数连续补全（含协议）', async i => {
      const word = ['单', '单价', 'dan', 'dj'][i % 4]
      const range = { start: position(0), end: position(length) }
      send('textDocument/didChange', { textDocument: { ...doc('大文件.csay'), version: i + 2 },
        contentChanges: [{ range, text: word }] })
      length = word.length
      const result = await request('textDocument/completion', { textDocument: doc('大文件.csay'), position: position(length) })
      const item = result.items.find(item => item.label === '单价')
      assert.deepEqual(item?.textEdit.range, { start: position(0), end: position(length) })
    })
    const calls = Array.from({ length: 36 }, (_, i) => '打印(处理' + (700 + i) + '(1));')
    send('textDocument/didChange', { textDocument: { ...doc('大文件.csay'), version: 50 },
      contentChanges: [{ text: many + '\n' + calls.join('\n') }] })
    await bench('800 函数参数提示（含协议）', async i => {
      const help = await request('textDocument/signatureHelp', { textDocument: doc('大文件.csay'),
        position: { line: 800 + i, character: calls[i].lastIndexOf('1') } })
      assert.equal(help.signatures[help.activeSignature].label, '处理' + (700 + i) + '(整数 值)：整数')
      assert.equal(help.activeParameter, 0)
    })
    let version = 50
    const mixed = ['completion', 'documentHighlight', 'signatureHelp', 'documentSymbol']
    for (const [eol, methods] of [['混合换行', ['signatureHelp']], ['混合换行', ['completion']],
      ['混合换行', ['documentHighlight']], ['混合换行', mixed], ['CRLF', mixed]]) {
      let lastLine = '整数 结算(整数 份数){ 返回 处理1(份数); }'
      const head = eol === 'CRLF' ? functions.join('\r\n') : many
      send('textDocument/didChange', { textDocument: { ...doc('大文件.csay'), version: ++version },
        contentChanges: [{ text: head + '\r\n' + lastLine }] })
      await bench('800 函数连续修改后 ' + methods.join(' + ') + '（含协议，' + eol + '）', async i => {
        const name = '订单实付金额' + version
        const next = '整数 结算(整数 份数){ 整数 ' + name + ' = 处理1(份数+' + i + '); 返回 ' + name + '; }'
        const range = { start: { line: 800, character: 0 }, end: { line: 800, character: lastLine.length } }
        send('textDocument/didChange', { textDocument: { ...doc('大文件.csay'), version: ++version },
          contentChanges: [{ range, text: next }] })
        lastLine = next
        for (const method of methods) {
          const character = method === 'signatureHelp' ? next.lastIndexOf(')') : next.lastIndexOf(name) + name.length
          const params = { textDocument: doc('大文件.csay') }
          if (method !== 'documentSymbol') params.position = { line: 800, character }
          const response = await request('textDocument/' + method, params)
          if (method === 'signatureHelp') assert.equal(response.signatures[0].label, '处理1(整数 值)：整数')
          else if (method === 'completion') assert.equal(response.items[0].label, name)
          else if (method === 'documentSymbol') {
            assert.equal(response.length, 801)
            assert.equal(response.at(-1).name, '结算')
            assert.equal(response.at(-1).location.range.start.line, 800)
          } else assert.deepEqual(response.map(item => [item.range.start.character, item.kind]), [[next.indexOf(name), 3], [next.lastIndexOf(name), 2]])
        }
      })
    }
    // 使用真实大纲，计时只含编码和交给 Writable，逐字节检查放在计时之外。
    const data = await request('textDocument/documentSymbol', { textDocument: doc('大文件.csay') })
    const prepared = framing.prepareResult(data)
    const chunks = []
    const sink = new Writable({ write(bytes, encoding, done) { chunks.push(bytes); done() } })
    const frame = (id, result) => {
      chunks.length = 0
      framing.sendMessage(sink, { id, result })
    }
    for (const id of [9, 1000, '单号"😀\n']) {
      frame(id, data)
      const expected = Buffer.concat(chunks)
      frame(id, prepared)
      assert.deepEqual(Buffer.concat(chunks), expected)
    }
    await bench('801 条大纲重复编码（进程内）', i => frame(i, data))
    await bench('801 条大纲复用编码（进程内）', i => frame(i, prepared))
    sink.end()
  }
  // 将按需解析的磁盘搜索和全量解析的缓冲区搜索逐项比对，包括达到上限后的优先级。
  const searchRoot = join(root, '查找候选')
  mkdirSync(searchRoot)
  const samples = ['计算总价', '价格', 'API订单', 'A音乐', '增长率', '重试计数', '列表长度', '金额02', '甲乙', 'JY']
    .map((name, i) => [join(searchRoot, i + '.csay'), '公开 类 ' + name + ' {} // 公开 类 假阳性 {}'])
  for (const [path, text] of samples) writeFileSync(path, text)
  try {
    const opts = { roots: [searchRoot], limit: 1 }
    for (const query of ['jy', 'j', 'apiDD', 'ayinyue', 'zzl', 'chongshi', 'liebiaocha', 'je02', 'jisuanzong', '价格', 'jyx',
      'a音y', '增长l', 'chong试js', '重shij数', 'apiding单', 'liebc度', '计s总j', 'j算zj', 'JIsuanZJ', '金额02', '金e02']) {
      closeSymbolWorkspace(searchRoot)
      const expected = await searchSymbols({ ...opts, buffers: samples, query })
      assert.equal(expected.length, query === 'jyx' ? 0 : 1, query)
      assert.deepEqual(await searchSymbols({ ...opts, query }), expected, query)
    }
    const changed = samples[2][0]
    invalidateSymbols(changed)
    const reading = searchSymbols({ ...opts, query: 'apidd' })
    writeFileSync(changed, '公开 类 API支付 {}')
    invalidateSymbols(changed)
    assert.deepEqual(await reading, [])
    assert.deepEqual(await searchSymbols({ ...opts, query: 'apidd' }), [])
    assert.equal((await searchSymbols({ ...opts, query: 'apizf' }))[0]?.name, 'API支付')
    assert.deepEqual(await searchSymbols({ ...opts, query: 'apizf', cancelled: () => true }), [])
    const renamed = join(searchRoot, '2.CSAY')
    renameSync(changed, renamed)
    invalidateSymbols(changed, true)
    invalidateSymbols(renamed, true)
    assert.deepEqual((await searchSymbols({ ...opts, query: 'apizf' })).map(s => s.file), [renamed])
    unlinkSync(renamed)
    invalidateSymbols(renamed, true)
    assert.deepEqual(await searchSymbols({ ...opts, query: 'apizf' }), [])
    console.log('工作区拼音筛选与全量解析一致，覆盖混合名称、多音字、排名、失效、取消和仅改大小写')
  } finally {
    closeSymbolWorkspace(searchRoot)
  }
  // 直接走内置编辑器的写盘路径，验证命名参数、BOM、换行和第二次改名的缓存失效。
  const diskRoot = join(root, '编辑器改名')
  mkdirSync(diskRoot)
  const library = join(diskRoot, '价格.csay')
  const caller = join(diskRoot, '收银.csay')
  const initial = '\uFEFF公开 整数 计价(整数 单价) { 返回 单价 * 2; }\r\n'
  const use = '引 价格;\r\n整数 单价 = 3;\r\n打印(计价(单价: 单价)); // 单价\r\n'
  writeFileSync(library, initial)
  writeFileSync(caller, use)
  const stored = path => readFileSync(path, 'utf8')
  const valid = () => assert.deepEqual(loadProgram(caller).diags.filter(d => d.severity === 'error'), [])
  valid()
  const changed = renameSymbol(library, initial.slice(1), 1, initial.indexOf('单价'), '商品单价', diskRoot)
  assert.equal(changed.count, 3)
  assert.equal(stored(library), initial.replaceAll('单价', '商品单价'))
  assert.equal(stored(caller), use.replace('单价:', '商品单价:'))
  valid()
  assert.match(renameSymbol(library, initial, 1, 14, '金额', diskRoot).error, /已更改/)
  assert.equal(renameSymbol(caller, stored(caller), 3, 7, '单价', diskRoot).count, 3)
  assert.equal(stored(library), initial)
  assert.equal(stored(caller), use)
  valid()
  console.log('内置编辑器跨文件改名、磁盘冲突和重新检查通过')
  // 入口本身没有调用，也必须拦住两个库在合并后产生的重名。
  const merge = join(root, '合并引入')
  mkdirSync(merge)
  const libraryPath = join(merge, '原价库.csay')
  const initialPrice = '公开 整数 原价(整数 值) => 值;\n公开 类 金额项 {}'
  const otherPrice = '公开 整数 新价(整数 值) => 值 + 1;\n公开 类 新金额项 {}'
  const entry = join(merge, '入口.csay')
  writeFileSync(libraryPath, initialPrice)
  writeFileSync(join(merge, '转发.csay'), '引 原价库;')
  writeFileSync(join(merge, '折扣库.csay'), otherPrice)
  writeFileSync(join(merge, '折扣转发.csay'), '引 折扣库;')
  writeFileSync(entry, '引 转发;')
  const renamePrice = () => renameSymbol(libraryPath, initialPrice, 1, 7, '新价', merge)
  const renameRequest = () => request('textDocument/rename', {
    textDocument: doc('合并引入/原价库.csay'), position: { line: 0, character: 6 }, newName: '新价',
  })
  assert.equal((await renameRequest()).documentChanges.length, 1)
  open('合并引入/入口.csay', '引 转发; 引 折扣转发;')
  await assert.rejects(renameRequest(), /折扣库\.csay.*新价/)
  send('textDocument/didClose', { textDocument: doc('合并引入/入口.csay') })
  assert.equal((await renameRequest()).documentChanges.length, 1)
  for (const use of ['', '打印(原价(3));']) {
    writeFileSync(entry, '引 转发; 引 折扣转发;' + use)
    assert.deepEqual(loadProgram(entry).diags.filter(d => d.severity === 'error'), [])
    assert.throws(renamePrice, /折扣库\.csay.*新价/)
    assert.throws(() => renameSymbol(libraryPath, initialPrice, 2, 6, '新金额项', merge), /折扣库\.csay.*新金额项/)
    assert.equal(stored(libraryPath), initialPrice)
    assert.equal(stored(entry), '引 转发; 引 折扣转发;' + use)
  }
  writeFileSync(join(merge, '折扣库.csay'), '公开 整数 另价(整数 值) => 值 + 1; // 新价')
  assert.equal(renamePrice().count, 2)
  assert.deepEqual(loadProgram(entry).diags.filter(d => d.severity === 'error'), [])
  console.log('两路间接引入、未保存入口、同名函数和类型的改名保护通过')
  await request('shutdown', {})
  send('exit')
  assert.equal((await closed)[0], 0)
} finally {
  for (const job of pending.values()) clearTimeout(job.timer)
  if (client.exitCode == null) client.kill()
  await closed
  closeSymbolWorkspace(root)
  rmSync(root, { recursive: true, force: true, maxRetries: 5 })
}
