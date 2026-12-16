// node tests/工作区引用.mjs [--bench]
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { syncBuiltinESMExports } from 'node:module'
import { mkdtempSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { findReferences } from '../tools/符号索引.mjs'
import { planRename } from '../tools/改名.mjs'
import { replaceSourceFile } from '../tools/editor-source-file.mjs'
import { closeSymbolWorkspace, invalidateSymbols, workspaceReferences } from '../tools/workspace-symbols.mjs'

const root = mkdtempSync(join(tmpdir(), 'Csay 工作区引用-'))
const bench = process.argv.includes('--bench')
const lib = join(root, '金额.csay')
const code = '公开 整数 小计() => 1;\n公开 整数 运费() => 2;'
const path = i => join(root, '订单' + i + '.csay')
const use = name => '引 金额;\n打印(' + name + '());'
const args = line => [lib, code, line, 7, root]
const check = (options = {}) => {
  for (const line of [1, 2]) {
    assert.deepEqual(workspaceReferences(...args(line), options), findReferences(...args(line), options))
  }
}
const change = (i, text) => {
  writeFileSync(path(i), text)
  invalidateSymbols(path(i))
}
try {
  writeFileSync(lib, code)
  for (const i of [1, 2, 3, 4]) writeFileSync(path(i), use(i === 2 ? '运费' : '小计'))
  check()
  change(2, use('小计'))
  change(3, use('运费'))
  change(4, '打印(4);')
  check()
  replaceSourceFile(path(4), '打印(4);', use('小计'))
  invalidateSymbols(path(4), true)
  check()
  change(2, '打印(2);')
  change(2, use('运费'))
  const buffers = new Map([[path(1), use('运费')], [path(5), use('小计')]])
  check({ sourceOverride: file => buffers.get(file), extraFiles: [...buffers.keys()] })
  check()
  change(6, use('小计'))
  check()
  const renamed = join(root, '另一单.csay')
  renameSync(path(6), renamed)
  invalidateSymbols(path(6), true)
  invalidateSymbols(renamed, true)
  check()
  renameSync(renamed, path(6))
  invalidateSymbols(renamed, true)
  invalidateSymbols(path(6), true)
  check()
  rmSync(path(6))
  invalidateSymbols(path(6), true)
  check()
  // 让文件监听器直接接收原子保存通知，不经过语言服务的手工失效入口。
  replaceSourceFile(path(3), use('运费'), use('小计'))
  const deadline = performance.now() + 5000
  while (!workspaceReferences(...args(1)).refs.some(r => r.file === path(3))) {
    assert.ok(performance.now() < deadline, '外部保存后新增的引用没有进入候选列表')
    await delay(20)
  }
  check()
  change(3, use('运费'))
  check()
  // 模拟连续等长写入恰好落在同一时间刻度。不能让全量和索引两条路径共享同一份错误答案。
  const stat = fs.statSync
  const original = stat(path(3), { bigint: true })
  try {
    fs.statSync = (file, options) => file === path(3) && options?.bigint ? original : stat(file, options)
    syncBuiltinESMExports()
    change(3, use('小计'))
    assert.ok(workspaceReferences(...args(1)).refs.some(r => r.file === path(3)), '等长覆盖后漏掉了新引用')
    assert.ok(!workspaceReferences(...args(2)).refs.some(r => r.file === path(3)), '等长覆盖后仍有旧引用')
  } finally {
    fs.statSync = stat
    syncBuiltinESMExports()
  }
  change(3, use('运费'))
  check()
  console.log('改动后的候选增删、顺序、未保存文件和目录变更与逐文件查找一致')
  const base = '公开 接口 可计费 { 整数 计费(); }'
  const entry = join(root, '约定.csay')
  writeFileSync(entry, base)
  change(7, '引 约定; 公开 接口 零售 : 可计费 {}')
  change(8, '引 订单7; 公开 类 小票 : 零售 { 公开 整数 计费() => 3; }')
  change(9, '引 订单8; 整数 结算(小票 票) => 票.计费();')
  const pricing = [entry, base, 1, base.indexOf('计费()') + 1, root]
  function checkContract(count, options = {}) {
    const result = workspaceReferences(...pricing, options)
    assert.equal(result.total, count)
    assert.deepEqual(result, findReferences(...pricing, options))
  }
  checkContract(3)
  change(7, '引 约定; 公开 接口 零售 {}')
  checkContract(1)
  const overlay = '引 约定; 公开 接口 零售 ： 可计费 {}'
  checkContract(3, { extraFiles: [path(7)], sourceOverride: file => file === path(7) ? overlay : undefined })
  change(7, overlay)
  checkContract(3)
  if (bench) {
    for (let i = 10; i < 810; i++) writeFileSync(path(i), '类 原价' + i + ' {} 类 分店' + i + ' : 原价' + i + ' {}')
    invalidateSymbols(path(10), true)
    checkContract(3)
    const measure = (title, query) => {
      const times = []
      for (let i = 0; i < 36; i++) {
        const start = performance.now()
        const result = query(...pricing)
        if (i >= 5) times.push(performance.now() - start)
        assert.equal(result.total ?? result.count, 3)
      }
      times.sort((a, b) => a - b)
      console.log(title, '中位数', times[15].toFixed(3), 'ms，P95', times[29].toFixed(3), 'ms')
      return times[15]
    }
    const all = measure('接口继承逐文件查引用', findReferences)
    const fast = measure('接口继承索引查引用', workspaceReferences)
    console.log('接口继承中位数比值', (all / fast).toFixed(2))
    measure('接口继承改名预览', (file, source, line, col, workspace) =>
      planRename(file, source, line, col, '收款', workspace))
  }
  if (bench && !process.argv.includes('--members')) {
    // 工作区大于源码缓存，模拟另一个文件持续写入后反复定位同一组引用。
    const body = Array.from({ length: 320 }, (_, i) => '整数 计算订单金额' + i + '(整数 金额) { 返回 金额 + ' + i + '; }').join('\n')
    for (let i = 10; i < 810; ++i) writeFileSync(path(i), body)
    invalidateSymbols(path(10), true)
    const run = (name, query, replaced = false) => {
      const times = []
      for (let i = 0; i < 36; ++i) {
        if (replaced) {
          replaceSourceFile(path(4), use(i % 2 ? '运费' : '小计'), use(i % 2 ? '小计' : '运费'))
          invalidateSymbols(path(4), true)
        } else change(4, i % 2 ? use('小计') : use('运费'))
        const start = performance.now()
        const hits = query(...args(1)).refs
        if (i >= 5) times.push(performance.now() - start)
        assert.deepEqual(hits.map(r => r.file), i % 2 ? [lib, path(1), path(4)] : [lib, path(1)])
      }
      times.sort((a, b) => a - b)
      console.log(name, '中位数', times[15].toFixed(3), 'ms，P95', times[29].toFixed(3), 'ms')
      return times[15]
    }
    const full = run('逐文件查引用', findReferences)
    const indexed = run('索引查引用', workspaceReferences)
    console.log('中位数比值', (full / indexed).toFixed(2))
    run('原子替换后索引查引用（含路径复核）', workspaceReferences, true)
  }
} finally {
  closeSymbolWorkspace(root)
  rmSync(root, { recursive: true, force: true, maxRetries: 5 })
}
