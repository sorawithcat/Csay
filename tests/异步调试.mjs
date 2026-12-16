import { execFileSync, spawnSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import assert from 'node:assert/strict'

const dir = mkdtempSync(join(tmpdir(), 'csay-debug-'))
try {
  const entry = join(dir, '主.csay')
  writeFileSync(entry, `引 工具;
任务<整数> 甲 = 查询(1);
打印(等待 甲);
任务<整数> 乙 = 查询(2);
打印(等待 乙);
打印(42);
`)
  writeFileSync(join(dir, '工具.csay'), `无 报错() {
    抛出 状态异常("测试");
}
公开 异步 整数 查询(整数 值) {
    等待 让出();
    试 { 报错(); } 捕获 (状态异常 错) {
        返回 值 + 10;
    }
    返回 0;
}
`)
  execFileSync(process.execPath, ['src/cli.ts', entry, '--fast', '--build', '--debugger', '--rebuild'], {
    env: { ...process.env, CSAY_BUILD_DIR: dir }, windowsHide: true, timeout: 15000, stdio: 'inherit',
  })
  const exe = join(dir, '主.exe')
  const result = spawnSync(exe, [], { env: { ...process.env, CSAY_NO_PAUSE: '1' }, input: 'v\nc\n'.repeat(100), encoding: 'utf8', windowsHide: true, timeout: 8000 })
  assert.equal(result.status, 0, result.stderr)
  assert.deepEqual(result.stdout.trim().split(/\r?\n/), ['11', '12', '42'])
  let source = ''
  let line = 0
  let depth = 0
  let frames = []
  const caught = [], values = [], main = []
  for (const probe of result.stderr.split(/\r?\n/)) {
    const [prefix, event, a, b, file] = probe.split('|')
    if (prefix !== '##CSAYDBG') continue
    if (event === 'P') {
      if (file) source = file
      line = Number(a)
      depth = Number(b)
      frames = []
    } else if (event === 'F') {
      frames.push({ name: b, line: Number(a), file })
    } else if (event === 'V' && frames.length === 1 && a === '值' && line === 7) {
      assert.equal(b, '整数')
      values.push(file)
    } else if (event === 'S') {
      assert.equal(frames[0].file, source)
      assert.equal(frames[0].line, line)
      if (frames[0].name === 'main') {
        assert.equal(source, entry)
        assert.equal(depth, 0)
        main.push(line)
      } else {
        assert.equal(source, join(dir, '工具.csay'))
        if (line === 7) caught.push([depth, frames.map(f => f.name)])
        if (line === 2) {
          assert.deepEqual(frames.map(f => [f.name, f.line]), [['报错', 2], ['查询', 6]])
        }
      }
    }
  }
  assert.deepEqual(main, [2, 3, 4, 5, 6])
  assert.deepEqual(caught, [[1, ['查询']], [1, ['查询']]])
  assert.deepEqual(values, ['1', '2'])
  console.log('异步调试跨文件、异常退栈和局部变量通过')
} finally {
  rmSync(dir, { recursive: true, force: true, maxRetries: 5 })
}
