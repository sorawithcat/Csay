// node tests/变量范围.mjs [--bench]。逐行平移和完整扫描作为独立对照。
import assert from 'node:assert/strict'
import VariableRows from '../tools/editor/variable-rows.cjs'

function replace(rows, edit) {
  const next = rows.slice(0, edit.start).concat(edit.rows)
  const end = edit.start + edit.remove
  if (!edit.offset) return next.concat(rows.slice(end))
  for (let i = end; i < rows.length; i++) {
    const row = rows[i]
    next.push([row[0] + edit.offset, row[1] < 0 ? -1 : row[1] + edit.offset, row[2], row[3]])
  }
  return next
}

function scan(rows, cursor, visit) {
  for (const [start, end, name, type] of rows) {
    if (start > cursor) break
    if (end < 0 || cursor <= end) visit(start, end, name, type)
  }
}

function declarations(count, offset = 0) {
  return Array.from({ length: count }, (_, i) => {
    const start = offset + i * 20
    return [start, start + (i % 2 ? 15 : 35), i % 2 ? '金额' : '单价', '整数']
  })
}

let edits = 0
for (const length of [0, 1, 63, 64, 65, 127, 128, 129, 1600]) {
  let rows = declarations(length)
  let table = new VariableRows(rows)
  const history = []
  for (let i = 0; i < 100; i++) {
    const start = [0, rows.length, 63, 64, 65, i * 317 % (rows.length + 1)][i % 6] % (rows.length + 1)
    const remove = Math.min(rows.length - start, [1, 63, 65, 0, 2, 130, 64][i % 7])
    const count = [64, 1, 3, 0, 80, 2, 5, 63][i % 8]
    const items = declarations(count, start * 20)
    if (items.length) items[0][1] = -1
    if (items.length > 2) {
      items[1][1] = items.at(-1)[1]
      items[2][0] = items[1][0]
    }
    const edit = { start, remove, offset: (count - remove) * 20, rows: items }
    rows = replace(rows, edit)
    table = table.updated(edit)
    assert.deepEqual(table.toArray(), rows)
    assert.ok(table.pages.length <= Math.max(1, Math.ceil(rows.length / 32)))
    if (i % 13 === 0) history.push([table, structuredClone(rows)])
    for (const cursor of [0, start * 20 - 1, start * 20 + 20, start * 20 + 35, rows.length * 20]) {
      const expected = [], actual = []
      scan(rows, cursor, (...row) => expected.push(row))
      table.visible(cursor, (...row) => actual.push(row))
      assert.deepEqual(actual, expected)
      const index = rows.findIndex(row => row[0] >= cursor)
      assert.equal(table.lowerBound(cursor), index < 0 ? rows.length : index)
      if (index >= 0) assert.deepEqual(table.at(index), rows[index])
    }
    edits++
  }
  for (const [old, snapshot] of history) assert.deepEqual(old.toArray(), snapshot)
}
console.log('变量范围跨页增删、位置平移、同名遮蔽、顶层变量和旧快照通过', edits, '次')

if (process.argv.includes('--bench')) {
  for (const count of [1600, 16000]) {
    const initial = declarations(count)
    const samples = [[], []]
    const steps = 200
    const changes = Array.from({ length: steps }, (_, i) => {
      const start = 2 * ((i >>> 1) * 317 % (count / 2))
      const rows = initial.slice(start, start + 2).map(row => row.slice())
      const offset = i % 2 ? -1 : 1
      if (offset > 0) for (const row of rows) row[1]++
      return { start, remove: 2, rows, offset }
    })
    for (let pass = 0; pass < 40; pass++) {
      const results = []
      for (const mode of pass % 2 ? [1, 0] : [0, 1]) {
        let rows = mode ? new VariableRows(initial) : initial
        const names = []
        const visit = (start, end, name) => names.push(name, start, end)
        const begin = performance.now()
        for (const change of changes) {
          const cursor = change.start * 20 + 25
          if (mode) {
            rows = rows.updated(change)
            rows.visible(cursor, visit)
          } else {
            rows = replace(rows, change)
            scan(rows, cursor, visit)
          }
        }
        if (pass >= 9) samples[mode].push(performance.now() - begin)
        assert.deepEqual(mode ? rows.toArray() : rows, initial)
        results[mode] = names
      }
      assert.deepEqual(results[0], results[1])
    }
    const [flat, paged] = samples.map(times => {
      times.sort((a, b) => a - b)
      return { median: +times[15].toFixed(3), p95: +times[29].toFixed(3) }
    })
    console.log('变量数', count, steps, '次更新与查询，毫秒', { flat, paged })
  }
}
