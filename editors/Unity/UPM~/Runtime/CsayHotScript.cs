using System;
using System.Collections.Generic;
using System.IO;
using System.Threading;
using System.Threading.Tasks;
using UnityEngine;

namespace Csay.Unity
{
    public enum CsayHotBackend
    {
        [InspectorName("字节码")] Bytecode,
        [InspectorName("CoreCLR DLL")] CoreClrDll,
        [InspectorName("按 Player 自动选择")] Auto
    }

    [AddComponentMenu("Csay/热重载模块")]
    [DisallowMultipleComponent]
    public sealed partial class CsayHotScript : MonoBehaviour
    {
        [SerializeField] private string moduleName = "订单规则";
        [SerializeField] private CsayHotBackend backend = CsayHotBackend.Auto;
        [SerializeField] private TextAsset initialModule = null;
        [SerializeField] private TextAsset initialDllModule = null;
        [SerializeField, Min(0.1f)] private float pollSeconds = 0.3f;

        private const int MaximumFileBytes = 4 * 1024 * 1024;
        private CsayModuleFiles files;
        private long revision;
        private double nextPoll;
        private double nextRecoveryWrite;
        private bool recoveryRead;
        private object initialPayload;
        private byte[] lastModuleBytes;
        private object lastGoodPayload;
        private string compilerError;
        private string runtimeError;
        private string fileError;
        private string recoveryError;
        private CsayHotBackend? activeBackend;

        public CsayHotModule Module { get; } = new CsayHotModule();
        private readonly CsayHotAssembly assemblyModule = new CsayHotAssembly();
        private bool UsesAssembly => Backend == CsayHotBackend.CoreClrDll;
        private int MaximumModuleBytes => UsesAssembly ? CsayHotAssembly.MaximumBytes : MaximumFileBytes;
        private object SuccessfulModule => UsesAssembly ? (object)assemblyModule.SuccessfulModule : Module.SuccessfulModule;

        public CsayHotBackend Backend => activeBackend ?? SelectBackend();
        public bool IsReady => UsesAssembly ? assemblyModule.IsReady : Module.IsReady;
        public string ModulePath { get; private set; }
        public string SourcePath => ModulePath == null ? null : Path.Combine(Path.GetDirectoryName(ModulePath), moduleName + ".csay");
        public string LastError => compilerError ?? runtimeError ?? fileError ?? recoveryError;

        public void Require(string name, CsayHotType returnType, params CsayHotType[] parameters)
        {
            if (UsesAssembly) assemblyModule.Require(name, returnType, parameters);
            else Module.Require(name, returnType, parameters);
        }

        public bool TryInvoke(string name, out object result, out string error, params object[] arguments) =>
            UsesAssembly ? assemblyModule.TryInvoke(name, out result, out error, arguments)
                : Module.TryInvoke(name, out result, out error, arguments);

        // 超过 Func/Action 的参数上限时，保留签名检查和同样的宿主生命周期。
        public Func<object[], object> Bind(string name, CsayHotType returnType, params CsayHotType[] parameters)
        {
            Require(name, returnType, parameters);
            if (UsesAssembly)
            {
                var dll = assemblyModule;
                return args =>
                {
                    if (!dll.IsReady) throw new InvalidOperationException("Csay 热重载 DLL 尚未就绪。");
                    if (dll.TryInvoke(name, out var result, out var error, args)) return result;
                    throw new CsayHotExecutionException(error);
                };
            }
            var vm = Module;
            return args => vm.Invoke(name, args);
        }

        private (CsayHotModule Vm, CsayHotAssembly Dll) Register(string name, Type result, params Type[] parameters)
        {
            Require(name, CsayHotAssembly.TypeOf(result), Array.ConvertAll(parameters, CsayHotAssembly.TypeOf));
            // 闭包仅持有运行时。宿主销毁时解除事件，外部保存的委托不会保活游戏对象。
            if (UsesAssembly) return (null, assemblyModule);
            return (Module, null);
        }

        private static T Argument<T>(T value)
        {
            if (typeof(T) == typeof(string) && value is null) throw new ArgumentNullException(nameof(value));
            return value;
        }

        private void Awake()
        {
            activeBackend = SelectBackend();
            Module.RolledBack += message => ShowRuntimeError($"已切回上一版 Csay 脚本。{message}");
            assemblyModule.RolledBack += message => ShowRuntimeError($"已切回上一版 Csay DLL。{message}");
            assemblyModule.CleanupFailed += message => Debug.LogWarning(message, this);
            if (backend == CsayHotBackend.CoreClrDll && !UsesAssembly)
                Debug.LogWarning("当前 Player 不支持 Csay DLL，已使用字节码。", this);
            if (!UsesAssembly) LoadInitialModule();

            if (string.IsNullOrWhiteSpace(moduleName) || moduleName.IndexOfAny(Path.GetInvalidFileNameChars()) >= 0 ||
                moduleName.Contains("/") || moduleName.Contains("\\"))
            {
                ShowRuntimeError("Csay 热重载模块名必须是单个文件名。");
                return;
            }
            var directory = Application.persistentDataPath;
            if (string.IsNullOrEmpty(directory)) return;
            ModulePath = Path.Combine(directory, "Csay", moduleName + (UsesAssembly ? ".csayhot.dll" : ".csaybc.json"));
            Debug.Log($"Csay 热重载文件：{ModulePath}", this);
        }

        private void Start()
        {
            // DLL 的入口在其他组件的 Awake 登记完成后才装载。
            if (UsesAssembly) LoadInitialModule();
        }

        private CsayHotBackend SelectBackend()
        {
            if (backend == CsayHotBackend.Bytecode || !CsayHotAssembly.IsSupported) return CsayHotBackend.Bytecode;
            // 只有字节码随构建分发时，也能在 CoreCLR 上离线启动。
            if (backend == CsayHotBackend.Auto && initialDllModule == null && initialModule != null && !IsDll(initialModule.bytes))
                return CsayHotBackend.Bytecode;
            return CsayHotBackend.CoreClrDll;
        }

        private void LoadInitialModule()
        {
            var asset = UsesAssembly ? initialDllModule ?? initialModule : initialModule;
            if (asset == null) return;
            var bytes = asset.bytes;
            if (!UsesAssembly && IsDll(bytes)) return;
            if (UsesAssembly && initialDllModule == null && !IsDll(bytes)) return;
            initialPayload = UsesAssembly ? (object)bytes : ReadText(bytes);
            if (!LoadPayload(initialPayload, false, out var error)) ShowRuntimeError(error);
        }

        private static bool IsDll(byte[] bytes) => bytes.Length >= 2 && bytes[0] == 'M' && bytes[1] == 'Z';

        private void Update()
        {
            if (ModulePath == null || Time.realtimeSinceStartupAsDouble < nextPoll) return;
            Poll(false);
        }

        public void ReloadFromDisk() => Poll(true);

        public Task<CsayPlayerCompileResult> CompileSourceAsync(string text, CancellationToken cancellation = default) =>
            Compile(text ?? "", cancellation);

        public Task<CsayPlayerCompileResult> CompileFileAsync(CancellationToken cancellation = default) =>
            Compile(null, cancellation);

        private async Task<CsayPlayerCompileResult> Compile(string text, CancellationToken cancellation)
        {
            if (ModulePath == null) return new CsayPlayerCompileResult(false, LastError ?? "Csay 规则模块尚未就绪。");
            var result = text == null
                ? await CsayPlayerCompiler.CompileFileAsync(SourcePath, ModulePath, cancellation)
                : await CsayPlayerCompiler.CompileSourceAsync(SourcePath, text, ModulePath, cancellation);
            if (!result.Success) return result;
            if (ModulePath == null) return result.LoadFailed("已编译，但目标组件已销毁。");
            ReloadFromDisk();
            return LastError == null ? result : result.LoadFailed(LastError);
        }

        private void Poll(bool force)
        {
            if (ModulePath == null) return;
            files ??= CsayModuleFiles.Acquire(ModulePath);
            ReadRecoveryModule();
            SaveRecoveryModule();
            try
            {
                files.Poll(MaximumModuleBytes, pollSeconds, force, ref nextPoll);
                if (revision != files.Revision && files.Contents != null && Load(files.Contents))
                    Debug.Log($"已载入 Csay 模块「{moduleName}」。", this);
                revision = files.Revision;
                if (compilerError != files.Diagnostic)
                {
                    compilerError = files.Diagnostic;
                    if (compilerError != null) Debug.LogError(compilerError, this);
                }
                fileError = null;
            }
            catch (Exception ex) when (ex is IOException || ex is UnauthorizedAccessException || ex is FormatException)
            {
                if (fileError != ex.Message) Debug.LogError(ex.Message, this);
                fileError = ex.Message;
            }
        }

        private void OnDisable()
        {
            if (recoveryRead) SaveRecoveryModule();
        }

        private void OnDestroy()
        {
            files?.Release();
            files = null;
            ModulePath = null;
            Module.Unload();
            assemblyModule.Dispose();
        }

        private void ReadRecoveryModule()
        {
            if (recoveryRead) return;
            recoveryRead = true;
            (DateTime Written, long Size)? stamp = null;
            try
            {
                if (!ReadChanged(ModulePath + ".last-good", MaximumModuleBytes, ref stamp, out var contents)) return;
                var payload = UsesAssembly ? (object)contents : ReadText(contents);
                if (!LoadPayload(payload, true, out var error))
                {
                    ReportRecoveryError($"上次的 Csay 恢复版本无法载入。{error}");
                    return;
                }
                lastGoodPayload = SuccessfulModule;
                lastModuleBytes = contents;
                runtimeError = null;
            }
            catch (Exception ex) when (ex is IOException || ex is UnauthorizedAccessException || ex is FormatException)
            {
                ReportRecoveryError($"无法读取 Csay 恢复版本。{ex.Message}");
            }
        }

        private void SaveRecoveryModule()
        {
            var payload = SuccessfulModule;
            if (payload == null || Equals(payload, lastGoodPayload) || (lastGoodPayload == null && Equals(payload, initialPayload))) return;
            if (Time.realtimeSinceStartupAsDouble < nextRecoveryWrite) return;
            try
            {
                files.SaveRecovery(payload);
                lastGoodPayload = payload;
                recoveryError = null;
            }
            catch (Exception ex) when (ex is IOException || ex is UnauthorizedAccessException)
            {
                nextRecoveryWrite = Time.realtimeSinceStartupAsDouble + 2;
                ReportRecoveryError($"无法保存 Csay 恢复版本。{ex.Message}");
            }
        }

        internal static void WriteRecoveryModule(string target, object payload)
        {
            var staging = target + "." + Guid.NewGuid().ToString("N") + ".tmp";
            Directory.CreateDirectory(Path.GetDirectoryName(target));
            try
            {
                if (payload is byte[] assembly) File.WriteAllBytes(staging, assembly);
                else File.WriteAllText(staging, (string)payload);
                if (File.Exists(target)) File.Replace(staging, target, null);
                else File.Move(staging, target);
            }
            finally { File.Delete(staging); }
        }

        private void ReportRecoveryError(string error)
        {
            if (recoveryError != error) Debug.LogWarning(error, this);
            recoveryError = error;
        }

        private bool Load(byte[] contents)
        {
            if (lastModuleBytes != null && lastModuleBytes.AsSpan().SequenceEqual(contents)) return false;
            lastModuleBytes = contents;
            var payload = UsesAssembly ? (object)contents : ReadText(contents);
            if (!LoadPayload(payload, false, out var error))
            {
                ShowRuntimeError(error);
                return false;
            }
            runtimeError = null;
            return true;
        }

        private bool LoadPayload(object payload, bool restored, out string error) =>
            UsesAssembly ? assemblyModule.TryReload((byte[])payload, restored, out error)
                : restored ? Module.TryRestore((string)payload, out error) : Module.TryReload((string)payload, out error);

        internal static string ReadText(byte[] bytes)
        {
            using (var stream = new MemoryStream(bytes, false))
            using (var reader = new StreamReader(stream))
                return reader.ReadToEnd();
        }

        private void ShowRuntimeError(string error)
        {
            if (runtimeError != error) Debug.LogError(error, this);
            runtimeError = error;
        }

        internal static bool ReadChanged(string path, int maximumBytes, ref (DateTime Written, long Size)? stamp, out byte[] contents)
            => ReadChanged(new FileInfo(path), maximumBytes, ref stamp, out contents);

        internal static bool ReadChanged(FileInfo file, int maximumBytes, ref (DateTime Written, long Size)? stamp, out byte[] contents)
        {
            contents = null;
            file.Refresh();
            if (!file.Exists)
            {
                var wasPresent = stamp.HasValue;
                stamp = null;
                return wasPresent;
            }
            var next = (Written: file.LastWriteTimeUtc, Size: file.Length);
            if (stamp == next) return false;
            var path = file.FullName;
            using (var stream = new FileStream(path, FileMode.Open, FileAccess.Read, FileShare.Read | FileShare.Delete))
            {
                contents = new byte[CheckedSize(stream, maximumBytes)];
                ReadFully(stream, contents, contents.Length);
            }
            stamp = next;
            return true;
        }

        internal static int CheckedSize(FileStream stream, int maximumBytes)
        {
            var size = stream.Length;
            if (size > maximumBytes) throw new FormatException($"Csay 模块或诊断文件超过 {maximumBytes / (1024 * 1024)} MiB：{stream.Name}");
            return (int)size;
        }

        internal static void ReadFully(FileStream stream, byte[] contents, int length)
        {
            var read = 0;
            while (read < length)
            {
                var count = stream.Read(contents, read, length - read);
                if (count == 0) throw new IOException($"读取时文件长度发生变化：{stream.Name}");
                read += count;
            }
        }
    }

    // 主线程按模块路径共享磁盘快照。实例、回退状态和程序集仍分别由各个组件持有。
#if UNITY_6000_6_OR_NEWER || UNITY_7000_0_OR_NEWER
    [global::Unity.Scripting.LifecycleManagement.NoAutoStaticsCleanup]
#endif
    internal sealed class CsayModuleFiles
    {
        private static readonly Dictionary<string, CsayModuleFiles> Active =
            new Dictionary<string, CsayModuleFiles>(Path.DirectorySeparatorChar == '\\' ? StringComparer.OrdinalIgnoreCase : StringComparer.Ordinal);
        private readonly FileInfo module;
        private readonly FileInfo diagnostic;
        private (DateTime Written, long Size)? moduleStamp;
        private (DateTime Written, long Size)? diagnosticStamp;
        private double lastPoll = double.NegativeInfinity;
        private int users;
        private object saved;
        internal byte[] Contents { get; private set; }
        internal string Diagnostic { get; private set; }
        internal long Revision { get; private set; }

        private CsayModuleFiles(string path)
        {
            module = new FileInfo(path);
            diagnostic = new FileInfo(path + ".error.txt");
        }

        internal static CsayModuleFiles Acquire(string path)
        {
            path = Path.GetFullPath(path);
            if (!Active.TryGetValue(path, out var files)) Active.Add(path, files = new CsayModuleFiles(path));
            files.users++;
            return files;
        }

        internal void Release()
        {
            if (--users == 0) Active.Remove(module.FullName);
        }

        internal void Poll(int maximumBytes, float seconds, bool force, ref double nextPoll)
        {
            var now = Time.realtimeSinceStartupAsDouble;
            var interval = Mathf.Max(0.1f, seconds);
            nextPoll = lastPoll + interval;
            if (!force && now < nextPoll) return;
            nextPoll = now + interval;
            var currentDiagnostic = force ? null : diagnosticStamp;
            if (CsayHotScript.ReadChanged(diagnostic, 4 * 1024 * 1024, ref currentDiagnostic, out var message) ||
                currentDiagnostic != diagnosticStamp)
            {
                Diagnostic = message == null ? null : CsayHotScript.ReadText(message);
                diagnosticStamp = currentDiagnostic;
            }
            var stamp = force ? null : moduleStamp;
            if (CsayHotScript.ReadChanged(module, maximumBytes, ref stamp, out var bytes) || stamp != moduleStamp)
            {
                moduleStamp = stamp;
                if (bytes == null || Contents == null || !Contents.AsSpan().SequenceEqual(bytes))
                {
                    Contents = bytes;
                    Revision++;
                }
            }
            lastPoll = now;
        }

        internal void SaveRecovery(object payload)
        {
            if (Equals(saved, payload)) return;
            CsayHotScript.WriteRecoveryModule(module.FullName + ".last-good", payload);
            saved = payload;
        }
    }
}
