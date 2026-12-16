using System;
using System.Collections.Generic;
using System.IO;
using System.Reflection;
using System.Threading;
using System.Threading.Tasks;
using UnityEngine;

namespace Csay.Unity
{
    [AddComponentMenu("Csay/可热重载组件")]
    public class CsayHotBehaviour : MonoBehaviour
    {
        [SerializeField] private string moduleName = "热重载计数";
        [SerializeField] private TextAsset initialModule = null;
        [SerializeField, Min(0.1f)] private float pollSeconds = 0.3f;

        private sealed class Version : IDisposable
        {
            public readonly byte[] Bytes;
            public readonly object Instance;
            public string Failure;
            public readonly Dictionary<string, MethodInfo> Methods;
            public readonly Dictionary<string, Action<float>> Messages;
            public readonly HashSet<string> PendingFrames;
            private readonly CsayComponentModule.Image image;

            public Version(byte[] bytes, CsayComponentModule.Image image)
            {
                Bytes = bytes;
                this.image = image;
                try
                {
                    var type = image.Type;
                    if (typeof(MonoBehaviour).IsAssignableFrom(type))
                        throw new FormatException("请使用游戏对象的 AddCsay 方法直接挂载 MonoBehaviour。");
                    Methods = new Dictionary<string, MethodInfo>(StringComparer.Ordinal);
                    Messages = new Dictionary<string, Action<float>>(StringComparer.Ordinal);
                    PendingFrames = new HashSet<string>(StringComparer.Ordinal);
                    Instance = Activator.CreateInstance(type);
                    foreach (var method in type.GetMethods(BindingFlags.Instance | BindingFlags.Public | BindingFlags.NonPublic))
                    {
                        if (method.DeclaringType?.Assembly != type.Assembly || method.IsSpecialName || method.ContainsGenericParameters) continue;
                        if (method.IsPublic && !Methods.TryAdd(method.Name, method))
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
                    image.Dispose();
                    throw;
                }
            }

            public void Message(string name, float frame = 0)
            {
                if (Messages.TryGetValue(name, out var callback)) callback(frame);
            }

            private static bool IsFrameMessage(string name) => name == "更新" || name == "固定更新" || name == "晚更新";

            public void Dispose() => image.Dispose();
        }

        private Version current;
        private Version previous;
        private bool previousPending;
        private bool previousStarted;
        private bool previousEnabled;
        private bool candidatePending;
        private bool restoringAtStartup;
        private bool enabledInScene;
        private bool started;
        private double nextPoll;
        private double nextRecoveryWrite;
        private CsayModuleFiles files;
        private long revision;
        private long reloadRequest;
        private long manualRequest;
        private int compiling;
        private byte[] seenContents;
        private byte[] initialPayload;
        private byte[] lastGoodPayload;
        private string error;
        private string compilerError;
        private string fileError;
        private string recoveryError;
        private bool destroyed;

        public static bool IsSupported => CsayHotAssembly.IsSupported;
        public bool IsReady => current != null;
        public string ModuleName => moduleName;
        public string ModulePath { get; private set; }
        public string SourcePath => ModulePath == null ? null : Path.Combine(Path.GetDirectoryName(ModulePath), moduleName + ".csay");
        public string LastError => compilerError ?? fileError ?? error ?? recoveryError;

        protected virtual void Awake()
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

        protected void OnEnable() { enabledInScene = true; Message("启用"); }
        protected void Start()
        {
            started = true;
            Message("启动");
            Confirm();
        }
        protected void OnDisable() { enabledInScene = false; Message("禁用"); SaveRecoveryModule(); }
        protected void FixedUpdate() => Message("固定更新", Time.fixedDeltaTime);
        protected void LateUpdate() => Message("晚更新", Time.deltaTime);

        protected void Update()
        {
            if (restoringAtStartup)
            {
                Message("更新", Time.deltaTime);
                // 保存的版本已验证过，恢复时无需等一个可能因暂停而不会调度的 FixedUpdate。
                if (restoringAtStartup) Confirm(startupFrame: true);
                return;
            }
            // 编译器先写 DLL，异步结果稍后才回到主线程。不能让轮询抢先应用尚未核对的结果。
            if (compiling == 0 && Time.realtimeSinceStartupAsDouble >= nextPoll) Poll(false);
            Message("更新", Time.deltaTime);
            // 只有业务方法的版本也必须在第一帧释放旧程序集。
            if (candidatePending) Confirm();
        }

        protected void OnDestroy()
        {
            destroyed = true;
            Message("销毁");
            Release(current);
            Release(previous);
            current = previous = null;
            files?.Release();
            files = null;
        }

        internal void BindModule(CsayComponentModule module)
        {
            moduleName = module.Name;
            ModulePath = module.ModulePath;
            initialPayload = module.Bytes;
        }

        internal void ActivateModule(CsayComponentModule.Image image = null)
        {
            if (!Replace(initialPayload, image: image))
            {
                enabled = false;
                Destroy(this);
                return;
            }
            nextPoll = Time.realtimeSinceStartupAsDouble + Mathf.Max(0.1f, pollSeconds);
        }

        public bool ReloadFromDisk()
        {
            manualRequest = ++reloadRequest;
            return Poll(true);
        }

        internal async Task<MonoBehaviour> ReloadSourceAsync(string source, CancellationToken cancellation)
        {
            if (destroyed || ModulePath == null || restoringAtStartup)
                throw new InvalidOperationException("Csay 组件尚未就绪。");
            var request = ++reloadRequest;
            CsayComponentModule module;
            compiling++;
            try { module = await CsayComponentModule.CompileAsync(SourcePath, source, cancellation); }
            finally { compiling--; }
            if (request != reloadRequest)
            {
                if (manualRequest == reloadRequest) seenContents = module.Bytes;
                throw new OperationCanceledException("编译期间该组件已收到更新的换版请求。");
            }
            cancellation.ThrowIfCancellationRequested();
            ApplyModule(module);
            return await WaitForFrame(cancellation);
        }

        internal void ReloadModule(CsayComponentModule module)
        {
            manualRequest = ++reloadRequest;
            ApplyModule(module);
        }

        private void ApplyModule(CsayComponentModule module)
        {
            if (destroyed || ModulePath == null || restoringAtStartup)
                throw new InvalidOperationException("Csay 组件尚未就绪。");
            if (current == null && !isActiveAndEnabled && !started)
            {
                // 从未激活的动态组件尚无可迁移实例，留待首次 Awake 创建。
                initialPayload = module.Bytes;
                return;
            }
            if (!Replace(module.Bytes, retry: true) && error != null) throw new InvalidOperationException(error);
        }

        private bool Poll(bool force, bool observeOnly = false)
        {
            if (ModulePath == null || destroyed || restoringAtStartup) return false;
            files ??= CsayModuleFiles.Acquire(ModulePath);
            SaveRecoveryModule();
            try
            {
                files.Poll(CsayHotAssembly.MaximumBytes, pollSeconds, force, ref nextPoll);
                fileError = null;
                if (compilerError != files.Diagnostic)
                {
                    compilerError = files.Diagnostic;
                    if (compilerError != null) Debug.LogError(compilerError, this);
                }
                if (!force && revision == files.Revision) return false;
                revision = files.Revision;
                return !observeOnly && files.Contents != null && Replace(files.Contents, retry: force);
            }
            catch (Exception ex) when (ex is IOException || ex is UnauthorizedAccessException || ex is FormatException)
            {
                if (fileError != ex.Message) Debug.LogError(ex.Message, this);
                fileError = ex.Message;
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
                files ??= CsayModuleFiles.Acquire(ModulePath);
                files.SaveRecovery(current.Bytes);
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

        private bool Replace(byte[] bytes, bool validateOnFrames = true, CsayComponentModule.Image image = null, bool retry = false)
        {
            // 自动检查跳过已取消或已失败的版本，手动换版允许重试。
            if (!retry && seenContents != null && seenContents.AsSpan().SequenceEqual(bytes)) return false;
            seenContents = bytes;
            if (current != null && current.Bytes.AsSpan().SequenceEqual(bytes))
            {
                error = null;
                return false;
            }
            Version next = null;
            try
            {
                next = new Version(bytes, image ?? new CsayComponentModule.Image(bytes));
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
            // 首次挂载也需要首帧验证。连续换版只淘汰中间候选，保留最早的可回退实例。
            if (previous != null) Release(current);
            else if (current != null)
            {
                previous = current;
                previousPending = candidatePending;
                previousStarted = started;
                previousEnabled = enabledInScene;
            }
            current = next;
            candidatePending = validateOnFrames;
            error = null;
            return true;
        }

        private void Message(string name, float frame = 0)
        {
            if (current == null || !current.Messages.TryGetValue(name, out var callback)) return;
            try
            {
                callback(frame);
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

        public Task<CsayPlayerCompileResult> CompileSourceAsync(string text, CancellationToken cancellation = default) =>
            Compile(SourcePath, text ?? "", cancellation);

        public Task<CsayPlayerCompileResult> CompileFileAsync(CancellationToken cancellation = default) =>
            Compile(SourcePath, null, cancellation);

        public Task<CsayPlayerCompileResult> CompileSourceAsync(string sourcePath, string text) =>
            Compile(sourcePath, text ?? "", default);

        private async Task<CsayPlayerCompileResult> Compile(string sourcePath, string text, CancellationToken cancellation)
        {
            if (ModulePath == null || destroyed) return new CsayPlayerCompileResult(false, error ?? "Csay 组件尚未就绪。");
            if (restoringAtStartup) return new CsayPlayerCompileResult(false, "正在启动上次确认的 Csay 组件，请稍后再编译。");
            var request = ++reloadRequest;
            CsayPlayerCompileResult result;
            compiling++;
            try
            {
                result = text == null
                    ? await CsayPlayerCompiler.CompileFileAsync(sourcePath, ModulePath, cancellation)
                    : await CsayPlayerCompiler.CompileSourceAsync(sourcePath, text, ModulePath, cancellation);
            }
            finally { compiling--; }
            if (!result.Success) return result;
            if (request != reloadRequest)
            {
                if (manualRequest == reloadRequest) Poll(true, observeOnly: true);
                return result.LoadFailed("编译期间该组件已收到更新的换版请求。");
            }
            if (destroyed) return result.LoadFailed("已编译，但目标组件已销毁。");
            if (!Poll(true) && LastError != null) return result.LoadFailed(LastError);
            return result;
        }

        internal async Task<MonoBehaviour> WaitForFrame(CancellationToken cancellation)
        {
            var candidate = current;
            if (candidate == null && !destroyed && !started && !isActiveAndEnabled && initialPayload != null) return this;
            if (candidate == null) throw new InvalidOperationException(LastError ?? "Csay 组件尚未就绪。");
            while (candidatePending && current == candidate && !destroyed && isActiveAndEnabled && Time.timeScale > 0)
            {
                if (cancellation.IsCancellationRequested)
                {
                    if (previous != null)
                    {
                        RestorePrevious();
                        ResumePrevious();
                    }
                    cancellation.ThrowIfCancellationRequested();
                }
                await Task.Yield();
            }
            if (candidate.Failure != null) throw new InvalidOperationException(candidate.Failure);
            if (destroyed || current != candidate)
                throw new OperationCanceledException("换版期间组件已销毁或被更新的请求取代。");
            return this;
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

        private void RestorePrevious()
        {
            var rejected = current;
            current = previous;
            previous = null;
            candidatePending = current != null && previousPending;
            restoringAtStartup = false;
            Release(rejected);
        }

        private void ResumePrevious()
        {
            if (destroyed || current == null) return;
            // Unity 只向宿主发送一次 Start。候选接收了它时，回退的实例还没启动。
            var restored = current;
            try
            {
                if (enabledInScene != previousEnabled) restored.Message(enabledInScene ? "启用" : "禁用");
                if (current == restored && started && !previousStarted) restored.Message("启动");
                if (current == restored) Confirm();
            }
            catch (Exception ex) { HandleCallFailure(ex); }
        }

        private void HandleCallFailure(Exception failure)
        {
            if (candidatePending)
            {
                var failed = current;
                var useBundled = restoringAtStartup && previous == null && initialPayload != null;
                var hadPrevious = previous != null;
                RestorePrevious();
                if (useBundled)
                {
                    Replace(initialPayload, false);
                    seenContents = failed.Bytes;
                }
                failed.Failure = (current == null ? "Csay 组件未能启动。" : "已恢复上一版 Csay 组件。") + failure;
                Report(failed.Failure);
                if (hadPrevious)
                {
                    ResumePrevious();
                    return;
                }
                // 场景里的宿主要保留以便后续重试。动态挂载失败则移除空宿主。
                if (current == null && !destroyed && this is CsayAttachedBehaviour)
                {
                    enabled = false;
                    Destroy(this);
                }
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
