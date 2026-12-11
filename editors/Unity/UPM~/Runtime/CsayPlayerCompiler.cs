using System;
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

        internal CsayPlayerCompileResult(bool success, string output)
        {
            Success = success;
            Output = output;
        }
    }

    public static class CsayPlayerCompiler
    {
        public static string CompilerDirectory => Path.Combine(Path.GetDirectoryName(Application.dataPath), "CsayCompiler");
        public static bool IsAvailable => RuntimeInformation.IsOSPlatform(OSPlatform.Windows) &&
            File.Exists(Path.Combine(CompilerDirectory, "node.exe")) &&
            File.Exists(Path.Combine(CompilerDirectory, "src", "cli.ts"));

        public static Task<CsayPlayerCompileResult> CompileSourceAsync(string sourcePath, string source, string outputPath,
            CancellationToken cancellation = default) =>
            Compile(CompilerDirectory, sourcePath, outputPath, source ?? "", cancellation);

        public static Task<CsayPlayerCompileResult> CompileFileAsync(string sourcePath, string outputPath,
            CancellationToken cancellation = default) =>
            Compile(CompilerDirectory, sourcePath, outputPath, null, cancellation);

        private static async Task<CsayPlayerCompileResult> Compile(string compiler, string sourcePath, string outputPath,
            string source, CancellationToken cancellation)
        {
            try
            {
                if (!RuntimeInformation.IsOSPlatform(OSPlatform.Windows))
                    return new CsayPlayerCompileResult(false, "随游戏分发的 Csay 编译器支持 Windows x64。");
                var node = Path.Combine(compiler, "node.exe");
                var cli = Path.Combine(compiler, "src", "cli.ts");
                if (!File.Exists(node) || !File.Exists(cli))
                    return new CsayPlayerCompileResult(false, "找不到 Csay 编译器。请在 Unity 构建前开启「构建时携带 Player 编译器」。");
                var input = Path.GetFullPath(sourcePath);
                var output = Path.GetFullPath(outputPath);
                if (!input.EndsWith(".csay", StringComparison.OrdinalIgnoreCase))
                    return new CsayPlayerCompileResult(false, "源文件必须以 .csay 结尾。");
                if (source != null)
                {
                    var staging = input + "." + Guid.NewGuid().ToString("N") + ".tmp";
                    try
                    {
                        Directory.CreateDirectory(Path.GetDirectoryName(input));
                        await File.WriteAllTextAsync(staging, source, cancellation).ConfigureAwait(false);
                        if (File.Exists(input)) File.Replace(staging, input, null);
                        else File.Move(staging, input);
                    }
                    finally { File.Delete(staging); }
                }
                var start = new ProcessStartInfo
                {
                    FileName = node,
                    WorkingDirectory = Path.GetDirectoryName(input),
                    UseShellExecute = false,
                    CreateNoWindow = true,
                    RedirectStandardOutput = true,
                    RedirectStandardError = true,
                    StandardOutputEncoding = Encoding.UTF8,
                    StandardErrorEncoding = Encoding.UTF8
                };
                start.ArgumentList.Add(cli);
                start.ArgumentList.Add(input);
                start.ArgumentList.Add("--unity-hot=" + output);
                cancellation.ThrowIfCancellationRequested();
                using (var process = Process.Start(start))
                {
                    if (process == null) return new CsayPlayerCompileResult(false, "无法启动 Csay 编译器。");
                    using (cancellation.Register(() =>
                    {
                        try { if (!process.HasExited) process.Kill(); }
                        catch (InvalidOperationException) { }
                        catch (System.ComponentModel.Win32Exception) { }
                    }))
                    {
                        var stdout = process.StandardOutput.ReadToEndAsync();
                        var stderr = process.StandardError.ReadToEndAsync();
                        await Task.Run(() => process.WaitForExit()).ConfigureAwait(false);
                        var messages = (await stdout.ConfigureAwait(false) + await stderr.ConfigureAwait(false)).Trim();
                        cancellation.ThrowIfCancellationRequested();
                        return new CsayPlayerCompileResult(process.ExitCode == 0, messages);
                    }
                }
            }
            catch (Exception ex) when (ex is IOException || ex is UnauthorizedAccessException ||
                ex is ArgumentException || ex is System.ComponentModel.Win32Exception)
            {
                return new CsayPlayerCompileResult(false, ex.Message);
            }
        }
    }
}
