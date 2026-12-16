import { isYieldCall } from './ast.ts'
import type { Expr } from './ast.ts'

// 单纯让出不会形成环。按函数划分等待点，局部函数的等待不属于外层。
export function needsWaitChain(value: unknown, customYield: boolean): boolean {
  if (!value || typeof value !== 'object') return false
  if (Array.isArray(value)) return value.some(item => needsWaitChain(item, customYield))
  const node = value as Record<string, unknown>
  if (node.kind === 'localFunc') return false
  if (node.kind === 'unary' && node.op === '等待') return customYield || !isYieldCall(node.operand as Expr)
  for (const key in node) if (typeof node[key] === 'object' && needsWaitChain(node[key], customYield)) return true
  return false
}

// Unity 的多个脚本程序集共用一张表，热重载 DLL 则随加载上下文释放自己的表。
export function taskWaitRuntime(shared: boolean, terminal = false) {
  const visibility = shared ? 'public' : 'internal'
  const lifecycle = shared ? `
#if UNITY_6000_6_OR_NEWER || UNITY_7000_0_OR_NEWER
    [global::Unity.Scripting.LifecycleManagement.NoAutoStaticsCleanup]
#endif` : ''
  // 终端无值单项组合由运行时自己完成，可以随 Task 携带等待边，
  // 无需逐层登记弱表和撤销登记的回调。转交完毕只清空本层对共享边的引用。
  const lookup = terminal ? '查找' : 'edges.TryGetValue'
  const forwarding = terminal ? `
        internal sealed class 单项
        {
            internal 等待链 Link;
        }

        internal static object 来源(Task[] tasks)
        {
            if (tasks[0].IsCompleted || !查找(tasks[0], out var child)) return null;
            return new 单项 { Link = child.inputs?.Length == 1 ? child : new 等待链 { inputs = tasks } };
        }

        private static bool 查找(Task task, out 等待链 link)
        {
            if (task.AsyncState is 单项 state) return (link = state.Link) != null;
            return edges.TryGetValue(task, out link);
        }
` : ''
  return String.raw`
namespace __Csay任务
{
    using global::System;
    using global::System.Collections.Generic;
    using global::System.Runtime.CompilerServices;
    using global::System.Threading;
    using global::System.Threading.Tasks;

${lifecycle}
    ${visibility} sealed class 等待链
    {
        private static readonly ConditionalWeakTable<Task, 等待链> edges = new ConditionalWeakTable<Task, 等待链>();
        private Task owner;
        private WeakReference<Task> next;
        private Task[] inputs;
        private bool any;
${forwarding}
        ${visibility} T 绑定<T>(T task) where T : Task
        {
            if (!task.IsCompleted)
            {
                owner = task;
                // 即使第一次挂起只让出了执行权，恢复后仍可能改等别的任务。
                edges.Add(task, this);
            }
            return task;
        }

        ${visibility} T 检查<T>(T task) where T : Task
        {
            if (task.IsCompleted) return task;
            if (owner != null && Blocked(task)) throw new InvalidOperationException("任务相互等待");
            // 第一次挂起可以早于异步方法返回。挂起期间 awaiter 持有任务，完成后不再额外保留它。
            if (next == null) next = new WeakReference<Task>(task);
            else next.SetTarget(task);
            return task;
        }

        internal static T 组合<T>(T result, Task[] tasks, bool first) where T : Task
        {
            if (result.IsCompleted) return result;
            // 独立的延时、让出和限时任务不会增加等待边。任一完成只要有一个独立出口即可。
            等待链 child = null;
            foreach (var task in tasks)
            {
                if (!task.IsCompleted && ${lookup}(task, out var dependency))
                {
                    child = dependency;
                    if (!first) break;
                }
                else if (first) return result;
            }
            if (child == null) return result;
            // 只压缩不可变的单项组合。异步函数恢复后可以切换等待目标。
            var link = tasks.Length == 1 && child.inputs?.Length == 1
                ? child : new 等待链 { inputs = tasks, any = first };
            edges.Add(result, link);
            _ = result.ContinueWith(t => { edges.Remove(t); }, CancellationToken.None,
                TaskContinuationOptions.ExecuteSynchronously, TaskScheduler.Default);
            return result;
        }

        private bool Blocked(Task task)
        {
            while (!task.IsCompleted)
            {
                if (task == owner) return true;
                if (!${lookup}(task, out var link)) break;
                if (link.inputs != null)
                {
                    if (link.inputs.Length != 1) return GroupBlocked(task);
                    task = link.inputs[0];
                }
                else if (link.next == null || !link.next.TryGetTarget(out task)) break;
            }
            return false;
        }

        private sealed class Node
        {
            internal int needed;
            internal List<Node> parents;
        }

        // 从能独立结束的任务反推。全部完成需要所有输入，任一完成只需要一个出口。
        // 限时等待本身有到期出口。使用队列使深层组合和环都能终止。
        private bool GroupBlocked(Task target)
        {
            var nodes = new Dictionary<Task, Node>();
            var pending = new Queue<Task>();
            var ready = new Queue<Node>();
            Node Visit(Task task)
            {
                if (!nodes.TryGetValue(task, out var n))
                {
                    nodes.Add(task, n = new Node());
                    pending.Enqueue(task);
                }
                return n;
            }
            var root = Visit(target);
            while (pending.Count != 0)
            {
                var task = pending.Dequeue();
                var node = nodes[task];
                if (task == owner) continue;
                if (!task.IsCompleted && ${lookup}(task, out var link))
                {
                    if (link.inputs != null)
                    {
                        node.needed = link.any ? 1 : link.inputs.Length;
                        foreach (var child in link.inputs) (Visit(child).parents ??= new List<Node>()).Add(node);
                    }
                    else if (link.next != null && link.next.TryGetTarget(out var nextTask))
                    {
                        node.needed = 1;
                        (Visit(nextTask).parents ??= new List<Node>()).Add(node);
                    }
                }
                if (node.needed == 0) ready.Enqueue(node);
            }
            while (ready.Count != 0)
            {
                var node = ready.Dequeue();
                if (node == root) return false;
                if (node.parents == null) continue;
                foreach (var parent in node.parents)
                    if (parent.needed > 0 && --parent.needed == 0) ready.Enqueue(parent);
            }
            return true;
        }
    }
}
`
}
