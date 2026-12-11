using System;
using System.Collections.Generic;
using System.Globalization;
using UnityEngine;

namespace Csay.Unity
{
    public enum CsayHotType
    {
        Void = 0, Int = 1, Float = 2, Double = 3, Bool = 4, String = 5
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
        }

        [Serializable]
        private sealed class Instruction
        {
            public string op = null;
            public int arg = 0;
            public int line = 0;
            public int col = 0;
            public string text = null;
            [NonSerialized] public object constant;
        }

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
            if (current == null) throw new InvalidOperationException("Csay 热重载模块尚未就绪。");
            if (!current.Exports.TryGetValue(name, out var function)) throw new ArgumentException($"模块没有公开函数「{name}」。", nameof(name));
            if (arguments == null || arguments.Length != function.parameters.Length)
                throw new ArgumentException($"函数「{name}」的参数数量不匹配。", nameof(arguments));
            for (var i = 0; i < arguments.Length; i++)
                if (!Matches(arguments[i], function.parameters[i]))
                    throw new ArgumentException($"函数「{name}」的第 {i + 1} 个参数需要 {function.parameters[i]}。", nameof(arguments));

            var remaining = InstructionBudget;
            try
            {
                var result = Execute(current, function, arguments, ref remaining, 0);
                executedCurrent = true;
                return result;
            }
            catch (CsayHotExecutionException ex) when (previous != null && HasSignature(previous, name, function.returns, function.parameters))
            {
                current = previous;
                previous = null;
                executedCurrent = false;
                remaining = InstructionBudget;
                try
                {
                    var result = Execute(current, current.Exports[name], arguments, ref remaining, 0);
                    executedCurrent = true;
                    return result;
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

        private static bool IsType(CsayHotType type) => type >= CsayHotType.Void && type <= CsayHotType.String;

        private static bool Matches(object value, CsayHotType type)
        {
            switch (type)
            {
                case CsayHotType.Int: return value is int;
                case CsayHotType.Float: return value is float;
                case CsayHotType.Double: return value is double;
                case CsayHotType.Bool: return value is bool;
                case CsayHotType.String: return value is string;
                default: return value == null;
            }
        }

        private static Program ReadProgram(string json)
        {
            if (string.IsNullOrWhiteSpace(json)) throw new FormatException("模块文件为空。");
            var data = JsonUtility.FromJson<ModuleData>(json);
            if (data == null || data.version != 1 || data.functions == null || data.functions.Length == 0)
                throw new FormatException("不支持的 Csay 热重载模块格式。");
            var program = new Program(data.functions, json);
            foreach (var function in data.functions)
            {
                if (function == null || string.IsNullOrEmpty(function.name) || string.IsNullOrEmpty(function.file) ||
                    !IsType(function.returns) || function.parameters == null || function.code == null || function.code.Length == 0 ||
                    function.locals < function.parameters.Length || function.locals - function.parameters.Length > function.code.Length ||
                    Array.Exists(function.parameters, type => type == CsayHotType.Void || !IsType(type)))
                    throw new FormatException("模块含有不合法的函数声明。");

                if (function.exported && !program.Exports.TryAdd(function.name, function))
                    throw new FormatException($"模块重复导出函数「{function.name}」。");
                foreach (var instruction in function.code)
                {
                    if (!ValidInstruction(instruction, function, data.functions.Length))
                        throw new FormatException($"{function.file}:{instruction?.line ?? 0}:{instruction?.col ?? 0} 含有无效指令。");
                    if (instruction.op != "literal") continue;
                    try { instruction.constant = ParseLiteral((CsayHotType)instruction.arg, instruction.text); }
                    catch (Exception ex) when (ex is ArgumentException || ex is FormatException || ex is OverflowException)
                    {
                        throw new FormatException($"{function.file}:{instruction.line}:{instruction.col} 字面量无效。", ex);
                    }
                }
            }
            if (program.Exports.Count == 0) throw new FormatException("模块没有公开函数。");
            foreach (var function in program.Functions) ValidateStack(function, program.Functions);
            return program;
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
                if (instruction.op == "return")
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
                if (instruction.op == "jump" || instruction.op == "jumpFalse" || instruction.op == "jumpTrue")
                    Visit(instruction.arg);
                if (instruction.op != "jump") Visit(pc + 1);
            }
        }

        private static (int Takes, int Gives) StackEffect(Instruction instruction, Function[] functions)
        {
            switch (instruction.op)
            {
                case "literal":
                case "load": return (0, 1);
                case "store":
                case "pop":
                case "jumpTrue":
                case "jumpFalse": return (1, 0);
                case "convert":
                case "negate":
                case "not": return (1, 1);
                case "dup": return (1, 2);
                case "binary": return (2, 1);
                case "call":
                    var callee = functions[instruction.arg];
                    return (callee.parameters.Length, callee.returns == CsayHotType.Void ? 0 : 1);
                default: return (0, 0);
            }
        }

        private static FormatException InvalidStack(Function function, Instruction instruction) =>
            new FormatException($"{function.file}:{instruction.line}:{instruction.col} 函数「{function.name}」的指令流程无效。");

        private static bool ValidInstruction(Instruction instruction, Function function, int functionCount)
        {
            if (instruction == null || instruction.line < 1 || instruction.col < 1) return false;
            var arg = instruction.arg;
            switch (instruction.op)
            {
                case "literal":
                case "convert":
                    return arg >= (int)CsayHotType.Int && arg <= (int)CsayHotType.String;
                case "binary":
                    return ValidBinary((CsayHotType)arg, instruction.text);
                case "negate":
                    return arg >= (int)CsayHotType.Int && arg <= (int)CsayHotType.Double;
                case "load":
                case "store":
                    return arg >= 0 && arg < function.locals;
                case "jump":
                case "jumpTrue":
                case "jumpFalse":
                    return arg >= 0 && arg <= function.code.Length;
                case "call":
                    return arg >= 0 && arg < functionCount;
                case "not":
                case "dup":
                case "pop":
                case "return":
                    return true;
                default:
                    return false;
            }
        }

        private static bool ValidBinary(CsayHotType type, string op)
        {
            if (type == CsayHotType.Bool) return op == "==" || op == "!=";
            if (type == CsayHotType.String) return op == "+" || op == "==" || op == "!=";
            if (type < CsayHotType.Int || type > CsayHotType.Double) return false;
            return op == "+" || op == "-" || op == "*" || op == "/" ||
                op == "<" || op == "<=" || op == ">" || op == ">=" ||
                op == "==" || op == "!=" || (op == "%" && type == CsayHotType.Int);
        }

        private static object ParseLiteral(CsayHotType type, string text)
        {
            if (text == null) throw new FormatException("字面量缺少值。");
            switch (type)
            {
                case CsayHotType.Int: return int.Parse(text, CultureInfo.InvariantCulture);
                case CsayHotType.Float: return float.Parse(text, CultureInfo.InvariantCulture);
                case CsayHotType.Double: return double.Parse(text, CultureInfo.InvariantCulture);
                case CsayHotType.Bool:
                    if (text == "0") return false;
                    if (text == "1") return true;
                    break;
                case CsayHotType.String:
                    if (text.Length <= MaximumTextLength) return text;
                    break;
            }
            throw new FormatException("无效的字面量。");
        }

        private static object Execute(Program program, Function function, object[] arguments, ref int remaining, int depth)
        {
            if (depth >= MaximumCallDepth) throw new InvalidOperationException("函数调用层级过深。");
            var locals = new object[function.locals];
            Array.Copy(arguments, locals, arguments.Length);
            var values = new Stack<object>(function.stackSize);
            var pc = 0;
            while (pc < function.code.Length)
            {
                var instruction = function.code[pc++];
                try
                {
                    if (--remaining < 0) throw new InvalidOperationException("超过单次调用的指令上限。");
                    var arg = instruction.arg;
                    switch (instruction.op)
                    {
                        case "literal": values.Push(instruction.constant); break;
                        case "convert": values.Push(ConvertValue(values.Pop(), (CsayHotType)arg)); break;
                        case "load": values.Push(locals[arg]); break;
                        case "store": locals[arg] = values.Pop(); break;
                        case "pop": values.Pop(); break;
                        case "dup": values.Push(values.Peek()); break;
                        case "jump": pc = arg; break;
                        case "jumpTrue": if ((bool)values.Pop()) pc = arg; break;
                        case "jumpFalse": if (!(bool)values.Pop()) pc = arg; break;
                        case "not": values.Push(!(bool)values.Pop()); break;
                        case "negate":
                            if ((CsayHotType)arg == CsayHotType.Int) values.Push(unchecked(-(int)values.Pop()));
                            else values.Push(ConvertValue(-Number(values.Pop()), (CsayHotType)arg));
                            break;
                        case "binary":
                            var right = values.Pop();
                            values.Push(Binary((CsayHotType)arg, instruction.text, values.Pop(), right));
                            break;
                        case "call":
                            var callee = program.Functions[arg];
                            var inputs = new object[callee.parameters.Length];
                            for (var i = inputs.Length - 1; i >= 0; i--)
                            {
                                inputs[i] = values.Pop();
                                if (!Matches(inputs[i], callee.parameters[i])) throw new InvalidOperationException("调用参数类型无效。");
                            }
                            var returned = Execute(program, callee, inputs, ref remaining, depth + 1);
                            if (callee.returns != CsayHotType.Void) values.Push(returned);
                            break;
                        case "return":
                            var result = function.returns == CsayHotType.Void ? null : values.Pop();
                            if (values.Count != 0 || !Matches(result, function.returns))
                                throw new InvalidOperationException("返回值类型无效。");
                            return result;
                    }
                }
                catch (Exception ex) when (ex is InvalidCastException || ex is NullReferenceException ||
                    ex is InvalidOperationException || ex is ArithmeticException)
                {
                    throw new CsayHotExecutionException($"{function.file}:{instruction.line}:{instruction.col} {function.name}：{ex.Message}", ex);
                }
            }
            var last = function.code.Length == 0 ? null : function.code[function.code.Length - 1];
            throw new CsayHotExecutionException($"{function.file}:{last?.line ?? 1}:{last?.col ?? 1} 函数「{function.name}」未返回。");
        }

        private static double Number(object value)
        {
            if (value is int integer) return integer;
            if (value is float single) return single;
            return (double)value;
        }

        private static string Text(object value)
        {
            if (value is bool boolean) return boolean ? "真" : "假";
            return Convert.ToString(value, CultureInfo.InvariantCulture);
        }

        private static object ConvertValue(object value, CsayHotType type)
        {
            switch (type)
            {
                case CsayHotType.Int: return checked((int)Number(value));
                case CsayHotType.Float: return (float)Number(value);
                case CsayHotType.Double: return Number(value);
                case CsayHotType.String: return Text(value);
                default: return (bool)value;
            }
        }

        private static object Binary(CsayHotType type, string op, object left, object right)
        {
            if (type == CsayHotType.Bool || type == CsayHotType.String)
            {
                if (op != "+") return op == "==" ? Equals(left, right) : !Equals(left, right);
                var aText = Text(left);
                var bText = Text(right);
                if (aText.Length + bText.Length > MaximumTextLength) throw new InvalidOperationException("超出单个文本的长度上限。");
                return aText + bText;
            }
            if (type == CsayHotType.Int)
            {
                var aInt = (int)left;
                var bInt = (int)right;
                switch (op)
                {
                    case "+": return unchecked(aInt + bInt);
                    case "-": return unchecked(aInt - bInt);
                    case "*": return unchecked(aInt * bInt);
                    case "/": return aInt / bInt;
                    case "%": return aInt % bInt;
                }
            }
            var a = type == CsayHotType.Float ? (float)Number(left) : Number(left);
            var b = type == CsayHotType.Float ? (float)Number(right) : Number(right);
            switch (op)
            {
                case "==": return a == b;
                case "!=": return a != b;
                case "<": return a < b;
                case "<=": return a <= b;
                case ">": return a > b;
                case ">=": return a >= b;
                case "+": return ConvertValue(a + b, type);
                case "-": return ConvertValue(a - b, type);
                case "*": return ConvertValue(a * b, type);
                default: return ConvertValue(a / b, type);
            }
        }
    }

    public sealed class CsayHotExecutionException : Exception
    {
        internal CsayHotExecutionException(string message, Exception inner = null) : base(message, inner) { }
    }
}
