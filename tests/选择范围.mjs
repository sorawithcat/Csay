// node tests/选择范围.mjs [--bench]
import assert from 'node:assert/strict'
import { resolve } from 'node:path'
import { generate } from '../src/codegen.ts'
import { generateCSharp } from '../src/csharp.ts'
import { loadProgramSource } from '../src/loader.ts'

const file = resolve('tests/选择范围.csay')
const bench = process.argv.includes('--bench')
const count = bench ? 32 : 3
const ranges = Array.from({ length: count }, (_, i) =>
  `情况 ${i * 1000}..${i * 1000 + 999}: 返回 ${i};`).join('\n')
const source = `整数 区间(整数 值) { 选择 (值) { ${ranges} 默认: 返回 -1; } }`
const { unit, diags } = loadProgramSource(file, source)
assert.deepEqual(diags, [])
const samples = bench ? 11 : 1
for (const [name, emit] of [
  ['C', () => generate(unit, file).code],
  ['C#', () => generateCSharp(unit, { runtime: false })],
]) {
  const times = []
  let code
  for (let i = bench ? -4 : 0; i < samples; i++) {
    const start = performance.now()
    code = emit()
    if (i >= 0) times.push(performance.now() - start)
  }
  const begin = code.indexOf('区间(')
  assert.ok(begin >= 0)
  const bytes = Buffer.byteLength(code.slice(begin))
  assert.ok(bytes < 2048 + count * 256, name + ' 仍按整数数量展开了范围')
  console.log(name, count, '个千值区间，生成中位数', times.sort((a, b) => a - b)[samples >> 1].toFixed(4), 'ms，首个区间声明起', bytes, 'B')
}
