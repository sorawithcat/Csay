#if UNITY_EDITOR
using System;
using System.IO;
using UnityEditor;
using UnityEditor.Build;
using UnityEditor.Build.Reporting;
using UnityEngine;

namespace Csay.UnityIntegration
{
    internal sealed class CsayPlayerCompilerBuild : IPostprocessBuildWithReport
    {
        private const string Menu = "Csay/Package Manager/构建时携带 Player 编译器";
        private const string Marker = ".csay-player-compiler";
        private static string Setting => "Csay.PlayerCompiler." + CsayEditor.ProjectRoot;
        public int callbackOrder => 0;

        [MenuItem(Menu)]
        private static void Toggle() => EditorPrefs.SetBool(Setting, !EditorPrefs.GetBool(Setting));

        [MenuItem(Menu, true)]
        private static bool ValidateMenu()
        {
            UnityEditor.Menu.SetChecked(Menu, EditorPrefs.GetBool(Setting));
            return true;
        }

#if UNITY_7000_0_OR_NEWER
        private const string SlimMenu = "Csay/Package Manager/精简 Player 编译器（设计机需 SDK）";
        private static string SlimSetting => Setting + ".Slim";

        [MenuItem(SlimMenu)]
        private static void ToggleSlim() => EditorPrefs.SetBool(SlimSetting, !EditorPrefs.GetBool(SlimSetting));

        [MenuItem(SlimMenu, true)]
        private static bool ValidateSlim()
        {
            UnityEditor.Menu.SetChecked(SlimMenu, EditorPrefs.GetBool(SlimSetting));
            return EditorPrefs.GetBool(Setting);
        }

        private static void IncludeRoslyn(string staging, string player, string node)
        {
            if (PlayerSettings.GetScriptingBackend(NamedBuildTarget.Standalone) != ScriptingImplementation.CoreCLR) return;
            if (EditorPrefs.GetBool(SlimSetting))
            {
                Debug.Log("已选择精简编译器，设计机在游戏内生成 DLL 需要安装匹配的 .NET SDK。");
                return;
            }
            var data = Path.Combine(Path.GetDirectoryName(player), Path.GetFileNameWithoutExtension(player) + "_Data");
            var core = Path.Combine(data, "Managed", "UnityEngine.CoreModule.dll");
            if (!File.Exists(core))
            {
                var matches = Directory.Exists(data)
                    ? Directory.GetFiles(data, "UnityEngine.CoreModule.dll", SearchOption.AllDirectories)
                    : Array.Empty<string>();
                if (matches.Length != 1) throw new IOException("无法在 Player 中唯一定位 UnityEngine.CoreModule.dll。");
                core = matches[0];
            }
            var script = Path.Combine(staging, "src", "prepare-player-compiler.ts");
            var result = CsayEditor.RunCompiler(new System.Diagnostics.ProcessStartInfo
            {
                // 不从即将改名的暂存目录运行 node.exe，也不把它设为工作目录。
                FileName = node,
                Arguments = CsayUpm.Quote(script) + " " + CsayUpm.Quote(Path.Combine(staging, "Roslyn")) + " " + CsayUpm.Quote(core),
                WorkingDirectory = Path.GetDirectoryName(node), UseShellExecute = false, CreateNoWindow = true,
                RedirectStandardOutput = true, RedirectStandardError = true,
                StandardOutputEncoding = System.Text.Encoding.UTF8, StandardErrorEncoding = System.Text.Encoding.UTF8
            }, 120000);
            if (result.ExitCode == 2 && !Directory.Exists(Path.Combine(staging, "Roslyn")))
            {
                Debug.LogWarning("构建机未找到 .NET 8 或更新版 SDK，已沿用精简 Player 编译器。设计机生成 DLL 仍需 SDK。要免安装，请在构建机安装匹配的 x64 SDK 后重新构建。");
                return;
            }
            if (result.ExitCode != 0)
                throw new IOException(result.Error.Trim() + " 若设计机已安装 SDK，可在 Csay → Package Manager 选择精简 Player 编译器。");
            Debug.Log(result.Output.Trim());
        }
#endif

        public void OnPostprocessBuild(BuildReport report)
        {
            if (report.summary.platform != BuildTarget.StandaloneWindows64) return;
            var directory = Path.GetDirectoryName(Path.GetFullPath(report.summary.outputPath));
            var target = Path.Combine(directory, "CsayCompiler");
            if (!EditorPrefs.GetBool(Setting))
            {
                if (File.Exists(Path.Combine(target, Marker)))
                    Debug.LogWarning("已关闭携带 Player 编译器，但输出目录中仍有上次构建的 CsayCompiler。请移走该目录或使用新的构建目录。");
                return;
            }
            var temporary = target + "." + Guid.NewGuid().ToString("N") + ".tmp";
            var previous = temporary + ".previous";
            try
            {
                if (Directory.Exists(target) && (!File.Exists(Path.Combine(target, Marker)) ||
                    (File.GetAttributes(target) & FileAttributes.ReparsePoint) != 0))
                    throw new IOException("构建目录下已有不属于 Csay 的 CsayCompiler 文件夹。");
                Directory.CreateDirectory(temporary);
                var sources = Path.GetDirectoryName(CsayUpm.CompilerFile);
                foreach (var file in new[] { "unity-player-compiler.ts", "roslyn-host.ts", "roslyn-host.cs.txt" })
                    if (!File.Exists(Path.Combine(sources, file)))
                        throw new IOException($"当前包缺少 Player 编译服务文件 {file}，请重新安装完整的 Csay 包。");
                CopyDirectory(sources, Path.Combine(temporary, "src"));
                File.Copy(Path.Combine(Path.GetDirectoryName(sources), "package.json"), Path.Combine(temporary, "package.json"));
                var node = CsayUpm.ResolveNode();
                File.Copy(node, Path.Combine(temporary, "node.exe"));
                File.Copy(Path.Combine(CsayUpm.Package.resolvedPath, "LICENSE.md"), Path.Combine(temporary, "Csay LICENSE.md"));
                File.Copy(Path.Combine(CsayUpm.Package.resolvedPath, "Third Party Notices.md"), Path.Combine(temporary, "Node.js LICENSE.md"));
#if UNITY_7000_0_OR_NEWER
                IncludeRoslyn(temporary, Path.GetFullPath(report.summary.outputPath), node);
#endif
                File.WriteAllText(Path.Combine(temporary, Marker), CsayUpm.Package.version);
                if (Directory.Exists(target)) RetryFileOperation(() => Directory.Move(target, previous));
                try { RetryFileOperation(() => Directory.Move(temporary, target)); }
                catch (Exception publish)
                {
                    if (Directory.Exists(previous) && !Directory.Exists(target))
                    {
                        try { RetryFileOperation(() => Directory.Move(previous, target)); }
                        catch (Exception restore)
                        {
                            throw new IOException($"{publish.Message} 还原旧编译器失败，原目录保留在 {previous}。{restore.Message}", restore);
                        }
                    }
                    throw;
                }
                Cleanup(previous);
                Debug.Log("Csay Player 编译器已随游戏输出：" + target);
            }
            catch (Exception ex)
            {
                throw new BuildFailedException("无法随游戏分发 Csay 编译器。" + ex.Message);
            }
            finally
            {
                Cleanup(temporary);
            }
        }

        private static void RetryFileOperation(Action action)
        {
            for (int attempt = 0; ; attempt++)
            {
                try { action(); return; }
                catch (Exception ex) when (attempt < 5 && IsFileBusy(ex))
                {
                    System.Threading.Thread.Sleep(25 << attempt);
                }
            }
        }

        private static bool IsFileBusy(Exception ex)
        {
            if (!(ex is IOException || ex is UnauthorizedAccessException)) return false;
            int code = ex.HResult & 0xffff;
            return code == 5 || code == 32 || code == 33 || code == 145;
        }

        private static void Cleanup(string directory)
        {
            if (!Directory.Exists(directory)) return;
            try { RetryFileOperation(() => Directory.Delete(directory, true)); }
            catch (Exception ex) when (ex is IOException || ex is UnauthorizedAccessException)
            {
                Debug.LogWarning($"未能清理 Csay 编译器暂存目录 {directory}。{ex.Message}");
            }
        }

        private static void CopyDirectory(string source, string target)
        {
            Directory.CreateDirectory(target);
            foreach (var file in Directory.GetFiles(source)) File.Copy(file, Path.Combine(target, Path.GetFileName(file)));
            foreach (var folder in Directory.GetDirectories(source))
                CopyDirectory(folder, Path.Combine(target, Path.GetFileName(folder)));
        }
    }
}
#endif
