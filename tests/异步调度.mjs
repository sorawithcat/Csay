// 使用发行编译器和原生运行时。只测目标操作，不把编译、建堆和 GC 算进取消时间。
import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { compile, findCompiler } from '../src/compiler.ts'
import { RUNTIME_C } from '../src/runtime.ts'
import { RUNTIME_ASYNC_C } from '../src/runtime/async.ts'

const bench = process.argv.includes('--bench')
const code = String.raw`
#include <assert.h>
#define COUNT ${bench ? 10000 : 512}
#define SAMPLES ${bench ? 9 : 1}
static CsayCancellation* sources[COUNT];
static CsayTask* tasks[COUNT];
static double clock_ms(void) {
#ifdef _WIN32
    int64_t ticks, frequency;
    QueryPerformanceCounter(&ticks);
    QueryPerformanceFrequency(&frequency);
    return (double)ticks * 1000 / frequency;
#else
    struct timespec t;
    clock_gettime(CLOCK_MONOTONIC, &t);
    return t.tv_sec * 1000.0 + t.tv_nsec / 1000000.0;
#endif
}
typedef struct { CsayTask task; CsayInt arg, result; } ShortJob;
static void increment(void* data) {
    ShortJob* j = (ShortJob*)data;
    csay_yield();
    j->result = j->arg + 1;
}
static void short_jobs(void) {
    double start = clock_ms();
    for (int i = 0; i < COUNT; i++) {
        ShortJob* j = (ShortJob*)csay_task_alloc(sizeof(ShortJob));
        j->arg = i;
        CsayTask* t = csay_start(increment, &j->task, &j->result, sizeof(j->arg));
        assert(!t->done);
        CsayInt v = *(CsayInt*)csay_await(t);
        assert(v == i+1 && t->done && !t->owner && !j->arg);
    }
    assert(!csay_main_fiber.nextActive && !csay_ready);
    printf("jobs %.6f\n", clock_ms() - start);
}
static void check_heap(void) {
    for (size_t i = 0; i < csay_timer_count; i++) {
        assert(csay_timers[i]->index == i);
        if (i) assert(csay_timers[(i-1)/2]->deadline <= csay_timers[i]->deadline);
    }
}
static void queued_yields(void) {
    double start = clock_ms();
    for (int i = 0; i < COUNT; ++i) tasks[i] = csay_yield_task();
    for (int i = 0; i < COUNT; ++i) csay_await(tasks[i]);
    printf("yields %.6f\n", clock_ms() - start);
    assert(!csay_ready && !csay_ready_tail && !csay_timer_count);
    memset(tasks, 0, sizeof tasks);
}
static void yield_roots(void) {
    for (int i = 0; i < COUNT; ++i) csay_yield_task();
    csay_gc_collect();
    assert(!csay_timer_count);
    for (int i = 0; i < COUNT; ++i) {
        CsayTask* t = csay_ready;
        assert(t && !csay_task_done(t));
        csay_yield();
        assert(t->done && !t->next);
    }
    assert(!csay_ready && !csay_ready_tail);
}
static void cancel_groups(int groups) {
    for (int i = 0; i < groups; i++) sources[i] = csay_cancel_new();
    for (int i = 0; i < COUNT; i++) {
        tasks[i] = csay_delay(600000 + (i * 7919) % 271, sources[i % groups]);
    }
    csay_gc_collect();
    check_heap();
    double start = clock_ms();
    for (int i = 0; i < groups; i++) csay_cancel(sources[(i * 73) % groups]);
    double elapsed = clock_ms() - start;
    assert(csay_timer_count == 0);
    for (int i = 0; i < COUNT; i++)
        assert(tasks[i]->done && tasks[i]->error.kind == CSAY_ERR_CANCEL && !((CsayTimer*)tasks[i])->source);
    printf("%d %.6f\n", groups, elapsed);
    memset(sources, 0, sizeof sources);
    memset(tasks, 0, sizeof tasks);
}
static void joins(void) {
    CsayTask* left = csay_delay(600000, NULL);
    CsayTask* right = csay_delay(600000, NULL);
    for (int i = 0; i < COUNT; i++) tasks[i] = i % 2 ? left : right;
    double start = clock_ms();
    CsayTask* any = csay_join_tasks(tasks, COUNT, 0, 1);
    CsayTask* all = csay_join_tasks(tasks, COUNT, 0, 0);
    ((CsayTimer*)left)->deadline = 0;
    csay_timer_up(((CsayTimer*)left)->index, (CsayTimer*)left);
    csay_poll_tasks();
    assert(any->done && *(CsayTask**)any->result == left && !all->done && !left->subscribers);
    ((CsayTimer*)right)->deadline = 0;
    csay_poll_tasks();
    assert(all->done && !right->subscribers && !((CsayJoin*)any)->links && !((CsayJoin*)all)->links);
    printf("joins %.6f\n", clock_ms() - start);
    memset(tasks, 0, sizeof tasks);
}
static void deadlines(void) {
    CsayCancellation* work = csay_cancel_new();
    CsayCancellation* page = csay_cancel_new();
    CsayTask* input = csay_delay(600000, work);
    double start = clock_ms();
    for (int i = 0; i < COUNT; ++i)
        tasks[i] = csay_wait_for(input, 900000 + i, page);
    ((CsayTimer*)input)->deadline = 0;
    csay_poll_tasks();
    printf("timeouts %.6f\n", clock_ms() - start);
    assert(!csay_timer_count && !input->subscribers && !page->count && !page->first);
    for (int i = 0; i < COUNT; ++i)
        assert(tasks[i]->done && !tasks[i]->error.ok && !((CsayJoin*)tasks[i])->links);
    memset(tasks, 0, sizeof tasks);
}
static void mixed_deadlines(void) {
    CsayCancellation* work = csay_cancel_new();
    CsayCancellation* page = csay_cancel_new();
    CsayTask* pending = csay_delay(600000, NULL);
    for (int i = 0; i < COUNT; ++i) {
        CsayTask* input = i % 4 ? csay_delay(600000, work) : pending;
        tasks[i] = csay_wait_for(input, 900000, i % 2 ? page : work);
    }
    csay_gc_collect();
    csay_cancel(work);
    check_heap();
    assert(csay_timer_count == 1 && !work->count && !page->count && !pending->subscribers);
    for (int i = 0; i < COUNT; ++i)
        assert(tasks[i]->done && tasks[i]->error.kind == CSAY_ERR_CANCEL);
    CsayTask* limited = csay_wait_for(pending, 1000000, page);
    CsayTimer* timer = page->first;
    timer->deadline = 0;
    csay_timer_up(timer->index, timer);
    csay_poll_tasks();
    assert(limited->done && limited->error.kind == CSAY_ERR_TIMEOUT);
    assert(!pending->done && !pending->subscribers && !page->count && !page->first);
    CsayTask* nested = pending;
    for (int i = 0; i < COUNT; ++i) nested = csay_wait_for(nested, 900000, page);
    csay_gc_collect();
    ((CsayTimer*)pending)->deadline = 0;
    csay_poll_tasks();
    assert(nested->done && !nested->error.ok && !csay_timer_count && !page->count);
    memset(tasks, 0, sizeof tasks);
}
static void chain(void) {
    CsayCancellation* source = csay_cancel_new();
    CsayTask* input = csay_delay(600000, source);
    CsayTask* t = input;
    int64_t before = csay_gc_block_count;
    double start = clock_ms();
    for (int i = 0; i < COUNT; i++) t = csay_join_tasks(&t, 1, 0, 0);
    printf("chain_build %.6f\n", clock_ms() - start);
    assert(csay_gc_block_count - before == COUNT);
    csay_gc_collect();
    CsayTask* other = csay_delay(600000, source);
    CsayTask* pair[] = { t, other };
    CsayTask* race = csay_join_tasks(pair, 2, 0, 1);
    CsayTask* all = csay_join_tasks(pair, 2, 0, 0);
    start = clock_ms();
    for (int j = 0; j < 10000; ++j) assert(csay_wait_blocked(input, t));
    printf("chain %.6f\n", clock_ms() - start);
    assert(!csay_wait_blocked(input, race));
    assert(csay_wait_blocked(input, all));
    assert(!csay_wait_blocked(other, t));
    assert(!input->visit && !race->visit && !t->visit && !other->visit);
    start = clock_ms();
    csay_cancel(source);
    printf("chain_cancel %.6f\n", clock_ms() - start);
    assert(t->done && t->error.kind == CSAY_ERR_CANCEL && race->done && all->done && !csay_timer_count);
}
static void mixed(void) {
    for (int i = 0; i < 17; i++) sources[i] = csay_cancel_new();
    for (int i = 0; i < COUNT; i++)
        tasks[i] = csay_delay(600000 + i % 29, i % 3 ? sources[i % 17] : NULL);
    for (int i = 0; i < COUNT; i += 29) {
        CsayTimer* t = (CsayTimer*)tasks[i];
        t->deadline = 0;
        csay_timer_up(t->index, t);
    }
    csay_poll_tasks();
    check_heap();
    for (int i = 0; i < 17; i++) {
        csay_cancel(sources[i]);
        csay_cancel(sources[i]);
        check_heap();
        for (int j = 0; j < COUNT; j++)
            assert(tasks[j]->done == (j % 29 == 0 || (j % 3 != 0 && j % 17 <= i)));
        assert(!sources[i]->first && !sources[i]->count);
    }
    while (csay_timer_count) {
        csay_timers[0]->deadline = 0;
        csay_poll_tasks();
        check_heap();
    }
    for (int i = 0; i < COUNT; i++) {
        assert(tasks[i]->done && !((CsayTimer*)tasks[i])->source);
        assert(!((CsayTimer*)tasks[i])->prev && !((CsayTimer*)tasks[i])->next);
        assert(!!tasks[i]->error.ok == (i % 3 != 0 && i % 29 != 0));
    }
    memset(sources, 0, sizeof sources);
    memset(tasks, 0, sizeof tasks);
}
int main(void) {
    volatile uintptr_t bottom = 0;
    csay_gc_init((void*)&bottom);
    csay_gc_add_root(sources, sizeof sources);
    csay_gc_add_root(tasks, sizeof tasks);
    mixed();
    mixed_deadlines();
    yield_roots();
    csay_gc_collect();
    for (int i = 0; i < SAMPLES; i++) {
        chain();
        csay_gc_collect();
        cancel_groups(COUNT);
        csay_gc_collect();
        cancel_groups(1);
        csay_gc_collect();
        joins();
        csay_gc_collect();
        deadlines();
        csay_gc_collect();
        queued_yields();
        csay_gc_collect();
        short_jobs();
        csay_gc_collect();
    }
    printf("live %lld\n", (long long)csay_gc_block_count);
    assert(csay_gc_block_count < 32 && !csay_idle_count && csay_timer_capacity <= 64);
    return 0;
}
`
const dir = mkdtempSync(join(tmpdir(), 'csay-async-'))
try {
  const cc = findCompiler()
  const file = join(dir, 'scheduler.c')
  const exe = join(dir, process.platform === 'win32' ? 'scheduler.exe' : 'scheduler')
  writeFileSync(file, '#define CSAY_ASYNC 1\n' + RUNTIME_C + RUNTIME_ASYNC_C + code)
  compile(cc, file, exe, dir)
  const output = execFileSync(exe, { cwd: dir, windowsHide: true, encoding: 'utf8', timeout: 90000 })
  const samples = new Map()
  for (const line of output.trim().split(/\r?\n/)) {
    const [key, duration] = line.split(' ')
    if (key === 'live') console.log('回收后 GC 块数', duration)
    else {
      if (!samples.has(key)) samples.set(key, [])
      samples.get(key).push(Number(duration))
    }
  }
  for (const [count, times] of samples) {
    times.sort((a,b) => a-b)
    const label = count === 'yields' ? '保存让出任务并逐项等待' : count === 'jobs' ? '串行短任务' : count === 'joins' ? '任一与全部完成（重复项）'
      : count === 'chain' ? '检查 ' + (bench ? 10000 : 512) + ' 层组合循环等待 10000 次'
      : count === 'chain_build' ? '创建多层组合' : count === 'chain_cancel' ? '取消多层组合'
      : count === 'timeouts' ? '限时等待（注册、完成与撤销定时器）' : count + ' 个取消源，取消'
    console.log(cc.name, label, '中位数', times[Math.floor(times.length/2)].toFixed(3), 'ms')
  }
} finally {
  rmSync(dir, { recursive: true, force: true, maxRetries: 5 })
}
