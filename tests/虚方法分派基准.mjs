// node tests/增量分析.mjs --dispatch
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { compile, findCompiler } from '../src/compiler.ts'
import { cTimer } from './文本基准.mjs'

export function compareDispatch(code, dispatch, count) {
  const fn = dispatch.match(/Csay_dispatch_[^(]+/u)[0]
  // 同一个可执行文件、同一批实例，分别经过原来的逐标签 switch 和当前生成的分派函数。
  const cases = Array.from({ length: count + 1 }, (_, i) =>
    `        case ${i + 1}LL:\n            return Csay_原价_价格(((Csay_原价*)self));`).join('\n')
  const baseline = `static CsayInt Csay_dispatch_价格(void* self) {
    switch (((CsayClassHeader*)self)->tag) {
${cases}
        default:
            return 0;
    }
}`
  const programs = `
    void *stores[${count}] = {0};
    csay_gc_add_root(stores, sizeof(stores));
    ${Array.from({ length: count }, (_, i) => `stores[${i}] = Csay_分店${i}_new();`).join('\n    ')}
    for (int sample = 0; sample < 34; sample++) {
        for (int k = 0; k < 2; k++) {
            int mode = (sample + k) % 2;
            CsayInt (*volatile call)(void*) = mode ? ${fn} : Csay_dispatch_价格;
            CsayInt sum = 0;
            double start = now_ms();
            for (int i = 0; i < 100; i++)
                for (int j = 0; j < ${count}; j++) sum += call(stores[j]);
            double elapsed = now_ms() - start;
            if (sum != 8 * 100 * ${count}) return 2;
            if (sample >= 4) printf("%d %.6f\\n", mode, elapsed);
        }
    }
`
  const dir = mkdtempSync(join(tmpdir(), 'Csay-dispatch-'))
  try {
    const file = join(dir, 'dispatch.c')
    const exe = join(dir, process.platform === 'win32' ? 'dispatch.exe' : 'dispatch')
    const cc = findCompiler()
    writeFileSync(file, code.replace('int main(', baseline + '\n' + cTimer + 'int main(')
      .replace('g_csay_argv = argv;', '$&' + programs))
    compile(cc, file, exe, dir)
    const output = execFileSync(exe, [], { cwd: dir, encoding: 'utf8', windowsHide: true, timeout: 90000,
      env: { ...process.env, CSAY_NO_PAUSE: '1' } })
    const samples = [[], []]
    for (const line of output.trim().split(/\r?\n/)) {
      const [mode, ms] = line.split(' ').map(Number)
      assert.ok(ms > 0)
      samples[mode].push(ms)
    }
    const [before, after] = samples.map(times => {
      assert.equal(times.length, 30)
      times.sort((a, b) => a - b)
      return { median: (times[14] + times[15]) / 2, p95: times[28] }
    })
    console.log('原生虚方法分派（毫秒）', { compiler: cc.name, calls: count * 100,
      switchBytes: Buffer.byteLength(baseline), generatedBytes: Buffer.byteLength(dispatch),
      sourceBytes: Buffer.byteLength(code), before, after, speedup: before.median / after.median })
  } finally {
    rmSync(dir, { recursive: true, force: true, maxRetries: 4 })
  }
}
