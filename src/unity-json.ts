// 作为 C# 源码写入 Unity 共享运行时。保留节点区间，便于返回和替换原始 JSON。
export const UNITY_JSON = String.raw`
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

private sealed class UnityJsonValue
{
    internal int Start, End;
    internal string Text;
    internal Dictionary<string, UnityJsonValue> Fields;
    internal List<UnityJsonValue> Items;
    internal string Raw(string json) => json.Substring(Start, End - Start);
    internal string ValueText(string json) => Text ?? Raw(json);
}

private sealed class UnityJsonReader
{
    private readonly string json;
    private int offset;
    private char Current => offset < json.Length ? json[offset] : '\0';
    internal UnityJsonReader(string json) { this.json = json ?? throw new FormatException(); }

    internal UnityJsonValue Read(bool container)
    {
        var root = Value(0);
        SkipSpace();
        if (offset != json.Length || (container && root.Fields == null && root.Items == null)) throw new FormatException();
        return root;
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

    private UnityJsonValue Value(int depth)
    {
        if (depth > 64) throw new FormatException();
        SkipSpace();
        var value = new UnityJsonValue { Start = offset };
        switch (Current)
        {
            case '"': value.Text = ReadString(); break;
            case '{': value.Fields = ReadObject(depth); break;
            case '[': value.Items = ReadArray(depth); break;
            case 't': Literal("true"); break;
            case 'f': Literal("false"); break;
            case 'n': Literal("null"); break;
            default: ReadNumber(); break;
        }
        value.End = offset;
        return value;
    }

    private Dictionary<string, UnityJsonValue> ReadObject(int depth)
    {
        offset++;
        var dictionary = new Dictionary<string, UnityJsonValue>(StringComparer.Ordinal);
        SkipSpace();
        if (Eat('}')) return dictionary;
        do
        {
            SkipSpace();
            string key = ReadString();
            SkipSpace();
            Require(':');
            dictionary[key] = Value(depth + 1);
            SkipSpace();
        } while (Eat(','));
        Require('}');
        return dictionary;
    }

    private List<UnityJsonValue> ReadArray(int depth)
    {
        offset++;
        var list = new List<UnityJsonValue>();
        SkipSpace();
        if (Eat(']')) return list;
        do
        {
            list.Add(Value(depth + 1));
            SkipSpace();
        } while (Eat(','));
        Require(']');
        return list;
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

    private string ReadString()
    {
        Require('"');
        int start = offset;
        System.Text.StringBuilder decoded = null;
        while (offset < json.Length)
        {
            char ch = json[offset++];
            if (ch == '"') return decoded == null ? json.Substring(start, offset - start - 1) : decoded.ToString();
            if (ch < ' ') throw new FormatException();
            if (ch != '\\')
            {
                decoded?.Append(ch);
                continue;
            }
            if (decoded == null) decoded = new System.Text.StringBuilder().Append(json, start, offset - start - 1);
            if (offset == json.Length) throw new FormatException();
            switch (json[offset++])
            {
                case '"': decoded.Append('"'); break;
                case '\\': decoded.Append('\\'); break;
                case '/': decoded.Append('/'); break;
                case 'b': decoded.Append('\b'); break;
                case 'f': decoded.Append('\f'); break;
                case 'n': decoded.Append('\n'); break;
                case 'r': decoded.Append('\r'); break;
                case 't': decoded.Append('\t'); break;
                case 'u':
                    if (offset + 4 > json.Length || !ushort.TryParse(json.AsSpan(offset, 4),
                        System.Globalization.NumberStyles.AllowHexSpecifier, System.Globalization.CultureInfo.InvariantCulture, out ushort code))
                        throw new FormatException();
                    decoded.Append((char)code);
                    offset += 4;
                    break;
                default: throw new FormatException();
            }
        }
        throw new FormatException();
    }
}

private static UnityJsonValue UnityJsonAt(string json, string path)
{
    var node = new UnityJsonReader(json).Read(true);
    foreach (var token in JSON标记(path))
    {
        if (token is int index)
        {
            if (node.Items == null || index >= node.Items.Count) throw new FormatException();
            node = node.Items[index];
        }
        else if (node.Fields == null || !node.Fields.TryGetValue((string)token, out node)) throw new FormatException();
    }
    return node;
}

public static Dictionary<string, string> JSON解析(string json)
{
    var root = new UnityJsonReader(json).Read(true);
    var result = new Dictionary<string, string>(StringComparer.Ordinal);
    string FieldText(UnityJsonValue value)
    {
        if (value.Text != null) return value.Text;
        var raw = value.Raw(json);
        return raw == "true" ? "真" : raw == "false" ? "假" : raw;
    }
    if (root.Fields != null)
        foreach (var field in root.Fields) result[field.Key] = FieldText(field.Value);
    else
        for (int index = 0; index < root.Items.Count; index++) result["[" + index + "]"] = FieldText(root.Items[index]);
    return result;
}

public static string JSON取值(string json, string path) => UnityJsonAt(json, path).ValueText(json);

public static string JSON设置(string json, string path, string replacement)
{
    var node = UnityJsonAt(json, path);
    var value = new UnityJsonReader(replacement).Read(false);
    return json.Substring(0, node.Start) + value.Raw(replacement) + json.Substring(node.End);
}
`.trim()
