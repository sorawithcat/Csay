using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using System.Threading.Tasks;
using UnityEngine;

namespace Csay.Unity
{
    public readonly struct CsayPlayerCompileResult
    {
        public bool Success { get; }
        public string Output { get; }
        public bool Reused { get; }
        public double ElapsedMilliseconds { get; }

        internal CsayPlayerCompileResult(bool success, string output, bool reused = false, double elapsedMilliseconds = 0)
        {
            Success = success;
            Output = output;
            Reused = reused;
            ElapsedMilliseconds = elapsedMilliseconds;
        }

        internal CsayPlayerCompileResult LoadFailed(string message) =>
            new CsayPlayerCompileResult(false, message, Reused, ElapsedMilliseconds);
    }

#if UNITY_6000_6_OR_NEWER || UNITY_7000_0_OR_NEWER
    [global::Unity.Scripting.LifecycleManagement.NoAutoStaticsCleanup]
#endif
    public static class CsayPlayerCompiler
    {
        public static string CompilerDirectory => Path.Combine(Path.GetDirectoryName(Application.dataPath), "CsayCompiler");
        public static bool IsAvailable => RuntimeInformation.IsOSPlatform(OSPlatform.Windows) &&
            File.Exists(Path.Combine(CompilerDirectory, "node.exe")) &&
            File.Exists(Path.Combine(CompilerDirectory, "src", "unity-player-compiler.ts"));
        public static bool HasBundledRoslyn => IsAvailable &&
            File.Exists(Path.Combine(CompilerDirectory, "Roslyn", "dotnet.exe")) &&
            File.Exists(Path.Combine(CompilerDirectory, "Roslyn", "Host.dll"));

        public static Task<CsayPlayerCompileResult> CompileSourceAsync(string sourcePath, string source, string outputPath,
            CancellationToken cancellation = default) =>
            Compile(CompilerDirectory, sourcePath, outputPath, source ?? "", cancellation);

        public static Task<CsayPlayerCompileResult> CompileFileAsync(string sourcePath, string outputPath,
            CancellationToken cancellation = default) =>
            Compile(CompilerDirectory, sourcePath, outputPath, null, cancellation);

        private static readonly object Sync = new object();
        private static readonly SemaphoreSlim Slot = new SemaphoreSlim(1, 1);
        private static readonly Dictionary<string, CancellationTokenSource> Pending =
            new Dictionary<string, CancellationTokenSource>(StringComparer.OrdinalIgnoreCase);
        private static Worker worker;
        private static Timer idle;
        private static bool closeAfterRequest;

        [RuntimeInitializeOnLoadMethod(RuntimeInitializeLoadType.SubsystemRegistration)]
        private static void Initialize()
        {
            Shutdown();
            Application.quitting -= Shutdown;
            Application.quitting += Shutdown;
        }

        public static void Shutdown()
        {
            lock (Sync)
            {
                idle?.Dispose();
                idle = null;
                // 正在编译的请求独占管道，先收完发布结果，再让下一个请求启动新进程。
                closeAfterRequest = Slot.CurrentCount == 0;
                var pending = new List<CancellationTokenSource>(Pending.Values);
                Pending.Clear();
                foreach (var request in pending) request.Cancel();
                if (Slot.CurrentCount != 0) CloseWorker();
            }
        }

        private static void CloseWorker()
        {
            worker?.Dispose();
            worker = null;
        }

        private static void ScheduleClose()
        {
            if (worker == null) return;
            var session = worker;
            Timer timer = null;
            timer = new Timer(_ =>
            {
                lock (Sync)
                {
                    if (idle != timer || worker != session || Pending.Count != 0 || Slot.CurrentCount == 0) return;
                    idle = null;
                    timer.Dispose();
                    CloseWorker();
                }
            }, null, 120000, Timeout.Infinite);
            idle = timer;
        }

        private static async Task<CsayPlayerCompileResult> Compile(string compiler, string sourcePath, string outputPath,
            string source, CancellationToken cancellation)
        {
            cancellation.ThrowIfCancellationRequested();
            if (!RuntimeInformation.IsOSPlatform(OSPlatform.Windows))
                return new CsayPlayerCompileResult(false, "随游戏分发的 Csay 编译器支持 Windows x64。");
            string input, output;
            try
            {
                input = Path.GetFullPath(sourcePath);
                output = Path.GetFullPath(outputPath);
            }
            catch (Exception ex) when (ex is IOException || ex is ArgumentException || ex is NotSupportedException)
            {
                return new CsayPlayerCompileResult(false, ex.Message);
            }
            if (!input.EndsWith(".csay", StringComparison.OrdinalIgnoreCase))
                return new CsayPlayerCompileResult(false, "源文件必须以 .csay 结尾。");
            var module = output.EndsWith(".bytes", StringComparison.OrdinalIgnoreCase)
                ? output.Substring(0, output.Length - 6) : output;
            if (!module.EndsWith(".csaycomponent.dll", StringComparison.OrdinalIgnoreCase) &&
                !module.EndsWith(".csayhot.dll", StringComparison.OrdinalIgnoreCase) &&
                !output.EndsWith(".csaybc.json", StringComparison.OrdinalIgnoreCase))
                return new CsayPlayerCompileResult(false, "请指定 .csaycomponent.dll、.csayhot.dll 或 .csaybc.json 模块。");

            using (var request = CancellationTokenSource.CreateLinkedTokenSource(cancellation))
            {
                var start = Stopwatch.GetTimestamp();
                lock (Sync)
                {
                    idle?.Dispose();
                    idle = null;
                    Pending.TryGetValue(output, out var previous);
                    Pending[output] = request;
                    previous?.Cancel();
                }
                var acquired = false;
                try
                {
                    await Slot.WaitAsync(request.Token).ConfigureAwait(false);
                    acquired = true;
                    var compiled = await Task.Run(async () =>
                    {
                        var token = request.Token;
                        token.ThrowIfCancellationRequested();
                        if (worker == null || worker.Exited || worker.Directory != compiler)
                        {
                            CloseWorker();
                            worker = new Worker(compiler);
                        }
                        if (source != null) await Save(input, source, token).ConfigureAwait(false);
                        token.ThrowIfCancellationRequested();
                        CsayPlayerCompileResult result;
                        try { result = await worker.Build(input, output, token).ConfigureAwait(false); }
                        catch { CloseWorker(); throw; }
                        if (!result.Success) token.ThrowIfCancellationRequested();
                        return result;
                    }, request.Token).ConfigureAwait(false);
                    return new CsayPlayerCompileResult(compiled.Success, compiled.Output, compiled.Reused,
                        (Stopwatch.GetTimestamp() - start) * 1000.0 / Stopwatch.Frequency);
                }
                catch (OperationCanceledException) when (!cancellation.IsCancellationRequested)
                {
                    return new CsayPlayerCompileResult(false, "编译已取消或已被新的保存请求取代。");
                }
                catch (Exception ex) when (ex is IOException || ex is UnauthorizedAccessException || ex is ArgumentException ||
                    ex is InvalidOperationException || ex is System.ComponentModel.Win32Exception)
                {
                    return new CsayPlayerCompileResult(false, ex.Message);
                }
                finally
                {
                    lock (Sync)
                    {
                        if (Pending.TryGetValue(output, out var current) && current == request) Pending.Remove(output);
                        if (acquired)
                        {
                            if (closeAfterRequest)
                            {
                                closeAfterRequest = false;
                                CloseWorker();
                            }
                            Slot.Release();
                        }
                        if (Pending.Count == 0 && Slot.CurrentCount != 0)
                        {
                            if (request.IsCancellationRequested) CloseWorker();
                            else ScheduleClose();
                        }
                    }
                }
            }
        }

        private static async Task Save(string input, string source, CancellationToken token)
        {
            if (File.Exists(input) && await File.ReadAllTextAsync(input, token).ConfigureAwait(false) == source) return;
            var staging = input + "." + Guid.NewGuid().ToString("N") + ".tmp";
            try
            {
                Directory.CreateDirectory(Path.GetDirectoryName(input));
                await File.WriteAllTextAsync(staging, source, token).ConfigureAwait(false);
                token.ThrowIfCancellationRequested();
                if (File.Exists(input)) File.Replace(staging, input, null);
                else File.Move(staging, input);
            }
            finally { File.Delete(staging); }
        }

        private sealed class Worker : IDisposable
        {
            internal readonly string Directory;
            private readonly Process process;
            private readonly StreamWriter commands;
            private string lastError;
            internal bool Exited => process.HasExited;

            internal Worker(string directory)
            {
                Directory = directory;
                var node = Path.Combine(directory, "node.exe");
                var service = Path.Combine(directory, "src", "unity-player-compiler.ts");
                if (!File.Exists(node) || !File.Exists(service))
                    throw new IOException("找不到 Csay 编译器。请在构建前开启「构建时携带 Player 编译器」并重新构建。");
                var start = new ProcessStartInfo
                {
                    FileName = node, Arguments = "\"" + service + "\"", WorkingDirectory = directory,
                    UseShellExecute = false, CreateNoWindow = true, RedirectStandardInput = true,
                    RedirectStandardOutput = true, RedirectStandardError = true,
                    StandardOutputEncoding = Encoding.UTF8, StandardErrorEncoding = Encoding.UTF8
                };
                var core = typeof(GameObject).Assembly;
                if (!string.IsNullOrEmpty(core.Location))
                    start.EnvironmentVariables["CSAY_UNITY_MANAGED"] = Path.GetDirectoryName(core.Location);
                var runtime = Array.Find(core.GetReferencedAssemblies(), reference => reference.Name == "System.Runtime");
                if (runtime != null) start.EnvironmentVariables["CSAY_UNITY_RUNTIME"] = runtime.Version.Major.ToString();
                process = Process.Start(start) ?? throw new IOException("无法启动 Csay 编译器。");
                try
                {
                    commands = process.StandardInput;
                    commands.AutoFlush = true;
                    process.ErrorDataReceived += (_, args) =>
                    {
                        if (!string.IsNullOrEmpty(args.Data)) lastError = args.Data;
                    };
                    process.BeginErrorReadLine();
                }
                catch { Dispose(); throw; }
            }

            private static string Encode(string text) => Convert.ToBase64String(Encoding.UTF8.GetBytes(text));

            private void Cancel()
            {
                try { commands.WriteLine("cancel"); }
                catch (IOException) { }
                catch (ObjectDisposedException) { }
            }

            internal async Task<CsayPlayerCompileResult> Build(string input, string output, CancellationToken token)
            {
                commands.WriteLine("build\t" + Encode(input) + "\t" + Encode(output));
                string response;
                using (token.Register(Cancel))
                    response = await process.StandardOutput.ReadLineAsync().ConfigureAwait(false);
                if (response == "ready")
                {
                    // 一旦发出 publish 就等待实际发布结果，避免把已生效的操作报告为取消。
                    commands.WriteLine(token.IsCancellationRequested ? "cancel" : "publish");
                    response = await process.StandardOutput.ReadLineAsync().ConfigureAwait(false);
                }
                if (response == null) throw new IOException("Csay 编译器意外退出。" + lastError);
                var split = response.IndexOf('\t');
                var status = split < 0 ? "" : response.Substring(0, split);
                if (status != "ok" && status != "error" && status != "cached") throw new IOException("Csay 编译器响应无效。" + response);
                try
                {
                    var text = Encoding.UTF8.GetString(Convert.FromBase64String(response.Substring(split + 1)));
                    return new CsayPlayerCompileResult(status != "error", text, status == "cached");
                }
                catch (FormatException ex) { throw new IOException("无法读取 Csay 编译器诊断。", ex); }
            }

            public void Dispose()
            {
                // 关闭管道会取消未发布的结果，并让常驻 C# 编译器退出。
                try { commands?.Dispose(); }
                catch (IOException) { }
                process.Dispose();
            }
        }
    }
}
