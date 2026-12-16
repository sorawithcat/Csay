using System;
using System.Collections.Generic;
using System.IO;
using System.Threading.Tasks;
using Csay.Unity;
using UnityEngine;

public sealed class CsayPlayer验证探针 : MonoBehaviour
{
    [SerializeField] private CsayHotBehaviour component = null;
    [SerializeField] private Transform binding = null;
    [SerializeField] private CsayHotScript bytecodeRule = null;
    [SerializeField] private CsayHotScript dllRule = null;
    [SerializeField] private TextAsset componentSource = null;
    [SerializeField] private TextAsset ruleSource = null;
    [SerializeField] private TextAsset spinSource = null;

    [Serializable]
    private sealed class Evidence
    {
        public bool passed;
        public bool editor;
        public string runId;
        public string unityVersion;
        public string platform;
        public string[] steps;
        public string failure;
    }

    private async void Start()
    {
        var evidenceFile = Option("-csay-validation-evidence=");
        var runId = Option("-csay-validation-id=");
        var steps = new List<string>();
        var evidence = new Evidence
        {
            editor = Application.isEditor,
            unityVersion = Application.unityVersion,
            platform = Application.platform.ToString(),
            runId = runId
        };
        try
        {
            Check(evidenceFile != null && runId != null, "缺少验收记录地址。");
            Check(!Application.isEditor && Application.platform == RuntimePlatform.WindowsPlayer &&
                CsayHotBehaviour.IsSupported && CsayPlayerCompiler.IsAvailable, "需要独立运行的 Windows CoreCLR Player 和随包编译器。");
            Check(CsayPlayerCompiler.HasBundledRoslyn, "未找到随包 C# 编译宿主。");
            steps.Add("standalone");
            if (Option("-csay-validation-resume=") == "1") await VerifyRestart(steps);
            else await VerifyUpdate(steps);
            evidence.passed = true;
        }
        catch (Exception ex)
        {
            evidence.failure = ex.ToString();
            Debug.LogError(evidence.failure);
        }
        evidence.steps = steps.ToArray();
        if (evidenceFile != null) File.WriteAllText(evidenceFile, JsonUtility.ToJson(evidence, true));
        if (evidence.passed) Debug.Log("CSAY_PLAYER_VALIDATION_OK");
        Application.Quit(evidence.passed ? 0 : 1);
    }

    internal static string UpdatedComponent(string source)
    {
        var updated = Change(source, "状态.行为 = 1;", "状态.行为 = 2;");
        updated = Change(updated, "状态.次数 += 1;", "状态.次数 += 3;");
        updated = Change(updated, "公开 整数 行为 = 0;", "公开 整数 行为 = 0; 公开 整数 数量 = 7;");
        return Change(updated, "公开 整数 读行为()", "公开 整数 读数量() { 返回 状态.数量; } 公开 整数 读行为()");
    }

    private async Task VerifyUpdate(List<string> steps)
    {
        var sourceDir = Path.Combine(Application.persistentDataPath, "源代码");
        var componentFile = Path.Combine(sourceDir, "组件.csay");
        var componentObject = component.gameObject;
        var originalBinding = binding;
        Check(originalBinding != null && originalBinding.parent == componentObject.transform, "Inspector 引用没有随场景序列化。");
        await WaitUntil(() => Read<int>("读行为") == 1, "基线 Update 没有执行。");
        Check(Read<int>("读启动次数") == 1 && Read<bool>("读环") && Read<int>("读写编号") == 2 &&
            component.TryInvoke("保存引用", out _, originalBinding) && component.TryInvoke("增加", out _) &&
            Read<int>("读次数") == 1, "初始组件状态或业务方法失败。");
        steps.Add("component-baseline");

        var updated = UpdatedComponent(componentSource.text);
        var compiled = await component.CompileSourceAsync(componentFile, updated);
        Check(compiled.Success && File.ReadAllText(componentFile) == updated, compiled.Output);
        await WaitUntil(() => Read<int>("读行为") == 2, "换版后没有执行新的 Update。");
        Check(Read<int>("读写编号") == 3, "换版后混合表中的数组类型、共享引用或容器循环引用丢失。");
        Check(Read<int>("读数量") == 7, "新增的嵌套字段没有按声明初始化。");
        Check(component.gameObject == componentObject && ReferenceEquals(originalBinding, binding) &&
            ReferenceEquals(originalBinding, Read<object>("读取引用")) && Read<bool>("读环") &&
            Read<int>("读启动次数") == 1 && Read<int>("读次数") == 1 &&
            component.TryInvoke("增加", out _) && Read<int>("读次数") == 4,
            "组件实例、Inspector 引用、嵌套状态、循环引用或业务方法没有保留。");
        steps.Add("component-swap");

        var compilationError = await component.CompileSourceAsync(componentFile, "公开 类 {");
        Check(!compilationError.Success && !string.IsNullOrWhiteSpace(compilationError.Output) &&
            Read<int>("读行为") == 2 && Read<int>("读次数") == 4, "编译失败影响了正在运行的组件。");
        steps.Add("compile-failure");

        var incompatible = Change(Change(updated, "整数 次数 = 0;", "长整数 次数 = 0;"),
            "返回 状态.次数;", "返回 (整数) 状态.次数;");
        var migrationError = await component.CompileSourceAsync(componentFile, incompatible);
        Check(!migrationError.Success && migrationError.Output.Contains("状态字段") &&
            Read<int>("读行为") == 2 && Read<int>("读次数") == 4, "不兼容的状态类型替换了旧组件。");
        steps.Add("migration-failure");

        var badFrame = Change(updated, "状态.行为 = 2;", "读写编号(); 断言(假, \"验收首帧故障\");");
        var armed = await component.CompileSourceAsync(componentFile, badFrame);
        Check(armed.Success, armed.Output);
        await WaitUntil(() => component.LastError?.Contains("验收首帧故障") == true, "没有捕获新版首帧故障。");
        Check(component.LastError.Contains("恢复上一版") && Read<int>("读行为") == 2 &&
            Read<int>("读次数") == 4 && Read<bool>("读环") && Read<int>("读写编号") == 4 &&
            ReferenceEquals(originalBinding, Read<object>("读取引用")), "首帧故障回退时丢失了状态。");
        steps.Add("first-frame-rollback");

        var bytecodePath = Path.Combine(sourceDir, "规则字节码.csay");
        await VerifyRule(bytecodeRule, CsayHotBackend.Bytecode, bytecodePath);
        steps.Add("bytecode-rule");
        VerifyText(bytecodeRule);
        steps.Add("bytecode-text");
        await VerifyOrder(bytecodeRule, bytecodePath);
        steps.Add("bytecode-int64");
        var dllPath = Path.Combine(sourceDir, "规则DLL.csay");
        await VerifyRule(dllRule, CsayHotBackend.CoreClrDll, dllPath);
        steps.Add("dll-rule");
        VerifyText(dllRule);
        steps.Add("dll-text");
        await VerifyOrder(dllRule, dllPath);
        steps.Add("dll-int64");
        await VerifyCompilerRestart(dllRule, dllPath);
        steps.Add("compiler-restart");
        await VerifyDynamic(steps);
    }

    internal static async Task VerifyCompilerRestart(CsayHotScript dllRule, string source)
    {
        var price = dllRule.Bind<int, int, int>("应付金额");
        int expected = price(3000, 3);
        var output = dllRule.ModulePath;
        var warm = await CsayPlayerCompiler.CompileFileAsync(source, output);
        Check(warm.Success && warm.Reused, "同一会话未复用订单规则。" + warm.Output);
        var pending = CsayPlayerCompiler.CompileFileAsync(source, output);
        CsayPlayerCompiler.Shutdown();
        var next = CsayPlayerCompiler.CompileFileAsync(source, output);
        Check(price(3000, 3) == expected, "编译器重启时旧规则不可用。");
        var previous = await pending;
        Check(previous.Success || previous.Output.Contains("取消"), "旧会话结束异常。" + previous.Output);
        var result = await next;
        Check(result.Success && !result.Reused, "编译服务未重新启动。" + result.Output);
        dllRule.ReloadFromDisk();
        Check(dllRule.LastError == null, dllRule.LastError);
        Check(price(3000, 3) == expected, "编译器重启后已绑定的规则不可用。");
    }

    private async Task VerifyDynamic(List<string> steps)
    {
        var first = new GameObject("Csay 验收 A");
        var second = new GameObject("Csay 验收 B");
        try
        {
            var script = await first.AddCsayAsync("独立组件.csay", componentSource.text) as CsayHotBehaviour;
            Check(script != null && script.gameObject == first, "动态组件没有挂载在目标对象上。");
            await WaitUntil(() => script.TryInvoke("读行为", out var value) && (int)value == 1,
                "动态组件没有收到 Unity 帧回调。");
            steps.Add("dynamic-component");

            var changedHost = Change(componentSource.text, "状态.行为 = 1;", "状态.行为 = 2;");
            var reloaded = await script.ReloadCsayAsync(changedHost);
            Check(reloaded == script && script.TryInvoke("读行为", out var updated) && (int)updated == 2,
                "普通组件换版没有等到新版更新。");
            var failedHost = Change(changedHost, "状态.行为 = 2;", "断言(假, \"普通组件首帧故障\");");
            var hostRejected = false;
            try { await script.ReloadCsayAsync(failedHost); }
            catch (InvalidOperationException ex) { hostRejected = ex.Message.Contains("普通组件首帧故障"); }
            Check(hostRejected && script.TryInvoke("读行为", out var restored) && (int)restored == 2,
                "普通组件没有报告首帧异常并恢复上一版。");
            steps.Add("hosted-frame-confirmation");
            var early = await VerifyEarlyReload(first, componentSource.text);
            steps.Add("hosted-startup-rollback");
            Destroy(early);

            var source = Change(spinSource.text, "更新() {",
                "公开 整数 次数 = 0; 唤醒() { 次数 += 1000; } 启动() { 次数 += 100; } 更新() { 次数 += 1;");
            source = "命名空间 游戏.场景 {\n" + source + "\n}\n公开 类 配置 {}";
            using var firstRequest = new System.Threading.CancellationTokenSource();
            using var secondRequest = new System.Threading.CancellationTokenSource();
            var attached = await Task.WhenAll(first.AddCsayAsync("自动旋转.csay", source, firstRequest.Token),
                second.AddCsayAsync("自动旋转.csay", source, secondRequest.Token));
            Check(attached[0] != null && attached[1] != null && attached[0].gameObject == first &&
                attached[1].gameObject == second && attached[0].GetType().FullName == "游戏.场景.自动旋转" &&
                attached[0].GetType() == attached[1].GetType(), "两个对象没有挂载同一动态 MonoBehaviour 类型。");
            int Count(MonoBehaviour value) => (int)value.GetType().GetField("次数").GetValue(value);
            await Task.WhenAll(attached[0].WaitForCsayAsync(), attached[1].WaitForCsayAsync());
            Check(Count(attached[0]) > 1100 && Count(attached[1]) > 1100, "首次挂载没有等到启动和更新完成。");
            var faulty = Change(Change(source, "自动旋转", "挂载故障"), "次数 += 1;", "断言(假, \"挂载验证故障\");");
            var failed = await first.AddCsayAsync("挂载故障.csay", faulty);
            var startupFailed = false;
            try { await failed.WaitForCsayAsync(); }
            catch (InvalidOperationException ex) { startupFailed = ex.Message.Contains("挂载验证故障"); }
            Check(startupFailed, "首次挂载没有报告首帧错误。");
            await WaitUntil(() => failed == null, "首次挂载失败的组件没有清理。");
            steps.Add("native-startup");
            await WaitUntil(() => Quaternion.Angle(first.transform.rotation, Quaternion.identity) > 1 &&
                Quaternion.Angle(second.transform.rotation, Quaternion.identity) > 1, "Unity 没有驱动两个动态脚本旋转。");
            steps.Add("native-shared-update");
            var late = await second.AddCsayAsync("自动旋转.csay");
            Check(late.GetType() == attached[0].GetType(), "从相同路径再次挂载时没有复用在用的类型。");
            Destroy(late);
            await WaitUntil(() => late == null, "重复挂载的实例没有销毁。");
            steps.Add("native-path-reuse");
            var old = attached[0];
            old.enabled = false;
            var count = Count(old);
            var rejected = false;
            try { await old.ReloadCsayAsync(Change(source, "整数 次数", "浮点数 次数")); }
            catch (InvalidOperationException ex) { rejected = ex.Message.Contains("更改类型"); }
            Check(rejected && old != null && !old.enabled && Count(old) == count, "迁移失败后旧组件状态丢失。");
            var changed = Change(source, "次数 += 1;", "次数 += 2;");
            attached[0] = await old.ReloadCsayAsync(changed);
            Check(attached[0].gameObject == first && !attached[0].enabled && Count(attached[0]) == count &&
                attached[0].GetType() != attached[1].GetType(), "原生组件换版未保留目标、字段或禁用状态。");
            Check(old != null && !old.enabled, "未收到帧回调就丢失了回退组件。");
            attached[0].enabled = true;
            await WaitUntil(() => old == null, "首帧通过后旧组件未销毁。");
            await WaitUntil(() => Count(attached[0]) > count, "新版原生组件没有收到帧回调。");
            var delta = Count(attached[0]) - count;
            Check(delta < 100 && delta % 2 == 0, "原生组件重复启动或没有切换到新逻辑。");
            steps.Add("native-state-swap");
            var verified = attached[0];
            var broken = Change(changed, "次数 += 2;", "次数 += 999999; 断言(假, \"原生首帧验证故障\");");
            var rolledBack = false;
            try { attached[0] = await verified.ReloadCsayAsync(broken); }
            catch (InvalidOperationException ex) { rolledBack = ex.Message.Contains("原生首帧验证故障"); }
            Check(rolledBack && verified != null && verified.enabled && attached[0].CurrentCsay() == verified &&
                Count(verified) < 999999, "首帧异常后没有恢复原生组件及其状态。");
            var restoredCount = Count(verified);
            await WaitUntil(() => Count(verified) > restoredCount, "回退后原生组件未继续更新。");
            steps.Add("native-frame-rollback");
            var stable = await VerifyAsyncLifetime(first, second);
            steps.Add("native-async-lifetime");
            await VerifyWaitCycle(stable);
            steps.Add("native-wait-cycle-rollback");
            await VerifyHostWaits(first);
            steps.Add("native-host-waits");
            Destroy(first);
            await WaitUntil(() => first == null && attached[0] == null, "第一个组件没有销毁。");
            var before = second.transform.rotation;
            await WaitUntil(() => Quaternion.Angle(second.transform.rotation, before) > 1, "共享模块提前卸载。");
            Destroy(second);
            await WaitUntil(() => second == null && attached[1] == null, "第二个组件没有销毁。");
            steps.Add("native-destroy");
        }
        finally
        {
            if (first != null) Destroy(first);
            if (second != null) Destroy(second);
        }
    }

    internal static async Task<MonoBehaviour> VerifyEarlyReload(GameObject target, string source)
    {
        // 先完成两次编译，挂载到换版之间不让出主线程，确保还没有收到 Start。
        const string file = "启动前换版.csay";
        source = Change(source, "公开 无 唤醒() {",
            "公开 无 启用() { 状态.次数 += 10; } 公开 无 唤醒() { 状态.次数 += 1;");
        var baseline = await CsayComponentModule.CompileAsync(file, source);
        var faulty = await CsayComponentModule.CompileAsync(file, Change(source, "状态.行为 = 1;",
            "读写编号(); 状态.绑定 = 空; 断言(假, \"启动前换版故障\");"));
        var script = target.AddCsay(baseline) as CsayHotBehaviour;
        Check(script != null && script.TryInvoke("读启动次数", out var starts) && (int)starts == 0 &&
            script.TryInvoke("读次数", out var calls) && (int)calls == 11 &&
            script.TryInvoke("保存引用", out _, target.transform) &&
            script.TryInvoke("读写编号", out var prior) && (int)prior == 2, "首次换版前组件状态不正确。");
        Check(script.ReloadCsay(faulty) == script, "启动前换版更换了宿主。");
        var rejected = false;
        try { await script.WaitForCsayAsync(); }
        catch (InvalidOperationException ex) { rejected = ex.Message.Contains("启动前换版故障"); }
        Check(rejected && script != null && script.IsReady && script.gameObject == target,
            "启动前换版未报告首帧失败或丢失了原组件。");
        await script.WaitForCsayAsync();
        Check(script.TryInvoke("读启动次数", out starts) && (int)starts == 1 &&
            script.TryInvoke("读次数", out calls) && (int)calls == 11 &&
            script.TryInvoke("读行为", out var behavior) && (int)behavior == 1,
            "回退后启动、唤醒或启用次数错误，或旧版未继续更新。");
        Check(script.TryInvoke("读写编号", out var after) && (int)after == 3 &&
            script.TryInvoke("读取引用", out var binding) && ReferenceEquals(binding, target.transform),
            "失败的首帧污染了原组件的数组或对象引用。");
        return script;
    }

    private static async Task<MonoBehaviour> VerifyAsyncLifetime(GameObject first, GameObject second)
    {
        const string file = "异步交接.csay";
        const string head = "公开 类 异步交接 : MonoBehaviour { 公开 整数 阶段 = 0; ";
        var old = await CsayComponentModule.CompileAsync(file, head +
            "异步 启用() { 若 (阶段 == 1) { 阶段 = 2; 等待 让出(); 阶段 = 3; } } }");
        var next = await CsayComponentModule.CompileAsync(file, head + "异步 更新() { 等待 让出(); } }");
        var a = first.AddCsay(old);
        var b = second.AddCsay(old);
        await Task.WhenAll(a.WaitForCsayAsync(), b.WaitForCsayAsync());
        var stage = a.GetType().GetField("阶段");
        // 在同一个主线程调用栈里排入两次等待，只替换第一个实例。
        foreach (var item in new[] { a, b })
        {
            item.enabled = false;
            stage.SetValue(item, 1);
            item.enabled = true;
            Check((int)stage.GetValue(item) == 2, "启用回调没有进入等待。");
        }
        var candidate = a.ReloadCsay(next);
        await candidate.WaitForCsayAsync();
        await WaitUntil(() => a == null && (int)stage.GetValue(b) == 3, "旧组件没有销毁或共用模块的实例被暂停。");
        Check((int)stage.GetValue(a) == 2 && (int)candidate.GetType().GetField("阶段").GetValue(candidate) == 2,
            "退役的异步启用回调仍在写入，或新版没有保留交接时的状态。");
        return candidate;
    }

    internal const string HostWaitSource = @"公开 类 外部请求 : MonoBehaviour {
        公开 任务 外部;
        公开 任务<整数> 数值;
        公开 取消源 来源 = 新 取消源();
        公开 任务 计时;
        公开 任务 限时;
        公开 任务<整数> 限值;
        公开 任务 汇总;
        公开 任务<整数[]> 结果;
        公开 任务<任务> 首个;
        公开 任务<任务<整数>> 最快;
        启动() {
            计时 = 延时(60000);
            限时 = 限时等待(外部, 60000);
            限值 = 限时等待(数值, 60000, 来源);
            汇总 = 全部完成([外部, 外部]);
            结果 = 全部完成([数值, 数值]);
            首个 = 任一完成([外部, 外部]);
            最快 = 任一完成([数值, 数值]);
        }
    }";
    internal const string HostWaitReplacement = "公开 类 外部请求 : MonoBehaviour { 更新() {} }";

    private static async Task VerifyHostWaits(GameObject target)
    {
        const string file = "外部请求.csay";
        var old = await CsayComponentModule.CompileAsync(file, HostWaitSource);
        var next = await CsayComponentModule.CompileAsync(file, HostWaitReplacement);
        var host = new TaskCompletionSource<int>();
        var previous = target.AddCsay(old);
        var type = previous.GetType();
        type.GetField("外部").SetValue(previous, host.Task);
        type.GetField("数值").SetValue(previous, host.Task);
        await previous.WaitForCsayAsync();
        var source = (System.Threading.CancellationTokenSource)type.GetField("来源").GetValue(previous);
        var waits = new List<Task>();
        foreach (var name in new[] { "计时", "限时", "限值", "汇总", "结果", "首个", "最快" })
            waits.Add((Task)type.GetField(name).GetValue(previous));
        Check(waits.TrueForAll(task => task != null && !task.IsCompleted), "宿主返回前组件等待已经结束。");
        var replacement = previous.ReloadCsay(next);
        await replacement.WaitForCsayAsync();
        await WaitUntil(() => previous == null && waits.TrueForAll(task => task.IsCanceled), "旧版组件仍在等待宿主。");
        Check(!host.Task.IsCompleted && !source.IsCancellationRequested, "换版时取消了宿主任务或用户取消源。");
        host.SetResult(123);
    }

    internal const string WaitCycleBody =
        "私有 任务 待办; 异步 查询() { 等待 让出(); 等待 全部完成([待办, 延时(60000)]); } " +
        "异步 启用() { 待办 = 查询(); 等待 限时等待(待办, 1500); }";

    private static async Task VerifyWaitCycle(MonoBehaviour stable)
    {
        var module = await CsayComponentModule.CompileAsync("异步交接.csay",
            "公开 类 异步交接 : MonoBehaviour { 公开 整数 阶段 = 0; " + WaitCycleBody + " }");
        var failed = stable.ReloadCsay(module);
        var detected = false;
        try { await failed.WaitForCsayAsync(); }
        catch (InvalidOperationException error) when (error.Message.Contains("任务相互等待")) { detected = true; }
        Check(detected && stable != null && stable.enabled && stable.CurrentCsay() == stable &&
            (int)stable.GetType().GetField("阶段").GetValue(stable) == 2, "启用时循环等待未恢复稳定版本及字段。");
        await WaitUntil(() => failed == null, "循环等待的候选组件没有销毁。");
    }

    private async Task VerifyRestart(List<string> steps)
    {
        Check(File.Exists(component.ModulePath + ".last-good"), "没有保存上次确认的 DLL。");
        await WaitUntil(() => Read<int>("读行为") == 2, "重启未加载上次确认的 DLL。");
        Check(Read<int>("读数量") == 7, "重启后字段初值与换版时不同。");
        Check(Read<int>("读次数") == 0 && Read<int>("读启动次数") == 1 && Read<bool>("读环") && Read<int>("读写编号") == 2 &&
            binding != null && binding.parent == component.gameObject.transform, "恢复版本没有正常初始化新一局的状态。");
        steps.Add("restart-recovered");

        await WaitUntil(() => component.LastError?.Contains("验收首帧故障") == true, "重启后没有尝试磁盘上的故障版本。");
        Check(component.LastError.Contains("恢复上一版") && Read<int>("读行为") == 2, "重启后故障版本替换了可用组件。");
        steps.Add("failed-update-rejected");
    }

    // 随换版加入文本操作，覆盖已发布的格式 1 模块在 Player 中升级为格式 2。
    internal const string LabelRule = @"
公开 文本 去分隔(文本 内容) {
    文本 结果 = """";
    遍历 (字 在 内容) {
        若 (字 != ""|"") 结果 += 字;
    }
    返回 结果;
}
公开 文本 标签摘要(文本 内容) {
    文本 标签 = 去分隔(内容);
    返回 ""{标签.长度}/{标签[1]}/{标签}"";
}
";

    internal const string OrderRule = @"
公开 无符号长整数 下一单(无符号长整数 编号, 长整数 下限) {
    若 (编号 > 下限) 返回 编号 + 1;
    返回 编号;
}
";

    private async Task VerifyOrder(CsayHotScript rule, string sourcePath)
    {
        var result = await CsayPlayerCompiler.CompileSourceAsync(sourcePath,
            Change(ruleSource.text, "10000", "8000") + LabelRule + OrderRule, rule.ModulePath);
        Check(result.Success, result.Output);
        rule.ReloadFromDisk();
        rule.Require("下一单", CsayHotType.ULong, CsayHotType.ULong, CsayHotType.Long);
        Check(rule.TryInvoke("下一单", out var next, out var error, 9007199254740992UL, -1L), error);
        Check(Equals(next, 9007199254740993UL), "订单编号精度丢失。" + rule.Backend);
        Check(rule.TryInvoke("下一单", out next, out error, ulong.MaxValue, -1L), error);
        Check(Equals(next, 0UL), "订单编号比较或回绕错误。" + rule.Backend);
        VerifyText(rule);
    }

    private static void VerifyText(CsayHotScript rule)
    {
        var tail = new string('云', 512);
        Check(rule.TryInvoke("标签摘要", out var value, out var error, "甲|🐉|" + tail), error);
        Check(Equals(value, "514/🐉/甲🐉" + tail), "换版后的文本码点、下标或追加结果错误。" + rule.Backend);
    }

    private async Task VerifyRule(CsayHotScript rule, CsayHotBackend expected, string sourcePath)
    {
        Check(rule.Backend == expected && rule.IsReady &&
            rule.TryInvoke("应付金额", out var before, out _, 3000, 3) && (int)before == 9000, "规则基线错误：" + expected);
        var price = rule.Bind<int, int, int>("应付金额");
        var orders = new Csay.Rules.验收订单接口(rule);
        Check(orders.应付金额(单价: 3000, 数量: 3) == 9000, "生成接口计价基线错误：" + expected);
        Check(price(3000, 3) == 9000, "绑定规则基线错误：" + expected);
        var result = await CsayPlayerCompiler.CompileSourceAsync(sourcePath,
            Change(ruleSource.text, "10000", "8000") + LabelRule, rule.ModulePath);
        Check(result.Success, result.Output);
        rule.ReloadFromDisk();
        Check(rule.TryInvoke("应付金额", out var after, out _, 3000, 3) && (int)after == 8000,
            "没有使用新规则：" + expected);
        Check(price(3000, 3) == 8000, "已绑定的计价函数没有换版：" + expected);
        Check(orders.应付金额(数量: 3, 单价: 3000) == 8000, "生成接口没有跟随计价规则换版：" + expected);
    }

    private T Read<T>(string name)
    {
        Check(component.TryInvoke(name, out var result) && result is T, "无法读取组件：" + name);
        return (T)result;
    }

    private static async Task WaitUntil(Func<bool> ready, string failure)
    {
        var deadline = Time.realtimeSinceStartupAsDouble + 10;
        while (!ready())
        {
            Check(Time.realtimeSinceStartupAsDouble < deadline, failure);
            await Task.Yield();
        }
    }

    private static string Change(string source, string before, string after)
    {
        Check(source.Contains(before), "验收源码缺少：" + before);
        return source.Replace(before, after);
    }

    private static string Option(string prefix)
    {
        var argument = Array.Find(Environment.GetCommandLineArgs(), value => value.StartsWith(prefix, StringComparison.Ordinal));
        return argument?.Substring(prefix.Length);
    }

    private static void Check(bool valid, string message)
    {
        if (!valid) throw new InvalidOperationException(message);
    }
}
