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

        public void OnPostprocessBuild(BuildReport report)
        {
            if (!EditorPrefs.GetBool(Setting) || report.summary.platform != BuildTarget.StandaloneWindows64) return;
            var directory = Path.GetDirectoryName(Path.GetFullPath(report.summary.outputPath));
            var target = Path.Combine(directory, "CsayCompiler");
            var temporary = target + "." + Guid.NewGuid().ToString("N") + ".tmp";
            var previous = temporary + ".previous";
            try
            {
                if (Directory.Exists(target) && (!File.Exists(Path.Combine(target, Marker)) ||
                    (File.GetAttributes(target) & FileAttributes.ReparsePoint) != 0))
                    throw new IOException("构建目录下已有不属于 Csay 的 CsayCompiler 文件夹。");
                Directory.CreateDirectory(temporary);
                var sources = Path.GetDirectoryName(CsayUpm.CompilerFile);
                CopyDirectory(sources, Path.Combine(temporary, "src"));
                File.Copy(Path.Combine(Path.GetDirectoryName(sources), "package.json"), Path.Combine(temporary, "package.json"));
                File.Copy(CsayUpm.ResolveNode(), Path.Combine(temporary, "node.exe"));
                File.Copy(Path.Combine(CsayUpm.Package.resolvedPath, "LICENSE.md"), Path.Combine(temporary, "Csay LICENSE.md"));
                File.Copy(Path.Combine(CsayUpm.Package.resolvedPath, "Third Party Notices.md"), Path.Combine(temporary, "Node.js LICENSE.md"));
                File.WriteAllText(Path.Combine(temporary, Marker), CsayUpm.Package.version);
                if (Directory.Exists(target)) Directory.Move(target, previous);
                try { Directory.Move(temporary, target); }
                catch
                {
                    if (Directory.Exists(previous) && !Directory.Exists(target)) Directory.Move(previous, target);
                    throw;
                }
                if (Directory.Exists(previous)) Directory.Delete(previous, true);
                Debug.Log("Csay Player 编译器已随游戏输出：" + target);
            }
            catch (Exception ex)
            {
                throw new BuildFailedException("无法随游戏分发 Csay 编译器。" + ex.Message);
            }
            finally
            {
                if (Directory.Exists(temporary)) Directory.Delete(temporary, true);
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
