using System;
using System.Collections.Generic;
using System.Globalization;
using UnityEngine;

namespace Csay.Unity
{
    public enum CsayHotType
    {
        Void = 0, Int = 1, Float = 2, Double = 3, Bool = 4, String = 5, Long = 6, ULong = 7
    }

    /// <summary>在 Unity 主线程装载和调用热重载模块。</summary>
    public sealed class CsayHotModule
    {
        [Serializable]
        private sealed class ModuleData
        {
            public int version = 0;
            public Function[] functions = null;
        }

        [Serializable]
        private sealed class Function
        {
            public string name = null;
            public string file = null;
            public bool exported = false;
            public CsayHotType returns = CsayHotType.Void;
            public CsayHotType[] parameters = null;
            public int locals = 0;
            public Instruction[] code = null;
            [NonSerialized] public int stackSize;
            [NonSerialized] public DispatchTable dispatch;
        }

        [Serializable]
        private sealed class Instruction
        {
            public string op = null;
            public int arg = 0;
            public int line = 0;
            public int col = 0;
            public string text = null;
            [NonSerialized] public Value constant;
            [NonSerialized] public Op operation;
            [NonSerialized] public Operator binary;
        }

        private enum Op : byte
        {
            Invalid, Literal, Convert, Load, Store, Pop, Dup, Jump, JumpTrue, JumpFalse,
            Not, Negate, Binary, Call, Return, LocalBinary, LocalOffset, TextLength, TextIndex, TextNext, TextStep, Dispatch
        }

        private enum Operator : byte
        {
            Invalid, Add, Subtract, Multiply, Divide, Modulo,
            Equal, NotEqual, Less, LessEqual, Greater, GreaterEqual
        }

        // 只写尾部。旧值保留自己的起点和长度，从较短的快照追加时另开缓冲区。
        internal sealed class TextBuffer
        {
            public char[] Data;
            public int Used;
            private int counted, points;

            public TextBuffer(int size) { Data = new char[size]; }

            // 每次追加后读取长度只扫描新尾段，较早的快照仍按原边界计数。
            public int Length(int end)
            {
                int start = counted <= end ? counted : 0;
                int result = start == 0 ? 0 : points;
                for (int i = start; i < end; i++)
                    if (i == 0 || !char.IsSurrogatePair(Data[i - 1], Data[i])) result++;
                if (end > counted) { points = result; counted = end; }
                return result;
            }
        }

        // 整数、真假和文本长度直接用整数槽，只有浮点数需要按位重解释。
        internal struct Value
        {
            public CsayHotType Type;
            private int first;
            private long bits;
            private readonly double Floating => BitConverter.Int64BitsToDouble(bits);
            private object text;

            // 数值运算不必写入相同的托管引用。
            public void CopyFrom(in Value other)
            {
                Type = other.Type;
                first = other.first;
                bits = other.bits;
                if (!ReferenceEquals(text, other.text)) text = other.text;
            }

            private Value(CsayHotType type, long bits, object text = null, int first = 0)
            {
                Type = type;
                this.first = first;
                this.bits = bits;
                this.text = text;
            }

            public static Value Int(int n) => new Value(CsayHotType.Int, n);
            public static Value Long(long n) => new Value(CsayHotType.Long, n);
            public static Value ULong(ulong n) => new Value(CsayHotType.ULong, unchecked((long)n));
            public static Value Float(float n) => new Value(CsayHotType.Float, BitConverter.DoubleToInt64Bits(n));
            public static Value Double(double n) => new Value(CsayHotType.Double, BitConverter.DoubleToInt64Bits(n));
            public static Value Bool(bool flag) => new Value(CsayHotType.Bool, flag ? 1 : 0);
            public static Value String(string s) => new Value(CsayHotType.String, s.Length, s);

            public void AddOffset(long delta)
            {
                bits = unchecked(bits + delta);
                if (Type == CsayHotType.Int) bits = unchecked((int)bits);
            }

            internal readonly ReadOnlySpan<char> Units
            {
                get
                {
                    if (Type != CsayHotType.String) throw new InvalidCastException();
                    return text is string s ? s.AsSpan(first, (int)bits) : ((TextBuffer)text).Data.AsSpan(first, (int)bits);
                }
            }

            public readonly bool SameRange(in Value other) =>
                ReferenceEquals(text, other.text) && first == other.first && bits == other.bits;

            internal readonly TextBuffer Prefix => first == 0 ? text as TextBuffer : null;

            public readonly Value Slice(int offset, int count) =>
                count == 0 ? String("") : new Value(CsayHotType.String, count, text, first + offset);

            public static Value Concat(in Value left, in Value right)
            {
                var a = left.Type == CsayHotType.String ? left : String(left.Text());
                var b = right.Type == CsayHotType.String ? right : String(right.Text());
                int prefix = (int)a.bits, suffix = (int)b.bits;
                if (prefix > MaximumTextLength - suffix) throw new InvalidOperationException("超出单个文本的长度上限。");
                if (prefix == 0) return b;
                if (suffix == 0) return a;
                int size = prefix + suffix;
                if (size <= 32 && a.text is string x && b.text is string y && x.Length == prefix && y.Length == suffix)
                    return String(x + y);
                if (!(a.text is TextBuffer buffer) || a.first != 0 || buffer.Used != prefix)
                {
                    buffer = new TextBuffer(Math.Max(128, size));
                    a.Units.CopyTo(buffer.Data);
                }
                else if (size > buffer.Data.Length)
                {
                    Array.Resize(ref buffer.Data, Math.Min(MaximumTextLength, Math.Max(size, buffer.Data.Length * 2)));
                }
                b.Units.CopyTo(buffer.Data.AsSpan(prefix));
                buffer.Used = size;
                return new Value(CsayHotType.String, size, buffer);
            }

            public readonly int Integer => Type == CsayHotType.Int ? (int)bits : throw new InvalidCastException();
            public readonly long Signed => Type == CsayHotType.Long || Type == CsayHotType.Int ? bits : throw new InvalidCastException();
            public readonly ulong Unsigned => IsInteger(Type) ? unchecked((ulong)bits) : throw new InvalidCastException();
            // 翻转符号位，跨零的有符号区间也能直接用无符号差值。
            public readonly ulong OrderKey => unchecked((ulong)bits) ^ (Type == CsayHotType.ULong ? 0UL : 1UL << 63);
            public readonly bool Negative => Type != CsayHotType.ULong && Signed < 0;
            public readonly bool Boolean => Type == CsayHotType.Bool ? bits != 0 : throw new InvalidCastException();
            public readonly double Number => Type == CsayHotType.Float || Type == CsayHotType.Double ? Floating
                : Type == CsayHotType.ULong ? (double)unchecked((ulong)bits) : Signed;
            public readonly float Single => Type == CsayHotType.Float || Type == CsayHotType.Double ? (float)Floating
                : Type == CsayHotType.ULong ? (float)unchecked((ulong)bits) : Signed;

            public static Value FromObject(object value)
            {
                switch (value)
                {
                    case int n: return Int(n);
                    case long l: return Long(l);
                    case ulong u: return ULong(u);
                    case float f: return Float(f);
                    case double d: return Double(d);
                    case bool flag: return Bool(flag);
                    case string s: return String(s);
                    default: return default;
                }
            }

            public object Box()
            {
                switch (Type)
                {
                    case CsayHotType.Int: return (int)bits;
                    case CsayHotType.Long: return bits;
                    case CsayHotType.ULong: return unchecked((ulong)bits);
                    case CsayHotType.Float: return (float)Floating;
                    case CsayHotType.Double: return Floating;
                    case CsayHotType.Bool: return bits != 0;
                    case CsayHotType.String: return Text();
                    default: return null;
                }
            }

            public readonly string Text()
            {
                switch (Type)
                {
                    case CsayHotType.Int:
                    case CsayHotType.Long: return bits.ToString(CultureInfo.InvariantCulture);
                    case CsayHotType.ULong: return unchecked((ulong)bits).ToString(CultureInfo.InvariantCulture);
                    case CsayHotType.Float: return ((float)Floating).ToString(CultureInfo.InvariantCulture);
                    case CsayHotType.Double: return Floating.ToString(CultureInfo.InvariantCulture);
                    case CsayHotType.Bool: return bits != 0 ? "真" : "假";
                    case CsayHotType.String: return text is string s && s.Length == bits ? s : Units.ToString();
                    default: throw new InvalidOperationException("不能读取未赋值的局部变量。");
                }
            }

            public Value ConvertTo(CsayHotType target)
            {
                if (Type == target) return this;
                if (Type == CsayHotType.String && (IsInteger(target) || target == CsayHotType.Float || target == CsayHotType.Double))
                    return ParseLiteral(target, Text());
                switch (target)
                {
                    case CsayHotType.Int: return Int(IsWide(Type) ? unchecked((int)bits) : checked((int)Number));
                    case CsayHotType.Long: return Long(IsInteger(Type) ? bits : unchecked((long)Number));
                    case CsayHotType.ULong: return ULong(IsInteger(Type) ? Unsigned : unchecked((ulong)Number));
                    case CsayHotType.Float: return Float(Single);
                    case CsayHotType.Double: return Double(Number);
                    case CsayHotType.String: return String(Text());
                    default: return Bool(Boolean);
                }
            }
        }

        private struct Frame
        {
            public Function Function;
            public int Offset;
            public int Resume;
        }

        private readonly Frame[] callers = new Frame[MaximumCallDepth - 1];
        private Value[] slots = Array.Empty<Value>();
        private const int RetainedSlots = 4096;

        private sealed class Program
        {
            public readonly Function[] Functions;
            public readonly string Json;
            public readonly Dictionary<string, Function> Exports = new Dictionary<string, Function>(StringComparer.Ordinal);

            public Program(Function[] functions, string json)
            {
                Functions = functions;
                Json = json;
            }
        }

        private const int InstructionBudget = 100000;
        private const int MaximumCallDepth = 64;
        private const int MaximumTextLength = 1024 * 1024;
        private readonly Dictionary<string, (CsayHotType Return, CsayHotType[] Args)> contracts =
            new Dictionary<string, (CsayHotType, CsayHotType[])>(StringComparer.Ordinal);
        private Program current;
        private Program previous;
        private bool executedCurrent;

        public bool IsReady => current != null;
        internal string SuccessfulModule => executedCurrent ? current.Json : null;
        internal event Action<string> RolledBack;

        public void Require(string name, CsayHotType returnType, params CsayHotType[] parameters)
        {
            if (string.IsNullOrEmpty(name) || !IsType(returnType) || parameters == null ||
                Array.Exists(parameters, type => !IsType(type) || type == CsayHotType.Void))
                throw new ArgumentException("无效的 Csay 热重载函数签名。", nameof(name));
            if (contracts.TryGetValue(name, out var signature) &&
                (signature.Return != returnType || !SameParameters(signature.Args, parameters)))
                throw new ArgumentException($"函数「{name}」已登记其他签名。", nameof(name));
            if (current != null && !HasSignature(current, name, returnType, parameters))
                throw new InvalidOperationException($"当前模块缺少所需的函数「{name}」，或签名不匹配。");
            contracts[name] = (returnType, (CsayHotType[])parameters.Clone());
            if (previous != null && !HasSignature(previous, name, returnType, parameters)) previous = null;
        }

        public bool TryReload(string json, out string error) => Install(json, false, out error);

        internal bool TryRestore(string json, out string error) => Install(json, true, out error);

        private bool Install(string json, bool alreadyExecuted, out string error)
        {
            try
            {
                if (current != null && current.Json == json)
                {
                    executedCurrent |= alreadyExecuted;
                    error = null;
                    return true;
                }
                var candidate = ReadProgram(json);
                foreach (var pair in contracts)
                    if (!HasSignature(candidate, pair.Key, pair.Value.Return, pair.Value.Args))
                        throw new FormatException($"新模块缺少函数「{pair.Key}」，或修改了它的签名。");
                if (current == null)
                    foreach (var pair in candidate.Exports)
                        contracts[pair.Key] = (pair.Value.returns, pair.Value.parameters);
                // 连续保存时，保留已执行过的版本，直到新版本成功完成一次调用。
                if (executedCurrent || previous == null) previous = current;
                current = candidate;
                executedCurrent = alreadyExecuted;
                error = null;
                return true;
            }
            catch (Exception ex) when (ex is ArgumentException || ex is FormatException || ex is OverflowException)
            {
                error = ex.Message;
                return false;
            }
        }

        public bool TryInvoke(string name, out object result, out string error, params object[] arguments)
        {
            result = null;
            if (!IsReady)
            {
                error = "Csay 热重载模块尚未就绪。";
                return false;
            }
            try
            {
                result = Invoke(name, arguments);
                error = null;
                return true;
            }
            catch (Exception ex) when (ex is CsayHotExecutionException || ex is ArgumentException)
            {
                error = ex.Message;
                return false;
            }
        }

        public object Invoke(string name, params object[] arguments)
        {
            if (arguments == null) throw new ArgumentException($"函数「{name}」的参数数量不匹配。", nameof(arguments));
            return InvokeCore(name, arguments, default).Box();
        }

        internal void Unload()
        {
            current = previous = null;
            executedCurrent = false;
            RolledBack = null;
            slots = Array.Empty<Value>();
        }

        // 转换器只在绑定时选一次。数值在托管调用边界直接进出值槽，AOT 无需生成动态代码。
        internal static Func<T, Value> Input<T>()
        {
            Delegate convert;
            if (typeof(T) == typeof(int)) convert = (Func<int, Value>)Value.Int;
            else if (typeof(T) == typeof(long)) convert = (Func<long, Value>)Value.Long;
            else if (typeof(T) == typeof(ulong)) convert = (Func<ulong, Value>)Value.ULong;
            else if (typeof(T) == typeof(float)) convert = (Func<float, Value>)Value.Float;
            else if (typeof(T) == typeof(double)) convert = (Func<double, Value>)Value.Double;
            else if (typeof(T) == typeof(bool)) convert = (Func<bool, Value>)Value.Bool;
            else if (typeof(T) == typeof(string)) convert = (Func<string, Value>)(s => Value.String(s ?? throw new ArgumentNullException(nameof(s))));
            else throw new ArgumentException($"热重载函数不支持参数类型「{typeof(T)}」。");
            return (Func<T, Value>)convert;
        }

        internal static Func<Value, T> Output<T>()
        {
            Delegate convert;
            if (typeof(T) == typeof(int)) convert = (Func<Value, int>)(v => v.Integer);
            else if (typeof(T) == typeof(long)) convert = (Func<Value, long>)(v => v.Signed);
            else if (typeof(T) == typeof(ulong)) convert = (Func<Value, ulong>)(v => v.Unsigned);
            else if (typeof(T) == typeof(float)) convert = (Func<Value, float>)(v => v.Single);
            else if (typeof(T) == typeof(double)) convert = (Func<Value, double>)(v => v.Number);
            else if (typeof(T) == typeof(bool)) convert = (Func<Value, bool>)(v => v.Boolean);
            else if (typeof(T) == typeof(string)) convert = (Func<Value, string>)(v => v.Text());
            else throw new ArgumentException($"热重载函数不支持返回类型「{typeof(T)}」。");
            return (Func<Value, T>)convert;
        }

        // 常见的短参数表放在调用栈上。长参数表由绑定委托复用，直到换版重试结束。
        internal readonly struct Arguments
        {
            private readonly Value first, second, third, fourth;
            private readonly Value[] many;

            internal Arguments(Value[] values) : this() => many = values;

            internal Arguments(Value a, Value b = default, Value c = default, Value d = default) : this()
            {
                first = a;
                second = b;
                third = c;
                fourth = d;
            }

            internal void CopyTo(Value[] slots, int count)
            {
                if (many != null)
                {
                    many.AsSpan().CopyTo(slots);
                    return;
                }
                if (count > 0) slots[0].CopyFrom(first);
                if (count > 1) slots[1].CopyFrom(second);
                if (count > 2) slots[2].CopyFrom(third);
                if (count > 3) slots[3].CopyFrom(fourth);
            }
        }

        internal Value InvokeBound(string name, in Arguments bound) => InvokeCore(name, null, bound);

        private Value InvokeCore(string name, object[] arguments, in Arguments bound)
        {
            if (current == null) throw new InvalidOperationException("Csay 热重载模块尚未就绪。");
            if (!current.Exports.TryGetValue(name, out var function)) throw new ArgumentException($"模块没有公开函数「{name}」。", nameof(name));
            if (arguments != null && arguments.Length != function.parameters.Length)
                throw new ArgumentException($"函数「{name}」的参数数量不匹配。", nameof(arguments));
            try
            {
                var result = Execute(current, function, arguments, bound);
                executedCurrent = true;
                return result;
            }
            catch (CsayHotExecutionException ex) when (previous != null && HasSignature(previous, name, function.returns, function.parameters))
            {
                current = previous;
                previous = null;
                executedCurrent = false;
                try
                {
                    var result = Execute(current, current.Exports[name], arguments, bound);
                    executedCurrent = true;
                    return result;
                }
                catch (CsayHotExecutionException retry)
                {
                    throw new CsayHotExecutionException(ex.Message + Environment.NewLine +
                        "已切回上一版，重试仍然失败。" + retry.Message, new AggregateException(ex, retry));
                }
                finally { RolledBack?.Invoke(ex.Message); }
            }
        }

        private static bool HasSignature(Program program, string name, CsayHotType returnType, CsayHotType[] parameters) =>
            program.Exports.TryGetValue(name, out var fn) && fn.returns == returnType && SameParameters(fn.parameters, parameters);

        private static bool SameParameters(CsayHotType[] left, CsayHotType[] right)
        {
            if (left.Length != right.Length) return false;
            for (var i = 0; i < left.Length; i++)
                if (left[i] != right[i]) return false;
            return true;
        }

        private static bool IsType(CsayHotType type, int version = 3) =>
            type >= CsayHotType.Void && type <= (version >= 3 ? CsayHotType.ULong : CsayHotType.String);
        private static bool IsWide(CsayHotType type) => type == CsayHotType.Long || type == CsayHotType.ULong;
        private static bool IsInteger(CsayHotType type) => type == CsayHotType.Int || IsWide(type);

        private static Program ReadProgram(string json)
        {
            if (string.IsNullOrWhiteSpace(json)) throw new FormatException("模块文件为空。");
            var data = JsonUtility.FromJson<ModuleData>(json);
            if (data == null || data.version < 1 || data.version > 3 || data.functions == null || data.functions.Length == 0)
                throw new FormatException("不支持的 Csay 热重载模块格式。");
            var program = new Program(data.functions, json);
            foreach (var function in data.functions)
            {
                if (function == null || string.IsNullOrEmpty(function.name) || string.IsNullOrEmpty(function.file) ||
                    !IsType(function.returns, data.version) || function.parameters == null || function.code == null || function.code.Length == 0 ||
                    function.locals < function.parameters.Length || function.locals - function.parameters.Length > function.code.Length ||
                    Array.Exists(function.parameters, type => type == CsayHotType.Void || !IsType(type, data.version)))
                    throw new FormatException("模块含有不合法的函数声明。");

                if (function.exported && !program.Exports.TryAdd(function.name, function))
                    throw new FormatException($"模块重复导出函数「{function.name}」。");
                foreach (var instruction in function.code)
                {
                    if (instruction == null || (instruction.operation = Decode(instruction, function, data.functions.Length, data.version)) == Op.Invalid)
                        throw new FormatException($"{function.file}:{instruction?.line ?? 0}:{instruction?.col ?? 0} 含有无效指令。");
                    if (instruction.operation != Op.Literal) continue;
                    try { instruction.constant = ParseLiteral((CsayHotType)instruction.arg, instruction.text); }
                    catch (Exception ex) when (ex is ArgumentException || ex is FormatException || ex is OverflowException)
                    {
                        throw new FormatException($"{function.file}:{instruction.line}:{instruction.col} 字面量无效。", ex);
                    }
                }
            }
            if (program.Exports.Count == 0) throw new FormatException("模块没有公开函数。");
            foreach (var function in program.Functions)
            {
                ValidateStack(function, program.Functions);
                // 常见的“局部量 运算符 局部量或常量”可以直接读槽。保留原指令位置供分支跳入。
                var code = function.code;
                for (int i = 0; i + 2 < code.Length; i++)
                {
                    if (code[i].operation != Op.Load) continue;
                    if (code[i + 2].operation == Op.Binary &&
                        (code[i + 1].operation == Op.Load || code[i + 1].operation == Op.Literal))
                    {
                        code[i].operation = Op.LocalBinary;
                        var binary = code[i + 2];
                        if (i + 3 < code.Length && code[i + 3].operation == Op.Store && code[i + 3].arg == code[i].arg &&
                            code[i + 1].operation == Op.Literal && code[i + 1].constant.Type == CsayHotType.Int &&
                            IsInteger((CsayHotType)binary.arg) && (binary.binary == Operator.Add || binary.binary == Operator.Subtract))
                        {
                            long delta = code[i + 1].constant.Integer;
                            code[i].constant = Value.Long(binary.binary == Operator.Add ? delta : -delta);
                            code[i].operation = Op.LocalOffset;
                        }
                    }
                    else if (i + 3 < code.Length && code[i + 1].operation == Op.TextNext &&
                        code[i + 2].operation == Op.Store && code[i + 3].operation == Op.JumpFalse)
                        code[i].operation = Op.TextStep;
                }
                if (code.Length >= 36 && code[0].operation == Op.LocalBinary && code[4].operation == Op.LocalBinary)
                {
                    function.dispatch = DispatchTable.TryCreate(code);
                    if (function.dispatch != null) code[0].operation = Op.Dispatch;
                }
            }
            return program;
        }

        // 从已校验的字节码识别入口处对同一槽的整数比较树。只缓存等距边界，
        // 不修改分支内部的指令和跳转目标，也不按输入值域的大小分配空间。
        private sealed class DispatchTable
        {
            private ulong first, last, step;
            private (int pc, int cost)[] leaves;
            internal CsayHotType Type;

            internal static DispatchTable TryCreate(Instruction[] code)
            {
                int slot = code[0].arg, previous = -1;
                var type = (CsayHotType)code[2].arg;
                if (!IsInteger(type)) return null;
                var targets = new List<(int, int)>();
                ulong first = 0, last = 0, step = 0;

                bool Visit(int pc, int depth)
                {
                    // 只接受按先序向前展开的树，排除循环、共享子树和过深的链。
                    if (pc <= previous || depth > 24) return false;
                    previous = pc;
                    if (pc + 3 >= code.Length || code[pc].operation != Op.LocalBinary || code[pc].arg != slot ||
                        code[pc + 1].operation != Op.Literal || code[pc + 1].constant.Type != type ||
                        code[pc + 2].binary != Operator.Less || code[pc + 2].arg != (int)type ||
                        code[pc + 3].operation != Op.JumpFalse)
                    {
                        targets.Add((pc, depth * 4));
                        return true;
                    }
                    if (!Visit(pc + 4, depth + 1)) return false;
                    ulong key = code[pc + 1].constant.OrderKey;
                    if (targets.Count == 1) first = key;
                    else if (key <= last) return false;
                    else if (targets.Count == 2) step = key - last;
                    else if (key - last != step) return false;
                    last = key;
                    return Visit(code[pc + 3].arg, depth + 1);
                }

                if (!Visit(0, 0) || targets.Count < 8) return null;
                return new DispatchTable { Type = type, first = first, last = last, step = step, leaves = targets.ToArray() };
            }

            internal (int pc, int cost) Lookup(ulong key)
            {
                int i = key < first ? 0 : key >= last ? leaves.Length - 1 : 1 + (int)((key - first) / step);
                return leaves[i];
            }
        }

        private static void ValidateStack(Function function, Function[] functions)
        {
            var depths = new int[function.code.Length];
            for (var i = 0; i < depths.Length; i++) depths[i] = -1;
            var pending = new Stack<int>();
            depths[0] = 0;
            pending.Push(0);
            while (pending.Count != 0)
            {
                var pc = pending.Pop();
                var instruction = function.code[pc];
                var depth = depths[pc];
                if (instruction.operation == Op.Return)
                {
                    var expected = function.returns == CsayHotType.Void ? 0 : 1;
                    if (depth != expected) throw InvalidStack(function, instruction);
                    continue;
                }

                var (takes, gives) = StackEffect(instruction, functions);
                if (depth < takes) throw InvalidStack(function, instruction);
                depth = depth - takes + gives;
                function.stackSize = Math.Max(function.stackSize, depth);

                void Visit(int target)
                {
                    if (target >= function.code.Length) throw InvalidStack(function, instruction);
                    if (depths[target] == depth) return;
                    if (depths[target] >= 0) throw InvalidStack(function, instruction);
                    depths[target] = depth;
                    pending.Push(target);
                }
                if (instruction.operation == Op.Jump || instruction.operation == Op.JumpFalse || instruction.operation == Op.JumpTrue)
                    Visit(instruction.arg);
                if (instruction.operation != Op.Jump) Visit(pc + 1);
            }
        }

        private static (int Takes, int Gives) StackEffect(Instruction instruction, Function[] functions)
        {
            switch (instruction.operation)
            {
                case Op.Literal:
                case Op.Load: return (0, 1);
                case Op.Store:
                case Op.Pop:
                case Op.JumpTrue:
                case Op.JumpFalse: return (1, 0);
                case Op.Convert:
                case Op.TextLength:
                case Op.Negate:
                case Op.Not: return (1, 1);
                case Op.TextNext:
                case Op.Dup: return (1, 2);
                case Op.TextIndex:
                case Op.Binary: return (2, 1);
                case Op.Call:
                    var callee = functions[instruction.arg];
                    return (callee.parameters.Length, callee.returns == CsayHotType.Void ? 0 : 1);
                default: return (0, 0);
            }
        }

        private static FormatException InvalidStack(Function function, Instruction instruction) =>
            new FormatException($"{function.file}:{instruction.line}:{instruction.col} 函数「{function.name}」的指令流程无效。");

        private static Op Decode(Instruction instruction, Function function, int functionCount, int version)
        {
            if (instruction.line < 1 || instruction.col < 1) return Op.Invalid;
            int arg = instruction.arg;
            switch (instruction.op)
            {
                case "literal":
                case "convert":
                    if (arg == 0 || !IsType((CsayHotType)arg, version)) return Op.Invalid;
                    return instruction.op == "literal" ? Op.Literal : Op.Convert;
                case "binary":
                    if (!IsType((CsayHotType)arg, version)) return Op.Invalid;
                    instruction.binary = DecodeBinary((CsayHotType)arg, instruction.text);
                    return instruction.binary == Operator.Invalid ? Op.Invalid : Op.Binary;
                case "negate": return (arg >= (int)CsayHotType.Int && arg <= (int)CsayHotType.Double) ||
                    (version >= 3 && arg == (int)CsayHotType.Long) ? Op.Negate : Op.Invalid;
                case "load":
                case "store":
                    if (arg < 0 || arg >= function.locals) return Op.Invalid;
                    return instruction.op == "load" ? Op.Load : Op.Store;
                case "jump":
                case "jumpTrue":
                case "jumpFalse":
                    if (arg < 0 || arg > function.code.Length) return Op.Invalid;
                    return instruction.op == "jump" ? Op.Jump : instruction.op == "jumpTrue" ? Op.JumpTrue : Op.JumpFalse;
                case "call": return arg >= 0 && arg < functionCount ? Op.Call : Op.Invalid;
                case "not": return Op.Not;
                case "textLength" when version >= 2: return Op.TextLength;
                case "textIndex" when version >= 2: return Op.TextIndex;
                case "textNext" when version >= 2: return arg >= 0 && arg < function.locals ? Op.TextNext : Op.Invalid;
                case "dup": return Op.Dup;
                case "pop": return Op.Pop;
                case "return": return Op.Return;
                default: return Op.Invalid;
            }
        }

        private static Operator DecodeBinary(CsayHotType type, string op)
        {
            bool numeric = (type >= CsayHotType.Int && type <= CsayHotType.Double) || IsWide(type);
            switch (op)
            {
                case "+" when numeric || type == CsayHotType.String: return Operator.Add;
                case "-" when numeric: return Operator.Subtract;
                case "*" when numeric: return Operator.Multiply;
                case "/" when numeric: return Operator.Divide;
                case "%" when IsInteger(type): return Operator.Modulo;
                case "==" when numeric || type == CsayHotType.Bool || type == CsayHotType.String: return Operator.Equal;
                case "!=" when numeric || type == CsayHotType.Bool || type == CsayHotType.String: return Operator.NotEqual;
                case "<" when numeric: return Operator.Less;
                case "<=" when numeric: return Operator.LessEqual;
                case ">" when numeric: return Operator.Greater;
                case ">=" when numeric: return Operator.GreaterEqual;
                default: return Operator.Invalid;
            }
        }

        private static Value ParseLiteral(CsayHotType type, string text)
        {
            if (text == null) throw new FormatException("字面量缺少值。");
            switch (type)
            {
                case CsayHotType.Int: return Value.Int(int.Parse(text, CultureInfo.InvariantCulture));
                case CsayHotType.Long: return Value.Long(long.Parse(text, CultureInfo.InvariantCulture));
                case CsayHotType.ULong: return Value.ULong(ulong.Parse(text, CultureInfo.InvariantCulture));
                case CsayHotType.Float: return Value.Float(float.Parse(text, CultureInfo.InvariantCulture));
                case CsayHotType.Double: return Value.Double(double.Parse(text, CultureInfo.InvariantCulture));
                case CsayHotType.Bool:
                    if (text == "0") return Value.Bool(false);
                    if (text == "1") return Value.Bool(true);
                    break;
                case CsayHotType.String:
                    if (text.Length <= MaximumTextLength) return Value.String(text);
                    break;
            }
            throw new FormatException("无效的字面量。");
        }

        // 参数直接占用被调用函数开头的局部变量槽。只记录返回位置，不复制参数或创建子栈。
        private int Prepare(Function function, int offset, ref int used)
        {
            int top = offset + function.locals;
            int end = top + function.stackSize;
            if (slots.Length < end) Array.Resize(ref slots, Math.Max(end, Math.Max(16, slots.Length * 2)));
            int first = offset + function.parameters.Length;
            if (first < used && first < top) Array.Clear(slots, first, Math.Min(used, top) - first);
            used = Math.Max(used, end);
            return top;
        }

        private static int CharWidth(ReadOnlySpan<char> text, int offset) =>
            offset + 1 < text.Length && char.IsSurrogatePair(text[offset], text[offset + 1]) ? 2 : 1;

        // 只在本次调用中保留游标，循环读长度和相邻码点时无需反复扫描前缀。
        private struct TextCursor
        {
            private Value text;
            private int index, offset, length;

            private void Select(in Value value)
            {
                if (text.SameRange(value)) return;
                text = value;
                index = offset = 0;
                length = -1;
            }

            public int Length(in Value value)
            {
                var units = value.Units;
                Select(value);
                if (length >= 0) return length;
                var prefix = value.Prefix;
                if (prefix != null) return length = prefix.Length(units.Length);
                length = index;
                for (int i = offset; i < units.Length; i += CharWidth(units, i)) length++;
                return length;
            }

            public Value At(in Value value, int position)
            {
                var units = value.Units;
                if (position < 0 || position >= units.Length) return Value.String("");
                Select(value);
                if (length == units.Length) return value.Slice(position, 1);
                if (index - position > position) index = offset = 0;
                while (index > position)
                {
                    offset -= offset >= 2 && CharWidth(units, offset - 2) == 2 ? 2 : 1;
                    index--;
                }
                while (index < position && offset < units.Length)
                {
                    offset += CharWidth(units, offset);
                    index++;
                }
                if (offset == units.Length) return Value.String("");
                return value.Slice(offset, CharWidth(units, offset));
            }
        }

        private Value Execute(Program program, Function function, object[] arguments, in Arguments bound)
        {
            int remaining = InstructionBudget, depth = 0, offset = 0, pc = 0, used = 0;
            TextCursor cursor = default;
            Instruction instruction = null;
            try
            {
                int top = Prepare(function, 0, ref used);
                if (arguments == null) bound.CopyTo(slots, function.parameters.Length);
                else for (var i = 0; i < arguments.Length; i++)
                {
                    slots[i] = Value.FromObject(arguments[i]);
                    if (slots[i].Type != function.parameters[i])
                        throw new ArgumentException($"函数「{function.name}」的第 {i + 1} 个参数需要 {function.parameters[i]}。", nameof(arguments));
                }

                // 装载时已校验所有可达指令的栈深和跳转目标。
                while (true)
                {
                    instruction = function.code[pc++];
                    if (--remaining < 0) throw new InvalidOperationException("超过单次调用的指令上限。");
                    int arg = instruction.arg;
                    switch (instruction.operation)
                    {
                        case Op.Literal: slots[top++].CopyFrom(instruction.constant); break;
                        case Op.Convert: slots[top - 1] = slots[top - 1].ConvertTo((CsayHotType)arg); break;
                        case Op.TextLength: slots[top - 1] = Value.Int(cursor.Length(slots[top - 1])); break;
                        case Op.TextIndex:
                            top--;
                            slots[top - 1] = cursor.At(slots[top - 1], slots[top].Integer);
                            break;
                        case Op.TextStep:
                            if (remaining < 3) goto case Op.Load;
                            remaining -= 3;
                            instruction = function.code[pc++];
                            NextCharacter(slots[offset + arg], ref slots[offset + instruction.arg],
                                out var character, out var more);
                            slots[offset + function.code[pc++].arg].CopyFrom(character);
                            var branch = function.code[pc++];
                            if (!more) pc = branch.arg;
                            break;
                        case Op.TextNext:
                        {
                            NextCharacter(slots[top - 1], ref slots[offset + arg], out var item, out var found);
                            slots[top - 1] = Value.Bool(found);
                            slots[top++].CopyFrom(item);
                            break;
                        }
                        case Op.Load: slots[top++].CopyFrom(slots[offset + arg]); break;
                        case Op.Store: slots[offset + arg].CopyFrom(slots[--top]); break;
                        case Op.Pop: top--; break;
                        case Op.Dup: slots[top].CopyFrom(slots[top - 1]); top++; break;
                        case Op.Jump: pc = arg; break;
                        case Op.JumpTrue: if (slots[--top].Boolean) pc = arg; break;
                        case Op.JumpFalse: if (!slots[--top].Boolean) pc = arg; break;
                        case Op.Not: slots[top - 1] = Value.Bool(!slots[top - 1].Boolean); break;
                        case Op.Negate:
                            var operand = slots[top - 1];
                            slots[top - 1] = (CsayHotType)arg == CsayHotType.Int ? Value.Int(unchecked(-operand.Integer))
                                : (CsayHotType)arg == CsayHotType.Long ? Value.Long(unchecked(-operand.Signed))
                                : (CsayHotType)arg == CsayHotType.Float ? Value.Float(-(float)operand.Number)
                                : Value.Double(-operand.Number);
                            break;
                        case Op.LocalOffset:
                            if (remaining < 3 || slots[offset + arg].Type != (CsayHotType)function.code[pc + 1].arg)
                                goto case Op.LocalBinary;
                            slots[offset + arg].AddOffset(instruction.constant.Signed);
                            remaining -= 3;
                            pc += 3;
                            break;
                        case Op.Dispatch:
                        {
                            var table = function.dispatch;
                            ref readonly var input = ref slots[offset + arg];
                            if (input.Type != table.Type) goto case Op.LocalBinary;
                            var target = table.Lookup(input.OrderKey);
                            // 第一条 load 已经扣费。预算不足时逐条执行以保留精确的报错行。
                            if (remaining < target.cost - 1) goto case Op.LocalBinary;
                            remaining -= target.cost - 1;
                            pc = target.pc;
                            break;
                        }
                        case Op.LocalBinary:
                            if (remaining < 2) goto case Op.Load;
                            remaining -= 2;
                            var next = function.code[pc++];
                            ref readonly var right = ref (next.operation == Op.Load
                                ? ref slots[offset + next.arg] : ref next.constant);
                            instruction = function.code[pc++];
                            var value = Binary((CsayHotType)instruction.arg, instruction.binary, slots[offset + arg], right);
                            // 紧邻的写回或条件跳转可以直接使用结果，仍按原指令数计费。
                            var use = function.code[pc];
                            if (remaining > 0 && use.operation == Op.Store)
                            {
                                remaining--;
                                pc++;
                                slots[offset + use.arg].CopyFrom(value);
                            }
                            else if (remaining > 0 && (use.operation == Op.JumpFalse || use.operation == Op.JumpTrue))
                            {
                                remaining--;
                                instruction = use;
                                pc = value.Boolean == (use.operation == Op.JumpTrue) ? use.arg : pc + 1;
                            }
                            else slots[top++].CopyFrom(value);
                            break;
                        case Op.Binary:
                            top--;
                            slots[top - 1].CopyFrom(Binary((CsayHotType)arg, instruction.binary, slots[top - 1], slots[top]));
                            break;
                        case Op.Call:
                            if (depth == callers.Length) throw new InvalidOperationException("函数调用层级过深。");
                            var callee = program.Functions[arg];
                            var start = top - callee.parameters.Length;
                            for (var i = 0; i < callee.parameters.Length; i++)
                                if (slots[start + i].Type != callee.parameters[i])
                                    throw new InvalidOperationException("调用参数类型无效。");
                            callers[depth++] = new Frame { Function = function, Offset = offset, Resume = pc };
                            function = callee;
                            offset = start;
                            pc = 0;
                            top = Prepare(function, offset, ref used);
                            break;
                        case Op.Return:
                            var result = function.returns == CsayHotType.Void ? default : slots[top - 1];
                            if (result.Type != function.returns) throw new InvalidOperationException("返回值类型无效。");
                            if (depth == 0) return result;
                            top = offset;
                            if (function.returns != CsayHotType.Void) slots[top++].CopyFrom(result);
                            var caller = callers[--depth];
                            callers[depth] = default;
                            function = caller.Function;
                            offset = caller.Offset;
                            pc = caller.Resume;
                            break;
                    }
                }
            }
            catch (Exception ex) when (ex is InvalidCastException || ex is InvalidOperationException || ex is ArithmeticException || ex is FormatException)
            {
                throw new CsayHotExecutionException($"{function.file}:{instruction.line}:{instruction.col} {function.name}：{ex.Message}", ex);
            }
            finally
            {
                // 异常回退之前也要释放对外部文本和旧模块的引用。偶发的大栈不常驻。
                if (depth != 0) Array.Clear(callers, 0, depth);
                if (slots.Length > RetainedSlots) slots = Array.Empty<Value>();
                else Array.Clear(slots, 0, used);
            }
        }

        private static void NextCharacter(in Value value, ref Value cursor, out Value item, out bool found)
        {
            var text = value.Units;
            int position = cursor.Integer;
            if (position < 0 || position > text.Length) throw new InvalidOperationException("文本偏移超出范围。");
            found = position < text.Length;
            int size = found ? CharWidth(text, position) : 0;
            item = value.Slice(position, size);
            cursor = Value.Int(position + size);
        }

        private static Value Binary(CsayHotType type, Operator op, in Value left, in Value right)
        {
            if (type == CsayHotType.String && op == Operator.Add)
            {
                return Value.Concat(left, right);
            }
            if (type == CsayHotType.Bool || type == CsayHotType.String)
            {
                if (left.Type != type || right.Type != type) throw new InvalidCastException();
                bool equal = type == CsayHotType.Bool ? left.Boolean == right.Boolean : left.Units.SequenceEqual(right.Units);
                return Value.Bool(op == Operator.Equal ? equal : !equal);
            }
            if (type == CsayHotType.Int)
            {
                var x = left.Integer;
                var y = right.Integer;
                switch (op)
                {
                    case Operator.Add: return Value.Int(unchecked(x + y));
                    case Operator.Subtract: return Value.Int(unchecked(x - y));
                    case Operator.Multiply: return Value.Int(unchecked(x * y));
                    case Operator.Divide: return Value.Int(x / y);
                    case Operator.Modulo: return Value.Int(x % y);
                    case Operator.Equal: return Value.Bool(x == y);
                    case Operator.NotEqual: return Value.Bool(x != y);
                    case Operator.Less: return Value.Bool(x < y);
                    case Operator.LessEqual: return Value.Bool(x <= y);
                    case Operator.Greater: return Value.Bool(x > y);
                    case Operator.GreaterEqual: return Value.Bool(x >= y);
                }
            }
            if (IsWide(type))
            {
                int order;
                if (type == CsayHotType.Long)
                {
                    long x = left.Signed, y = right.Signed;
                    switch (op)
                    {
                        case Operator.Add: return Value.Long(unchecked(x + y));
                        case Operator.Subtract: return Value.Long(unchecked(x - y));
                        case Operator.Multiply: return Value.Long(unchecked(x * y));
                        case Operator.Divide: return Value.Long(x / y);
                        case Operator.Modulo: return Value.Long(x % y);
                    }
                    order = x.CompareTo(y);
                }
                else
                {
                    ulong x = left.Unsigned, y = right.Unsigned;
                    switch (op)
                    {
                        case Operator.Add: return Value.ULong(unchecked(x + y));
                        case Operator.Subtract: return Value.ULong(unchecked(x - y));
                        case Operator.Multiply: return Value.ULong(unchecked(x * y));
                        case Operator.Divide: return Value.ULong(x / y);
                        case Operator.Modulo: return Value.ULong(x % y);
                    }
                    // 混合比较按实际大小，负数不能回绕成无符号大数。
                    order = left.Negative ? -1 : right.Negative ? 1 : x.CompareTo(y);
                }
                switch (op)
                {
                    case Operator.Equal: return Value.Bool(order == 0);
                    case Operator.NotEqual: return Value.Bool(order != 0);
                    case Operator.Less: return Value.Bool(order < 0);
                    case Operator.LessEqual: return Value.Bool(order <= 0);
                    case Operator.Greater: return Value.Bool(order > 0);
                    case Operator.GreaterEqual: return Value.Bool(order >= 0);
                }
            }
            var a = type == CsayHotType.Float ? left.Single : left.Number;
            var b = type == CsayHotType.Float ? right.Single : right.Number;
            double result;
            switch (op)
            {
                case Operator.Equal: return Value.Bool(a == b);
                case Operator.NotEqual: return Value.Bool(a != b);
                case Operator.Less: return Value.Bool(a < b);
                case Operator.LessEqual: return Value.Bool(a <= b);
                case Operator.Greater: return Value.Bool(a > b);
                case Operator.GreaterEqual: return Value.Bool(a >= b);
                case Operator.Add: result = a + b; break;
                case Operator.Subtract: result = a - b; break;
                case Operator.Multiply: result = a * b; break;
                default: result = a / b; break;
            }
            return type == CsayHotType.Float ? Value.Float((float)result) : Value.Double(result);
        }
    }

    public sealed class CsayHotExecutionException : Exception
    {
        internal CsayHotExecutionException(string message, Exception inner = null) : base(message, inner) { }
    }
}
