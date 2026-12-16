// Unity 和热重载模块无需引用 System.Text.Json。
export const UNITY_JSON_STRING = String.raw`
public static string JSON字符串(string text)
{
    if (text == null) return "null";
    var result = new System.Text.StringBuilder(text.Length + 2).Append('"');
    foreach (char ch in text)
    {
        switch (ch)
        {
            case '"': result.Append("\\\""); break;
            case '\\': result.Append("\\\\"); break;
            case '\b': result.Append("\\b"); break;
            case '\f': result.Append("\\f"); break;
            case '\n': result.Append("\\n"); break;
            case '\r': result.Append("\\r"); break;
            case '\t': result.Append("\\t"); break;
            default:
                if (ch < ' ' || char.IsSurrogate(ch)) result.Append("\\u").Append(((int)ch).ToString("x4", System.Globalization.CultureInfo.InvariantCulture));
                else result.Append(ch);
                break;
        }
    }
    return result.Append('"').ToString();
}
`.trim()

// 嵌套容器写进同一缓冲区。当前路径只保留祖先，允许不同字段复用同一列表。
export const JSON_WRITER = String.raw`
public interface IJSON对象
{
    void 写字段(ref JSON字段 fields);
}
public struct JSON字段
{
    private readonly System.Text.StringBuilder output;
    private readonly List<object> path;
    private bool written;
    internal JSON字段(System.Text.StringBuilder buffer, List<object> ancestors)
    {
        output = buffer;
        path = ancestors;
        written = false;
    }
    private void 写键(string key)
    {
        if (written) output.Append(',');
        written = true;
        output.Append('"').Append(key).Append("\":");
    }
    public void 添加(string key, int value) { 写键(key); 追加文本(output, value); }
    public void 添加(string key, long value) { 写键(key); 追加文本(output, value); }
    public void 添加(string key, uint value) { 写键(key); 追加文本(output, value); }
    public void 添加(string key, ulong value) { 写键(key); 追加文本(output, value); }
    public void 添加(string key, bool value) { 写键(key); output.Append(value ? "true" : "false"); }
    public void 添加(string key, char value) { 写键(key); output.Append(JSON字符串(value.ToString())); }
    public void 添加(string key, object value) { 写键(key); JSON写入(output, value, path); }
    public void 添加数组(string key, object value) => 添加(key, value ?? Array.Empty<object>());
}
public static string JSON序列化(object value)
{
    if (!(value is IJSON对象) && (value is string || !(value is IEnumerable))) return JSON标量(value);
    var output = new System.Text.StringBuilder();
    JSON写入(output, value, new List<object>());
    return output.ToString();
}
private static string JSON标量(object value)
{
    if (value == null) return "null";
    if (value is string s) return JSON字符串(s);
    if (value is char c) return JSON字符串(c.ToString());
    if (value is bool b) return b ? "true" : "false";
    if (value is Enum e) return Convert.ToInt64(e).ToString(System.Globalization.CultureInfo.InvariantCulture);
    if (value is Csay十进制 dec) return dec.ToString();
    string text = Convert.ToString(value, System.Globalization.CultureInfo.InvariantCulture);
    if (value is byte || value is sbyte || value is short || value is ushort || value is int || value is uint ||
        value is long || value is ulong || value is float || value is double || value is decimal) return text;
    return JSON字符串(text);
}
private static void JSON写入(System.Text.StringBuilder output, object value, List<object> path)
{
    if (value == null) { output.Append("null"); return; }
    if (value is int number) { 追加文本(output, number); return; }
    if (value is long large) { 追加文本(output, large); return; }
    if (value is uint natural) { 追加文本(output, natural); return; }
    if (value is ulong positive) { 追加文本(output, positive); return; }
    if (!(value is IJSON对象) && (value is string || !(value is IEnumerable)))
    {
        output.Append(JSON标量(value));
        return;
    }
    for (int i = 0; i < path.Count; i++)
        if (ReferenceEquals(path[i], value)) throw new InvalidOperationException("JSON 容器存在循环引用");
    if (path.Count >= 64) throw new FormatException("JSON 嵌套超过 64 层");
    path.Add(value);
    bool first = true;
    if (value is IJSON对象 record)
    {
        output.Append('{');
        var fields = new JSON字段(output, path);
        record.写字段(ref fields);
        output.Append('}');
    }
    else if (value is IDictionary dict)
    {
        output.Append('{');
        foreach (DictionaryEntry entry in dict)
        {
            if (!first) output.Append(',');
            first = false;
            string key = entry.Key is bool flag ? (flag ? "真" : "假")
                : Convert.ToString(entry.Key, System.Globalization.CultureInfo.InvariantCulture);
            output.Append(JSON字符串(key)).Append(':');
            JSON写入(output, entry.Value, path);
        }
        output.Append('}');
    }
    else
    {
        output.Append('[');
        if (value is List<int> ints)
        {
            for (int i = 0; i < ints.Count; i++)
            {
                if (i != 0) output.Append(',');
                追加文本(output, ints[i]);
            }
        }
        // CLR 允许在 int[] 与 uint[] 间转换，这里必须按声明的符号写数值。
        else if (value.GetType() == typeof(int[]))
        {
            var array = (int[])value;
            for (int i = 0; i < array.Length; i++)
            {
                if (i != 0) output.Append(',');
                追加文本(output, array[i]);
            }
        }
        else if (value is IList<int?> nullable)
        {
            for (int i = 0; i < nullable.Count; i++)
            {
                if (i != 0) output.Append(',');
                int? item = nullable[i];
                if (item.HasValue) 追加文本(output, item.Value);
                else output.Append("null");
            }
        }
        else foreach (object item in (IEnumerable)value)
        {
            if (!first) output.Append(',');
            first = false;
            JSON写入(output, item, path);
        }
        output.Append(']');
    }
    path.RemoveAt(path.Count - 1);
}
`.trim()

// 终端、Unity 和热重载共享路径解析与原文替换。
export const JSON_READER = String.raw`
private struct JsonReader
{
    private readonly string json;
    private int offset;
    private List<object> path;
    private Dictionary<string, string> fields;
    private int start, end;
    private string decoded;
    private char Current => offset < json.Length ? json[offset] : '\0';
    internal JsonReader(string json) : this() { this.json = json ?? throw new FormatException("JSON 为空"); start = -1; }

    internal List<object> Path()
    {
        var tokens = new List<object>();
        while (offset < json.Length)
        {
            if (tokens.Count >= 64) throw new FormatException();
            if (Eat('['))
            {
                if (Current == '"') tokens.Add(ReadString(true));
                else
                {
                    int begin = offset;
                    Digits();
                    if (!int.TryParse(json.AsSpan(begin, offset - begin), System.Globalization.NumberStyles.None,
                        System.Globalization.CultureInfo.InvariantCulture, out int index)) throw new FormatException();
                    tokens.Add(index);
                }
                Require(']');
            }
            else
            {
                int begin = offset;
                while (offset < json.Length && Current != '.' && Current != '[') offset++;
                if (offset == begin) throw new FormatException();
                tokens.Add(json.Substring(begin, offset - begin));
            }
            if (offset == json.Length) break;
            if (Eat('.')) { if (offset == json.Length) throw new FormatException(); }
            else if (Current != '[') throw new FormatException();
        }
        return tokens;
    }

    internal Dictionary<string, string> Fields()
    {
        fields = new Dictionary<string, string>(StringComparer.Ordinal);
        SkipSpace();
        if (Current != '{' && Current != '[') throw new FormatException();
        Value(0, false, false);
        Finish();
        return fields;
    }

    private void Locate(string key, bool decode)
    {
        path = new JsonReader(key).Path();
        SkipSpace();
        Value(0, true, decode);
        Finish();
        if (start < 0) throw new FormatException("JSON 路径不存在");
    }

    internal string Get(string key, bool decode)
    {
        Locate(key, decode);
        return decoded ?? json.Substring(start, end - start);
    }

    internal string Replace(string key, string replacement)
    {
        Locate(key, false);
        var other = new JsonReader(replacement);
        other.SkipSpace();
        int from = other.offset;
        other.Value(path.Count, false, false);
        int length = other.offset - from;
        other.Finish();
        return string.Create(start + length + (json.Length - end), (json, start, end, replacement, from, length),
            (output, parts) =>
            {
                parts.json.AsSpan(0, parts.start).CopyTo(output);
                parts.replacement.AsSpan(parts.from, parts.length).CopyTo(output.Slice(parts.start));
                parts.json.AsSpan(parts.end).CopyTo(output.Slice(parts.start + parts.length));
            });
    }

    private void Finish()
    {
        SkipSpace();
        if (offset != json.Length) throw new FormatException();
    }

    private void SkipSpace()
    {
        while (Current == ' ' || Current == '\t' || Current == '\r' || Current == '\n') offset++;
    }

    private bool Eat(char expected)
    {
        if (Current != expected) return false;
        offset++;
        return true;
    }

    private void Require(char expected)
    {
        if (!Eat(expected)) throw new FormatException();
    }

    // 扫过整段原文，只解码首层字段、要比较的转义键和命中的字符串。
    private string Value(int depth, bool match, bool decode)
    {
        int begin = offset;
        bool selected = match && depth == path.Count;
        bool collect = fields != null && depth == 1;
        string text = null;
        switch (Current)
        {
            case '"': text = ReadString(collect || (selected && decode)); break;
            case '{': case '[':
                if (depth >= 64) throw new FormatException("JSON 嵌套超过 64 层");
                Container(depth, match && !selected, decode);
                break;
            case 't': Literal("true"); if (collect) text = "真"; break;
            case 'f': Literal("false"); if (collect) text = "假"; break;
            case 'n': Literal("null"); break;
            default: ReadNumber(); break;
        }
        if (selected)
        {
            start = begin;
            end = offset;
            decoded = text;
        }
        return collect ? text ?? json.Substring(begin, offset - begin) : null;
    }

    private void Container(int depth, bool match, bool decode)
    {
        bool obj = json[offset++] == '{';
        char close = obj ? '}' : ']';
        SkipSpace();
        if (Eat(close)) return;
        bool collect = fields != null && depth == 0;
        object token = match ? path[depth] : null;
        string wanted = token as string;
        int index = 0;
        do
        {
            SkipSpace();
            string key = null;
            bool hit;
            if (obj)
            {
                key = ReadString(collect, wanted);
                hit = wanted != null && key == wanted;
                SkipSpace();
                Require(':');
                SkipSpace();
            }
            else
            {
                hit = token is int target && index == target;
                if (collect) key = "[" + index + "]";
                index++;
            }
            // 同名键以后一个为准，即使后一个对象不再包含余下路径。
            if (hit) start = -1;
            string field = Value(depth + 1, hit, decode);
            if (collect) fields[key] = field;
            SkipSpace();
        } while (Eat(','));
        Require(close);
    }

    private void Literal(string token)
    {
        if (offset + token.Length > json.Length || string.CompareOrdinal(json, offset, token, 0, token.Length) != 0)
            throw new FormatException();
        offset += token.Length;
    }

    private void ReadNumber()
    {
        Eat('-');
        if (!Eat('0')) Digits();
        if (Eat('.')) Digits();
        if (Eat('e') || Eat('E'))
        {
            if (!Eat('+')) Eat('-');
            Digits();
        }
    }

    private void Digits()
    {
        int start = offset;
        while (Current >= '0' && Current <= '9') offset++;
        if (offset == start) throw new FormatException();
    }

    private char UnicodeUnit()
    {
        if (json.Length - offset < 4) throw new FormatException();
        int code = 0;
        for (int i = 0; i < 4; i++)
        {
            char digit = json[offset++];
            int value = digit - '0';
            if (value < 0 || value > 9)
            {
                value = (digit | 32) - 'a';
                if (value < 0 || value > 5) throw new FormatException();
                value += 10;
            }
            code = (code << 4) | value;
        }
        return (char)code;
    }

    private string ReadString(bool keep, string wanted = null)
    {
        Require('"');
        int begin = offset, compared = 0;
        System.Text.StringBuilder result = null;
        while (offset < json.Length)
        {
            char ch = json[offset++];
            if (ch < ' ') throw new FormatException();
            if (ch != '"' && ch != '\\')
            {
                if (char.IsSurrogate(ch))
                {
                    if (!char.IsSurrogatePair(ch, Current)) throw new FormatException();
                    offset++;
                }
                continue;
            }

            int length = offset - begin - 1;
            if (wanted != null)
            {
                if (length > wanted.Length - compared ||
                    string.CompareOrdinal(json, begin, wanted, compared, length) != 0) wanted = null;
                else compared += length;
            }
            if (ch == '"')
            {
                if (keep) return result == null ? json.Substring(begin, length) : result.Append(json, begin, length).ToString();
                return wanted != null && compared == wanted.Length ? wanted : null;
            }

            if (keep)
            {
                if (result == null) result = new System.Text.StringBuilder();
                result.Append(json, begin, length);
            }
            if (offset == json.Length) throw new FormatException();
            char code = json[offset++];
            switch (code)
            {
                case '"': case '\\': case '/': break;
                case 'b': code = '\b'; break;
                case 'f': code = '\f'; break;
                case 'n': code = '\n'; break;
                case 'r': code = '\r'; break;
                case 't': code = '\t'; break;
                case 'u': code = UnicodeUnit(); break;
                default: throw new FormatException();
            }
            if (char.IsLowSurrogate(code)) throw new FormatException();
            result?.Append(code);
            if (wanted != null && (compared == wanted.Length || wanted[compared++] != code)) wanted = null;
            if (char.IsHighSurrogate(code))
            {
                Require('\\');
                Require('u');
                char low = UnicodeUnit();
                if (!char.IsLowSurrogate(low)) throw new FormatException();
                result?.Append(low);
                if (wanted != null && (compared == wanted.Length || wanted[compared++] != low)) wanted = null;
            }
            begin = offset;
        }
        throw new FormatException();
    }
}

public static Dictionary<string, string> JSON解析(string json) => new JsonReader(json).Fields();
public static string JSON取值(string json, string path) => new JsonReader(json).Get(path, true);
public static string JSON取原文(string json, string path) => new JsonReader(json).Get(path, false);
public static string JSON设置(string json, string path, string value) => new JsonReader(json).Replace(path, value);
`.trim()
