// node tests/文本遍历.mjs [--bench] [--uncached]
import assert from 'node:assert/strict'
import { resolve } from 'node:path'
import { runTextPrograms } from './文本基准.mjs'
import { generate } from '../src/codegen.ts'
import { generateCSharp } from '../src/csharp.ts'
import { loadProgramSource } from '../src/loader.ts'

const bench = process.argv.includes('--bench')
const uncached = process.argv.includes('--uncached')
const repeat = bench ? 2048 : 64
const samples = bench ? 7 : 1
const path = resolve('tests/文本遍历.csay')
const { unit, diags } = loadProgramSource(path, `
整数 Forward(文本 S) {
    整数 N = 0;
    循环 (整数 i = 0; i < S.长度; i++) { 若 (S[i] == "😀") N++; }
    返回 N;
}
整数 Reverse(文本 S) {
    整数 N = 0;
    循环 (整数 i = S.长度 - 1; i >= 0; i--) { 若 (S.截取(i, i+1) == "😀") N++; }
    返回 N;
}
整数 Direct(文本 S) {
    整数 N = 0;
    遍历 (字 在 S) { 若 (字 == "😀") N++; }
    返回 N;
}`)
assert.deepEqual(diags, [])
const modes = ['Forward', 'Reverse', 'Direct']
const input = '中A😀文'.repeat(repeat)
const cBody = `
    /* 同一片区域先存放中文，再用相同地址和字节数存放 ASCII。 */
    CsayRegion* region = csay_region_begin();
    CsayRegionMark mark = csay_region_mark(region);
    CsayStr first = csay_repeat(csay_lit("甲"), 80);
    if (csay_utf8_len(first) != 80 || !csay_str_eq(csay_char_at(first, 70), csay_lit("甲"))) return 2;
    csay_region_rewind(region, mark);
    CsayStr second = csay_repeat(csay_lit("abc"), 80);
    if (first.p != second.p || first.n != second.n || csay_utf8_len(second) != 240 ||
        !csay_str_eq(csay_char_at(second, 70), csay_lit("b"))) return 3;
    csay_region_end(region);
    if (csay_text_count != 0) return 4;
    CsayStr s = csay_lit("${input}");
    if (csay_utf8_len(s) != ${repeat * 4}) return 5;
    csay_gc_collect();
    if (csay_text_count != 0) return 6;
    CsayInt (*readers[])(CsayStr) = {${modes.map(x=>'f_' + x).join(', ')}};
    for (int i = 0; i < ${modes.length}; ++i) {
        for (int r = -2; r < ${samples}; ++r) {
            double start = now_ms();
            CsayInt hits = readers[i](s);
            double ms = now_ms() - start;
            if (hits != ${repeat}) return 1;
            if (r >= 0) printf("%d %.6f\\n", i, ms);
        }
    }`
const csBody = `
        var readers = new Func<string, int>[] { ${modes.join(', ')} };
        for (int i = 0; i < readers.Length; ++i) {
            for (int r = -2; r < ${samples}; ++r) {
                long start = System.Diagnostics.Stopwatch.GetTimestamp();
                int hits = readers[i]("${input}");
                double ms = System.Diagnostics.Stopwatch.GetElapsedTime(start).TotalMilliseconds;
                if (hits != ${repeat}) throw new Exception("命中次数错误");
                if (r >= 0) Console.WriteLine(i + " " + ms.ToString(System.Globalization.CultureInfo.InvariantCulture));
            }
        }`
function report(name, output) {
  const times = modes.map(() => [])
  for (const line of output.trim().split(/\r?\n/)) {
    const [id, ms] = line.split(' ').map(Number)
    assert.ok(Number.isFinite(ms) && ms >= 0)
    times[id].push(ms)
  }
  for (const [i, values] of times.entries()) {
    assert.equal(values.length, samples)
    if (bench) console.log(name, modes[i], repeat * 4, '码点', values.sort((a,b) => a - b)[samples >> 1], 'ms')
  }
  if (!bench) console.log(name, '文本遍历结果一致')
}

let native = generate(unit, path).code
let cs = generateCSharp(unit)
// 只在对照程序中让所有长度走短文本路径，循环、计时和结果校验完全相同。
if (uncached) {
  for (const flag of ['s.n >= 64 ? csay_text_cursor(s)', 'if (s.n < 64) return csay_utf8_advance']) assert.ok(native.includes(flag))
  for (const flag of ['if (text.Length < 64) return 文本偏移', 'if (s.Length < 64) return 码点长度']) assert.ok(cs.includes(flag))
  native = native.replace('s.n >= 64 ? csay_text_cursor(s)', '0 ? csay_text_cursor(s)')
    .replace('if (s.n < 64) return csay_utf8_advance', 'if (s.n <= INT64_MAX) return csay_utf8_advance')
  cs = cs.replace('if (text.Length < 64) return 文本偏移', 'if (text.Length <= int.MaxValue) return 文本偏移')
    .replace('if (s.Length < 64) return 码点长度', 'if (s.Length <= int.MaxValue) return 码点长度')
}
runTextPrograms(native, cs, cBody, csBody, report)
