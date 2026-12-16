// --group 对照两种入口下的组合等待，--cancel 对照直接取消 Task.Delay 的耗时和分配。
import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('..', import.meta.url))
const work = mkdtempSync(join(tmpdir(), 'csay-csharp-async-'))
const bench = process.argv.includes('--bench')
const idle = process.argv.includes('--idle')
const group = process.argv.includes('--group')
const cancel = process.argv.includes('--cancel')
const graph = process.argv.includes('--graph')
const scenario = group ? '限时等待组合' : idle ? '空队列顶层让出' : '串行短任务'
const count = bench ? 10000 : 256
const rounds = bench ? 9 : 1
const run = (exe, args) => execFileSync(exe, args, {
  cwd: work, windowsHide: true, encoding: 'utf8', timeout: 90000,
  env: { ...process.env, CSAY_BUILD_DIR: work },
})

try {
  writeFileSync(join(work, '调度.csay'), `
${graph ? '异步 无 转交(任务 输入项) { 等待 输入项; }' : ''}
异步 整数 取号(整数 i) {
    等待 让出();
    返回 i;
}
整数 总数 = 0;
循环 (整数 i = 0; i < ${count}; i++) {
    ${group ? '总数 += (等待 限时等待(全部完成([取号(i)]), 60000))[0];'
      : idle ? '等待 让出(); 总数 += i;' : '总数 += 等待 取号(i);'}
}
断言(总数 == ${count * (count - 1) / 2}, "串行让出丢失结果");
`)
  run(process.execPath, [join(root, 'src/cli.ts'), '调度.csay', '--csharp'])
  writeFileSync(join(work, 'Bench.csproj'), `<Project Sdk="Microsoft.NET.Sdk">
    <PropertyGroup>
      <OutputType>Exe</OutputType>
      <TargetFramework>net9.0</TargetFramework>
      <StartupObject>Bench</StartupObject>
      <LangVersion>8.0</LangVersion>
    </PropertyGroup>
  </Project>`)
  writeFileSync(join(work, 'Bench.cs'), `
using System;
using System.Diagnostics;
using System.Threading;
using System.Threading.Tasks;
static class Bench {
    ${graph ? `[System.Runtime.CompilerServices.MethodImpl(System.Runtime.CompilerServices.MethodImplOptions.NoInlining)]
    static (WeakReference input, Task output) CompleteChain() {
        var source = new TaskCompletionSource<bool>();
        var link = new global::__Csay任务.等待链();
        Task task = link.绑定(source.Task);
        var reference = new WeakReference(task);
        for (int j = 0; j < 256; j++) task = Csay运行时.全部完成(new[] { task });
        source.SetResult(true);
        return (reference, task);
    }
    static void Graph() {
        var chain = CompleteChain();
        GC.Collect();
        GC.WaitForPendingFinalizers();
        GC.Collect();
        if (chain.input.IsAlive || !chain.output.IsCompletedSuccessfully)
            throw new Exception("已完成的外层组合仍保留原任务");
        GC.KeepAlive(chain.output);
        var times = new double[${rounds}];
        var build = new double[times.Length];
        var buildBytes = new long[times.Length];
        var settle = new double[times.Length];
        var cancel = new double[times.Length];
        var bytes = new long[times.Length];
        var wide = new double[times.Length];
        var wideBytes = new long[times.Length];
        var sources = new TaskCompletionSource<bool>[${count}];
        var leaves = new Task[sources.Length];
        for (int i = -1; i < times.Length; i++) {
            var source = new TaskCompletionSource<bool>();
            var link = new global::__Csay任务.等待链();
            Task input = link.绑定(source.Task);
            var buildingBytes = GC.GetAllocatedBytesForCurrentThread();
            var building = Stopwatch.GetTimestamp();
            for (int j = 0; j < ${count}; j++) input = Csay运行时.全部完成(new[] { input });
            if (i >= 0) {
                build[i] = Stopwatch.GetElapsedTime(building).TotalMilliseconds;
                buildBytes[i] = GC.GetAllocatedBytesForCurrentThread() - buildingBytes;
            }
            var other = new TaskCompletionSource<bool>();
            var race = Csay运行时.任一完成(new[] { input, other.Task });
            var before = GC.GetAllocatedBytesForCurrentThread();
            var start = Stopwatch.GetTimestamp();
            try { link.检查(input); throw new Exception("未识别循环等待"); }
            catch (InvalidOperationException error) when (error.Message == "任务相互等待") {}
            if (i >= 0) {
                times[i] = Stopwatch.GetElapsedTime(start).TotalMilliseconds;
                bytes[i] = GC.GetAllocatedBytesForCurrentThread() - before;
            }
            _ = link.检查(race);
            other.SetResult(true);
            var completing = Stopwatch.GetTimestamp();
            source.SetResult(true);
            if (!input.IsCompletedSuccessfully) throw new Exception("正常完成通知没有同步传到最外层");
            if (i >= 0) settle[i] = Stopwatch.GetElapsedTime(completing).TotalMilliseconds;
            if (!race.Wait(10000) || race.Result != other.Task) throw new Exception("检查改变了任务的完成顺序");
            using var token = new CancellationTokenSource();
            Task cancelled = Csay运行时.延时(60000, token);
            for (int j = 0; j < ${count}; j++) cancelled = Csay运行时.全部完成(new[] { cancelled });
            start = Stopwatch.GetTimestamp();
            Csay运行时.请求取消(token);
            if (i >= 0) cancel[i] = Stopwatch.GetElapsedTime(start).TotalMilliseconds;
            if (!cancelled.IsCanceled) throw new Exception("取消通知没有同步传到最外层");
            try { cancelled.GetAwaiter().GetResult(); }
            catch (OperationCanceledException e) when (e.CancellationToken == token.Token) {}
            var waiter = new TaskCompletionSource<bool>();
            var independent = new global::__Csay任务.等待链();
            independent.绑定(waiter.Task);
            for (int j = 0; j < sources.Length; j++) leaves[j] = (sources[j] = new TaskCompletionSource<bool>()).Task;
            before = GC.GetAllocatedBytesForCurrentThread();
            start = Stopwatch.GetTimestamp();
            var batch = independent.检查(Csay运行时.全部完成(leaves));
            if (i >= 0) {
                wide[i] = Stopwatch.GetElapsedTime(start).TotalMilliseconds;
                wideBytes[i] = GC.GetAllocatedBytesForCurrentThread() - before;
            }
            foreach (var leaf in sources) leaf.SetResult(true);
            if (!batch.Wait(10000)) throw new Exception("独立任务未完成");
            waiter.SetResult(true);
        }
        Array.Sort(wide);
        Array.Sort(wideBytes);
        Array.Sort(build);
        Array.Sort(buildBytes);
        Array.Sort(settle);
        Array.Sort(cancel);
        Array.Sort(times);
        Array.Sort(bytes);
        int mid = times.Length / 2;
        Console.WriteLine($"${count} 层组合，${rounds} 轮中位数，创建 {build[mid]:F3} ms，检查循环等待 {times[mid]:F3} ms，检查时当前线程分配 {bytes[mid]} 字节，完成 {settle[mid]:F3} ms");
        Console.WriteLine($"创建时当前线程分配 {buildBytes[mid]} 字节，独立取消链传播 {cancel[mid]:F3} ms");
        Console.WriteLine($"${count} 个独立任务，创建组合并检查 {wide[mid]:F3} ms，当前线程分配 {wideBytes[mid]} 字节");
    }` : ''}
    static void CancelBatch(bool direct) {
        var tasks = new Task[${count}];
        var elapsed = new double[${rounds}];
        var bytes = new long[elapsed.Length];
        for (int r = -1; r < elapsed.Length; r++) {
            using var source = new CancellationTokenSource();
            for (int i = 0; i < tasks.Length; i++)
                tasks[i] = direct ? Task.Delay(60000, source.Token) : Csay运行时.延时(60000, source);
            var before = GC.GetAllocatedBytesForCurrentThread();
            var start = Stopwatch.GetTimestamp();
            Csay运行时.请求取消(source);
            var ms = Stopwatch.GetElapsedTime(start).TotalMilliseconds;
            var allocated = GC.GetAllocatedBytesForCurrentThread() - before;
            foreach (var task in tasks) Csay运行时.断言(task.IsCanceled, "部分计时器未取消");
            try { tasks[0].GetAwaiter().GetResult(); }
            catch (OperationCanceledException error) {
                Csay运行时.断言(error.CancellationToken == source.Token, "取消后丢失了原令牌");
            }
            if (r >= 0) { elapsed[r] = ms; bytes[r] = allocated; }
        }
        Array.Sort(elapsed);
        Array.Sort(bytes);
        int mid = elapsed.Length / 2;
        Console.WriteLine($"{(direct ? "Task.Delay" : "Csay")} 取消 {tasks.Length} 个延时，{elapsed.Length} 轮中位数 {elapsed[mid]:F3} ms，当前线程分配 {bytes[mid]} 字节");
    }
    static void CompareCancel() { CancelBatch(true); CancelBatch(false); }
    static async Task ThreadPoolEntry() {
        int sum = 0;
        for (int i = 0; i < ${count}; i++) {
            ${group ? 'sum += (await Csay运行时.限时等待(Csay运行时.全部完成(new[] { 入口.取号(i) }), 60000))[0];'
              : idle ? 'await Task.Yield(); sum += i;' : 'sum += await 入口.取号(i);'}
        }
        Csay运行时.断言(sum == ${count * (count - 1) / 2}, "线程池丢失结果");
    }
    static double Measure(bool terminal) {
        var before = SynchronizationContext.Current;
        var start = Stopwatch.GetTimestamp();
        if (terminal) 入口.Main();
        else ThreadPoolEntry().GetAwaiter().GetResult();
        var ms = Stopwatch.GetElapsedTime(start).TotalMilliseconds;
        if (before != SynchronizationContext.Current) throw new Exception("未恢复调用方上下文");
        return ms;
    }
    static void Main() => ${graph ? 'Graph' : cancel ? 'CompareCancel' : 'Compare'}();
    static void Compare() {
        Measure(true);
        Measure(false);
        var old = new double[${rounds}];
        var current = new double[${rounds}];
        for (int i = 0; i < old.Length; i++) {
            if (i % 2 == 0) old[i] = Measure(false);
            current[i] = Measure(true);
            if (i % 2 != 0) old[i] = Measure(false);
        }
        Array.Sort(old);
        Array.Sort(current);
        int mid = old.Length / 2;
        Console.WriteLine($"${scenario} ${count} 次，${rounds} 轮中位数，线程池 {old[mid]:F3} ms，终端 {current[mid]:F3} ms，{old[mid] / current[mid]:F2} 倍");
    }
}`)
  process.stdout.write(run('dotnet', ['run', '--project', 'Bench.csproj', '-c', 'Release']))
} finally {
  rmSync(work, { recursive: true, force: true, maxRetries: 5 })
}
