export const RUNTIME_JSON_C = String.raw`
/* ---------------- JSON：解析成一层 键 -> 文本 表 ----------------
   对象按键展开；数组键为 [0]、[1]；嵌套对象/数组保留原始 JSON 文本。
   字符串解码转义；数字保留字面量；true/false 转成 真/假；null 保留 null。 */
static const char* csay_json_p;
static const char* csay_json_end;

static void csay_json_fail(void) {
    csay_throw_error(csay_error(csay_lit("JSON 格式错误"), CSAY_ERR_FORMAT));
}

static void csay_json_ws(void) {
    while (csay_json_p < csay_json_end &&
           (*csay_json_p == ' ' || *csay_json_p == '\n' ||
            *csay_json_p == '\r' || *csay_json_p == '\t')) {
        csay_json_p++;
    }
}

static CsayStr csay_json_span(const char* a, const char* b) {
    int64_t n = (int64_t)(b - a);
    char* q = (char*)csay_alloc(n + 1);
    memcpy(q, a, (size_t)n);
    q[n] = 0;
    return csay_str(q, n);
}

static int csay_json_hex(char c) {
    if (c >= '0' && c <= '9') return c - '0';
    if (c >= 'a' && c <= 'f') return c - 'a' + 10;
    if (c >= 'A' && c <= 'F') return c - 'A' + 10;
    return -1;
}

static const char* csay_json_plain_end(const char* start) {
    const char* end = start;
    while (end < csay_json_end && *end != '"' && *end != '\\' && (unsigned char)*end >= 0x20) end++;
    return end;
}

static CsayStr csay_json_read_string(int keep) {
    if (csay_json_p >= csay_json_end || *csay_json_p != '"') {
        csay_json_fail();
        return csay_lit("");
    }
    const char* start = ++csay_json_p;
    const char* plain = csay_json_plain_end(start);
    if (plain < csay_json_end && *plain == '"') {
        csay_json_p = plain + 1;
        return keep ? csay_json_span(start, plain) : csay_lit("");
    }
    char* buf = NULL;
    int64_t n = plain - start;
    if (keep && plain < csay_json_end && *plain == '\\') {
        /* 转义解码后的 UTF-8 最多与当前字符串的原始字节数相同。 */
        const char* close = plain;
        while (close < csay_json_end && *close != '"') {
            if (*close == '\\' && csay_json_end - close >= 2) close++;
            close++;
        }
        if (close >= csay_json_end) { csay_json_fail(); return csay_lit(""); }
        buf = (char*)csay_alloc(close - start + 1);
        memcpy(buf, start, (size_t)n);
    }
    csay_json_p = plain;
    while (csay_json_p < csay_json_end) {
        unsigned char c = (unsigned char)*csay_json_p++;
        if (c == '"') {
            if (!keep) return csay_lit("");
            buf[n] = 0;
            return csay_str(buf, n);
        }
        if (c == '\\') {
            if (csay_json_p >= csay_json_end) { csay_json_fail(); return csay_lit(""); }
            char esc = *csay_json_p++;
            if (esc == 'u') {
                unsigned cp = 0;
                for (int k = 0; k < 4; k++) {
                    if (csay_json_p >= csay_json_end) { csay_json_fail(); return csay_lit(""); }
                    int h = csay_json_hex(*csay_json_p++);
                    if (h < 0) { csay_json_fail(); return csay_lit(""); }
                    cp = cp * 16 + (unsigned)h;
                }
                if (cp >= 0xD800 && cp <= 0xDBFF &&
                    csay_json_end - csay_json_p >= 6 &&
                    csay_json_p[0] == '\\' && csay_json_p[1] == 'u') {
                    unsigned lo = 0;
                    csay_json_p += 2;
                    for (int k = 0; k < 4; k++) {
                        int h = csay_json_hex(*csay_json_p++);
                        if (h < 0) { csay_json_fail(); return csay_lit(""); }
                        lo = lo * 16 + (unsigned)h;
                    }
                    if (lo >= 0xDC00 && lo <= 0xDFFF) {
                        cp = 0x10000 + ((cp - 0xD800) << 10) + (lo - 0xDC00);
                    } else {
                        csay_json_fail();
                        return csay_lit("");
                    }
                }
                if (keep) n += csay_encode_utf8(buf + n, cp);
                continue;
            }
            if (esc == 'b') c = '\b';
            else if (esc == 'f') c = '\f';
            else if (esc == 'n') c = '\n';
            else if (esc == 'r') c = '\r';
            else if (esc == 't') c = '\t';
            else if (esc == '"' || esc == '\\' || esc == '/') c = (unsigned char)esc;
            else {
                csay_json_fail();
                return csay_lit("");
            }
        } else {
            if (c < 0x20) { csay_json_fail(); return csay_lit(""); }
        }
        if (keep) buf[n++] = (char)c;
    }
    csay_json_fail();
    return csay_lit("");
}

static CsayStr csay_json_string(void) {
    return csay_json_read_string(1);
}

static void csay_json_skip_value(void);

static CsayStr csay_json_read_scalar(int keep) {
    if (csay_json_p >= csay_json_end) { csay_json_fail(); return csay_lit(""); }
    char c = *csay_json_p;
    if (c == '"') return csay_json_read_string(keep);
    if (c == 't' && csay_json_end - csay_json_p >= 4 &&
        memcmp(csay_json_p, "true", 4) == 0) {
        csay_json_p += 4;
        return csay_str_of_bool(1);
    }
    if (c == 'f' && csay_json_end - csay_json_p >= 5 &&
        memcmp(csay_json_p, "false", 5) == 0) {
        csay_json_p += 5;
        return csay_str_of_bool(0);
    }
    if (c == 'n' && csay_json_end - csay_json_p >= 4 &&
        memcmp(csay_json_p, "null", 4) == 0) {
        csay_json_p += 4;
        return csay_lit("null");
    }
    const char* start = csay_json_p;
    if (c == '-') csay_json_p++;
    const char* whole = csay_json_p;
    if (csay_json_p < csay_json_end && *csay_json_p == '0') {
        csay_json_p++;
    } else {
        while (csay_json_p < csay_json_end &&
               *csay_json_p >= '0' && *csay_json_p <= '9') csay_json_p++;
    }
    if (csay_json_p == whole) { csay_json_fail(); return csay_lit(""); }
    if (csay_json_p < csay_json_end && *csay_json_p == '.') {
        csay_json_p++;
        int frac = 0;
        while (csay_json_p < csay_json_end &&
               *csay_json_p >= '0' && *csay_json_p <= '9') {
            csay_json_p++;
            frac++;
        }
        if (frac == 0) { csay_json_fail(); return csay_lit(""); }
    }
    if (csay_json_p < csay_json_end &&
        (*csay_json_p == 'e' || *csay_json_p == 'E')) {
        csay_json_p++;
        if (csay_json_p < csay_json_end &&
            (*csay_json_p == '+' || *csay_json_p == '-')) csay_json_p++;
        int exp = 0;
        while (csay_json_p < csay_json_end &&
               *csay_json_p >= '0' && *csay_json_p <= '9') {
            csay_json_p++;
            exp++;
        }
        if (exp == 0) { csay_json_fail(); return csay_lit(""); }
    }
    if (csay_json_p == start) { csay_json_fail(); return csay_lit(""); }
    return keep ? csay_json_span(start, csay_json_p) : csay_lit("");
}

static CsayStr csay_json_scalar(void) {
    return csay_json_read_scalar(1);
}

static void csay_json_skip_value(void) {
    csay_json_ws();
    if (csay_json_p >= csay_json_end) { csay_json_fail(); return; }
    char c = *csay_json_p;
    if (c == '{' || c == '[') {
        char open = c;
        char close = c == '{' ? '}' : ']';
        csay_json_p++;
        csay_json_ws();
        if (csay_json_p < csay_json_end && *csay_json_p == close) {
            csay_json_p++;
            return;
        }
        for (;;) {
            csay_json_ws();
            if (open == '{') {
                csay_json_read_string(0);
                csay_json_ws();
                if (csay_json_p >= csay_json_end || *csay_json_p != ':') { csay_json_fail(); return; }
                csay_json_p++;
            }
            csay_json_skip_value();
            csay_json_ws();
            if (csay_json_p < csay_json_end && *csay_json_p == ',') {
                csay_json_p++;
                continue;
            }
            if (csay_json_p < csay_json_end && *csay_json_p == close) {
                csay_json_p++;
                return;
            }
            csay_json_fail();
            return;
        }
    }
    csay_json_read_scalar(0);
}

static void csay_json_parse_object(CsayMap* m) {
    csay_json_p++;
    csay_json_ws();
    if (csay_json_p < csay_json_end && *csay_json_p == '}') { csay_json_p++; return; }
    for (;;) {
        CsayStr k = csay_json_string();
        csay_json_ws();
        if (csay_json_p >= csay_json_end || *csay_json_p != ':') { csay_json_fail(); return; }
        csay_json_p++;
        csay_json_ws();
        const char* start = csay_json_p;
        CsayStr v;
        if (csay_json_p < csay_json_end &&
            (*csay_json_p == '{' || *csay_json_p == '[')) {
            csay_json_skip_value();
            v = csay_json_span(start, csay_json_p);
        } else {
            v = csay_json_scalar();
        }
        csay_map_set(m, &k, &v);
        csay_json_ws();
        if (csay_json_p < csay_json_end && *csay_json_p == ',') {
            csay_json_p++;
            csay_json_ws();
            continue;
        }
        if (csay_json_p < csay_json_end && *csay_json_p == '}') {
            csay_json_p++;
            return;
        }
        csay_json_fail();
        return;
    }
}

static void csay_json_parse_array(CsayMap* m) {
    csay_json_p++;
    csay_json_ws();
    if (csay_json_p < csay_json_end && *csay_json_p == ']') { csay_json_p++; return; }
    int64_t index = 0;
    for (;;) {
        char kb[32];
        int kn = snprintf(kb, sizeof kb, "[%lld]", (long long)index);
        CsayStr k = csay_json_span(kb, kb + kn);
        csay_json_ws();
        const char* start = csay_json_p;
        CsayStr v;
        if (csay_json_p < csay_json_end &&
            (*csay_json_p == '{' || *csay_json_p == '[')) {
            csay_json_skip_value();
            v = csay_json_span(start, csay_json_p);
        } else {
            v = csay_json_scalar();
        }
        csay_map_set(m, &k, &v);
        index++;
        csay_json_ws();
        if (csay_json_p < csay_json_end && *csay_json_p == ',') {
            csay_json_p++;
            continue;
        }
        if (csay_json_p < csay_json_end && *csay_json_p == ']') {
            csay_json_p++;
            return;
        }
        csay_json_fail();
        return;
    }
}

static CsayMap* csay_json_parse(CsayStr s) {
    csay_json_p = s.p;
    csay_json_end = s.p + s.n;
    csay_json_ws();
    CsayMap* m = csay_map_new((int64_t)sizeof(CsayStr), (int64_t)sizeof(CsayStr),
                              csay_hash_str, csay_eq_str);
    if (csay_json_p < csay_json_end && *csay_json_p == '{') {
        csay_json_parse_object(m);
    } else if (csay_json_p < csay_json_end && *csay_json_p == '[') {
        csay_json_parse_array(m);
    } else {
        csay_json_fail();
    }
    csay_json_ws();
    if (csay_json_p != csay_json_end) csay_json_fail();
    return m;
}

static void csay_json_path_fail(void) {
    csay_throw_error(csay_error(csay_lit("JSON 路径不存在"), CSAY_ERR_FORMAT));
}

/* 解析路径的一段。at 指向段首，返回时指向下一段，或 path.n。 */
static void csay_json_path_next(CsayStr path, int64_t* at, CsayStr* key, int* is_index, int64_t* index) {
    int64_t i = *at;
    if (i >= path.n) csay_json_path_fail();
    if (path.p[i] == '[') {
        i++;
        if (i >= path.n || path.p[i] < '0' || path.p[i] > '9') {
            csay_json_path_fail();
            return;
        }
        int64_t n = 0;
        while (i < path.n && path.p[i] >= '0' && path.p[i] <= '9') {
            n = n * 10 + (path.p[i] - '0');
            if (n > 1000000000) { csay_json_path_fail(); return; }
            i++;
        }
        if (i >= path.n || path.p[i] != ']') {
            csay_json_path_fail();
            return;
        }
        i++;
        *is_index = 1;
        *index = n;
        *key = csay_lit("");
    } else {
        int64_t start = i;
        while (i < path.n && path.p[i] != '.' && path.p[i] != '[') i++;
        if (i == start) {
            csay_json_path_fail();
            return;
        }
        *key = csay_str(path.p + start, i - start);
        *is_index = 0;
        *index = 0;
    }
    if (i < path.n) {
        if (path.p[i] == '.') {
            i++;
            if (i >= path.n) { csay_json_path_fail(); return; }
        } else if (path.p[i] != '[') {
            csay_json_path_fail();
            return;
        }
    }
    *at = i;
}

static int csay_json_key_matches(CsayStr key) {
    if (csay_json_p < csay_json_end && *csay_json_p == '"') {
        const char* start = csay_json_p + 1;
        const char* end = csay_json_plain_end(start);
        if (end < csay_json_end && *end == '"') {
            csay_json_p = end + 1;
            return csay_str_eq(csay_str(start, end - start), key);
        }
    }
    return csay_str_eq(csay_json_string(), key);
}

/* 读取路径时校验整层并保留最后一个匹配；设置路径时使用第一个匹配。 */
static int csay_json_find_value(CsayStr s, CsayStr key, int is_index, int64_t index, int read_all,
                                const char** vstart, const char** vend) {
    csay_json_p = s.p;
    csay_json_end = s.p + s.n;
    csay_json_ws();
    char open = csay_json_p < csay_json_end ? *csay_json_p : 0;
    if (open != '{' && open != '[') {
        if (read_all) csay_json_fail();
        return 0;
    }
    if (!read_all && open != (is_index ? '[' : '{')) return 0;
    char close = open == '[' ? ']' : '}';
    int found = 0;
    int64_t ordinal = 0;
    csay_json_p++;
    csay_json_ws();
    if (csay_json_p >= csay_json_end || *csay_json_p != close) {
        for (;;) {
            int match;
            if (open == '{') {
                match = csay_json_key_matches(key);
                csay_json_ws();
                if (csay_json_p >= csay_json_end || *csay_json_p != ':') {
                    csay_json_fail();
                    return 0;
                }
                csay_json_p++;
                csay_json_ws();
            } else {
                match = is_index && index == ordinal++;
            }
            const char* a = csay_json_p;
            csay_json_skip_value();
            if (match) {
                *vstart = a;
                *vend = csay_json_p;
                if (!read_all) return 1;
                found = 1;
            }
            csay_json_ws();
            if (csay_json_p < csay_json_end && *csay_json_p == close) break;
            if (csay_json_p >= csay_json_end || *csay_json_p != ',') {
                csay_json_fail();
                return 0;
            }
            csay_json_p++;
            csay_json_ws();
        }
    }
    if (read_all) {
        csay_json_p++;
        csay_json_ws();
        if (csay_json_p != csay_json_end) csay_json_fail();
    }
    return found;
}

/* 路径里的 [0] 也可以是对象键；数组下标要求与表解析生成的键拼写一致。 */
static int64_t csay_json_read_index(CsayStr key) {
    if (key.n > 3 && key.p[1] == '0') return -1;
    int64_t index = 0;
    for (int64_t i = 1; i < key.n - 1; i++) {
        int digit = key.p[i] - '0';
        if (index > (INT64_MAX - digit) / 10) return -1;
        index = index * 10 + digit;
    }
    return index;
}

/* 按 a.b[0].c 读取嵌套值，内部沿原文范围下降，只复制最终返回的文本。 */
static CsayStr csay_json_get(CsayStr s, CsayStr path) {
    CsayStr cur = s;
    int64_t at = 0;
    while (at < path.n) {
        int64_t first = at;
        int is_index = path.p[at] == '[';
        if (is_index) {
            int64_t digits = ++at;
            while (at < path.n && path.p[at] >= '0' && path.p[at] <= '9') at++;
            if (at == digits || at >= path.n || path.p[at] != ']') {
                csay_json_path_fail();
                return csay_lit("");
            }
            at++;
        } else {
            while (at < path.n && path.p[at] != '.' && path.p[at] != '[') at++;
            if (at == first) {
                csay_json_path_fail();
                return csay_lit("");
            }
        }
        CsayStr key = csay_str(path.p + first, at - first);
        int64_t index = is_index ? csay_json_read_index(key) : -1;
        const char* start;
        const char* end;
        if (!csay_json_find_value(cur, key, is_index, index, 1, &start, &end)) {
            csay_json_path_fail();
            return csay_lit("");
        }
        if (at < path.n) {
            if (path.p[at] == '.') {
                at++;
                if (at >= path.n) { csay_json_path_fail(); return csay_lit(""); }
            } else if (path.p[at] != '[') {
                csay_json_path_fail();
                return csay_lit("");
            }
        }
        if (*start == '"' || (at == path.n && *start != '{' && *start != '[')) {
            // 允许继续沿解码后仍是 JSON 的字符串查找。
            csay_json_p = start;
            csay_json_end = end;
            cur = csay_json_scalar();
        } else if (at == path.n) {
            return csay_json_span(start, end);
        } else {
            cur = csay_str(start, end - start);
        }
    }
    return cur;
}

static CsayStr csay_json_splice(CsayStr s, const char* a, const char* b, CsayStr value) {
    int64_t pre = (int64_t)(a - s.p);
    int64_t post = (int64_t)((s.p + s.n) - b);
    int64_t n = pre + value.n + post;
    char* q = (char*)csay_alloc(n + 1);
    memcpy(q, s.p, (size_t)pre);
    memcpy(q + pre, value.p, (size_t)value.n);
    memcpy(q + pre + value.n, b, (size_t)post);
    q[n] = 0;
    return csay_str(q, n);
}

static void csay_json_validate_value(CsayStr value, int container) {
    csay_json_p = value.p;
    csay_json_end = value.p + value.n;
    csay_json_ws();
    if (container && (csay_json_p == csay_json_end || (*csay_json_p != '[' && *csay_json_p != '{'))) {
        csay_json_fail();
        return;
    }
    csay_json_skip_value();
    csay_json_ws();
    if (csay_json_p != csay_json_end) csay_json_fail();
}

/* 替换路径上的值；新值必须是合法 JSON 文本，例如 文本 要带引号。 */
static CsayStr csay_json_set(CsayStr s, CsayStr path, CsayStr value) {
    csay_json_validate_value(value, 0);
    if (path.n == 0) return value;
    csay_json_validate_value(s, 1);
    int64_t at = 0;
    CsayStr cur = s;
    const char* a = NULL;
    const char* b = NULL;
    while (at < path.n) {
        CsayStr key;
        int is_index = 0;
        int64_t index = 0;
        csay_json_path_next(path, &at, &key, &is_index, &index);
        if (!csay_json_find_value(cur, key, is_index, index, 0, &a, &b)) {
            csay_json_path_fail();
            return csay_lit("");
        }
        cur = csay_str(a, b - a);
    }
    return csay_json_splice(s, a, b, value);
}

/* 条目遍历：每个 键×值 组合一份结构和一个遍历函数 */

typedef struct { CsayStr key; CsayInt val; } CsayEntry_文本_整数;
typedef struct { CsayStr key; CsayFloat32 val; } CsayEntry_文本_浮点数;
typedef struct { CsayStr key; CsayFloat val; } CsayEntry_文本_长小数;
typedef struct { CsayStr key; CsayStr val; } CsayEntry_文本_文本;
typedef struct { CsayStr key; CsayBool val; } CsayEntry_文本_真假;
typedef struct { CsayInt key; CsayInt val; } CsayEntry_整数_整数;
typedef struct { CsayInt key; CsayFloat32 val; } CsayEntry_整数_浮点数;
typedef struct { CsayInt key; CsayFloat val; } CsayEntry_整数_长小数;
typedef struct { CsayInt key; CsayStr val; } CsayEntry_整数_文本;
typedef struct { CsayInt key; CsayBool val; } CsayEntry_整数_真假;
typedef struct { CsayBool key; CsayInt val; } CsayEntry_真假_整数;
typedef struct { CsayBool key; CsayFloat32 val; } CsayEntry_真假_浮点数;
typedef struct { CsayBool key; CsayFloat val; } CsayEntry_真假_长小数;
typedef struct { CsayBool key; CsayStr val; } CsayEntry_真假_文本;
typedef struct { CsayBool key; CsayBool val; } CsayEntry_真假_真假;

static CsayList* csay_map_entries_文本_整数(CsayMap* m) {
    CsayList* l = csay_list_new((int64_t)sizeof(CsayEntry_文本_整数));
    for (int64_t i = 0; i < m->cap; i++) {
        if (!m->used[i]) continue;
        CsayEntry_文本_整数 e;
        memcpy(&e.key, m->keys + i * m->keySize, sizeof(CsayStr));
        memcpy(&e.val, m->vals + i * m->valSize, sizeof(CsayInt));
        csay_list_add(l, &e);
    }
    return l;
}

static CsayList* csay_map_entries_文本_浮点数(CsayMap* m) {
    CsayList* l = csay_list_new((int64_t)sizeof(CsayEntry_文本_浮点数));
    for (int64_t i = 0; i < m->cap; i++) {
        if (!m->used[i]) continue;
        CsayEntry_文本_浮点数 e;
        memcpy(&e.key, m->keys + i * m->keySize, sizeof(CsayStr));
        memcpy(&e.val, m->vals + i * m->valSize, sizeof(CsayFloat32));
        csay_list_add(l, &e);
    }
    return l;
}

static CsayList* csay_map_entries_文本_长小数(CsayMap* m) {
    CsayList* l = csay_list_new((int64_t)sizeof(CsayEntry_文本_长小数));
    for (int64_t i = 0; i < m->cap; i++) {
        if (!m->used[i]) continue;
        CsayEntry_文本_长小数 e;
        memcpy(&e.key, m->keys + i * m->keySize, sizeof(CsayStr));
        memcpy(&e.val, m->vals + i * m->valSize, sizeof(CsayFloat));
        csay_list_add(l, &e);
    }
    return l;
}

static CsayList* csay_map_entries_文本_文本(CsayMap* m) {
    CsayList* l = csay_list_new((int64_t)sizeof(CsayEntry_文本_文本));
    for (int64_t i = 0; i < m->cap; i++) {
        if (!m->used[i]) continue;
        CsayEntry_文本_文本 e;
        memcpy(&e.key, m->keys + i * m->keySize, sizeof(CsayStr));
        memcpy(&e.val, m->vals + i * m->valSize, sizeof(CsayStr));
        csay_list_add(l, &e);
    }
    return l;
}

static CsayList* csay_map_entries_文本_真假(CsayMap* m) {
    CsayList* l = csay_list_new((int64_t)sizeof(CsayEntry_文本_真假));
    for (int64_t i = 0; i < m->cap; i++) {
        if (!m->used[i]) continue;
        CsayEntry_文本_真假 e;
        memcpy(&e.key, m->keys + i * m->keySize, sizeof(CsayStr));
        memcpy(&e.val, m->vals + i * m->valSize, sizeof(CsayBool));
        csay_list_add(l, &e);
    }
    return l;
}

static CsayList* csay_map_entries_整数_整数(CsayMap* m) {
    CsayList* l = csay_list_new((int64_t)sizeof(CsayEntry_整数_整数));
    for (int64_t i = 0; i < m->cap; i++) {
        if (!m->used[i]) continue;
        CsayEntry_整数_整数 e;
        memcpy(&e.key, m->keys + i * m->keySize, sizeof(CsayInt));
        memcpy(&e.val, m->vals + i * m->valSize, sizeof(CsayInt));
        csay_list_add(l, &e);
    }
    return l;
}

static CsayList* csay_map_entries_整数_浮点数(CsayMap* m) {
    CsayList* l = csay_list_new((int64_t)sizeof(CsayEntry_整数_浮点数));
    for (int64_t i = 0; i < m->cap; i++) {
        if (!m->used[i]) continue;
        CsayEntry_整数_浮点数 e;
        memcpy(&e.key, m->keys + i * m->keySize, sizeof(CsayInt));
        memcpy(&e.val, m->vals + i * m->valSize, sizeof(CsayFloat32));
        csay_list_add(l, &e);
    }
    return l;
}

static CsayList* csay_map_entries_整数_长小数(CsayMap* m) {
    CsayList* l = csay_list_new((int64_t)sizeof(CsayEntry_整数_长小数));
    for (int64_t i = 0; i < m->cap; i++) {
        if (!m->used[i]) continue;
        CsayEntry_整数_长小数 e;
        memcpy(&e.key, m->keys + i * m->keySize, sizeof(CsayInt));
        memcpy(&e.val, m->vals + i * m->valSize, sizeof(CsayFloat));
        csay_list_add(l, &e);
    }
    return l;
}

static CsayList* csay_map_entries_整数_文本(CsayMap* m) {
    CsayList* l = csay_list_new((int64_t)sizeof(CsayEntry_整数_文本));
    for (int64_t i = 0; i < m->cap; i++) {
        if (!m->used[i]) continue;
        CsayEntry_整数_文本 e;
        memcpy(&e.key, m->keys + i * m->keySize, sizeof(CsayInt));
        memcpy(&e.val, m->vals + i * m->valSize, sizeof(CsayStr));
        csay_list_add(l, &e);
    }
    return l;
}

static CsayList* csay_map_entries_整数_真假(CsayMap* m) {
    CsayList* l = csay_list_new((int64_t)sizeof(CsayEntry_整数_真假));
    for (int64_t i = 0; i < m->cap; i++) {
        if (!m->used[i]) continue;
        CsayEntry_整数_真假 e;
        memcpy(&e.key, m->keys + i * m->keySize, sizeof(CsayInt));
        memcpy(&e.val, m->vals + i * m->valSize, sizeof(CsayBool));
        csay_list_add(l, &e);
    }
    return l;
}

static CsayList* csay_map_entries_真假_整数(CsayMap* m) {
    CsayList* l = csay_list_new((int64_t)sizeof(CsayEntry_真假_整数));
    for (int64_t i = 0; i < m->cap; i++) {
        if (!m->used[i]) continue;
        CsayEntry_真假_整数 e;
        memcpy(&e.key, m->keys + i * m->keySize, sizeof(CsayBool));
        memcpy(&e.val, m->vals + i * m->valSize, sizeof(CsayInt));
        csay_list_add(l, &e);
    }
    return l;
}

static CsayList* csay_map_entries_真假_浮点数(CsayMap* m) {
    CsayList* l = csay_list_new((int64_t)sizeof(CsayEntry_真假_浮点数));
    for (int64_t i = 0; i < m->cap; i++) {
        if (!m->used[i]) continue;
        CsayEntry_真假_浮点数 e;
        memcpy(&e.key, m->keys + i * m->keySize, sizeof(CsayBool));
        memcpy(&e.val, m->vals + i * m->valSize, sizeof(CsayFloat32));
        csay_list_add(l, &e);
    }
    return l;
}

static CsayList* csay_map_entries_真假_长小数(CsayMap* m) {
    CsayList* l = csay_list_new((int64_t)sizeof(CsayEntry_真假_长小数));
    for (int64_t i = 0; i < m->cap; i++) {
        if (!m->used[i]) continue;
        CsayEntry_真假_长小数 e;
        memcpy(&e.key, m->keys + i * m->keySize, sizeof(CsayBool));
        memcpy(&e.val, m->vals + i * m->valSize, sizeof(CsayFloat));
        csay_list_add(l, &e);
    }
    return l;
}

static CsayList* csay_map_entries_真假_文本(CsayMap* m) {
    CsayList* l = csay_list_new((int64_t)sizeof(CsayEntry_真假_文本));
    for (int64_t i = 0; i < m->cap; i++) {
        if (!m->used[i]) continue;
        CsayEntry_真假_文本 e;
        memcpy(&e.key, m->keys + i * m->keySize, sizeof(CsayBool));
        memcpy(&e.val, m->vals + i * m->valSize, sizeof(CsayStr));
        csay_list_add(l, &e);
    }
    return l;
}

static CsayList* csay_map_entries_真假_真假(CsayMap* m) {
    CsayList* l = csay_list_new((int64_t)sizeof(CsayEntry_真假_真假));
    for (int64_t i = 0; i < m->cap; i++) {
        if (!m->used[i]) continue;
        CsayEntry_真假_真假 e;
        memcpy(&e.key, m->keys + i * m->keySize, sizeof(CsayBool));
        memcpy(&e.val, m->vals + i * m->valSize, sizeof(CsayBool));
        csay_list_add(l, &e);
    }
    return l;
}

/* 同一输出缓冲区由整个值共享，容量不足时才扩大。 */
typedef struct { char* data; int64_t len; int64_t cap; } CsayJsonWriter;

static void csay_json_write(CsayJsonWriter* out, const char* data, int64_t n) {
    if (n == 0) return;
    if (n > INT64_MAX - out->len - 8) { csay_json_fail(); return; }
    int64_t need = out->len + n;
    if (need > out->cap) {
        int64_t cap = out->cap == 0 ? 64 : out->cap;
        while (cap < need) {
            if (cap > (INT64_MAX - 8) / 2) { cap = need; break; }
            cap *= 2;
        }
        char* next = (char*)csay_alloc(cap);
        if (out->len > 0) memcpy(next, out->data, (size_t)out->len);
        out->data = next;
        out->cap = cap;
    }
    memcpy(out->data + out->len, data, (size_t)n);
    out->len = need;
}

static CsayStr csay_json_finish(CsayJsonWriter* out) {
    csay_json_write(out, "", 1);
    return csay_str(out->data, out->len - 1);
}

static void csay_json_write_text(CsayJsonWriter* out, CsayStr text) {
    const char* hex = "0123456789abcdef";
    csay_json_write(out, "\"", 1);
    int64_t start = 0;
    for (int64_t i = 0; i < text.n; i++) {
        unsigned char ch = (unsigned char)text.p[i];
        if (ch >= 0x20 && ch != '"' && ch != '\\') continue;
        csay_json_write(out, text.p + start, i - start);
        if (ch == '"' || ch == '\\') {
            char escaped[2] = {'\\', (char)ch};
            csay_json_write(out, escaped, 2);
        } else if (ch == '\n' || ch == '\r' || ch == '\t') {
            char escaped[2] = {'\\', ch == '\n' ? 'n' : ch == '\r' ? 'r' : 't'};
            csay_json_write(out, escaped, 2);
        } else {
            char escaped[6] = {'\\', 'u', '0', '0', hex[ch >> 4], hex[ch & 15]};
            csay_json_write(out, escaped, 6);
        }
        start = i + 1;
    }
    if (start < text.n) csay_json_write(out, text.p + start, text.n - start);
    csay_json_write(out, "\"", 1);
}

static CsayStr csay_json_text(CsayStr text) {
    int64_t cap = text.n + 3;
    CsayJsonWriter out = {(char*)csay_alloc(cap), 0, cap};
    csay_json_write_text(&out, text);
    return csay_json_finish(&out);
}

static CsayStr csay_json_bool(CsayBool v) {
    return v ? csay_lit("true") : csay_lit("false");
}

/* s/i/f/d/b/c 基本类型，l 列表，m 表（后跟键类型），
   a 裸数组，A 带长度头的数组；容器的剩余描述符表示其元素类型。 */
static void csay_json_write_value(CsayJsonWriter* out, const void* v, int64_t n, int64_t elem, const char* d);

static void csay_json_write_array(CsayJsonWriter* out, const void* data, int64_t len, int64_t elem, const char* desc) {
    csay_json_write(out, "[", 1);
    for (int64_t i = 0; i < len; i++) {
        if (i > 0) csay_json_write(out, ",", 1);
        csay_json_write_value(out, (const char*)data + i * elem, 0, 0, desc);
    }
    csay_json_write(out, "]", 1);
}

static void csay_json_write_map(CsayJsonWriter* out, CsayMap* m, char key_kind, const char* desc) {
    csay_json_write(out, "{", 1);
    int first = 1;
    for (int64_t i = 0; i < m->cap; i++) {
        if (!m->used[i]) continue;
        if (!first) csay_json_write(out, ",", 1);
        first = 0;
        const void* key = m->keys + i * m->keySize;
        if (key_kind == 's') csay_json_write_text(out, *(const CsayStr*)key);
        else if (key_kind == 'b') csay_json_write_text(out, csay_str_of_bool(*(const CsayBool*)key));
        else {
            char buf[32];
            int len = csay_format_int(buf, sizeof buf, *(const CsayInt*)key);
            csay_json_write_text(out, csay_str(buf, len));
        }
        csay_json_write(out, ":", 1);
        csay_json_write_value(out, m->vals + i * m->valSize, 0, 0, desc);
    }
    csay_json_write(out, "}", 1);
}

static void csay_json_write_value(CsayJsonWriter* out, const void* v, int64_t n, int64_t elem, const char* d) {
    char kind = *d++;
    if (kind == 's') {
        csay_json_write_text(out, *(const CsayStr*)v);
    } else if (kind == 'c') {
        char buf[5];
        int len = csay_encode_utf8(buf, *(const CsayInt*)v);
        csay_json_write_text(out, csay_str(buf, len));
    } else if (kind == 'i' || kind == 'f' || kind == 'd') {
        char buf[64];
        int len = kind == 'i' ? csay_format_int(buf, sizeof buf, *(const CsayInt*)v)
            : kind == 'f' ? csay_format_float32(buf, sizeof buf, *(const CsayFloat32*)v)
            : csay_format_float_text(buf, sizeof buf, *(const CsayFloat*)v);
        csay_json_write(out, buf, len);
    } else if (kind == 'b') {
        CsayStr boolean = csay_json_bool(*(const CsayBool*)v);
        csay_json_write(out, boolean.p, boolean.n);
    } else if (kind == 'a') {
        csay_json_write_array(out, v, n, elem, d);
    } else if (kind == 'A') {
        const void* data = *(void* const*)v;
        if (data == NULL) csay_json_write(out, "[]", 2);
        else csay_json_write_array(out, data, csay_array_len(data), csay_array_elem(data), d);
    } else if (kind == 'l') {
        CsayList* list = *(CsayList* const*)v;
        if (list == NULL) csay_json_write(out, "null", 4);
        else csay_json_write_array(out, list->data, list->len, list->elem, d);
    } else if (kind == 'm') {
        CsayMap* map = *(CsayMap* const*)v;
        if (map == NULL) csay_json_write(out, "null", 4);
        else csay_json_write_map(out, map, *d, d + 1);
    } else {
        csay_json_write(out, "null", 4);
    }
}

static CsayStr csay_json_any(const void* v, int64_t n, int64_t elem, const char* desc) {
    CsayJsonWriter out = {0};
    csay_json_write_value(&out, v, n, elem, desc);
    return csay_json_finish(&out);
}

static const char* csay_json_flat_desc(int kind) {
    static const char* desc[] = {"s", "i", "d", "b", "f"};
    return kind >= 0 && kind < 5 ? desc[kind] : "b";
}

static CsayStr csay_json_array(const void* a, CsayInt n, int kind) {
    static const int64_t sizes[] = { sizeof(CsayStr), sizeof(CsayInt), sizeof(CsayFloat), sizeof(CsayBool), sizeof(CsayFloat32) };
    int64_t elem = kind >= 0 && kind < 5 ? sizes[kind] : sizeof(CsayBool);
    CsayJsonWriter out = {0};
    csay_json_write_array(&out, a, n, elem, csay_json_flat_desc(kind));
    return csay_json_finish(&out);
}

static CsayStr csay_json_list(CsayList* list, int kind) {
    CsayJsonWriter out = {0};
    csay_json_write_array(&out, list->data, list->len, list->elem, csay_json_flat_desc(kind));
    return csay_json_finish(&out);
}

static CsayStr csay_json_map(CsayMap* map, int kind) {
    CsayJsonWriter out = {0};
    csay_json_write_map(&out, map, 's', csay_json_flat_desc(kind));
    return csay_json_finish(&out);
}
`
