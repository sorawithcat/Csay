/* 由 tools/导出运行时.mjs 生成，勿手改 */
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <stdbool.h>
#include <math.h>
#include <setjmp.h>
#include <time.h>
#include <sys/stat.h>
#ifdef _WIN32
#include <direct.h>
#include <io.h>
#include <wchar.h>
#else
#include <unistd.h>
#include <dirent.h>
#endif

typedef int64_t CsayInt;
typedef float CsayFloat32;
typedef double CsayFloat;
typedef bool CsayBool;

typedef struct { const char* p; int64_t n; } CsayStr;
typedef struct { int64_t len; int64_t elem; } CsayArrayHead;

typedef struct { CsayStr msg; CsayInt kind; CsayInt ok; } CsayError;
typedef struct { const char* desc; } CsayContainerType;
typedef struct {
    int tag;
    union {
        CsayInt i; CsayFloat f; CsayFloat32 f32; CsayBool b; CsayStr s; void* p;
        struct { void* data; const CsayContainerType* type; } container;
    } u;
} CsayAny;

#define CSAY_ERR_BASE 0
#define CSAY_ERR_ARG 1
#define CSAY_ERR_STATE 2
#define CSAY_ERR_FILE 3
#define CSAY_ERR_INDEX 4
#define CSAY_ERR_FORMAT 5
#define CSAY_ERR_CANCEL 6
#define CSAY_ERR_TIMEOUT 7

/* ---------------- Windows 控制台适配 ---------------- */

/* 不引 windows.h，直接声明要用的 API，这样 TCC 和 clang 都能编 */
#ifdef _WIN32
__declspec(dllimport) int __stdcall SetConsoleOutputCP(unsigned int cp);
__declspec(dllimport) int __stdcall SetConsoleCP(unsigned int cp);
__declspec(dllimport) wchar_t* __stdcall GetCommandLineW(void);
__declspec(dllimport) int __stdcall MultiByteToWideChar(unsigned int cp, unsigned long flags,
    const char* str, int len, wchar_t* out, int outLen);
__declspec(dllimport) int __stdcall WideCharToMultiByte(unsigned int cp, unsigned long flags,
    const wchar_t* str, int len, char* out, int outLen, const char* def, int* used);
__declspec(dllimport) void* __stdcall GetStdHandle(unsigned long which);
__declspec(dllimport) int __stdcall GetConsoleMode(void* handle, unsigned long* mode);
__declspec(dllimport) int __stdcall ReadConsoleW(void* handle, wchar_t* buf, unsigned long len, unsigned long* read, void* reserved);
#endif

/**
 * 程序启动时把控制台输入、输出都切成 UTF-8。
 * 只改输出的话，控制台按 GBK 交给 fgetc，读进来的中文不是合法 UTF-8，
 * 再打印出来就是空白或乱码。
 */
static void csay_win_init(void) {
#ifdef _WIN32
    SetConsoleOutputCP(65001);
    SetConsoleCP(65001);
#endif
    srand((unsigned)time(NULL));
}

/**
 * 程序结束时的收尾。
 * 双击 exe 时控制台窗口会在程序退出后立刻关闭，用户根本看不到输出。
 * 用环境变量区分：csay.bat / 运行.bat 会设 CSAY_NO_PAUSE=1，
 * 双击启动时没有这个变量，就停一下等回车。
 * （不用 GetConsoleProcessList，TCC 的导入库里没有这个符号）
 */
static void csay_win_finish(void) {
#ifdef _WIN32
    const char* noPause = getenv("CSAY_NO_PAUSE");
    if (noPause != NULL) return;
    printf("\n按回车键退出...");
    fflush(stdout);
    int ch = getchar();
    (void)ch;
#endif
}

static CsayStr csay_str(const char* p, int64_t n) {
    CsayStr s; s.p = p; s.n = n; return s;
}

/* 自举编译器生成的 C 用这个把 C 字符串字面量变成 CsayStr */
static CsayStr csay_lit(const char* p) {
    return csay_str(p, (int64_t)strlen(p));
}

static CsayError csay_error(CsayStr msg, CsayInt kind);
static CsayStr csay_char_of_code(CsayInt cp);
static CsayStr csay_any_to_str(CsayAny v);
static void csay_throw_error(CsayError e);
static void csay_throw(CsayStr msg);
/* ---------------- 区域分配 ---------------- */
/* 区域内的分配整块回收，不单块 free。适合循环里处理临时数据。 */

typedef struct CsayChunk {
    char* mem;
    int64_t used;
    int64_t cap;
    struct CsayChunk* next;
} CsayChunk;

typedef struct CsayRegion {
    CsayChunk* chunks;
    CsayChunk* spare;
    struct CsayRegion* prev;
} CsayRegion;

static CsayRegion* csay_region_top = NULL;
/* 文本不可变。下标游标不持有 GC 根，内存可复用前清空有效项。 */
typedef struct { CsayStr text; CsayInt length, index, offset; } CsayTextCursor;
static CsayTextCursor csay_text_cursors[4];
static unsigned csay_text_count, csay_text_next;
/* 深复制时分配目标会暂时切到父区域，此时源区域仍然存活。 */
static int csay_region_depth = 0;

/* 保守垃圾回收：只管理非区域分配；区域内的块仍由区域整块释放。 */
typedef struct CsayGCBlock {
    int64_t size;
    int64_t mark;
    struct CsayGCBlock* next;
} CsayGCBlock;

typedef struct {
    void* p;
    int64_t n;
} CsayGCRoot;

static CsayGCBlock* csay_gc_blocks = NULL;
static CsayGCBlock** csay_gc_index = NULL;
static int64_t csay_gc_index_count = 0;
static int64_t csay_gc_index_cap = 0;
static uintptr_t csay_gc_first_address;
static uintptr_t csay_gc_end_address;
static CsayGCBlock* csay_gc_pending = NULL;
static int64_t csay_gc_block_count = 0;
static int64_t csay_gc_bytes = 0;
static int64_t csay_gc_threshold = 8 * 1024 * 1024;
static char* csay_gc_stack_bottom = NULL;
static int csay_gc_running = 0;
static CsayGCRoot* csay_gc_roots = NULL;
static int64_t csay_gc_root_count = 0;
static int64_t csay_gc_root_cap = 0;

static void csay_gc_add_root(void* p, int64_t n) {
    if (csay_gc_root_count == csay_gc_root_cap) {
        int64_t cap = csay_gc_root_cap == 0 ? 64 : csay_gc_root_cap * 2;
        CsayGCRoot* next = (CsayGCRoot*)realloc(csay_gc_roots, (size_t)(cap * (int64_t)sizeof(CsayGCRoot)));
        if (next == NULL) return;
        csay_gc_roots = next;
        csay_gc_root_cap = cap;
    }
    csay_gc_roots[csay_gc_root_count].p = p;
    csay_gc_roots[csay_gc_root_count].n = n;
    csay_gc_root_count++;
}

static void csay_gc_init(void* bottom) {
    csay_gc_stack_bottom = (char*)bottom;
}

static uintptr_t csay_gc_address(const CsayGCBlock* block) {
    return (uintptr_t)(block + 1);
}

static int csay_gc_cmp_block(const void* a, const void* b) {
    uintptr_t da = csay_gc_address(*(CsayGCBlock* const*)a);
    uintptr_t db = csay_gc_address(*(CsayGCBlock* const*)b);
    return da < db ? -1 : (da > db ? 1 : 0);
}

static int csay_gc_reserve_index(int64_t count) {
    if (count <= csay_gc_index_cap && count >= csay_gc_index_cap / 4) return 1;
    int64_t capacity = 64;
    while (capacity < count) capacity *= 2;
    if (capacity == csay_gc_index_cap) return 1;
    CsayGCBlock** next = (CsayGCBlock**)realloc(csay_gc_index, (size_t)capacity * sizeof(*next));
    if (next == NULL) return count <= csay_gc_index_cap;
    csay_gc_index = next;
    csay_gc_index_cap = capacity;
    return 1;
}

static int csay_gc_build_index(void) {
    int64_t count = csay_gc_block_count;
    int64_t sorted = csay_gc_index_count;
    int64_t added = count - sorted;
    // 新块占多数时直接全排序。小批次在索引尾部使用临时空间合并。
    if (added > 0 && added >= sorted) sorted = 0;
    int64_t scratch = sorted == 0 ? 0 : added;
    if (!csay_gc_reserve_index(count + scratch)) {
        if (scratch == 0 || !csay_gc_reserve_index(count)) return 0;
        sorted = 0;
    }
    CsayGCBlock* block = csay_gc_blocks;
    for (int64_t i = sorted; i < count; i++) {
        csay_gc_index[i] = block;
        block = block->next;
    }
    if (count - sorted > 1) {
        qsort(csay_gc_index + sorted, (size_t)(count - sorted), sizeof(*csay_gc_index), csay_gc_cmp_block);
    }
    if (sorted > 0 && sorted < count &&
        csay_gc_address(csay_gc_index[sorted - 1]) > csay_gc_address(csay_gc_index[sorted])) {
        CsayGCBlock** suffix = csay_gc_index + count;
        int64_t right = count - sorted;
        memcpy(suffix, csay_gc_index + sorted, (size_t)right * sizeof(*suffix));
        int64_t left = sorted;
        int64_t end = count;
        while (left > 0 && right > 0) {
            if (csay_gc_address(csay_gc_index[left - 1]) > csay_gc_address(suffix[right - 1])) {
                csay_gc_index[--end] = csay_gc_index[--left];
            } else {
                csay_gc_index[--end] = suffix[--right];
            }
        }
        while (right > 0) csay_gc_index[--end] = suffix[--right];
    }
    csay_gc_index_count = count;
    csay_gc_first_address = csay_gc_address(csay_gc_index[0]);
    CsayGCBlock* last = csay_gc_index[count - 1];
    csay_gc_end_address = csay_gc_address(last) + (uintptr_t)last->size;
    return 1;
}

static void csay_gc_mark_ptr(uintptr_t p) {
    if (p < csay_gc_first_address || p >= csay_gc_end_address) return;
    int64_t lo = 0, hi = csay_gc_index_count;
    while (lo < hi) {
        int64_t mid = lo + (hi - lo) / 2;
        CsayGCBlock* b = csay_gc_index[mid];
        uintptr_t data = csay_gc_address(b);
        if (p < data) {
            hi = mid;
        } else if (p - data >= (uintptr_t)b->size) {
            lo = mid + 1;
        } else {
            if (!b->mark) {
                b->mark = 1;
                b->next = csay_gc_pending;
                csay_gc_pending = b;
            }
            return;
        }
    }
}

static void csay_gc_mark_range(char* a, char* b) {
    if (a > b) { char* t = a; a = b; b = t; }
    uintptr_t start = ((uintptr_t)a + 7) & ~(uintptr_t)7;
    for (char* q = (char*)start; q + 8 <= b; q += 8) {
        uintptr_t v;
        memcpy(&v, q, sizeof v);
        csay_gc_mark_ptr(v);
    }
}

#ifdef CSAY_ASYNC
static void csay_task_roots(void);
#endif

static void csay_gc_collect(void) {
    if (csay_gc_stack_bottom == NULL || csay_gc_running) return;
    /* 区域活动期间，GC 块可能只被区域内存引用，暂不回收。 */
    if (csay_region_depth) return;
    csay_text_count = 0;
    if (csay_gc_block_count == 0) {
        free(csay_gc_index);
        csay_gc_index = NULL;
        csay_gc_index_cap = 0;
        csay_gc_threshold = 4 * 1024 * 1024;
        return;
    }
    csay_gc_running = 1;

    if (!csay_gc_build_index()) {
        csay_gc_threshold = csay_gc_bytes * 2 + 4 * 1024 * 1024;
        csay_gc_running = 0;
        return;
    }
    for (int64_t i = 0; i < csay_gc_root_count; i++) {
        char* p = (char*)csay_gc_roots[i].p;
        csay_gc_mark_range(p, p + csay_gc_roots[i].n);
    }

    jmp_buf regs;
    memset(&regs, 0, sizeof regs);
    setjmp(regs);
    csay_gc_mark_range((char*)&regs, (char*)&regs + (int64_t)sizeof regs);

    char marker = 0;
    char* here = (char*)&marker;
    csay_gc_mark_range(here, csay_gc_stack_bottom);
#ifdef CSAY_ASYNC
    csay_task_roots();
#endif

    // 标记期间借用块的链指针作为待扫描栈，避免递归遍历对象图。
    while (csay_gc_pending != NULL) {
        CsayGCBlock* b = csay_gc_pending;
        csay_gc_pending = b->next;
        char* data = (char*)(b + 1);
        for (int64_t offset = 0; offset + 8 <= b->size; offset += 8) {
            uintptr_t value;
            memcpy(&value, data + offset, sizeof value);
            csay_gc_mark_ptr(value);
        }
    }

    CsayGCBlock* live = NULL;
    int64_t kept = 0;
    for (int64_t i = 0; i < csay_gc_index_count; i++) {
        CsayGCBlock* b = csay_gc_index[i];
        if (b->mark) {
            b->mark = 0;
            b->next = live;
            live = b;
            csay_gc_index[kept++] = b;
        } else {
            csay_gc_bytes -= b->size;
            free(b);
        }
    }

    csay_gc_blocks = live;
    csay_gc_index_count = csay_gc_block_count = kept;
    csay_gc_threshold = csay_gc_bytes * 2 + 4 * 1024 * 1024;
    csay_gc_running = 0;
}

static void* csay_gc_alloc(int64_t n) {
    if (csay_gc_stack_bottom != NULL && !csay_gc_running &&
        csay_gc_bytes + n > csay_gc_threshold) {
        csay_gc_collect();
    }
    CsayGCBlock* b = (CsayGCBlock*)malloc((size_t)((int64_t)sizeof(CsayGCBlock) + n));
    if (b == NULL) return NULL;
    b->size = n;
    b->mark = 0;
    b->next = csay_gc_blocks;
    csay_gc_blocks = b;
    csay_gc_block_count++;
    csay_gc_bytes += n;
    return (void*)(b + 1);
}

static void* csay_alloc(int64_t n) {
    n = (n + 7) & ~7LL;
    if (n <= 0) n = 8;
    if (csay_region_top == NULL) return csay_gc_alloc(n);
    CsayChunk* c = csay_region_top->chunks;
    if (c == NULL || c->used + n > c->cap) {
        CsayChunk** slot = &csay_region_top->spare;
        while (*slot != NULL && (*slot)->cap < n) slot = &(*slot)->next;
        c = *slot;
        if (c != NULL) {
            *slot = c->next;
        } else {
            int64_t cap = 4096;
            while (cap < n) cap *= 2;
            c = (CsayChunk*)malloc(sizeof(CsayChunk));
            c->mem = (char*)malloc((size_t)cap);
            c->cap = cap;
        }
        c->used = 0;
        c->next = csay_region_top->chunks;
        csay_region_top->chunks = c;
    }
    char* p = c->mem + c->used;
    c->used += n;
    return (void*)p;
}

static void* csay_clone(const void* src, int64_t n) {
    void* dst = csay_alloc(n);
    memcpy(dst, src, (size_t)n);
    return dst;
}

static void* csay_array_alloc(int64_t n, int64_t elem) {
    /* 空数组的数据指针也必须落在 GC 块内，才能标记到前面的长度信息。 */
    CsayArrayHead* h = (CsayArrayHead*)csay_alloc((int64_t)sizeof(CsayArrayHead) + (n ? n * elem : 1));
    if (!h) csay_throw_error(csay_error(csay_lit("无法分配数组内存"), CSAY_ERR_STATE));
    h->len = n;
    h->elem = elem;
    return (void*)(h + 1);
}

static int64_t csay_array_len(const void* p) {
    if (p == NULL) return 0;
    return ((const CsayArrayHead*)p)[-1].len;
}

static int64_t csay_array_elem(const void* p) {
    if (p == NULL) return 0;
    return ((const CsayArrayHead*)p)[-1].elem;
}

static void* csay_array_at(void* p, CsayInt i) {
    const CsayArrayHead* h = p ? (const CsayArrayHead*)p - 1 : NULL;
    if (!h || i < 0 || i >= h->len) {
        csay_throw_error(csay_error(csay_lit("下标越界"), CSAY_ERR_INDEX));
        return NULL;
    }
    return (char*)p + i * h->elem;
}

static void csay_array_append(void** pp, int64_t* len, int64_t elem, const void* v) {
    int64_t n = *len;
    void* p = csay_array_alloc(n + 1, elem);
    if (n > 0) memcpy(p, *pp, (size_t)(n * elem));
    memcpy((char*)p + n * elem, v, (size_t)elem);
    *pp = p;
    *len = n + 1;
}

static void csay_array_insert(void** pp, int64_t* len, int64_t elem, int64_t at, const void* v) {
    int64_t n = *len;
    if (at < 0) at = 0;
    if (at > n) at = n;
    void* p = csay_array_alloc(n + 1, elem);
    if (at > 0) memcpy(p, *pp, (size_t)(at * elem));
    memcpy((char*)p + at * elem, v, (size_t)elem);
    if (at < n) memcpy((char*)p + (at + 1) * elem, (char*)*pp + at * elem, (size_t)((n - at) * elem));
    *pp = p;
    *len = n + 1;
}

static void csay_array_remove(void** pp, int64_t* len, int64_t elem, int64_t at) {
    int64_t n = *len;
    if (at < 0 || at >= n) return;
    if (n == 1) {
        *pp = NULL;
        *len = 0;
        return;
    }
    int64_t left = at;
    int64_t right = n - at - 1;
    void* p = csay_array_alloc(n - 1, elem);
    if (left > 0) memcpy(p, *pp, (size_t)(left * elem));
    if (right > 0) memcpy((char*)p + left * elem, (char*)*pp + (at + 1) * elem, (size_t)(right * elem));
    *pp = p;
    *len = n - 1;
}

static CsayRegion* csay_region_begin(void) {
    CsayRegion* r = (CsayRegion*)malloc(sizeof(CsayRegion));
    r->chunks = NULL;
    r->spare = NULL;
    r->prev = csay_region_top;
    csay_region_top = r;
    csay_region_depth++;
    return r;
}

typedef struct { CsayChunk* chunk; int64_t used; } CsayRegionMark;

static CsayRegionMark csay_region_mark(CsayRegion* r) {
    CsayRegionMark mark = { r->chunks, r->chunks == NULL ? 0 : r->chunks->used };
    return mark;
}

/* 临时数据已用完，保留分配块供下一次尝试复用。 */
static void csay_region_rewind(CsayRegion* r, CsayRegionMark mark) {
    csay_text_count = 0;
    while (r->chunks != mark.chunk) {
        CsayChunk* c = r->chunks;
        r->chunks = c->next;
        c->next = r->spare;
        r->spare = c;
    }
    if (mark.chunk != NULL) mark.chunk->used = mark.used;
}

static void csay_free_chunks(CsayChunk* c) {
    while (c != NULL) {
        CsayChunk* next = c->next;
        free(c->mem);
        free(c);
        c = next;
    }
}

static void csay_region_end(CsayRegion* r) {
    csay_text_count = 0;
    csay_region_depth--;
    csay_region_top = r->prev;
    csay_free_chunks(r->chunks);
    csay_free_chunks(r->spare);
    free(r);
}


/* ---------------- 输出 ---------------- */

static int csay_compare_unsigned(uint64_t a, CsayInt b) {
    if (b < 0) return 1;
    return (a > (uint64_t)b) - (a < (uint64_t)b);
}

static void csay_println_int(CsayInt v) { printf("%lld\n", (long long)v); }
static void csay_println_float32(CsayFloat32 v) {
    if (v == (CsayFloat32)(long long)v) printf("%lld\n", (long long)v);
    else printf("%g\n", (double)v);
}
static void csay_println_float(CsayFloat v) {
    if (v == (CsayFloat)(long long)v) printf("%lld\n", (long long)v);
    else printf("%g\n", v);
}
static void csay_println_bool(CsayBool v) { printf("%s\n", v ? "\xE7\x9C\x9F" : "\xE5\x81\x87"); }
#ifdef CSAY_DEBUGGER
/* 每次调用持有自己的帧。仅暂停时读取仍在作用域内的变量。 */
typedef struct { int slot, next; CsayInt start, count; char* path; char* key; } CsayDbgPage;
typedef int (*CsayDbgDump)(const void**, const char*, CsayInt, CsayInt*, CsayDbgPage*);
typedef void (*CsayDbgItem)(const void*, CsayInt, CsayDbgPage*);
typedef volatile struct CsayDbgFrame {
    volatile struct CsayDbgFrame* parent;
    const char *name, *file;
    int line, depth;
    CsayDbgDump dump;
    const void** vars;
} CsayDbgFrame;
static CsayDbgFrame csay_dbg_main = { NULL, "main" };
static CsayDbgFrame* csay_dbg_top = &csay_dbg_main;
static const char* csay_dbg_file = NULL;
static void csay_dbg_enter(CsayDbgFrame* frame, const char* func) {
    frame->parent = csay_dbg_top;
    frame->name = func;
    frame->depth = csay_dbg_top ? csay_dbg_top->depth + 1 : 1;
    csay_dbg_top = frame;
}
static void csay_dbg_leave(void) {
    csay_dbg_top = csay_dbg_top->parent;
}
static void csay_dbg_clear(void) {
    csay_dbg_top->dump = NULL;
    csay_dbg_top->vars = NULL;
}
static void csay_dbg_text(CsayStr value) {
    if (value.p != NULL && value.n > 0) {
        size_t start = 0;
        for (size_t i = 0; i < (size_t)value.n; i++) {
            char ch = value.p[i];
            const char* escape = ch == '\\' ? "\\\\" : ch == '\r' ? "\\r" : ch == '\n' ? "\\n" : NULL;
            if (escape == NULL) continue;
            if (i > start) fwrite(value.p + start, 1, i - start, stderr);
            fputs(escape, stderr);
            start = i + 1;
        }
        if (start < (size_t)value.n) fwrite(value.p + start, 1, (size_t)value.n - start, stderr);
    }
    fputc('\n', stderr);
}
static void csay_dbg_var_str(const char* name, CsayStr value) {
    fprintf(stderr, "##CSAYDBG|V|%s|", name);
    csay_dbg_text(value);
}
/* 每个源文件按需接收有序断点。只跳过能确定不命中的探针。 */
#ifdef _WIN32
__declspec(dllimport) int __stdcall PeekNamedPipe(void*, void*, unsigned long, unsigned long*, unsigned long*, unsigned long*);
#else
#include <poll.h>
#endif
typedef struct CsayDbgLine {
    int line, id, skip, skipped;
    struct CsayDbgLine* pending;
    int repeat, target, modulo;
    const char* subscript;
    int index;
    char op[5], key[161];
} CsayDbgLine;
typedef struct { unsigned revision; int count; CsayDbgLine* lines; } CsayDbgSource;
static CsayDbgLine* csay_dbg_pending;
static unsigned csay_dbg_revision = 1;
static int csay_dbg_fast, csay_dbg_running, csay_dbg_depth;
static int csay_dbg_step, csay_dbg_limit;
#ifdef CSAY_ASYNC
static void csay_dbg_select(void);
static int csay_dbg_selected(void);
static struct CsayFiber* csay_dbg_owner(void);
static int csay_dbg_awaiters;
static CsayDbgFrame* csay_dbg_outer(struct CsayFiber** owner);
#endif
static unsigned csay_dbg_ticks;
static void csay_dbg_init(void) {
    const char* mode = getenv("CSAY_DEBUG_FAST");
    if (mode && !strcmp(mode, "1")) csay_dbg_fast = setvbuf(stdin, NULL, _IONBF, 0) == 0 ? 1 : -1;
}
static int csay_dbg_interrupted(void) {
    if (++csay_dbg_ticks % 64) return 0;
    fflush(stdout);
#ifdef _WIN32
    unsigned long n = 0;
    return !PeekNamedPipe(GetStdHandle((unsigned long)-10), NULL, 0, NULL, &n, NULL) || n != 0;
#else
    struct pollfd fd = { STDIN_FILENO, POLLIN, 0 };
    return poll(&fd, 1, 0) != 0;
#endif
}
static CsayDbgLine* csay_dbg_find(const CsayDbgSource* src, int line) {
    int lo = 0, hi = src->count;
    while (lo < hi) {
        int mid = lo + (hi - lo) / 2;
        if (src->lines[mid].line == line) return src->lines + mid;
        if (src->lines[mid].line < line) lo = mid + 1;
        else hi = mid;
    }
    return NULL;
}
static int csay_dbg_matches(const CsayDbgLine* bp, CsayDbgDump dump, const void** vars) {
    if (!bp->op[0] || !dump) return 1;
    CsayInt value, index = bp->index;
    if (bp->subscript) {
        if (dump(vars, bp->subscript, -1, &index, NULL) != 'i') return 1;
        if (index < 0) return 1;
    }
    int kind = dump(vars, bp->key, index, &value, NULL);
    if (bp->op[0] == 'b') return kind != 'b' || value == bp->target;
    if (kind != 'i') return 1;
    if (bp->modulo > 0) value %= bp->modulo;
    switch (bp->op[0]) {
        case '=': return value == bp->target;
        case '!': return value != bp->target;
        case '<': return bp->op[1] ? value <= bp->target : value < bp->target;
        case '>': return bp->op[1] ? value >= bp->target : value > bp->target;
        default: return 1;
    }
}
static int csay_dbg_candidate(const CsayDbgSource* src, int line, CsayDbgDump dump, const void** vars) {
    CsayDbgLine* bp = csay_dbg_find(src, line);
    if (!bp || bp->skip < 0) return 0;
    if (bp->skipped == 2147483647) return 1;
    if (bp->skip > 0) bp->skip--;
    else {
        if (csay_dbg_matches(bp, dump, vars)) return 1;
        if (!bp->id) return 0;
        /* 满足次数但条件为假，下一次从新周期开始。 */
        bp->skip = bp->repeat;
    }
    if (!bp->skipped) {
        bp->pending = csay_dbg_pending;
        csay_dbg_pending = bp;
    }
    bp->skipped++;
    return 0;
}
/* ! 唤醒正在执行的程序，可能与快照请求或用户输入交错。 */
static int csay_dbg_prefix(void) {
    int c;
    do {
        c = fgetc(stdin);
        if (c == '!') csay_dbg_running = 0;
    } while (c == '!');
    return c;
}
/* 只保留帧上的变量地址。按下标路径重新定位嵌套集合，不向客户端暴露地址。 */
static CsayInt csay_dbg_number(char** cursor) {
    char* p = *cursor;
    while (*p == ' ') p++;
    if (*p < '0' || *p > '9') return -1;
    CsayInt n = 0;
    do {
        if (n > (INT64_MAX - (*p - '0')) / 10) return -1;
        n = n * 10 + (*p++ - '0');
    } while (*p >= '0' && *p <= '9');
    *cursor = p;
    return n;
}
static void csay_dbg_collection(const char* key, int slot, const void* data, CsayInt len, CsayDbgItem item,
                                CsayDbgPage* page, const char* const* fields) {
    if (!page) {
        fprintf(stderr, "##CSAYDBG|A|%s|%d|%lld\n", key, slot, (long long)len);
        return;
    }
    if (slot != page->slot || !data || len <= 0) return;
    if (*page->path == ' ') {
        CsayInt index = csay_dbg_number(&page->path);
        page->slot = -1;
        if (index >= 0 && index < len) item(data, index, page);
        return;
    }
    if (page->key) {
        if (!fields) return;
        CsayInt i = 0;
        while (i < len && strcmp(fields[i], page->key)) i++;
        page->start = i;
    }
    if (page->start < 0 || page->start >= len || page->count <= 0) return;
    CsayInt n = len - page->start;
    if (n > page->count) n = page->count;
    for (CsayInt i = page->start; i < page->start + n; i++) {
        if (fields) fprintf(stderr, "##CSAYDBG|K|%lld|%s\n", (long long)i, fields[i]);
        item(data, i, NULL);
    }
}
static int csay_dbg_hex(int c) {
    if (c >= '0' && c <= '9') return c - '0';
    if (c >= 'a' && c <= 'f') return c - 'a' + 10;
    exit(1);
}
/* 快照和集合分页必须使用相同的帧序号。原始 v 请求只读取当前栈。 */
typedef struct { CsayDbgFrame* frame; struct CsayFiber* owner; } CsayDbgStack;
static CsayDbgStack csay_dbg_stack(void) {
    CsayDbgStack stack = { csay_dbg_top, NULL };
#ifdef CSAY_ASYNC
    if (csay_dbg_awaiters) stack.owner = csay_dbg_owner();
#endif
    return stack;
}
static CsayDbgFrame* csay_dbg_next(CsayDbgStack* stack) {
    CsayDbgFrame* frame = stack->frame;
    if (!frame) return NULL;
    stack->frame = frame->parent;
#ifdef CSAY_ASYNC
    if (!stack->frame && stack->owner) stack->frame = csay_dbg_outer(&stack->owner);
#endif
    return frame;
}
static void csay_dbg_page(char* p, int mode) {
    CsayInt index = csay_dbg_number(&p);
    CsayDbgPage page;
    page.slot = (int)csay_dbg_number(&p);
    page.start = csay_dbg_number(&p);
    page.count = csay_dbg_number(&p);
    page.path = p;
    page.key = NULL;
    page.next = mode == 'm';
    /* 键和命令分开传输。文本可含换行、分隔符和空字节。 */
    if (mode == 'k') {
        if (page.start < 0 || page.start > 16777216) exit(1);
        page.key = (char*)malloc((size_t)page.start + 1);
        if (!page.key) { perror("csay debugger"); exit(1); }
        for (CsayInt i = 0; i < page.start; i++) {
            int high = csay_dbg_hex(fgetc(stdin));
            page.key[i] = (char)(high * 16 + csay_dbg_hex(fgetc(stdin)));
        }
        page.key[page.start] = 0;
    }
    CsayDbgStack stack = csay_dbg_stack();
    for (CsayDbgFrame* f; (f = csay_dbg_next(&stack)); ) {
        if (!f->file || index-- != 0) continue;
        if (f->dump) f->dump(f->vars, NULL, -1, NULL, &page);
        break;
    }
    free(page.key);
    fputs("##CSAYDBG|E\n", stderr);
    fflush(stderr);
}
static int csay_dbg_command(CsayDbgSource* src, int line, int paused) {
    char buf[256];
    int code;
    csay_dbg_running = 0;
    for (;;) {
        code = csay_dbg_prefix();
        if (code == EOF || !fgets(buf, sizeof buf, stdin)) return 0;
        /* 只有用户发起的单步或继续才改变目标。日志点和条件未命中时保留目标。 */
        if (paused && code == 't') {
            csay_dbg_step = buf[0] == 'c' ? 0 : buf[0];
            csay_dbg_limit = csay_dbg_step == 'i' ? 2147483647 : csay_dbg_top->depth - (csay_dbg_step == 'o');
#ifdef CSAY_ASYNC
            csay_dbg_select();
#endif
            continue;
        }
        if ((code != 'p' && code != 'k' && code != 'm') || !paused) break;
        csay_dbg_page(buf, code);
    }
    if (code == 'v' || code == 'V') return code;
    if (code == 'c') return 0;
    char* end;
    csay_dbg_depth = (int)strtol(buf, &end, 10);
    if (code == 'r' || code == 'R') {
        if (code == 'R') csay_dbg_revision++;
        src->revision = csay_dbg_revision;
        long count = strtol(end, NULL, 10);
        if (count < 0 || count > 2147483647 || (size_t)count > SIZE_MAX / sizeof(CsayDbgLine)) exit(1);
        free(src->lines);
        src->lines = count ? calloc((size_t)count, sizeof(CsayDbgLine)) : NULL;
        if (count && !src->lines) { perror("csay debugger"); exit(1); }
        src->count = (int)count;
        for (int i = 0; i < count; i++) {
            if (!fgets(buf, sizeof buf, stdin)) exit(1);
            CsayDbgLine* bp = src->lines + i;
            int fields = sscanf(buf, "%d %d %d %d %4s %d %d %160s", &bp->line, &bp->id, &bp->skip,
                &bp->repeat, bp->op, &bp->target, &bp->modulo, bp->key);
            if (fields != 3 && fields != 8) exit(1);
            bp->index = -1;
            char* bracket = strchr(bp->key, '[');
            if (bracket) {
                char* close = strchr(bracket + 1, ']');
                if (!close) exit(1);
                *bracket = *close = 0;
                if (bracket[1] >= '0' && bracket[1] <= '9') bp->index = (int)strtol(bracket + 1, NULL, 10);
                else bp->subscript = bracket + 1;
            } else {
                /* 文本常量仅在设置断点时解码，用字节数保留空键和内嵌零。 */
                char* text = strchr(bp->key, '#');
                if (text) {
                    text++;
                    int n = (int)strlen(text);
                    if (n % 2) exit(1);
                    bp->index = n / 2;
                    for (int j = 0; j < n; j += 2)
                        text[j / 2] = (char)(csay_dbg_hex(text[j]) * 16 + csay_dbg_hex(text[j + 1]));
                    text[bp->index] = 0;
                }
            }
        }
    } else if (code == 'g' && *end == ' ') {
        CsayDbgLine* bp = csay_dbg_find(src, line);
        if (bp) bp->skip = (int)strtol(end, NULL, 10);
    }
    csay_dbg_running = csay_dbg_fast == 1;
    return 0;
}
static void csay_dbg_probe(CsayDbgSource* src, const char* file, int line, CsayDbgDump dump, const void** vars) {
    CsayDbgFrame* top = csay_dbg_top;
    top->file = file;
    top->line = line;
    top->dump = dump;
    top->vars = vars;
    int needs_lines = csay_dbg_fast && src->revision != csay_dbg_revision;
    int step = csay_dbg_step && top->depth <= csay_dbg_limit;
#ifdef CSAY_ASYNC
    if (step && !csay_dbg_selected()) step = 0;
#endif
    if (csay_dbg_running && !step && !needs_lines && top->depth > csay_dbg_depth
        && !csay_dbg_interrupted() && !csay_dbg_candidate(src, line, dump, vars)) return;
    fflush(stdout);
    /* 在任何暂停或重配前交还所有文件的增量，当前探针由适配器自己计数。 */
    while (csay_dbg_pending) {
        CsayDbgLine* bp = csay_dbg_pending;
        csay_dbg_pending = bp->pending;
        fprintf(stderr, "##CSAYDBG|H|%d|%d\n", bp->id, bp->skipped);
        bp->skipped = 0;
    }
    int changed = csay_dbg_file == NULL || (file != csay_dbg_file && strcmp(file, csay_dbg_file) != 0);
    fprintf(stderr, "##CSAYDBG|%c%s|%d|%d|%s\n", needs_lines ? 'N' : 'P', step ? "+" : "", line, top->depth, changed ? file : "");
    csay_dbg_file = file;
    fflush(stderr);
    int request = csay_dbg_command(src, line, 0);
    if (!request) return;
#ifdef CSAY_ASYNC
    csay_dbg_awaiters = request == 'V';
#endif
    CsayDbgStack stack = csay_dbg_stack();
    for (CsayDbgFrame* f; (f = csay_dbg_next(&stack)); ) {
        if (!f->file) continue;
        fprintf(stderr, "##CSAYDBG|F|%d|%s|%s\n", f->line, f->name, f->file);
        if (f->dump) f->dump(f->vars, NULL, -1, NULL, NULL);
    }
    fputs("##CSAYDBG|S\n", stderr);
    fflush(stderr);
    csay_dbg_command(src, line, 1);
}
#endif

static void csay_println_str(CsayStr s) {
    if (s.n > 0) fwrite(s.p, 1, (size_t)s.n, stdout);
    fputc('\n', stdout);
}

/* ---------------- 文本 ---------------- */

/* 只用于编译器已确认不观察中间值的循环。容量为零表示原文仍与外部共享。 */
static char* csay_grow_text(CsayStr* prefix, int64_t extra, CsayInt* capacity) {
    if (prefix->n > INT64_MAX - 8 - extra) {
        csay_throw_error(csay_error(csay_lit("拼接后的文本过长"), CSAY_ERR_ARG));
        return NULL;
    }
    int64_t length = prefix->n + extra;
    int64_t cap = *capacity;
    if (cap < 64) cap = 64;
    else if (cap <= (INT64_MAX - 7) / 2) cap *= 2;
    if (cap <= length) cap = length + 1;
    char* p = (char*)csay_alloc(cap);
    if (!p) {
        csay_throw_error(csay_error(csay_lit("拼接文本时内存不足"), CSAY_ERR_STATE));
        return NULL;
    }
    if (prefix->n) memcpy(p, prefix->p, (size_t)prefix->n);
    prefix->p = p;
    *capacity = cap;
    return p;
}

static void csay_append_text(CsayStr* prefix, CsayStr part, CsayInt* capacity) {
    if (!part.n) return;
    char* p = part.n >= *capacity - prefix->n
        ? csay_grow_text(prefix, part.n, capacity) : (char*)prefix->p;
    if (!p) return;
    int64_t length = prefix->n + part.n;
    memcpy(p + prefix->n, part.p, (size_t)part.n);
    p[length] = 0;
    prefix->n = length;
}

static CsayStr csay_join_text(const CsayStr* parts, int count) {
    int64_t n = 0;
    for (int i = 0; i < count; i++) {
        if (n > INT64_MAX - 8 - parts[i].n) {
            csay_throw_error(csay_error(csay_lit("插值后的文本过长"), CSAY_ERR_ARG));
            return csay_str("", 0);
        }
        n += parts[i].n;
    }
    char* p = (char*)csay_alloc(n + 1);
    if (!p) {
        csay_throw_error(csay_error(csay_lit("拼接文本时内存不足"), CSAY_ERR_STATE));
        return csay_str("", 0);
    }
    int64_t pos = 0;
    for (int i = 0; i < count; i++) {
        if (parts[i].n) memcpy(p + pos, parts[i].p, (size_t)parts[i].n);
        pos += parts[i].n;
    }
    p[n] = 0;
    return csay_str(p, n);
}

static CsayStr csay_cat(CsayStr a, CsayStr b) {
    int64_t n = a.n + b.n;
    char* p = (char*)csay_alloc(n + 1);
    if (a.n > 0) memcpy(p, a.p, (size_t)a.n);
    if (b.n > 0) memcpy(p + a.n, b.p, (size_t)b.n);
    p[n] = 0;
    return csay_str(p, n);
}

static int csay_integer_length(uint64_t n) {
    int len = 1;
    while (n >= 100) { n /= 100; len += 2; }
    return len + (n >= 10);
}

static char* csay_write_digits(char* end, uint64_t n, int negative) {
    static const char pairs[] = "0001020304050607080910111213141516171819"
        "2021222324252627282930313233343536373839"
        "4041424344454647484950515253545556575859"
        "6061626364656667686970717273747576777879"
        "8081828384858687888990919293949596979899";
    while (n >= 100) {
        uint64_t q = n / 100;
        unsigned pair = (unsigned)(n - q * 100) * 2;
        *--end = pairs[pair + 1];
        *--end = pairs[pair];
        n = q;
    }
    *--end = pairs[2 * n + 1];
    if (n >= 10) *--end = pairs[2 * n];
    if (negative) *--end = '-';
    return end;
}

static int csay_format_integer(char* buf, size_t cap, uint64_t n, int negative) {
    int len = csay_integer_length(n) + negative;
    if (cap <= (size_t)len) return snprintf(buf, cap, "%s%llu", negative ? "-" : "", (unsigned long long)n);
    csay_write_digits(buf + len, n, negative);
    buf[len] = 0;
    return len;
}

static int csay_format_int(char* buf, size_t cap, CsayInt v) {
    return csay_format_integer(buf, cap, v < 0 ? 0 - (uint64_t)v : (uint64_t)v, v < 0);
}

static int csay_format_float32(char* buf, size_t cap, CsayFloat32 v) {
    if (v == (CsayFloat32)(long long)v) return csay_format_int(buf, cap, (long long)v);
    return snprintf(buf, cap, "%.7g", (double)v);
}

static int csay_format_float_text(char* buf, size_t cap, CsayFloat v) {
    if (v == (CsayFloat)(long long)v) return csay_format_int(buf, cap, (long long)v);
    return snprintf(buf, cap, "%g", v);
}

static CsayStr csay_copy_formatted(const char* buf, int n) {
    char* p = (char*)csay_alloc(n + 1);
    memcpy(p, buf, (size_t)n + 1);
    return csay_str(p, n);
}

static void csay_append_int(CsayStr* prefix, CsayInt v, CsayInt* capacity) {
    uint64_t n = v < 0 ? 0 - (uint64_t)v : (uint64_t)v;
    int len = csay_integer_length(n) + (v < 0);
    char* buf = len >= *capacity - prefix->n
        ? csay_grow_text(prefix, len, capacity) : (char*)prefix->p;
    if (!buf) return;
    prefix->n += len;
    csay_write_digits(buf + prefix->n, n, v < 0);
    buf[prefix->n] = 0;
}

static int csay_format_uint(char* buf, size_t cap, uint64_t v) {
    return csay_format_integer(buf, cap, v, 0);
}

static CsayStr csay_str_of_uint(uint64_t v) {
    char buf[32];
    int n = csay_format_uint(buf, sizeof buf, v);
    return csay_copy_formatted(buf, n);
}

static CsayStr csay_str_of_int(CsayInt v) {
    char buf[32];
    int n = csay_format_int(buf, sizeof buf, v);
    return csay_copy_formatted(buf, n);
}

static CsayStr csay_str_of_float32(CsayFloat32 v) {
    char buf[64];
    int n = csay_format_float32(buf, sizeof buf, v);
    return csay_copy_formatted(buf, n);
}

static CsayStr csay_str_of_float(CsayFloat v) {
    char buf[64];
    int n = csay_format_float_text(buf, sizeof buf, v);
    return csay_copy_formatted(buf, n);
}

static CsayStr csay_str_of_bool(CsayBool v) {
    return v ? csay_str("\xE7\x9C\x9F", 3) : csay_str("\xE5\x81\x87", 3);
}

static CsayAny csay_any_null(void) {
    CsayAny a; a.tag = 0; a.u.i = 0; return a;
}

/* 负数是类实例的动态编号，32 起偶数为枚举、奇数为结构。 */
static CsayAny csay_any_integer(CsayInt v, int tag) {
    CsayAny a; a.tag = tag; a.u.i = v; return a;
}

static int csay_any_is_integer(int tag) {
    return tag == 1 || (tag >= 9 && tag <= 15) || (tag >= 32 && tag % 2 == 0);
}

static CsayAny csay_any_float(CsayFloat v) {
    CsayAny a; a.tag = 2; a.u.f = v; return a;
}

static CsayAny csay_any_float32(CsayFloat32 v) {
    CsayAny a; a.tag = 3; a.u.f32 = v; return a;
}

static CsayAny csay_any_bool(CsayBool v) {
    CsayAny a; a.tag = 4; a.u.b = v; return a;
}

static CsayAny csay_any_text(CsayStr v) {
    CsayAny a; a.tag = 5; a.u.s = v; return a;
}

static CsayAny csay_any_char(CsayInt v) {
    CsayAny a; a.tag = 6; a.u.i = v; return a;
}

static CsayAny csay_any_container(void* v, const CsayContainerType* type) {
    if (!v) return csay_any_null();
    CsayAny a; a.tag = 7; a.u.container.data = v; a.u.container.type = type; return a;
}

static int csay_container_is(CsayAny a, const CsayContainerType* type) {
    return a.tag == 7 && a.u.container.type == type;
}

static void* csay_container_cast(CsayAny a, const CsayContainerType* type) {
    if (!a.tag) return NULL;
    if (!csay_container_is(a, type))
        csay_throw_error(csay_error(csay_lit("任意中的值与目标容器类型不匹配"), CSAY_ERR_BASE));
    return a.u.container.data;
}

static CsayAny csay_any_object(void* v) {
    if (!v) return csay_any_null();
    CsayInt type;
    memcpy(&type, v, sizeof(type));
    CsayAny a; a.tag = -(int)type; a.u.p = v; return a;
}

static CsayAny csay_any_struct(const void* v, int64_t size, int tag) {
    CsayAny a; a.tag = tag; a.u.p = csay_gc_alloc(size);
    if (!a.u.p) csay_throw_error(csay_error(csay_lit("保存结构时内存不足"), CSAY_ERR_STATE));
    memcpy(a.u.p, v, (size_t)size);
    return a;
}

static void csay_any_mismatch(void) {
    csay_throw_error(csay_error(csay_lit("任意 保存的值与目标类型不匹配"), CSAY_ERR_BASE));
}

static CsayStr csay_any_to_str(CsayAny v) {
    switch (v.tag) {
        case 0: return csay_str("\xE7\xA9\xBA", 3);
        case 2: return csay_str_of_float(v.u.f);
        case 3: return csay_str_of_float32(v.u.f32);
        case 4: return csay_str_of_bool(v.u.b);
        case 5: case 8: return v.u.s;
        case 6: return csay_char_of_code(v.u.i);
        case 15: return csay_str_of_uint((uint64_t)v.u.i);
        default: return csay_any_is_integer(v.tag) ? csay_str_of_int(v.u.i) : csay_str("\xE5\xAF\xB9\xE8\xB1\xA1", 6);
    }
}

static void csay_println_any(CsayAny v) {
    csay_println_str(csay_any_to_str(v));
}

static CsayBool csay_str_eq(CsayStr a, CsayStr b) {
    return a.n == b.n && (a.p == b.p || a.n == 0 || memcmp(a.p, b.p, (size_t)a.n) == 0);
}

/* Windows 的 fopen 按 ANSI 编码解释路径，中文路径会失败。
   这里把 UTF-8 转成 UTF-16 走 _wfopen，Linux 下直接用 fopen。 */
#ifdef _WIN32
static int csay_utf8_to_wide(const char* s, wchar_t* out, int cap) {
    int n = MultiByteToWideChar(65001, 0, s, -1, NULL, 0);
    if (n <= 0 || n > cap) return 0;
    return MultiByteToWideChar(65001, 0, s, -1, out, cap) > 0;
}

static CsayStr csay_wide_to_utf8(const wchar_t* w) {
    int bytes = WideCharToMultiByte(65001, 0, w, -1, NULL, 0, NULL, NULL);
    if (bytes <= 1) return csay_lit("");
    char* p = (char*)csay_alloc(bytes);
    WideCharToMultiByte(65001, 0, w, -1, p, bytes, NULL, NULL);
    return csay_str(p, bytes - 1);
}
#endif

static FILE *csay_fopen_utf8(const char *path, const char *mode) {
#ifdef _WIN32
    wchar_t wpath[4096];
    wchar_t wmode[8];
    if (!csay_utf8_to_wide(path, wpath, 4096)) return NULL;
    int k = 0;
    while (mode[k] != 0 && k < 7) { wmode[k] = (wchar_t)mode[k]; k++; }
    wmode[k] = 0;
    return _wfopen(wpath, wmode);
#else
    return fopen(path, mode);
#endif
}

static CsayStr csay_read_file(CsayStr path) {
    char* name = (char*)malloc((size_t)path.n + 1);
    memcpy(name, path.p, (size_t)path.n);
    name[path.n] = 0;
    FILE* f = csay_fopen_utf8(name, "rb");
    free(name);
    if (f == NULL) {
        csay_throw_error(csay_error(csay_str("\xE8\xAF\xBB\xE4\xB8\x8D\xE5\x88\xB0\xE6\x96\x87\xE4\xBB\xB6", 15), CSAY_ERR_FILE));
        return csay_str("", 0);
    }
    fseek(f, 0, SEEK_END);
    long len = ftell(f);
    fseek(f, 0, SEEK_SET);
    char* buf = (char*)csay_alloc(len + 1);
    size_t got = fread(buf, 1, (size_t)len, f);
    fclose(f);
    buf[got] = 0;
    return csay_str(buf, (int64_t)got);
}

/* 把 CsayStr 复制成以 0 结尾的 C 字符串，供 getenv/stat/system 使用 */
static char* csay_cstr(CsayStr s) {
    char* p = (char*)malloc((size_t)s.n + 1);
    if (s.n > 0) memcpy(p, s.p, (size_t)s.n);
    p[s.n] = 0;
    return p;
}

static CsayStr csay_str_copy_c(const char* p) {
    int64_t n = (int64_t)strlen(p);
    char* q = (char*)csay_alloc(n + 1);
    memcpy(q, p, (size_t)n + 1);
    return csay_str(q, n);
}

static CsayInt csay_parse_time_fail(void) {
    csay_throw_error(csay_error(csay_lit("时间格式应为 YYYY-MM-DD[ HH:MM:SS][Z|±HH:MM]"), CSAY_ERR_FORMAT));
    return 0;
}

static CsayInt csay_parse_time(CsayStr s) {
    if (s.n <= 0 || s.n >= 64) return csay_parse_time_fail();
    char buf[64];
    memcpy(buf, s.p, (size_t)s.n);
    buf[s.n] = 0;
    int pos = 0;
    int y = 0, mo = 0, d = 0, h = 0, mi = 0, se = 0;
    int offset = 0;
    int got = sscanf(buf, "%d-%d-%d%n", &y, &mo, &d, &pos);
    if (got != 3) return csay_parse_time_fail();
    if (buf[pos] == 'T' || buf[pos] == ' ') {
        int start = pos + 1;
        int used = 0;
        int gotTime = sscanf(buf + start, "%d:%d:%d%n", &h, &mi, &se, &used);
        if (gotTime != 3) return csay_parse_time_fail();
        pos = start + used;
    }
    while (buf[pos] == ' ') pos++;
    if (buf[pos] == 'Z') {
        pos++;
    } else if (buf[pos] == '+' || buf[pos] == '-') {
        int sign = buf[pos] == '-' ? -1 : 1;
        int oh = 0, om = 0, used = 0;
        pos++;
        if (sscanf(buf + pos, "%d:%d%n", &oh, &om, &used) != 2) {
            used = 0;
            if (sscanf(buf + pos, "%2d%2d%n", &oh, &om, &used) != 2) return csay_parse_time_fail();
        }
        if (oh < 0 || oh > 23 || om < 0 || om > 59) return csay_parse_time_fail();
        offset = sign * (oh * 3600 + om * 60);
        pos += used;
    }
    if (buf[pos] != 0) return csay_parse_time_fail();
    if (y < 1 || y > 9999 || mo < 1 || mo > 12 || d < 1) return csay_parse_time_fail();
    int leap = (y % 4 == 0 && y % 100 != 0) || y % 400 == 0;
    int mdays[12] = { 31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31 };
    if (leap) mdays[1] = 29;
    if (d > mdays[mo - 1]) return csay_parse_time_fail();
    if (h < 0 || h > 23 || mi < 0 || mi > 59 || se < 0 || se > 59) return csay_parse_time_fail();
    int yy = y - (mo <= 2 ? 1 : 0);
    int era = (yy >= 0 ? yy : yy - 399) / 400;
    int yoe = yy - era * 400;
    int doy = (153 * (mo + (mo > 2 ? -3 : 9)) + 2) / 5 + d - 1;
    int doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    int64_t days = (int64_t)era * 146097 + doe - 719468;
    return days * 86400 + h * 3600 + mi * 60 + se - offset;
}

static CsayInt csay_timestamp(void) {
    return (CsayInt)time(NULL);
}

static CsayStr csay_format_time_zone_fail(void) {
    csay_throw_error(csay_error(csay_lit("时区格式应为 UTC、本地或 ±HH:MM"), CSAY_ERR_FORMAT));
    return csay_lit("");
}

static int64_t csay_days_from_civil(int y, int m, int d);
static int csay_weekday_of(int y, int m, int d);

static void csay_fmt_put(char* buf, size_t cap, size_t* len, const char* s) {
    while (*s && *len + 1 < cap) buf[(*len)++] = *s++;
    buf[*len] = 0;
}

static void csay_fmt_num(char* buf, size_t cap, size_t* len, long long v, int width, char pad) {
    char tmp[32];
    if (pad == '0') snprintf(tmp, sizeof tmp, "%0*lld", width, v);
    else snprintf(tmp, sizeof tmp, "%*lld", width, v);
    csay_fmt_put(buf, cap, len, tmp);
}

static int csay_fmt_iso_weeks(int y) {
    int jan1 = csay_weekday_of(y, 1, 1);
    int leap = (y % 4 == 0 && y % 100 != 0) || y % 400 == 0;
    return (jan1 == 4 || (leap && jan1 == 3)) ? 53 : 52;
}

static CsayInt csay_tm_offset(struct tm* tm, CsayInt epoch) {
    int64_t days = csay_days_from_civil(tm->tm_year + 1900, tm->tm_mon + 1, tm->tm_mday);
    return days * 86400 + tm->tm_hour * 3600 + tm->tm_min * 60 + tm->tm_sec - epoch;
}

static CsayStr csay_format_tm(struct tm* tm, CsayInt epoch, CsayInt offset, CsayStr format) {
    if (tm == NULL) return csay_lit("");
    static const char* wd_full[] = { "Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday" };
    static const char* wd_abbr[] = { "Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat" };
    static const char* mon_full[] = { "January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December" };
    static const char* mon_abbr[] = { "Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec" };
    char out[512];
    size_t len = 0;
    out[0] = 0;
    int year = tm->tm_year + 1900;
    int yday = tm->tm_yday;
    int wday = tm->tm_wday;
    int iso_wday = wday == 0 ? 7 : wday;
    int iso_week = (yday - iso_wday + 10) / 7;
    int iso_year = year;
    if (iso_week < 1) {
        iso_year = year - 1;
        iso_week = csay_fmt_iso_weeks(iso_year);
    } else if (iso_week > csay_fmt_iso_weeks(year)) {
        iso_year = year + 1;
        iso_week = 1;
    }
    for (int64_t i = 0; i < format.n; i++) {
        char ch = format.p[i];
        if (ch != '%') {
            char one[2] = { ch, 0 };
            csay_fmt_put(out, sizeof out, &len, one);
            continue;
        }
        if (++i >= format.n) {
            csay_fmt_put(out, sizeof out, &len, "%");
            break;
        }
        char c = format.p[i];
        switch (c) {
        case 'Y': csay_fmt_num(out, sizeof out, &len, year, 4, '0'); break;
        case 'y': csay_fmt_num(out, sizeof out, &len, ((year % 100) + 100) % 100, 2, '0'); break;
        case 'C': csay_fmt_num(out, sizeof out, &len, year / 100, 2, '0'); break;
        case 'm': csay_fmt_num(out, sizeof out, &len, tm->tm_mon + 1, 2, '0'); break;
        case 'd': csay_fmt_num(out, sizeof out, &len, tm->tm_mday, 2, '0'); break;
        case 'e': csay_fmt_num(out, sizeof out, &len, tm->tm_mday, 2, ' '); break;
        case 'j': csay_fmt_num(out, sizeof out, &len, yday + 1, 3, '0'); break;
        case 'H': csay_fmt_num(out, sizeof out, &len, tm->tm_hour, 2, '0'); break;
        case 'I': csay_fmt_num(out, sizeof out, &len, tm->tm_hour % 12 == 0 ? 12 : tm->tm_hour % 12, 2, '0'); break;
        case 'M': csay_fmt_num(out, sizeof out, &len, tm->tm_min, 2, '0'); break;
        case 'S': csay_fmt_num(out, sizeof out, &len, tm->tm_sec, 2, '0'); break;
        case 'p': csay_fmt_put(out, sizeof out, &len, tm->tm_hour < 12 ? "AM" : "PM"); break;
        case 'r':
            csay_fmt_num(out, sizeof out, &len, tm->tm_hour % 12 == 0 ? 12 : tm->tm_hour % 12, 2, '0');
            csay_fmt_put(out, sizeof out, &len, ":");
            csay_fmt_num(out, sizeof out, &len, tm->tm_min, 2, '0');
            csay_fmt_put(out, sizeof out, &len, ":");
            csay_fmt_num(out, sizeof out, &len, tm->tm_sec, 2, '0');
            csay_fmt_put(out, sizeof out, &len, tm->tm_hour < 12 ? " AM" : " PM");
            break;
        case 'A': csay_fmt_put(out, sizeof out, &len, wd_full[wday]); break;
        case 'a': csay_fmt_put(out, sizeof out, &len, wd_abbr[wday]); break;
        case 'B': csay_fmt_put(out, sizeof out, &len, mon_full[tm->tm_mon]); break;
        case 'b': case 'h': csay_fmt_put(out, sizeof out, &len, mon_abbr[tm->tm_mon]); break;
        case 'z': {
            CsayInt total = offset < 0 ? -offset : offset;
            csay_fmt_put(out, sizeof out, &len, offset < 0 ? "-" : "+");
            csay_fmt_num(out, sizeof out, &len, (total / 3600), 2, '0');
            csay_fmt_num(out, sizeof out, &len, (total % 3600) / 60, 2, '0');
            break;
        }
        case 'Z': {
            CsayInt total = offset < 0 ? -offset : offset;
            csay_fmt_put(out, sizeof out, &len, "UTC");
            if (total != 0) {
                csay_fmt_put(out, sizeof out, &len, offset < 0 ? "-" : "+");
                csay_fmt_num(out, sizeof out, &len, (total / 3600), 2, '0');
                csay_fmt_put(out, sizeof out, &len, ":");
                csay_fmt_num(out, sizeof out, &len, (total % 3600) / 60, 2, '0');
            }
            break;
        }
        case 'F':
            csay_fmt_num(out, sizeof out, &len, year, 4, '0');
            csay_fmt_put(out, sizeof out, &len, "-");
            csay_fmt_num(out, sizeof out, &len, tm->tm_mon + 1, 2, '0');
            csay_fmt_put(out, sizeof out, &len, "-");
            csay_fmt_num(out, sizeof out, &len, tm->tm_mday, 2, '0');
            break;
        case 'T': case 'X':
            csay_fmt_num(out, sizeof out, &len, tm->tm_hour, 2, '0');
            csay_fmt_put(out, sizeof out, &len, ":");
            csay_fmt_num(out, sizeof out, &len, tm->tm_min, 2, '0');
            csay_fmt_put(out, sizeof out, &len, ":");
            csay_fmt_num(out, sizeof out, &len, tm->tm_sec, 2, '0');
            break;
        case 'R':
            csay_fmt_num(out, sizeof out, &len, tm->tm_hour, 2, '0');
            csay_fmt_put(out, sizeof out, &len, ":");
            csay_fmt_num(out, sizeof out, &len, tm->tm_min, 2, '0');
            break;
        case 'D': case 'x':
            csay_fmt_num(out, sizeof out, &len, tm->tm_mon + 1, 2, '0');
            csay_fmt_put(out, sizeof out, &len, "/");
            csay_fmt_num(out, sizeof out, &len, tm->tm_mday, 2, '0');
            csay_fmt_put(out, sizeof out, &len, "/");
            csay_fmt_num(out, sizeof out, &len, ((year % 100) + 100) % 100, 2, '0');
            break;
        case 'c':
            csay_fmt_put(out, sizeof out, &len, wd_abbr[wday]);
            csay_fmt_put(out, sizeof out, &len, " ");
            csay_fmt_put(out, sizeof out, &len, mon_abbr[tm->tm_mon]);
            csay_fmt_put(out, sizeof out, &len, " ");
            csay_fmt_num(out, sizeof out, &len, tm->tm_mday, 2, ' ');
            csay_fmt_put(out, sizeof out, &len, " ");
            csay_fmt_num(out, sizeof out, &len, tm->tm_hour, 2, '0');
            csay_fmt_put(out, sizeof out, &len, ":");
            csay_fmt_num(out, sizeof out, &len, tm->tm_min, 2, '0');
            csay_fmt_put(out, sizeof out, &len, ":");
            csay_fmt_num(out, sizeof out, &len, tm->tm_sec, 2, '0');
            csay_fmt_put(out, sizeof out, &len, " ");
            csay_fmt_num(out, sizeof out, &len, year, 4, '0');
            break;
        case 'U': csay_fmt_num(out, sizeof out, &len, (yday + 7 - wday) / 7, 2, '0'); break;
        case 'W': csay_fmt_num(out, sizeof out, &len, (yday + 7 - ((wday + 6) % 7)) / 7, 2, '0'); break;
        case 'u': csay_fmt_num(out, sizeof out, &len, iso_wday, 1, '0'); break;
        case 'w': csay_fmt_num(out, sizeof out, &len, wday, 1, '0'); break;
        case 'G': csay_fmt_num(out, sizeof out, &len, iso_year, 4, '0'); break;
        case 'g': csay_fmt_num(out, sizeof out, &len, ((iso_year % 100) + 100) % 100, 2, '0'); break;
        case 'V': csay_fmt_num(out, sizeof out, &len, iso_week, 2, '0'); break;
        case 's': csay_fmt_num(out, sizeof out, &len, (long long)epoch, 1, '0'); break;
        case 'n': csay_fmt_put(out, sizeof out, &len, "\n"); break;
        case 't': csay_fmt_put(out, sizeof out, &len, "\t"); break;
        case '%': csay_fmt_put(out, sizeof out, &len, "%"); break;
        default:
            csay_fmt_put(out, sizeof out, &len, "%");
            {
                char one[2] = { c, 0 };
                csay_fmt_put(out, sizeof out, &len, one);
            }
            break;
        }
    }
    return csay_str_copy_c(out);
}

static CsayStr csay_format_time(CsayInt seconds, CsayStr format) {
    time_t t = (time_t)seconds;
    struct tm* tm = localtime(&t);
    if (tm == NULL) return csay_lit("");
    return csay_format_tm(tm, seconds, csay_tm_offset(tm, seconds), format);
}

static CsayStr csay_localized_time(CsayInt seconds, CsayStr style) {
    time_t t = (time_t)seconds;
    struct tm* tm = localtime(&t);
    if (tm == NULL) return csay_lit("");
    static const char* weekdays[] = {
        "星期日", "星期一", "星期二", "星期三", "星期四", "星期五", "星期六"
    };
    char buf[256];
    if (csay_str_eq(style, csay_lit("短"))) {
        strftime(buf, sizeof buf, "%Y/%m/%d", tm);
    } else if (csay_str_eq(style, csay_lit("时间"))) {
        strftime(buf, sizeof buf, "%H:%M:%S", tm);
    } else if (csay_str_eq(style, csay_lit("星期"))) {
        return csay_str_copy_c(weekdays[tm->tm_wday]);
    } else if (csay_str_eq(style, csay_lit("英文"))) {
        strftime(buf, sizeof buf, "%A, %B %d, %Y %H:%M:%S", tm);
    } else {
        snprintf(buf, sizeof buf, "%04d年%02d月%02d日 %s %02d:%02d:%02d",
            tm->tm_year + 1900, tm->tm_mon + 1, tm->tm_mday,
            weekdays[tm->tm_wday], tm->tm_hour, tm->tm_min, tm->tm_sec);
    }
    return csay_str_copy_c(buf);
}

static int64_t csay_days_from_civil(int y, int m, int d) {
    y -= m <= 2;
    const int era = (y >= 0 ? y : y - 399) / 400;
    const unsigned yoe = (unsigned)(y - era * 400);
    const unsigned doy = (153 * (m + (m > 2 ? -3 : 9)) + 2) / 5 + d - 1;
    const unsigned doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    return (int64_t)era * 146097 + (int64_t)doe - 719468;
}

static int csay_weekday_of(int y, int m, int d) {
    int64_t days = csay_days_from_civil(y, m, d);
    int wd = (int)((days + 4) % 7);
    return wd < 0 ? wd + 7 : wd;
}

static int csay_nth_weekday(int y, int m, int wd, int n) {
    int first = csay_weekday_of(y, m, 1);
    return 1 + (wd - first + 7) % 7 + (n - 1) * 7;
}

static int csay_last_weekday(int y, int m, int wd) {
    static const int dim[12] = { 31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31 };
    int d = dim[m - 1];
    if (m == 2 && (y % 4 == 0 && (y % 100 != 0 || y % 400 == 0))) d = 29;
    int last = csay_weekday_of(y, m, d);
    return d - (last - wd + 7) % 7;
}

static int64_t csay_utc_seconds(int y, int m, int d, int h) {
    return csay_days_from_civil(y, m, d) * 86400 + (int64_t)h * 3600;
}

static int csay_zone_dst(CsayStr zone, CsayInt seconds) {
    time_t t = (time_t)seconds;
    struct tm* tm = gmtime(&t);
    int y = tm->tm_year + 1900;
    if (csay_str_eq(zone, csay_lit("America/New_York")) || csay_str_eq(zone, csay_lit("America/Chicago")) || csay_str_eq(zone, csay_lit("America/Denver")) || csay_str_eq(zone, csay_lit("America/Los_Angeles")) || csay_str_eq(zone, csay_lit("America/Toronto")) || csay_str_eq(zone, csay_lit("America/Vancouver")) || csay_str_eq(zone, csay_lit("America/Anchorage")) || csay_str_eq(zone, csay_lit("America/Halifax")) || csay_str_eq(zone, csay_lit("America/St_Johns")) || csay_str_eq(zone, csay_lit("America/Detroit")) || csay_str_eq(zone, csay_lit("America/Edmonton")) || csay_str_eq(zone, csay_lit("America/Winnipeg")) || csay_str_eq(zone, csay_lit("America/Havana"))) {
        int64_t start = csay_utc_seconds(y, 3, csay_nth_weekday(y, 3, 0, 2), 7);
        int64_t end = csay_utc_seconds(y, 11, csay_nth_weekday(y, 11, 0, 1), 6);
        return seconds >= start && seconds < end;
    }
    if (csay_str_eq(zone, csay_lit("Europe/London")) || csay_str_eq(zone, csay_lit("Europe/Paris")) || csay_str_eq(zone, csay_lit("Europe/Berlin")) || csay_str_eq(zone, csay_lit("Europe/Madrid")) || csay_str_eq(zone, csay_lit("Europe/Rome")) || csay_str_eq(zone, csay_lit("Europe/Amsterdam")) || csay_str_eq(zone, csay_lit("Europe/Brussels")) || csay_str_eq(zone, csay_lit("Europe/Vienna")) || csay_str_eq(zone, csay_lit("Europe/Stockholm")) || csay_str_eq(zone, csay_lit("Europe/Warsaw")) || csay_str_eq(zone, csay_lit("Europe/Lisbon")) || csay_str_eq(zone, csay_lit("Europe/Zurich")) || csay_str_eq(zone, csay_lit("Europe/Athens")) || csay_str_eq(zone, csay_lit("Europe/Helsinki")) || csay_str_eq(zone, csay_lit("Europe/Kyiv")) || csay_str_eq(zone, csay_lit("Europe/Bucharest")) || csay_str_eq(zone, csay_lit("Europe/Sofia"))) {
        int64_t start = csay_utc_seconds(y, 3, csay_last_weekday(y, 3, 0), 1);
        int64_t end = csay_utc_seconds(y, 10, csay_last_weekday(y, 10, 0), 1);
        return seconds >= start && seconds < end;
    }
    if (csay_str_eq(zone, csay_lit("Australia/Sydney"))) {
        int64_t start = csay_utc_seconds(y, 10, csay_nth_weekday(y, 10, 0, 1), 16) - 86400;
        int64_t end = csay_utc_seconds(y, 4, csay_nth_weekday(y, 4, 0, 1), 16) - 86400;
        return seconds >= start || seconds < end;
    }
    if (csay_str_eq(zone, csay_lit("Pacific/Auckland"))) {
        int64_t start = csay_utc_seconds(y, 9, csay_last_weekday(y, 9, 0), 14) - 86400;
        int64_t end = csay_utc_seconds(y, 4, csay_nth_weekday(y, 4, 0, 1), 14) - 86400;
        return seconds >= start || seconds < end;
    }
    return 0;
}

static CsayStr csay_format_time_zone(CsayInt seconds, CsayStr format, CsayStr zone) {
    if (zone.n == 0 || csay_str_eq(zone, csay_lit("本地")) || csay_str_eq(zone, csay_lit("local"))) {
        return csay_format_time(seconds, format);
    }
    int offset = 0;
    int named = 1;
    if (csay_str_eq(zone, csay_lit("UTC")) || csay_str_eq(zone, csay_lit("Z")) || csay_str_eq(zone, csay_lit("Etc/UTC"))) {
        offset = 0;
    } else if (csay_str_eq(zone, csay_lit("Asia/Shanghai")) || csay_str_eq(zone, csay_lit("Asia/Hong_Kong")) || csay_str_eq(zone, csay_lit("Asia/Singapore"))) {
        offset = 8 * 3600;
    } else if (csay_str_eq(zone, csay_lit("Asia/Tokyo")) || csay_str_eq(zone, csay_lit("Asia/Seoul"))) {
        offset = 9 * 3600;
    } else if (csay_str_eq(zone, csay_lit("Asia/Kolkata"))) {
        offset = 5 * 3600 + 1800;
    } else if (csay_str_eq(zone, csay_lit("Asia/Kathmandu"))) {
        offset = 5 * 3600 + 2700;
    } else if (csay_str_eq(zone, csay_lit("Australia/Perth"))) {
        offset = 8 * 3600;
    } else if (csay_str_eq(zone, csay_lit("Pacific/Honolulu"))) {
        offset = -10 * 3600;
    } else if (csay_str_eq(zone, csay_lit("Europe/London")) || csay_str_eq(zone, csay_lit("Europe/Lisbon"))) {
        offset = csay_zone_dst(zone, seconds) ? 3600 : 0;
    } else if (csay_str_eq(zone, csay_lit("Europe/Paris")) || csay_str_eq(zone, csay_lit("Europe/Berlin")) || csay_str_eq(zone, csay_lit("Europe/Madrid")) || csay_str_eq(zone, csay_lit("Europe/Rome")) || csay_str_eq(zone, csay_lit("Europe/Amsterdam")) || csay_str_eq(zone, csay_lit("Europe/Brussels")) || csay_str_eq(zone, csay_lit("Europe/Vienna")) || csay_str_eq(zone, csay_lit("Europe/Stockholm")) || csay_str_eq(zone, csay_lit("Europe/Warsaw")) || csay_str_eq(zone, csay_lit("Europe/Zurich"))) {
        offset = (csay_zone_dst(zone, seconds) ? 2 : 1) * 3600;
    } else if (csay_str_eq(zone, csay_lit("Europe/Athens")) || csay_str_eq(zone, csay_lit("Europe/Helsinki")) || csay_str_eq(zone, csay_lit("Europe/Kyiv")) || csay_str_eq(zone, csay_lit("Europe/Bucharest")) || csay_str_eq(zone, csay_lit("Europe/Sofia"))) {
        offset = (csay_zone_dst(zone, seconds) ? 3 : 2) * 3600;
    } else if (csay_str_eq(zone, csay_lit("Europe/Moscow"))) {
        offset = 3 * 3600;
    } else if (csay_str_eq(zone, csay_lit("America/New_York")) || csay_str_eq(zone, csay_lit("America/Toronto")) || csay_str_eq(zone, csay_lit("America/Detroit")) || csay_str_eq(zone, csay_lit("America/Havana"))) {
        offset = (csay_zone_dst(zone, seconds) ? -4 : -5) * 3600;
    } else if (csay_str_eq(zone, csay_lit("America/Chicago")) || csay_str_eq(zone, csay_lit("America/Winnipeg"))) {
        offset = (csay_zone_dst(zone, seconds) ? -5 : -6) * 3600;
    } else if (csay_str_eq(zone, csay_lit("America/Denver")) || csay_str_eq(zone, csay_lit("America/Edmonton"))) {
        offset = (csay_zone_dst(zone, seconds) ? -6 : -7) * 3600;
    } else if (csay_str_eq(zone, csay_lit("America/Los_Angeles")) || csay_str_eq(zone, csay_lit("America/Vancouver"))) {
        offset = (csay_zone_dst(zone, seconds) ? -7 : -8) * 3600;
    } else if (csay_str_eq(zone, csay_lit("America/Anchorage"))) {
        offset = (csay_zone_dst(zone, seconds) ? -8 : -9) * 3600;
    } else if (csay_str_eq(zone, csay_lit("America/Halifax"))) {
        offset = (csay_zone_dst(zone, seconds) ? -3 : -4) * 3600;
    } else if (csay_str_eq(zone, csay_lit("America/St_Johns"))) {
        offset = csay_zone_dst(zone, seconds) ? -(2 * 3600 + 1800) : -(3 * 3600 + 1800);
    } else if (csay_str_eq(zone, csay_lit("America/Phoenix"))) {
        offset = -7 * 3600;
    } else if (csay_str_eq(zone, csay_lit("America/Mexico_City"))) {
        offset = -6 * 3600;
    } else if (csay_str_eq(zone, csay_lit("America/Sao_Paulo"))) {
        offset = -3 * 3600;
    } else if (csay_str_eq(zone, csay_lit("Asia/Dubai"))) {
        offset = 4 * 3600;
    } else if (csay_str_eq(zone, csay_lit("Asia/Karachi"))) {
        offset = 5 * 3600;
    } else if (csay_str_eq(zone, csay_lit("Asia/Dhaka"))) {
        offset = 6 * 3600;
    } else if (csay_str_eq(zone, csay_lit("Asia/Yangon"))) {
        offset = 6 * 3600 + 1800;
    } else if (csay_str_eq(zone, csay_lit("Asia/Bangkok")) || csay_str_eq(zone, csay_lit("Asia/Jakarta"))) {
        offset = 7 * 3600;
    } else if (csay_str_eq(zone, csay_lit("Asia/Manila")) || csay_str_eq(zone, csay_lit("Asia/Kuala_Lumpur")) || csay_str_eq(zone, csay_lit("Asia/Taipei"))) {
        offset = 8 * 3600;
    } else if (csay_str_eq(zone, csay_lit("Africa/Johannesburg"))) {
        offset = 2 * 3600;
    } else if (csay_str_eq(zone, csay_lit("America/Bogota"))) {
        offset = -5 * 3600;
    } else if (csay_str_eq(zone, csay_lit("Europe/Istanbul"))) {
        offset = 3 * 3600;
    } else if (csay_str_eq(zone, csay_lit("Australia/Sydney"))) {
        offset = (csay_zone_dst(zone, seconds) ? 11 : 10) * 3600;
    } else if (csay_str_eq(zone, csay_lit("Pacific/Auckland"))) {
        offset = (csay_zone_dst(zone, seconds) ? 13 : 12) * 3600;
    } else {
        named = 0;
    }
    if (!named) {
        if (zone.n <= 0 || zone.n >= 16) return csay_format_time_zone_fail();
        char z[16];
        memcpy(z, zone.p, (size_t)zone.n);
        z[zone.n] = 0;
        int sign = z[0] == '-' ? -1 : 1;
        if (z[0] != '+' && z[0] != '-') return csay_format_time_zone_fail();
        int oh = 0, om = 0, used = 0;
        if (sscanf(z + 1, "%d:%d%n", &oh, &om, &used) != 2) {
            used = 0;
            if (sscanf(z + 1, "%2d%2d%n", &oh, &om, &used) != 2) return csay_format_time_zone_fail();
        }
        if (z[1 + used] != 0 || oh < 0 || oh > 23 || om < 0 || om > 59) return csay_format_time_zone_fail();
        offset = sign * (oh * 3600 + om * 60);
    }
    time_t t = (time_t)(seconds + offset);
    return csay_format_tm(gmtime(&t), seconds, offset, format);
}

static CsayStr csay_now(void) {
    return csay_format_time(csay_timestamp(), csay_lit("%Y-%m-%d %H:%M:%S"));
}

static CsayStr csay_today(void) {
    return csay_format_time(csay_timestamp(), csay_lit("%Y-%m-%d"));
}

static CsayStr csay_current_dir(void) {
    char buf[4096];
#ifdef _WIN32
    if (_getcwd(buf, sizeof buf) == NULL) return csay_lit("");
#else
    if (getcwd(buf, sizeof buf) == NULL) return csay_lit("");
#endif
    return csay_str_copy_c(buf);
}

static CsayStr csay_path_join(CsayStr a, CsayStr b) {
    if (a.n == 0) return b;
    if (b.n == 0) return a;
    char sep = '/';
#ifdef _WIN32
    sep = '\\';
#endif
    int64_t cut = a.n;
    while (cut > 0 && (a.p[cut - 1] == '/' || a.p[cut - 1] == '\\')) cut--;
    CsayStr head = csay_str(a.p, cut);
    char* p = (char*)csay_alloc(head.n + 1 + b.n + 1);
    if (head.n > 0) memcpy(p, head.p, (size_t)head.n);
    p[head.n] = sep;
    memcpy(p + head.n + 1, b.p, (size_t)b.n);
    p[head.n + 1 + b.n] = 0;
    return csay_str(p, head.n + 1 + b.n);
}

#ifdef _WIN32
__declspec(dllimport) unsigned long __stdcall GetFileAttributesW(const wchar_t* path);
#endif

static CsayBool csay_path_exists(CsayStr path) {
    char* p = csay_cstr(path);
#ifdef _WIN32
    wchar_t w[4096];
    CsayBool ok = csay_utf8_to_wide(p, w, 4096) && GetFileAttributesW(w) != 0xFFFFFFFFu;
#else
    struct stat st;
    CsayBool ok = stat(p, &st) == 0;
#endif
    free(p);
    return ok;
}

static CsayBool csay_is_dir(CsayStr path) {
    char* p = csay_cstr(path);
#ifdef _WIN32
    wchar_t w[4096];
    unsigned long a = csay_utf8_to_wide(p, w, 4096) ? GetFileAttributesW(w) : 0xFFFFFFFFu;
    CsayBool ok = a != 0xFFFFFFFFu && (a & 0x10u) != 0;
#else
    struct stat st;
    CsayBool ok = stat(p, &st) == 0 && S_ISDIR(st.st_mode);
#endif
    free(p);
    return ok;
}

static CsayBool csay_is_file(CsayStr path) {
    char* p = csay_cstr(path);
#ifdef _WIN32
    wchar_t w[4096];
    unsigned long a = csay_utf8_to_wide(p, w, 4096) ? GetFileAttributesW(w) : 0xFFFFFFFFu;
    CsayBool ok = a != 0xFFFFFFFFu && (a & 0x10u) == 0;
#else
    struct stat st;
    CsayBool ok = stat(p, &st) == 0 && S_ISREG(st.st_mode);
#endif
    free(p);
    return ok;
}

static CsayInt csay_file_size(CsayStr path) {
    char* p = csay_cstr(path);
#ifdef _WIN32
    wchar_t w[4096];
    if (!csay_utf8_to_wide(p, w, 4096)) { free(p); return -1; }
    struct _wfinddatai64_t fd;
    intptr_t h = _wfindfirsti64(w, &fd);
    free(p);
    if (h == -1 || (fd.attrib & 0x10u) != 0) return -1;
    CsayInt size = (CsayInt)fd.size;
    _findclose(h);
    return size;
#else
    struct stat st;
    CsayInt size = stat(p, &st) == 0 && S_ISREG(st.st_mode) ? (CsayInt)st.st_size : -1;
    free(p);
    return size;
#endif
}

static CsayBool csay_make_dir(CsayStr path) {
    char* p = csay_cstr(path);
#ifdef _WIN32
    wchar_t w[4096];
    CsayBool ok = csay_utf8_to_wide(p, w, 4096) && _wmkdir(w) == 0;
#else
    CsayBool ok = mkdir(p, 0755) == 0;
#endif
    free(p);
    return ok;
}

static CsayBool csay_remove_file(CsayStr path) {
    char* p = csay_cstr(path);
#ifdef _WIN32
    wchar_t w[4096];
    CsayBool ok = csay_utf8_to_wide(p, w, 4096) && _wremove(w) == 0;
#else
    CsayBool ok = remove(p) == 0;
#endif
    free(p);
    return ok;
}

static CsayBool csay_remove_dir(CsayStr path) {
    char* p = csay_cstr(path);
#ifdef _WIN32
    wchar_t w[4096];
    CsayBool ok = csay_utf8_to_wide(p, w, 4096) && _wrmdir(w) == 0;
#else
    CsayBool ok = rmdir(p) == 0;
#endif
    free(p);
    return ok;
}

static CsayStr csay_getenv(CsayStr name) {
    char* p = csay_cstr(name);
    const char* v = getenv(p);
    free(p);
    if (v == NULL) return csay_lit("");
    return csay_str_copy_c(v);
}

static CsayStr csay_platform(void) {
#ifdef _WIN32
    return csay_lit("Windows");
#else
    return csay_lit("Linux");
#endif
}

static CsayInt csay_run_command(CsayStr command) {
    char* p = csay_cstr(command);
    int code = system(p);
    free(p);
    return (CsayInt)code;
}

static CsayStr csay_run_capture(CsayStr command) {
    char* p = csay_cstr(command);
#ifdef _WIN32
    FILE* f = _popen(p, "r");
#else
    FILE* f = popen(p, "r");
#endif
    free(p);
    if (f == NULL) return csay_lit("");
    int64_t cap = 4096;
    int64_t len = 0;
    char* out = (char*)csay_alloc(cap);
    for (;;) {
        if (len + 4096 + 1 > cap) {
            cap = cap * 2;
            char* bigger = (char*)csay_alloc(cap);
            memcpy(bigger, out, (size_t)len);
            out = bigger;
        }
        size_t got = fread(out + len, 1, 4096, f);
        len += (int64_t)got;
        if (got < 4096) break;
    }
#ifdef _WIN32
    _pclose(f);
#else
    pclose(f);
#endif
    out[len] = 0;
    return csay_str(out, len);
}

static CsayTextCursor* csay_text_cursor(CsayStr s) {
    for (unsigned i = 0; i < csay_text_count; i++) {
        CsayTextCursor* item = &csay_text_cursors[i];
        if (item->text.p == s.p && item->text.n == s.n) return item;
    }
    unsigned slot = csay_text_count < 4 ? csay_text_count++ : csay_text_next++ % 4;
    CsayTextCursor* item = &csay_text_cursors[slot];
    item->text = s;
    item->length = -1;
    item->index = item->offset = 0;
    return item;
}

static CsayInt csay_utf8_len(CsayStr s) {
    CsayTextCursor* cursor = s.n >= 64 ? csay_text_cursor(s) : NULL;
    if (cursor && cursor->length >= 0) return cursor->length;
    CsayInt units = s.n;
    CsayInt i = 0;
    for (; s.n - i >= 8; i += 8) {
        uint64_t bytes;
        memcpy(&bytes, s.p + i, sizeof bytes);
        /* UTF-8 延续字节的高两位是 10。把八个字节的标记相加。 */
        uint64_t tails = (bytes & ~(bytes << 1) & UINT64_C(0x8080808080808080)) >> 7;
        units -= (CsayInt)((tails * UINT64_C(0x0101010101010101)) >> 56);
    }
    for (; i < s.n; i++) if (((unsigned char)s.p[i] & 0xC0) == 0x80) units--;
    if (cursor) cursor->length = units;
    return units;
}

static int csay_utf8_seq_len(unsigned char c) {
    if ((c & 0x80) == 0) return 1;
    if ((c & 0xE0) == 0xC0) return 2;
    if ((c & 0xF0) == 0xE0) return 3;
    if ((c & 0xF8) == 0xF0) return 4;
    return 1;
}

static CsayInt csay_utf8_advance(CsayStr s, CsayInt pos, CsayInt count) {
    while (pos < s.n && count > 0) {
        int len = csay_utf8_seq_len((unsigned char)s.p[pos]);
        if (pos + len > s.n) len = 1;
        pos += len;
        count--;
    }
    return pos;
}

static CsayInt csay_text_offset(CsayStr s, CsayInt index) {
    if (index >= s.n) return s.n;
    if (s.n < 64) return csay_utf8_advance(s, 0, index);
    CsayTextCursor* cursor = csay_text_cursor(s);
    CsayInt i = cursor->index, pos = cursor->offset;
    if (i - index > index) i = pos = 0;
    while (i > index) {
        CsayInt prev = pos - 1;
        while (prev > 0 && ((unsigned char)s.p[prev] & 0xc0) == 0x80) prev--;
        if (prev < i - 1 || prev + csay_utf8_seq_len((unsigned char)s.p[prev]) != pos) {
            i = pos = 0;
            break;
        }
        pos = prev;
        i--;
    }
    pos = csay_utf8_advance(s, pos, index - i);
    if (pos < s.n) {
        cursor->index = index;
        cursor->offset = pos;
    }
    return pos;
}

static CsayStr csay_next_text(CsayStr s, CsayInt* pos) {
    CsayInt start = *pos;
    *pos = csay_utf8_advance(s, start, 1);
    return csay_str(s.p + start, *pos - start);
}

/* 按码点取一个字符，返回的是原字符串里的一片，不复制。越界返回空串。 */
static CsayStr csay_char_at(CsayStr s, CsayInt index) {
    if (index < 0) return csay_str("", 0);
    CsayInt start = csay_text_offset(s, index);
    if (start == s.n) return csay_str("", 0);
    return csay_next_text(s, &start);
}

static CsayBool csay_str_starts_with(CsayStr text, CsayStr prefix) {
    return prefix.n == 0 || (prefix.n <= text.n && memcmp(text.p, prefix.p, (size_t)prefix.n) == 0);
}

static CsayBool csay_str_ends_with(CsayStr text, CsayStr suffix) {
    return suffix.n == 0 || (suffix.n <= text.n && memcmp(text.p + text.n - suffix.n, suffix.p, (size_t)suffix.n) == 0);
}

static CsayInt csay_text_limit(uint64_t pos) {
    return pos > INT64_MAX ? INT64_MAX : (CsayInt)pos;
}

static CsayStr csay_str_slice(CsayStr text, CsayInt from, CsayInt to) {
    if (from < 0) from = 0;
    if (to <= from) return csay_str("", 0);
    CsayInt start = csay_text_offset(text, from);
    if (start == text.n) return csay_str("", 0);
    CsayInt end = csay_utf8_advance(text, start, to - from);
    return csay_str(text.p + start, end - start);
}

/* 把 Unicode 码点编码成 UTF-8 文本 */
static int csay_encode_utf8(char* p, CsayInt cp) {
    int n = 0;
    if (cp < 0x80) {
        p[n++] = (char)cp;
    } else if (cp < 0x800) {
        p[n++] = (char)(0xC0 | (cp >> 6));
        p[n++] = (char)(0x80 | (cp & 0x3F));
    } else if (cp < 0x10000) {
        p[n++] = (char)(0xE0 | (cp >> 12));
        p[n++] = (char)(0x80 | ((cp >> 6) & 0x3F));
        p[n++] = (char)(0x80 | (cp & 0x3F));
    } else {
        p[n++] = (char)(0xF0 | (cp >> 18));
        p[n++] = (char)(0x80 | ((cp >> 12) & 0x3F));
        p[n++] = (char)(0x80 | ((cp >> 6) & 0x3F));
        p[n++] = (char)(0x80 | (cp & 0x3F));
    }
    return n;
}

static CsayStr csay_char_of_code(CsayInt cp) {
    char* p = (char*)csay_alloc(5);
    return csay_str(p, csay_encode_utf8(p, cp));
}

static void csay_exit(CsayInt code) { exit((int)code); }

/* 命令行参数：main 里赋值，跳过程序名，只留真正的参数 */
static int g_csay_argc = 0;
static char** g_csay_argv = NULL;

/* ---------------- 动态数组 ---------------- */

typedef struct {
    char* data;
    int64_t len;
    int64_t cap;
    int64_t elem;
    int64_t head;
} CsayList;

static CsayList* csay_list_new_with_capacity(int64_t elem, int64_t capacity) {
    CsayList* l = (CsayList*)csay_alloc((int64_t)sizeof(CsayList));
    l->len = 0;
    l->cap = capacity < 8 ? 8 : capacity;
    l->elem = elem;
    l->head = 0;
    l->data = (char*)csay_alloc(l->cap * elem);
    return l;
}

static CsayList* csay_list_new(int64_t elem) {
    return csay_list_new_with_capacity(elem, 8);
}

static CsayList* csay_list_range(CsayInt start, CsayInt end) {
    uint64_t count = end > start ? (uint64_t)end - (uint64_t)start : 0;
    if (count > (uint64_t)INT64_MAX / 2 / sizeof(CsayInt) || count > SIZE_MAX / 2 / sizeof(CsayInt)) {
        csay_throw_error(csay_error(csay_lit("整数范围过长"), CSAY_ERR_ARG));
        return NULL;
    }
    CsayList* list = csay_list_new_with_capacity(sizeof(CsayInt), (int64_t)count);
    if (!list->data) {
        csay_throw_error(csay_error(csay_lit("创建整数范围时内存不足"), CSAY_ERR_STATE));
        return NULL;
    }
    list->len = (int64_t)count;
    CsayInt* values = (CsayInt*)list->data;
    for (CsayInt i = 0; i < list->len; i++) values[i] = start + i;
    return list;
}

static const void* csay_list_reserve_end(CsayList* l, const void* item, int front) {
    size_t bytes = (size_t)(l->len * l->elem);
    uintptr_t offset = (uintptr_t)item - (uintptr_t)l->data;
    int reuse = l->cap - l->len >= l->cap / 2;
    int64_t capacity = reuse ? l->cap : l->cap * 2;
    int64_t spare = capacity - l->len;
    // 靠前插入时多留头部位置，同时给后续追加保留余量。
    int64_t head = front ? spare - spare / 4 : 0;
    char* data;
    if (reuse) {
        /* 至少有半块空位才在原块内搬移，连续向同一端操作的搬移成本可以摊销。 */
        char* base = l->data - l->head * l->elem;
        data = base + head * l->elem;
        int64_t moved = head - l->head;
        memmove(data, l->data, bytes);
        size_t vacated = (size_t)((moved < 0 ? -moved : moved) * l->elem);
        if (vacated > bytes) vacated = bytes;
        // 只清掉搬移后不再使用的旧位置，避免旧指针被 GC 继续扫描。
        if (moved > 0) memset(l->data, 0, vacated);
        else if (moved < 0) memset(l->data + bytes - vacated, 0, vacated);
    } else {
        /* 区域分配不能 realloc：新开一块拷过去，旧块随区域一起回收。 */
        data = (char*)csay_alloc(capacity * l->elem) + head * l->elem;
        memcpy(data, l->data, bytes);
    }
    l->data = data;
    l->cap = capacity;
    l->head = head;
    return offset < bytes ? data + offset : item;
}

static void csay_list_add(CsayList* l, const void* item) {
    if (l->len >= l->cap - l->head) item = csay_list_reserve_end(l, item, 0);
    memcpy(l->data + l->len * l->elem, item, (size_t)l->elem);
    l->len++;
}

/* 自举编译器生成的 C 用这两个，避免为文本/整数取临时地址 */
static void csay_list_push_str(CsayList* l, CsayStr v) {
    csay_list_add(l, &v);
}

static void csay_list_push_int(CsayList* l, CsayInt v) {
    csay_list_add(l, &v);
}

static void* csay_list_at(CsayList* l, CsayInt i) {
    if (i < 0 || i >= l->len) {
        csay_throw_error(csay_error(csay_lit("下标越界"), CSAY_ERR_INDEX));
        return NULL;
    }
    return l->data + i * l->elem;
}

static void csay_list_insert(CsayList* l, CsayInt at, const void* item) {
    if (at < 0) at = 0;
    if (at >= l->len) {
        csay_list_add(l, item);
        return;
    }
    int front = at < l->len - at;
    if (front ? l->head == 0 : l->len >= l->cap - l->head) item = csay_list_reserve_end(l, item, front);
    uintptr_t offset = (uintptr_t)item - (uintptr_t)l->data;
    size_t position = (size_t)(at * l->elem);
    if (front) {
        char* previous = l->data;
        l->data -= l->elem;
        l->head--;
        if (position > 0) memmove(l->data, previous, position);
    } else {
        memmove(l->data + position + l->elem, l->data + position,
                (size_t)((l->len - at) * l->elem));
    }
    if (offset < (uintptr_t)(l->len * l->elem)) {
        item = l->data + offset + (offset < position ? 0 : l->elem);
    }
    memcpy(l->data + position, item, (size_t)l->elem);
    l->len++;
}

static void csay_list_remove_front(CsayList* l) {
    /* 清掉移除元素里的指针，避免 GC 继续保留其中的对象。 */
    memset(l->data, 0, (size_t)l->elem);
    if (--l->len == 0) {
        l->data -= l->head * l->elem;
        l->head = 0;
    } else {
        l->data += l->elem;
        l->head++;
    }
}

static void csay_list_remove(CsayList* l, CsayInt at) {
    if (at < 0 || at >= l->len) {
        csay_throw_error(csay_error(csay_lit("删除位置越界"), CSAY_ERR_INDEX));
        return;
    }
    if (at == 0) {
        csay_list_remove_front(l);
        return;
    }
    int64_t remaining = l->len - at - 1;
    if (at < remaining) {
        memmove(l->data + l->elem, l->data, (size_t)(at * l->elem));
        csay_list_remove_front(l);
        return;
    }
    if (remaining > 0) {
        memmove(l->data + at * l->elem, l->data + (at + 1) * l->elem,
                (size_t)(remaining * l->elem));
    }
    l->len--;
    memset(l->data + l->len * l->elem, 0, (size_t)l->elem);
}

static void csay_list_reset(CsayList* l) {
    l->data -= l->head * l->elem;
    l->head = 0;
    l->len = 0;
}

static void csay_list_clear(CsayList* l) {
    /* 保守 GC 会扫描保留的容量，清掉已经移除的引用。 */
    memset(l->data, 0, (size_t)(l->len * l->elem));
    csay_list_reset(l);
}

static CsayInt csay_list_index_int(CsayList* l, CsayInt v) {
    for (int64_t i = 0; i < l->len; i++) {
        if (*(CsayInt*)(l->data + i * l->elem) == v) return i;
    }
    return -1;
}

static CsayInt csay_list_index_float(CsayList* l, CsayFloat v) {
    for (int64_t i = 0; i < l->len; i++) {
        if (*(CsayFloat*)(l->data + i * l->elem) == v) return i;
    }
    return -1;
}

static CsayInt csay_list_index_float32(CsayList* l, CsayFloat32 v) {
    for (int64_t i = 0; i < l->len; i++) {
        if (*(CsayFloat32*)(l->data + i * l->elem) == v) return i;
    }
    return -1;
}

static CsayInt csay_list_index_str(CsayList* l, CsayStr v) {
    for (int64_t i = 0; i < l->len; i++) {
        if (csay_str_eq(*(CsayStr*)(l->data + i * l->elem), v)) return i;
    }
    return -1;
}

static CsayBool csay_list_add_unique_int(CsayList* l, CsayInt v) {
    if (csay_list_index_int(l, v) >= 0) return false;
    csay_list_add(l, &v);
    return true;
}

static CsayBool csay_list_add_unique_float(CsayList* l, CsayFloat v) {
    if (csay_list_index_float(l, v) >= 0) return false;
    csay_list_add(l, &v);
    return true;
}

static CsayBool csay_list_add_unique_float32(CsayList* l, CsayFloat32 v) {
    if (csay_list_index_float32(l, v) >= 0) return false;
    csay_list_add(l, &v);
    return true;
}

static CsayBool csay_list_add_unique_str(CsayList* l, CsayStr v) {
    if (csay_list_index_str(l, v) >= 0) return false;
    csay_list_add(l, &v);
    return true;
}

static CsayInt csay_list_index_bool(CsayList* l, CsayBool v) {
    for (int64_t i = 0; i < l->len; i++) {
        if (*(CsayBool*)(l->data + i * l->elem) == v) return i;
    }
    return -1;
}

static CsayBool csay_list_add_unique_bool(CsayList* l, CsayBool v) {
    if (csay_list_index_bool(l, v) >= 0) return false;
    csay_list_add(l, &v);
    return true;
}

static CsayInt csay_list_pop_front_int(CsayList* l) {
    if (l->len == 0) { csay_throw_error(csay_error(csay_lit("队列为空"), CSAY_ERR_INDEX)); return 0; }
    CsayInt v = *(CsayInt*)l->data;
    csay_list_remove_front(l);
    return v;
}

static CsayInt csay_list_pop_back_int(CsayList* l) {
    if (l->len == 0) { csay_throw_error(csay_error(csay_lit("栈为空"), CSAY_ERR_INDEX)); return 0; }
    CsayInt v = *(CsayInt*)(l->data + (l->len - 1) * l->elem);
    csay_list_remove(l, l->len - 1);
    return v;
}

static CsayFloat csay_list_pop_front_float(CsayList* l) {
    if (l->len == 0) { csay_throw_error(csay_error(csay_lit("队列为空"), CSAY_ERR_INDEX)); return 0.0; }
    CsayFloat v = *(CsayFloat*)l->data;
    csay_list_remove_front(l);
    return v;
}

static CsayFloat32 csay_list_pop_front_float32(CsayList* l) {
    if (l->len == 0) { csay_throw_error(csay_error(csay_lit("队列为空"), CSAY_ERR_INDEX)); return 0.0f; }
    CsayFloat32 v = *(CsayFloat32*)l->data;
    csay_list_remove_front(l);
    return v;
}

static CsayFloat csay_list_pop_back_float(CsayList* l) {
    if (l->len == 0) { csay_throw_error(csay_error(csay_lit("栈为空"), CSAY_ERR_INDEX)); return 0.0; }
    CsayFloat v = *(CsayFloat*)(l->data + (l->len - 1) * l->elem);
    csay_list_remove(l, l->len - 1);
    return v;
}

static CsayFloat32 csay_list_pop_back_float32(CsayList* l) {
    if (l->len == 0) { csay_throw_error(csay_error(csay_lit("栈为空"), CSAY_ERR_INDEX)); return 0.0f; }
    CsayFloat32 v = *(CsayFloat32*)(l->data + (l->len - 1) * l->elem);
    csay_list_remove(l, l->len - 1);
    return v;
}

static CsayStr csay_list_pop_front_str(CsayList* l) {
    if (l->len == 0) { csay_throw_error(csay_error(csay_lit("队列为空"), CSAY_ERR_INDEX)); return csay_lit(""); }
    CsayStr v = *(CsayStr*)l->data;
    csay_list_remove_front(l);
    return v;
}

static CsayStr csay_list_pop_back_str(CsayList* l) {
    if (l->len == 0) { csay_throw_error(csay_error(csay_lit("栈为空"), CSAY_ERR_INDEX)); return csay_lit(""); }
    CsayStr v = *(CsayStr*)(l->data + (l->len - 1) * l->elem);
    csay_list_remove(l, l->len - 1);
    return v;
}

static CsayBool csay_list_pop_front_bool(CsayList* l) {
    if (l->len == 0) { csay_throw_error(csay_error(csay_lit("队列为空"), CSAY_ERR_INDEX)); return false; }
    CsayBool v = *(CsayBool*)l->data;
    csay_list_remove_front(l);
    return v;
}

static CsayBool csay_list_pop_back_bool(CsayList* l) {
    if (l->len == 0) { csay_throw_error(csay_error(csay_lit("栈为空"), CSAY_ERR_INDEX)); return false; }
    CsayBool v = *(CsayBool*)(l->data + (l->len - 1) * l->elem);
    csay_list_remove(l, l->len - 1);
    return v;
}

static int csay_cmp_int(const void* a, const void* b) {
    CsayInt x = *(const CsayInt*)a, y = *(const CsayInt*)b;
    return x < y ? -1 : (x > y ? 1 : 0);
}

static int csay_cmp_uint(const void* a, const void* b) {
    uint64_t x = (uint64_t)*(const CsayInt*)a, y = (uint64_t)*(const CsayInt*)b;
    return x < y ? -1 : (x > y ? 1 : 0);
}

static int csay_cmp_bool(const void* a, const void* b) {
    return (int)*(const CsayBool*)a - (int)*(const CsayBool*)b;
}

static int csay_cmp_float(const void* a, const void* b) {
    CsayFloat x = *(const CsayFloat*)a, y = *(const CsayFloat*)b;
    return x < y ? -1 : (x > y ? 1 : 0);
}

static int csay_cmp_float32(const void* a, const void* b) {
    CsayFloat32 x = *(const CsayFloat32*)a, y = *(const CsayFloat32*)b;
    return x < y ? -1 : (x > y ? 1 : 0);
}

static int csay_cmp_str(const void* a, const void* b) {
    CsayStr x = *(const CsayStr*)a, y = *(const CsayStr*)b;
    int64_t n = x.n < y.n ? x.n : y.n;
    int c = n == 0 ? 0 : memcmp(x.p, y.p, (size_t)n);
    if (c != 0) return c;
    return x.n < y.n ? -1 : (x.n > y.n ? 1 : 0);
}

static void csay_list_sort(CsayList* l, int (*cmp)(const void*, const void*)) {
    if (l->len > 1) qsort(l->data, (size_t)l->len, (size_t)l->elem, cmp);
}

static CsayList* csay_list_dir(CsayStr path) {
    CsayList* l = csay_list_new((int64_t)sizeof(CsayStr));
    char* p = csay_cstr(path);
#ifdef _WIN32
    wchar_t w[4096];
    if (!csay_utf8_to_wide(p, w, 4096)) { free(p); return l; }
    free(p);
    int n = (int)wcslen(w);
    while (n > 0 && (w[n - 1] == L'/' || w[n - 1] == L'\\')) n--;
    if (n + 2 >= 4096) return l;
    w[n++] = L'\\';
    w[n++] = L'*';
    w[n] = 0;
    struct _wfinddatai64_t fd;
    intptr_t h = _wfindfirsti64(w, &fd);
    if (h == -1) return l;
    do {
        if (fd.name[0] == L'.' && (fd.name[1] == 0 || (fd.name[1] == L'.' && fd.name[2] == 0))) continue;
        CsayStr s = csay_wide_to_utf8(fd.name);
        csay_list_add(l, &s);
    } while (_wfindnexti64(h, &fd) == 0);
    _findclose(h);
#else
    DIR* d = opendir(p);
    free(p);
    if (d == NULL) return l;
    struct dirent* e;
    while ((e = readdir(d)) != NULL) {
        if (e->d_name[0] == '.' && (e->d_name[1] == 0 || (e->d_name[1] == '.' && e->d_name[2] == 0))) continue;
        CsayStr s = csay_str_copy_c(e->d_name);
        csay_list_add(l, &s);
    }
    closedir(d);
#endif
    csay_list_sort(l, csay_cmp_str);
    return l;
}

static void csay_repeat_into(char* p, CsayStr s, int64_t n) {
    if (n <= s.n) {
        if (n > 0) memcpy(p, s.p, (size_t)n);
        return;
    }
    if (s.n == 1) memset(p, (unsigned char)s.p[0], (size_t)n);
    else {
        memcpy(p, s.p, (size_t)s.n);
        for (int64_t copied = s.n; copied < n; ) {
            int64_t chunk = copied < n - copied ? copied : n - copied;
            memcpy(p + copied, p, (size_t)chunk);
            copied += chunk;
        }
    }
}

static CsayStr csay_repeat(CsayStr s, CsayInt times) {
    if (times <= 0 || s.n == 0) return csay_lit("");
    if (s.n > (INT64_MAX - 8) / times) {
        csay_throw_error(csay_error(csay_lit("重复后的文本过长"), CSAY_ERR_ARG));
        return csay_lit("");
    }
    int64_t n = s.n * times;
    char* p = (char*)csay_alloc(n + 1);
    csay_repeat_into(p, s, n);
    p[n] = 0;
    return csay_str(p, n);
}

static CsayStr csay_join(CsayList* l, CsayStr sep) {
    const CsayStr* items = (const CsayStr*)l->data;
    int64_t n = 0;
    for (int64_t i = 0; i < l->len; i++) {
        n += items[i].n;
        if (i + 1 < l->len) n += sep.n;
    }
    char* p = (char*)csay_alloc(n + 1);
    int64_t o = 0;
    for (int64_t i = 0; i < l->len; i++) {
        if (i > 0) {
            memcpy(p + o, sep.p, (size_t)sep.n);
            o += sep.n;
        }
        CsayStr v = items[i];
        memcpy(p + o, v.p, (size_t)v.n);
        o += v.n;
    }
    p[o] = 0;
    return csay_str(p, o);
}

static CsayStr csay_format_float(CsayFloat v, CsayInt digits) {
    if (digits < 0) digits = 0;
    if (digits > 12) digits = 12;
    char buf[128];
    int n = snprintf(buf, sizeof buf, "%.*f", (int)digits, (double)v);
    char* p = (char*)csay_alloc(n + 1);
    memcpy(p, buf, (size_t)n + 1);
    return csay_str(p, n);
}

static CsayStr csay_format_text(CsayStr fmt, CsayList* args) {
    int64_t cap = fmt.n + 1;
    for (int64_t i = 0; i < args->len; i++) cap += ((CsayStr*)csay_list_at(args, i))->n;
    char* p = (char*)csay_alloc(cap);
    int64_t o = 0;
    int64_t ai = 0;
    for (int64_t i = 0; i < fmt.n; i++) {
        char c = fmt.p[i];
        if (c == '%' && i + 1 < fmt.n && fmt.p[i + 1] == '%') {
            p[o++] = '%';
            i++;
        } else if (c == '%' && i + 1 < fmt.n && fmt.p[i + 1] == 's') {
            if (ai >= args->len) {
                csay_throw_error(csay_error(csay_lit("格式化参数不足"), CSAY_ERR_ARG));
                return csay_lit("");
            }
            CsayStr v = *(CsayStr*)csay_list_at(args, ai++);
            memcpy(p + o, v.p, (size_t)v.n);
            o += v.n;
            i++;
        } else {
            p[o++] = c;
        }
    }
    if (ai < args->len) {
        csay_throw_error(csay_error(csay_lit("格式化参数过多"), CSAY_ERR_ARG));
        return csay_lit("");
    }
    p[o] = 0;
    return csay_str(p, o);
}

static CsayStr csay_fill_text(CsayStr s, CsayInt width, CsayStr fill) {
    if (width <= 0 || fill.n == 0) return s;
    CsayInt needed = width - csay_utf8_len(s);
    if (needed <= 0) return s;
    CsayInt unit = csay_utf8_len(fill);
    if (unit == 0) return s;
    CsayInt tail = csay_utf8_advance(fill, 0, needed % unit);
    if (needed / unit > (INT64_MAX - 8 - s.n - tail) / fill.n) {
        csay_throw_error(csay_error(csay_lit("填充后的文本过长"), CSAY_ERR_ARG));
        return csay_lit("");
    }
    int64_t bytes = (needed / unit) * fill.n + tail;
    char* p = (char*)csay_alloc(s.n + bytes + 1);
    if (s.n) memcpy(p, s.p, (size_t)s.n);
    csay_repeat_into(p + s.n, fill, bytes);
    p[s.n + bytes] = 0;
    return csay_str(p, s.n + bytes);
}

typedef struct {
    CsayStr needle;
    int64_t* prefix;
} CsayByteSearch;

static void csay_prepare_byte_search(CsayByteSearch* search) {
    CsayStr sub = search->needle;
    if ((uint64_t)sub.n > SIZE_MAX / sizeof(int64_t)) return;
    int64_t* prefix = (int64_t*)malloc((size_t)sub.n * sizeof(*prefix));
    if (!prefix) return;
    prefix[0] = 0;
    for (int64_t i = 1, matched = 0; i < sub.n; i++) {
        while (matched && sub.p[i] != sub.p[matched]) matched = prefix[matched - 1];
        if (sub.p[i] == sub.p[matched]) matched++;
        prefix[i] = matched;
    }
    search->prefix = prefix;
}

static int64_t csay_search_bytes(CsayStr s, CsayByteSearch* search, int64_t from) {
    CsayStr sub = search->needle;
    int64_t last = s.n - sub.n;
    if (sub.n == 0) return from <= last ? from : -1;
    int probes = 0;
    while (from <= last && !search->prefix) {
        const char* candidate = s.p + from;
        if (*candidate != sub.p[0]) {
            candidate = (const char*)memchr(candidate + 1, (unsigned char)sub.p[0], (size_t)(last - from));
        }
        if (!candidate) break;
        int64_t index = candidate - s.p;
        if (sub.n == 1) return index;
        if (candidate[sub.n - 1] == sub.p[sub.n - 1]) {
            if (memcmp(candidate + 1, sub.p + 1, (size_t)(sub.n - 2)) == 0) return index;
            /* 长模式反复核对候选时用前缀表，避免重复比较相同的字节。 */
            if (sub.n >= 32 && last - index >= sub.n && probes < 16 && ++probes == 16) csay_prepare_byte_search(search);
        }
        from = index + 1;
    }
    if (search->prefix && from <= last) {
        for (int64_t i = from, matched = 0; i < s.n; i++) {
            while (matched && s.p[i] != sub.p[matched]) matched = search->prefix[matched - 1];
            if (s.p[i] == sub.p[matched]) matched++;
            if (matched == sub.n) return i - sub.n + 1;
        }
    }
    return -1;
}

static int64_t csay_find_bytes(CsayStr s, CsayStr sub, int64_t from) {
    CsayByteSearch search = {sub, NULL};
    int64_t match = csay_search_bytes(s, &search, from);
    if (search.prefix) free(search.prefix);
    return match;
}

static CsayInt csay_find_text(CsayStr s, CsayStr sub) {
    int64_t index = csay_find_bytes(s, sub, 0);
    if (index < 0) return -1;
    return csay_utf8_len(csay_str(s.p, index));
}

static void csay_list_reverse(CsayList* l) {
    int64_t i = 0, j = l->len - 1;
    while (i < j) {
        char* a = l->data + i * l->elem;
        char* b = l->data + j * l->elem;
        for (int64_t k = 0; k < l->elem; k++) {
            char t = a[k]; a[k] = b[k]; b[k] = t;
        }
        i++;
        j--;
    }
}

static CsayList* csay_list_slice(CsayList* l, CsayInt from, CsayInt to) {
    if (from < 0) from = 0;
    if (to > l->len) to = l->len;
    if (to < from) to = from;
    CsayList* r = csay_list_new_with_capacity(l->elem, to - from);
    r->len = to - from;
    if (r->len > 0) memcpy(r->data, l->data + from * l->elem, (size_t)(r->len * l->elem));
    return r;
}

static CsayList* csay_list_snapshot(CsayList* l) {
    return csay_list_slice(l, 0, l->len);
}

static CsayInt csay_list_extreme_uint(CsayList* l, int order) {
    if (l->len == 0) { csay_throw_error(csay_error(csay_lit("列表为空"), CSAY_ERR_INDEX)); return 0; }
    CsayInt* values = (CsayInt*)l->data;
    CsayInt best = values[0];
    for (int64_t i = 1; i < l->len; i++)
        if (csay_cmp_uint(&values[i], &best) == order) best = values[i];
    return best;
}

static CsayInt csay_list_max_uint(CsayList* l) { return csay_list_extreme_uint(l, 1); }
static CsayInt csay_list_min_uint(CsayList* l) { return csay_list_extreme_uint(l, -1); }

static CsayBool csay_list_max_bool(CsayList* l) {
    if (l->len == 0) { csay_throw_error(csay_error(csay_lit("列表为空"), CSAY_ERR_INDEX)); return false; }
    return csay_list_index_bool(l, true) >= 0;
}

static CsayBool csay_list_min_bool(CsayList* l) {
    if (l->len == 0) { csay_throw_error(csay_error(csay_lit("列表为空"), CSAY_ERR_INDEX)); return false; }
    return csay_list_index_bool(l, false) < 0;
}

static CsayInt csay_list_max_int(CsayList* l) {
    if (l->len == 0) { csay_throw_error(csay_error(csay_lit("列表为空"), CSAY_ERR_INDEX)); return 0; }
    CsayInt m = *(CsayInt*)l->data;
    for (int64_t i = 1; i < l->len; i++) {
        CsayInt v = *(CsayInt*)(l->data + i * l->elem);
        if (v > m) m = v;
    }
    return m;
}

static CsayFloat csay_list_max_float(CsayList* l) {
    if (l->len == 0) { csay_throw_error(csay_error(csay_lit("列表为空"), CSAY_ERR_INDEX)); return 0.0; }
    CsayFloat m = *(CsayFloat*)l->data;
    for (int64_t i = 1; i < l->len; i++) {
        CsayFloat v = *(CsayFloat*)(l->data + i * l->elem);
        if (v > m) m = v;
    }
    return m;
}

static CsayFloat32 csay_list_max_float32(CsayList* l) {
    if (l->len == 0) { csay_throw_error(csay_error(csay_lit("列表为空"), CSAY_ERR_INDEX)); return 0.0f; }
    CsayFloat32 m = *(CsayFloat32*)l->data;
    for (int64_t i = 1; i < l->len; i++) {
        CsayFloat32 v = *(CsayFloat32*)(l->data + i * l->elem);
        if (v > m) m = v;
    }
    return m;
}

static CsayStr csay_list_max_str(CsayList* l) {
    if (l->len == 0) { csay_throw_error(csay_error(csay_lit("列表为空"), CSAY_ERR_INDEX)); return csay_lit(""); }
    CsayStr m = *(CsayStr*)l->data;
    for (int64_t i = 1; i < l->len; i++) {
        CsayStr v = *(CsayStr*)(l->data + i * l->elem);
        if (csay_cmp_str(&v, &m) > 0) m = v;
    }
    return m;
}

static CsayInt csay_list_min_int(CsayList* l) {
    if (l->len == 0) { csay_throw_error(csay_error(csay_lit("列表为空"), CSAY_ERR_INDEX)); return 0; }
    CsayInt m = *(CsayInt*)l->data;
    for (int64_t i = 1; i < l->len; i++) {
        CsayInt v = *(CsayInt*)(l->data + i * l->elem);
        if (v < m) m = v;
    }
    return m;
}

static CsayFloat csay_list_min_float(CsayList* l) {
    if (l->len == 0) { csay_throw_error(csay_error(csay_lit("列表为空"), CSAY_ERR_INDEX)); return 0.0; }
    CsayFloat m = *(CsayFloat*)l->data;
    for (int64_t i = 1; i < l->len; i++) {
        CsayFloat v = *(CsayFloat*)(l->data + i * l->elem);
        if (v < m) m = v;
    }
    return m;
}

static CsayFloat32 csay_list_min_float32(CsayList* l) {
    if (l->len == 0) { csay_throw_error(csay_error(csay_lit("列表为空"), CSAY_ERR_INDEX)); return 0.0f; }
    CsayFloat32 m = *(CsayFloat32*)l->data;
    for (int64_t i = 1; i < l->len; i++) {
        CsayFloat32 v = *(CsayFloat32*)(l->data + i * l->elem);
        if (v < m) m = v;
    }
    return m;
}

static CsayStr csay_list_min_str(CsayList* l) {
    if (l->len == 0) { csay_throw_error(csay_error(csay_lit("列表为空"), CSAY_ERR_INDEX)); return csay_lit(""); }
    CsayStr m = *(CsayStr*)l->data;
    for (int64_t i = 1; i < l->len; i++) {
        CsayStr v = *(CsayStr*)(l->data + i * l->elem);
        if (csay_cmp_str(&v, &m) < 0) m = v;
    }
    return m;
}

/**
 * 把文本复制到当前区域之外。
 * 用法：区域 { 文本 t = ...; 返回 移出区域(t); }
 * 先退到外层分配器上复制，再恢复当前区域，这样区域回收后返回值仍然有效。
 */
static CsayStr csay_keep_str(CsayStr s) {
    CsayRegion* r = csay_region_top;
    csay_region_top = r == NULL ? NULL : r->prev;
    char* p = (char*)csay_alloc(s.n + 1);
    if (s.n > 0) memcpy(p, s.p, (size_t)s.n);
    p[s.n] = 0;
    csay_region_top = r;
    return csay_str(p, s.n);
}

/**
 * 把列表/数组复制到当前区域之外。
 * 元素为文本时逐项复制字符串；基本类型按字节复制。
 * 嵌套列表和表仍不能通过这里带出。
 */
static CsayList* csay_keep_list(CsayList* l) {
    CsayRegion* r = csay_region_top;
    csay_region_top = r == NULL ? NULL : r->prev;
    CsayList* out = csay_list_new_with_capacity(l->elem, l->len);
    if (l->elem == (int64_t)sizeof(CsayStr)) {
        for (int64_t i = 0; i < l->len; i++) {
            CsayStr v = *(CsayStr*)(l->data + i * l->elem);
            char* p = (char*)csay_alloc(v.n + 1);
            if (v.n > 0) memcpy(p, v.p, (size_t)v.n);
            p[v.n] = 0;
            CsayStr copy = csay_str(p, v.n);
            csay_list_add(out, &copy);
        }
    } else {
        out->len = l->len;
        memcpy(out->data, l->data, (size_t)(l->len * l->elem));
    }
    csay_region_top = r;
    return out;
}

/**
 * 把「列表的列表」复制到当前区域之外。
 * 内层只支持元素为基本类型或文本的列表。
 */
static CsayList* csay_keep_list_deep(CsayList* l) {
    CsayRegion* r = csay_region_top;
    csay_region_top = r == NULL ? NULL : r->prev;
    CsayList* out = csay_list_new_with_capacity(l->elem, l->len);
    for (int64_t i = 0; i < l->len; i++) {
        CsayList* inner = *(CsayList**)(l->data + i * l->elem);
        csay_region_top = r;
        CsayList* copy = csay_keep_list(inner);
        csay_region_top = r == NULL ? NULL : r->prev;
        csay_list_add(out, &copy);
    }
    csay_region_top = r;
    return out;
}

static CsayList* csay_args(void) {
    CsayList* l = csay_list_new((int64_t)sizeof(CsayStr));
#ifdef _WIN32
    /* Windows 的 main 参数是 ANSI 编码，中文路径会乱。
       这里直接从 UTF-16 命令行重新取参数，转成 UTF-8。 */
    const wchar_t* cmd = GetCommandLineW();
    size_t i = 0;
    int quoted = 0;
    /* 可执行文件名只用引号保护空格，余下参数遵循反斜杠与引号规则。 */
    while (cmd[i] != 0 && (quoted || (cmd[i] != L' ' && cmd[i] != L'\t'))) {
        if (cmd[i] == L'"') quoted = !quoted;
        i++;
    }
    wchar_t* buf = (wchar_t*)csay_alloc((int64_t)((wcslen(cmd + i) + 1) * sizeof(wchar_t)));
    while (cmd[i] != 0) {
        while (cmd[i] == L' ' || cmd[i] == L'\t') i++;
        if (cmd[i] == 0) break;
        int n = 0;
        quoted = 0;
        while (cmd[i] != 0) {
            int slashes = 0;
            while (cmd[i] == L'\\') { slashes++; i++; }
            if (cmd[i] == L'"') {
                for (int j = 0; j < slashes / 2; j++) buf[n++] = L'\\';
                if (slashes % 2 != 0) {
                    buf[n++] = L'"';
                } else if (quoted && cmd[i + 1] == L'"') {
                    buf[n++] = L'"';
                    i++;
                } else {
                    quoted = !quoted;
                }
                i++;
                continue;
            }
            for (int j = 0; j < slashes; j++) buf[n++] = L'\\';
            if (cmd[i] == 0 || (!quoted && (cmd[i] == L' ' || cmd[i] == L'\t'))) break;
            buf[n++] = cmd[i++];
        }
        int bytes = n == 0 ? 0 : WideCharToMultiByte(65001, 0, buf, n, NULL, 0, NULL, NULL);
        char* p = (char*)csay_alloc(bytes + 1);
        if (bytes > 0) WideCharToMultiByte(65001, 0, buf, n, p, bytes, NULL, NULL);
        p[bytes] = 0;
        CsayStr s = csay_str(p, bytes);
        csay_list_add(l, &s);
    }
#else
    for (int i = 1; i < g_csay_argc; i++) {
        CsayStr s = csay_str(g_csay_argv[i], (int64_t)strlen(g_csay_argv[i]));
        csay_list_add(l, &s);
    }
#endif
    return l;
}

/* ---------------- 哈希表：键值类型由创建时指定 ---------------- */

typedef struct {
    char* keys;
    char* vals;
    unsigned char* used;
    int64_t cap;
    int64_t len;
    int64_t keySize;
    int64_t valSize;
    uint64_t (*hash)(const void*);
    int (*eq)(const void*, const void*);
} CsayMap;

/* 文本键 */
static uint64_t csay_hash_str(const void* p) {
    CsayStr s = *(const CsayStr*)p;
    uint64_t h = 1469598103934665603ULL;
    for (int64_t i = 0; i < s.n; i++) {
        h ^= (unsigned char)s.p[i];
        h *= 1099511628211ULL;
    }
    return h;
}
static int csay_eq_str(const void* a, const void* b) {
    return csay_str_eq(*(const CsayStr*)a, *(const CsayStr*)b);
}

static uint64_t csay_hash_word(uint64_t x) {
    x ^= x >> 33;
    x *= 0xff51afd7ed558ccdULL;
    x ^= x >> 33;
    return x;
}

/* 整数键 */
static uint64_t csay_hash_int(const void* p) {
    return csay_hash_word((uint64_t)*(const CsayInt*)p);
}
static int csay_eq_int(const void* a, const void* b) {
    return *(const CsayInt*)a == *(const CsayInt*)b;
}

static uint64_t csay_hash_float(const void* p) {
    uint64_t bits;
    if (*(const CsayFloat*)p == 0.0) return 0;
    memcpy(&bits, p, sizeof(bits));
    return csay_hash_word(bits);
}

static int csay_eq_float(const void* a, const void* b) {
    return *(const CsayFloat*)a == *(const CsayFloat*)b;
}

static uint64_t csay_hash_float32(const void* p) {
    uint32_t bits;
    if (*(const CsayFloat32*)p == 0.0f) return 0;
    memcpy(&bits, p, sizeof(bits));
    return csay_hash_word(bits);
}

static int csay_eq_float32(const void* a, const void* b) {
    return *(const CsayFloat32*)a == *(const CsayFloat32*)b;
}

/* 用索引记录已保留的元素，仍按原顺序原地压紧列表。 */
static void csay_list_unique(CsayList* l, uint64_t (*hash)(const void*), int (*eq)(const void*, const void*)) {
    if (l->len < 2) return;
    size_t small[32];
    size_t* slots = l->len > 16 ? small : NULL;
    if (slots) memset(small, 0, sizeof(small));
    size_t cap = 32, indexed = 0;
    int64_t kept = 0;
    for (int64_t i = 0; i < l->len; i++) {
        char* value = l->data + i * l->elem;
        if (slots && eq(value, value)) {
            size_t mask = cap - 1;
            size_t hashed = (size_t)hash(value);
            size_t h = hashed & mask;
            while (slots[h] && !eq(l->data + (slots[h] - 1) * l->elem, value)) h = (h + 1) & mask;
            if (slots[h]) continue;
            if (indexed == cap / 2) {
                size_t* grown = cap <= SIZE_MAX / sizeof(*slots) / 2 ? calloc(cap * 2, sizeof(*slots)) : NULL;
                if (grown) {
                    mask = cap * 2 - 1;
                    for (size_t j = 0; j < cap; j++) {
                        if (!slots[j]) continue;
                        size_t destination = (size_t)hash(l->data + (slots[j] - 1) * l->elem) & mask;
                        while (grown[destination]) destination = (destination + 1) & mask;
                        grown[destination] = slots[j];
                    }
                    cap *= 2;
                    h = hashed & mask;
                    while (grown[h]) h = (h + 1) & mask;
                }
                if (slots != small) free(slots);
                slots = grown;
            }
            if (slots) {
                slots[h] = (size_t)kept + 1;
                indexed++;
            }
        }
        if (!slots) {
            int64_t j = 0;
            while (j < kept && !eq(l->data + j * l->elem, value)) j++;
            if (j != kept) continue;
        }
        if (kept != i) memcpy(l->data + kept * l->elem, value, (size_t)l->elem);
        kept++;
    }
    if (slots && slots != small) free(slots);
    /* GC 会扫描整个缓冲区，需要清除已移除文本的引用。 */
    if (kept < l->len) memset(l->data + kept * l->elem, 0, (size_t)((l->len - kept) * l->elem));
    l->len = kept;
}

static void csay_list_unique_int(CsayList* l) { csay_list_unique(l, csay_hash_int, csay_eq_int); }
static void csay_list_unique_float(CsayList* l) { csay_list_unique(l, csay_hash_float, csay_eq_float); }
static void csay_list_unique_float32(CsayList* l) { csay_list_unique(l, csay_hash_float32, csay_eq_float32); }
static void csay_list_unique_str(CsayList* l) { csay_list_unique(l, csay_hash_str, csay_eq_str); }

/* 真假键 */
static uint64_t csay_hash_bool(const void* p) {
    return *(const CsayBool*)p ? 1 : 0;
}
static int csay_eq_bool(const void* a, const void* b) {
    return *(const CsayBool*)a == *(const CsayBool*)b;
}

static void csay_list_unique_bool(CsayList* l) {
    if (l->len < 2) return;
    CsayBool* values = (CsayBool*)l->data;
    CsayBool other = !values[0];
    l->len = csay_list_index_bool(l, other) < 0 ? 1 : 2;
    if (l->len == 2) values[1] = other;
}

static CsayMap* csay_map_new_with_capacity(int64_t keySize, int64_t valSize,
                                           uint64_t (*hash)(const void*),
                                           int (*eq)(const void*, const void*), int64_t capacity) {
    CsayMap* m = (CsayMap*)csay_alloc((int64_t)sizeof(CsayMap));
    m->cap = capacity;
    m->len = 0;
    m->keySize = keySize;
    m->valSize = valSize;
    m->hash = hash;
    m->eq = eq;
    m->keys = (char*)csay_alloc(capacity * keySize);
    m->vals = (char*)csay_alloc(capacity * valSize);
    m->used = (unsigned char*)csay_alloc(capacity);
    memset(m->used, 0, (size_t)capacity);
    return m;
}

static CsayMap* csay_map_new(int64_t keySize, int64_t valSize,
                             uint64_t (*hash)(const void*),
                             int (*eq)(const void*, const void*)) {
    return csay_map_new_with_capacity(keySize, valSize, hash, eq, 16);
}

static CsayMap* csay_map_for_copy(const CsayMap* source) {
    int64_t capacity = 16;
    while (source->len >= capacity - capacity / 4) capacity *= 2;
    return csay_map_new_with_capacity(source->keySize, source->valSize, source->hash, source->eq, capacity);
}

static int64_t csay_map_probe(CsayMap* m, const void* k) {
    uint64_t h = m->hash(k) & (uint64_t)(m->cap - 1);
    for (;;) {
        if (!m->used[h]) return (int64_t)h;
        if (m->eq(m->keys + (int64_t)h * m->keySize, k)) return (int64_t)h;
        h = (h + 1) & (uint64_t)(m->cap - 1);
    }
}

#ifdef CSAY_DEBUGGER
/* 展开表按有效槽分页，子节点路径记录实际槽号。单键读取直接探测，不插入或抛出缺键异常。 */
static void csay_dbg_map(const char* key, int slot, CsayMap* m, char kind, CsayDbgItem item, CsayDbgPage* page) {
    if (!page) {
        fprintf(stderr, "##CSAYDBG|A|%s|%d|%lld\n", key, slot, m ? (long long)m->len : -1LL);
        return;
    }
    if (page->slot != slot || !m || !m->len) return;
    if (*page->path == ' ') {
        CsayInt i = csay_dbg_number(&page->path);
        page->slot = -1;
        if (i >= 0 && i < m->cap && m->used[i]) item(m->vals, i, page);
        return;
    }
    if (page->start < 0) return;
    CsayInt i = page->next ? page->start : 0, skip = page->next ? 0 : page->start, remaining = page->count;
    if (page->key) {
        if (kind == 's') {
            CsayStr k = csay_str(page->key, page->start);
            i = csay_map_probe(m, &k);
        } else if (kind == 'b') {
            if (page->start != 1) return;
            CsayBool k = page->key[0] != 0;
            i = csay_map_probe(m, &k);
        } else {
            if (page->start != 8) return;
            uint64_t bits = 0;
            for (int j = 0; j < 8; j++) bits = (bits << 8) | (unsigned char)page->key[j];
            CsayInt k = (CsayInt)bits;
            i = csay_map_probe(m, &k);
        }
        if (!m->used[i]) return;
        skip = 0;
    }
    for (; i < m->cap && remaining > 0; i++) {
        if (!m->used[i]) continue;
        if (skip > 0) { skip--; continue; }
        const char* k = m->keys + i * m->keySize;
        fprintf(stderr, "##CSAYDBG|K|%lld|", (long long)i);
        if (kind == 's') csay_dbg_text(*(const CsayStr*)k);
        else if (kind == 'b') csay_dbg_text(csay_str_of_bool(*(const CsayBool*)k));
        else if (kind == 'u') fprintf(stderr, "%llu\n", (unsigned long long)*(const CsayInt*)k);
        else fprintf(stderr, "%lld\n", (long long)*(const CsayInt*)k);
        item(m->vals, i, NULL);
        remaining--;
    }
}
#endif
static void csay_map_rehash(CsayMap* m) {
    int64_t oldCap = m->cap;
    char* oldKeys = m->keys;
    char* oldVals = m->vals;
    unsigned char* oldUsed = m->used;
    m->cap = oldCap * 2;
    m->keys = (char*)csay_alloc(m->cap * m->keySize);
    m->vals = (char*)csay_alloc(m->cap * m->valSize);
    m->used = (unsigned char*)csay_alloc(m->cap);
    memset(m->used, 0, (size_t)m->cap);
    m->len = 0;
    for (int64_t i = 0; i < oldCap; i++) {
        if (!oldUsed[i]) continue;
        int64_t h = csay_map_probe(m, oldKeys + i * m->keySize);
        memcpy(m->keys + h * m->keySize, oldKeys + i * m->keySize, (size_t)m->keySize);
        memcpy(m->vals + h * m->valSize, oldVals + i * m->valSize, (size_t)m->valSize);
        m->used[h] = 1;
        m->len++;
    }
    /* 旧表随区域一起回收，不单独 free */
}

static void csay_map_set(CsayMap* m, const void* k, const void* v) {
    int64_t h = csay_map_probe(m, k);
    if (!m->used[h]) {
        if ((m->len + 1) * 4 >= m->cap * 3) {
            csay_map_rehash(m);
            h = csay_map_probe(m, k);
        }
        memcpy(m->keys + h * m->keySize, k, (size_t)m->keySize);
        m->used[h] = 1;
        m->len++;
    }
    memcpy(m->vals + h * m->valSize, v, (size_t)m->valSize);
}

/**
 * 容器深复制描述：支持任意层嵌套的列表和表，叶子只能是基本类型或文本。
 * kind：0 基本类型，1 文本，2 列表，3 表。
 */
typedef struct CsayKeepDesc {
    int kind;
    int64_t size;
    const struct CsayKeepDesc* elem;
    const struct CsayKeepDesc* key;
} CsayKeepDesc;

/** 当前区域已经切到外层，按描述递归复制值。 */
static void csay_keep_value(const CsayKeepDesc* d, const void* src, void* dst) {
    if (d->kind == 0) {
        memcpy(dst, src, (size_t)d->size);
        return;
    }
    if (d->kind == 1) {
        CsayStr s = *(const CsayStr*)src;
        char* p = (char*)csay_alloc(s.n + 1);
        if (s.n > 0) memcpy(p, s.p, (size_t)s.n);
        p[s.n] = 0;
        *(CsayStr*)dst = csay_str(p, s.n);
        return;
    }
    if (d->kind == 2) {
        CsayList* l = *(CsayList**)src;
        CsayList* out = NULL;
        if (l != NULL) {
            out = csay_list_new_with_capacity(l->elem, l->len);
            for (int64_t i = 0; i < l->len; i++) {
                csay_keep_value(d->elem, l->data + i * l->elem, out->data + i * l->elem);
            }
            out->len = l->len;
        }
        *(CsayList**)dst = out;
        return;
    }
    CsayMap* m = *(CsayMap**)src;
    CsayMap* out = NULL;
    if (m != NULL) {
        out = csay_map_for_copy(m);
        for (int64_t i = 0; i < m->cap; i++) {
            if (!m->used[i]) continue;
            const char* key = m->keys + i * m->keySize;
            int64_t slot = csay_map_probe(out, key);
            csay_keep_value(d->key, key, out->keys + slot * out->keySize);
            csay_keep_value(d->elem, m->vals + i * m->valSize, out->vals + slot * out->valSize);
            out->used[slot] = 1;
            out->len++;
        }
    }
    *(CsayMap**)dst = out;
}

static CsayList* csay_keep_list_as(CsayList* l, const CsayKeepDesc* d) {
    CsayRegion* r = csay_region_top;
    csay_region_top = r == NULL ? NULL : r->prev;
    CsayList* out = NULL;
    csay_keep_value(d, &l, &out);
    csay_region_top = r;
    return out;
}

static CsayMap* csay_keep_map_as(CsayMap* m, const CsayKeepDesc* d) {
    CsayRegion* r = csay_region_top;
    csay_region_top = r == NULL ? NULL : r->prev;
    CsayMap* out = NULL;
    csay_keep_value(d, &m, &out);
    csay_region_top = r;
    return out;
}

/**
 * 把表复制到当前区域之外。
 * 文本键和文本值会复制字符串内容；其他基本类型按字节复制。
 * 值本身是列表或表的嵌套结构仍不能通过这里带出。
 */
static CsayMap* csay_keep_map(CsayMap* m) {
    CsayRegion* r = csay_region_top;
    csay_region_top = r == NULL ? NULL : r->prev;
    CsayMap* out = csay_map_for_copy(m);
    for (int64_t i = 0; i < m->cap; i++) {
        if (!m->used[i]) continue;
        const void* kp = m->keys + i * m->keySize;
        const void* vp = m->vals + i * m->valSize;
        CsayStr ks;
        CsayStr vs;
        if (m->keySize == (int64_t)sizeof(CsayStr)) {
            CsayStr old = *(CsayStr*)kp;
            char* p = (char*)csay_alloc(old.n + 1);
            if (old.n > 0) memcpy(p, old.p, (size_t)old.n);
            p[old.n] = 0;
            ks = csay_str(p, old.n);
            kp = &ks;
        }
        if (m->valSize == (int64_t)sizeof(CsayStr)) {
            CsayStr old = *(CsayStr*)vp;
            char* p = (char*)csay_alloc(old.n + 1);
            if (old.n > 0) memcpy(p, old.p, (size_t)old.n);
            p[old.n] = 0;
            vs = csay_str(p, old.n);
            vp = &vs;
        }
        csay_map_set(out, kp, vp);
    }
    csay_region_top = r;
    return out;
}

/**
 * 把「值为列表的表」复制到当前区域之外。
 * 列表值只支持元素为基本类型或文本的列表。
 */
static CsayMap* csay_keep_map_list(CsayMap* m) {
    CsayRegion* r = csay_region_top;
    csay_region_top = r == NULL ? NULL : r->prev;
    CsayMap* out = csay_map_for_copy(m);
    for (int64_t i = 0; i < m->cap; i++) {
        if (!m->used[i]) continue;
        const void* kp = m->keys + i * m->keySize;
        const void* vp = m->vals + i * m->valSize;
        CsayStr ks;
        if (m->keySize == (int64_t)sizeof(CsayStr)) {
            CsayStr old = *(CsayStr*)kp;
            char* p = (char*)csay_alloc(old.n + 1);
            if (old.n > 0) memcpy(p, old.p, (size_t)old.n);
            p[old.n] = 0;
            ks = csay_str(p, old.n);
            kp = &ks;
        }
        csay_region_top = r;
        CsayList* copy = csay_keep_list(*(CsayList**)vp);
        csay_region_top = r == NULL ? NULL : r->prev;
        csay_map_set(out, kp, &copy);
    }
    csay_region_top = r;
    return out;
}

/**
 * 把「值为表的表」复制到当前区域之外。
 * 内层表的值只支持基本类型或文本。
 */
static CsayMap* csay_keep_map_map(CsayMap* m) {
    CsayRegion* r = csay_region_top;
    csay_region_top = r == NULL ? NULL : r->prev;
    CsayMap* out = csay_map_for_copy(m);
    for (int64_t i = 0; i < m->cap; i++) {
        if (!m->used[i]) continue;
        const void* kp = m->keys + i * m->keySize;
        const void* vp = m->vals + i * m->valSize;
        CsayStr ks;
        if (m->keySize == (int64_t)sizeof(CsayStr)) {
            CsayStr old = *(CsayStr*)kp;
            char* p = (char*)csay_alloc(old.n + 1);
            if (old.n > 0) memcpy(p, old.p, (size_t)old.n);
            p[old.n] = 0;
            ks = csay_str(p, old.n);
            kp = &ks;
        }
        csay_region_top = r;
        CsayMap* copy = csay_keep_map(*(CsayMap**)vp);
        csay_region_top = r == NULL ? NULL : r->prev;
        csay_map_set(out, kp, &copy);
    }
    csay_region_top = r;
    return out;
}

static void* csay_map_ptr(CsayMap* m, const void* k) {
    int64_t h = csay_map_probe(m, k);
    return m->used[h] ? m->vals + h * m->valSize : NULL;
}

static CsayBool csay_map_has(CsayMap* m, const void* k) {
    return csay_map_ptr(m, k) != NULL;
}

static void* csay_map_ptr_or(CsayMap* m, const void* k, void* def) {
    void* p = csay_map_ptr(m, k);
    return p == NULL ? def : p;
}

static CsayStr csay_map_text_or(CsayMap* m, const void* k, CsayStr def) {
    if (m == NULL) return def;
    return *(CsayStr*)csay_map_ptr_or(m, k, &def);
}

static void* csay_map_at(CsayMap* m, const void* k) {
    void* p = csay_map_ptr(m, k);
    if (p == NULL) {
        fputs("\xE8\xA1\xA8\xE9\x87\x8C\xE6\xB2\xA1\xE6\x9C\x89\xE8\xBF\x99\xE4\xB8\xAA\xE9\x94\xAE\n", stderr);
        exit(1);
    }
    return p;
}

/* 只移动探测路径经过空洞的条目，直到本段探测链结束。 */
static void csay_map_remove(CsayMap* m, const void* k) {
    uint64_t hole = (uint64_t)csay_map_probe(m, k);
    if (!m->used[hole]) return;
    uint64_t mask = (uint64_t)(m->cap - 1);
    for (uint64_t next = (hole + 1) & mask; m->used[next]; next = (next + 1) & mask) {
        char* key = m->keys + next * m->keySize;
        uint64_t home = m->hash(key) & mask;
        if (((hole - home) & mask) >= ((next - home) & mask)) continue;
        memcpy(m->keys + hole * m->keySize, key, (size_t)m->keySize);
        memcpy(m->vals + hole * m->valSize, m->vals + next * m->valSize, (size_t)m->valSize);
        hole = next;
    }
    m->used[hole] = 0;
    memset(m->keys + hole * m->keySize, 0, (size_t)m->keySize);
    memset(m->vals + hole * m->valSize, 0, (size_t)m->valSize);
    m->len--;
}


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

static CsayDec csay_dec_from_uint(uint64_t u) {
    CsayDec a = csay_dec_zero();
    CsayDec t;
    int i;
    csay_dec_set_u64(&t, u);
    for (i = 0; i < 4; i++) a.v[i + 1] = t.v[i];
    a.neg = u == 0 ? 0 : 1;
    return a;
}

static CsayDec csay_dec_from_long(CsayInt x) {
    CsayDec a = csay_dec_from_uint(x < 0 ? 0 - (uint64_t)x : (uint64_t)x);
    if (x < 0) a.neg = -1;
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

static uint32_t csay_dec_scale_digits(const uint32_t* src, uint32_t* dest, int count, uint32_t scale) {
    uint64_t carry = 0;
    for (int i = 0; i < count; i++) {
        uint64_t product = (uint64_t)src[i] * scale + carry;
        carry = product / CSAY_DEC_BASE;
        dest[i] = (uint32_t)(product - carry * CSAY_DEC_BASE);
    }
    return (uint32_t)carry;
}

/* 以规格化除数的高两位估计商，再用减法修正偏大的估计。 */
static uint32_t csay_dec_div_digit(uint32_t* dividend, const uint32_t* divisor, int count) {
    uint64_t high = divisor[count - 1];
    uint64_t head = (uint64_t)dividend[count] * CSAY_DEC_BASE + dividend[count - 1];
    uint64_t digit = head / high;
    if (digit >= CSAY_DEC_BASE) digit = CSAY_DEC_BASE - 1;
    uint64_t remainder = head - digit * high;
    while (remainder < CSAY_DEC_BASE &&
           digit * divisor[count - 2] > remainder * CSAY_DEC_BASE + dividend[count - 2]) {
        digit--;
        remainder += high;
    }

    uint64_t borrow = 0;
    for (int i = 0; i < count; i++) {
        uint64_t product = digit * divisor[i] + borrow;
        borrow = product / CSAY_DEC_BASE;
        uint32_t low = (uint32_t)(product - borrow * CSAY_DEC_BASE);
        if (dividend[i] < low) {
            dividend[i] += CSAY_DEC_BASE;
            borrow++;
        }
        dividend[i] -= low;
    }
    if (dividend[count] < borrow) {
        digit--;
        uint32_t carry = 0;
        for (int i = 0; i < count; i++) {
            uint32_t sum = dividend[i] + divisor[i] + carry;
            carry = sum >= CSAY_DEC_BASE;
            dividend[i] = carry ? sum - CSAY_DEC_BASE : sum;
        }
    }
    /* 当前窗口的最高位已被消费，下一轮只读取它下面的余数。 */
    return (uint32_t)digit;
}

static CsayDec csay_dec_div(CsayDec a, CsayDec b) {
    CsayDec r = csay_dec_zero();
    if (a.neg == 0 || b.neg == 0) return r;
    uint32_t numerator[] = { 0, a.v[0], a.v[1], a.v[2], a.v[3], a.v[4] };
    int n = 6;
    while (numerator[n - 1] == 0) n--;
    int d = 5;
    while (b.v[d - 1] == 0) d--;
    if (n < d) return r;

    /* 丢掉双方较低的零位权，不改变整数商；小整数除数也能走单位长除法。 */
    int low = 0;
    while (b.v[low] == 0) low++;
    const uint32_t* num = numerator + low;
    const uint32_t* den = b.v + low;
    n -= low;
    d -= low;
    if (d == 1) {
        uint64_t remainder = 0;
        for (int i = n - 1; i >= 0; i--) {
            uint64_t partial = remainder * CSAY_DEC_BASE + num[i];
            uint32_t digit = (uint32_t)(partial / den[0]);
            remainder = partial - (uint64_t)digit * den[0];
            if (i < 5) r.v[i] = digit;
        }
    } else {
        uint32_t dividend[7], divisor[5];
        uint32_t scale = CSAY_DEC_BASE / (den[d - 1] + 1u);
        csay_dec_scale_digits(den, divisor, d, scale);
        dividend[n] = csay_dec_scale_digits(num, dividend, n, scale);
        for (int i = n - d; i >= 0; i--) {
            r.v[i] = csay_dec_div_digit(dividend + i, divisor, d);
        }
    }
    r.neg = a.neg == b.neg ? 1 : -1;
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

static uint64_t csay_dec_magnitude(CsayDec a) {
    uint64_t acc = 0;
    int i;
    for (i = 4; i >= 1; i--) {
        if (acc > (UINT64_MAX - (uint64_t)a.v[i]) / CSAY_DEC_BASE) { acc = UINT64_MAX; break; }
        acc = acc * CSAY_DEC_BASE + a.v[i];
    }
    return acc;
}

static CsayInt csay_dec_to_uint(CsayDec a) {
    uint64_t acc = csay_dec_magnitude(a);
    return (CsayInt)(a.neg < 0 ? 0 - acc : acc);
}

static CsayInt csay_dec_to_long(CsayDec a) {
    uint64_t acc = csay_dec_magnitude(a);
    if (acc > (uint64_t)INT64_MAX) return a.neg < 0 ? INT64_MIN : INT64_MAX;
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
    CsayAny a; a.tag = 8; a.u.s = csay_dec_to_text(v); return a;
}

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

/* ---------------- 文本切分 ---------------- */

static CsayList* csay_split(CsayStr s, CsayStr sep) {
    if (sep.n == 0) {
        /* 空分隔符按 Unicode 码点切成单个字符，自举编译器用它避免 O(n²) 下标 */
        CsayList* l = csay_list_new_with_capacity(sizeof(CsayStr), csay_utf8_len(s));
        int64_t i = 0;
        while (i < s.n) {
            int len = csay_utf8_seq_len((unsigned char)s.p[i]);
            if (i + len > s.n) len = 1;
            CsayStr part = csay_str(s.p + i, len);
            if (l->len < l->cap) ((CsayStr*)l->data)[l->len++] = part;
            else csay_list_add(l, &part);
            i += len;
        }
        return l;
    }
    CsayList* l = csay_list_new(sizeof(CsayStr));
    CsayByteSearch search = {sep, NULL};
    int64_t start = 0;
    int64_t match;
    while ((match = csay_search_bytes(s, &search, start)) >= 0) {
        CsayStr part = csay_str(s.p + start, match - start);
        csay_list_add(l, &part);
        start = match + sep.n;
    }
    if (search.prefix) free(search.prefix);
    CsayStr last = csay_str(s.p + start, s.n - start);
    csay_list_add(l, &last);
    return l;
}

static int csay_is_space(unsigned char c) {
    return c == ' ' || c == '\t' || c == '\n' || c == '\r' || c == '\f' || c == '\v';
}

static CsayList* csay_split_ws(CsayStr s) {
    CsayList* l = csay_list_new((int64_t)sizeof(CsayStr));
    int64_t i = 0;
    while (i < s.n) {
        while (i < s.n && csay_is_space((unsigned char)s.p[i])) i++;
        if (i >= s.n) break;
        int64_t start = i;
        while (i < s.n && !csay_is_space((unsigned char)s.p[i])) i++;
        CsayStr part = csay_str(s.p + start, i - start);
        csay_list_add(l, &part);
    }
    return l;
}

/* ---------------- 异常：setjmp / longjmp ---------------- */

typedef struct CsayTry {
    jmp_buf buf;
    struct CsayTry* prev;
    CsayRegion* region;
#ifdef CSAY_DEBUGGER
    CsayDbgFrame* debugFrame;
#endif
    volatile CsayError err;
} CsayTry;

static CsayTry* csay_try_top = NULL;

static void csay_try_init(CsayTry* frame) {
    frame->prev = csay_try_top;
    frame->region = csay_region_top;
#ifdef CSAY_DEBUGGER
    frame->debugFrame = csay_dbg_top;
#endif
}

static CsayError csay_error(CsayStr msg, CsayInt kind) {
    CsayError e;
    e.msg = msg;
    e.kind = kind;
    e.ok = 1;
    return e;
}

static CsayError csay_error_null(void) {
    CsayError e;
    e.msg = csay_lit("");
    e.kind = 0;
    e.ok = 0;
    return e;
}

static CsayInt csay_error_equal(CsayError a, CsayError b) {
    if (a.ok != b.ok) return 0;
    if (!a.ok) return 1;
    return a.kind == b.kind && csay_str_eq(a.msg, b.msg);
}

static CsayStr csay_error_kind_name(CsayInt kind) {
    if (kind == CSAY_ERR_CANCEL) return csay_lit("取消异常");
    if (kind == CSAY_ERR_TIMEOUT) return csay_lit("超时异常");
    if (kind == CSAY_ERR_ARG) return csay_lit("\xE5\x8F\x82\xE6\x95\xB0\xE5\xBC\x82\xE5\xB8\xB8");
    if (kind == CSAY_ERR_STATE) return csay_lit("\xE7\x8A\xB6\xE6\x80\x81\xE5\xBC\x82\xE5\xB8\xB8");
    if (kind == CSAY_ERR_FILE) return csay_lit("\xE6\x96\x87\xE4\xBB\xB6\xE5\xBC\x82\xE5\xB8\xB8");
    if (kind == CSAY_ERR_INDEX) return csay_lit("\xE8\xB6\x8A\xE7\x95\x8C\xE5\xBC\x82\xE5\xB8\xB8");
    if (kind == CSAY_ERR_FORMAT) return csay_lit("\xE6\xA0\xBC\xE5\xBC\x8F\xE5\xBC\x82\xE5\xB8\xB8");
    return csay_lit("\xE5\xBC\x82\xE5\xB8\xB8");
}

static CsayStr csay_error_ns_msg(CsayError e) {
    return e.ok ? e.msg : csay_lit("");
}

static CsayStr csay_error_ns_kind(CsayError e) {
    return e.ok ? csay_error_kind_name(e.kind) : csay_lit("");
}

static void csay_throw_error(CsayError e) {
    if (csay_try_top == NULL) {
        fputs("\xE6\x9C\xAA\xE5\xA4\x84\xE7\x90\x86\xE7\x9A\x84\xE5\xBC\x82\xE5\xB8\xB8\xEF\xBC\x9A", stderr);
        if (e.msg.n > 0) fwrite(e.msg.p, 1, (size_t)e.msg.n, stderr);
        fputc('\n', stderr);
        exit(1);
    }
    while (csay_region_top && csay_region_top != csay_try_top->region) {
        if (e.msg.n) e.msg = csay_keep_str(e.msg);
        csay_region_end(csay_region_top);
    }
#ifdef CSAY_DEBUGGER
    csay_dbg_top = csay_try_top->debugFrame;
    if (csay_dbg_top) csay_dbg_clear();
#endif
    csay_try_top->err = e;
    longjmp(csay_try_top->buf, 1);
}

static void csay_throw(CsayStr msg) {
    csay_throw_error(csay_error(msg, CSAY_ERR_BASE));
}

static void csay_assert(CsayBool cond, CsayStr msg) {
    if (cond) return;
    if (msg.n == 0) msg = csay_lit("断言失败");
    csay_throw_error(csay_error(msg, CSAY_ERR_STATE));
}

/* ---------------- 其它常用库函数 ---------------- */

static CsayFloat csay_random(void) {
    return (CsayFloat)rand() / (CsayFloat)RAND_MAX;
}

static CsayInt csay_random_int(CsayInt lo, CsayInt hi) {
    if (hi < lo) { CsayInt t = lo; lo = hi; hi = t; }
    CsayInt span = hi - lo + 1;
    if (span <= 0) return lo;
    return lo + (CsayInt)(rand() % span);
}

static void csay_random_seed(CsayInt seed) {
    srand((unsigned)seed);
}
static CsayStr csay_read_line(void) {
#ifdef CSAY_DEBUGGER
    // 调试适配器此时只会转交用户输入，直到程序继续执行。
    fflush(stdout);
    fputs("##CSAYDBG|INPUT\n", stderr);
    fflush(stderr);
    if (csay_dbg_fast && csay_dbg_prefix() != 'i') return csay_str("", 0);
#elif defined(CSAY_EDITOR_RUN)
    const char* input_marker = getenv("CSAY_EDITOR_INPUT");
    if (input_marker != NULL) {
        fputs(input_marker, stdout);
        fflush(stdout);
    }
#endif
#ifdef _WIN32
    void* h = GetStdHandle((unsigned long)-10);
    unsigned long mode = 0;
    if (h != NULL && GetConsoleMode(h, &mode)) {
        wchar_t wbuf[4096];
        unsigned long got = 0;
        if (ReadConsoleW(h, wbuf, 4095, &got, NULL)) {
            while (got > 0 && (wbuf[got - 1] == L'\n' || wbuf[got - 1] == L'\r')) got--;
            int bytes = WideCharToMultiByte(65001, 0, wbuf, (int)got, NULL, 0, NULL, NULL);
            char* p = (char*)csay_alloc(bytes + 1);
            if (bytes > 0) WideCharToMultiByte(65001, 0, wbuf, (int)got, p, bytes, NULL, NULL);
            p[bytes] = 0;
            return csay_str(p, bytes);
        }
    }
#endif
    int64_t cap = 128;
    int64_t len = 0;
    char* buf = (char*)csay_alloc(cap);
    int c;
    while ((c = fgetc(stdin)) != EOF && c != '\n') {
        if (len + 1 >= cap) {
            char* next = (char*)csay_alloc(cap * 2);
            memcpy(next, buf, (size_t)len);
            buf = next;
            cap *= 2;
        }
        buf[len++] = (char)c;
    }
    if (len > 0 && buf[len - 1] == '\r') len--;
    buf[len] = 0;
    return csay_str(buf, len);
}
/* 询问：先打印提示（不换行），再读一行输入 */
static CsayStr csay_ask(CsayStr prompt) {
    if (prompt.n > 0) {
        printf("%.*s", (int)prompt.n, prompt.p);
        fflush(stdout);
    }
    return csay_read_line();
}

static CsayStr csay_str_upper(CsayStr s) {
    CsayStr buf = csay_str((char*)csay_alloc(s.n + 1), s.n);
    char* out = (char*)buf.p;
    for (int64_t i = 0; i < s.n; i++) {
        char c = s.p[i];
        out[i] = (c >= 'a' && c <= 'z') ? (char)(c - 'a' + 'A') : c;
    }
    out[s.n] = 0;
    return buf;
}

static CsayStr csay_str_lower(CsayStr s) {
    CsayStr buf = csay_str((char*)csay_alloc(s.n + 1), s.n);
    char* out = (char*)buf.p;
    for (int64_t i = 0; i < s.n; i++) {
        char c = s.p[i];
        out[i] = (c >= 'A' && c <= 'Z') ? (char)(c - 'A' + 'a') : c;
    }
    out[s.n] = 0;
    return buf;
}

static CsayStr csay_str_trim(CsayStr s) {
    int64_t start = 0;
    int64_t end = s.n;
    while (start < end && (s.p[start] == ' ' || s.p[start] == '\t' || s.p[start] == '\r' || s.p[start] == '\n')) start++;
    while (end > start && (s.p[end - 1] == ' ' || s.p[end - 1] == '\t' || s.p[end - 1] == '\r' || s.p[end - 1] == '\n')) end--;
    return csay_str((char*)s.p + start, end - start);
}

static CsayStr csay_str_replace(CsayStr s, CsayStr from, CsayStr to) {
    if (from.n == 0 || csay_str_eq(from, to)) return s;
    CsayByteSearch search = {from, NULL};
    int64_t first = csay_search_bytes(s, &search, 0);
    if (first < 0) {
        if (search.prefix) free(search.prefix);
        return s;
    }
    int64_t length = s.n;
    int64_t change = to.n - from.n;
    if (change != 0) {
        for (int64_t match = first; match >= 0; match = csay_search_bytes(s, &search, match + from.n)) {
            if (change > INT64_MAX - 8 - length) {
                if (search.prefix) free(search.prefix);
                csay_throw_error(csay_error(csay_lit("替换后的文本过长"), CSAY_ERR_ARG));
                return csay_lit("");
            }
            length += change;
        }
    }
    char* result = (char*)csay_alloc(length + 1);
    int64_t start = 0, offset = 0;
    for (int64_t match = first; match >= 0; match = csay_search_bytes(s, &search, start)) {
        int64_t count = match - start;
        memcpy(result + offset, s.p + start, (size_t)count);
        offset += count;
        if (to.n > 0) memcpy(result + offset, to.p, (size_t)to.n);
        offset += to.n;
        start = match + from.n;
    }
    if (search.prefix) free(search.prefix);
    memcpy(result + offset, s.p + start, (size_t)(s.n - start));
    result[length] = 0;
    return csay_str(result, length);
}

static CsayBool csay_str_contains(CsayStr s, CsayStr sub) {
    return csay_find_bytes(s, sub, 0) >= 0;
}

/* TCC 没有 strtoll（且它的 long 是 32 位），手写解析 */
static CsayInt csay_str_to_int(CsayStr s) {
    uint64_t v = 0;
    int neg = 0;
    int64_t i = 0;
    while (i < s.n && (s.p[i] == ' ' || s.p[i] == '\t')) i++;
    if (i < s.n && (s.p[i] == '-' || s.p[i] == '+')) {
        neg = s.p[i] == '-';
        i++;
    }
    for (; i < s.n && s.p[i] >= '0' && s.p[i] <= '9'; i++) {
        v = v * 10 + (s.p[i] - '0');
    }
    return (CsayInt)(neg ? 0 - v : v);
}

static CsayFloat csay_str_to_float(CsayStr s) {
    char* p = (char*)malloc((size_t)s.n + 1);
    memcpy(p, s.p, (size_t)s.n);
    p[s.n] = 0;
    CsayFloat v = (CsayFloat)atof(p);
    free(p);
    return v;
}

static CsayFloat32 csay_str_to_float32(CsayStr s) {
    return (CsayFloat32)csay_str_to_float(s);
}

static CsayFloat csay_any_to_float(CsayAny v) {
    switch (v.tag) {
        case 0: return 0;
        case 2: return v.u.f;
        case 3: return v.u.f32;
        case 4: return v.u.b ? 1 : 0;
        case 5: case 8: return csay_str_to_float(v.u.s);
        case 6: return (CsayFloat)v.u.i;
        case 15: return (CsayFloat)(uint64_t)v.u.i;
        default:
            if (csay_any_is_integer(v.tag)) return (CsayFloat)v.u.i;
            csay_any_mismatch();
            return 0;
    }
}

static CsayInt csay_any_to_int(CsayAny v) {
    if (csay_any_is_integer(v.tag) || v.tag == 6) return v.u.i;
    if (v.tag == 5 || v.tag == 8) return csay_str_to_int(v.u.s);
    CsayFloat f = csay_any_to_float(v);
    if (!(f >= -9223372036854775808.0 && f < 9223372036854775808.0)) csay_any_mismatch();
    return (CsayInt)f;
}

static CsayBool csay_write_file(CsayStr path, CsayStr content) {
    char* name = (char*)malloc((size_t)path.n + 1);
    memcpy(name, path.p, (size_t)path.n);
    name[path.n] = 0;
    FILE* f = csay_fopen_utf8(name, "wb");
    free(name);
    if (f == NULL) return false;
    CsayBool complete = content.n == 0 || fwrite(content.p, 1, (size_t)content.n, f) == (size_t)content.n;
    int closed = fclose(f);
    return complete && closed == 0;
}

/* 流式文件句柄：最多同时打开 32 个，-1 表示失败 */
static FILE* csay_open_files[32];

static CsayInt csay_file_open(CsayStr path, CsayStr mode) {
    char* name = csay_cstr(path);
    char* how = csay_cstr(mode);
    const char* fmode = NULL;
    if (strcmp(how, "\xE8\xAF\xBB") == 0) fmode = "rb";
    else if (strcmp(how, "\xE5\x86\x99") == 0) fmode = "wb";
    else if (strcmp(how, "\xE8\xBF\xBD\xE5\x8A\xA0") == 0) fmode = "ab";
    if (fmode == NULL) {
        free(name); free(how);
        return -1;
    }
    FILE* f = csay_fopen_utf8(name, fmode);
    free(name); free(how);
    if (f == NULL) return -1;
    for (int i = 0; i < 32; i++) {
        if (csay_open_files[i] == NULL) {
            csay_open_files[i] = f;
            return (CsayInt)i;
        }
    }
    fclose(f);
    return -1;
}

static FILE* csay_file_at(CsayInt handle) {
    if (handle < 0 || handle >= 32) return NULL;
    return csay_open_files[handle];
}

static CsayStr csay_file_read_line(CsayInt handle) {
    FILE* f = csay_file_at(handle);
    if (f == NULL) return csay_lit("");
    int64_t cap = 256, n = 0;
    char* p = (char*)csay_alloc(cap);
    int c = 0;
    while ((c = fgetc(f)) != EOF) {
        if (c == '\n') break;
        if (c == '\r') continue;
        if (n + 1 >= cap) {
            int64_t ncap = cap * 2;
            char* q = (char*)csay_alloc(ncap);
            if (n > 0) memcpy(q, p, (size_t)n);
            p = q;
            cap = ncap;
        }
        p[n++] = (char)c;
    }
    if (c == EOF && n == 0) return csay_lit("");
    if (c == EOF) clearerr(f); /* 最后一行没有换行时，下一次读取才算到末尾 */
    p[n] = 0;
    return csay_str(p, n);
}

static CsayBool csay_file_write_line(CsayInt handle, CsayStr text) {
    FILE* f = csay_file_at(handle);
    if (f == NULL) return false;
    if (text.n > 0 && fwrite(text.p, 1, (size_t)text.n, f) != (size_t)text.n) return false;
    if (fputc('\n', f) == EOF) return false;
    return true;
}

static CsayBool csay_file_eof(CsayInt handle) {
    FILE* f = csay_file_at(handle);
    if (f == NULL) return true;
    return feof(f) != 0;
}

static void csay_file_close(CsayInt handle) {
    if (handle < 0 || handle >= 32) return;
    if (csay_open_files[handle] != NULL) {
        fclose(csay_open_files[handle]);
        csay_open_files[handle] = NULL;
    }
}

static CsayInt csay_round(CsayFloat v) {
    return (CsayInt)(v >= 0 ? v + 0.5 : v - 0.5);
}

