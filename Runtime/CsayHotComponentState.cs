using System;
using System.Collections;
using System.Collections.Generic;
using System.Reflection;
using System.Runtime.CompilerServices;
using System.Threading;
using System.Threading.Tasks;

namespace Csay.Unity
{
    internal sealed class CsayHotComponentState
    {
        private sealed class ReferenceComparer : IEqualityComparer<object>
        {
            bool IEqualityComparer<object>.Equals(object left, object right) => ReferenceEquals(left, right);
            public int GetHashCode(object value) => RuntimeHelpers.GetHashCode(value);
        }

        private const BindingFlags Fields = BindingFlags.DeclaredOnly | BindingFlags.Instance |
            BindingFlags.Public | BindingFlags.NonPublic;
        internal sealed class Layout
        {
            internal readonly Type Target;
            internal readonly List<(FieldInfo From, FieldInfo To, bool Direct)> Fields;
            internal readonly ContainerFactory Container;
            internal (FieldInfo Field, MethodInfo Factory)[] Initializers;

            internal Layout(Type target, ContainerFactory container = null)
            {
                Target = target;
                Container = container;
                if (container == null) Fields = new List<(FieldInfo, FieldInfo, bool)>();
            }
        }

        // 每种闭合容器类型只解析一次构造方式。工厂随当前换版的字段映射释放。
        internal abstract class ContainerFactory
        {
            internal abstract object Copy(CsayHotComponentState state, object value, int depth);
        }

        private sealed class ListFactory<T> : ContainerFactory
        {
            private readonly bool direct = CanCopy(typeof(T));

            internal override object Copy(CsayHotComponentState state, object value, int depth)
            {
                var items = (IList)value;
                var bulk = direct && value is List<T>;
                var next = bulk ? new List<T>((List<T>)value) : new List<T>(items.Count);
                state.RememberContainer(value, next, depth);
                if (bulk) return next;
                if (value is List<T> typed)
                {
                    for (var i = 0; i < typed.Count; i++)
                        next.Add((T)state.CopyValue(typed[i], typeof(T), depth + 1, i));
                }
                else
                    foreach (var item in items)
                        next.Add((T)state.CopyValue(item, typeof(T), depth + 1, next.Count));
                return next;
            }
        }

        private sealed class MapFactory<K, V> : ContainerFactory
        {
            private readonly bool direct = CanCopy(typeof(V));

            internal override object Copy(CsayHotComponentState state, object value, int depth)
            {
                var items = (IDictionary)value;
                var bulk = direct && value is Dictionary<K, V>;
                var next = bulk ? new Dictionary<K, V>((Dictionary<K, V>)value) : new Dictionary<K, V>(items.Count);
                state.RememberContainer(value, next, depth);
                if (!bulk)
                    foreach (DictionaryEntry item in items)
                        next.Add((K)state.CopyValue(item.Key, typeof(K), depth + 1, next.Count),
                            (V)state.CopyValue(item.Value, typeof(V), depth + 1, next.Count));
                return next;
            }
        }

        private Dictionary<object, object> migrated;
        private ConditionalWeakTable<Type, Layout> layouts;
        private readonly Assembly oldAssembly;
        private readonly Assembly newAssembly;
        private ConditionalWeakTable<object, string> oldShapes;
        private ConditionalWeakTable<object, string> newShapes;
        private bool readShapes;
        private const string ShapeAttribute = "入口+CsayContainerShapeAttribute";
        private readonly Type root;
        private string firstMember;
        private (string Member, int Index)[] steps;

        // 复用当前递归分支的路径，仅在出错时拼接完整字段名和下标。
        private string PathAt(int depth)
        {
            if (depth == 0) return root.Name;
            var path = new System.Text.StringBuilder(root.Name).Append('.').Append(firstMember);
            for (var i = 0; i < depth - 1; i++)
            {
                var step = steps[i];
                if (step.Member != null) path.Append('.').Append(step.Member);
                else path.Append('[').Append(step.Index).Append(']');
            }
            return path.ToString();
        }

        internal CsayHotComponentState(object previous, object next, ConditionalWeakTable<Type, Layout> layouts = null)
        {
            oldAssembly = previous.GetType().Assembly;
            newAssembly = next.GetType().Assembly;
            this.layouts = layouts;
            root = next.GetType();
            CopyFields(previous, next, 0);
        }

        private void CopyFields(object previous, object next, int depth, Layout layout = null)
        {
            if (layout == null && (layouts == null || !layouts.TryGetValue(previous.GetType(), out layout)))
            {
                layout = FieldsFor(previous, next, depth);
                if (depth > 0) layouts ??= new ConditionalWeakTable<Type, Layout>();
                layouts?.Add(previous.GetType(), layout);
            }
            // 根组件已正常创建。只有不执行构造函数的嵌套对象需要补齐初值。
            if (depth > 0)
            {
                foreach (var init in layout.Initializers ??= InitializersFor(layout))
                {
                    try { init.Field.SetValue(next, init.Factory.Invoke(null, null)); }
                    catch (Exception e)
                    {
                        throw new InvalidOperationException($"状态字段「{PathAt(depth)}.{init.Field.Name}」初始化失败：{e.GetBaseException().Message}");
                    }
                }
            }
            foreach (var field in layout.Fields)
            {
                var value = field.From.GetValue(previous);
                if (!field.Direct && value != null)
                {
                    migrated ??= new Dictionary<object, object>(new ReferenceComparer()) { [previous] = next };
                    value = CopyValue(value, field.To.FieldType, depth + 1, member: field.To.Name);
                }
                field.To.SetValue(next, value);
            }
        }

        private (FieldInfo, MethodInfo)[] InitializersFor(Layout layout)
        {
            const string prefix = "λ初值λ";
            List<(FieldInfo, MethodInfo)> result = null;
            HashSet<FieldInfo> copied = null;
            for (var type = layout.Target; type?.Assembly == newAssembly; type = type.BaseType)
            {
                foreach (var method in type.GetMethods(BindingFlags.Static | BindingFlags.NonPublic | BindingFlags.DeclaredOnly))
                {
                    if (!method.Name.StartsWith(prefix, StringComparison.Ordinal)) continue;
                    var field = type.GetField(method.Name.Substring(prefix.Length), Fields);
                    if (field == null) continue;
                    if (copied == null)
                    {
                        copied = new HashSet<FieldInfo>();
                        foreach (var pair in layout.Fields) copied.Add(pair.To);
                    }
                    if (!copied.Contains(field))
                        (result ??= new List<(FieldInfo, MethodInfo)>()).Add((field, method));
                }
            }
            return result?.ToArray() ?? Array.Empty<(FieldInfo, MethodInfo)>();
        }

        private Layout FieldsFor(object previous, object next, int depth)
        {
            var layout = new Layout(next.GetType());
            for (var previousType = previous.GetType(); previousType?.Assembly == oldAssembly; previousType = previousType.BaseType)
            {
                var nextType = MapType(previousType);
                if (nextType == null || !nextType.IsInstanceOfType(next)) continue;
                foreach (var previousField in previousType.GetFields(Fields))
                {
                    if (Transient(previousField)) continue;
                    var field = nextType.GetField(previousField.Name, Fields);
                    if (field == null || Transient(field)) continue;
                    if (MapType(previousField.FieldType) != field.FieldType || ChangedShape(previousField, field))
                        throw new InvalidOperationException($"状态字段「{PathAt(depth)}.{field.Name}」已更改类型。");
                    var direct = previousField.FieldType == field.FieldType && CanCopy(field.FieldType);
                    layout.Fields.Add((previousField, field, direct));
                }
            }
            return layout;
        }

        private static string ShapeOf(FieldInfo field)
        {
            foreach (var attr in field.CustomAttributes)
                if (attr.AttributeType.FullName == ShapeAttribute)
                    return (string)attr.ConstructorArguments[0].Value;
            return "";
        }

        private bool ChangedShape(FieldInfo previous, FieldInfo next)
        {
            if (!next.FieldType.IsGenericType) return false;
            // 旧编译器没有字段标记，仍按原来的 CLR 类型规则迁移。
            return oldAssembly.GetType(ShapeAttribute) != null && newAssembly.GetType(ShapeAttribute) != null &&
                ShapeOf(previous) != ShapeOf(next);
        }

        private static ConditionalWeakTable<object, string> Shapes(Assembly assembly) =>
            assembly.GetType("Csay运行时")?.GetField("容器形状", BindingFlags.NonPublic | BindingFlags.Static)
                ?.GetValue(null) as ConditionalWeakTable<object, string>;

        private void RememberContainer(object previous, object next, int depth)
        {
            migrated.Add(previous, next);
            if (!readShapes)
            {
                oldShapes = Shapes(oldAssembly);
                readShapes = true;
            }
            if (oldShapes == null || !oldShapes.TryGetValue(previous, out var shape)) return;
            newShapes ??= Shapes(newAssembly);
            if (newShapes == null)
                throw new InvalidOperationException($"状态「{PathAt(depth)}」的容器类型无法在新版中保留。");
            newShapes.Add(next, shape);
        }

        private static bool Transient(FieldInfo field) =>
            field.IsInitOnly || field.IsDefined(typeof(NonSerializedAttribute), false) ||
            typeof(Delegate).IsAssignableFrom(field.FieldType) || typeof(Task).IsAssignableFrom(field.FieldType) ||
            typeof(CancellationTokenSource).IsAssignableFrom(field.FieldType);

        private Type MapType(Type source)
        {
            if (source.IsArray && source.GetArrayRank() == 1)
                return MapType(source.GetElementType())?.MakeArrayType();
            if (source.IsGenericType)
            {
                var generic = source.GetGenericTypeDefinition();
                if (generic.Assembly == oldAssembly) generic = newAssembly.GetType(generic.FullName, false);
                var types = Array.ConvertAll(source.GetGenericArguments(), MapType);
                return generic == null || Array.Exists(types, type => type == null) ? null : generic.MakeGenericType(types);
            }
            return source.Assembly == oldAssembly ? newAssembly.GetType(source.FullName, false) : source;
        }

        private static bool CanCopy(Type type) =>
            type.IsPrimitive || type == typeof(string) || type == typeof(decimal) ||
            type.IsEnum ||
            (type.IsValueType && type.Assembly == typeof(UnityEngine.Vector3).Assembly);

        private object CopyValue(object value, Type expected, int depth, int index = -1, string member = null)
        {
            if (value == null) return null;
            // 先识别不可变值和已迁移的引用，避免为每个重复条目创建路径和重新构造泛型。
            if (expected == typeof(object) && (value is string || value.GetType().IsPrimitive)) return value;
            if (migrated.TryGetValue(value, out var mapped) && (expected == typeof(object) || expected.IsInstanceOfType(mapped)))
                return mapped;
            return CopyNewValue(value, expected, depth, index, member);
        }

        private object CopyNewValue(object value, Type expected, int depth, int index, string member)
        {
            if (depth == 1) firstMember = member;
            else
            {
                steps ??= new (string, int)[4];
                if (depth - 2 >= steps.Length) Array.Resize(ref steps, steps.Length * 2);
                steps[depth - 2] = (member, index);
            }
            var source = value.GetType();
            Layout layout = null;
            layouts?.TryGetValue(source, out layout);
            var target = layout?.Target ?? MapType(source);
            if (target == null || (!expected.IsAssignableFrom(target) && Nullable.GetUnderlyingType(expected) != target))
                throw new InvalidOperationException($"状态「{PathAt(depth)}」的实际类型不兼容。");
            if (source == target && (CanCopy(target) || value is UnityEngine.Object)) return value;
            if (target.IsEnum && source.IsEnum)
            {
                var name = Enum.GetName(source, value);
                if (name == null || !Enum.IsDefined(target, name))
                    throw new InvalidOperationException($"状态「{PathAt(depth)}」的枚举成员「{name ?? value.ToString()}」在新版中不存在。");
                return Enum.Parse(target, name);
            }
            // 生成的十进制是跨程序集的只读结构，使用其与区域无关的九位小数表示。
            if (source.Assembly == oldAssembly && source.FullName == "Csay十进制")
                return target.GetMethod("从文本", new[] { typeof(string) }).Invoke(null, new object[] { value.ToString() });
            if (value is UnityEngine.Object)
                throw new InvalidOperationException($"状态「{PathAt(depth)}」引用了另一个旧版组件，不能直接复制到新版。");
            if (depth > 64 || migrated.Count >= 100000)
                throw new InvalidOperationException($"状态「{PathAt(depth)}」超过迁移深度或对象数量上限。");

            if (value is Array array && source.GetArrayRank() == 1)
            {
                var element = target.GetElementType();
                if (source == target && CanCopy(element))
                {
                    var copy = array.Clone();
                    migrated.Add(value, copy);
                    return copy;
                }
                var next = Array.CreateInstance(element, array.Length);
                migrated.Add(value, next);
                for (var i = 0; i < array.Length; i++)
                    next.SetValue(CopyValue(array.GetValue(i), element, depth + 1, i), i);
                return next;
            }
            if (layout?.Container != null) return layout.Container.Copy(this, value, depth);
            var generic = target.IsGenericType ? target.GetGenericTypeDefinition() : null;
            if (generic == typeof(List<>) || generic == typeof(Dictionary<,>))
            {
                var types = target.GetGenericArguments();
                if (generic == typeof(Dictionary<,>) && !types[0].IsPrimitive && !types[0].IsEnum && types[0] != typeof(string))
                    throw new InvalidOperationException($"状态「{PathAt(depth)}」的表键必须是基础值类型。");
                var factoryType = generic == typeof(List<>) ? typeof(ListFactory<>) : typeof(MapFactory<,>);
                var factory = (ContainerFactory)Activator.CreateInstance(factoryType.MakeGenericType(types));
                layouts ??= new ConditionalWeakTable<Type, Layout>();
                layouts.Add(source, new Layout(target, factory));
                return factory.Copy(this, value, depth);
            }
            if (source.Assembly == oldAssembly && !typeof(Delegate).IsAssignableFrom(source))
            {
                var next = RuntimeHelpers.GetUninitializedObject(target);
                migrated.Add(value, next);
                CopyFields(value, next, depth, layout);
                return next;
            }
            throw new InvalidOperationException($"状态「{PathAt(depth)}」含有无法迁移的类型 {source.FullName}。");
        }
    }
}
