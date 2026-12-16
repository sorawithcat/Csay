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

/* 比较键时只移动尚未匹配的片段。即使已经不匹配，也必须校验到闭引号。 */
static void csay_json_compare_part(CsayStr* rest, const char* data, int64_t n) {
    if (n > rest->n || memcmp(rest->p, data, (size_t)n) != 0) rest->n = -1;
    else { rest->p += n; rest->n -= n; }
}

static CsayStr csay_json_read_string(int keep, CsayStr* rest) {
    if (csay_json_p >= csay_json_end || *csay_json_p != '"') {
        csay_json_fail();
        return csay_lit("");
    }
    const char* start = ++csay_json_p;
    const char* plain = csay_json_plain_end(start);
    if (rest) csay_json_compare_part(rest, start, plain - start);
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
                if (cp >= 0xD800 && cp <= 0xDFFF) { csay_json_fail(); return csay_lit(""); }
                if (keep) n += csay_encode_utf8(buf + n, cp);
                if (rest && rest->n >= 0) {
                    char bytes[4];
                    int width = csay_encode_utf8(bytes, cp);
                    csay_json_compare_part(rest, bytes, width);
                }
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
        if (rest && rest->n >= 0) csay_json_compare_part(rest, (const char*)&c, 1);
    }
    csay_json_fail();
    return csay_lit("");
}

static CsayStr csay_json_string(void) {
    return csay_json_read_string(1, NULL);
}

typedef struct CsayJsonPath CsayJsonPath;
static void csay_json_visit(int depth, CsayJsonPath* path);

static CsayStr csay_json_read_scalar(int keep) {
    if (csay_json_p >= csay_json_end) { csay_json_fail(); return csay_lit(""); }
    char c = *csay_json_p;
    if (c == '"') return csay_json_read_string(keep, NULL);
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
            csay_json_visit(1, NULL);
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
            csay_json_visit(1, NULL);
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

typedef struct {
    CsayStr key;
    int64_t index;
} CsayJsonPart;

struct CsayJsonPath {
    CsayJsonPart parts[64];
    int count, matched, allow_index_key;
    const char *start, *end;
};

static void csay_json_path(CsayJsonPath* path, CsayStr text) {
    path->count = 0;
    path->allow_index_key = 0;
    int64_t i = 0;
    while (i < text.n) {
        if (path->count == 64) { csay_json_path_fail(); return; }
        CsayJsonPart* part = &path->parts[path->count++];
        part->index = -1;
        int64_t start = i;
        if (text.p[i] == '[') {
            i++;
            if (i < text.n && text.p[i] == '"') {
                csay_json_p = text.p + i;
                csay_json_end = text.p + text.n;
                part->key = csay_json_string();
                i = csay_json_p - text.p;
            } else {
                if (i == text.n || text.p[i] < '0' || text.p[i] > '9') { csay_json_path_fail(); return; }
                int64_t index = 0;
                while (i < text.n && text.p[i] >= '0' && text.p[i] <= '9') {
                    index = index * 10 + (text.p[i++] - '0');
                    if (index > 2147483647) { csay_json_path_fail(); return; }
                }
                part->index = index;
                part->key = csay_str(text.p + start, i - start + 1);
            }
            if (i == text.n || text.p[i++] != ']') { csay_json_path_fail(); return; }
        } else {
            while (i < text.n && text.p[i] != '.' && text.p[i] != '[') i++;
            if (i == start) { csay_json_path_fail(); return; }
            part->key = csay_str(text.p + start, i - start);
        }
        if (i == text.n) break;
        if (text.p[i] == '.') {
            if (++i == text.n) { csay_json_path_fail(); return; }
        } else if (text.p[i] != '[') { csay_json_path_fail(); return; }
    }
}


static int csay_json_key_matches(CsayStr key) {
    csay_json_read_string(0, &key);
    return key.n == 0;
}

/* 只在匹配的分支上跟踪路径，同时校验其余输入。同名字段以最后一个为准。 */
static void csay_json_visit(int depth, CsayJsonPath* path) {
    if (csay_json_p >= csay_json_end) { csay_json_fail(); return; }
    const char* begin = csay_json_p;
    char open = *begin;
    int selected = path && (depth == path->count || open == '"');
    if (open == '{' || open == '[') {
        if (depth >= 64) { csay_json_fail(); return; }
        CsayJsonPart* part = path && !selected ? &path->parts[depth] : NULL;
        char close = open == '{' ? '}' : ']';
        csay_json_p++;
        csay_json_ws();
        int64_t ordinal = 0;
        if (csay_json_p >= csay_json_end || *csay_json_p != close) {
            for (;;) {
                int hit = 0;
                if (open == '{') {
                    if (part && (part->index < 0 || path->allow_index_key)) hit = csay_json_key_matches(part->key);
                    else csay_json_read_string(0, NULL);
                    csay_json_ws();
                    if (csay_json_p == csay_json_end || *csay_json_p++ != ':') { csay_json_fail(); return; }
                    csay_json_ws();
                } else {
                    hit = part && part->index == ordinal;
                    ordinal++;
                }
                if (hit) path->start = NULL;
                csay_json_visit(depth + 1, hit ? path : NULL);
                csay_json_ws();
                if (csay_json_p == csay_json_end) { csay_json_fail(); return; }
                if (*csay_json_p == close) break;
                if (*csay_json_p++ != ',') { csay_json_fail(); return; }
                csay_json_ws();
            }
        }
        csay_json_p++;
    } else {
        csay_json_read_scalar(0);
    }
    if (selected) {
        path->start = begin;
        path->end = csay_json_p;
        path->matched = depth;
    }
}

static void csay_json_locate(CsayStr s, CsayJsonPath* path, int depth) {
    csay_json_p = s.p;
    csay_json_end = s.p + s.n;
    path->start = NULL;
    csay_json_ws();
    csay_json_visit(depth, path);
    csay_json_ws();
    if (csay_json_p != csay_json_end) csay_json_fail();
    if (!path->start) csay_json_path_fail();
}

static CsayStr csay_json_raw(CsayStr s, CsayStr path) {
    CsayJsonPath query;
    csay_json_path(&query, path);
    csay_json_locate(s, &query, 0);
    if (query.matched != query.count) csay_json_path_fail();
    return csay_json_span(query.start, query.end);
}

static CsayStr csay_json_get(CsayStr s, CsayStr path) {
    CsayJsonPath query;
    csay_json_path(&query, path);
    query.allow_index_key = 1;
    int depth = 0;
    for (;;) {
        csay_json_locate(s, &query, depth);
        if (*query.start == '{' || *query.start == '[') return csay_json_span(query.start, query.end);
        csay_json_p = query.start;
        csay_json_end = query.end;
        CsayStr result = csay_json_scalar();
        if (query.matched == query.count) return result;
        /* 旧版读取允许沿字符串内嵌的 JSON 继续查找，每次至少消耗一个路径段。 */
        if (query.matched == depth) { csay_json_path_fail(); return csay_lit(""); }
        depth = query.matched;
        s = result;
    }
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

static CsayStr csay_json_set(CsayStr s, CsayStr path, CsayStr value) {
    CsayJsonPath query;
    csay_json_path(&query, path);
    csay_json_locate(s, &query, 0);
    if (query.matched != query.count) csay_json_path_fail();
    csay_json_p = value.p;
    csay_json_end = value.p + value.n;
    csay_json_ws();
    const char* begin = csay_json_p;
    csay_json_visit(query.count, NULL);
    const char* end = csay_json_p;
    csay_json_ws();
    if (csay_json_p != csay_json_end) csay_json_fail();
    return csay_json_splice(s, query.start, query.end, csay_str(begin, end - begin));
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
typedef struct CsayJsonWriter CsayJsonWriter;
typedef struct CsayJsonAncestor { const void* object; const struct CsayJsonAncestor* parent; } CsayJsonAncestor;
typedef void (*CsayJsonFields)(CsayJsonWriter*, const void*, CsayInt);
struct CsayJsonWriter {
    char* data;
    int64_t len, cap;
    CsayJsonFields fields;
    const CsayJsonAncestor* path;
    int depth;
};

static void csay_json_enter(CsayJsonWriter* out) {
    if (out->depth >= 64) csay_throw_error(csay_error(csay_lit("JSON 嵌套超过 64 层"), CSAY_ERR_FORMAT));
    out->depth++;
}

static char* csay_json_buffer(int64_t size) {
    char* data = (char*)csay_alloc(size);
    if (!data) csay_throw_error(csay_error(csay_lit("写入 JSON 时内存不足"), CSAY_ERR_STATE));
    return data;
}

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
        char* next = csay_json_buffer(cap);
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
    CsayJsonWriter out = {csay_json_buffer(cap), 0, cap, NULL, NULL, 0};
    csay_json_write_text(&out, text);
    return csay_json_finish(&out);
}

static CsayStr csay_json_bool(CsayBool v) {
    return v ? csay_lit("true") : csay_lit("false");
}

/* s/i/u/f/d/b/c/D 基本类型，? 可空值，v 任意，o 对象，S 结构，l 列表，m 表（后跟键类型），
   a 裸数组，A 带长度头的数组；容器的剩余描述符表示其元素类型。 */
static void csay_json_write_value(CsayJsonWriter* out, const void* v, int64_t n, int64_t elem, const char* d);

/* 较长的整数序列只申请最终字符串。混合序列遇到其他类型就走通用写入。 */
static int csay_json_integer_array(CsayJsonWriter* out, const void* data, int64_t len, char kind) {
    int boxed = kind == '?' || kind == 'v';
    if (!boxed && kind != 'i' && kind != 'u') return 0;
    if (len > (INT64_MAX - 10) / 21) return 0;
    const CsayAny* values = (const CsayAny*)data;
    const CsayInt* ints = (const CsayInt*)data;
    int64_t size = len + 2; /* 两侧括号、逗号和结尾零字节 */
    for (int64_t i = 0; i < len; i++) {
        if (boxed) {
            if (values[i].tag == 0) { size += 4; continue; }
            if (!csay_any_is_integer(values[i].tag)) return 0;
        }
        CsayInt v = boxed ? values[i].u.i : ints[i];
        int negative = v < 0 && (boxed ? values[i].tag != 15 : kind != 'u');
        size += csay_integer_length(negative ? 0 - (uint64_t)v : (uint64_t)v) + negative;
    }
    out->data = csay_json_buffer(size);
    out->cap = size;
    out->len = size - 1;
    char* p = out->data + out->len;
    *--p = ']';
    for (int64_t i = len; i-- > 0;) {
        if (i < len - 1) *--p = ',';
        if (boxed && values[i].tag == 0) { p -= 4; memcpy(p, "null", 4); continue; }
        CsayInt v = boxed ? values[i].u.i : ints[i];
        int negative = v < 0 && (boxed ? values[i].tag != 15 : kind != 'u');
        uint64_t n = negative ? 0 - (uint64_t)v : (uint64_t)v;
        p = csay_write_digits(p, n, negative);
    }
    *--p = '[';
    return 1;
}

static void csay_json_write_array(CsayJsonWriter* out, const void* data, int64_t len, int64_t elem, const char* desc) {
    if (!out->depth && len >= 32 && csay_json_integer_array(out, data, len, *desc)) return;
    csay_json_enter(out);
    csay_json_write(out, "[", 1);
    for (int64_t i = 0; i < len; i++) {
        if (i > 0) csay_json_write(out, ",", 1);
        csay_json_write_value(out, (const char*)data + i * elem, 0, 0, desc);
    }
    csay_json_write(out, "]", 1);
    out->depth--;
}

static void csay_json_write_map(CsayJsonWriter* out, CsayMap* m, char key_kind, const char* desc) {
    csay_json_enter(out);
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
            int len = key_kind == 'u' ? csay_format_uint(buf, sizeof buf, *(const CsayInt*)key)
                : csay_format_int(buf, sizeof buf, *(const CsayInt*)key);
            csay_json_write_text(out, csay_str(buf, len));
        }
        csay_json_write(out, ":", 1);
        csay_json_write_value(out, m->vals + i * m->valSize, 0, 0, desc);
    }
    csay_json_write(out, "}", 1);
    out->depth--;
}

static void csay_json_record(CsayJsonWriter* out, const void* data, CsayInt tag) {
    csay_json_enter(out);
    csay_json_write(out, "{", 1);
    out->fields(out, data, tag);
    csay_json_write(out, "}", 1);
    out->depth--;
}

static void csay_json_write_box(CsayJsonWriter* out, const CsayAny* a) {
    switch (a->tag) {
        case 0: csay_json_write(out, "null", 4); return;
        case 2: csay_json_write_value(out, &a->u.f, 0, 0, "d"); return;
        case 3: csay_json_write_value(out, &a->u.f32, 0, 0, "f"); return;
        case 4: csay_json_write_value(out, &a->u.b, 0, 0, "b"); return;
        case 5: csay_json_write_text(out, a->u.s); return;
        case 6: csay_json_write_value(out, &a->u.i, 0, 0, "c"); return;
        case 7:
            if (!a->u.container.type->desc) {
                csay_throw_error(csay_error(csay_lit("JSON 不支持此容器的元素类型"), CSAY_ERR_STATE));
                return;
            }
            csay_json_write_value(out, &a->u.container.data, 0, 0, a->u.container.type->desc);
            return;
        case 8: csay_json_write(out, a->u.s.p, a->u.s.n); return;
        case 15: csay_json_write_value(out, &a->u.i, 0, 0, "u"); return;
    }
    if (a->tag < 0) csay_json_write_value(out, &a->u.p, 0, 0, "o");
    else if (csay_any_is_integer(a->tag)) csay_json_write_value(out, &a->u.i, 0, 0, "i");
    else csay_json_record(out, a->u.p, -a->tag);
}

static void csay_json_write_value(CsayJsonWriter* out, const void* v, int64_t n, int64_t elem, const char* d) {
    char kind = *d++;
    if (kind == 's') {
        csay_json_write_text(out, *(const CsayStr*)v);
    } else if (kind == 'c') {
        char buf[5];
        int len = csay_encode_utf8(buf, *(const CsayInt*)v);
        csay_json_write_text(out, csay_str(buf, len));
    } else if (kind == 'i' || kind == 'u' || kind == 'f' || kind == 'd') {
        char buf[64];
        int len = kind == 'i' ? csay_format_int(buf, sizeof buf, *(const CsayInt*)v)
            : kind == 'u' ? csay_format_uint(buf, sizeof buf, *(const CsayInt*)v)
            : kind == 'f' ? csay_format_float32(buf, sizeof buf, *(const CsayFloat32*)v)
            : csay_format_float_text(buf, sizeof buf, *(const CsayFloat*)v);
        csay_json_write(out, buf, len);
    } else if (kind == 'b') {
        CsayStr boolean = csay_json_bool(*(const CsayBool*)v);
        csay_json_write(out, boolean.p, boolean.n);
    } else if (kind == 'D') {
        CsayStr number = csay_dec_to_text(*(const CsayDec*)v);
        csay_json_write(out, number.p, number.n);
    } else if (kind == '?' || kind == 'v') {
        csay_json_write_box(out, (const CsayAny*)v);
    } else if (kind == 'S') {
        CsayInt tag = 0;
        while (*d >= '0' && *d <= '9') tag = tag * 10 - (*d++ - '0');
        csay_json_record(out, v, tag);
    } else if (kind == 'a') {
        csay_json_write_array(out, v, n, elem, d);
    } else if (kind == 'o' || kind == 'A' || kind == 'l' || kind == 'm') {
        void* data;
        memcpy(&data, v, sizeof(data));
        if (!data) {
            if (kind == 'A') csay_json_write_array(out, NULL, 0, 0, d);
            else csay_json_write(out, "null", 4);
            return;
        }
        for (const CsayJsonAncestor* p = out->path; p; p = p->parent) {
            if (p->object == data) {
                csay_throw_error(csay_error(csay_lit("JSON 容器存在循环引用"), CSAY_ERR_STATE));
                return;
            }
        }
        CsayJsonAncestor here = {data, out->path};
        out->path = &here;
        if (kind == 'o') {
            CsayInt tag;
            memcpy(&tag, data, sizeof(tag));
            csay_json_record(out, data, tag);
        } else if (kind == 'A') {
            csay_json_write_array(out, data, csay_array_len(data), csay_array_elem(data), d);
        } else if (kind == 'l') {
            CsayList* list = data;
            csay_json_write_array(out, list->data, list->len, list->elem, d);
        } else {
            csay_json_write_map(out, data, *d, d + 1);
        }
        out->path = here.parent;
    } else {
        csay_json_write(out, "null", 4);
    }
}

static CsayStr csay_json_data(const void* v, const char* desc, CsayJsonFields fields) {
    CsayJsonWriter out = {0};
    out.fields = fields;
    csay_json_write_value(&out, v, 0, 0, desc);
    return csay_json_finish(&out);
}

static CsayStr csay_display_any(CsayAny a, CsayJsonFields fields) {
    if (a.tag < 0 || a.tag == 7 || (a.tag >= 32 && a.tag % 2 != 0))
        return csay_json_data(&a, "v", fields);
    return csay_any_to_str(a);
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
