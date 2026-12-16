// node tests/列表查询.mjs [--bench]，加 --range 比较先保存列表和直接遍历范围。
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { compile, findCompiler } from '../src/compiler.ts'
import { generate } from '../src/codegen.ts'
import { generateCSharp } from '../src/csharp.ts'
import { loadProgramSource } from '../src/loader.ts'

const range = process.argv.includes('--range')
const bench = process.argv.includes('--bench')
const length = bench ? 100000 : 100
const rounds = bench ? 9 : 1
const count = bench ? (range ? 8 : 32) : 2
const fastCount = bench ? 100000 : 2
const path = resolve('tests/列表查询.csay')
const { unit, diags } = loadProgramSource(path, `
真假 IsZero(整数 X) { 返回 X == 0; }
${['Snapshot', 'Direct'].map(name => `
整数 ${name}(列表<整数> Items, 整数 Count) {
    整数 Hits = 0;
    循环 (整数 i = 0; i < Count; i++) {
        ${range ? `
        ${name === 'Direct' ? '' : '列表<整数> Values = 0..Items.数量;'}
        遍历 (X 在 ${name === 'Direct' ? '0..Items.数量' : 'Values'}) {
            若 (X + Items[0] == 0) { Hits += 1; 跳出; }
        }` : `若 (Items.任一(${name === 'Direct' ? '(整数 X) => X == 0' : 'IsZero'})) { Hits += 1; }`}
    }
    返回 Hits;
}`).join('\n')}`)
assert.deepEqual(diags, [])
// 只在基准程序中统计分配请求，避免 GC 释放旧块影响本轮计数。
const native = generate(unit, path).code
  .replace('static void* csay_alloc(int64_t n) {', 'static int64_t allocated;\n$& allocated += n;')
const cs = generateCSharp(unit)
if (range) {
  assert.equal(cs.match(/Csay运行时\.整数范围\(/g)?.length, 1)
  assert.equal(native.match(/csay_list_range\(range_start\d+,/g)?.length, 1)
} else {
  assert.equal(native.match(/= .*?\? NULL : csay_list_snapshot\(query\d+\)/g)?.length, 1)
  assert.match(cs, /Csay运行时\.任一只读\(/)
  assert.match(cs, /Csay运行时\.任一\(/)
}
const cTime = `
static double clock_ms(void) {
#ifdef _WIN32
    int64_t ticks, frequency;
    QueryPerformanceCounter(&ticks);
    QueryPerformanceFrequency(&frequency);
    return (double)ticks * 1000 / frequency;
#else
    struct timespec t;
    clock_gettime(CLOCK_MONOTONIC, &t);
    return t.tv_sec * 1000.0 + t.tv_nsec / 1000000.0;
#endif
}
`
const cBody = `
    CsayList* refs = csay_list_new(sizeof(CsayStr));
    CsayStr value = csay_lit("live");
    csay_list_add(refs, &value);
    csay_list_add(refs, &value);
    csay_list_remove_front(refs);
    csay_list_clear(refs);
    if (refs->head || refs->len || ((CsayStr*)refs->data)[0].p || ((CsayStr*)refs->data)[1].p) return 2;
    CsayList* items = csay_list_new_with_capacity(sizeof(CsayInt), ${length});
    for (CsayInt i = 0; i < ${length}; i++) csay_list_add(items, &i);
    for (int miss = 0; miss < 2; miss++) {
        *(CsayInt*)items->data = miss;
        for (int r = -2; r < ${rounds}; r++) for (int j = 0; j < 2; j++) {
            int direct = (r + 2 + j) % 2;
            int times = direct && !miss ? ${fastCount} : ${count};
            int64_t before = allocated;
            double start = clock_ms();
            CsayInt hits = direct ? f_Direct(items, times) : f_Snapshot(items, times);
            double elapsed = clock_ms() - start;
            if (hits != (miss ? 0 : times)) return 1;
            if (r >= 0) printf("%d %d %.9f %.1f\\n", miss, direct, elapsed * 1000 / times, (double)(allocated - before) / times);
        }
    }
`
const csBody = `
        var items = new List<int>(${length});
        for (int i = 0; i < ${length}; i++) items.Add(i);
        for (int miss = 0; miss < 2; miss++) {
            items[0] = miss;
            for (int r = -2; r < ${rounds}; r++) for (int j = 0; j < 2; j++) {
                int direct = (r + 2 + j) % 2;
                int times = direct == 1 && miss == 0 ? ${fastCount} : ${count};
                long before = System.GC.GetAllocatedBytesForCurrentThread();
                long start = System.Diagnostics.Stopwatch.GetTimestamp();
                int hits = direct == 1 ? Direct(items, times) : Snapshot(items, times);
                double us = System.Diagnostics.Stopwatch.GetElapsedTime(start).TotalMicroseconds / times;
                if (hits != (miss == 0 ? times : 0)) throw new Exception("命中次数不符");
                long bytes = System.GC.GetAllocatedBytesForCurrentThread() - before;
                if (r >= 0) Console.WriteLine(miss + " " + direct + " " + us.ToString(System.Globalization.CultureInfo.InvariantCulture) + " " + ((double)bytes / times).ToString(System.Globalization.CultureInfo.InvariantCulture));
            }
        }
`
function report(name, output) {
  const samples = [[[], []], [[], []]]
  for (const line of output.trim().split(/\r?\n/)) {
    const [miss, direct, duration, bytes] = line.split(' ').map(Number)
    assert.ok(Number.isFinite(duration) && duration >= 0)
    samples[miss][direct].push({ duration, bytes })
  }
  for (const [miss, pair] of samples.entries()) {
    const median = values => values.sort((a,b) => a-b)[Math.floor(rounds/2)]
    const [snapshot, direct] = pair.map(values => {
      assert.equal(values.length, rounds)
      return median(values.map(v => v.duration))
    })
    const sizes = pair.map(values => median(values.map(v => v.bytes)))
    assert.ok(sizes[0] >= length * 4 && sizes[1] < length * 4, '直接执行应省去整表分配 ' + sizes)
    if (bench) console.log(name, length, miss ? '完整扫描' : '首项命中', range ? '保存列表/直接遍历 μs' : '快照/只读 μs',
      snapshot.toFixed(4), direct.toFixed(4), '倍数', (snapshot / direct).toFixed(2), '每次分配 B', sizes.join('/'))
  }
  if (!bench) console.log(name, '两条路径命中次数一致')
}

const dir = mkdtempSync(join(tmpdir(), 'csay-query-'))
try {
  const run = (exe, args = []) => execFileSync(exe, args, { cwd: dir, env: { ...process.env, CSAY_NO_PAUSE: '1' }, windowsHide: true, encoding: 'utf8', timeout: 90000 })
  const cc = findCompiler()
  const file = join(dir, 'query.c')
  const exe = join(dir, process.platform === 'win32' ? 'query.exe' : 'query')
  writeFileSync(file, native.replace('int main(', cTime + 'int main(').replace('g_csay_argv = argv;', '$&' + cBody))
  compile(cc, file, exe, dir)
  report(cc.name, run(exe))
  writeFileSync(join(dir, 'Query.csproj'), '<Project Sdk="Microsoft.NET.Sdk"><PropertyGroup><OutputType>Exe</OutputType><TargetFramework>net9.0</TargetFramework></PropertyGroup></Project>')
  writeFileSync(join(dir, 'Query.cs'), cs.replace(/public static void Main\(\)\s*\{/, '$&' + csBody))
  run('dotnet', ['build', '-c', 'Release'])
  report('C#', run('dotnet', ['bin/Release/net9.0/Query.dll']))
} finally {
  rmSync(dir, { recursive: true, force: true, maxRetries: 5 })
}
