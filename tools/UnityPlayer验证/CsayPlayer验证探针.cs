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

    private async Task VerifyUpdate(List<string> steps)
    {
        var sourceDir = Path.Combine(Application.persistentDataPath, "源代码");
        var componentFile = Path.Combine(sourceDir, "组件.csay");
        var componentObject = component.gameObject;
        var originalBinding = binding;
        Check(originalBinding != null && originalBinding.parent == componentObject.transform, "Inspector 引用没有随场景序列化。");
        await WaitUntil(() => Read<int>("读行为") == 1, "基线 Update 没有执行。");
        Check(Read<int>("读启动次数") == 1 && Read<bool>("读环") &&
            component.TryInvoke("保存引用", out _, originalBinding) && component.TryInvoke("增加", out _) &&
            Read<int>("读次数") == 1, "初始组件状态或业务方法失败。");
        steps.Add("component-baseline");

        var updated = Change(Change(componentSource.text, "状态.行为 = 1;", "状态.行为 = 2;"),
            "状态.次数 += 1;", "状态.次数 += 3;");
        var compiled = await component.CompileSourceAsync(componentFile, updated);
        Check(compiled.Success && File.ReadAllText(componentFile) == updated, compiled.Output);
        await WaitUntil(() => Read<int>("读行为") == 2, "换版后没有执行新的 Update。");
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

        var badFrame = Change(updated, "状态.行为 = 2;", "断言(假, \"验收首帧故障\");");
        var armed = await component.CompileSourceAsync(componentFile, badFrame);
        Check(armed.Success, armed.Output);
        await WaitUntil(() => component.LastError?.Contains("验收首帧故障") == true, "没有捕获新版首帧故障。");
        Check(component.LastError.Contains("恢复上一版") && Read<int>("读行为") == 2 &&
            Read<int>("读次数") == 4 && Read<bool>("读环") &&
            ReferenceEquals(originalBinding, Read<object>("读取引用")), "首帧故障回退时丢失了状态。");
        steps.Add("first-frame-rollback");

        await VerifyRule(bytecodeRule, CsayHotBackend.Bytecode, Path.Combine(sourceDir, "规则字节码.csay"));
        steps.Add("bytecode-rule");
        await VerifyRule(dllRule, CsayHotBackend.CoreClrDll, Path.Combine(sourceDir, "规则DLL.csay"));
        steps.Add("dll-rule");
    }

    private async Task VerifyRestart(List<string> steps)
    {
        Check(File.Exists(component.ModulePath + ".last-good"), "没有保存上次确认的 DLL。");
        await WaitUntil(() => Read<int>("读行为") == 2, "重启未加载上次确认的 DLL。");
        Check(Read<int>("读次数") == 0 && Read<int>("读启动次数") == 1 && Read<bool>("读环") &&
            binding != null && binding.parent == component.gameObject.transform, "恢复版本没有正常初始化新一局的状态。");
        steps.Add("restart-recovered");

        await WaitUntil(() => component.LastError?.Contains("验收首帧故障") == true, "重启后没有尝试磁盘上的故障版本。");
        Check(component.LastError.Contains("恢复上一版") && Read<int>("读行为") == 2, "重启后故障版本替换了可用组件。");
        steps.Add("failed-update-rejected");
    }

    private async Task VerifyRule(CsayHotScript rule, CsayHotBackend expected, string sourcePath)
    {
        Check(rule.Backend == expected && rule.IsReady &&
            rule.TryInvoke("应付金额", out var before, out _, 3000, 3) && (int)before == 9000, "规则基线错误：" + expected);
        var result = await CsayPlayerCompiler.CompileSourceAsync(sourcePath,
            Change(ruleSource.text, "10000", "8000"), rule.ModulePath);
        Check(result.Success, result.Output);
        rule.ReloadFromDisk();
        Check(rule.TryInvoke("应付金额", out var after, out _, 3000, 3) && (int)after == 8000,
            "没有使用新规则：" + expected);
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
