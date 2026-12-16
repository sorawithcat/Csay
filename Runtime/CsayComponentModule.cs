using System;
using System.Buffers;
using System.Collections.Generic;
using System.IO;
using System.Runtime.CompilerServices;
using System.Threading;
using System.Threading.Tasks;
using UnityEngine;

namespace Csay.Unity
{
#if UNITY_6000_6_OR_NEWER || UNITY_7000_0_OR_NEWER
    [global::Unity.Scripting.LifecycleManagement.NoAutoStaticsCleanup]
#endif
    public sealed class CsayComponentModule
    {
        private const string Suffix = ".csaycomponent.dll";
        private sealed class Request
        {
            internal string Source;
            internal readonly CancellationTokenSource Cancellation = new CancellationTokenSource();
            internal Task<CsayComponentModule> Build;
            internal Request After;
            private int users;
            private bool finished;

            internal void Close()
            {
                lock (this)
                {
                    finished = true;
                    Cancellation.Dispose();
                }
            }

            internal bool Join()
            {
                lock (this)
                {
                    if (finished || Cancellation.IsCancellationRequested) return false;
                    users++;
                    return true;
                }
            }

            internal async Task<CsayComponentModule> Wait(CancellationToken token)
            {
                if (!token.CanBeCanceled) return await Build;
                var stopped = new TaskCompletionSource<bool>(TaskCreationOptions.RunContinuationsAsynchronously);
                using (token.Register(() =>
                {
                    lock (this)
                    {
                        // 只在所有调用者都放弃时取消底层编译。
                        if (--users == 0 && !finished) Cancellation.Cancel();
                    }
                    stopped.TrySetResult(true);
                }))
                {
                    if (await Task.WhenAny(Build, stopped.Task) == stopped.Task)
                        token.ThrowIfCancellationRequested();
                    var result = await Build;
                    token.ThrowIfCancellationRequested();
                    return result;
                }
            }
        }

        private static readonly StringComparer PathComparer =
            Path.DirectorySeparatorChar == '\\' ? StringComparer.OrdinalIgnoreCase : StringComparer.Ordinal;
        private static readonly Dictionary<string, Request> Compiling = new Dictionary<string, Request>(PathComparer);
        public string Name { get; }
        public string ModulePath { get; }
        public string SourcePath => Path.Combine(Path.GetDirectoryName(ModulePath), Name + ".csay");
        internal byte[] Bytes { get; }

        private CsayComponentModule(string path, byte[] bytes)
        {
            var file = Path.GetFileName(path);
            Name = file.Substring(0, file.Length - Suffix.Length);
            ModulePath = path;
            Bytes = bytes;
        }

        internal sealed class Image : IDisposable
        {
            internal Type Type { get; }
            private readonly Action close;
            private readonly Action unload;
            private bool disposed;

            internal Image(byte[] bytes)
            {
                var assembly = CsayHotAssembly.OpenImage(bytes, out unload);
                try
                {
                    close = CsayHotAssembly.FileCleanup(assembly);
                    var marker = CsayHotAssembly.ReadEntry(assembly).GetMethod("CsayHotComponentType", System.Type.EmptyTypes);
                    Type = marker?.Invoke(null, null) as Type;
                    if (Type == null || Type.Assembly != assembly || !Type.IsClass || Type.IsAbstract)
                        throw new FormatException("请使用 .csaycomponent.dll 格式的 Csay 组件。");
#if UNITY_7000_0_OR_NEWER && ENABLE_CORECLR && !ENABLE_IL2CPP
                    if (typeof(MonoBehaviour).IsAssignableFrom(Type))
                    {
                        var mount = Type.GetMethod("__Csay挂载", new[] { typeof(GameObject), typeof(Action<Exception>) });
                        if (mount != null) Mount = (Func<GameObject, Action<Exception>, MonoBehaviour>)
                            mount.CreateDelegate(typeof(Func<GameObject, Action<Exception>, MonoBehaviour>));
                        var pause = Type.GetMethod("__Csay暂停任务", new[] { typeof(MonoBehaviour), typeof(bool) });
                        var stop = Type.GetMethod("__Csay结束任务", new[] { typeof(MonoBehaviour) });
                        Pause = (Action<MonoBehaviour, bool>)pause?.CreateDelegate(typeof(Action<MonoBehaviour, bool>));
                        Stop = (Action<MonoBehaviour>)stop?.CreateDelegate(typeof(Action<MonoBehaviour>));
                    }
#endif
                }
                catch
                {
                    unload();
                    throw;
                }
            }

#if UNITY_7000_0_OR_NEWER && ENABLE_CORECLR && !ENABLE_IL2CPP
            private delegate MonoBehaviour Replace(MonoBehaviour old, Action<MonoBehaviour> migrate, Action<Exception> confirm);
            internal readonly Func<GameObject, Action<Exception>, MonoBehaviour> Mount;
            internal readonly Action<MonoBehaviour, bool> Pause;
            internal readonly Action<MonoBehaviour> Stop;
            private Replace swap;
            // 只在同一新版内共享字段映射，弱键允许旧类型随加载上下文一起回收。
            private ConditionalWeakTable<Type, CsayHotComponentState.Layout> layouts;

            internal MonoBehaviour Migrate(MonoBehaviour previous, Action<Exception> confirm)
            {
                if (previous.GetType().FullName != Type.FullName || !typeof(MonoBehaviour).IsAssignableFrom(Type))
                    throw new InvalidOperationException("换版必须保留原来的 MonoBehaviour 类名和基类。");
                if (swap == null)
                {
                    var prepare = Type.GetMethod("__Csay换版", new[] { typeof(MonoBehaviour), typeof(Action<MonoBehaviour>), typeof(Action<Exception>) });
                    if (prepare == null) throw new InvalidOperationException("请用新版 Csay 编译要换入的组件。");
                    swap = (Replace)prepare.CreateDelegate(typeof(Replace));
                    layouts = new ConditionalWeakTable<Type, CsayHotComponentState.Layout>();
                }
                return swap(previous, next => new CsayHotComponentState(previous, next, layouts), confirm);
            }
#endif

            public void Dispose()
            {
                if (disposed) return;
                disposed = true;
                try { close(); }
                finally { unload(); }
            }
        }

        private static string Resolve(string file)
        {
            if (!CsayHotBehaviour.IsSupported)
                throw new NotSupportedException("动态挂载需要 Unity 7 或更新版的桌面 CoreCLR Player。");
            if (string.IsNullOrWhiteSpace(file)) throw new ArgumentException("请指定 Csay 文件。", nameof(file));
            return Path.GetFullPath(Path.Combine(Application.persistentDataPath, "Csay", file));
        }

        public static CsayComponentModule Load(string file)
        {
            var path = Resolve(file);
            if (!path.EndsWith(Suffix, StringComparison.OrdinalIgnoreCase))
                throw new ArgumentException("请选择 .csaycomponent.dll 组件文件。", nameof(file));
            using (var stream = new FileStream(path, FileMode.Open, FileAccess.Read, FileShare.Read | FileShare.Delete, 1))
            {
                var size = CsayHotScript.CheckedSize(stream, CsayHotAssembly.MaximumBytes);
#if UNITY_7000_0_OR_NEWER && ENABLE_CORECLR && !ENABLE_IL2CPP
                // 同一路径可以同时有多个在用的版本。逐字节比较，不能只依据文件长度和时间。
                if (Live.TryGetValue(path, out var versions))
                {
                    var buffer = ArrayPool<byte>.Shared.Rent(size);
                    try
                    {
                        CsayHotScript.ReadFully(stream, buffer, size);
                        foreach (var module in versions)
                            if (module.Bytes.AsSpan().SequenceEqual(buffer.AsSpan(0, size))) return module;
                        return new CsayComponentModule(path, buffer.AsSpan(0, size).ToArray());
                    }
                    finally { ArrayPool<byte>.Shared.Return(buffer); }
                }
#endif
                var bytes = new byte[size];
                CsayHotScript.ReadFully(stream, bytes, size);
                return new CsayComponentModule(path, bytes);
            }
        }

        public static CsayComponentModule Load(TextAsset asset)
        {
            if (asset == null) throw new ArgumentNullException(nameof(asset));
            var name = asset.name;
            if (!name.EndsWith(Suffix, StringComparison.OrdinalIgnoreCase)) name += Suffix;
            var path = Resolve(name);
#if UNITY_7000_0_OR_NEWER && ENABLE_CORECLR && !ENABLE_IL2CPP
            // Player 内同一 TextAsset 的内容固定。编辑器重导入可能保留对象，必须重新取内容。
            Live.TryGetValue(path, out var versions);
            if (versions != null && !Application.isEditor)
                foreach (var active in versions)
                    if (active.sourceAsset != null && active.sourceAsset.TryGetTarget(out var origin) &&
                        ReferenceEquals(origin, asset)) return active;

            var bytes = asset.bytes;
            if (versions != null)
                foreach (var active in versions)
                    if (active.Bytes.AsSpan().SequenceEqual(bytes))
                    {
                        active.sourceAsset = new WeakReference<TextAsset>(asset);
                        return active;
                    }
            return new CsayComponentModule(path, bytes) { sourceAsset = new WeakReference<TextAsset>(asset) };
#else
            return new CsayComponentModule(path, asset.bytes);
#endif
        }

        public static async Task<CsayComponentModule> CompileAsync(string file, string source = null,
            CancellationToken cancellation = default)
        {
            cancellation.ThrowIfCancellationRequested();
            var input = Resolve(file);
            // 同一源码只编译一次。每个对象独立取消挂载，其他对象继续等待同一份模块。
            Request after = null;
            if (Compiling.TryGetValue(input, out var pending) && pending.Source == source)
            {
                // 已经读过磁盘时，后来的保存另排一轮。该轮开始前到达的调用共用下一次版本核对。
                if (source == null && pending.After == null) after = pending;
                else if (pending.Join()) return await pending.Wait(cancellation);
                else after = pending.After;
            }
            var request = new Request { Source = source, After = after };
            request.Join();
            Compiling[input] = request;
            request.Build = CompileFile(input, request);
            return await request.Wait(cancellation);
        }

        private static async Task<CsayComponentModule> CompileFile(string input, Request request)
        {
            try
            {
                var output = Path.ChangeExtension(input, Suffix);
                var token = request.Cancellation.Token;
                if (request.After != null)
                {
                    // 前一轮的诊断属于各自调用方。即使上一轮失败也要继续读取新保存的文件。
                    await Task.WhenAny(request.After.Build);
                    request.After = null;
                    token.ThrowIfCancellationRequested();
                    if (!Compiling.TryGetValue(input, out var queued) || queued != request)
                        throw new OperationCanceledException("等待期间已有更新的源码。");
                }
                var result = request.Source == null
                    ? await CsayPlayerCompiler.CompileFileAsync(input, output, token)
                    : await CsayPlayerCompiler.CompileSourceAsync(input, request.Source, output, token);
                token.ThrowIfCancellationRequested();
                if (!Compiling.TryGetValue(input, out var latest) || (latest != request && latest.After != request))
                    throw new OperationCanceledException("该挂载请求已被更新的源码取代。");
                if (!result.Success) throw new InvalidOperationException(result.Output);
                return Load(output);
            }
            finally
            {
                if (Compiling.TryGetValue(input, out var latest) && latest == request) Compiling.Remove(input);
                request.Close();
            }
        }

#if UNITY_7000_0_OR_NEWER && ENABLE_CORECLR && !ENABLE_IL2CPP
        // 同一挂载点的历次实例共用一条记录。旧引用可定位当前实例，记录不持有已淘汰的组件。
        private sealed class Attachment
        {
            internal MonoBehaviour Current;
            internal CsayComponentModule Owner;
            internal Trial Pending;
            internal long Revision;
            internal bool Starting;
            internal string StartupFailure;

            internal void Started(Exception error)
            {
                if (!Starting) return;
                Starting = false;
                if (error == null) return;
                StartupFailure = "Csay 组件首次挂载失败。" + error;
                // 同步唤醒时 AddComponent 尚未返回。若已在换版，等新版本决定是否需要回退。
                if (Current == null || Pending != null) return;
                if (!(error is OperationCanceledException)) Debug.LogError(StartupFailure, Current);
                RemoveFailed();
            }

            internal void RemoveFailed()
            {
                var failed = Current;
                var image = Owner?.nativeImage;
                Current = null;
                Owner = null;
                if (failed == null) return;
                image?.Stop?.Invoke(failed);
                failed.enabled = false;
                UnityEngine.Object.Destroy(failed);
            }

            internal async Task<MonoBehaviour> WaitForStart(MonoBehaviour candidate, CancellationToken cancellation)
            {
                while (Starting && ReferenceEquals(Current, candidate) && candidate != null &&
                       candidate.isActiveAndEnabled && Time.timeScale > 0)
                {
                    cancellation.ThrowIfCancellationRequested();
                    await Task.Yield();
                }
                if (StartupFailure != null) throw new InvalidOperationException(StartupFailure);
                if (!ReferenceEquals(Current, candidate) || candidate == null)
                    throw new OperationCanceledException("首次挂载期间组件已销毁或被换版。");
                return candidate;
            }

            internal void Destroyed(MonoBehaviour component)
            {
                if (!ReferenceEquals(component, Current)) return;
                Starting = false;
                Current = null;
                Owner = null;
                var old = Pending?.Previous;
                Pending = null;
                if (old != null) UnityEngine.Object.Destroy(old);
            }
        }

        private sealed class Trial
        {
            private readonly Attachment attachment;
            private readonly CsayComponentModule owner;
            private readonly Action<bool> deferAwake;
            internal readonly MonoBehaviour Previous;
            internal string Failure;

            internal Trial(Attachment attachment)
            {
                this.attachment = attachment;
                // 连续换版总是从最后一次通过验证的版本迁移，避免传递失败版本的中间状态。
                Previous = attachment.Pending?.Previous ?? attachment.Current;
                owner = attachment.Pending?.owner ?? attachment.Owner;
                deferAwake = attachment.Pending?.deferAwake;
                if (!Previous.didAwake && deferAwake == null)
                {
                    var method = Previous.GetType().GetMethod("__Csay暂缓唤醒", new[] { typeof(bool) });
                    if (method != null) deferAwake = (Action<bool>)method.CreateDelegate(typeof(Action<bool>), Previous);
                }
            }

            internal void Suspend()
            {
                owner.nativeImage.Pause?.Invoke(Previous, true);
                deferAwake?.Invoke(true);
            }

            internal void Finish(Exception error)
            {
                if (attachment.Pending != this) return;
                attachment.Pending = null;
                if (error == null)
                {
                    attachment.Starting = false;
                    attachment.StartupFailure = null;
                    if (Previous != null)
                    {
                        owner.nativeImage.Stop?.Invoke(Previous);
                        UnityEngine.Object.Destroy(Previous);
                    }
                    return;
                }
                var candidate = attachment.Current;
                var rejected = attachment.Owner.nativeImage;
                var enabled = candidate.enabled;
                attachment.Current = Previous;
                attachment.Owner = owner;
                rejected.Stop?.Invoke(candidate);
                candidate.enabled = false;
                UnityEngine.Object.Destroy(candidate);
                if (Previous != null && attachment.StartupFailure == null)
                {
                    deferAwake?.Invoke(false);
                    if (Previous != null && attachment.StartupFailure == null)
                    {
                        Previous.enabled = enabled;
                        if (Previous != null) owner.nativeImage.Pause?.Invoke(Previous, false);
                    }
                }
                if (attachment.StartupFailure != null) attachment.RemoveFailed();
                Failure = (attachment.StartupFailure != null ? attachment.StartupFailure + Environment.NewLine + "新版也未能启动。" :
                    Previous == null ? "旧组件已销毁，无法回退。" : "已恢复上一版原生 Csay 组件。") + error;
                if (!(error is OperationCanceledException)) Debug.LogError(Failure, Previous);
            }

            internal async Task<MonoBehaviour> Wait(MonoBehaviour candidate, CancellationToken cancellation)
            {
                // 等待 Unity 调度真实回调。暂停物理或禁用对象时保留验证，不阻塞调用方。
                while (attachment.Pending == this && candidate != null && candidate.isActiveAndEnabled && Time.timeScale > 0)
                {
                    if (cancellation.IsCancellationRequested)
                    {
                        Finish(new OperationCanceledException(cancellation));
                        cancellation.ThrowIfCancellationRequested();
                    }
                    await Task.Yield();
                }
                if (Failure != null) throw new InvalidOperationException(Failure);
                if (!ReferenceEquals(attachment.Current, candidate))
                    throw new OperationCanceledException("换版期间组件已销毁或被更新的请求取代。");
                return candidate;
            }
        }

        private static readonly ConditionalWeakTable<MonoBehaviour, Attachment> Attached =
            new ConditionalWeakTable<MonoBehaviour, Attachment>();
        private static readonly Dictionary<string, List<CsayComponentModule>> Live =
            new Dictionary<string, List<CsayComponentModule>>(PathComparer);
        private WeakReference<TextAsset> sourceAsset;
        private Image nativeImage;
        private int instances;
        private Action<object> destroyed;

        internal Image OpenImage() => nativeImage ?? new Image(Bytes);

        internal static MonoBehaviour Current(MonoBehaviour component) =>
            !ReferenceEquals(component, null) && Attached.TryGetValue(component, out var attachment)
                ? attachment.Current : component;

        private static Attachment Find(MonoBehaviour component)
        {
            if (component == null || !Attached.TryGetValue(component, out var attachment) || attachment.Current == null)
                throw new InvalidOperationException("该组件没有通过 AddCsay 挂载，或已经销毁。");
            return attachment;
        }

        internal static CsayComponentModule BeginReload(MonoBehaviour component, out long revision)
        {
            var attachment = Find(component);
            revision = ++attachment.Revision;
            return attachment.Owner;
        }

        internal static Task<MonoBehaviour> WaitForFrame(MonoBehaviour candidate, CancellationToken cancellation)
        {
            if (ReferenceEquals(candidate, null)) throw new ArgumentNullException(nameof(candidate));
            if (!Attached.TryGetValue(candidate, out var attachment))
                throw new InvalidOperationException("该组件没有通过 AddCsay 挂载。");
            candidate = attachment.Current;
            if (candidate == null && attachment.StartupFailure != null)
                return Task.FromException<MonoBehaviour>(new InvalidOperationException(attachment.StartupFailure));
            if (candidate == null) throw new InvalidOperationException("组件已经销毁。");
            if (attachment.Pending != null) return attachment.Pending.Wait(candidate, cancellation);
            return attachment.Starting ? attachment.WaitForStart(candidate, cancellation) : Task.FromResult(candidate);
        }

        internal MonoBehaviour ReplaceNative(MonoBehaviour previous, long revision)
        {
            var attachment = Find(previous);
            if (revision != attachment.Revision)
                throw new OperationCanceledException("编译期间该组件已收到更新的换版请求。");
            if (attachment.Owner.Bytes.AsSpan().SequenceEqual(Bytes)) return attachment.Current;
            var trial = new Trial(attachment);
            var next = AttachNative(previous.gameObject, OpenImage(), attachment, trial);
            var enabled = previous.enabled;
            var superseded = attachment.Pending == null ? null : attachment.Owner.nativeImage;
            attachment.Current = next;
            attachment.Owner = this;
            attachment.Pending = trial;
            trial.Suspend();
            superseded?.Stop?.Invoke(previous);
            previous.enabled = false;
            if (superseded != null) UnityEngine.Object.Destroy(previous);
            next.enabled = enabled;
            if (trial.Failure != null) throw new InvalidOperationException(trial.Failure);
            return next;
        }

        internal MonoBehaviour AttachNative(GameObject target, Image image)
        {
            var attachment = new Attachment { Owner = this };
            return attachment.Current = AttachNative(target, image, attachment, null);
        }

        private MonoBehaviour AttachNative(GameObject target, Image image, Attachment attachment, Trial trial)
        {
            nativeImage = image;
            if (instances++ == 0)
            {
                if (!Live.TryGetValue(ModulePath, out var versions))
                    Live.Add(ModulePath, versions = new List<CsayComponentModule>());
                versions.Add(this);
            }
            MonoBehaviour native = null;
            try
            {
                if (trial != null) native = image.Migrate(trial.Previous, trial.Finish);
                else if (image.Mount != null)
                {
                    attachment.Starting = true;
                    native = image.Mount(target, attachment.Started);
                    if (attachment.StartupFailure != null) throw new InvalidOperationException(attachment.StartupFailure);
                }
                else native = target.AddComponent(image.Type) as MonoBehaviour;
                if (native == null) throw new InvalidOperationException($"Unity 未能挂载组件「{image.Type.Name}」。");
                Attached.Add(native, attachment);
                native.destroyCancellationToken.Register(destroyed ??= OnNativeDestroyed, native);
                return native;
            }
            catch
            {
                if (native != null)
                {
                    Attached.Remove(native);
                    image.Stop?.Invoke(native);
                    UnityEngine.Object.Destroy(native);
                }
                ReleaseNative();
                throw;
            }
        }

        private void OnNativeDestroyed(object state)
        {
            var native = (MonoBehaviour)state;
            try
            {
                if (Attached.TryGetValue(native, out var attachment)) attachment.Destroyed(native);
            }
            finally { ReleaseNative(); }
        }

        private void ReleaseNative()
        {
            if (--instances != 0) return;
            var versions = Live[ModulePath];
            versions.Remove(this);
            if (versions.Count == 0) Live.Remove(ModulePath);
            var image = nativeImage;
            nativeImage = null;
            image.Dispose();
        }
#else
        internal Image OpenImage() => new Image(Bytes);
#endif
    }

    public static class CsayGameObjectExtensions
    {
        public static MonoBehaviour AddCsay(this GameObject target, CsayComponentModule module)
        {
            if (target == null) throw new ArgumentNullException(nameof(target), "挂载目标不存在或已销毁。");
            if (module == null) throw new ArgumentNullException(nameof(module));
            var image = module.OpenImage();
#if UNITY_7000_0_OR_NEWER && ENABLE_CORECLR && !ENABLE_IL2CPP
            if (typeof(MonoBehaviour).IsAssignableFrom(image.Type)) return module.AttachNative(target, image);
#endif
            try
            {
                var component = target.AddComponent<CsayAttachedBehaviour>();
                component.Attach(module, image);
                if (component.LastError != null) throw new InvalidOperationException(component.LastError);
                return component;
            }
            catch
            {
                image.Dispose();
                throw;
            }
        }

        public static MonoBehaviour AddCsay(this GameObject target, TextAsset asset) =>
            target.AddCsay(CsayComponentModule.Load(asset));

        public static MonoBehaviour AddCsay(this GameObject target, string file) =>
            target.AddCsay(CsayComponentModule.Load(file));

        public static async Task<MonoBehaviour> AddCsayAsync(this GameObject target, string file,
            string source = null, CancellationToken cancellation = default)
        {
            if (target == null) throw new ArgumentNullException(nameof(target));
            var module = await CsayComponentModule.CompileAsync(file, source, cancellation);
            cancellation.ThrowIfCancellationRequested();
            return target.AddCsay(module);
        }

        public static MonoBehaviour CurrentCsay(this MonoBehaviour component)
        {
#if UNITY_7000_0_OR_NEWER && ENABLE_CORECLR && !ENABLE_IL2CPP
            return CsayComponentModule.Current(component);
#else
            return component;
#endif
        }

        public static Task<MonoBehaviour> WaitForCsayAsync(this MonoBehaviour component, CancellationToken cancellation = default)
        {
            if (component is CsayHotBehaviour script) return script.WaitForFrame(cancellation);
#if UNITY_7000_0_OR_NEWER && ENABLE_CORECLR && !ENABLE_IL2CPP
            return CsayComponentModule.WaitForFrame(component, cancellation);
#else
            if (component == null) throw new ArgumentNullException(nameof(component));
            return Task.FromResult(component);
#endif
        }

        public static MonoBehaviour ReloadCsay(this MonoBehaviour component, CsayComponentModule module = null)
        {
            component = component.CurrentCsay();
            if (component == null) throw new ArgumentNullException(nameof(component));
            if (component is CsayHotBehaviour script)
            {
                script.ReloadModule(module ?? CsayComponentModule.Load(script.ModulePath));
                return script;
            }
#if UNITY_7000_0_OR_NEWER && ENABLE_CORECLR && !ENABLE_IL2CPP
            var owner = CsayComponentModule.BeginReload(component, out var revision);
            return (module ?? CsayComponentModule.Load(owner.ModulePath)).ReplaceNative(component, revision);
#else
            throw new NotSupportedException("原生组件换版需要 Unity 7 或更新版的桌面 CoreCLR Player。");
#endif
        }

        public static async Task<MonoBehaviour> ReloadCsayAsync(this MonoBehaviour component, string source = null,
            CancellationToken cancellation = default)
        {
            component = component.CurrentCsay();
            if (component == null) throw new ArgumentNullException(nameof(component));
            cancellation.ThrowIfCancellationRequested();
            if (component is CsayHotBehaviour script) return await script.ReloadSourceAsync(source, cancellation);
#if UNITY_7000_0_OR_NEWER && ENABLE_CORECLR && !ENABLE_IL2CPP
            var owner = CsayComponentModule.BeginReload(component, out var revision);
            var module = await CsayComponentModule.CompileAsync(owner.SourcePath, source, cancellation);
            cancellation.ThrowIfCancellationRequested();
            component = component.CurrentCsay();
            if (component == null) throw new InvalidOperationException("编译期间组件已销毁。");
            var next = module.ReplaceNative(component, revision);
            return await CsayComponentModule.WaitForFrame(next, cancellation);
#else
            throw new NotSupportedException("原生组件换版需要 Unity 7 或更新版的桌面 CoreCLR Player。");
#endif
        }
    }
}
