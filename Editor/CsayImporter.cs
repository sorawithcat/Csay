#define CSAY_UPM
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

#if CSAY_UPM
namespace Csay.UnityIntegration
{
#endif
public static class CsayEditor
{
    private const string OutputDirectory = "Assets/CsayGenerated";
    private const string RuntimeFile = "CsayUnity运行时.cs";
    private const string UiRuntimeFile = "CsayUnity界面.cs";
    private const string RuntimeAssembly = "Csay.Unity.Runtime";
    private const string RuntimeDefinition = RuntimeAssembly + ".asmdef";
    private const string GeneratedMarker = "// 由 Csay 生成";
    private const string SourceMarker = "// Csay 源文件 GUID ";
    private const string CliSettings = "UserSettings/CsayCli.txt";
    private const string InitialGeneration = "UserSettings/CsayGenerate.pending";
    private const string CacheFile = "Library/CsayGeneration.json";
    private const string GenerationFeedback = "Library/CsayEditorGeneration.json";
    private const string CompilationFeedback = "Library/CsayEditorCompilation.json";
    private const string AliasAsset = "Assets/Csay中文别名.json";
    private static readonly Regex DiagnosticPattern = new Regex(
        @"^(?:(?:错误|提示)：(?:(?<source>.+?)：)?|C# 后端暂时不支持：)?第\s*(?<line>\d+)\s*行，第\s*(?<column>\d+)\s*列\s*—\s*(?<message>.+)");
    private static readonly HashSet<string> ChangedSources = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
    private static readonly HashSet<string> ReportedToolchains = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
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
        public string original;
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
        public int layout;
    }

    [Serializable]
    private sealed class ScriptAssembly
    {
        public string path;
        public string assembly;
    }

    [Serializable]
    private sealed class UnityLayout
    {
        public string primary;
        public bool ugui;
        public bool shared;
        public ScriptAssembly[] scripts;
        public InputStamp aliases;
    }

    [Serializable]
    private sealed class UnityBatchJob
    {
        public string file;
        public string name;
        public string sourcePath;
    }

    [Serializable]
    private sealed class UnityBatchRequest
    {
        public UnityBatchJob[] jobs;
    }

    [Serializable]
    private sealed class UnityBatchFailure
    {
        public string file = null;
        public string output = null;
        public string error = null;
    }

    [Serializable]
    private sealed class UnityBatchResult
    {
        public UnityBatchFailure[] failures = null;
    }

    [Serializable]
    private sealed class GenerationCache
    {
        public string compiler;
        public long compilerWriteTime;
        public string layout;
        public GeneratedSource[] scripts;
    }

    private sealed class PublicationException : IOException
    {
        internal PublicationException(string message, Exception inner) : base(message, inner) { }
    }

    private static string AssetsRoot => Path.GetFullPath(Application.dataPath);
    internal static string ProjectRoot => Path.GetDirectoryName(AssetsRoot);
    internal static bool IsGenerating { get; private set; }

    [InitializeOnLoadMethod]
    private static void GenerateAfterSetup()
    {
#if CSAY_UPM
        if (CsayUpm.HasLegacyImporter)
        {
            CsayUpm.QueueMigration();
            return;
        }
#endif
        CompilationPipeline.compilationStarted += _ =>
        {
            CompilerFeedback.Clear();
            compilerHasErrors = false;
            WriteFeedback(CompilationFeedback, "compiling", "Unity 正在编译 C#");
        };
        CompilationPipeline.assemblyCompilationFinished += RecordCompilerFeedback;
        CompilationPipeline.compilationFinished += _ => WriteFeedback(CompilationFeedback,
            compilerHasErrors ? "error" : "ready", compilerHasErrors ? "Unity 编译有错误" : "Unity 编译完成", diagnostics: CompilerFeedback);
        UnityEditor.PackageManager.Events.registeredPackages += args =>
        {
            if (args.added.Concat(args.removed).Any(package => package.name == "com.unity.ugui")) QueueGeneration();
        };
#if CSAY_UPM
        if (CsayUpm.InitializeGeneration() || File.Exists(Path.Combine(ProjectRoot, InitialGeneration))) QueueGeneration();
#else
        if (File.Exists(Path.Combine(ProjectRoot, InitialGeneration))) QueueGeneration();
#endif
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
                string owner = null;
                var generated = file.EndsWith(".cs", StringComparison.OrdinalIgnoreCase) &&
                    path.StartsWith("Assets/", StringComparison.OrdinalIgnoreCase) && File.Exists(file) &&
                    ReadOwnership(file, out owner);
                if (!generated && !path.StartsWith(OutputDirectory + "/", StringComparison.OrdinalIgnoreCase)) continue;
                var source = SourceAssetPath(owner);
                if (!string.IsNullOrEmpty(source)) file = Path.Combine(ProjectRoot, source);
                line = 0;
            }
            CompilerFeedback.Add(new EditorDiagnostic
            {
                file = file, line = line, column = 1, severity = isError ? "error" : "warning",
                message = message.message,
                original = $"{message.file}:{message.line} · {message.message}"
            });
        }
    }

    internal static string AssetPath(string file) => Path.GetRelativePath(ProjectRoot, file).Replace('\\', '/');

    private static bool IsWindowsToolchain(string directory)
    {
        return File.Exists(Path.Combine(directory, "接入Unity.bat")) &&
            File.Exists(Path.Combine(directory, "package.json")) &&
            File.Exists(Path.Combine(directory, "src", "cli.ts")) &&
            File.Exists(Path.Combine(directory, "tools", "editor.mjs"));
    }

    private static IEnumerable<string> EnumerateProjectFiles(DirectoryInfo directory, string extension)
    {
        foreach (var entry in directory.EnumerateFileSystemInfos())
        {
            if (entry.Name.StartsWith(".", StringComparison.Ordinal) ||
                entry.Name.EndsWith("~", StringComparison.Ordinal) ||
                string.Equals(entry.Name, "cvs", StringComparison.OrdinalIgnoreCase) ||
                (entry.Attributes & FileAttributes.Hidden) != 0) continue;

            if (!(entry is DirectoryInfo child))
            {
                if (string.Equals(entry.Extension, extension, StringComparison.OrdinalIgnoreCase))
                    yield return entry.FullName;
                continue;
            }
            if (IsWindowsToolchain(child.FullName))
            {
                if (ReportedToolchains.Add(child.FullName))
                    Debug.LogWarning($"Csay 导入器已跳过 {AssetPath(child.FullName)} 中的 Windows 工具包。请把整个工具包移到 Assets 外。项目的 .csay 文件继续放在 Assets 下。");
                continue;
            }
            foreach (var file in EnumerateProjectFiles(child, extension)) yield return file;
        }
    }

    internal static void QueueChangedSources(params string[][] changes)
    {
#if CSAY_UPM
        if (CsayUpm.HasLegacyImporter) return;
#endif
        var project = ProjectRoot;
        var found = false;
        foreach (var paths in changes)
        foreach (var path in paths)
        {
            var extension = Path.GetExtension(path).ToLowerInvariant();
            if (extension == ".csay")
            {
                ChangedSources.Add(Path.GetFullPath(Path.Combine(project, path)));
                found = true;
            }
            else if (string.Equals(path, AliasAsset, StringComparison.OrdinalIgnoreCase)) found = true;
            else if ((extension == ".asmdef" || extension == ".asmref") &&
                !string.Equals(path, OutputDirectory + "/" + RuntimeDefinition, StringComparison.OrdinalIgnoreCase))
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

#if CSAY_UPM
    [MenuItem("Csay/Package Manager/重新生成全部脚本")]
#else
    [MenuItem("Csay/重新生成全部脚本")]
#endif
    public static void GenerateAll() => GenerateScripts(force: true);

    private static void GeneratePending() => GenerateScripts(force: false);

    private static async void GenerateScripts(bool force)
    {
        EditorApplication.delayCall -= GeneratePending;
#if CSAY_UPM
        if (CsayUpm.HasLegacyImporter) return;
#endif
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
        var keepStaging = false;
        IsGenerating = true;

        try
        {
            var pending = Path.Combine(root, InitialGeneration);
            force = force || forceNext || File.Exists(pending);
            forceNext = false;
            if (IsWindowsToolchain(AssetsRoot))
                throw new IOException("Csay Windows 工具包被直接解压到了 Assets。请将工具包移出 Assets，业务 .csay 文件保留在 Assets 下。");
            var sources = EnumerateProjectFiles(new DirectoryInfo(AssetsRoot), ".csay").ToArray();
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

            var cacheFile = Path.Combine(root, CacheFile);
            var cache = ReadGenerationSnapshot(cacheFile);
            var layout = GetUnityLayout(owners, destination, cache);
            var layoutJson = JsonUtility.ToJson(layout);
#if CSAY_UPM
            var cli = sources.Length == 0 ? CsayUpm.CompilerFile : CsayUpm.ResolveNode();
            var compilerIdentity = cli + "|" + CsayUpm.CompilerFile;
#else
            var cli = ResolveCli(root);
            var compilerIdentity = cli;
#endif
            var cliWriteTime = File.GetLastWriteTimeUtc(cli).Ticks;
            HashSet<string> changedAssemblies = null;
            var previous = force ? null : ReadGenerationCache(cache, compilerIdentity, cliWriteTime,
                owners.Count > 0, destination, layout, layoutJson, out changedAssemblies);
            var hasRemoved = previous != null && previous.Keys.Any(guid => !owners.ContainsKey(guid));
            var diskInputs = new Dictionary<string, FileInfo>(StringComparer.Ordinal);
            var selected = previous == null ? owners : owners.Where(pair =>
                !previous.TryGetValue(pair.Key, out var script) || script.source != pair.Value || !script.outputs.All(File.Exists) ||
                script.inputs.Any(input => ChangedSources.Contains(input.path) ||
                    (changedAssemblies != null && changedAssemblies.Contains(input.path)) || !MatchesDisk(input, diskInputs)))
                .ToDictionary(pair => pair.Key, pair => pair.Value, StringComparer.Ordinal);
            if (previous != null && selected.Count == 0 && !hasRemoved)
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
            var work = selected.Count == 0 ? "正在清理已移除的脚本" : $"正在为 {selected.Count} 个源码文件生成 C#";
            WriteFeedback(GenerationFeedback, "generating", work, selected.Values);
            var windows = Application.platform == RuntimePlatform.WindowsEditor;
            if (interactive)
            {
                progress = Progress.Start("Csay 更新脚本", work, Progress.Options.Indefinite);
                EditorApplication.LockReloadAssemblies();
                reloadLocked = true;
            }
            // 批处理的 -executeMethod 需要在返回前写完生成文件。
            var layoutPath = Path.Combine(staging, "layout.json");
            if (selected.Count > 0) File.WriteAllText(layoutPath, layoutJson);
            List<(string File, string Output, string Error)> failures = null;
            if (selected.Count > 1)
            {
                var batchFile = Path.Combine(staging, "batch.json");
                File.WriteAllText(batchFile, JsonUtility.ToJson(new UnityBatchRequest
                {
                    jobs = selected.Select(pair => new UnityBatchJob
                    {
                        file = pair.Value, name = pair.Key, sourcePath = AssetPath(pair.Value),
                    }).ToArray(),
                }));
                var batch = interactive ? await Task.Run(CompileBatch) : CompileBatch();
                if (batch.Output.Split('\n').Any(line => line.TrimEnd('\r') == "CSAY_UNITY_BATCH_1"))
                {
                    if (batch.ExitCode != 0) throw new IOException("Csay 批量生成失败：\n" + batch.Error);
                    var report = JsonUtility.FromJson<UnityBatchResult>(File.ReadAllText(Path.Combine(staging, "batch-results.json")));
                    if (report?.failures == null) throw new IOException("Csay 未返回批量生成结果。");
                    failures = report.failures.Select(failure =>
                        (failure.file, failure.output ?? string.Empty, failure.error ?? string.Empty)).ToList();
                }

                (int ExitCode, string Output, string Error) CompileBatch() =>
                    RunCompiler(CreateCompilerProcess(root, cli, windows, batchFile, batch: true));
            }
            // 旧版本命令行仍可逐个生成。
            if (failures == null && selected.Count > 0) failures = interactive ? await Task.Run(CompileSources) : CompileSources();
            if (regenerate)
            {
                forceNext |= force;
                return;
            }
            if (failures != null && failures.Count > 0)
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
                if (!File.Exists(dependencies))
                    throw new IOException("当前 Csay 编译器未返回 Unity 工程信息，请更新到 0.5.0 或以上。");
                var info = JsonUtility.FromJson<GeneratedSource>(File.ReadAllText(dependencies));
                if (info?.layout != 1)
                    throw new IOException("当前 Csay 编译器不支持 Unity 工程的程序集配置，请更新到 0.5.0 或以上。");
                info.guid = pair.Key;
                info.source = pair.Value;
                generated.Add(info);
            }
            diskInputs.Clear();
            if (generated.Any(script => script.inputs.Any(input => !MatchesDisk(input, diskInputs))))
            {
                regenerate = true;
                return;
            }

            var affected = previous?.Values.Where(script =>
                selected.ContainsKey(script.guid) || !owners.ContainsKey(script.guid)).ToArray();
            var outputs = PublishScripts(staging, destination, selected, affected, owners.Count > 0, layout, out var written);
            if (written)
            {
                if (progress >= 0) Progress.SetDescription(progress, "已生成 C#，交给 Unity 编译");
                AssetDatabase.Refresh();
            }
            foreach (var script in generated) script.outputs = outputs[script.guid].ToArray();
            var unchanged = previous?.Values.Where(script =>
                owners.ContainsKey(script.guid) && !selected.ContainsKey(script.guid)) ?? Enumerable.Empty<GeneratedSource>();
            File.WriteAllText(cacheFile, JsonUtility.ToJson(new GenerationCache
            {
                compiler = compilerIdentity,
                compilerWriteTime = cliWriteTime,
                layout = layoutJson,
                scripts = unchanged.Concat(generated).ToArray(),
            }));
            if (File.Exists(pending)) File.Delete(pending);
            if (!regenerate) ChangedSources.Clear();
            generatedSuccessfully = true;
            var summary = selected.Count == 0 ? "已清理移除脚本的生成文件" : $"已为 {selected.Count}/{sources.Length} 个源码文件生成 C#";
            WriteFeedback(GenerationFeedback, "ready", summary, selected.Values);
            Debug.Log("Csay：" + summary);

            List<(string File, string Output, string Error)> CompileSources()
            {
                var sourcesToCompile = selected.ToArray();
                var failuresBySource = new (string File, string Output, string Error)?[sourcesToCompile.Length];
                void CompileSource(int index)
                {
                    var pair = sourcesToCompile[index];
                    var failure = Generate(pair.Value, root, staging, pair.Key, cli, windows, layoutPath);
                    if (failure.HasValue) failuresBySource[index] = (pair.Value, failure.Value.Output, failure.Value.Error);
                }
                // 首次成功的编译先落盘共享运行时，余下的脚本只写各自的目录。
                var next = 0;
                while (next < sourcesToCompile.Length)
                {
                    CompileSource(next);
                    if (!failuresBySource[next++].HasValue) break;
                }
                Parallel.For(next, sourcesToCompile.Length,
                    new ParallelOptions { MaxDegreeOfParallelism = Math.Min(4, Environment.ProcessorCount) }, CompileSource);
                return failuresBySource.Where(failure => failure.HasValue).Select(failure => failure.Value).ToList();
            }
        }
        catch (Exception error)
        {
            keepStaging = error is PublicationException;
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
                    if (!keepStaging && Directory.Exists(staging)) Directory.Delete(staging, recursive: true);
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

    private static UnityLayout GetUnityLayout(Dictionary<string, string> owners, string destination, GenerationCache cache)
    {
        var definition = Path.Combine(destination, RuntimeDefinition);
        var hasDefinition = File.Exists(definition);
        var runtime = ScriptAssemblyName(Path.Combine(destination, RuntimeFile));
#if UNITY_7000_0_OR_NEWER
        var knownOutputs = new Dictionary<string, GeneratedSource>(StringComparer.Ordinal);
        if (cache?.scripts != null)
            foreach (var script in cache.scripts)
                if (script?.guid != null && script.outputs != null) knownOutputs.TryAdd(script.guid, script);
#endif
        var scripts = owners.Select(pair => new ScriptAssembly
        {
            path = pair.Value,
            assembly = ResolveSourceAssembly(pair.Key, pair.Value),
        }).ToArray();
        var shared = hasDefinition || scripts.Any(script => script.assembly != runtime);
        if (shared && Directory.Exists(destination) && Directory.EnumerateFiles(destination).Any(file =>
            !SamePath(file, definition) &&
            (Path.GetExtension(file).Equals(".asmdef", StringComparison.OrdinalIgnoreCase) ||
             Path.GetExtension(file).Equals(".asmref", StringComparison.OrdinalIgnoreCase))))
            throw new IOException($"请把自定义程序集配置放在 {OutputDirectory} 之外，以免与 Csay 共享运行时冲突。");
        if (shared && !hasDefinition && Directory.Exists(destination) &&
            Directory.EnumerateFiles(destination, "*.cs", SearchOption.AllDirectories).Any(file => !ReadOwnership(file, out _)))
            throw new IOException($"请把手写 C# 脚本移出 {OutputDirectory}，以免切换 Csay 运行时时改变它们的程序集归属。");
        var primary = hasDefinition ? ScriptAssemblyName(Path.Combine(AssetsRoot, "CsayUnity运行时.cs")) : runtime;
        var aliases = new FileInfo(Path.Combine(ProjectRoot, AliasAsset));
        return new UnityLayout
        {
            primary = primary,
            shared = shared,
            ugui = UnityEditor.PackageManager.PackageInfo.GetAllRegisteredPackages().Any(package => package.name == "com.unity.ugui"),
            scripts = scripts,
            aliases = aliases.Exists ? new InputStamp
            {
                path = aliases.FullName, size = aliases.Length,
                modified = new DateTimeOffset(aliases.LastWriteTimeUtc).ToUnixTimeMilliseconds(),
            } : null,
        };

        string ResolveSourceAssembly(string guid, string source)
        {
#if UNITY_7000_0_OR_NEWER
            // MSBuild can assign the actual generated .cs files to a project outside their asmdef scope.
            if (knownOutputs.TryGetValue(guid, out var script) && SamePath(script.source, source))
            {
                var assemblies = script.outputs.Where(File.Exists).Select(ScriptAssemblyName)
                    .Distinct(StringComparer.Ordinal).ToArray();
                if (assemblies.Length > 1)
                    throw new IOException($"请让 {AssetPath(source)} 生成的 C# 文件归属同一个程序集：{string.Join("、", assemblies)}");
                if (assemblies.Length == 1) return assemblies[0];
            }
#endif
            return ScriptAssemblyName(source);
        }
    }

    private static string ScriptAssemblyName(string file)
    {
        var name = CompilationPipeline.GetAssemblyNameFromScriptPath(AssetPath(Path.ChangeExtension(file, ".cs")));
        if (string.IsNullOrEmpty(name)) throw new IOException($"Unity 无法确定 {AssetPath(file)} 的脚本程序集。");
        return name.EndsWith(".dll", StringComparison.OrdinalIgnoreCase) ? name.Substring(0, name.Length - 4) : name;
    }

    private static GenerationCache ReadGenerationSnapshot(string file)
    {
        if (!File.Exists(file)) return null;
        try { return JsonUtility.FromJson<GenerationCache>(File.ReadAllText(file)); }
        catch (ArgumentException) { return null; }
    }

    private static Dictionary<string, GeneratedSource> ReadGenerationCache(GenerationCache cache, string cli, long cliWriteTime,
        bool hasSources, string destination, UnityLayout layout, string layoutJson, out HashSet<string> changedAssemblies)
    {
        changedAssemblies = null;
        if (cache?.scripts == null || cache.compiler != cli || cache.compilerWriteTime != cliWriteTime) return null;
        if (hasSources && (!File.Exists(Path.Combine(destination, RuntimeFile)) ||
            (layout.ugui && !File.Exists(Path.Combine(destination, UiRuntimeFile))) ||
            (layout.shared && !File.Exists(Path.Combine(destination, RuntimeDefinition))))) return null;
        try
        {
            if (cache.layout != layoutJson)
            {
                var oldLayout = JsonUtility.FromJson<UnityLayout>(cache.layout);
                if (oldLayout?.scripts == null || oldLayout.primary != layout.primary ||
                    oldLayout.shared != layout.shared || oldLayout.ugui != layout.ugui ||
                    !SameInput(oldLayout.aliases, layout.aliases)) return null;
                changedAssemblies = CompareAssemblies(oldLayout.scripts, layout.scripts);
            }
            var result = new Dictionary<string, GeneratedSource>(StringComparer.Ordinal);
            foreach (var script in cache.scripts)
            {
                if (script == null || string.IsNullOrEmpty(script.guid) || script.inputs == null || script.inputs.Length == 0 ||
                    script.outputs == null || !result.TryAdd(script.guid, script)) return null;
            }
            return result;
        }
        catch (ArgumentException)
        {
            return null;
        }
    }

    private static bool SameInput(InputStamp left, InputStamp right)
    {
        if (string.IsNullOrEmpty(left?.path) && string.IsNullOrEmpty(right?.path)) return true;
        return left != null && right != null &&
            left.path == right.path && left.modified == right.modified && left.size == right.size;
    }

    private static HashSet<string> CompareAssemblies(ScriptAssembly[] previous, ScriptAssembly[] current)
    {
        var comparer = Path.DirectorySeparatorChar == '\\' ? StringComparer.OrdinalIgnoreCase : StringComparer.Ordinal;
        var old = previous.ToDictionary(script => script.path, script => script.assembly, comparer);
        var changed = new HashSet<string>(comparer);
        foreach (var script in current)
        {
            if (!old.TryGetValue(script.path, out var assembly) || assembly != script.assembly)
                changed.Add(script.path);
            old.Remove(script.path);
        }
        changed.UnionWith(old.Keys);
        return changed;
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

    private static string AssemblyDefinition(bool ugui) =>
        "{\n  \"name\": \"" + RuntimeAssembly + "\",\n  \"references\": [" +
        (ugui ? "\"UnityEngine.UI\"" : "") + "],\n  \"autoReferenced\": true\n}\n";

    private static Dictionary<string, List<string>> PublishScripts(string staging, string destination,
        Dictionary<string, string> sources, GeneratedSource[] affected, bool hasSources, UnityLayout layout, out bool written)
    {
        var runtimeFiles = new[] { Path.Combine(destination, RuntimeFile), Path.Combine(destination, UiRuntimeFile) };
        var prior = new Dictionary<string, string>(StringComparer.Ordinal);
        var obsolete = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        var affectedOwners = affected == null ? null : new HashSet<string>(affected.Select(script => script.guid), StringComparer.Ordinal);
        var priorOutputs = affected?.SelectMany(script => script.outputs).ToArray();
        var runtimeCandidates = runtimeFiles.Where(file =>
            !hasSources || File.Exists(Path.Combine(staging, Path.GetFileName(file)))).ToArray();
        // 移动文件夹时，生成文件也可能被 Unity 一起移动。
        var existing = priorOutputs == null || priorOutputs.Any(file => !File.Exists(file))
            ? EnumerateProjectFiles(new DirectoryInfo(AssetsRoot), ".cs")
            : priorOutputs.Concat(runtimeCandidates).Where(File.Exists);
        foreach (var candidate in existing)
        {
            var script = Path.GetFullPath(candidate);
            if (!ReadOwnership(script, out var owner)) continue;
            if (owner != null)
            {
                var slash = owner.IndexOf('/');
                if (affectedOwners != null && !affectedOwners.Contains(slash < 0 ? owner : owner.Substring(0, slash))) continue;
                if (prior.TryGetValue(owner, out var duplicate))
                    throw new IOException($"Csay 生成脚本重复：{duplicate} 与 {script}");
                prior.Add(owner, script);
                obsolete.Add(script);
            }
            else if ((affectedOwners == null && AssetPath(script).StartsWith(OutputDirectory + "/", StringComparison.OrdinalIgnoreCase)) ||
                runtimeCandidates.Any(runtime => SamePath(runtime, script)))
            {
                obsolete.Add(script);
            }
        }

        var destinations = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        var generated = new Dictionary<string, List<string>>(StringComparer.Ordinal);
        var updates = new List<(string Target, string Previous, string Code)>();
        foreach (var runtime in runtimeFiles)
        {
            var stagedRuntime = Path.Combine(staging, Path.GetFileName(runtime));
            if (File.Exists(stagedRuntime))
                AddUpdate(runtime, obsolete.Contains(runtime) ? runtime : null, File.ReadAllText(stagedRuntime));
        }
        if (layout.shared && sources.Count > 0)
        {
            var definition = Path.Combine(destination, RuntimeDefinition);
            var previous = File.Exists(definition) ? definition : null;
            if (previous != null)
            {
                var contents = File.ReadAllText(previous).Replace("\r\n", "\n").Trim();
                if (contents != AssemblyDefinition(true).Trim() && contents != AssemblyDefinition(false).Trim())
                    throw new IOException($"Csay 程序集配置与现有文件冲突：{AssetPath(definition)}");
            }
            AddUpdate(definition, previous, AssemblyDefinition(layout.ugui));
        }
        foreach (var pair in sources)
        {
            var outputs = new List<string>();
            generated.Add(pair.Key, outputs);
            var folder = Path.GetDirectoryName(pair.Value);
            var sourceStem = Path.GetFileNameWithoutExtension(pair.Value);
            var legacyName = LegacyOutputName(pair.Value);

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

        written = ApplyPublishedScripts(staging, updates, obsolete);
        return generated;

        void AddUpdate(string target, string previous, string code)
        {
            if (!destinations.Add(target))
                throw new IOException($"多个 Csay 源文件会生成 {AssetPath(target)}。请将同名脚本放在不同文件夹中，或修改类型名。");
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

    private static bool ApplyPublishedScripts(string staging, List<(string Target, string Previous, string Code)> updates,
        HashSet<string> obsolete)
    {
        var pending = updates.Select(update => new
        {
            update.Target, update.Previous, update.Code,
            Move = update.Previous != null && !SamePath(update.Previous, update.Target),
            Write = update.Previous == null || File.ReadAllText(update.Previous) != update.Code,
        }).Where(update => update.Move || update.Write).ToArray();
        if (pending.Length == 0 && obsolete.Count == 0) return false;

        var undo = new Stack<(string Path, Action Restore)>();
        var backups = Path.Combine(staging, "rollback");
        var backupNumber = 0;
        AssetDatabase.StartAssetEditing();
        try
        {
            foreach (var update in pending)
            {
                Directory.CreateDirectory(Path.GetDirectoryName(update.Target));
                if (update.Move)
                {
                    MoveGeneratedAsset(update.Previous, update.Target);
                    undo.Push((update.Target, () => MoveGeneratedAsset(update.Target, update.Previous)));
                }
                if (update.Write)
                {
                    if (update.Previous == null)
                    {
                        using var stream = new FileStream(update.Target, FileMode.CreateNew, FileAccess.Write);
                        undo.Push((update.Target, () => File.Delete(update.Target)));
                        using var writer = new StreamWriter(stream);
                        writer.Write(update.Code);
                    }
                    else
                    {
                        RememberFile(update.Target);
                        File.WriteAllText(update.Target, update.Code);
                    }
                }
            }
            foreach (var script in obsolete)
            {
                RememberFile(script);
                File.Delete(script);
            }
        }
        catch (Exception error)
        {
            var failures = new List<string>();
            while (undo.Count > 0)
            {
                var step = undo.Pop();
                try { step.Restore(); }
                catch (Exception failure) { failures.Add($"{AssetPath(step.Path)}：{failure.Message}"); }
            }
            if (failures.Count > 0)
                throw new PublicationException($"生成文件写入失败：{error.Message}\n恢复未完成：{string.Join("\n", failures)}\n保留的临时目录：{staging}", error);
            throw new IOException($"生成文件写入失败：{error.Message}。已恢复本次改动的生成文件。", error);
        }
        finally { AssetDatabase.StopAssetEditing(); }
        return true;

        void RememberFile(string file)
        {
            Directory.CreateDirectory(backups);
            var backup = Path.Combine(backups, (++backupNumber).ToString() + "-" + Path.GetFileName(file));
            File.Copy(file, backup);
            undo.Push((file, () =>
            {
                try { File.Copy(backup, file, overwrite: true); }
                catch (IOException error) { throw new IOException($"备份 {backup}：{error.Message}", error); }
            }));
        }
    }

    private static void MoveGeneratedAsset(string from, string to)
    {
        var error = AssetDatabase.MoveAsset(AssetPath(from), AssetPath(to));
        if (!string.IsNullOrEmpty(error))
            throw new IOException($"无法保留脚本引用并移动 {AssetPath(from)}：{error}");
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

    internal static string SourceAssetPath(string owner)
    {
        if (string.IsNullOrEmpty(owner)) return null;
        var separator = owner.IndexOf('/');
        return AssetDatabase.GUIDToAssetPath(separator < 0 ? owner : owner.Substring(0, separator));
    }

#if !CSAY_UPM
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
#endif

    internal static void OpenBundledEditor(string file, int line, int column)
    {
#if CSAY_UPM
        CsayUpm.OpenEditor(file, line, column);
#else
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
#endif
    }

    private static (string Output, string Error)? Generate(string file, string root, string staging, string name,
        string csay, bool windows, string layoutPath)
    {
        var psi = CreateCompilerProcess(root, csay, windows, file);
        var output = Path.Combine(staging, name);
        psi.EnvironmentVariables["CSAY_BUILD_DIR"] = output;
        psi.EnvironmentVariables["CSAY_UNITY_RUNTIME_DIR"] = staging;
        psi.EnvironmentVariables["CSAY_OUTPUT_NAME"] = name;
        psi.EnvironmentVariables["CSAY_UNITY_SOURCE_PATH"] = Path.GetRelativePath(root, file).Replace('\\', '/');
        psi.EnvironmentVariables["CSAY_UNITY_DEPENDENCY_FILE"] = Path.Combine(output, "dependencies.json");
        psi.EnvironmentVariables["CSAY_UNITY_LAYOUT"] = layoutPath;
        var result = RunCompiler(psi);
        if (result.ExitCode == 0) return null;
        return (result.Output, result.Error);
    }

    private static ProcessStartInfo CreateCompilerProcess(string root, string csay, bool windows, string file, bool batch = false)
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
#if CSAY_UPM
        psi.FileName = csay;
        var input = batch ? "--unity-batch=" + file : file;
        psi.Arguments = CsayUpm.Quote(CsayUpm.CompilerFile) + " " + CsayUpm.Quote(input) + (batch ? "" : " --unity");
#else
        if (windows)
        {
            psi.FileName = "cmd.exe";
            psi.Arguments = batch
                ? "/d /v:off /s /c \"\"%CSAY_IMPORT_COMMAND%\" \"--unity-batch=%CSAY_IMPORT_SOURCE%\"\""
                : "/d /v:off /s /c \"\"%CSAY_IMPORT_COMMAND%\" \"%CSAY_IMPORT_SOURCE%\" --unity\"";
            psi.EnvironmentVariables["CSAY_IMPORT_COMMAND"] = csay;
            psi.EnvironmentVariables["CSAY_IMPORT_SOURCE"] = file;
        }
        else
        {
            psi.FileName = csay;
            var argument = batch ? "--unity-batch=" + file : file;
            psi.Arguments = "\"" + argument.Replace("\\", "\\\\").Replace("\"", "\\\"") + "\"" + (batch ? string.Empty : " --unity");
        }
#endif
        return psi;
    }

    internal static (int ExitCode, string Output, string Error) RunCompiler(ProcessStartInfo psi, int timeout = -1)
    {
        using var process = Process.Start(psi);
        if (process == null) throw new InvalidOperationException("无法启动 Csay：" + psi.FileName);
        var stdout = process.StandardOutput.ReadToEndAsync();
        var stderr = process.StandardError.ReadToEndAsync();
        if (!process.WaitForExit(timeout))
        {
            if (!process.HasExited) process.Kill();
            throw new TimeoutException("Csay 编译器启动超时。");
        }
        return (process.ExitCode, stdout.GetAwaiter().GetResult(), stderr.GetAwaiter().GetResult());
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
    private static void RegisterDiagnosticLinks()
    {
#if CSAY_UPM
        if (CsayUpm.HasLegacyImporter) return;
#endif
        EditorGUI.hyperLinkClicked += OpenDiagnostic;
    }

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
#if CSAY_UPM
        if (CsayUpm.HasLegacyImporter) return null;
#endif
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
#if CSAY_UPM
                CsayUpmUpdate.DrawPreferences();
#endif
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
#if CSAY_UPM
        if (CsayUpm.HasLegacyImporter) return;
#endif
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
#if CSAY_ENTITY_ID
        var references = DragAndDrop.entityIds ?? Array.Empty<EntityId>();
#else
        var references = DragAndDrop.objectReferences ?? Array.Empty<Object>();
#endif
        if (paths.Length > 1 || references.Length > 1) return null;
        var path = references.Length == 1 ? AssetDatabase.GetAssetPath(references[0]) : string.Empty;
        if (string.IsNullOrEmpty(path) && paths.Length == 1) path = paths[0];
        if (string.IsNullOrEmpty(path) || !path.StartsWith("Assets/", StringComparison.Ordinal) ||
            !path.EndsWith(".csay", StringComparison.OrdinalIgnoreCase)) return null;
        if (CsayEditor.IsGenerating || EditorApplication.isCompiling) return new DraggedScript { Path = path };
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
        stem = Regex.Replace(stem, @"[\uD800-\uDBFF][\uDC00-\uDFFF]",
            match => "λ" + char.ConvertToUtf32(match.Value, 0).ToString("x") + "λ");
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
#if CSAY_UPM
        if (CsayUpm.HasLegacyImporter) return false;
#endif
        var path = AssetDatabase.GetAssetPath(id);
        if (string.IsNullOrEmpty(path) || !path.StartsWith("Assets/", StringComparison.Ordinal)) return false;
        if (path.EndsWith(".cs", StringComparison.OrdinalIgnoreCase))
        {
            var generated = Path.Combine(CsayEditor.ProjectRoot, path);
            if (!File.Exists(generated) || !CsayEditor.ReadOwnership(generated, out var owner)) return false;
            path = CsayEditor.SourceAssetPath(owner);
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
#if CSAY_UPM
}
#endif
#endif
