import type { Expr } from './ast.ts'

// 同步帧回调也可以创建并保存计时器和组合任务，不一定有异步方法。
export function createsHotTasks(value: unknown): boolean {
  if (!value || typeof value !== 'object') return false
  if (Array.isArray(value)) return value.some(createsHotTasks)
  const expr = value as Expr
  if (expr.kind === 'call' && expr.callee.kind === 'name' && expr.overload === undefined &&
      ['延时', '限时等待', '全部完成', '任一完成'].includes(expr.callee.name)) return true
  const node = value as Record<string, unknown>
  for (const key in node) if (typeof node[key] === 'object' && createsHotTasks(node[key])) return true
  return false
}

// 仅原生热组件使用。Unity 在主线程运行生命周期和等待续体，交接只影响当前实例。
export const HOT_ASYNC_CS = String.raw`
namespace __Csay调度
{
    using global::System;
    using global::System.Collections.Generic;
    using global::System.Runtime.CompilerServices;
    using global::System.Threading;
    using global::System.Threading.Tasks;

    internal sealed class Scope
    {
        [ThreadStatic] private static Scope current;
        private CancellationTokenSource timers;
        private TaskCompletionSource<bool> stopped;
        private List<Action> paused;
        internal bool Stopped { get; private set; }
        internal bool Suspended => Stopped || paused != null;
        private Task StopSignal => (stopped ??= new TaskCompletionSource<bool>()).Task;
        private CancellationTokenSource Timers => timers ??= new CancellationTokenSource();

        // 每个等待点都保存所属实例。入口和续体只在当前调用栈内绑定，避免每帧复制 ExecutionContext。
        internal readonly struct Binding : IDisposable
        {
            private readonly Scope before;
            internal Binding(Scope owner) { before = current; current = owner; }
            public void Dispose() => current = before;
        }

        internal Binding Enter() => new Binding(this);
        internal sealed class Retired : OperationCanceledException { }

        internal void Pause(bool pause)
        {
            if (pause && !Stopped) { paused ??= new List<Action>(); return; }
            var pending = paused;
            paused = null;
            if (pending != null) foreach (var step in pending) Dispatch(step);
        }

        internal void Stop()
        {
            if (Stopped) return;
            Stopped = true;
            Pause(false);
            stopped?.TrySetResult(true);
            timers?.Cancel();
            timers?.Dispose();
        }

        private void Dispatch(Action step)
        {
            if (paused != null) paused.Add(step);
            else using (Enter()) step();
        }

        // 结束组合等待中的计时器，否则限时等待和全部完成的状态机会继续持有旧程序集。
        internal static Task Delay(long ms, CancellationTokenSource source = null)
        {
            var owner = current;
            if (owner == null || ms == 0) return global::Csay运行时.延时(ms, source);
            if (owner.Stopped) throw new Retired();
            var lifetime = owner.Timers;
            if (source == null) return global::Csay运行时.延时(ms, lifetime);
            var linked = CancellationTokenSource.CreateLinkedTokenSource(lifetime.Token, source.Token);
            try { return Linked(global::Csay运行时.延时(ms, linked), linked); }
            catch { linked.Dispose(); throw; }
        }

        private static async Task Linked(Task task, CancellationTokenSource linked)
        {
            using (linked) await task.ConfigureAwait(false);
        }

        internal static CancellationTokenSource Timer(CancellationTokenSource source)
        {
            var owner = current;
            if (owner == null) return source == null ? new CancellationTokenSource()
                : CancellationTokenSource.CreateLinkedTokenSource(source.Token);
            if (owner.Stopped) throw new Retired();
            return CancellationTokenSource.CreateLinkedTokenSource(owner.Timers.Token, source?.Token ?? default);
        }

        // 外部任务可能永远不结束。逐项隔开 WhenAll 的订阅，避免仍在运行的输入保留旧 DLL。
        internal static Task All(Task[] inputs)
        {
            var owner = current;
            if (owner == null) return Task.WhenAll(inputs);
            if (owner.Stopped) throw new Retired();
            foreach (var task in inputs) if (task == null) throw new ArgumentException();
            Task[] gates = null;
            for (int i = 0; i < inputs.Length; i++)
            {
                if (inputs[i].IsCompleted) continue;
                if (gates == null)
                {
                    gates = new Task[inputs.Length];
                    Array.Fill(gates, Task.CompletedTask);
                }
                gates[i] = Task.WhenAny(inputs[i], owner.StopSignal);
            }
            return gates == null ? Task.WhenAll(inputs) : FinishAll(Task.WhenAll(gates), inputs, owner.StopSignal);
        }

        // 每组只取消一次，避免在销毁帧为每个未完成的输入抛异常。
        private static async Task FinishAll(Task gates, Task[] inputs, Task stop)
        {
            await gates.ConfigureAwait(false);
            if (stop.IsCompleted) throw new Retired();
            foreach (var input in inputs)
                if (!input.IsCompletedSuccessfully)
                {
                    await Task.WhenAll(inputs).ConfigureAwait(false);
                    return;
                }
        }

        internal static Task<TTask> First<TTask>(TTask[] inputs) where TTask : Task
        {
            var owner = current;
            if (inputs.Length == 0) throw new ArgumentException("任一完成至少需要一个任务");
            if (owner == null) return Winner<TTask>(Task.WhenAny((Task[])inputs), null);
            if (owner.Stopped) throw new Retired();
            var race = new Task[inputs.Length + 1];
            Array.Copy(inputs, race, inputs.Length);
            race[inputs.Length] = owner.StopSignal;
            return Winner<TTask>(Task.WhenAny(race), owner.StopSignal);
        }

        private static async Task<TTask> Winner<TTask>(Task<Task> first, Task stop) where TTask : Task
        {
            var task = await first.ConfigureAwait(false);
            if (task == stop) throw new Retired();
            return (TTask)task;
        }

        internal static Awaitable<T> Wait<T>(Task<T> input) => new Awaitable<T>(input);
        internal static Awaitable<object> Wait(Task input) => new Awaitable<object>(input);
        internal static Awaitable<object> Yield() => new Awaitable<object>(null);

        // 检查续体实际执行的时刻，覆盖任务已完成但回调仍在 Unity 主线程队列中的情况。
        internal readonly struct Awaitable<T> : INotifyCompletion
        {
            private readonly Scope owner;
            private readonly Task input;
            internal Awaitable(Task task) { owner = current; input = task; }
            public Awaitable<T> GetAwaiter() => this;
            public bool IsCompleted => owner?.Stopped == true || (input?.IsCompleted == true && owner?.paused == null);

            public void OnCompleted(Action continuation)
            {
                var scope = owner;
                Action step = scope == null ? continuation : (Action)(() => scope.Dispatch(continuation));
                if (input == null) Task.Yield().GetAwaiter().OnCompleted(step);
                else if (input.IsCompleted) step();
                else if (scope == null) input.GetAwaiter().OnCompleted(step);
                else Task.WhenAny(input, scope.StopSignal)
                    .GetAwaiter().OnCompleted(step);
            }

            public T GetResult()
            {
                if (owner?.Stopped == true) throw new Retired();
                if (input is Task<T> typed) return typed.GetAwaiter().GetResult();
                input?.GetAwaiter().GetResult();
                return default;
            }
        }
    }
}
`
