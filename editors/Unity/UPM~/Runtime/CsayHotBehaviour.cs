using System;
using System.Collections.Generic;
using System.IO;
using System.Reflection;
using System.Threading.Tasks;
using UnityEngine;

namespace Csay.Unity
{
    [AddComponentMenu("Csay/可热重载组件")]
    [DisallowMultipleComponent]
    public sealed class CsayHotBehaviour : MonoBehaviour
    {
        [SerializeField] private string moduleName = "热重载计数";
        [SerializeField] private TextAsset initialModule = null;
        [SerializeField, Min(0.1f)] private float pollSeconds = 0.3f;

        private sealed class Version : IDisposable
        {
            public readonly byte[] Bytes;
            public readonly object Instance;
            public readonly Dictionary<string, MethodInfo> Methods;
            public readonly Dictionary<string, Action<float>> Messages;
            public readonly HashSet<string> PendingFrames;
            private readonly Action closeFiles;
            private readonly Action unload;

            public Version(byte[] bytes)
            {
                Bytes = bytes;
                var assembly = CsayHotAssembly.OpenImage(bytes, out unload);
                try
                {
                    closeFiles = CsayHotAssembly.FileCleanup(assembly);
                    var marker = CsayHotAssembly.ReadEntry(assembly).GetMethod("CsayHotComponentType", Type.EmptyTypes);
                    var type = marker?.Invoke(null, null) as Type;
                    if (type == null || type.Assembly != assembly || !type.IsClass || type.IsAbstract)
                        throw new FormatException("请使用 .csaycomponent.dll 格式的 Csay 组件。");
                    Methods = new Dictionary<string, MethodInfo>(StringComparer.Ordinal);
                    Messages = new Dictionary<string, Action<float>>(StringComparer.Ordinal);
                    PendingFrames = new HashSet<string>(StringComparer.Ordinal);
                    Instance = Activator.CreateInstance(type);
                    foreach (var method in type.GetMethods(BindingFlags.Instance | BindingFlags.Public))
                    {
                        if (method.DeclaringType?.Assembly != assembly || method.IsSpecialName || method.ContainsGenericParameters) continue;
                        if (!Methods.TryAdd(method.Name, method))
                            throw new FormatException($"热重载组件的方法「{method.Name}」必须使用唯一名称。");
                        if (method.Name == "唤醒" || method.Name == "启用" || method.Name == "启动" ||
                            method.Name == "禁用" || method.Name == "销毁" || method.Name == "重载后" ||
                            method.Name == "更新" || method.Name == "固定更新" || method.Name == "晚更新")
                        {
                            var parameters = method.GetParameters();
                            var frame = IsFrameMessage(method.Name);
                            if (method.ReturnType != typeof(void) ||
                                (parameters.Length != 0 && !(frame && parameters.Length == 1 && parameters[0].ParameterType == typeof(float))))
                                throw new FormatException($"生命周期方法「{method.Name}」的签名不正确。");
                            if (parameters.Length == 0)
                            {
                                var callback = (Action)method.CreateDelegate(typeof(Action), Instance);
                                Messages.Add(method.Name, _ => callback());
                            }
                            else Messages.Add(method.Name, (Action<float>)method.CreateDelegate(typeof(Action<float>), Instance));
                            if (frame) PendingFrames.Add(method.Name);
                        }
                    }
                }
                catch
                {
                    try { closeFiles?.Invoke(); }
                    finally { unload(); }
                    throw;
                }
            }

            public void Message(string name, float frame = 0)
            {
                if (Messages.TryGetValue(name, out var callback)) callback(frame);
            }

            private static bool IsFrameMessage(string name) => name == "更新" || name == "固定更新" || name == "晚更新";

            public void Dispose()
            {
                try { closeFiles(); }
                finally { unload(); }
            }
        }

        private Version current;
        private Version previous;
        private bool candidatePending;
        private bool restoringAtStartup;
        private bool enabledInScene;
        private bool started;
        private bool compiling;
        private double nextPoll;
        private double nextRecoveryWrite;
        private (DateTime Modified, long Length)? seenFile;
        private (DateTime Modified, long Length)? seenDiagnostic;
        private byte[] seenContents;
        private byte[] initialPayload;
        private byte[] lastGoodPayload;
        private string error;
        private string compilerError;
        private string recoveryError;
        private bool destroyed;

        public static bool IsSupported => CsayHotAssembly.IsSupported;
        public bool IsReady => current != null;
        public string ModulePath { get; private set; }
        public string LastError => compilerError ?? error ?? recoveryError;

        private void Awake()
        {
            if (!IsSupported) { Report("组件热重载需要 Unity 7 或更新版的桌面 CoreCLR Player。"); return; }
            if (string.IsNullOrWhiteSpace(moduleName) || moduleName.IndexOfAny(Path.GetInvalidFileNameChars()) >= 0 ||
                moduleName.IndexOf('/') >= 0 || moduleName.IndexOf('\\') >= 0)
            {
                Report("Csay 组件模块名必须是单个文件名。");
                return;
            }
            ModulePath = Path.Combine(Application.persistentDataPath, "Csay", moduleName + ".csaycomponent.dll");
            if (initialModule != null) initialPayload = initialModule.bytes;
            if (!RestoreLastGoodModule() && initialPayload != null) Replace(initialPayload, false);
            Debug.Log($"Csay 热重载组件文件：{ModulePath}", this);
        }

        private void OnEnable() { enabledInScene = true; Message("启用"); }
        private void Start()
        {
            started = true;
            Message("启动");
            Confirm();
        }
        private void OnDisable() { enabledInScene = false; Message("禁用"); SaveRecoveryModule(); }
        private void FixedUpdate() => Message("固定更新", Time.fixedDeltaTime);
        private void LateUpdate() => Message("晚更新", Time.deltaTime);

        private void Update()
        {
            if (restoringAtStartup)
            {
                Message("更新", Time.deltaTime);
                // 保存的版本已验证过，恢复时无需等一个可能因暂停而不会调度的 FixedUpdate。
                if (restoringAtStartup) Confirm(startupFrame: true);
                return;
            }
            if (Time.realtimeSinceStartupAsDouble >= nextPoll)
            {
                nextPoll = Time.realtimeSinceStartupAsDouble + Mathf.Max(0.1f, pollSeconds);
                ReloadFromDisk();
            }
            Message("更新", Time.deltaTime);
        }

        private void OnDestroy()
        {
            destroyed = true;
            Message("销毁");
            Release(current);
            Release(previous);
            current = previous = null;
        }

        public bool ReloadFromDisk()
        {
            if (ModulePath == null || destroyed || restoringAtStartup) return false;
            SaveRecoveryModule();
            try
            {
                if (CsayHotScript.ReadChanged(ModulePath + ".error.txt", 4 * 1024 * 1024, ref seenDiagnostic, out var diagnostic))
                {
                    compilerError = diagnostic == null ? null : CsayHotScript.ReadText(diagnostic);
                    if (compilerError != null) Debug.LogError(compilerError, this);
                }
                return CsayHotScript.ReadChanged(ModulePath, CsayHotAssembly.MaximumBytes, ref seenFile, out var bytes) &&
                    bytes != null && Replace(bytes);
            }
            catch (Exception ex) when (ex is IOException || ex is UnauthorizedAccessException || ex is FormatException)
            {
                Report(ex.Message);
                return false;
            }
        }

        private bool RestoreLastGoodModule()
        {
            (DateTime Written, long Size)? stamp = null;
            try
            {
                if (!CsayHotScript.ReadChanged(ModulePath + ".last-good", CsayHotAssembly.MaximumBytes, ref stamp, out var bytes)
                    || bytes == null) return false;
                if (!Replace(bytes)) return false;
                lastGoodPayload = bytes;
                restoringAtStartup = true;
                return true;
            }
            catch (Exception ex) when (ex is IOException || ex is UnauthorizedAccessException || ex is FormatException)
            {
                ReportRecoveryError("无法读取上次确认的 Csay 组件。" + ex.Message);
                return false;
            }
        }

        private void SaveRecoveryModule()
        {
            if (ModulePath == null || current == null || candidatePending || current.Bytes == lastGoodPayload ||
                current.Bytes == initialPayload || Time.realtimeSinceStartupAsDouble < nextRecoveryWrite) return;
            try
            {
                CsayHotScript.WriteRecoveryModule(ModulePath + ".last-good", current.Bytes);
                lastGoodPayload = current.Bytes;
                recoveryError = null;
            }
            catch (Exception ex) when (ex is IOException || ex is UnauthorizedAccessException)
            {
                nextRecoveryWrite = Time.realtimeSinceStartupAsDouble + 2;
                ReportRecoveryError("无法保存已确认的 Csay 组件。" + ex.Message);
            }
        }

        private void ReportRecoveryError(string message)
        {
            if (recoveryError != message) Debug.LogWarning(message, this);
            recoveryError = message;
        }

        private bool Replace(byte[] bytes, bool validateOnFrames = true)
        {
            if (seenContents != null && seenContents.AsSpan().SequenceEqual(bytes)) return false;
            seenContents = bytes;
            Version next = null;
            try
            {
                next = new Version(bytes);
                if (current == null)
                {
                    next.Message("唤醒");
                    if (enabledInScene) next.Message("启用");
                    if (started) next.Message("启动");
                }
                else
                {
                    var baseline = candidatePending && previous != null ? previous : current;
                    if (baseline.Instance.GetType().FullName != next.Instance.GetType().FullName)
                        throw new InvalidOperationException("热重载组件的类名已更改。");
                    new CsayHotComponentState(baseline.Instance, next.Instance);
                    next.Message("重载后");
                }
            }
            catch (Exception ex)
            {
                Release(next);
                Report("Csay 组件换版失败。" + (ex.InnerException ?? ex));
                return false;
            }
            if (candidatePending) Release(current);
            else previous = current;
            current = next;
            candidatePending = validateOnFrames;
            error = null;
            return true;
        }

        private void Message(string name, float frame = 0)
        {
            if (current == null || !current.Messages.ContainsKey(name)) return;
            try
            {
                current.Message(name, frame);
                if (candidatePending)
                {
                    current.PendingFrames.Remove(name);
                    Confirm();
                }
            }
            catch (Exception ex) { HandleCallFailure(ex); }
        }

        public bool TryInvoke(string name, out object result, params object[] arguments)
        {
            result = null;
            if (name == null || current == null || !current.Methods.TryGetValue(name, out var method)) return false;
            try
            {
                var value = method.Invoke(current.Instance, arguments);
                if (value != null && !(value is string) && !value.GetType().IsPrimitive && !(value is UnityEngine.Object))
                {
                    Report($"组件方法「{name}」的返回值必须是基础值或 Unity 对象。");
                    return false;
                }
                result = value;
                Confirm();
                return true;
            }
            catch (TargetInvocationException ex) { HandleCallFailure(ex.InnerException ?? ex); return false; }
            catch (ArgumentException ex) { Report(ex.Message); return false; }
            catch (TargetParameterCountException ex) { Report(ex.Message); return false; }
        }

        public async Task<CsayPlayerCompileResult> CompileSourceAsync(string sourcePath, string text)
        {
            if (ModulePath == null || destroyed) return new CsayPlayerCompileResult(false, error ?? "Csay 组件尚未就绪。");
            if (restoringAtStartup) return new CsayPlayerCompileResult(false, "正在启动上次确认的 Csay 组件，请稍后再编译。");
            if (compiling) return new CsayPlayerCompileResult(false, "这个组件正在编译。");
            compiling = true;
            try
            {
                var result = await CsayPlayerCompiler.CompileSourceAsync(sourcePath, text, ModulePath);
                if (!destroyed && result.Success && !ReloadFromDisk() && LastError != null)
                    return new CsayPlayerCompileResult(false, LastError);
                return result;
            }
            finally { compiling = false; }
        }

        private void Confirm(bool startupFrame = false)
        {
            if (!candidatePending || !started || (!startupFrame && current.PendingFrames.Count != 0)) return;
            Release(previous);
            previous = null;
            candidatePending = false;
            restoringAtStartup = false;
            SaveRecoveryModule();
        }

        private void HandleCallFailure(Exception failure)
        {
            if (candidatePending)
            {
                var failed = current.Bytes;
                var useBundled = restoringAtStartup && previous == null && initialPayload != null;
                Release(current);
                current = previous;
                previous = null;
                candidatePending = false;
                restoringAtStartup = false;
                if (useBundled)
                {
                    Replace(initialPayload, false);
                    seenContents = failed;
                }
                Report((current == null ? "Csay 组件未能启动。" : "已恢复上一版 Csay 组件。") + failure);
            }
            else Report(failure.ToString());
        }

        private void Release(Version version)
        {
            try { version?.Dispose(); }
            catch (Exception ex) { Debug.LogWarning("无法清理旧 Csay 组件资源。" + ex.Message, this); }
        }

        private void Report(string message)
        {
            if (error != message) Debug.LogError(message, this);
            error = message;
        }
    }
}
