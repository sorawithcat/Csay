// 仅替代 Editor 的构建通知、菜单和包路径。文件布置、进程调用、验证和切换走真实的构建回调。
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using Csay.UnityIntegration;
using UnityEditor;
using UnityEditor.Build;
using UnityEditor.Build.Reporting;

namespace UnityEngine
{
    internal static class Debug
    {
        public static void Log(string value) => Console.WriteLine(value);
        public static void LogWarning(string value) => Console.WriteLine(value);
    }
}

namespace UnityEditor
{
    internal enum BuildTarget { StandaloneWindows64 }
    internal enum ScriptingImplementation { IL2CPP, CoreCLR }
    internal static class PlayerSettings
    {
        public static ScriptingImplementation Backend;
        public static ScriptingImplementation GetScriptingBackend(NamedBuildTarget target) => Backend;
    }
    internal class MenuItem : Attribute { public MenuItem(string path, bool validate = false) {} }
    internal static class Menu { public static void SetChecked(string path, bool selected) {} }
    internal static class EditorPrefs
    {
        private static readonly Dictionary<string, bool> Settings = new Dictionary<string, bool>();
        public static bool GetBool(string key) => Settings.TryGetValue(key, out var value) && value;
        public static void SetBool(string key, bool value) => Settings[key] = value;
    }
}

namespace UnityEditor.Build
{
    internal enum NamedBuildTarget { Standalone }
    internal interface IPostprocessBuildWithReport { int callbackOrder { get; } void OnPostprocessBuild(BuildReport report); }
    internal class BuildFailedException : Exception { public BuildFailedException(string message) : base(message) {} }
}

namespace UnityEditor.Build.Reporting
{
    internal class BuildReport
    {
        public (BuildTarget platform, string outputPath) summary = (BuildTarget.StandaloneWindows64, Path.GetFullPath("游戏 1.exe"));
    }
}

internal static class CsayUpm
{
    internal static (string version, string resolvedPath) Package = ("test", Path.GetFullPath("Toolchain~"));
    internal static string CompilerFile => Path.Combine(Package.resolvedPath, "src", "cli.ts");
    internal static string ResolveNode() => Path.Combine(Package.resolvedPath, "node.exe");
    internal static string Quote(string file) => "\"" + file + "\"";
}

internal static class CsayEditor
{
    internal static string ProjectRoot => Environment.CurrentDirectory;
    internal static Action BeforeRun;
    internal static (int ExitCode, string Output, string Error) RunCompiler(ProcessStartInfo start, int timeout)
    {
        if (start.FileName != CsayUpm.ResolveNode() || start.WorkingDirectory != Path.GetDirectoryName(start.FileName))
            throw new InvalidOperationException("构建时不应占用暂存目录的可执行文件或工作目录");
        BeforeRun?.Invoke();
        using var process = Process.Start(start);
        var stdout = process.StandardOutput.ReadToEndAsync();
        var stderr = process.StandardError.ReadToEndAsync();
        if (!process.WaitForExit(timeout)) throw new TimeoutException();
        return (process.ExitCode, stdout.Result, stderr.Result);
    }
}

internal static class BuildHost
{
    public static void Main()
    {
        var report = new BuildReport();
        var callback = new CsayPlayerCompilerBuild();
        var setting = "Csay.PlayerCompiler." + CsayEditor.ProjectRoot;
        var host = Path.Combine("CsayCompiler", "Roslyn", "Host.dll");
        callback.OnPostprocessBuild(report);
        if (Directory.Exists("CsayCompiler")) throw new Exception("未开启携带编译器却改变了输出");
        EditorPrefs.SetBool(setting, true);
        PlayerSettings.Backend = ScriptingImplementation.IL2CPP;
        callback.OnPostprocessBuild(report);
        if (File.Exists(host)) throw new Exception("字节码平台不需要 Roslyn");
        PlayerSettings.Backend = ScriptingImplementation.CoreCLR;
        EditorPrefs.SetBool(setting + ".Slim", true);
        callback.OnPostprocessBuild(report);
        if (File.Exists(host)) throw new Exception("精简构建携带了 Roslyn");
        EditorPrefs.SetBool(setting + ".Slim", false);
        var path = Environment.GetEnvironmentVariable("PATH");
        try
        {
            Environment.SetEnvironmentVariable("PATH", Environment.SystemDirectory);
            callback.OnPostprocessBuild(report);
            if (File.Exists(host) || !File.Exists(Path.Combine("CsayCompiler", "node.exe")))
                throw new Exception("缺少 SDK 时没有保留精简编译器");
        }
        finally { Environment.SetEnvironmentVariable("PATH", path); }
        callback.OnPostprocessBuild(report);
        if (!File.Exists(host)) throw new Exception("没有随游戏分发 Roslyn");
        FileStream held = null;
        System.Threading.Tasks.Task release = null;
        CsayEditor.BeforeRun = () =>
        {
            var staging = Directory.GetDirectories(".", "CsayCompiler.*.tmp");
            if (staging.Length != 1) throw new Exception("没有唯一的构建暂存目录");
            held = File.OpenRead(Path.Combine(staging[0], "node.exe"));
            release = System.Threading.Tasks.Task.Delay(120).ContinueWith(_ => held.Dispose());
            throw new IOException("模拟编译宿主生成失败");
        };
        try
        {
            callback.OnPostprocessBuild(report);
            throw new Exception("编译失败时错误发布了暂存目录");
        }
        catch (BuildFailedException error) when (error.Message.Contains("模拟编译宿主生成失败")) {}
        finally
        {
            CsayEditor.BeforeRun = null;
            release?.GetAwaiter().GetResult();
        }
        if (!File.Exists(host) || Directory.GetDirectories(".", "CsayCompiler.*.tmp").Length != 0)
            throw new Exception("文件短暂占用后没有清理暂存目录或丢失了旧编译器");
        Console.WriteLine("暂存文件短暂占用、原始构建错误和旧编译器保留通过");
        var managed = Path.Combine("游戏 1_Data", "Managed");
        Directory.Move(managed, "备份");
        try
        {
            callback.OnPostprocessBuild(report);
            throw new Exception("缺失 Player 程序集时发布了无效编译器");
        }
        catch (BuildFailedException error) when (error.Message.Contains("CoreModule")) {}
        if (!File.Exists(host)) throw new Exception("构建失败后丢失了原编译器");
        foreach (var folder in Directory.GetDirectories("."))
            if (Path.GetFileName(folder).StartsWith("CsayCompiler.", StringComparison.Ordinal))
                throw new Exception("未清理暂存目录 " + folder);
        Console.WriteLine("Player 编译器开关、字节码、精简模式、完整构建与失败保留通过");
    }
}
