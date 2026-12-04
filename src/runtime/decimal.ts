// 十进制：128 位定点小数，内部用 5 个 10^9 进制 limb 保存，固定 9 位小数。
// 不用二进制浮点模拟，加减乘除都对 9 位小数截断，与 C# 的 Csay十进制 保持一致。

export const RUNTIME_DECIMAL_C = String.raw`
typedef struct { int neg; uint32_t v[5]; } CsayDec;

static const uint32_t CSAY_DEC_BASE = 1000000000u;

static CsayDec csay_dec_zero(void) {
    CsayDec a;
    a.neg = 0;
    a.v[0] = a.v[1] = a.v[2] = a.v[3] = a.v[4] = 0;
    return a;
}

static void csay_dec_norm(CsayDec* a) {
    int i;
    for (i = 4; i >= 0; i--) {
        if (a->v[i] != 0) break;
    }
    if (i < 0) {
        a->neg = 0;
        return;
    }
    a->neg = a->neg < 0 ? -1 : 1;
}

static void csay_dec_set_u64(CsayDec* a, uint64_t x) {
    int i;
    *a = csay_dec_zero();
    for (i = 0; i < 5 && x > 0; i++) {
        a->v[i] = (uint32_t)(x % CSAY_DEC_BASE);
        x /= CSAY_DEC_BASE;
    }
    a->neg = 1;
}

static CsayDec csay_dec_from_text(CsayStr s);

static CsayDec csay_dec_from_long(CsayInt x) {
    CsayDec a = csay_dec_zero();
    CsayDec t;
    uint64_t u = x < 0 ? (uint64_t)(-(x + 1)) + 1u : (uint64_t)x;
    int i;
    csay_dec_set_u64(&t, u);
    for (i = 0; i < 4; i++) a.v[i + 1] = t.v[i];
    a.neg = x < 0 ? -1 : (u == 0 ? 0 : 1);
    return a;
}

static CsayDec csay_dec_from_double(double x) {
    char buf[64];
    snprintf(buf, sizeof(buf), "%.9f", x);
    return csay_dec_from_text(csay_lit(buf));
}

static CsayDec csay_dec_from_text(CsayStr s) {
    CsayDec a = csay_dec_zero();
    int i = 0, neg = 1, seen = 0;
    uint32_t frac = 0;
    int fracDigits = 0;
    int inFrac = 0;
    while (i < (int)s.n) {
        char c = s.p[i];
        if (c == '-' && !seen) { neg = -1; i++; continue; }
        if (c == '+' && !seen) { i++; continue; }
        if (c == '_' || c == ' ') { i++; continue; }
        if (c == '.') { inFrac = 1; seen = 1; i++; continue; }
        if (c < '0' || c > '9') break;
        seen = 1;
        if (inFrac) {
            if (fracDigits >= 9) { i++; continue; }
            frac = frac * 10u + (uint32_t)(c - '0');
            fracDigits++;
            i++;
            continue;
        }
        {
            uint64_t carry = (uint64_t)(c - '0');
            int k;
            for (k = 1; k < 5; k++) {
                uint64_t cur = (uint64_t)a.v[k] * 10u + carry;
                a.v[k] = (uint32_t)(cur % CSAY_DEC_BASE);
                carry = cur / CSAY_DEC_BASE;
            }
        }
        i++;
    }
    while (fracDigits < 9) {
        frac *= 10u;
        fracDigits++;
    }
    a.v[0] = frac;
    a.neg = neg;
    csay_dec_norm(&a);
    return a;
}

static int csay_dec_cmp_abs(const CsayDec* a, const CsayDec* b) {
    int i;
    for (i = 4; i >= 0; i--) {
        if (a->v[i] != b->v[i]) return a->v[i] < b->v[i] ? -1 : 1;
    }
    return 0;
}

static int csay_dec_cmp(CsayDec a, CsayDec b) {
    if (a.neg != b.neg) return a.neg < b.neg ? -1 : 1;
    if (a.neg == 0) return 0;
    return csay_dec_cmp_abs(&a, &b) * a.neg;
}

static CsayDec csay_dec_add_abs(CsayDec a, CsayDec b) {
    CsayDec r = csay_dec_zero();
    uint64_t carry = 0;
    int i;
    for (i = 0; i < 5; i++) {
        uint64_t cur = (uint64_t)a.v[i] + b.v[i] + carry;
        r.v[i] = (uint32_t)(cur % CSAY_DEC_BASE);
        carry = cur / CSAY_DEC_BASE;
    }
    r.neg = 1;
    return r;
}

static CsayDec csay_dec_sub_abs(CsayDec a, CsayDec b) {
    CsayDec r = csay_dec_zero();
    int64_t borrow = 0;
    int i;
    for (i = 0; i < 5; i++) {
        int64_t cur = (int64_t)a.v[i] - (int64_t)b.v[i] - borrow;
        if (cur < 0) { cur += CSAY_DEC_BASE; borrow = 1; }
        else borrow = 0;
        r.v[i] = (uint32_t)cur;
    }
    r.neg = 1;
    return r;
}

static CsayDec csay_dec_add(CsayDec a, CsayDec b) {
    CsayDec r;
    if (a.neg == 0) return b;
    if (b.neg == 0) return a;
    if (a.neg == b.neg) {
        r = csay_dec_add_abs(a, b);
        r.neg = a.neg;
    } else if (csay_dec_cmp_abs(&a, &b) >= 0) {
        r = csay_dec_sub_abs(a, b);
        r.neg = a.neg;
    } else {
        r = csay_dec_sub_abs(b, a);
        r.neg = b.neg;
    }
    csay_dec_norm(&r);
    return r;
}

static CsayDec csay_dec_neg(CsayDec a) {
    a.neg = -a.neg;
    return a;
}

static CsayInt csay_dec_sign(CsayDec a) {
    if (a.neg < 0) return -1;
    if (a.neg == 0) return 0;
    return 1;
}

static CsayDec csay_dec_abs(CsayDec a) {
    if (a.neg < 0) a.neg = 1;
    return a;
}

static CsayDec csay_dec_sub(CsayDec a, CsayDec b) {
    return csay_dec_add(a, csay_dec_neg(b));
}

static CsayDec csay_dec_mul(CsayDec a, CsayDec b) {
    CsayDec r = csay_dec_zero();
    uint64_t acc[10];
    int i, j;
    for (i = 0; i < 10; i++) acc[i] = 0;
    for (i = 0; i < 5; i++) {
        for (j = 0; j < 5; j++) {
            acc[i + j] += (uint64_t)a.v[i] * (uint64_t)b.v[j];
        }
    }
    for (i = 0; i < 9; i++) {
        acc[i + 1] += acc[i] / CSAY_DEC_BASE;
        acc[i] %= CSAY_DEC_BASE;
    }
    for (i = 0; i < 5; i++) r.v[i] = (uint32_t)acc[i + 1];
    r.neg = (a.neg * b.neg) < 0 ? -1 : 1;
    csay_dec_norm(&r);
    return r;
}

static void csay_dec_mul_small(const uint32_t* a, uint32_t m, uint32_t* out) {
    uint64_t carry = 0;
    int i;
    for (i = 0; i < 5; i++) {
        uint64_t cur = (uint64_t)a[i] * (uint64_t)m + carry;
        out[i] = (uint32_t)(cur % CSAY_DEC_BASE);
        carry = cur / CSAY_DEC_BASE;
    }
    out[5] = (uint32_t)carry;
}

static int csay_dec_cmp6(const uint32_t* a, const uint32_t* b) {
    int i;
    for (i = 5; i >= 0; i--) {
        if (a[i] != b[i]) return a[i] < b[i] ? -1 : 1;
    }
    return 0;
}

static void csay_dec_sub6(uint32_t* a, const uint32_t* b) {
    int64_t borrow = 0;
    int i;
    for (i = 0; i < 6; i++) {
        int64_t cur = (int64_t)a[i] - (int64_t)b[i] - borrow;
        if (cur < 0) { cur += CSAY_DEC_BASE; borrow = 1; }
        else borrow = 0;
        a[i] = (uint32_t)cur;
    }
}

static CsayDec csay_dec_div(CsayDec a, CsayDec b) {
    CsayDec r = csay_dec_zero();
    uint32_t n[6], d[5], rem[6], q[6], p[6];
    int i, j;
    if (b.neg == 0) return r;
    if (a.neg == 0) return r;
    n[0] = 0;
    for (i = 0; i < 5; i++) { n[i + 1] = a.v[i]; d[i] = b.v[i]; }
    for (i = 0; i < 6; i++) { rem[i] = 0; q[i] = 0; }
    for (i = 5; i >= 0; i--) {
        for (j = 5; j > 0; j--) rem[j] = rem[j - 1];
        rem[0] = n[i];
        {
            uint32_t lo = 0, hi = CSAY_DEC_BASE - 1, best = 0;
            while (lo <= hi) {
                uint32_t mid = lo + (hi - lo) / 2u;
                csay_dec_mul_small(d, mid, p);
                if (csay_dec_cmp6(p, rem) <= 0) {
                    best = mid;
                    if (mid == CSAY_DEC_BASE - 1) break;
                    lo = mid + 1;
                } else {
                    if (mid == 0) break;
                    hi = mid - 1;
                }
            }
            csay_dec_mul_small(d, best, p);
            csay_dec_sub6(rem, p);
            q[i] = best;
        }
    }
    for (i = 0; i < 5; i++) r.v[i] = q[i];
    r.neg = (a.neg * b.neg) < 0 ? -1 : 1;
    csay_dec_norm(&r);
    return r;
}

static CsayDec csay_dec_mod(CsayDec a, CsayDec b) {
    CsayDec q = csay_dec_div(a, b);
    return csay_dec_sub(a, csay_dec_mul(q, b));
}

static CsayStr csay_dec_to_text(CsayDec a) {
    char buf[64];
    char tmp[64];
    int ti = 0, bi = 0, i;
    int top = 4;
    while (top > 0 && a.v[top] == 0) top--;
    if (a.neg < 0 && (top > 0 || a.v[0] != 0)) buf[bi++] = '-';
    if (top == 0) {
        buf[bi++] = '0';
    } else {
        int p;
        {
            uint32_t x = a.v[top];
            ti = 0;
            do { tmp[ti++] = (char)('0' + x % 10u); x /= 10u; } while (x > 0);
            while (ti > 0) buf[bi++] = tmp[--ti];
        }
        for (i = top - 1; i >= 1; i--) {
            uint32_t x = a.v[i];
            for (p = 100000000; p > 0; p /= 10) {
                buf[bi++] = (char)('0' + (x / (uint32_t)p) % 10u);
            }
        }
    }
    if (a.v[0] != 0) {
        int end = 8;
        buf[bi++] = '.';
        for (i = 8; i >= 0; i--) {
            uint32_t div = 1;
            int k;
            for (k = 0; k < i; k++) div *= 10u;
            tmp[8 - i] = (char)('0' + (a.v[0] / div) % 10u);
        }
        while (end > 0 && tmp[end] == '0') end--;
        for (i = 0; i <= end; i++) buf[bi++] = tmp[i];
    }
    {
        char* out = (char*)csay_alloc(bi + 1);
        memcpy(out, buf, (size_t)bi);
        out[bi] = 0;
        return csay_str(out, bi);
    }
}

static CsayInt csay_dec_to_long(CsayDec a) {
    uint64_t acc = 0;
    int i;
    for (i = 4; i >= 1; i--) {
        if (acc > (UINT64_MAX - (uint64_t)a.v[i]) / CSAY_DEC_BASE) { acc = UINT64_MAX; break; }
        acc = acc * CSAY_DEC_BASE + a.v[i];
    }
    if (acc > (uint64_t)INT64_MAX) acc = (uint64_t)INT64_MAX;
    return a.neg < 0 ? -(CsayInt)acc : (CsayInt)acc;
}

static double csay_dec_to_double(CsayDec a) {
    CsayStr s = csay_dec_to_text(a);
    return strtod(s.p, NULL);
}

static CsayDec csay_dec_trunc(CsayDec a) {
    a.v[0] = 0;
    csay_dec_norm(&a);
    return a;
}

static CsayDec csay_dec_floor(CsayDec a) {
    CsayDec t = csay_dec_trunc(a);
    if (a.neg && a.v[0] != 0) t = csay_dec_sub(t, csay_dec_from_long(1));
    return t;
}

static CsayDec csay_dec_ceil(CsayDec a) {
    CsayDec t = csay_dec_trunc(a);
    if (!a.neg && a.v[0] != 0) t = csay_dec_add(t, csay_dec_from_long(1));
    return t;
}

static CsayDec csay_dec_round(CsayDec a) {
    CsayDec h = csay_dec_zero();
    CsayDec t;
    h.v[0] = 500000000u;
    if (a.neg) {
        t = csay_dec_sub(csay_dec_neg(a), h);
        if (t.neg) return csay_dec_zero();
        t = csay_dec_trunc(t);
        t = csay_dec_neg(t);
        csay_dec_norm(&t);
        return t;
    }
    t = csay_dec_add(a, h);
    return csay_dec_trunc(t);
}

static CsayAny csay_any_decimal(CsayDec v) {
    return csay_any_text(csay_dec_to_text(v));
}
`
