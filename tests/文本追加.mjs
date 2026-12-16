// node tests/文本追加.mjs [--bench] [--numbers]
import assert from 'node:assert/strict'
import { resolve } from 'node:path'
import { generate } from '../src/codegen.ts'
import { generateCSharp } from '../src/csharp.ts'
import { loadProgramSource } from '../src/loader.ts'
import { runTextPrograms } from './文本基准.mjs'

const bench = process.argv.includes('--bench')
const numbers = process.argv.includes('--numbers')
const count = bench ? 8192 : 512
const samples = bench ? 7 : 1
const segments = 80
const file = resolve('tests/文本追加.csay')
const { unit, diags } = loadProgramSource(file, `
文本 Build(文本 Piece, 整数 N) {
    文本 Result = "";
    循环 (整数 i = 0; i < N; i++) Result += ${numbers ? 'i' : 'Piece'};
    返回 Result;
}
文本 Format(文本 Piece) {
    返回 "${'{Piece}'.repeat(segments)}";
}
文本 Join(文本 Piece) {
    返回 ${Array(segments).fill('Piece').join(' + ')};
}`)
assert.deepEqual(diags, [])
const native = generate(unit, file).code.replace('static void* csay_alloc(int64_t n) {',
  'static int64_t allocated;\n$& allocated += n;')
const cs = generateCSharp(unit)
const cBody = `
    CsayStr piece = csay_lit("甲😀");
    int64_t startBytes = allocated;
    CsayStr formatted = f_Format(piece);
    if (allocated - startBytes > (int64_t)(sizeof(CsayStr) + piece.n) * ${segments} + 1) return 2;
    if (!csay_str_eq(formatted, csay_repeat(piece, ${segments}))) return 3;
    startBytes = allocated;
    CsayStr joined = f_Join(piece);
    if (allocated - startBytes > (int64_t)(sizeof(CsayStr) + piece.n) * ${segments} + 1) return 4;
    if (!csay_str_eq(formatted, joined)) return 5;
    CsayStr expected = csay_repeat(piece, ${count});
    ${numbers ? `CsayInt cap = 0;
    expected = csay_lit("");
    for (int i = 0; i < ${count}; ++i) csay_append_text(&expected, csay_str_of_int(i), &cap);` : ''}
    for (int r = -2; r < ${samples}; ++r) for (int j = 0; j < 2; ++j) {
        csay_gc_collect();
        int mode = (r + j + 2) % 2;
        int64_t before = allocated;
        double start = now_ms();
        CsayStr result = csay_lit("");
        if (mode) result = f_Build(piece, ${count});
        else for (int i = 0; i < ${count}; ++i) result = csay_cat(result, ${numbers ? 'csay_str_of_int(i)' : 'piece'});
        double ms = now_ms() - start;
        if (!csay_str_eq(result, expected)) return 1;
        if (r >= 0) printf("%d %.6f %lld\\n", mode, ms, (long long)(allocated - before));
    }`
const csBody = `
        string piece = "甲😀";
        if (Format(piece) != Csay运行时.重复文本(piece, ${segments})) throw new Exception("长插值结果不符");
        if (Join(piece) != Format(piece)) throw new Exception("连续加号结果不符");
        string expected = ${numbers ? `string.Concat(System.Linq.Enumerable.Range(0, ${count}))` : `Csay运行时.重复文本(piece, ${count})`};
        for (int r = -2; r < ${samples}; ++r) for (int j = 0; j < 2; ++j) {
            int mode = (r + j + 2) % 2;
            long before = GC.GetAllocatedBytesForCurrentThread();
            long start = System.Diagnostics.Stopwatch.GetTimestamp();
            string result = "";
            if (mode == 1) result = Build(piece, ${count});
            else for (int i = 0; i < ${count}; ++i) result += ${numbers ? 'Csay运行时.显示(i)' : 'piece'};
            double ms = System.Diagnostics.Stopwatch.GetElapsedTime(start).TotalMilliseconds;
            long bytes = GC.GetAllocatedBytesForCurrentThread() - before;
            if (result != expected) throw new Exception("拼接结果不符");
            if (r >= 0) Console.WriteLine(mode + " " + ms.ToString(System.Globalization.CultureInfo.InvariantCulture) + " " + bytes);
        }`
function report(name, output) {
  const groups = [[], []]
  for (const line of output.trim().split(/\r?\n/)) {
    const [mode, ms, bytes] = line.split(' ').map(Number)
    assert.ok(Number.isFinite(ms) && ms >= 0 && bytes > 0)
    groups[mode].push({ ms, bytes })
  }
  for (const rows of groups) assert.equal(rows.length, samples)
  const median = key => groups.map(rows => rows.map(row => row[key]).sort((a,b) => a - b)[samples >> 1])
  const times = median('ms'), sizes = median('bytes')
  assert.ok(sizes[1] < count * 32, '应按最终文本长度分配，实际为 ' + sizes[1])
  assert.ok(sizes[0] > sizes[1] * 10)
  console.log(name, numbers ? '整数' : '文本', count, '次追加，逐次复制 / 编译器生成，毫秒', times, '分配字节', sizes)
}
runTextPrograms(native, cs, cBody, csBody, report)
