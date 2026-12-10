export const RUNTIME_REGEX_C = String.raw`
/* 轻量正则：字面量、.、*、+、?、{m,n}、^、$、分组、分支、转义、字符类和前后查找。
   字符类支持码点范围、\d、\w、\s 和常用 Unicode 属性类。捕获组使用单独的匹配状态。 */
#define CSAY_RE_POS_MAX 2048
#define CSAY_RE_CAP_MAX 16
#define CSAY_RE_INLINE_POSITIONS 4

typedef struct CsayReNode CsayReNode;
typedef struct {
    int* a;
    int n;
    int cap;
    int small[CSAY_RE_INLINE_POSITIONS];
} CsayRePos;

struct CsayReNode {
    int kind;
    const char* lit;
    int litlen;
    const char* cls;
    int clslen;
    int neg;
    int min;
    int max;
    int lazy;
    int cap;
    CsayReNode* a;
    CsayReNode* b;
};

enum {
    CSAY_RE_EMPTY = 0,
    CSAY_RE_SEQ,
    CSAY_RE_ALT,
    CSAY_RE_LIT,
    CSAY_RE_DOT,
    CSAY_RE_CLASS,
    CSAY_RE_GROUP,
    CSAY_RE_REPEAT,
    CSAY_RE_BOL,
    CSAY_RE_EOL,
    CSAY_RE_LOOK,
    CSAY_RE_NLOOK,
    CSAY_RE_LOOKBE,
    CSAY_RE_NLOOKBE
};

static int csay_re_seq(const char* p, int n, int pos) {
    if (pos < 0 || pos >= n) return 0;
    int len = csay_utf8_seq_len((unsigned char)p[pos]);
    if (len < 1) len = 1;
    if (pos + len > n) len = n - pos;
    return len;
}

static unsigned int csay_re_cp(const char* p, int n, int pos, int* len) {
    if (pos < 0 || pos >= n) { *len = 0; return 0; }
    unsigned char c = (unsigned char)p[pos];
    if (c < 0x80) { *len = 1; return c; }
    if ((c & 0xE0) == 0xC0 && pos + 1 < n) {
        *len = 2;
        return ((unsigned int)(c & 0x1F) << 6) | ((unsigned char)p[pos + 1] & 0x3F);
    }
    if ((c & 0xF0) == 0xE0 && pos + 2 < n) {
        *len = 3;
        return ((unsigned int)(c & 0x0F) << 12)
             | ((unsigned int)((unsigned char)p[pos + 1] & 0x3F) << 6)
             | ((unsigned char)p[pos + 2] & 0x3F);
    }
    if ((c & 0xF8) == 0xF0 && pos + 3 < n) {
        *len = 4;
        return ((unsigned int)(c & 0x07) << 18)
             | ((unsigned int)((unsigned char)p[pos + 1] & 0x3F) << 12)
             | ((unsigned int)((unsigned char)p[pos + 2] & 0x3F) << 6)
             | ((unsigned char)p[pos + 3] & 0x3F);
    }
    *len = 1;
    return c;
}

static int csay_re_prop(unsigned int c, const char* p, int n) {
    if (n > 7 && p[0] == 'S' && p[1] == 'c' && p[2] == 'r' && p[3] == 'i' && p[4] == 'p' && p[5] == 't' && p[6] == '=') {
        p += 7;
        n -= 7;
    }
    int ascii = c < 0x80;
    int han = (c >= 0x3400 && c <= 0x4DBF) || (c >= 0x4E00 && c <= 0x9FFF) || (c >= 0xF900 && c <= 0xFAFF)
        || (c >= 0x20000 && c <= 0x2FA1F);
    int latin = (c >= 'A' && c <= 'Z') || (c >= 'a' && c <= 'z')
        || (c >= 0x00C0 && c <= 0x024F) || (c >= 0x1E00 && c <= 0x1EFF);
    int greek = (c >= 0x0370 && c <= 0x03FF) || (c >= 0x1F00 && c <= 0x1FFF);
    int cyrillic = (c >= 0x0400 && c <= 0x052F) || (c >= 0x2DE0 && c <= 0x2DFF) || (c >= 0xA640 && c <= 0xA69F);
    int arabic = (c >= 0x0600 && c <= 0x06FF) || (c >= 0x0750 && c <= 0x077F)
        || (c >= 0x08A0 && c <= 0x08FF) || (c >= 0xFB50 && c <= 0xFDFF) || (c >= 0xFE70 && c <= 0xFEFF);
    int hebrew = (c >= 0x0590 && c <= 0x05FF);
    int devanagari = (c >= 0x0900 && c <= 0x097F) || (c >= 0xA8E0 && c <= 0xA8FF);
    int hiragana = (c >= 0x3040 && c <= 0x309F);
    int katakana = (c >= 0x30A0 && c <= 0x30FF) || (c >= 0x31F0 && c <= 0x31FF) || (c >= 0xFF66 && c <= 0xFF9D);
    int hangul = (c >= 0x1100 && c <= 0x11FF) || (c >= 0x3130 && c <= 0x318F) || (c >= 0xAC00 && c <= 0xD7AF);
    int thai = (c >= 0x0E00 && c <= 0x0E7F);
    int upper = (c >= 'A' && c <= 'Z') || (c >= 0x00C0 && c <= 0x00D6) || (c >= 0x0391 && c <= 0x03A9)
        || (c >= 0x0410 && c <= 0x042F);
    int lower = (c >= 'a' && c <= 'z') || (c >= 0x00DF && c <= 0x00F6) || (c >= 0x03B1 && c <= 0x03C9)
        || (c >= 0x0430 && c <= 0x044F);
    int digit = (c >= '0' && c <= '9') || (c >= 0x0660 && c <= 0x0669) || (c >= 0x06F0 && c <= 0x06F9)
        || (c >= 0x0966 && c <= 0x096F) || (c >= 0xFF10 && c <= 0xFF19);
    int mark = (c >= 0x0300 && c <= 0x036F) || (c >= 0x0483 && c <= 0x0489)
        || (c >= 0x0591 && c <= 0x05BD) || (c >= 0x0610 && c <= 0x061A)
        || (c >= 0x064B && c <= 0x065F) || (c >= 0x0900 && c <= 0x0903)
        || (c >= 0x093A && c <= 0x094F) || (c >= 0x1AB0 && c <= 0x1AFF)
        || (c >= 0x1DC0 && c <= 0x1DFF) || (c >= 0x20D0 && c <= 0x20FF)
        || (c >= 0xFE20 && c <= 0xFE2F);
    int letter = upper || lower || han || greek || cyrillic || arabic || hebrew || devanagari
        || hiragana || katakana || hangul || thai
        || (c >= 0x01C5 && c <= 0x01C5) || (c >= 0x01C8 && c <= 0x01C8)
        || (c >= 0x01CB && c <= 0x01CB) || (c >= 0x01F2 && c <= 0x01F2)
        || (c >= 0x02B0 && c <= 0x02FF) || (c >= 0x1D2C && c <= 0x1D6A)
        || (c >= 0x2160 && c <= 0x2188) || (c >= 0x3005 && c <= 0x3007)
        || (c >= 0x3021 && c <= 0x3029) || (c >= 0xFF21 && c <= 0xFF3A)
        || (c >= 0xFF41 && c <= 0xFF5A);
    int number = digit || (c >= 0x00B2 && c <= 0x00B3) || c == 0x00B9
        || (c >= 0x00BC && c <= 0x00BE) || (c >= 0x2070 && c <= 0x2079)
        || (c >= 0x2150 && c <= 0x2188) || (c >= 0x2460 && c <= 0x249B);
    int punct = (c >= '!' && c <= '/') || (c >= ':' && c <= '@') || (c >= '[' && c <= 0x60)
        || (c >= '{' && c <= '~') || (c >= 0x2000 && c <= 0x206F)
        || (c >= 0x3001 && c <= 0x303F) || (c >= 0xFE30 && c <= 0xFE6F)
        || (c >= 0xFF01 && c <= 0xFF0F) || (c >= 0xFF1A && c <= 0xFF20)
        || (c >= 0xFF3B && c <= 0xFF40) || (c >= 0xFF5B && c <= 0xFF65);
    int symbol = (c >= 0x20A0 && c <= 0x20CF) || (c >= 0x2100 && c <= 0x214F)
        || (c >= 0x2190 && c <= 0x2BFF) || (c >= 0x1F000 && c <= 0x1FAFF)
        || c == 0x00A9 || c == 0x00AE || c == 0x00B0 || c == 0x00B1;
    int space = c == ' ' || c == '\t' || c == '\n' || c == '\r' || c == 0x00A0
        || (c >= 0x2000 && c <= 0x200A) || c == 0x2028 || c == 0x2029 || c == 0x202F
        || c == 0x205F || c == 0x3000;
    int control = c < 0x20 || (c >= 0x7F && c <= 0x9F);
    int format = (c >= 0x200B && c <= 0x200F) || (c >= 0x202A && c <= 0x202E)
        || (c >= 0x2060 && c <= 0x206F) || c == 0xFEFF;
    int privateUse = (c >= 0xE000 && c <= 0xF8FF) || (c >= 0xF0000 && c <= 0xFFFFD)
        || (c >= 0x100000 && c <= 0x10FFFD);
    int other = control || format || privateUse || (c >= 0xD800 && c <= 0xDFFF);
    if (n == 1 && p[0] == 'L') return letter;
    if (n == 1 && p[0] == 'M') return mark;
    if (n == 1 && p[0] == 'N') return number;
    if (n == 1 && p[0] == 'P') return punct;
    if (n == 1 && p[0] == 'S') return symbol;
    if (n == 1 && p[0] == 'Z') return space;
    if (n == 1 && p[0] == 'C') return other;
    if (n == 2 && p[0] == 'L' && p[1] == 'u') return upper;
    if (n == 2 && p[0] == 'L' && p[1] == 'l') return lower;
    if (n == 2 && p[0] == 'L' && p[1] == 't') return c == 0x01C5 || c == 0x01C8 || c == 0x01CB || c == 0x01F2;
    if (n == 2 && p[0] == 'L' && p[1] == 'm') return (c >= 0x02B0 && c <= 0x02FF) || (c >= 0x1D2C && c <= 0x1D6A);
    if (n == 2 && p[0] == 'L' && p[1] == 'o') return han || hiragana || katakana || hangul || thai || devanagari;
    if (n == 2 && p[0] == 'M' && p[1] == 'n') return mark;
    if (n == 2 && p[0] == 'M' && p[1] == 'c') return (c >= 0x0900 && c <= 0x0903) || (c >= 0x093B && c <= 0x094C);
    if (n == 2 && p[0] == 'M' && p[1] == 'e') return (c >= 0x0488 && c <= 0x0489) || (c >= 0x20DD && c <= 0x20E0);
    if (n == 2 && p[0] == 'N' && p[1] == 'd') return digit;
    if (n == 2 && p[0] == 'N' && p[1] == 'l') return (c >= 0x2160 && c <= 0x2188) || (c >= 0x3007 && c <= 0x3007) || (c >= 0x3021 && c <= 0x3029);
    if (n == 2 && p[0] == 'N' && p[1] == 'o') return (c >= 0x00B2 && c <= 0x00B3) || c == 0x00B9 || (c >= 0x00BC && c <= 0x00BE) || (c >= 0x2150 && c <= 0x215F) || (c >= 0x2460 && c <= 0x249B);
    if (n == 2 && p[0] == 'P' && p[1] == 'c') return c == '_' || (c >= 0x203F && c <= 0x2040) || c == 0x2054 || (c >= 0xFE33 && c <= 0xFE34);
    if (n == 2 && p[0] == 'P' && p[1] == 'd') return c == '-' || (c >= 0x2010 && c <= 0x2015) || (c >= 0x2E17 && c <= 0x2E1A) || c == 0x301C || c == 0x3030 || (c >= 0xFE31 && c <= 0xFE32) || c == 0xFE58 || c == 0xFE63 || c == 0xFF0D;
    if (n == 2 && p[0] == 'P' && p[1] == 's') return c == '(' || c == '[' || c == '{' || (c >= 0x3008 && c <= 0x3011) || (c >= 0xFF08 && c <= 0xFF5F);
    if (n == 2 && p[0] == 'P' && p[1] == 'e') return c == ')' || c == ']' || c == '}' || (c >= 0x3009 && c <= 0x301B) || (c >= 0xFF09 && c <= 0xFF63);
    if (n == 2 && p[0] == 'P' && p[1] == 'i') return c == 0x00AB || c == 0x2018 || (c >= 0x201B && c <= 0x201C) || c == 0x201F || c == 0x2039;
    if (n == 2 && p[0] == 'P' && p[1] == 'f') return c == 0x00BB || c == 0x2019 || c == 0x201D || c == 0x203A;
    if (n == 2 && p[0] == 'P' && p[1] == 'o') return punct && !(c == '_' || c == '-' || c == '(' || c == ')' || c == '[' || c == ']' || c == '{' || c == '}' || c == 0x00AB || c == 0x00BB);
    if (n == 2 && p[0] == 'S' && p[1] == 'c') return c == '$' || (c >= 0x00A2 && c <= 0x00A5) || (c >= 0x20A0 && c <= 0x20BF) || c == 0xFF04;
    if (n == 2 && p[0] == 'S' && p[1] == 'm') return c == '+' || c == '<' || c == '=' || c == '>' || c == '|' || c == '~' || (c >= 0x2190 && c <= 0x22FF) || (c >= 0x2A00 && c <= 0x2AFF);
    if (n == 2 && p[0] == 'S' && p[1] == 'k') return c == '^' || c == 0x60 || (c >= 0x02C2 && c <= 0x02FF) || c == 0x00A8 || c == 0x00AF || c == 0x00B4 || c == 0x00B8;
    if (n == 2 && p[0] == 'S' && p[1] == 'o') return symbol && !(c == '+' || c == '<' || c == '=' || c == '>' || c == '|' || c == '~' || (c >= 0x2190 && c <= 0x22FF));
    if (n == 2 && p[0] == 'Z' && p[1] == 's') return c == ' ' || c == 0x00A0 || c == 0x1680 || (c >= 0x2000 && c <= 0x200A) || c == 0x202F || c == 0x205F || c == 0x3000;
    if (n == 2 && p[0] == 'Z' && p[1] == 'l') return c == 0x2028;
    if (n == 2 && p[0] == 'Z' && p[1] == 'p') return c == 0x2029;
    if (n == 2 && p[0] == 'C' && p[1] == 'c') return control;
    if (n == 2 && p[0] == 'C' && p[1] == 'f') return format;
    if (n == 2 && p[0] == 'C' && p[1] == 'o') return privateUse;
    if (n == 2 && p[0] == 'C' && p[1] == 's') return c >= 0xD800 && c <= 0xDFFF;
    if (n == 2 && p[0] == 'C' && p[1] == 'n') return !letter && !mark && !number && !punct && !symbol && !space && !other;
    if (n == 3 && p[0] == 'H' && p[1] == 'a' && p[2] == 'n') return han;
    if (n == 5 && p[0] == 'L' && p[1] == 'a' && p[2] == 't' && p[3] == 'i' && p[4] == 'n') return latin;
    if (n == 5 && p[0] == 'G' && p[1] == 'r' && p[2] == 'e' && p[3] == 'e' && p[4] == 'k') return greek;
    if (n == 8 && p[0] == 'C' && p[1] == 'y' && p[2] == 'r' && p[3] == 'i' && p[4] == 'l' && p[5] == 'l' && p[6] == 'i' && p[7] == 'c') return cyrillic;
    if (n == 6 && p[0] == 'A' && p[1] == 'r' && p[2] == 'a' && p[3] == 'b' && p[4] == 'i' && p[5] == 'c') return arabic;
    if (n == 6 && p[0] == 'H' && p[1] == 'e' && p[2] == 'b' && p[3] == 'r' && p[4] == 'e' && p[5] == 'w') return hebrew;
    if (n == 8 && p[0] == 'H' && p[1] == 'i' && p[2] == 'r' && p[3] == 'a' && p[4] == 'g' && p[5] == 'a' && p[6] == 'n' && p[7] == 'a') return hiragana;
    if (n == 8 && p[0] == 'K' && p[1] == 'a' && p[2] == 't' && p[3] == 'a' && p[4] == 'k' && p[5] == 'a' && p[6] == 'n' && p[7] == 'a') return katakana;
    if (n == 6 && p[0] == 'H' && p[1] == 'a' && p[2] == 'n' && p[3] == 'g' && p[4] == 'u' && p[5] == 'l') return hangul;
    if (n == 5 && p[0] == 'T' && p[1] == 'h' && p[2] == 'a' && p[3] == 'i') return thai;
    if (n == 5 && p[0] == 'A' && p[1] == 'S' && p[2] == 'C' && p[3] == 'I' && p[4] == 'I') return ascii;
    if (n == 3 && p[0] == 'A' && p[1] == 'n' && p[2] == 'y') return 1;
    if (n == 8 && p[0] == 'A' && p[1] == 's' && p[2] == 's' && p[3] == 'i' && p[4] == 'g' && p[5] == 'n' && p[6] == 'e' && p[7] == 'd') return !other || privateUse;
    if (n == 10 && p[0] == 'A' && p[1] == 'l' && p[2] == 'p' && p[3] == 'h' && p[4] == 'a' && p[5] == 'b' && p[6] == 'e' && p[7] == 't' && p[8] == 'i' && p[9] == 'c') return letter;
    if (n == 11 && p[0] == 'W' && p[1] == 'h' && p[2] == 'i' && p[3] == 't' && p[4] == 'e' && p[5] == '_' && p[6] == 'S' && p[7] == 'p' && p[8] == 'a' && p[9] == 'c' && p[10] == 'e') return space;
    if (n == 9 && p[0] == 'U' && p[1] == 'p' && p[2] == 'p' && p[3] == 'e' && p[4] == 'r' && p[5] == 'c' && p[6] == 'a' && p[7] == 's' && p[8] == 'e') return upper;
    if (n == 9 && p[0] == 'L' && p[1] == 'o' && p[2] == 'w' && p[3] == 'e' && p[4] == 'r' && p[5] == 'c' && p[6] == 'a' && p[7] == 's' && p[8] == 'e') return lower;
    return 0;
}

static int csay_re_class_next(const char* t, int tn, int ti,
                              const char* cls, int n, int neg) {
    if (ti >= tn) return -1;
    int l = 0;
    unsigned int cp = csay_re_cp(t, tn, ti, &l);
    if (l <= 0) return -1;
    int matched = 0;
    for (int i = 0; i < n;) {
        if (cls[i] == '\\' && i + 1 < n) {
            char e = cls[i + 1];
            i += 2;
            if ((e == 'p' || e == 'P') && i < n && cls[i] == '{') {
                int j = i + 1;
                while (j < n && cls[j] != '}') j++;
                int pv = csay_re_prop(cp, cls + i + 1, j - i - 1);
                matched |= e == 'P' ? !pv : pv;
                i = j < n ? j + 1 : n;
                continue;
            }
            if (e == 'd') matched |= cp >= '0' && cp <= '9';
            else if (e == 'w') matched |= (cp >= '0' && cp <= '9') || (cp >= 'a' && cp <= 'z') || (cp >= 'A' && cp <= 'Z') || cp == '_';
            else if (e == 's') matched |= cp == ' ' || cp == '\t' || cp == '\n' || cp == '\r';
            else if (e == 'D') matched |= !(cp >= '0' && cp <= '9');
            else if (e == 'W') matched |= !((cp >= '0' && cp <= '9') || (cp >= 'a' && cp <= 'z') || (cp >= 'A' && cp <= 'Z') || cp == '_');
            else if (e == 'S') matched |= !(cp == ' ' || cp == '\t' || cp == '\n' || cp == '\r');
            else {
                int el = 0;
                unsigned int ec = csay_re_cp(cls, n, i - 1, &el);
                if (el > 1) {
                    matched |= cp == ec;
                } else {
                    matched |= cp == (unsigned char)e;
                }
            }
            continue;
        }
        int al = 0;
        unsigned int a = csay_re_cp(cls, n, i, &al);
        if (al <= 0) break;
        if (i + al < n && cls[i + al] == '-') {
            int bl = 0;
            unsigned int b = csay_re_cp(cls, n, i + al + 1, &bl);
            if (bl > 0) {
                if (cp >= a && cp <= b) matched = 1;
                i += al + 1 + bl;
                continue;
            }
        }
        if (cp == a) matched = 1;
        i += al;
    }
    if (neg) matched = !matched;
    return matched ? ti + l : -1;
}

static CsayReNode* csay_re_new(int kind) {
    CsayReNode* n = (CsayReNode*)csay_alloc(sizeof(CsayReNode));
    memset(n, 0, sizeof(CsayReNode));
    n->kind = kind;
    return n;
}

static CsayReNode* csay_re_parse_alt(const char* p, int n, int* pi);
static int csay_re_group_seq = 0;

static CsayReNode* csay_re_parse_seq(const char* p, int n, int* pi) {
    CsayReNode* seq = NULL;
    while (*pi < n && p[*pi] != '|' && p[*pi] != ')') {
        CsayReNode* item = NULL;
        /* 解析一个带可选数量词的原子。原子解析失败时避免死循环。 */
        int before = *pi;
        char c = p[*pi];
        if (c == '(') {
            (*pi)++;
            int look = 0;
            int nlook = 0;
            int lookbe = 0;
            int nlookbe = 0;
            int cap = 0;
            if (*pi + 1 < n && p[*pi] == '?' && p[*pi + 1] == '=') {
                look = 1;
                *pi += 2;
            } else if (*pi + 1 < n && p[*pi] == '?' && p[*pi + 1] == '!') {
                nlook = 1;
                *pi += 2;
            } else if (*pi + 2 < n && p[*pi] == '?' && p[*pi + 1] == '<' && p[*pi + 2] == '=') {
                lookbe = 1;
                *pi += 3;
            } else if (*pi + 2 < n && p[*pi] == '?' && p[*pi + 1] == '<' && p[*pi + 2] == '!') {
                nlookbe = 1;
                *pi += 3;
            } else if (*pi + 2 < n && p[*pi] == '?' && p[*pi + 1] == '<') {
                int j = *pi + 2;
                while (j < n && p[j] != '>') j++;
                if (j < n) *pi = j + 1;
            } else if (*pi + 1 < n && p[*pi] == '?' && p[*pi + 1] == 0x27) {
                int j = *pi + 2;
                while (j < n && p[j] != 0x27) j++;
                if (j < n) *pi = j + 1;
            } else if (*pi + 2 < n && p[*pi] == '?' && p[*pi + 1] == 'P' && p[*pi + 2] == '<') {
                int j = *pi + 3;
                while (j < n && p[j] != '>') j++;
                if (j < n) *pi = j + 1;
            }
            if (!look && !nlook && !lookbe && !nlookbe) cap = ++csay_re_group_seq;
            CsayReNode* child = csay_re_parse_alt(p, n, pi);
            if (*pi < n && p[*pi] == ')') (*pi)++;
            int kind = CSAY_RE_GROUP;
            if (look) kind = CSAY_RE_LOOK;
            else if (nlook) kind = CSAY_RE_NLOOK;
            else if (lookbe) kind = CSAY_RE_LOOKBE;
            else if (nlookbe) kind = CSAY_RE_NLOOKBE;
            item = csay_re_new(kind);
            item->a = child;
            item->cap = cap;
        } else if (c == '[') {
            int j = *pi + 1;
            int neg = 0;
            if (j < n && p[j] == '^') { neg = 1; j++; }
            int content = j;
            while (j < n && p[j] != ']') {
                if (p[j] == '\\' && j + 1 < n) j += 2;
                else j += csay_re_seq(p, n, j);
            }
            if (j < n) {
                item = csay_re_new(CSAY_RE_CLASS);
                item->cls = p + content;
                item->clslen = j - content;
                item->neg = neg;
                *pi = j + 1;
            }
        } else if (c == '\\') {
            if (*pi + 1 >= n) {
                item = csay_re_new(CSAY_RE_LIT);
                item->lit = p + *pi;
                item->litlen = 1;
                (*pi)++;
            } else {
                char e = p[*pi + 1];
                if (e == 'p' || e == 'P') {
                    if (*pi + 2 < n && p[*pi + 2] == '{') {
                        int j = *pi + 3;
                        while (j < n && p[j] != '}') j += csay_re_seq(p, n, j);
                        if (j < n) {
                            item = csay_re_new(CSAY_RE_CLASS);
                            item->cls = p + *pi;
                            item->clslen = j + 1 - *pi;
                            *pi = j + 1;
                        }
                    }
                } else if (e == 'd' || e == 'D' || e == 'w' || e == 'W' || e == 's' || e == 'S') {
                    item = csay_re_new(CSAY_RE_CLASS);
                    item->cls = p + *pi;
                    item->clslen = 2;
                    *pi += 2;
                } else {
                    int l = csay_re_seq(p, n, *pi + 1);
                    item = csay_re_new(CSAY_RE_LIT);
                    item->lit = p + *pi + 1;
                    item->litlen = l;
                    *pi += 1 + l;
                }
            }
        } else if (c == '.') {
            item = csay_re_new(CSAY_RE_DOT);
            (*pi)++;
        } else if (c == '^') {
            item = csay_re_new(CSAY_RE_BOL);
            (*pi)++;
        } else if (c == '$') {
            item = csay_re_new(CSAY_RE_EOL);
            (*pi)++;
        } else if (c == '|' || c == ')') {
            break;
        } else {
            int l = csay_re_seq(p, n, *pi);
            item = csay_re_new(CSAY_RE_LIT);
            item->lit = p + *pi;
            item->litlen = l;
            *pi += l;
        }
        if (*pi == before) break;
        if (item == NULL) break;
        if (*pi < n && (p[*pi] == '*' || p[*pi] == '+' || p[*pi] == '?' || p[*pi] == '{')) {
            int lo = 0, hi = 0;
            int valid = 1;
            if (p[*pi] == '*') { lo = 0; hi = -1; (*pi)++; }
            else if (p[*pi] == '+') { lo = 1; hi = -1; (*pi)++; }
            else if (p[*pi] == '?') { lo = 0; hi = 1; (*pi)++; }
            else {
                int save = *pi;
                (*pi)++;
                if (*pi >= n || p[*pi] < '0' || p[*pi] > '9') {
                    *pi = save;
                    valid = 0;
                } else {
                    lo = 0;
                    while (*pi < n && p[*pi] >= '0' && p[*pi] <= '9') {
                        lo = lo * 10 + (p[*pi] - '0');
                        (*pi)++;
                    }
                    hi = lo;
                    if (*pi < n && p[*pi] == ',') {
                        (*pi)++;
                        if (*pi < n && p[*pi] >= '0' && p[*pi] <= '9') {
                            hi = 0;
                            while (*pi < n && p[*pi] >= '0' && p[*pi] <= '9') {
                                hi = hi * 10 + (p[*pi] - '0');
                                (*pi)++;
                            }
                        } else {
                            hi = -1;
                        }
                    }
                    if (*pi >= n || p[*pi] != '}' || (hi >= 0 && hi < lo)) {
                        *pi = save;
                        valid = 0;
                    } else {
                        (*pi)++;
                    }
                }
            }
            if (valid) {
                CsayReNode* rep = csay_re_new(CSAY_RE_REPEAT);
                rep->a = item;
                rep->min = lo;
                rep->max = hi;
                if (*pi < n && p[*pi] == '?') {
                    rep->lazy = 1;
                    (*pi)++;
                }
                item = rep;
            }
        }
        if (!seq) seq = item;
        else {
            CsayReNode* s = csay_re_new(CSAY_RE_SEQ);
            s->a = seq;
            s->b = item;
            seq = s;
        }
    }
    if (!seq) return csay_re_new(CSAY_RE_EMPTY);
    return seq;
}

static CsayReNode* csay_re_parse_alt(const char* p, int n, int* pi) {
    CsayReNode* left = csay_re_parse_seq(p, n, pi);
    while (*pi < n && p[*pi] == '|') {
        (*pi)++;
        CsayReNode* right = csay_re_parse_seq(p, n, pi);
        CsayReNode* node = csay_re_new(CSAY_RE_ALT);
        node->a = left;
        node->b = right;
        left = node;
    }
    return left;
}

static const int* csay_re_pos_data(const CsayRePos* r) {
    return r->a == NULL ? r->small : r->a;
}

static void csay_re_pos_push(CsayRePos* r, int v) {
    if (r->n >= CSAY_RE_POS_MAX) return;
    int* data = r->a == NULL ? r->small : r->a;
    for (int i = 0; i < r->n; i++) if (data[i] == v) return;
    if (r->n == r->cap) {
        r->cap *= 2;
        int* expanded = (int*)csay_alloc(sizeof(int) * r->cap);
        memcpy(expanded, data, sizeof(int) * r->n);
        r->a = data = expanded;
    }
    data[r->n++] = v;
}

static void csay_re_pos_init(CsayRePos* r) {
    r->a = NULL;
    r->n = 0;
    r->cap = CSAY_RE_INLINE_POSITIONS;
}

static void csay_re_positions(CsayReNode* node, const char* t, int tn, int ti, CsayRePos* out);

static void csay_re_positions_repeat(CsayReNode* node, const char* t, int tn, int ti, CsayRePos* out) {
    if (node->min > 2048) return;
    if (node->max < 0) {
        int max = 256;
        if (node->min > max) max = node->min;
        CsayRePos* levels = (CsayRePos*)csay_alloc(sizeof(CsayRePos) * (max + 1));
        csay_re_pos_init(&levels[0]);
        csay_re_pos_push(&levels[0], ti);
        int last = 0;
        for (int k = 1; k <= max; k++) {
            CsayRePos next;
            csay_re_pos_init(&next);
            for (int i = 0; i < levels[last].n; i++) {
                CsayRePos tmp;
                csay_re_pos_init(&tmp);
                csay_re_positions(node->a, t, tn, csay_re_pos_data(&levels[last])[i], &tmp);
                for (int j = 0; j < tmp.n; j++) csay_re_pos_push(&next, csay_re_pos_data(&tmp)[j]);
            }
            if (next.n == 0) break;
            levels[k] = next;
            last = k;
            /* 空匹配的重复不再产生新位置。 */
            int same = next.n == levels[k - 1].n;
            for (int i = 0; same && i < next.n; i++) {
                if (csay_re_pos_data(&next)[i] != csay_re_pos_data(&levels[k - 1])[i]) same = 0;
            }
            if (same) {
                if (node->min > last) {
                    for (int i = 0; i < levels[last].n; i++) csay_re_pos_push(out, csay_re_pos_data(&levels[last])[i]);
                }
                break;
            }
        }
        if (node->lazy) {
            for (int k = node->min; k <= last; k++) {
                for (int i = 0; i < levels[k].n; i++) csay_re_pos_push(out, csay_re_pos_data(&levels[k])[i]);
            }
        } else {
            for (int k = last; k >= node->min; k--) {
                for (int i = 0; i < levels[k].n; i++) csay_re_pos_push(out, csay_re_pos_data(&levels[k])[i]);
            }
            if (node->min == 0) csay_re_pos_push(out, ti);
        }
        return;
    }
    int max = node->max;
    if (max > 2048) max = 2048;
    CsayRePos* levels = (CsayRePos*)csay_alloc(sizeof(CsayRePos) * (max + 1));
    csay_re_pos_init(&levels[0]);
    csay_re_pos_push(&levels[0], ti);
    int last = 0;
    for (int k = 1; k <= max; k++) {
        CsayRePos next;
        csay_re_pos_init(&next);
        for (int i = 0; i < levels[last].n; i++) {
            CsayRePos tmp;
            csay_re_pos_init(&tmp);
            csay_re_positions(node->a, t, tn, csay_re_pos_data(&levels[last])[i], &tmp);
            for (int j = 0; j < tmp.n; j++) csay_re_pos_push(&next, csay_re_pos_data(&tmp)[j]);
        }
        if (next.n == 0) break;
        levels[k] = next;
        last = k;
    }
    if (node->lazy) {
        for (int k = node->min; k <= last; k++) {
            for (int i = 0; i < levels[k].n; i++) csay_re_pos_push(out, csay_re_pos_data(&levels[k])[i]);
        }
    } else {
        for (int k = last; k >= node->min; k--) {
            for (int i = 0; i < levels[k].n; i++) csay_re_pos_push(out, csay_re_pos_data(&levels[k])[i]);
        }
        if (node->min == 0) csay_re_pos_push(out, ti);
    }
}

static void csay_re_positions(CsayReNode* node, const char* t, int tn, int ti, CsayRePos* out) {
    if (node == NULL || node->kind == CSAY_RE_EMPTY) {
        csay_re_pos_push(out, ti);
        return;
    }
    switch (node->kind) {
    case CSAY_RE_SEQ: {
        CsayRePos mid;
        csay_re_pos_init(&mid);
        csay_re_positions(node->a, t, tn, ti, &mid);
        for (int i = 0; i < mid.n; i++) {
            CsayRePos tmp;
            csay_re_pos_init(&tmp);
            csay_re_positions(node->b, t, tn, csay_re_pos_data(&mid)[i], &tmp);
            for (int j = 0; j < tmp.n; j++) csay_re_pos_push(out, csay_re_pos_data(&tmp)[j]);
        }
        return;
    }
    case CSAY_RE_ALT:
        csay_re_positions(node->a, t, tn, ti, out);
        csay_re_positions(node->b, t, tn, ti, out);
        return;
    case CSAY_RE_GROUP:
        csay_re_positions(node->a, t, tn, ti, out);
        return;
    case CSAY_RE_REPEAT:
        csay_re_positions_repeat(node, t, tn, ti, out);
        return;
    case CSAY_RE_LIT:
        if (ti + node->litlen <= tn && memcmp(t + ti, node->lit, (size_t)node->litlen) == 0) {
            csay_re_pos_push(out, ti + node->litlen);
        }
        return;
    case CSAY_RE_DOT: {
        int l = csay_re_seq(t, tn, ti);
        if (l > 0) csay_re_pos_push(out, ti + l);
        return;
    }
    case CSAY_RE_CLASS: {
        int np = csay_re_class_next(t, tn, ti, node->cls, node->clslen, node->neg);
        if (np >= 0) csay_re_pos_push(out, np);
        return;
    }
    case CSAY_RE_BOL:
        if (ti == 0) csay_re_pos_push(out, ti);
        return;
    case CSAY_RE_EOL:
        if (ti == tn) csay_re_pos_push(out, ti);
        return;
    case CSAY_RE_LOOK: {
        CsayRePos tmp;
        csay_re_pos_init(&tmp);
        csay_re_positions(node->a, t, tn, ti, &tmp);
        if (tmp.n > 0) csay_re_pos_push(out, ti);
        return;
    }
    case CSAY_RE_NLOOK: {
        CsayRePos tmp;
        csay_re_pos_init(&tmp);
        csay_re_positions(node->a, t, tn, ti, &tmp);
        if (tmp.n == 0) csay_re_pos_push(out, ti);
        return;
    }
    case CSAY_RE_LOOKBE:
    case CSAY_RE_NLOOKBE: {
        int found = 0;
        for (int s = 0; s <= ti && !found; ) {
            CsayRePos tmp;
            csay_re_pos_init(&tmp);
            csay_re_positions(node->a, t, tn, s, &tmp);
            for (int i = 0; i < tmp.n; i++) if (csay_re_pos_data(&tmp)[i] == ti) { found = 1; break; }
            if (found || s == ti) break;
            int l = csay_re_seq(t, tn, s);
            s += l > 0 ? l : 1;
        }
        if ((node->kind == CSAY_RE_LOOKBE) == (found != 0)) csay_re_pos_push(out, ti);
        return;
    }
    default:
        return;
    }
}

typedef struct {
    int a[CSAY_RE_CAP_MAX][2];
} CsayReCaps;

typedef struct {
    int end;
    CsayReCaps caps;
} CsayReState;

typedef struct {
    CsayReState* a;
    int n;
    int cap;
} CsayReStates;

#define CSAY_RE_STATE_MAX 4096

static void csay_re_caps_init(CsayReCaps* c) {
    for (int i = 0; i < CSAY_RE_CAP_MAX; i++) {
        c->a[i][0] = -1;
        c->a[i][1] = -1;
    }
}

static void csay_re_states_init(CsayReStates* s) {
    s->a = NULL;
    s->n = 0;
    s->cap = 0;
}

static void csay_re_states_push(CsayReStates* s, int end, CsayReCaps* caps) {
    if (s->n >= CSAY_RE_STATE_MAX) return;
    if (s->n == s->cap) {
        s->cap = s->cap == 0 ? 1 : s->cap * 2;
        CsayReState* expanded = (CsayReState*)csay_alloc(sizeof(CsayReState) * s->cap);
        if (s->n > 0) memcpy(expanded, s->a, sizeof(CsayReState) * s->n);
        s->a = expanded;
    }
    s->a[s->n].end = end;
    s->a[s->n].caps = *caps;
    s->n++;
}

static void csay_re_match_node(CsayReNode* node, const char* t, int tn, CsayReState in, CsayReStates* out);

static void csay_re_match_repeat(CsayReNode* node, const char* t, int tn, CsayReState in, int count, CsayReStates* out) {
    if (count > 4096) return;
    if (node->lazy && count >= node->min) csay_re_states_push(out, in.end, &in.caps);
    if (node->max < 0 || count < node->max) {
        CsayReStates tmp;
        csay_re_states_init(&tmp);
        csay_re_match_node(node->a, t, tn, in, &tmp);
        for (int i = 0; i < tmp.n; i++) {
            if (tmp.a[i].end == in.end) continue;
            csay_re_match_repeat(node, t, tn, tmp.a[i], count + 1, out);
        }
    }
    if (!node->lazy && count >= node->min) csay_re_states_push(out, in.end, &in.caps);
}

static void csay_re_match_node(CsayReNode* node, const char* t, int tn, CsayReState in, CsayReStates* out) {
    if (node == NULL || node->kind == CSAY_RE_EMPTY) {
        csay_re_states_push(out, in.end, &in.caps);
        return;
    }
    switch (node->kind) {
    case CSAY_RE_SEQ: {
        CsayReStates mid;
        csay_re_states_init(&mid);
        csay_re_match_node(node->a, t, tn, in, &mid);
        for (int i = 0; i < mid.n; i++) csay_re_match_node(node->b, t, tn, mid.a[i], out);
        return;
    }
    case CSAY_RE_ALT:
        csay_re_match_node(node->a, t, tn, in, out);
        csay_re_match_node(node->b, t, tn, in, out);
        return;
    case CSAY_RE_GROUP: {
        CsayReStates tmp;
        csay_re_states_init(&tmp);
        csay_re_match_node(node->a, t, tn, in, &tmp);
        for (int i = 0; i < tmp.n; i++) {
            if (node->cap > 0 && node->cap < CSAY_RE_CAP_MAX) {
                tmp.a[i].caps.a[node->cap][0] = in.end;
                tmp.a[i].caps.a[node->cap][1] = tmp.a[i].end;
            }
            csay_re_states_push(out, tmp.a[i].end, &tmp.a[i].caps);
        }
        return;
    }
    case CSAY_RE_REPEAT:
        csay_re_match_repeat(node, t, tn, in, 0, out);
        return;
    case CSAY_RE_LIT:
        if (in.end + node->litlen <= tn && memcmp(t + in.end, node->lit, (size_t)node->litlen) == 0) {
            in.end += node->litlen;
            csay_re_states_push(out, in.end, &in.caps);
        }
        return;
    case CSAY_RE_DOT: {
        int l = csay_re_seq(t, tn, in.end);
        if (l > 0) {
            in.end += l;
            csay_re_states_push(out, in.end, &in.caps);
        }
        return;
    }
    case CSAY_RE_CLASS: {
        int np = csay_re_class_next(t, tn, in.end, node->cls, node->clslen, node->neg);
        if (np >= 0) csay_re_states_push(out, np, &in.caps);
        return;
    }
    case CSAY_RE_BOL:
        if (in.end == 0) csay_re_states_push(out, in.end, &in.caps);
        return;
    case CSAY_RE_EOL:
        if (in.end == tn) csay_re_states_push(out, in.end, &in.caps);
        return;
    case CSAY_RE_LOOK:
    case CSAY_RE_NLOOK: {
        CsayRePos tmp;
        csay_re_pos_init(&tmp);
        csay_re_positions(node->a, t, tn, in.end, &tmp);
        if ((node->kind == CSAY_RE_LOOK) == (tmp.n > 0)) csay_re_states_push(out, in.end, &in.caps);
        return;
    }
    case CSAY_RE_LOOKBE:
    case CSAY_RE_NLOOKBE: {
        int found = 0;
        for (int s = 0; s <= in.end && !found; ) {
            CsayRePos tmp;
            csay_re_pos_init(&tmp);
            csay_re_positions(node->a, t, tn, s, &tmp);
            for (int i = 0; i < tmp.n; i++) if (csay_re_pos_data(&tmp)[i] == in.end) { found = 1; break; }
            if (found || s == in.end) break;
            int l = csay_re_seq(t, tn, s);
            s += l > 0 ? l : 1;
        }
        if ((node->kind == CSAY_RE_LOOKBE) == (found != 0)) csay_re_states_push(out, in.end, &in.caps);
        return;
    }
    default:
        return;
    }
}

typedef struct { int start; int end; } CsayReSpan;

static int csay_re_next(CsayReNode* root, CsayStr text, int* cursor, CsayReSpan* span) {
    int start = *cursor;
    CsayRegion* region = csay_region_top;
    CsayRegionMark mark = csay_region_mark(region);
    while (start >= 0 && start <= text.n) {
        CsayRePos out;
        csay_re_pos_init(&out);
        csay_re_positions(root, text.p, (int)text.n, start, &out);
        if (out.n > 0) {
            span->start = start;
            span->end = csay_re_pos_data(&out)[0];
            if (span->end > start) *cursor = span->end;
            else if (start == text.n) *cursor = -1;
            else *cursor = start + csay_re_seq(text.p, (int)text.n, start);
            csay_region_rewind(region, mark);
            return 1;
        }
        csay_region_rewind(region, mark);
        if (start == text.n) break;
        int l = csay_re_seq(text.p, (int)text.n, start);
        start += l > 0 ? l : 1;
    }
    *cursor = -1;
    return 0;
}

static CsayInt csay_regex_search(CsayStr text, CsayStr pat, CsayInt* endOut) {
    CsayRegion* region = csay_region_begin();
    int pi = 0;
    CsayReNode* root = csay_re_parse_alt(pat.p, (int)pat.n, &pi);
    int cursor = 0;
    CsayReSpan span;
    int found = csay_re_next(root, text, &cursor, &span);
    csay_region_end(region);
    if (!found) return -1;
    *endOut = span.end;
    return span.start;
}

static CsayBool csay_regex_match(CsayStr text, CsayStr pat) {
    CsayInt end = 0;
    return csay_regex_search(text, pat, &end) >= 0;
}

static CsayInt csay_regex_find(CsayStr text, CsayStr pat) {
    CsayInt end = 0;
    CsayInt at = csay_regex_search(text, pat, &end);
    if (at < 0) return -1;
    return csay_utf8_len(csay_str(text.p, at));
}

static CsayStr csay_regex_match_text(CsayStr text, CsayStr pat) {
    CsayInt end = 0;
    CsayInt at = csay_regex_search(text, pat, &end);
    if (at < 0) return csay_str("", 0);
    CsayInt n = end - at;
    char* p = (char*)csay_alloc(n + 1);
    memcpy(p, text.p + at, (size_t)n);
    p[n] = 0;
    return csay_str(p, n);
}

static CsayStr csay_regex_escape(CsayStr text) {
    char* p = (char*)csay_alloc(text.n * 2 + 1);
    CsayInt n = 0;
    for (CsayInt i = 0; i < text.n; i++) {
        char c = text.p[i];
        if (c == '\\' || c == '^' || c == '$' || c == '|' || c == '?' || c == '*' || c == '.' ||
            c == '+' || c == '(' || c == ')' || c == '[' || c == ']' || c == '{' || c == '}') {
            p[n++] = '\\';
        }
        p[n++] = c;
    }
    p[n] = 0;
    return csay_str(p, n);
}

static CsayStr csay_regex_slice(CsayStr text, int at, int end) {
    int n = end - at;
    char* p = (char*)csay_alloc(n + 1);
    memcpy(p, text.p + at, (size_t)n);
    p[n] = 0;
    return csay_str(p, n);
}

static CsayList* csay_regex_captures(CsayStr text, CsayStr pat) {
    CsayList* list = csay_list_new(sizeof(CsayStr));
    CsayRegion* region = csay_region_begin();
    csay_re_group_seq = 0;
    int pi = 0;
    CsayReNode* root = csay_re_parse_alt(pat.p, (int)pat.n, &pi);
    int groups = csay_re_group_seq;
    int found = -1;
    int end = 0;
    CsayReCaps caps;
    csay_re_caps_init(&caps);
    int start = 0;
    CsayRegionMark mark = csay_region_mark(region);
    while (start <= text.n) {
        CsayReState in;
        in.end = start;
        csay_re_caps_init(&in.caps);
        CsayReStates out;
        csay_re_states_init(&out);
        csay_re_match_node(root, text.p, (int)text.n, in, &out);
        if (out.n > 0) {
            found = start;
            end = out.a[0].end;
            caps = out.a[0].caps;
            break;
        }
        csay_region_rewind(region, mark);
        if (start == text.n) break;
        int l = csay_re_seq(text.p, (int)text.n, start);
        start += l > 0 ? l : 1;
    }
    csay_region_end(region);
    if (found < 0) return list;
    csay_list_push_str(list, csay_regex_slice(text, found, end));
    for (int i = 1; i <= groups && i < CSAY_RE_CAP_MAX; i++) {
        if (caps.a[i][0] >= 0 && caps.a[i][1] >= caps.a[i][0]) {
            csay_list_push_str(list, csay_regex_slice(text, caps.a[i][0], caps.a[i][1]));
        } else {
            csay_list_push_str(list, csay_str("", 0));
        }
    }
    return list;
}

static CsayList* csay_re_all_spans(CsayStr text, CsayStr pat) {
    int pi = 0;
    CsayReNode* root = csay_re_parse_alt(pat.p, (int)pat.n, &pi);
    CsayList* matches = csay_list_new(sizeof(CsayReSpan));
    int cursor = 0;
    CsayReSpan span;
    while (csay_re_next(root, text, &cursor, &span)) csay_list_add(matches, &span);
    return matches;
}

static CsayList* csay_regex_split(CsayStr text, CsayStr pat) {
    CsayRegion* region = csay_region_begin();
    CsayList* matches = csay_re_all_spans(text, pat);
    const CsayReSpan* spans = (const CsayReSpan*)matches->data;
    csay_region_top = region->prev;
    CsayList* list = csay_list_new_with_capacity(sizeof(CsayStr), matches->len + 1);
    int last = 0;
    for (CsayInt i = 0; i < matches->len; i++) {
        csay_list_push_str(list, csay_regex_slice(text, last, spans[i].start));
        last = spans[i].end;
    }
    csay_list_push_str(list, csay_regex_slice(text, last, (int)text.n));
    csay_region_end(region);
    return list;
}

static CsayList* csay_regex_match_all_text(CsayStr text, CsayStr pat) {
    CsayRegion* region = csay_region_begin();
    CsayList* matches = csay_re_all_spans(text, pat);
    const CsayReSpan* spans = (const CsayReSpan*)matches->data;
    csay_region_top = region->prev;
    CsayList* list = csay_list_new_with_capacity(sizeof(CsayStr), matches->len);
    for (CsayInt i = 0; i < matches->len; i++) {
        csay_list_push_str(list, csay_regex_slice(text, spans[i].start, spans[i].end));
    }
    csay_region_end(region);
    return list;
}

static CsayList* csay_regex_find_all(CsayStr text, CsayStr pat) {
    CsayRegion* region = csay_region_begin();
    CsayList* matches = csay_re_all_spans(text, pat);
    const CsayReSpan* spans = (const CsayReSpan*)matches->data;
    csay_region_top = region->prev;
    CsayList* list = csay_list_new_with_capacity(sizeof(CsayInt), matches->len);
    int previous = 0;
    CsayInt index = 0;
    for (CsayInt i = 0; i < matches->len; i++) {
        int start = spans[i].start;
        index += csay_utf8_len(csay_str(text.p + previous, start - previous));
        csay_list_push_int(list, index);
        previous = start;
    }
    csay_region_end(region);
    return list;
}

static CsayStr csay_regex_replace(CsayStr text, CsayStr pat, CsayStr rep) {
    CsayInt end = 0;
    CsayInt at = csay_regex_search(text, pat, &end);
    if (at < 0) {
        char* q = (char*)csay_alloc(text.n + 1);
        memcpy(q, text.p, (size_t)text.n);
        q[text.n] = 0;
        return csay_str(q, text.n);
    }
    CsayInt total = at + rep.n + (text.n - end);
    char* p = (char*)csay_alloc(total + 1);
    memcpy(p, text.p, (size_t)at);
    memcpy(p + at, rep.p, (size_t)rep.n);
    memcpy(p + at + rep.n, text.p + end, (size_t)(text.n - end));
    p[total] = 0;
    return csay_str(p, total);
}

static CsayStr csay_regex_replace_all(CsayStr text, CsayStr pat, CsayStr rep) {
    CsayRegion* region = csay_region_begin();
    CsayList* matches = csay_re_all_spans(text, pat);
    const CsayReSpan* spans = (const CsayReSpan*)matches->data;
    CsayInt total = text.n;
    for (CsayInt i = 0; i < matches->len; i++) {
        total += rep.n - (spans[i].end - spans[i].start);
    }
    csay_region_top = region->prev;
    char* out = (char*)csay_alloc(total + 1);
    CsayInt ci = 0;
    CsayInt oi = 0;
    for (CsayInt i = 0; i < matches->len; i++) {
        CsayInt len = spans[i].start - ci;
        memcpy(out + oi, text.p + ci, (size_t)len);
        oi += len;
        memcpy(out + oi, rep.p, (size_t)rep.n);
        oi += rep.n;
        ci = spans[i].end;
    }
    memcpy(out + oi, text.p + ci, (size_t)(text.n - ci));
    oi += text.n - ci;
    out[oi] = 0;
    csay_region_end(region);
    return csay_str(out, oi);
}
`;
