// 只随使用任务的原生程序生成。任务与结果由 GC 管理，独立栈在返回调度方后释放。
export const RUNTIME_ASYNC_C = String.raw`
#include <stddef.h>
#ifdef _WIN32
__declspec(dllimport) void* __stdcall ConvertThreadToFiber(void*);
__declspec(dllimport) void* __stdcall CreateFiber(size_t, void (__stdcall *)(void*), void*);
__declspec(dllimport) void __stdcall SwitchToFiber(void*);
__declspec(dllimport) void __stdcall DeleteFiber(void*);
__declspec(dllimport) void __stdcall Sleep(unsigned long);
__declspec(dllimport) int __stdcall QueryPerformanceCounter(int64_t*);
__declspec(dllimport) int __stdcall QueryPerformanceFrequency(int64_t*);
#else
#include <ucontext.h>
#endif

typedef struct CsayTask CsayTask;
typedef struct CsayFiber CsayFiber;
typedef struct CsayTimer CsayTimer;
typedef struct CsaySubscription CsaySubscription;
typedef struct { CsayTimer* first; size_t count; int cancelled; } CsayCancellation;
struct CsayTask {
    void* result;
    CsayError error;
    int done;
    unsigned int joined : 1, visit : 31;
    CsayTask *first, *last, *next;
    CsayFiber* owner;
    CsaySubscription* subscribers;
};
/* 只有挂入延时堆的任务才需要索引和取消链表。 */
struct CsayTimer {
    CsayTask task;
    CsayCancellation* source;
    int64_t deadline;
    size_t index;
    CsayTimer *prev, *next;
};
struct CsayFiber {
    CsayTask* task;
    void (*run)(void*);
    size_t captured;
    CsayTask* waiting;
    CsayFiber *caller, *prevActive, *nextActive;
    CsayTry* handler;
    char *bottom, *top;
    jmp_buf regs;
#ifdef CSAY_DEBUGGER
    CsayDbgFrame* debugFrame;
    CsayFiber* debugStarter;
#endif
#ifdef _WIN32
    void* context;
#else
    ucontext_t context;
#endif
};
static CsayFiber csay_main_fiber;
static CsayFiber* csay_current = &csay_main_fiber;
#ifdef CSAY_DEBUGGER
static CsayFiber* csay_dbg_target;
static CsayFiber* csay_dbg_owner(void) { return csay_current; }
static void csay_dbg_select(void) { csay_dbg_target = csay_dbg_step ? csay_current : NULL; }
static int csay_dbg_selected(void) { return csay_current == csay_dbg_target; }
#endif
static CsayTask *csay_ready, *csay_ready_tail;
static CsayTimer** csay_timers;
static size_t csay_timer_count, csay_timer_capacity;

/* 短任务复用有限数量的栈。空闲栈不是 GC 根，回收时归还给系统。 */
static CsayFiber* csay_idle[4];
static size_t csay_idle_count;
static void csay_release_fiber(CsayFiber* f) {
#ifdef _WIN32
    DeleteFiber(f->context);
#else
    free(f->context.uc_stack.ss_sp);
#endif
    free(f);
}
static void csay_task_roots(void) {
    while (csay_idle_count) csay_release_fiber(csay_idle[--csay_idle_count]);
    csay_gc_mark_ptr((uintptr_t)csay_ready);
    for (CsayFiber* f = &csay_main_fiber; f; f = f->nextActive) {
        csay_gc_mark_ptr((uintptr_t)f->task);
        csay_gc_mark_ptr((uintptr_t)f->waiting);
        if (f == csay_current || !f->top) continue;
        csay_gc_mark_range(f->top, f->bottom);
        csay_gc_mark_range((char*)&f->regs, (char*)&f->regs + sizeof(f->regs));
    }
    for (size_t i = 0; i < csay_timer_count; ++i) csay_gc_mark_ptr((uintptr_t)csay_timers[i]);
}

static void csay_async_error(const char* message) {
    csay_throw_error(csay_error(csay_lit(message), CSAY_ERR_STATE));
}
static void* csay_task_alloc(size_t n) {
    void* p = csay_gc_alloc((int64_t)n);
    if (!p) csay_async_error("无法分配任务内存");
    return memset(p, 0, n);
}
static CsayCancellation* csay_cancel_new(void) {
    return (CsayCancellation*)csay_task_alloc(sizeof(CsayCancellation));
}
static CsayBool csay_cancelled(CsayCancellation* source) {
    if (!source) csay_async_error("取消源为空");
    return source->cancelled != 0;
}
static int64_t csay_task_now(void) {
#ifdef _WIN32
    static int64_t frequency;
    int64_t ticks;
    if (!frequency) QueryPerformanceFrequency(&frequency);
    QueryPerformanceCounter(&ticks);
    return ticks / frequency * 1000 + ticks % frequency * 1000 / frequency;
#else
    struct timespec now;
    clock_gettime(CLOCK_MONOTONIC, &now);
    return (int64_t)now.tv_sec * 1000 + now.tv_nsec / 1000000;
#endif
}

/* 把订阅放在独立的 GC 块里。完成的组合任务仅保留结果，不保留输入和订阅。 */
typedef struct CsayJoin {
    CsayTask task;
    void* value;
    CsaySubscription* links;
    /* 等待期间缓存单项组合的最终依赖。就绪后这个位置改作发布队列。 */
    union { CsayTask* single; struct CsayJoin* next; } route;
    size_t remaining, width, error_index, count;
    int any, limited;
} CsayJoin;
struct CsaySubscription {
    CsayTask* input;
    CsayJoin* group;
    CsaySubscription *prev, *next;
    size_t index;
};

#ifdef CSAY_DEBUGGER
/* 只有唯一的等待路径才穿过组合。跨多个输入或超时分支时留在等待方。 */
static CsayFiber* csay_dbg_parent(CsayFiber* f) {
    if (f == &csay_main_fiber) return NULL;
    if (f->debugStarter) return f->debugStarter;
    CsayTask* t = f->task;
    for (;;) {
        if (t->first) return t->first->owner;
        if (csay_main_fiber.waiting == t) return &csay_main_fiber;
        CsaySubscription* link = t->subscribers;
        if (!link || link->next || link->group->count != 1) return NULL;
        t = &link->group->task;
    }
}
static CsayDbgFrame* csay_dbg_outer(CsayFiber** owner) {
    *owner = csay_dbg_parent(*owner);
    return *owner ? (*owner)->debugFrame : NULL;
}
static void csay_dbg_follow(CsayTask* t) {
    if (csay_dbg_step != 'i' || !csay_dbg_selected()) return;
    while (t && !t->done) {
        if (t->joined && ((CsayJoin*)t)->count == 1) {
            t = ((CsayJoin*)t)->route.single;
            continue;
        }
        if (!t->owner) break;
        csay_dbg_target = t->owner;
        t = t->owner->waiting;
    }
}
#endif

static void csay_unsubscribe(CsaySubscription* s) {
    if (s->prev) s->prev->next = s->next;
    else s->input->subscribers = s->next;
    if (s->next) s->next->prev = s->prev;
    s->input = NULL;
    s->prev = s->next = NULL;
}

static void csay_record_result(CsayJoin* group, size_t i, CsayTask* input) {
    if (input->error.ok) {
        /* 普通异常优先于取消；同类错误按输入顺序选择。 */
        int cancel = input->error.kind == CSAY_ERR_CANCEL;
        int previous = group->task.error.kind == CSAY_ERR_CANCEL;
        if (!group->task.error.ok || cancel < previous || (cancel == previous && i < group->error_index)) {
            group->task.error = input->error;
            group->error_index = i;
        }
        group->value = NULL;
    } else if (group->value) {
        memcpy((char*)group->value + i * group->width, input->result, group->width);
    }
}

static void csay_enqueue(CsayTask* first, CsayTask* last) {
    if (csay_ready_tail) csay_ready_tail->next = first;
    else csay_ready = first;
    csay_ready_tail = last;
}

static void csay_publish_task(CsayTask* t) {
    t->done = 1;
    t->owner = NULL;
    if (!t->first) return;
    csay_enqueue(t->first, t->last);
    t->first = t->last = NULL;
}

static void csay_drop_timer(CsayTimer* timer);
static void csay_finish_task(CsayTask* t) {
    CsayJoin* pending = NULL;
    /* 组合任务可以嵌套。用待通知链表避免通过 C 调用栈递归传播。 */
    for (;;) {
        csay_publish_task(t);
        while (t->subscribers) {
            CsaySubscription* link = t->subscribers;
            CsayJoin* group = link->group;
            if (group->limited) {
                CsayTimer* timer = (CsayTimer*)group->links[1].input;
                csay_unsubscribe(&group->links[0]);
                csay_unsubscribe(&group->links[1]);
                group->task.error = t->error;
                if (t != &timer->task) {
                    group->task.result = t->result;
                    csay_drop_timer(timer);
                } else if (!t->error.ok) {
                    group->task.error = csay_error(csay_lit("等待任务超时"), CSAY_ERR_TIMEOUT);
                }
            } else if (group->any) {
                group->value = t;
                for (size_t i = 0; i < group->remaining; ++i) csay_unsubscribe(&group->links[i]);
            } else {
                csay_record_result(group, link->index, t);
                csay_unsubscribe(link);
                if (--group->remaining) continue;
            }
            group->links = NULL;
            group->route.next = pending;
            pending = group;
        }
        if (!pending) return;
        t = &pending->task;
        pending = pending->route.next;
        ((CsayJoin*)t)->route.next = NULL;
    }
}

static void csay_unlink_timer(CsayTimer* t) {
    CsayCancellation* source = t->source;
    if (source) {
        if (t->prev) t->prev->next = t->next;
        else source->first = t->next;
        if (t->next) t->next->prev = t->prev;
        source->count--;
        /* 已完成的任务可以被业务长期持有，不能借链表保留其它延时。 */
        t->prev = t->next = NULL;
        t->source = NULL;
    }
}
static void csay_finish_timer(CsayTimer* t) {
    if (t->source && t->source->cancelled) t->task.error = csay_error(csay_lit("任务已取消"), CSAY_ERR_CANCEL);
    csay_unlink_timer(t);
    csay_finish_task(&t->task);
}

static void csay_timer_put(size_t i, CsayTimer* t) {
    csay_timers[i] = t;
    t->index = i;
}
static void csay_timer_up(size_t i, CsayTimer* t) {
    while (i && csay_timers[(i-1)/2]->deadline > t->deadline) {
        csay_timer_put(i, csay_timers[(i-1)/2]);
        i = (i-1)/2;
    }
    csay_timer_put(i, t);
}
static void csay_timer_down(size_t i, CsayTimer* t) {
    while (2*i + 1 < csay_timer_count) {
        size_t child = 2*i + 1;
        if (child + 1 < csay_timer_count && csay_timers[child+1]->deadline < csay_timers[child]->deadline) ++child;
        if (t->deadline <= csay_timers[child]->deadline) break;
        csay_timer_put(i, csay_timers[child]);
        i = child;
    }
    csay_timer_put(i, t);
}
static CsayTimer* csay_timer_take(size_t i) {
    CsayTimer* t = csay_timers[i];
    CsayTimer* last = csay_timers[--csay_timer_count];
    if (i < csay_timer_count) {
        if (i && csay_timers[(i-1)/2]->deadline > last->deadline) csay_timer_up(i, last);
        else csay_timer_down(i, last);
    }
    return t;
}
static void csay_timer_remove(size_t i) {
    csay_finish_timer(csay_timer_take(i));
}
static void csay_timer_trim(void) {
    if (csay_timer_capacity <= 64 || csay_timer_count > csay_timer_capacity/4) return;
    size_t capacity = csay_timer_count < 32 ? 64 : csay_timer_count * 2;
    CsayTimer** smaller = (CsayTimer**)realloc(csay_timers, capacity * sizeof(*csay_timers));
    if (smaller) {
        csay_timers = smaller;
        csay_timer_capacity = capacity;
    }
}
static void csay_drop_timer(CsayTimer* timer) {
    if (timer->index != (size_t)-1) csay_timer_take(timer->index);
    csay_unlink_timer(timer);
    csay_timer_trim();
}
static void csay_poll_tasks(void) {
    if (!csay_timer_count) return;
    int64_t now = csay_task_now();
    if (csay_timers[0]->deadline > now) return;
    do { csay_timer_remove(0); }
    while (csay_timer_count && csay_timers[0]->deadline <= now);
    csay_timer_trim();
}
static void csay_cancel(CsayCancellation* source) {
    if (csay_cancelled(source)) return;
    if (source->first) csay_poll_tasks();
    source->cancelled = 1;
    if (!source->first) return;
    /* 小组按下标删除。大组一次压紧并建堆，避免逐个下沉。 */
    if (source->count <= csay_timer_count / 8) {
        while (source->first) csay_timer_remove(source->first->index);
    } else {
        size_t n = 0;
        for (size_t i = 0; i < csay_timer_count; ++i) {
            CsayTimer* t = csay_timers[i];
            if (t->source == source) t->index = (size_t)-1;
            else csay_timer_put(n++, t);
        }
        csay_timer_count = n;
        for (size_t i = n/2; i; --i) csay_timer_down(i - 1, csay_timers[i - 1]);
        /* 完成通知可能撤销另一项限时等待，必须先恢复堆下标。 */
        while (source->first) csay_finish_timer(source->first);
    }
    csay_timer_trim();
}
static CsayTask* csay_new_delay(CsayInt ms, CsayCancellation* source) {
    if (!ms || (source && source->cancelled)) {
        CsayTask* t = (CsayTask*)csay_task_alloc(sizeof(CsayTask));
        if (source && source->cancelled) t->error = csay_error(csay_lit("任务已取消"), CSAY_ERR_CANCEL);
        csay_finish_task(t);
        return t;
    }
    if (csay_timer_count == csay_timer_capacity) {
        size_t capacity = csay_timer_capacity ? csay_timer_capacity * 2 : 16;
        void* p = realloc(csay_timers, capacity * sizeof(*csay_timers));
        if (!p) csay_async_error("无法分配延时队列");
        csay_timers = (CsayTimer**)p;
        csay_timer_capacity = capacity;
    }
    CsayTimer* t = (CsayTimer*)csay_task_alloc(sizeof(CsayTimer));
    t->deadline = csay_task_now() + ms;
    if (source) {
        t->source = source;
        t->next = source->first;
        if (t->next) t->next->prev = t;
        source->first = t;
        ++source->count;
    }
    csay_timer_up(csay_timer_count++, t);
    return &t->task;
}
static void csay_check_delay(CsayInt ms) {
    if (ms < 0 || ms > 2147483647) csay_throw_error(csay_error(csay_lit("延时毫秒数超出范围"), CSAY_ERR_ARG));
}
static CsayTask* csay_delay(CsayInt ms, CsayCancellation* source) {
    csay_check_delay(ms);
    csay_poll_tasks();
    return csay_new_delay(ms, source);
}
static void csay_subscribe(CsayJoin* group, CsayTask* input, size_t index) {
    CsaySubscription* link = &group->links[group->remaining++];
    link->input = input;
    link->group = group;
    link->index = index;
    link->next = input->subscribers;
    if (link->next) link->next->prev = link;
    input->subscribers = link;
}
static CsayTask* csay_wait_for(CsayTask* input, CsayInt ms, CsayCancellation* source) {
    if (!input) csay_throw_error(csay_error(csay_lit("等待的任务为空"), CSAY_ERR_ARG));
    csay_check_delay(ms);
    csay_poll_tasks();
    if (input->done) return input;
    CsayTask* timer = csay_new_delay(ms, source);
    if (timer->done) {
        if (!timer->error.ok) timer->error = csay_error(csay_lit("等待任务超时"), CSAY_ERR_TIMEOUT);
        return timer;
    }
    CsayJoin* group = (CsayJoin*)csay_task_alloc(sizeof(CsayJoin) + 2 * sizeof(CsaySubscription));
    group->limited = 1;
    group->links = (CsaySubscription*)(group + 1);
    csay_subscribe(group, input, 0);
    csay_subscribe(group, timer, 1);
    return &group->task;
}
static CsayTask* csay_join_tasks(CsayTask** inputs, size_t count, size_t width, int any) {
    if (csay_region_top) csay_async_error("不能在区域内组合任务");
    if (!inputs) csay_throw_error(csay_error(csay_lit("任务集合为空"), CSAY_ERR_ARG));
    if (any && !count) csay_throw_error(csay_error(csay_lit("任一完成至少需要一个任务"), CSAY_ERR_ARG));
    csay_poll_tasks();
    CsayTask* first = NULL;
    size_t pending = 0;
    for (size_t i = 0; i < count; ++i) {
        CsayTask* input = inputs[i];
        if (!input) csay_throw_error(csay_error(csay_lit("任务集合中有空任务"), CSAY_ERR_ARG));
        if (!input->done) ++pending;
        else if (!first) first = input;
    }
    /* 单项订阅随任务分配。大集合仍可在完成时单独释放整个订阅数组。 */
    int single = pending == 1 && !(any && first);
    CsayJoin* group = (CsayJoin*)csay_task_alloc(sizeof(CsayJoin) + (single ? sizeof(CsaySubscription) : 0));
    group->task.result = any || width ? &group->value : NULL;
    group->any = any;
    if (any && first) {
        group->value = first;
        csay_finish_task(&group->task);
        return &group->task;
    }
    group->width = width;
    if (width && !any) {
        group->value = csay_array_alloc((int64_t)count, (int64_t)width);
        if (pending) memset(group->value, 0, count * width);
    }
    if (pending) {
        group->task.joined = 1;
        group->count = pending;
        group->links = single ? (CsaySubscription*)(group + 1)
                              : (CsaySubscription*)csay_task_alloc(pending * sizeof(CsaySubscription));
    }
    for (size_t i = 0; i < count; ++i) {
        CsayTask* input = inputs[i];
        if (input->done) {
            csay_record_result(group, i, input);
            continue;
        }
        csay_subscribe(group, input, i);
    }
    if (pending == 1) {
        CsayTask* child = group->links[0].input;
        group->route.single = child->joined && ((CsayJoin*)child)->count == 1
            ? ((CsayJoin*)child)->route.single : child;
    }
    if (!pending) csay_finish_task(&group->task);
    return &group->task;
}
static CsayTask* csay_join_array(CsayTask** inputs, size_t width, int any) {
    return csay_join_tasks(inputs, (size_t)csay_array_len(inputs), width, any);
}
static CsayTask* csay_join_list(CsayList* inputs, size_t width, int any) {
    return csay_join_tasks(inputs ? (CsayTask**)inputs->data : NULL, inputs ? (size_t)inputs->len : 0, width, any);
}
static CsayBool csay_task_done(CsayTask* task) {
    if (!task) csay_async_error("任务为空");
    if (!task->done) csay_poll_tasks();
    return task->done != 0;
}

static void csay_switch(CsayFiber* to) {
    CsayFiber* from = csay_current;
    volatile uintptr_t marker = 0;
    from->top = (char*)&marker;
    from->bottom = csay_gc_stack_bottom;
    from->handler = csay_try_top;
    if (setjmp(from->regs)) abort(); /* 把暂停栈的寄存器也交给 GC */
#ifdef CSAY_DEBUGGER
    /* 文件名按调试输出流的上一条探针压缩，不能随任务切换。 */
    from->debugFrame = csay_dbg_top;
    csay_dbg_top = to->debugFrame;
#endif
    csay_current = to;
    csay_try_top = to->handler;
    csay_gc_stack_bottom = to->bottom;
#ifdef _WIN32
    SwitchToFiber(to->context);
#else
    if (swapcontext(&from->context, &to->context)) abort();
#endif
}

#ifdef _WIN32
static void __stdcall csay_task_entry(void* unused) {
    (void)unused;
#else
static void csay_task_entry(void) {
#endif
    volatile uintptr_t bottom = 0;
    CsayFiber* f = csay_current;
    for (;;) {
        csay_gc_stack_bottom = (char*)&bottom;
        volatile CsayTry trap;
        csay_try_init((CsayTry*)&trap);
        csay_try_top = (CsayTry*)&trap;
        if (setjmp(csay_try_top->buf) == 0) f->run(f->task);
        else {
            f->task->result = NULL;
            f->task->error = trap.err;
        }
        /* 持有任务结果时也要释放实参引用，包括异常退出的路径。 */
        if (f->captured) memset((char*)f->task + sizeof(CsayTask), 0, f->captured);
#ifdef CSAY_DEBUGGER
        /* 完成后栈会被复用。先把单步交还给直接等待者，没人等待时交还调度方。 */
        if (csay_dbg_selected()) {
            csay_dbg_target = csay_dbg_parent(f);
            if (!csay_dbg_target) csay_dbg_target = f->caller;
            csay_dbg_limit = csay_dbg_target->debugFrame ? csay_dbg_target->debugFrame->depth : 0;
            csay_dbg_step = 'n';
        }
#endif
        csay_finish_task(f->task);
        csay_switch(f->caller);
    }
}

static void csay_resume(CsayFiber* f) {
    f->caller = csay_current;
    csay_switch(f);
#ifdef CSAY_DEBUGGER
    f->debugStarter = NULL;
#endif
    if (!f->task->done) return;
    f->prevActive->nextActive = f->nextActive;
    if (f->nextActive) f->nextActive->prevActive = f->prevActive;
    if (csay_idle_count < sizeof(csay_idle)/sizeof(csay_idle[0])) {
        memset(f, 0, offsetof(CsayFiber, context));
        csay_idle[csay_idle_count++] = f;
    } else csay_release_fiber(f);
}

static void csay_step_ready(void) {
    CsayTask* next = csay_ready;
    csay_ready = next->next;
    if (!csay_ready) csay_ready_tail = NULL;
    next->next = NULL;
    if (next->owner) csay_resume(next->owner);
    else csay_finish_task(next);
}

/* 作为值保存的让出任务在轮到自己时完成，和挂起的函数共用同一条队列。 */
static CsayTask* csay_yield_task(void) {
    csay_poll_tasks();
    CsayTask* t = (CsayTask*)csay_task_alloc(sizeof(CsayTask));
    csay_enqueue(t, t);
    return t;
}

/* 直接等待「让出」时把当前任务排到队尾，无需创建临时任务或定时器。 */
static void csay_yield(void) {
    if (csay_region_top) csay_async_error("不能在区域内让出");
    csay_poll_tasks();
    CsayFiber* f = csay_current;
    if (f == &csay_main_fiber) {
        if (csay_ready) csay_step_ready();
        return;
    }
    csay_enqueue(f->task, f->task);
    csay_switch(f->caller);
}

static CsayFiber* csay_acquire_fiber(void) {
    if (csay_region_top) csay_async_error("不能在区域内启动异步函数");
#ifdef _WIN32
    if (!csay_main_fiber.context) {
        csay_main_fiber.context = ConvertThreadToFiber(NULL);
        if (!csay_main_fiber.context) csay_async_error("无法初始化任务调度器");
    }
#endif
    if (csay_idle_count) return csay_idle[--csay_idle_count];
    CsayFiber* f = (CsayFiber*)calloc(1, sizeof(CsayFiber));
    if (!f) csay_async_error("无法分配任务");
#ifdef _WIN32
    f->context = CreateFiber(0, csay_task_entry, NULL);
    if (!f->context) { free(f); csay_async_error("无法创建任务栈"); }
#else
    if (getcontext(&f->context)) { free(f); csay_async_error("无法初始化任务栈"); }
    f->context.uc_link = NULL;
    f->context.uc_stack.ss_size = 1024 * 1024;
    f->context.uc_stack.ss_flags = 0;
    f->context.uc_stack.ss_sp = malloc(f->context.uc_stack.ss_size);
    if (!f->context.uc_stack.ss_sp) { free(f); csay_async_error("无法分配任务栈"); }
    makecontext(&f->context, csay_task_entry, 0);
#endif
    return f;
}

static CsayTask* csay_start(void (*run)(void*), CsayTask* t, void* result, size_t captured) {
    CsayFiber* f = csay_acquire_fiber();
    t->owner = f;
    t->result = result;
    f->task = t;
    f->captured = captured;
    f->run = run;
    f->prevActive = &csay_main_fiber;
    f->nextActive = csay_main_fiber.nextActive;
    if (f->nextActive) f->nextActive->prevActive = f;
    csay_main_fiber.nextActive = f;
#ifdef CSAY_DEBUGGER
    f->debugStarter = csay_current;
    csay_dbg_follow(t);
#endif
    csay_resume(f);
    return t;
}

/* 单链直接沿等待关系检查。遇到组合后，先找出能独立结束的任务，再沿现有订阅向上通知。
   任一完成只需要一个出口，全部完成需要每个未结束的输入都能结束。限时等待本身有出口。 */
typedef struct { CsayTask* task; size_t needed; } CsayWaitNode;
typedef struct {
    size_t count, capacity, ready;
    CsayWaitNode* nodes;
    CsayWaitNode local[16];
} CsayWaitGraph;

static void csay_wait_visit(CsayWaitGraph* g, CsayTask* task) {
    if (task->visit) return;
    if (g->count == g->capacity) {
        size_t capacity = g->capacity * 2;
        CsayWaitNode* nodes = capacity > 0x7fffffff || capacity > SIZE_MAX / sizeof(*nodes)
            ? NULL : (CsayWaitNode*)malloc(capacity * sizeof(*nodes));
        if (!nodes) {
            for (size_t i = 0; i < g->count; ++i) g->nodes[i].task->visit = 0;
            if (g->nodes != g->local) free(g->nodes);
            csay_async_error("无法分配任务依赖检查内存");
        }
        memcpy(nodes, g->nodes, g->count * sizeof(*nodes));
        if (g->nodes != g->local) free(g->nodes);
        g->nodes = nodes;
        g->capacity = capacity;
    }
    g->nodes[g->count++].task = task;
    task->visit = (unsigned int)g->count;
}

static void csay_wait_progress(CsayWaitGraph* g, CsayTask* task) {
    if (!task->visit) return;
    CsayWaitNode* node = &g->nodes[task->visit - 1];
    if (node->needed && !--node->needed) {
        node->needed = g->ready;
        g->ready = task->visit;
        task->visit = 0;
    }
}

static int csay_wait_blocked(CsayTask* self, CsayTask* input) {
    if (self == input) return 1;
    if (!self->first && !self->subscribers) return 0;
    for (;;) {
        if (input->owner) input = input->owner->waiting;
        else if (input->joined && ((CsayJoin*)input)->count == 1)
            input = ((CsayJoin*)input)->route.single;
        else break;
        if (!input || input->done) return 0;
        if (input == self) return 1;
    }
    if (!input->joined) return 0;
    CsayWaitGraph storage;
    CsayWaitGraph* g = &storage;
    g->nodes = g->local;
    g->count = g->ready = 0;
    g->capacity = 16;
    csay_wait_visit(g, input);
    for (size_t i = 0; i < g->count; ++i) {
        CsayTask* t = g->nodes[i].task;
        size_t needed = 0;
        if (t == self) needed = 1;
        else if (t->joined) {
            CsayJoin* group = (CsayJoin*)t;
            needed = group->any ? 1 : group->remaining;
            for (size_t j = 0; j < group->count; ++j) {
                CsayTask* child = group->links[j].input;
                if (child) csay_wait_visit(g, child);
            }
        } else if (t->owner && t->owner->waiting && !t->owner->waiting->done) {
            needed = 1;
            csay_wait_visit(g, t->owner->waiting);
        }
        g->nodes[i].needed = needed;
        if (!needed) {
            g->nodes[i].needed = g->ready;
            g->ready = i + 1;
        }
    }
    while (g->ready) {
        CsayWaitNode* node = &g->nodes[g->ready - 1];
        g->ready = node->needed;
        CsayTask* t = node->task;
        for (CsayTask* p = t->first; p; p = p->next) csay_wait_progress(g, p);
        for (CsaySubscription* s = t->subscribers; s; s = s->next)
            if (!s->group->limited) csay_wait_progress(g, &s->group->task);
    }
    int blocked = input->visit != 0;
    for (size_t i = 0; i < g->count; ++i) g->nodes[i].task->visit = 0;
    if (g->nodes != g->local) free(g->nodes);
    return blocked;
}

static void* csay_await(CsayTask* t) {
    if (!t) csay_async_error("等待的任务为空");
    if (csay_region_top) csay_async_error("不能在区域内等待任务");
    CsayFiber* f = csay_current;
    if (!t->done && f != &csay_main_fiber) {
        if (csay_wait_blocked(f->task, t)) csay_async_error("任务相互等待");
        f->waiting = t;
        if (t->last) t->last->next = f->task;
        else t->first = f->task;
        t->last = f->task;
#ifdef CSAY_DEBUGGER
        csay_dbg_follow(t);
#endif
        csay_switch(f->caller);
        f->waiting = NULL;
    }
#ifdef CSAY_DEBUGGER
    if (!t->done) csay_dbg_follow(t);
#endif
    while (!t->done) {
        csay_poll_tasks();
        if (t->done) break;
        if (csay_ready) {
#ifdef CSAY_DEBUGGER
            f->waiting = t;
#endif
            csay_step_ready();
#ifdef CSAY_DEBUGGER
            f->waiting = NULL;
#endif
        } else {
            if (!csay_timer_count) csay_async_error("没有可继续运行的任务");
            int64_t ms = csay_timers[0]->deadline - csay_task_now();
            if (ms <= 0) continue;
#ifdef _WIN32
            Sleep((unsigned long)ms);
#else
            struct timespec duration = { (time_t)(ms / 1000), (long)(ms % 1000) * 1000000L };
            nanosleep(&duration, NULL);
#endif
        }
    }
    if (t->error.ok) csay_throw_error(t->error);
    return t->result;
}
`
