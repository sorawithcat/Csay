#if UNITY_EDITOR
using System;
using System.Diagnostics;
using System.IO;
using System.IO.Compression;
using System.Linq;
using System.Reflection;
using System.Runtime.InteropServices;
using UnityEditor;
using UnityEngine;
using Debug = UnityEngine.Debug;
using PackageInfo = UnityEditor.PackageManager.PackageInfo;

namespace Csay.UnityIntegration
{
internal static class CsayUpm
{
    private const string LegacyAsset = "Assets/Editor/CsayImporter.cs";
    private const string GenerationSessionKey = "Csay.Unity.PackageGeneration";
    private const string MigrationSessionKey = "Csay.Unity.LegacyMigrationAttempted";
    private static string LegacyPath => Path.Combine(CsayEditor.ProjectRoot, LegacyAsset);
    internal static bool HasLegacyImporter => File.Exists(LegacyPath);
    private static readonly Lazy<PropertyInfo> LegacyGeneration = new Lazy<PropertyInfo>(() =>
        AppDomain.CurrentDomain.GetAssemblies()
            .Select(assembly => assembly.GetType("CsayEditor", false)?.GetProperty("IsGenerating", BindingFlags.Static | BindingFlags.NonPublic))
            .FirstOrDefault(property => property?.PropertyType == typeof(bool)));
    private static readonly Lazy<PackageInfo> PackageMetadata = new Lazy<PackageInfo>(() =>
        PackageInfo.FindForAssembly(typeof(CsayUpm).Assembly) ??
        throw new InvalidOperationException("Unity 无法识别 Csay 包，请通过 Package Manager 安装。"));
    internal static PackageInfo Package => PackageMetadata.Value;
    private static string Toolchain => Path.Combine(Package.resolvedPath, "Toolchain~");
    internal static string CompilerFile => Path.Combine(Toolchain, "src", "cli.ts");
    internal static string Quote(string path) => "\"" + path + "\"";

    internal static bool InitializeGeneration()
    {
        SessionState.EraseBool(MigrationSessionKey);
        var identity = Package.version + "|" + Package.resolvedPath;
        if (SessionState.GetString(GenerationSessionKey, "") == identity) return false;
        SessionState.SetString(GenerationSessionKey, identity);
        return true;
    }

    internal static string ResolveNode()
    {
        if (Application.platform != RuntimePlatform.WindowsEditor || RuntimeInformation.OSArchitecture != Architecture.X64)
            throw new PlatformNotSupportedException("Csay Unity 包内置的工具链需要 64 位 Windows（x64）。");

        var archive = Directory.GetFiles(Toolchain, "node-v*-win-x64.zip").SingleOrDefault();
        if (archive == null || !File.Exists(CompilerFile))
            throw new IOException("Csay Unity 包缺少编译器或便携 Node.js，请重新安装完整的包。");

        var destination = Path.Combine(CsayEditor.ProjectRoot, "Library", "Csay", Package.version,
            Path.GetFileNameWithoutExtension(archive));
        var executable = Path.Combine(destination, "node.exe");
        if (File.Exists(executable)) return executable;

        Directory.CreateDirectory(destination);
        var temporary = Path.Combine(destination, Guid.NewGuid().ToString("N") + ".tmp");
        try
        {
            using (var input = new ZipArchive(File.OpenRead(archive), ZipArchiveMode.Read))
            {
                var entry = input.GetEntry("node.exe") ??
                    throw new InvalidDataException("便携 Node.js 压缩包缺少 node.exe。");
                using var source = entry.Open();
                using var target = File.Create(temporary);
                source.CopyTo(target);
            }
            File.Move(temporary, executable);
            return executable;
        }
        finally
        {
            if (File.Exists(temporary)) File.Delete(temporary);
        }
    }

    internal static void OpenEditor(string file, int line, int column)
    {
        try
        {
            var launcher = Path.Combine(Toolchain, "tools", "editor.mjs");
            var start = new ProcessStartInfo
            {
                FileName = ResolveNode(),
                Arguments = FormattableString.Invariant($"{Quote(launcher)} {Quote(file)} --line={line} --column={column}"),
                WorkingDirectory = CsayEditor.ProjectRoot,
                UseShellExecute = false,
                CreateNoWindow = true,
            };
            start.EnvironmentVariables["CSAY_EDITOR_STATE_DIR"] =
                Path.Combine(CsayEditor.ProjectRoot, "Library", "Csay", "Editor");
            using var process = Process.Start(start);
            if (process == null) throw new InvalidOperationException("无法启动 Csay 编辑器。");
        }
        catch (Exception error)
        {
            Debug.LogError("无法打开 Csay 编辑器：" + error.Message);
        }
    }

    [MenuItem("Csay/打开编辑器", true)]
    private static bool CanOpenEditor() => !HasLegacyImporter;

    [MenuItem("Csay/打开编辑器")]
    private static void OpenProjectEditor() => OpenEditor(Application.dataPath, 0, 0);

    [MenuItem("Csay/Package Manager/复制 PowerShell 命令")]
    private static void CopyCompilerCommand()
    {
        try
        {
            EditorGUIUtility.systemCopyBuffer =
                $"function csay {{ & {PowerShellLiteral(ResolveNode())} {PowerShellLiteral(CompilerFile)} @args }}";
            Debug.Log("已复制 Csay 命令。粘贴到 PowerShell 后，可在该窗口中运行 csay。");
        }
        catch (Exception error)
        {
            Debug.LogError("无法准备 Csay 命令。" + error.Message);
        }
    }

    private static string PowerShellLiteral(string path) => "'" + path.Replace("'", "''") + "'";

    [MenuItem("Csay/迁移到 Package Manager", true)]
    private static bool CanMigrate() => HasLegacyImporter && !EditorApplication.isCompiling &&
        !EditorApplication.isUpdating && !EditorApplication.isPlayingOrWillChangePlaymode &&
        !CsayEditor.IsGenerating && !(LegacyGeneration.Value?.GetValue(null) is true);

    internal static void QueueMigration()
    {
        if (SessionState.GetBool(MigrationSessionKey, false)) return;
        EditorApplication.delayCall += TryAutomaticMigration;
    }

    private static void TryAutomaticMigration()
    {
        EditorApplication.update -= TryAutomaticMigration;
        if (!HasLegacyImporter || SessionState.GetBool(MigrationSessionKey, false)) return;
        if (CanMigrate()) Migrate();
        else EditorApplication.update += TryAutomaticMigration;
    }

    [MenuItem("Csay/迁移到 Package Manager")]
    private static void Migrate()
    {
        if (!CanMigrate()) return;
        EditorApplication.update -= TryAutomaticMigration;
        SessionState.SetBool(MigrationSessionKey, true);
        try
        {
            var source = File.ReadAllText(LegacyPath);
            if (!source.Contains("class CsayAssetPostprocessor : AssetPostprocessor") ||
                !source.Contains("class CsayEditor") || !source.Contains("UserSettings/CsayCli.txt"))
                throw new IOException(LegacyAsset + " 不是可识别的 Csay 导入器。");
            VerifyToolchain();

            var folder = Path.Combine(CsayEditor.ProjectRoot, "UserSettings", "CsayUpmBackups",
                DateTime.UtcNow.ToString("yyyyMMdd-HHmmss-fff"));
            Directory.CreateDirectory(folder);
            var backup = Path.Combine(folder, Path.GetFileName(LegacyPath));
            File.Copy(LegacyPath, backup);
            var hasMeta = File.Exists(LegacyPath + ".meta");
            if (hasMeta) File.Copy(LegacyPath + ".meta", backup + ".meta");

            SessionState.EraseString(GenerationSessionKey);
            try
            {
                if (!AssetDatabase.DeleteAsset(LegacyAsset)) throw new IOException("Unity 无法移除旧导入器。");
            }
            catch (Exception error)
            {
                if (!File.Exists(LegacyPath)) File.Copy(backup, LegacyPath);
                if (hasMeta && !File.Exists(LegacyPath + ".meta")) File.Copy(backup + ".meta", LegacyPath + ".meta");
                throw new IOException(error.Message + " 备份已保存在 " + folder, error);
            }
            Debug.Log("Csay 导入器备份已保存：" + folder + "。Unity 重新加载程序集后会启用包内导入器。");
        }
        catch (Exception error)
        {
            Debug.LogError("Csay 迁移失败：" + error.Message + " 处理后可从「Csay → 迁移到 Package Manager」重试。");
        }
    }

    private static void VerifyToolchain()
    {
        var result = CsayEditor.RunCompiler(new ProcessStartInfo
        {
            FileName = ResolveNode(),
            Arguments = Quote(CompilerFile) + " --version",
            WorkingDirectory = CsayEditor.ProjectRoot,
            UseShellExecute = false,
            CreateNoWindow = true,
            RedirectStandardOutput = true,
            RedirectStandardError = true,
        }, 8000);
        if (result.ExitCode != 0 || result.Output.Trim() != "Csay " + Package.version)
            throw new IOException("包内 Csay 编译器无法启动或版本不匹配。\n" + result.Error.Trim());
    }
}
}
#endif
