#if UNITY_6000_3_OR_NEWER || UNITY_7000_0_OR_NEWER
#define CSAY_ENTITY_ID
#endif
#if UNITY_EDITOR
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Linq;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading.Tasks;
using UnityEditor;
using UnityEditor.Callbacks;
using UnityEditor.Compilation;
using UnityEditor.SceneManagement;
using UnityEngine;
using Debug = UnityEngine.Debug;
using Object = UnityEngine.Object;

public static class CsayEditor
{
    private const string OutputDirectory = "Assets/CsayGenerated";
    private const string RuntimeFile = "CsayUnity运行时.cs";
    private const string GeneratedMarker = "// 由 Csay 生成";
    private const string SourceMarker = "// Csay 源文件 GUID ";
    private const string CliSettings = "UserSettings/CsayCli.txt";
    private const string InitialGeneration = "UserSettings/CsayGenerate.pending";
    private const string CacheFile = "Library/CsayGeneration.json";
    private const string GenerationFeedback = "Library/CsayEditorGeneration.json";
    private const string CompilationFeedback = "Library/CsayEditorCompilation.json";
    private static readonly Regex DiagnosticPattern = new Regex(
        @"^(?:(?:错误|提示)：(?:(?<source>.+?)：)?|C# 后端暂时不支持：)?第\s*(?<line>\d+)\s*行，第\s*(?<column>\d+)\s*列\s*—\s*(?<message>.+)");
    private static readonly HashSet<string> ChangedSources = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
    private static bool regenerate;
    private static bool forceNext;
    private static readonly List<EditorDiagnostic> CompilerFeedback = new List<EditorDiagnostic>();
    private static bool compilerHasErrors;

    [Serializable]
    private sealed class EditorDiagnostic
    {
        public string file;
        public int line;
        public int column;
        public string message;
        public string severity;
    }

    [Serializable]
    private sealed class EditorFeedback
    {
        public string state;
        public string message;
        public string[] files;
        public EditorDiagnostic[] diagnostics;
        public long time;
    }

    [Serializable]
    private sealed class InputStamp
    {
        public string path = null;
        public long modified = 0;
        public long size = 0;
    }

    [Serializable]
    private sealed class GeneratedSource
    {
        public string guid;
        public string source;
        public InputStamp[] inputs = null;
        public string[] outputs;
    }

    [Serializable]
    private sealed class GenerationCache
    {
        public string compiler;
        public long compilerWriteTime;
        public GeneratedSource[] scripts;
    }

    private static string AssetsRoot => Path.GetFullPath(Application.dataPath);
    internal static string ProjectRoot => Path.GetDirectoryName(AssetsRoot);
    internal static bool IsGenerating { get; private set; }

    [InitializeOnLoadMethod]
    private static void GenerateAfterSetup()
    {
        CompilationPipeline.compilationStarted += _ =>
        {
            CompilerFeedback.Clear();
            compilerHasErrors = false;
            WriteFeedback(CompilationFeedback, "compiling", "Unity 正在编译 C#");
        };
        CompilationPipeline.assemblyCompilationFinished += RecordCompilerFeedback;
        CompilationPipeline.compilationFinished += _ => WriteFeedback(CompilationFeedback,
            compilerHasErrors ? "error" : "ready", compilerHasErrors ? "Unity 编译有错误" : "Unity 编译完成", diagnostics: CompilerFeedback);
        if (File.Exists(Path.Combine(ProjectRoot, InitialGeneration))) QueueGeneration();
    }

    private static void WriteFeedback(string relativePath, string state, string message,
        IEnumerable<string> files = null, IEnumerable<EditorDiagnostic> diagnostics = null)
    {
        var path = Path.Combine(ProjectRoot, relativePath);
        var temporary = path + ".tmp";
        try
        {
            Directory.CreateDirectory(Path.GetDirectoryName(path));
            File.WriteAllText(temporary, JsonUtility.ToJson(new EditorFeedback
            {
                state = state, message = message, files = files?.ToArray() ?? Array.Empty<string>(),
                diagnostics = diagnostics?.ToArray() ?? Array.Empty<EditorDiagnostic>(),
                time = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds()
            }));
            if (File.Exists(path)) File.Replace(temporary, path, null);
            else File.Move(temporary, path);
        }
        catch (IOException error) { Debug.LogWarning($"Csay 编辑器无法记录 Unity 反馈：{error.Message}"); }
        catch (UnauthorizedAccessException error) { Debug.LogWarning($"Csay 编辑器无法记录 Unity 反馈：{error.Message}"); }
    }

    private static void RecordCompilerFeedback(string assembly, CompilerMessage[] messages)
    {
        foreach (var message in messages)
        {
            var isError = message.type == CompilerMessageType.Error;
            compilerHasErrors |= isError;
            if (string.IsNullOrEmpty(message.file)) continue;
            string file;
            try { file = Path.GetFullPath(Path.Combine(ProjectRoot, message.file)); }
            catch (ArgumentException) { continue; }
            catch (NotSupportedException) { continue; }
            var line = message.line;
            var csay = file.EndsWith(".csay", StringComparison.OrdinalIgnoreCase);
            if (!csay)
            {
                var path = AssetPath(file);
                if (!path.StartsWith(OutputDirectory + "/", StringComparison.OrdinalIgnoreCase)) continue;
                if (File.Exists(file) && ReadOwnership(file, out var owner) && !string.IsNullOrEmpty(owner))
                {
                    var source = AssetDatabase.GUIDToAssetPath(owner);
                    if (!string.IsNullOrEmpty(source)) file = Path.Combine(ProjectRoot, source);
                }
                line = 0;
            }
            CompilerFeedback.Add(new EditorDiagnostic
            {
                file = file, line = line, column = 1, severity = isError ? "error" : "warning",
                message = csay ? message.message : $"{message.file}:{message.line} · {message.message}"
            });
        }
    }

    internal static string AssetPath(string file) => Path.GetRelativePath(ProjectRoot, file).Replace('\\', '/');

    internal static void QueueChangedSources(params string[][] changes)
    {
        var project = ProjectRoot;
        var found = false;
        foreach (var paths in changes)
        foreach (var path in paths)
        {
            if (!path.EndsWith(".csay", StringComparison.OrdinalIgnoreCase)) continue;
            ChangedSources.Add(Path.GetFullPath(Path.Combine(project, path)));
            found = true;
        }
        if (found) QueueGeneration();
    }

    private static void QueueGeneration()
    {
        if (IsGenerating)
        {
            regenerate = true;
            return;
        }
        EditorApplication.delayCall -= GeneratePending;
        EditorApplication.delayCall += GeneratePending;
    }

    [MenuItem("Csay/重新生成全部脚本")]
    public static void GenerateAll() => GenerateScripts(force: true);

    private static void GeneratePending() => GenerateScripts(force: false);

    private static async void GenerateScripts(bool force)
    {
        EditorApplication.delayCall -= GeneratePending;
        if (IsGenerating)
        {
            regenerate = true;
            forceNext |= force;
            return;
        }

        var root = ProjectRoot;
        var destination = Path.GetFullPath(Path.Combine(root, OutputDirectory));
        var staging = Path.Combine(root, "Temp", "Csay-" + Guid.NewGuid().ToString("N"));
        var interactive = !Application.isBatchMode;
        var reloadLocked = false;
        var progress = -1;
        var generatedSuccessfully = false;
        IsGenerating = true;

        try
        {
            var pending = Path.Combine(root, InitialGeneration);
            force = force || forceNext || File.Exists(pending);
            forceNext = false;
            var sources = Directory.GetFiles(AssetsRoot, "*.csay", SearchOption.AllDirectories);
            Array.Sort(sources, StringComparer.Ordinal);
            var owners = new Dictionary<string, string>(StringComparer.Ordinal);
            foreach (var file in sources)
            {
                var sourcePath = AssetPath(file);
                var guid = AssetDatabase.AssetPathToGUID(sourcePath);
                if (string.IsNullOrEmpty(guid))
                    throw new IOException($"Unity 尚未导入 {sourcePath}。请刷新项目后重新生成。");

                owners.Add(guid, file);
            }

            var cli = ResolveCli(root);
            var cliWriteTime = File.GetLastWriteTimeUtc(cli).Ticks;
            var cacheFile = Path.Combine(root, CacheFile);
            var previous = force ? null : ReadGenerationCache(cacheFile, cli, cliWriteTime, owners, destination);
            var diskInputs = new Dictionary<string, FileInfo>(StringComparer.Ordinal);
            var selected = previous == null ? owners : owners.Where(pair => previous[pair.Key].inputs.Any(input =>
                ChangedSources.Contains(input.path) || !MatchesDisk(input, diskInputs)))
                .ToDictionary(pair => pair.Key, pair => pair.Value, StringComparer.Ordinal);
            if (previous != null && selected.Count == 0)
            {
                WriteFeedback(GenerationFeedback, "ready", "现有 C# 生成文件已是最新", sources);
                ChangedSources.Clear();
                return;
            }

            if (previous == null)
            {
                var legacyFolders = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
                foreach (var file in sources)
                {
                    var legacyName = LegacyOutputName(file);
                    if (Directory.Exists(Path.Combine(destination, legacyName)) && !legacyFolders.Add(legacyName))
                        throw new IOException($"多个源文件对应同一个旧生成目录，无法确定要迁移的引用：{legacyName}");
                }
                if (File.Exists(cacheFile)) File.Delete(cacheFile);
            }
            Directory.CreateDirectory(staging);
            WriteFeedback(GenerationFeedback, "generating", $"正在为 {selected.Count} 个源码文件生成 C#", selected.Values);
            var windows = Application.platform == RuntimePlatform.WindowsEditor;
            if (interactive)
            {
                progress = Progress.Start("Csay 正在生成 C#", $"处理 {selected.Count} 个 .csay 文件", Progress.Options.Indefinite);
                EditorApplication.LockReloadAssemblies();
                reloadLocked = true;
            }
            // 批处理的 -executeMethod 需要在返回前写完生成文件。
            var failures = interactive ? await Task.Run(CompileSources) : CompileSources();
            if (regenerate)
            {
                forceNext |= force;
                return;
            }
            if (failures.Count > 0)
            {
                var diagnostics = new List<EditorDiagnostic>();
                foreach (var failure in failures) LogFailure(failure.File, failure.Output, failure.Error, diagnostics);
                WriteFeedback(GenerationFeedback, "error", $"{failures.Count} 个源码文件生成失败", selected.Values, diagnostics);
                Debug.LogError($"Csay：{failures.Count} 个源码文件生成失败，已保留上次生成的脚本。");
                return;
            }

            var generated = new List<GeneratedSource>();
            foreach (var pair in selected)
            {
                var dependencies = Path.Combine(staging, pair.Key, "dependencies.json");
                if (!File.Exists(dependencies)) break;
                var info = JsonUtility.FromJson<GeneratedSource>(File.ReadAllText(dependencies));
                info.guid = pair.Key;
                info.source = pair.Value;
                generated.Add(info);
            }
            var hasDependencyInfo = generated.Count == selected.Count;
            if (!hasDependencyInfo && previous != null)
            {
                forceNext = regenerate = true;
                return;
            }

            diskInputs.Clear();
            if (generated.Any(script => script.inputs.Any(input => !MatchesDisk(input, diskInputs))))
            {
                regenerate = true;
                return;
            }

            var priorOutputs = previous?.Values.Where(script => selected.ContainsKey(script.guid)).SelectMany(script => script.outputs);
            var outputs = PublishScripts(staging, destination, selected, priorOutputs, out var written);
            if (written)
            {
                if (progress >= 0) Progress.SetDescription(progress, "已生成 C#，交给 Unity 编译");
                AssetDatabase.Refresh();
            }
            if (hasDependencyInfo)
            {
                foreach (var script in generated) script.outputs = outputs[script.guid].ToArray();
                var unchanged = previous?.Values.Where(script => !selected.ContainsKey(script.guid)) ?? Enumerable.Empty<GeneratedSource>();
                File.WriteAllText(cacheFile, JsonUtility.ToJson(new GenerationCache
                {
                    compiler = cli,
                    compilerWriteTime = cliWriteTime,
                    scripts = unchanged.Concat(generated).ToArray(),
                }));
            }
            if (File.Exists(pending)) File.Delete(pending);
            if (!regenerate) ChangedSources.Clear();
            generatedSuccessfully = true;
            WriteFeedback(GenerationFeedback, "ready", $"已为 {selected.Count}/{sources.Length} 个源码文件生成 C#", selected.Values);
            Debug.Log($"Csay：已生成 {selected.Count}/{sources.Length} 个源码文件");

            List<(string File, string Output, string Error)> CompileSources()
            {
                var failedSources = new List<(string File, string Output, string Error)>();
                foreach (var pair in selected)
                {
                    var failure = Generate(pair.Value, root, staging, pair.Key, cli, windows);
                    if (failure.HasValue) failedSources.Add((pair.Value, failure.Value.Output, failure.Value.Error));
                }
                return failedSources;
            }
        }
        catch (Exception error)
        {
            WriteFeedback(GenerationFeedback, "error", error.Message);
            Debug.LogError($"Csay 生成失败：{error.Message}");
        }
        finally
        {
            IsGenerating = false;
            try
            {
                if (progress >= 0)
                {
                    if (regenerate) Progress.Remove(progress);
                    else Progress.Finish(progress, generatedSuccessfully ? Progress.Status.Succeeded : Progress.Status.Failed);
                }
                try
                {
                    if (Directory.Exists(staging)) Directory.Delete(staging, recursive: true);
                }
                catch (IOException error)
                {
                    Debug.LogWarning($"无法清理 Csay 临时目录 {staging}：{error.Message}");
                }
            }
            finally
            {
                if (regenerate)
                {
                    regenerate = false;
                    QueueGeneration();
                }
                if (reloadLocked) EditorApplication.UnlockReloadAssemblies();
            }
        }
    }

    private static Dictionary<string, GeneratedSource> ReadGenerationCache(string file, string cli, long cliWriteTime,
        Dictionary<string, string> sources, string destination)
    {
        if (!File.Exists(file) || (sources.Count > 0 && !File.Exists(Path.Combine(destination, RuntimeFile)))) return null;
        try
        {
            var cache = JsonUtility.FromJson<GenerationCache>(File.ReadAllText(file));
            if (cache?.scripts == null || cache.compiler != cli || cache.compilerWriteTime != cliWriteTime ||
                cache.scripts.Length != sources.Count) return null;
            var result = new Dictionary<string, GeneratedSource>(StringComparer.Ordinal);
            foreach (var script in cache.scripts)
            {
                if (script == null || string.IsNullOrEmpty(script.guid) || script.inputs == null || script.inputs.Length == 0 ||
                    script.outputs == null || !sources.TryGetValue(script.guid, out var source) || source != script.source ||
                    !script.outputs.All(File.Exists) || !result.TryAdd(script.guid, script)) return null;
            }
            return result;
        }
        catch (ArgumentException)
        {
            return null;
        }
    }

    private static bool MatchesDisk(InputStamp input, Dictionary<string, FileInfo> files)
    {
        if (!files.TryGetValue(input.path, out var file))
        {
            file = new FileInfo(input.path);
            files.Add(input.path, file);
        }
        return file.Exists && file.Length == input.size && new DateTimeOffset(file.LastWriteTimeUtc).ToUnixTimeMilliseconds() == input.modified;
    }

    private static Dictionary<string, List<string>> PublishScripts(string staging, string destination,
        Dictionary<string, string> sources, IEnumerable<string> priorOutputs, out bool written)
    {
        var runtime = Path.Combine(destination, RuntimeFile);
        var prior = new Dictionary<string, string>(StringComparer.Ordinal);
        var obsolete = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        var existing = priorOutputs == null ? Directory.EnumerateFiles(AssetsRoot, "*.cs", SearchOption.AllDirectories)
            : priorOutputs.Append(runtime).Where(File.Exists);
        foreach (var candidate in existing)
        {
            var script = Path.GetFullPath(candidate);
            if (!ReadOwnership(script, out var owner)) continue;
            if (owner != null)
            {
                if (prior.TryGetValue(owner, out var duplicate))
                    throw new IOException($"Csay 生成脚本重复：{duplicate} 与 {script}");
                prior.Add(owner, script);
                obsolete.Add(script);
            }
            else if (AssetPath(script).StartsWith(OutputDirectory + "/", StringComparison.OrdinalIgnoreCase))
            {
                obsolete.Add(script);
            }
        }

        var destinations = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        var generated = new Dictionary<string, List<string>>(StringComparer.Ordinal);
        var updates = new List<(string Target, string Previous, string Code)>();
        var stagedRuntime = Path.Combine(staging, RuntimeFile);
        if (File.Exists(stagedRuntime))
            AddUpdate(runtime, obsolete.Contains(runtime) ? runtime : null, File.ReadAllText(stagedRuntime));

        var runtimeAssembly = CompilationPipeline.GetAssemblyNameFromScriptPath(AssetPath(runtime));
        foreach (var pair in sources)
        {
            var outputs = new List<string>();
            generated.Add(pair.Key, outputs);
            var folder = Path.GetDirectoryName(pair.Value);
            var sourceStem = Path.GetFileNameWithoutExtension(pair.Value);
            var sourcePath = AssetPath(pair.Value);
            var legacyName = LegacyOutputName(pair.Value);

            var assembly = CompilationPipeline.GetAssemblyNameFromScriptPath(AssetPath(Path.ChangeExtension(pair.Value, ".cs")));
            if (assembly != runtimeAssembly)
                throw new IOException($"{sourcePath} 与 Csay 共享运行时属于不同的脚本程序集。");

            foreach (var staged in Directory.EnumerateFiles(Path.Combine(staging, pair.Key), "*.cs"))
            {
                var name = Path.GetFileName(staged);
                var isEntry = name == $"Csay入口_{pair.Key}.cs";
                var output = name == "Csay全局.cs" ? sourceStem + ".Csay全局.cs" : name;
                var target = Path.Combine(folder, output);
                var owner = pair.Key + "/" + (isEntry ? "入口" : name);
                if (!prior.TryGetValue(owner, out var previous))
                {
                    var legacyFile = isEntry ? $"Csay入口_{legacyName}.cs" : name;
                    var legacy = Path.Combine(destination, legacyName, legacyFile);
                    if (obsolete.Contains(legacy) && ReadOwnership(legacy, out var legacyOwner) && legacyOwner == null)
                        previous = legacy;
                }
                var code = File.ReadAllText(staged).Insert(GeneratedMarker.Length, "\n" + SourceMarker + owner);
                AddUpdate(target, previous, code);
                outputs.Add(target);
            }
        }

        written = obsolete.Count > 0;
        foreach (var update in updates)
        {
            Directory.CreateDirectory(Path.GetDirectoryName(update.Target));
            if (update.Previous != null && !SamePath(update.Previous, update.Target))
            {
                var error = AssetDatabase.MoveAsset(AssetPath(update.Previous), AssetPath(update.Target));
                if (!string.IsNullOrEmpty(error))
                    throw new IOException($"无法保留脚本引用并移动 {update.Previous}：{error}");
                written = true;
            }
            if (!File.Exists(update.Target) || File.ReadAllText(update.Target) != update.Code)
            {
                File.WriteAllText(update.Target, update.Code);
                written = true;
            }
        }
        foreach (var script in obsolete) File.Delete(script);
        return generated;

        void AddUpdate(string target, string previous, string code)
        {
            if (!destinations.Add(target))
                throw new IOException($"多个 Csay 源文件会生成 {AssetPath(target)}");
            if ((!SamePath(previous, target)) && (File.Exists(target) || File.Exists(target + ".meta")))
                throw new IOException($"Csay 输出与现有脚本冲突：{AssetPath(target)}");
            if (previous != null)
            {
                obsolete.Remove(previous);
                if (!SamePath(previous, target))
                {
                    var error = AssetDatabase.ValidateMoveAsset(AssetPath(previous), AssetPath(target));
                    if (!string.IsNullOrEmpty(error))
                        throw new IOException($"无法保留脚本引用并移动 {previous}：{error}");
                }
            }
            updates.Add((target, previous, code));
        }
    }

    private static bool SamePath(string left, string right) =>
        string.Equals(left, right, StringComparison.OrdinalIgnoreCase);

    internal static bool ReadOwnership(string path, out string owner)
    {
        owner = null;
        using var reader = new StreamReader(path);
        if (reader.ReadLine() != GeneratedMarker) return false;
        var source = reader.ReadLine();
        if (source != null && source.StartsWith(SourceMarker, StringComparison.Ordinal))
            owner = source.Substring(SourceMarker.Length);
        return true;
    }

    private static string ResolveCli(string root)
    {
        var settings = Path.Combine(root, CliSettings);
        if (File.Exists(settings))
        {
            var local = File.ReadAllText(settings).Trim();
            if (File.Exists(local)) return local;
        }
        var csay = Environment.GetEnvironmentVariable("CSAY_CLI");
        return string.IsNullOrEmpty(csay) ? "csay" : csay;
    }

    private static string ResolveEditorLauncher()
    {
        var cliDirectory = Path.GetDirectoryName(ResolveCli(ProjectRoot));
        if (!string.IsNullOrEmpty(cliDirectory))
        {
            var installed = Path.Combine(cliDirectory, "csay-editor.cmd");
            if (File.Exists(installed)) return installed;
            var source = Path.Combine(cliDirectory, "编辑器.bat");
            if (File.Exists(source)) return source;
        }

        var searchPath = Environment.GetEnvironmentVariable("PATH") ?? string.Empty;
        foreach (var directory in searchPath.Split(Path.PathSeparator))
        {
            var entry = directory.Trim().Trim('"');
            if (entry.Length == 0) continue;
            var installed = Path.Combine(entry, "csay-editor.cmd");
            if (File.Exists(installed)) return installed;
        }
        return null;
    }

    internal static void OpenBundledEditor(string file, int line, int column)
    {
        var launcher = ResolveEditorLauncher();
        if (launcher == null)
        {
            Debug.LogError("找不到 Csay 编辑器启动器。请从 Csay 安装目录或源码目录重新运行 接入Unity.bat。");
            return;
        }

        var start = new ProcessStartInfo
        {
            FileName = "cmd.exe",
            Arguments = FormattableString.Invariant($"/d /v:off /s /c \"\"%CSAY_EDITOR_COMMAND%\" \"%CSAY_EDITOR_SOURCE%\" --line={line} --column={column}\""),
            WorkingDirectory = ProjectRoot,
            UseShellExecute = false,
            CreateNoWindow = true,
        };
        start.EnvironmentVariables["CSAY_EDITOR_COMMAND"] = launcher;
        start.EnvironmentVariables["CSAY_EDITOR_SOURCE"] = file;
        start.EnvironmentVariables["CSAY_NO_PAUSE"] = "1";
        try
        {
            using var process = Process.Start(start);
            if (process == null) Debug.LogError($"无法启动 Csay 编辑器：{launcher}");
        }
        catch (System.ComponentModel.Win32Exception error)
        {
            Debug.LogError($"无法启动 Csay 编辑器 {launcher}：{error.Message}");
        }
    }

    private static (string Output, string Error)? Generate(string file, string root, string staging, string name, string csay, bool windows)
    {
        var psi = new ProcessStartInfo
        {
            WorkingDirectory = root,
            UseShellExecute = false,
            RedirectStandardOutput = true,
            RedirectStandardError = true,
            StandardOutputEncoding = Encoding.UTF8,
            StandardErrorEncoding = Encoding.UTF8,
            CreateNoWindow = true,
        };
        if (windows)
        {
            psi.FileName = "cmd.exe";
            psi.Arguments = "/d /v:off /s /c \"\"%CSAY_IMPORT_COMMAND%\" \"%CSAY_IMPORT_SOURCE%\" --unity\"";
            psi.EnvironmentVariables["CSAY_IMPORT_COMMAND"] = csay;
            psi.EnvironmentVariables["CSAY_IMPORT_SOURCE"] = file;
        }
        else
        {
            psi.FileName = csay;
            psi.Arguments = "\"" + file.Replace("\\", "\\\\").Replace("\"", "\\\"") + "\" --unity";
        }
        var output = Path.Combine(staging, name);
        psi.EnvironmentVariables["CSAY_BUILD_DIR"] = output;
        psi.EnvironmentVariables["CSAY_UNITY_RUNTIME_DIR"] = staging;
        psi.EnvironmentVariables["CSAY_OUTPUT_NAME"] = name;
        psi.EnvironmentVariables["CSAY_UNITY_SOURCE_PATH"] = Path.GetRelativePath(root, file).Replace('\\', '/');
        psi.EnvironmentVariables["CSAY_UNITY_DEPENDENCY_FILE"] = Path.Combine(output, "dependencies.json");

        using var process = Process.Start(psi);
        if (process == null) throw new InvalidOperationException($"无法启动 Csay：{csay}");
        var stdout = process.StandardOutput.ReadToEndAsync();
        var stderr = process.StandardError.ReadToEndAsync();
        process.WaitForExit();
        if (process.ExitCode == 0) return null;
        return (stdout.GetAwaiter().GetResult(), stderr.GetAwaiter().GetResult());
    }

    private static string LegacyOutputName(string file)
    {
        var relative = Path.GetRelativePath(AssetsRoot, file);
        var stem = relative.Substring(0, relative.Length - ".csay".Length);
        var name = new StringBuilder(stem.Length);
        foreach (var c in stem) name.Append(char.IsLetterOrDigit(c) || c == '_' ? c : '_');
        var normalized = name.ToString().Trim('_');
        return normalized.Length == 0 ? "Csay脚本" : normalized;
    }

    private static void LogFailure(string file, string stdout, string stderr, List<EditorDiagnostic> diagnostics)
    {
        var seen = new HashSet<string>();
        foreach (var text in new[] { stdout, stderr })
        {
            foreach (var line in text.Split('\n'))
            {
                var match = DiagnosticPattern.Match(line.TrimEnd('\r'));
                if (!match.Success) continue;
                var source = match.Groups["source"].Value;
                if (!Path.IsPathRooted(source)) source = file;
                var lineNumber = match.Groups["line"].Value;
                var column = match.Groups["column"].Value;
                var location = $"{source}:{lineNumber}:{column}";
                var detail = match.Groups["message"].Value;
                if (seen.Add(location + detail))
                {
                    var warning = line.StartsWith("提示：", StringComparison.Ordinal);
                    diagnostics.Add(new EditorDiagnostic
                    {
                        file = source, line = int.TryParse(lineNumber, out var row) ? row : 0,
                        column = int.TryParse(column, out var col) ? col : 1,
                        message = detail, severity = warning ? "warning" : "error"
                    });
                    var encodedFile = Uri.EscapeDataString(source);
                    var fileName = System.Net.WebUtility.HtmlEncode(Path.GetFileName(source));
                    var message = $"<a csay-file=\"{encodedFile}\" line=\"{lineNumber}\" column=\"{column}\">{fileName}:{lineNumber}:{column}</a>：{detail}";
                    if (warning) Debug.LogWarning(message);
                    else Debug.LogError(message);
                }
            }
        }
        if (seen.Count == 0)
        {
            var message = $"Csay 生成失败：{file}\n{stdout}\n{stderr}";
            diagnostics.Add(new EditorDiagnostic { file = file, message = message, severity = "error" });
            Debug.LogError(message);
        }
    }
}

public sealed class CsayAssetPostprocessor : AssetPostprocessor
{
    private static void OnPostprocessAllAssets(string[] imported, string[] deleted, string[] moved, string[] movedFrom)
    {
        CsayEditor.QueueChangedSources(imported, deleted, moved, movedFrom);
    }
}

internal static class CsayScript
{
    private const string DragKey = "Csay.Component";
    private const string UseExternalEditorPreference = "Csay.Unity.UseExternalScriptEditor";
    private static readonly string[] EditorChoices = { "Csay 自带编辑器", "Unity 外部脚本编辑器" };

    [InitializeOnLoadMethod]
    private static void RegisterDiagnosticLinks() => EditorGUI.hyperLinkClicked += OpenDiagnostic;

    private static void OpenDiagnostic(EditorWindow window, HyperLinkClickedEventArgs args)
    {
        var data = args.hyperLinkData;
        if (!data.TryGetValue("csay-file", out var encodedFile) ||
            !data.TryGetValue("line", out var lineText) || !int.TryParse(lineText, out var line)) return;
        var column = data.TryGetValue("column", out var columnText) && int.TryParse(columnText, out var value) ? value : 1;
        var file = Uri.UnescapeDataString(encodedFile);
        if (file.EndsWith(".csay", StringComparison.OrdinalIgnoreCase) && File.Exists(file)) OpenSourceFile(file, line, column);
    }

    [SettingsProvider]
    public static SettingsProvider CreateEditorPreferences()
    {
        if (Application.platform != RuntimePlatform.WindowsEditor) return null;
        return new SettingsProvider("Preferences/Csay", SettingsScope.User)
        {
            guiHandler = _ =>
            {
                var useExternal = EditorPrefs.GetBool(UseExternalEditorPreference);
                var selected = EditorGUILayout.Popup("Csay 脚本编辑器", useExternal ? 1 : 0, EditorChoices);
                var useUnityEditor = selected == 1;
                if (useUnityEditor != useExternal) EditorPrefs.SetBool(UseExternalEditorPreference, useUnityEditor);
                if (useUnityEditor)
                    EditorGUILayout.HelpBox("从 External Tools → External Script Editor 选择编辑器。", MessageType.Info);
            }
        };
    }

    private sealed class DraggedScript
    {
        internal string Path;
        internal Type Component;
        internal string Error;
    }

    [InitializeOnLoadMethod]
    private static void RegisterDropHandlers()
    {
#if CSAY_ENTITY_ID
        DragAndDrop.AddDropHandlerV2(SceneDrop);
        DragAndDrop.AddDropHandlerV2(HierarchyDrop);
        DragAndDrop.AddDropHandlerV2(InspectorDrop);
#else
        DragAndDrop.AddDropHandler(SceneDrop);
        DragAndDrop.AddDropHandler(HierarchyDrop);
        DragAndDrop.AddDropHandler(InspectorDrop);
#endif
    }

    private static DragAndDropVisualMode SceneDrop(Object dropUpon, Vector3 worldPosition, Vector2 viewportPosition,
        Transform parentForDraggedObjects, bool perform)
    {
        var script = DraggedComponent();
        var mode = DropMode(script, perform);
        if (mode != DragAndDropVisualMode.Link || !perform) return mode;

        var target = dropUpon as GameObject;
        if (target != null && !EditorUtility.IsPersistent(target))
            return Attach(script.Component, new[] { target });

        Undo.IncrementCurrentGroup();
        var group = Undo.GetCurrentGroup();
        var created = new GameObject(Path.GetFileNameWithoutExtension(script.Path));
        StageUtility.PlaceGameObjectInCurrentStage(created);
        if (parentForDraggedObjects != null) created.transform.SetParent(parentForDraggedObjects, true);
        created.transform.position = worldPosition;
        Undo.RegisterCreatedObjectUndo(created, "添加 Csay 组件");
        mode = Attach(script.Component, new[] { created });
        if (mode == DragAndDropVisualMode.Rejected)
        {
            Undo.RevertAllDownToGroup(group);
            return mode;
        }
        Undo.CollapseUndoOperations(group);
        Selection.activeGameObject = created;
        return mode;
    }

    private static DragAndDropVisualMode HierarchyDrop(
#if CSAY_ENTITY_ID
        EntityId target,
#else
        int target,
#endif
        HierarchyDropFlags dropMode, Transform parentForDraggedObjects, bool perform)
    {
        if ((dropMode & HierarchyDropFlags.DropUpon) == 0) return DragAndDropVisualMode.None;
#if CSAY_ENTITY_ID
        var gameObject = EditorUtility.EntityIdToObject(target) as GameObject;
#else
        var gameObject = EditorUtility.InstanceIDToObject(target) as GameObject;
#endif
        if (gameObject == null) return DragAndDropVisualMode.None;
        return InspectorDrop(new Object[] { gameObject }, perform);
    }

    private static DragAndDropVisualMode InspectorDrop(Object[] targets, bool perform)
    {
        var gameObjects = new List<GameObject>();
        foreach (var target in targets)
        {
            var gameObject = target as GameObject ?? (target as Component)?.gameObject;
            if (gameObject == null || EditorUtility.IsPersistent(gameObject)) return DragAndDropVisualMode.None;
            if (!gameObjects.Contains(gameObject)) gameObjects.Add(gameObject);
        }
        if (gameObjects.Count == 0) return DragAndDropVisualMode.None;

        var script = DraggedComponent();
        var mode = DropMode(script, perform);
        return mode == DragAndDropVisualMode.Link && perform ? Attach(script.Component, gameObjects) : mode;
    }

    private static DragAndDropVisualMode Attach(Type component, IEnumerable<GameObject> targets)
    {
        var attached = false;
        foreach (var target in targets)
            attached |= Undo.AddComponent(target, component) != null;
        return attached ? DragAndDropVisualMode.Link : DragAndDropVisualMode.Rejected;
    }

    private static DragAndDropVisualMode DropMode(DraggedScript script, bool perform)
    {
        if (script == null) return DragAndDropVisualMode.None;
        var compiling = CsayEditor.IsGenerating || EditorApplication.isCompiling;
        if (script.Component != null && !compiling) return DragAndDropVisualMode.Link;
        if (perform)
            Debug.LogWarning(compiling ? "请等脚本生成和编译完成后再拖放。" : script.Error);
        return DragAndDropVisualMode.Rejected;
    }

    private static DraggedScript DraggedComponent()
    {
        var paths = DragAndDrop.paths ?? Array.Empty<string>();
        var references = DragAndDrop.objectReferences ?? Array.Empty<Object>();
        if (paths.Length > 1 || references.Length > 1) return null;
        var path = references.Length == 1 ? AssetDatabase.GetAssetPath(references[0]) : string.Empty;
        if (string.IsNullOrEmpty(path) && paths.Length == 1) path = paths[0];
        if (string.IsNullOrEmpty(path) || !path.StartsWith("Assets/", StringComparison.Ordinal) ||
            !path.EndsWith(".csay", StringComparison.OrdinalIgnoreCase)) return null;
        if (DragAndDrop.GetGenericData(DragKey) is DraggedScript cached && cached.Path == path) return cached;

        var result = new DraggedScript { Path = path };
        var prefix = AssetDatabase.AssetPathToGUID(path) + "/";
        var folder = Path.GetDirectoryName(Path.Combine(CsayEditor.ProjectRoot, path));
        var types = new List<Type>();
        foreach (var file in Directory.EnumerateFiles(folder, "*.cs"))
        {
            if (!CsayEditor.ReadOwnership(file, out var owner) || owner == null ||
                !owner.StartsWith(prefix, StringComparison.Ordinal)) continue;
            var script = AssetDatabase.LoadAssetAtPath<MonoScript>(CsayEditor.AssetPath(file));
            var type = script == null ? null : script.GetClass();
            if (type != null && type.IsSubclassOf(typeof(MonoBehaviour)) && !type.IsAbstract &&
                !type.ContainsGenericParameters) types.Add(type);
        }

        var stem = Path.GetFileNameWithoutExtension(path);
        result.Component = types.Find(type => type.Name == stem) ?? (types.Count == 1 ? types[0] : null);
        result.Error = types.Count > 1 ? $"{path} 包含多个组件。请让要挂载的类与文件同名。"
            : $"{path} 还没有可挂载的组件。请检查生成结果与 Unity Console。";
        DragAndDrop.SetGenericData(DragKey, result);
        return result;
    }

    [OnOpenAsset(0)]
    private static bool OpenSource(
#if CSAY_ENTITY_ID
        EntityId id,
#else
        int id,
#endif
        int line)
    {
        var path = AssetDatabase.GetAssetPath(id);
        if (string.IsNullOrEmpty(path) || !path.StartsWith("Assets/", StringComparison.Ordinal)) return false;
        if (path.EndsWith(".cs", StringComparison.OrdinalIgnoreCase))
        {
            if (!CsayEditor.ReadOwnership(Path.Combine(CsayEditor.ProjectRoot, path), out var owner) || owner == null)
                return false;
            path = AssetDatabase.GUIDToAssetPath(owner.Split('/')[0]);
            line = 1;
        }
        if (string.IsNullOrEmpty(path) || !path.EndsWith(".csay", StringComparison.OrdinalIgnoreCase)) return false;
        OpenSourceFile(Path.Combine(CsayEditor.ProjectRoot, path), line, -1);
        return true;
    }

    private static void OpenSourceFile(string file, int line, int column)
    {
        if (Application.platform == RuntimePlatform.WindowsEditor && !EditorPrefs.GetBool(UseExternalEditorPreference))
        {
            CsayEditor.OpenBundledEditor(file, line, column);
            return;
        }

        var editor = global::Unity.CodeEditor.CodeEditor.CurrentEditor;
        if (string.IsNullOrEmpty(global::Unity.CodeEditor.CodeEditor.CurrentEditorPath))
            Debug.LogWarning("请在 Unity 的 Preferences → External Tools 中选择脚本编辑器，再打开 Csay 源码。");
        else if (!editor.OpenProject(file, line, column))
            Debug.LogWarning($"当前外部编辑器无法打开 {file}");
    }
}
#endif
