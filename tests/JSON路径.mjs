import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { loadProgram } from '../src/loader.ts'
import { generateCSharp } from '../src/csharp.ts'
import { RUNTIME_C } from '../src/runtime.ts'
import { compile, findCompiler } from '../src/compiler.ts'

const file = fileURLToPath(new URL('JSON路径.csay', import.meta.url))
const { unit, diags } = loadProgram(file)
if (diags.some(d => d.severity === 'error')) throw new Error(JSON.stringify(diags))
const bench = process.argv.includes('--bench')
const escaped = process.argv.includes('--escaped')
const input = escaped
  ? JSON.stringify(Object.fromEntries(Array.from({ length: 1000 }, (_, i) => ['字段' + i, 21]))).replaceAll('字段', '\\u5b57\\u6bb5')
  : JSON.stringify({ 订单: Array(2000).fill({ 商品: '绿茶', 数量: 21, 已付: true }) })
const lookup = escaped ? '字段999' : '订单[1999].数量'
const work = mkdtempSync(join(tmpdir(), 'csay-json-'))
function nativeBenchmark() {
  const cc = findCompiler()
  const file = join(work, 'paths.c')
  const exe = join(work, process.platform === 'win32' ? 'paths.exe' : 'paths')
  const source = String.raw`
#include <assert.h>
static CsayStr read_item(CsayStr s, CsayStr path) { return csay_json_get(s, path); }
static CsayStr write_item(CsayStr s, CsayStr path) { return csay_json_set(s, path, csay_lit("42")); }
static CsayAny numbers[2048];
static CsayStr write_numbers(CsayStr s, CsayStr path) {
    return csay_json_any(numbers, 2048, sizeof(CsayAny), "a?");
}
static void measure(const char* label, CsayStr (*operation)(CsayStr, CsayStr), CsayStr json, CsayStr path) {
    volatile int64_t check = 0;
    for (int i = -10; i < 9; i++) {
        csay_gc_collect();
        int64_t before = csay_gc_bytes;
        clock_t begin = clock();
        for (int j = 0; j < 40; j++) check += operation(json, path).n;
        double elapsed = (clock() - begin) * 1000.0 / CLOCKS_PER_SEC;
        if (i >= 0) printf("%s %.5f %lld\n", label, elapsed / 40, (long long)((csay_gc_bytes - before) / 40));
    }
    assert(check > 0);
}
int main(void) {
    volatile uintptr_t bottom = 0;
    csay_gc_init((void*)&bottom);
    CsayStr json = csay_lit(${JSON.stringify(input)});
    CsayStr path = csay_lit("${lookup}");
    assert(csay_str_eq(read_item(json, path), csay_lit("21")));
    assert(csay_str_eq(read_item(write_item(json, path), path), csay_lit("42")));
    measure("read", read_item, json, path);
    measure("write", write_item, json, path);
    for (int i = 0; i < 2048; i++) numbers[i] = i % 4 ? csay_any_integer(i, 1) : csay_any_null();
    CsayStr saved = write_numbers(json, path);
    assert(csay_str_eq(csay_json_raw(saved, csay_lit("[0]")), csay_lit("null")));
    assert(csay_str_eq(csay_json_raw(saved, csay_lit("[2047]")), csay_lit("2047")));
    measure("nullable", write_numbers, json, path);
    return 0;
}`
  writeFileSync(file, RUNTIME_C + source)
  compile(cc, file, exe, work)
  const output = execFileSync(exe, { cwd: work, encoding: 'utf8', windowsHide: true, timeout: 90000 })
  for (const [key, label] of [['read', '查末项'], ['write', '改末项'], ['nullable', '可空整数序列化']]) {
    const samples = output.trim().split(/\r?\n/).filter(line => line.startsWith(key)).map(line => line.split(' '))
    samples.sort((a, b) => Number(a[1]) - Number(b[1]))
    console.log(cc.name, label, samples[4][1], 'ms', samples[4][2], 'B')
  }
}
try {
  if (bench) nativeBenchmark()
  writeFileSync(join(work, 'Test.csproj'), `<Project Sdk="Microsoft.NET.Sdk">
  <PropertyGroup>
    <TargetFramework>net9.0</TargetFramework>
    <OutputType>Exe</OutputType>
    <LangVersion>8.0</LangVersion>
    <StartupObject>Runner</StartupObject>
    <NuGetAudit>false</NuGetAudit>
  </PropertyGroup>
</Project>`)
  writeFileSync(join(work, 'Runner.cs'), `using System;
using System.Diagnostics;
using System.Collections.Generic;
class Runner {
    static int check;
    static void Measure(string name, Func<string> read) {
        const int count = 40;
        double[] time = new double[9];
        long[] bytes = new long[9];
        for (int i = -10; i < time.Length; i++) {
            var sw = Stopwatch.StartNew();
            long start = GC.GetAllocatedBytesForCurrentThread();
            for (int j = 0; j < count; j++) check += read().Length;
            sw.Stop();
            if (i < 0) continue;
            bytes[i] = (GC.GetAllocatedBytesForCurrentThread() - start) / count;
            time[i] = sw.Elapsed.TotalMilliseconds / count;
        }
        Array.Sort(time);
        Array.Sort(bytes);
        Console.WriteLine($"{name} {time[4]:F4} ms {bytes[4]} B");
    }
    static void MeasureBox() {
        const int count = 100000;
        var array = new List<int> { 7 };
        double[] time = new double[9];
        long[] bytes = new long[9];
        for (int i = -2; i < time.Length; i++) {
            long start = GC.GetAllocatedBytesForCurrentThread();
            long ticks = Stopwatch.GetTimestamp();
            for (int j = 0; j < count; j++) {
                object box = Csay运行时.记容器(array, "a");
                if (!Csay运行时.匹配容器<List<int>>(box, "a", out var result) || !ReferenceEquals(array, result))
                    throw new Exception("数组装箱丢失原引用");
                check += result[0];
            }
            if (i < 0) continue;
            time[i] = Stopwatch.GetElapsedTime(ticks).TotalMilliseconds;
            bytes[i] = GC.GetAllocatedBytesForCurrentThread() - start;
        }
        if (Csay运行时.匹配容器<List<int>>(array, "", out _)) throw new Exception("数组误判为列表");
        Array.Sort(time);
        Array.Sort(bytes);
        Console.WriteLine($"重复装箱和匹配 {count} 次 {time[4]:F4} ms {bytes[4]} B");
        if (bytes[4] > 1024) throw new Exception("重复装箱产生了额外分配");
    }
    static void Main() {
        if (Csay运行时.JSON序列化(new uint[] { uint.MaxValue }) != "[4294967295]" ||
            Csay运行时.JSON序列化(new int[] { int.MinValue }) != "[-2147483648]") throw new Exception("数组符号错误");
        var row = new List<int> { 1, -2, 300, int.MinValue, int.MaxValue };
        var data = new List<List<int>> { row, row };
        const string expected = "[1,-2,300,-2147483648,2147483647]";
        if (Csay运行时.JSON序列化(data) != "[" + expected + "," + expected + "]") throw new Exception("嵌套数值或共享列表错误");
        var cycle = new List<object>();
        cycle.Add(new Dictionary<string, object> { ["引用"] = cycle });
        try { Csay运行时.JSON序列化(cycle); throw new Exception("未拒绝循环引用"); }
        catch (InvalidOperationException ex) when (ex.Message.Contains("循环引用")) {}
        ${bench ? `string json = @"${input.replaceAll('"', '""')}";
        MeasureBox();
        while (data.Count < 512) data.Add(row);
        Measure("嵌套列表序列化", () => Csay运行时.JSON序列化(data));
        var records = new List<存档行>();
        for (int i = 0; i < 512; i++) records.Add(new 存档行 { 编号 = i, 金额 = i - 300, 已付 = (i & 1) == 1 });
        string text = Csay运行时.JSON序列化(records);
        if (Csay运行时.JSON取值(text, "[511].金额") != "211" || Csay运行时.JSON取原文(text, "[0].已付") != "false") throw new Exception("记录批量写入错误");
        Measure("对象列表序列化", () => Csay运行时.JSON序列化(records));
        var nullable = new List<int?>(2048);
        var mixed = new List<object>(2048);
        for (int i = 0; i < 2048; i++) {
            nullable.Add(i % 4 == 0 ? (int?)null : i);
            mixed.Add(nullable[i]);
        }
        string numbers = Csay运行时.JSON序列化(nullable);
        if (numbers != Csay运行时.JSON序列化(mixed) || Csay运行时.JSON取原文(numbers, "[0]") != "null" ||
            Csay运行时.JSON取原文(numbers, "[2047]") != "2047") throw new Exception("可空整数输出错误");
        Measure("可空整数序列化", () => Csay运行时.JSON序列化(nullable));
        Measure("任意整数序列化", () => Csay运行时.JSON序列化(mixed));
        const string path = "${lookup}";
        if (Csay运行时.JSON取值(json, path) != "21" || Csay运行时.JSON取值(Csay运行时.JSON设置(json, path, "42"), path) != "42") throw new Exception();
        Measure("查末项", () => Csay运行时.JSON取值(json, path));
        Measure("改末项", () => Csay运行时.JSON设置(json, path, "42"));` : ''}
        存档验证.检查();
    }
}`)
  for (const hotEntry of [file, undefined]) {
    console.log(hotEntry ? '热重载模块' : 'C# 终端')
    writeFileSync(join(work, 'Generated.cs'), generateCSharp(unit, { hotEntry }))
    const options = { cwd: work, windowsHide: true, stdio: 'inherit', timeout: 90000 }
    if (hotEntry) {
      writeFileSync(join(work, 'Compatibility.csproj'), `<Project Sdk="Microsoft.NET.Sdk">
  <PropertyGroup>
    <TargetFramework>netstandard2.1</TargetFramework>
    <LangVersion>8.0</LangVersion>
    <NuGetAudit>false</NuGetAudit>
  </PropertyGroup>
  <ItemGroup><Compile Remove="Runner.cs" /></ItemGroup>
</Project>`)
      execFileSync('dotnet', ['build', 'Compatibility.csproj', '-c', 'Release', '--nologo', '-v:q'], options)
    }
    execFileSync('dotnet', ['build', 'Test.csproj', '-c', 'Release', '--nologo', '-v:q'], options)
    // 计时期间不切换 JIT 层级，以免同一方法的读写样本落在不同编译阶段。
    if (bench) options.env = { ...process.env, DOTNET_TieredCompilation: '0' }
    execFileSync('dotnet', [join(work, 'bin/Release/net9.0/Test.dll')], options)
  }
} finally {
  rmSync(work, { recursive: true, force: true, maxRetries: 4 })
}
