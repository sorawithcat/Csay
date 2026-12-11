using System;
using System.Collections;
using System.Collections.Generic;
using System.Reflection;
using System.Runtime.CompilerServices;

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
        private readonly Dictionary<object, object> migrated = new Dictionary<object, object>(new ReferenceComparer());
        private readonly Assembly oldAssembly;
        private readonly Assembly newAssembly;

        internal CsayHotComponentState(object previous, object next)
        {
            oldAssembly = previous.GetType().Assembly;
            newAssembly = next.GetType().Assembly;
            migrated.Add(previous, next);
            CopyFields(previous, next, next.GetType().Name, 0);
        }

        private void CopyFields(object previous, object next, string path, int depth)
        {
            for (var previousType = previous.GetType(); previousType?.Assembly == oldAssembly; previousType = previousType.BaseType)
            {
                var nextType = MapType(previousType);
                if (nextType == null || !nextType.IsInstanceOfType(next)) continue;
                foreach (var previousField in previousType.GetFields(Fields))
                {
                    if (previousField.IsInitOnly || previousField.IsDefined(typeof(NonSerializedAttribute), false) ||
                        typeof(Delegate).IsAssignableFrom(previousField.FieldType)) continue;
                    var field = nextType.GetField(previousField.Name, Fields);
                    if (field == null || field.IsInitOnly || field.IsDefined(typeof(NonSerializedAttribute), false) ||
                        typeof(Delegate).IsAssignableFrom(field.FieldType)) continue;
                    var memberPath = path + "." + field.Name;
                    if (MapType(previousField.FieldType) != field.FieldType)
                        throw new InvalidOperationException($"状态字段「{memberPath}」已更改类型。");
                    field.SetValue(next, CopyValue(previousField.GetValue(previous), field.FieldType, memberPath, depth + 1));
                }
            }
        }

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

        private object CopyValue(object value, Type expected, string path, int depth)
        {
            if (value == null) return null;
            var source = value.GetType();
            var target = MapType(source);
            if (target == null || (!expected.IsAssignableFrom(target) && Nullable.GetUnderlyingType(expected) != target))
                throw new InvalidOperationException($"状态「{path}」的实际类型不兼容。");
            if (target.IsPrimitive || target == typeof(string) || target == typeof(decimal)) return value;
            if (target.IsEnum) return Enum.ToObject(target, Convert.ChangeType(value, Enum.GetUnderlyingType(source)));
            if (value is UnityEngine.Object) return value;
            if (migrated.TryGetValue(value, out var mapped)) return mapped;
            if (depth > 64 || migrated.Count >= 100000)
                throw new InvalidOperationException($"状态「{path}」超过迁移深度或对象数量上限。");

            if (value is Array array && source.GetArrayRank() == 1)
            {
                var element = target.GetElementType();
                var next = Array.CreateInstance(element, array.Length);
                migrated.Add(value, next);
                for (var i = 0; i < array.Length; i++)
                    next.SetValue(CopyValue(array.GetValue(i), element, $"{path}[{i}]", depth + 1), i);
                return next;
            }
            var generic = target.IsGenericType ? target.GetGenericTypeDefinition() : null;
            if (generic == typeof(List<>))
            {
                var next = (IList)Activator.CreateInstance(target);
                migrated.Add(value, next);
                var element = target.GetGenericArguments()[0];
                foreach (var item in (IList)value)
                    next.Add(CopyValue(item, element, $"{path}[{next.Count}]", depth + 1));
                return next;
            }
            if (generic == typeof(Dictionary<,>))
            {
                var types = target.GetGenericArguments();
                if (!types[0].IsPrimitive && !types[0].IsEnum && types[0] != typeof(string))
                    throw new InvalidOperationException($"状态「{path}」的表键必须是基础值类型。");
                var next = (IDictionary)Activator.CreateInstance(target);
                migrated.Add(value, next);
                foreach (DictionaryEntry item in (IDictionary)value)
                    next.Add(CopyValue(item.Key, types[0], path, depth + 1), CopyValue(item.Value, types[1], path, depth + 1));
                return next;
            }
            if (source.Assembly == oldAssembly && !typeof(Delegate).IsAssignableFrom(source))
            {
                var next = RuntimeHelpers.GetUninitializedObject(target);
                migrated.Add(value, next);
                CopyFields(value, next, path, depth);
                return next;
            }
            throw new InvalidOperationException($"状态「{path}」含有无法迁移的类型 {source.FullName}。");
        }
    }
}
