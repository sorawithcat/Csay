using System;
using System.IO;
using System.Reflection;
using System.Threading;

namespace Unity.Scripting.LifecycleManagement
{
    public sealed class NoAutoStaticsCleanupAttribute : Attribute { }
}

namespace UnityEngine
{
    public sealed class InspectorNameAttribute : Attribute { public InspectorNameAttribute(string name) { } }
    public sealed class AddComponentMenuAttribute : Attribute { public AddComponentMenuAttribute(string name) { } }
    public sealed class DisallowMultipleComponent : Attribute { }
    public sealed class RequireComponent : Attribute { public RequireComponent(Type type) { } }
    public sealed class SerializeField : Attribute { }
    public sealed class MinAttribute : Attribute { public MinAttribute(float value) { } }
    public enum RuntimeInitializeLoadType { SubsystemRegistration }
    public sealed class RuntimeInitializeOnLoadMethodAttribute : Attribute
    {
        public RuntimeInitializeOnLoadMethodAttribute(RuntimeInitializeLoadType type) { }
    }

    public class Object
    {
        public string name;
        public static void Destroy(Object value)
        {
            if (value is MonoBehaviour component) component.Dispose();
        }
    }
    public class TextAsset : Object
    {
        private byte[] contents;
        public byte[] bytes { get => (byte[])contents.Clone(); set => contents = value; }
        public string text;
    }
    public enum PrimitiveType { Cube }
    public enum RuntimePlatform { WindowsPlayer }
    // 仅用于检查游戏内编辑示例的编译，不模拟引擎绘制。
    public struct Vector2 { }
    public struct Rect { public Rect(float x, float y, float width, float height) { } }
    public static class Screen { public static int width, height; }
    public static class GUI { public static bool enabled; }
    public static class GUILayout
    {
        public static void BeginArea(Rect rect) => throw new NotSupportedException();
        public static void EndArea() => throw new NotSupportedException();
        public static void BeginHorizontal() => throw new NotSupportedException();
        public static void EndHorizontal() => throw new NotSupportedException();
        public static Vector2 BeginScrollView(Vector2 scroll) => throw new NotSupportedException();
        public static void EndScrollView() => throw new NotSupportedException();
        public static object MinHeight(float value) => throw new NotSupportedException();
        public static string TextArea(string text, object option) => throw new NotSupportedException();
        public static string TextField(string text) => throw new NotSupportedException();
        public static bool Button(string text) => throw new NotSupportedException();
        public static void Label(string text) => throw new NotSupportedException();
    }
    public struct Vector3
    {
        public float x, y, z;
        public Vector3(float x, float y, float z) { this.x = x; this.y = y; this.z = z; }
        public static Vector3 right => new Vector3(1, 0, 0);
        public static Vector3 operator +(Vector3 a, Vector3 b) => new Vector3(a.x + b.x, a.y + b.y, a.z + b.z);
        public static Vector3 operator *(Vector3 a, float b) => new Vector3(a.x * b, a.y * b, a.z * b);
    }
    public struct Quaternion
    {
        public static Quaternion identity => default;
        public static float Angle(Quaternion a, Quaternion b) => throw new NotSupportedException();
    }
    public class Transform : Object
    {
        public Transform parent;
        public Vector3 position, localPosition;
        public Quaternion rotation;
        public float angle;
        public void Rotate(Vector3 step) => angle += step.y;
    }
    public class MonoBehaviour : Object, IDisposable
    {
        public GameObject gameObject { get; internal set; }
        public T GetComponent<T>() => throw new NotSupportedException();
        public Transform transform => gameObject.transform;
        private bool active = true;
        private bool awake, live;
        public bool didAwake => awake;
        public bool isActiveAndEnabled => live;
        public bool didStart { get; private set; }
        public bool enabled
        {
            get => active;
            set { active = value; if (awake) Refresh(); }
        }
        internal void Refresh()
        {
            if (!awake && gameObject.activeSelf)
            {
                Callback("Awake")();
                awake = true;
            }
            var next = active && gameObject.activeSelf && !destroyed.IsCancellationRequested;
            if (next == live) return;
            live = next;
            Callback(next ? "OnEnable" : "OnDisable")();
        }
        private readonly CancellationTokenSource destroyed = new CancellationTokenSource();
        public CancellationToken destroyCancellationToken => destroyed.Token;

        public Action Callback(string name)
        {
            var method = GetType().GetMethod(name, BindingFlags.Instance | BindingFlags.NonPublic);
            Action call = method == null ? () => { } : (Action)method.CreateDelegate(typeof(Action), this);
            if (name == "Start") return () => { didStart = true; call(); };
            return call;
        }
        public void Dispose()
        {
            if (destroyed.IsCancellationRequested) return;
            if (live) Callback("OnDisable")();
            if (awake) Callback("OnDestroy")();
            destroyed.Cancel();
            gameObject.Components.Remove(this);
        }
    }

    public class GameObject : Object
    {
        public GameObject(string name = "") { this.name = name; }
        public static GameObject CreatePrimitive(PrimitiveType type) => new GameObject();
        public readonly Transform transform = new Transform();
        public bool activeSelf = true;
        public readonly System.Collections.Generic.List<MonoBehaviour> Components = new System.Collections.Generic.List<MonoBehaviour>();
        public void SetActive(bool active)
        {
            activeSelf = active;
            foreach (var instance in Components.ToArray()) instance.Refresh();
        }
        public T AddComponent<T>() where T : MonoBehaviour, new() => (T)AddComponent(typeof(T));
        public MonoBehaviour AddComponent(Type type)
        {
            var instance = (MonoBehaviour)Activator.CreateInstance(type);
            instance.gameObject = this;
            Components.Add(instance);
            instance.Refresh();
            return instance;
        }
    }

    public static class Application
    {
        public static bool isEditor => false;
        public static string unityVersion => "Stub";
        public static RuntimePlatform platform => throw new NotSupportedException();
        public static void Quit(int code) => throw new NotSupportedException();
        public static string dataPath => Path.Combine(Environment.CurrentDirectory, "Game_Data");
        public static string persistentDataPath => Path.Combine(Environment.CurrentDirectory, "存档");
        public static event Action quitting { add { } remove { } }
    }
    public static class Time
    {
        public static float timeScale = 1;
        public static double realtimeSinceStartupAsDouble;
        public const float deltaTime = 0.25f, fixedDeltaTime = 0.02f;
    }
    public static class Mathf
    {
        public static float Max(float a, float b) => Math.Max(a, b);
        public static int Min(int a, int b) => Math.Min(a, b);
    }
    public static class JsonUtility
    {
        public static string ToJson(object value, bool pretty) => throw new NotSupportedException();
#if NETSTANDARD2_1
        public static T FromJson<T>(string text) => throw new NotSupportedException();
#else
        public static T FromJson<T>(string text) =>
            System.Text.Json.JsonSerializer.Deserialize<T>(text, new System.Text.Json.JsonSerializerOptions { IncludeFields = true });
#endif
    }
    public static class Debug
    {
        public static void LogException(Exception exception) => LogException(exception, null);
        public static void Log(string text, Object target = null) { }
        public static void LogException(Exception exception, Object target) => Console.Error.WriteLine(exception);
        public static void LogWarning(string text, Object target) => Console.Error.WriteLine(text);
        public static void LogError(string text, Object target = null) => Console.Error.WriteLine(text);
    }
}
