using System;
using System.Collections.Generic;
using System.IO;
using System.Reflection;

namespace Csay.Unity
{
#if UNITY_6000_6_OR_NEWER || UNITY_7000_0_OR_NEWER
    [global::Unity.Scripting.LifecycleManagement.NoAutoStaticsCleanup]
#endif
    internal sealed class CsayHotAssembly : IDisposable
    {
        internal const int MaximumBytes = 16 * 1024 * 1024;
        private const string BackendError = "Csay DLL 热重载需要 Unity 7 或更新版的桌面 CoreCLR 后端。";

        // Unity 工程可以使用 .NET Standard 2.1 API 配置，ALC 由实际运行的 CoreCLR 提供。
#if ENABLE_CORECLR && UNITY_7000_0_OR_NEWER && !ENABLE_IL2CPP
        private static readonly Type LoadContextType =
            Type.GetType("System.Runtime.Loader.AssemblyLoadContext, System.Runtime.Loader");
#else
        private static readonly Type LoadContextType = null;
#endif
        private static readonly ConstructorInfo ContextConstructor = LoadContextType?.GetConstructor(new[] { typeof(string), typeof(bool) });
        private static readonly MethodInfo LoadFromStream = LoadContextType?.GetMethod("LoadFromStream", new[] { typeof(Stream) });
        private static readonly MethodInfo Unload = LoadContextType?.GetMethod("Unload", Type.EmptyTypes);
        private static readonly Type[] ValueTypes = { typeof(void), typeof(int), typeof(float), typeof(double), typeof(bool), typeof(string), typeof(long), typeof(ulong) };

        private sealed class Export
        {
            public readonly MethodInfo Method;
            public readonly Type[] Parameters;
            public Delegate Bound;

            public Export(MethodInfo method)
            {
                Method = method;
                Parameters = Array.ConvertAll(method.GetParameters(), parameter => parameter.ParameterType);
            }
        }

        private sealed class Image
        {
            public readonly byte[] Bytes;
            public readonly Action Unload;
            public readonly Dictionary<string, Export> Exports;
            public readonly Action CloseFiles;

            public Image(byte[] bytes, Action unload, Dictionary<string, Export> exports, Action closeFiles)
            {
                Bytes = bytes;
                Unload = unload;
                Exports = exports;
                CloseFiles = closeFiles;
            }
        }

        private readonly Dictionary<string, (Type Return, Type[] Arguments)> contracts =
            new Dictionary<string, (Type, Type[])>(StringComparer.Ordinal);
        private Image active;
        private Image fallback;
        private byte[] fallbackBytes;
        private bool confirmed;

        internal static bool IsSupported => ContextConstructor != null && LoadFromStream != null && Unload != null;
        internal static CsayHotType TypeOf(Type type)
        {
            int index = Array.IndexOf(ValueTypes, type);
            if (index < 0) throw new ArgumentException($"热重载函数不支持类型「{type}」。");
            return (CsayHotType)index;
        }
        internal bool IsReady => active != null;
        internal byte[] SuccessfulModule => confirmed ? active?.Bytes : null;
        internal event Action<string> RolledBack;
        internal event Action<string> CleanupFailed;

        internal static Assembly OpenImage(byte[] bytes, out Action release)
        {
            if (!IsSupported) throw new NotSupportedException(BackendError);
            if (bytes == null || bytes.Length == 0 || bytes.Length > MaximumBytes)
                throw new FormatException("热重载 DLL 为空或超过 16 MiB。");
            var context = ContextConstructor.Invoke(new object[] { "Csay 热重载", true });
            release = () => Unload.Invoke(context, null);
            try
            {
                using (var stream = new MemoryStream(bytes, false))
                    return (Assembly)LoadFromStream.Invoke(context, new object[] { stream });
            }
            catch
            {
                release();
                release = null;
                throw;
            }
        }

        internal static Type ReadEntry(Assembly assembly)
        {
            var entry = assembly.GetType("入口", true);
            var version = entry.GetField("CsayHotModuleVersion", BindingFlags.Public | BindingFlags.Static);
            if (version == null || !version.IsLiteral || !Equals(version.GetRawConstantValue(), 1))
                throw new FormatException("不支持的 Csay 热重载 DLL 格式。");
            return entry;
        }

        internal static Action FileCleanup(Assembly assembly)
        {
            var close = assembly.GetType("Csay运行时", true).GetMethod("CloseHotFiles", Type.EmptyTypes);
            if (close == null) throw new FormatException("热重载 DLL 缺少文件清理入口。");
            return (Action)close.CreateDelegate(typeof(Action));
        }

        internal void Require(string name, CsayHotType returnType, CsayHotType[] parameters)
        {
            if (string.IsNullOrWhiteSpace(name) || (uint)returnType >= ValueTypes.Length ||
                parameters == null || Array.Exists(parameters, type => type == CsayHotType.Void || (uint)type >= ValueTypes.Length))
                throw new ArgumentException("无效的 Csay 热重载函数签名。", nameof(name));
            var expected = (ValueTypes[(int)returnType], Array.ConvertAll(parameters, type => ValueTypes[(int)type]));
            if (contracts.TryGetValue(name, out var existing) &&
                (existing.Return != expected.Item1 || !SameParameters(existing.Arguments, expected.Item2)))
                throw new ArgumentException($"函数「{name}」已登记其他签名。", nameof(name));
            if (active != null && !HasSignature(active, name, expected))
                throw new InvalidOperationException($"当前模块缺少所需的函数「{name}」，或签名不匹配。");
            contracts[name] = expected;
        }

        internal bool TryReload(byte[] bytes, bool restored, out string error)
        {
            if (!IsSupported) { error = BackendError; return false; }
            if (active != null && bytes != null && active.Bytes.AsSpan().SequenceEqual(bytes))
            {
                if (restored) ConfirmActive();
                error = null;
                return true;
            }
            if (!TryLoad(bytes, out var candidate, out error)) return false;

            if (active == null)
                foreach (var pair in candidate.Exports)
                    contracts[pair.Key] = (pair.Value.Method.ReturnType, pair.Value.Parameters);
            else if (confirmed || (fallback == null && fallbackBytes == null))
            {
                Release(fallback);
                fallback = active;
                fallbackBytes = null;
            }
            else Release(active);

            active = candidate;
            confirmed = false;
            if (restored) ConfirmActive();
            return true;
        }

        internal bool TryInvoke(string name, out object result, out string error, object[] arguments)
        {
            result = null;
            if (!IsSupported) { error = BackendError; return false; }
            if (active == null) { error = "Csay 热重载 DLL 尚未就绪。"; return false; }
            if (string.IsNullOrEmpty(name) || !active.Exports.TryGetValue(name, out var entry))
            {
                error = $"模块没有公开函数「{name}」。";
                return false;
            }
            var parameters = entry.Parameters;
            if (arguments == null || arguments.Length != parameters.Length)
            {
                error = $"函数「{name}」的参数数量不匹配。";
                return false;
            }
            for (var i = 0; i < arguments.Length; i++)
                if (arguments[i]?.GetType() != parameters[i])
                {
                    error = $"函数「{name}」的第 {i + 1} 个参数需要 {parameters[i].Name}。";
                    return false;
                }

            if (TryCall(entry.Method, arguments, out result, out error))
            {
                ConfirmActive();
                return true;
            }
            error = Rollback(name, entry, error);
            return false;
        }

        // 真正的 DLL 委托只归当前版本的导出表持有。调用方长期保存的入口不能阻止旧 ALC 卸载。
        internal TResult Call<TDelegate, TArgs, TResult>(string name, TArgs args, Func<TDelegate, TArgs, TResult> invoke)
            where TDelegate : Delegate
        {
            if (active == null) throw new InvalidOperationException("Csay 热重载 DLL 尚未就绪。");
            var entry = active.Exports[name];
            var target = (TDelegate)(entry.Bound ??= entry.Method.CreateDelegate(typeof(TDelegate)));
            TResult result;
            try { result = invoke(target, args); }
            catch (Exception ex)
            {
                throw new CsayHotExecutionException(Rollback(name, entry, ex.ToString()));
            }
            ConfirmActive();
            return result;
        }

        private string Rollback(string name, Export entry, string candidateError)
        {
            var previous = fallback;
            if (previous == null)
            {
                if (fallbackBytes == null) return candidateError;
                if (!TryLoad(fallbackBytes, out previous, out var restoreError))
                    return candidateError + Environment.NewLine + "无法载入上一版：" + restoreError;
            }
            foreach (var pair in contracts)
                if (!HasSignature(previous, pair.Key, pair.Value))
                {
                    if (previous != fallback) Release(previous);
                    return candidateError + Environment.NewLine + "上一版与当前函数签名不兼容。";
                }
            if (!HasSignature(previous, name, (entry.Method.ReturnType, entry.Parameters)))
            {
                if (previous != fallback) Release(previous);
                return candidateError;
            }
            var failed = active;
            active = previous;
            fallback = null;
            fallbackBytes = null;
            confirmed = true;
            Release(failed);
            RolledBack?.Invoke(candidateError);
            // DLL 可以修改外部数据。失败的调用由调用方处理，后续调用使用恢复的版本。
            return "已切回上一版。此调用失败。" + Environment.NewLine + candidateError;
        }

        private void ConfirmActive()
        {
            confirmed = true;
            if (fallback == null) return;
            // 已确认的新版本只保留旧 DLL 的字节，释放旧程序集及它持有的资源。
            fallbackBytes = fallback.Bytes;
            Release(fallback);
            fallback = null;
        }

        private bool TryLoad(byte[] bytes, out Image image, out string error)
        {
            image = null;
            Action release = null;
            try
            {
                var assembly = OpenImage(bytes, out release);
                var entry = ReadEntry(assembly);
                if (entry.GetMethod("CsayHotComponentType", Type.EmptyTypes)?.ReturnType == typeof(Type))
                    throw new FormatException("组件模块请通过 CsayHotBehaviour 加载。");
                var exports = new Dictionary<string, Export>(StringComparer.Ordinal);
                foreach (var method in entry.GetMethods(BindingFlags.Public | BindingFlags.Static | BindingFlags.DeclaredOnly))
                {
                    var name = System.Text.RegularExpressions.Regex.Replace(method.Name, "λ([0-9a-f]+)λ", match =>
                        char.ConvertFromUtf32(Convert.ToInt32(match.Groups[1].Value, 16)));
                    var export = new Export(method);
                    if (method.ContainsGenericParameters || Array.IndexOf(ValueTypes, method.ReturnType) < 0 ||
                        Array.Exists(export.Parameters, type => type == typeof(void) || Array.IndexOf(ValueTypes, type) < 0) ||
                        !exports.TryAdd(name, export))
                        throw new FormatException($"无效的公开函数「{name}」。");
                }
                if (exports.Count == 0) throw new FormatException("热重载 DLL 没有公开函数。");
                var candidate = new Image(bytes, release, exports, FileCleanup(assembly));
                foreach (var pair in contracts)
                    if (!HasSignature(candidate, pair.Key, pair.Value))
                        throw new FormatException($"新模块缺少函数「{pair.Key}」，或修改了它的签名。");
                image = candidate;
                error = null;
                return true;
            }
            catch (Exception ex) when (ex is ArgumentException || ex is FormatException || ex is IOException ||
                ex is BadImageFormatException || ex is TypeLoadException || ex is MissingMemberException ||
                ex is TargetInvocationException || ex is AmbiguousMatchException)
            {
                release?.Invoke();
                error = "无法加载 Csay 热重载 DLL。" + (ex.InnerException ?? ex).Message;
                return false;
            }
        }

        private static bool TryCall(MethodInfo method, object[] arguments, out object result, out string error)
        {
            try
            {
                result = method.Invoke(null, arguments);
                error = null;
                return true;
            }
            catch (TargetInvocationException ex)
            {
                result = null;
                error = (ex.InnerException ?? ex).ToString();
                return false;
            }
        }

        private static bool HasSignature(Image image, string name, (Type Return, Type[] Arguments) expected) =>
            image.Exports.TryGetValue(name, out var export) && export.Method.ReturnType == expected.Return &&
            SameParameters(expected.Arguments, export.Parameters);

        private static bool SameParameters(Type[] left, Type[] right)
        {
            if (left.Length != right.Length) return false;
            for (var i = 0; i < left.Length; i++)
                if (left[i] != right[i]) return false;
            return true;
        }

        private void Release(Image image)
        {
            if (image == null) return;
            try { image.CloseFiles(); }
            catch (Exception ex) { CleanupFailed?.Invoke("无法关闭旧 Csay 模块的文件。" + ex.Message); }
            finally { image.Unload(); }
        }

        public void Dispose()
        {
            Release(active);
            Release(fallback);
            active = null;
            fallback = null;
            fallbackBytes = null;
            confirmed = false;
            RolledBack = null;
            CleanupFailed = null;
        }
    }
}
