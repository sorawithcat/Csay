using System;
using System.Collections.Concurrent;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Linq;
using System.Runtime.CompilerServices;
using System.Runtime.Loader;
using System.Threading;
using System.Threading.Tasks;
using Csay.Unity;
using UnityEngine;

internal static class Program
{
    private static void Check(bool ok, string detail)
    {
        if (!ok) throw new InvalidOperationException(detail);
    }

    [MethodImpl(MethodImplOptions.NoInlining)]
    private static WeakReference CurrentContext() =>
        new WeakReference(AssemblyLoadContext.All.Single(c => c.Name == "Csay 热重载"));

    [MethodImpl(MethodImplOptions.NoInlining)]
    private static bool IsCurrent(WeakReference context) =>
        AssemblyLoadContext.All.Count(c => c.Name == "Csay 热重载") == 1 && CurrentContext().Target == context.Target;

    private static void CheckUnloaded(WeakReference context, string detail = "")
    {
        for (int i = 0; context.IsAlive && i < 8; i++)
        {
            GC.Collect();
            GC.WaitForPendingFinalizers();
        }
        Check(!context.IsAlive, "本应释放的对象仍有强引用。" + detail);
    }

    private static object Invoke(CsayHotBehaviour script, string name, params object[] arguments)
    {
        Check(script.TryInvoke(name, out var value, arguments), script.LastError ?? name);
        return value;
    }

    private static void Compile(CsayHotBehaviour script, string source)
    {
        var result = script.CompileSourceAsync(source).GetAwaiter().GetResult();
        Check(result.Success, result.Output);
    }

    [MethodImpl(MethodImplOptions.NoInlining)]
    private static WeakReference Components(string source, bool stress)
    {
        var target = new GameObject();
        var timer = Stopwatch.StartNew();
        using var script = (CsayHotBehaviour)target.AddCsayAsync("热重载计数.csay", source).GetAwaiter().GetResult();
        script.Callback("Start")();
        var tick = script.Callback("Update");
        tick();
        var first = timer.Elapsed.TotalMilliseconds;
        var old = CurrentContext();
        Invoke(script, "增加");
        Check((int)Invoke(script, "读次数") == 1, "初始化");
        var hit = script.CompileFileAsync().GetAwaiter().GetResult();
        Check(hit.Success && hit.Reused, hit.Output);
        var original = File.ReadAllBytes(script.ModulePath);
        var next = source.Replace("次数 += 1", "次数 += 3");
        timer.Restart();
        Compile(script, next);
        var changed = timer.Elapsed.TotalMilliseconds;
        tick();
        CheckUnloaded(old);
        Invoke(script, "增加");
        Check((int)Invoke(script, "读次数") == 4 && (float)Invoke(script, "读位置") == 0.5f, "嵌套对象状态迁移");
        Check(File.Exists(script.ModulePath + ".last-good"), "首帧确认后缺少恢复副本");
        Console.WriteLine($"编译服务冷启动到组件首帧 {first:F1} ms，换版 {changed:F1} ms，原样编译命中 {hit.ElapsedMilliseconds:F1} ms");
        var invalid = script.CompileSourceAsync("公开 类 错误 {").GetAwaiter().GetResult();
        Check(!invalid.Success && (int)Invoke(script, "读次数") == 4, "非法源码替换了可用实例");
        Compile(script, next.Replace("状态.位置 += 秒;", "抛出 状态异常(\"新版失败\");"));
        tick();
        Check(script.LastError?.Contains("上一版") == true && (int)Invoke(script, "读次数") == 4, "帧异常回退");
        var samples = new double[21];
        for (var i = 0; i < samples.Length; i++)
        {
            timer.Restart();
            Compile(script, source.Replace("次数 += 1", "次数 += " + (i + 10)));
            tick();
            samples[i] = timer.Elapsed.TotalMilliseconds;
        }
        Array.Sort(samples);
        Console.WriteLine($"21 次源码变更到首帧确认，中位数 {samples[10]:F1} ms，P95 {samples[19]:F1} ms，DLL {original.Length} B");
        Check((int)Invoke(script, "读次数") == 4, "连续换版丢失状态");
        if (stress)
        {
            var latest = File.ReadAllBytes(script.ModulePath);
            var retired = new WeakReference[1000];
            timer.Restart();
            for (var i = 0; i < retired.Length; i++)
            {
                retired[i] = CurrentContext();
                File.WriteAllBytes(script.ModulePath, i % 2 == 0 ? original : latest);
                Check(script.ReloadFromDisk(), script.LastError);
                tick();
                if (i % 50 == 49) CheckUnloaded(retired[i]);
            }
            Check(retired.All(item => !item.IsAlive), "残留旧程序集");
            Check((int)Invoke(script, "读次数") == 4, "1000 次切换后丢失状态");
            Console.WriteLine($"1000 次切换耗时 {timer.Elapsed.TotalSeconds:F2} 秒，旧加载上下文存活 0 个");
        }
        var active = CurrentContext();
        for (var i = 0; i < 100; i++) tick();
        var allocations = new long[5];
        for (var i = 0; i < allocations.Length; i++) allocations[i] = MeasureFrames(tick);
        Console.WriteLine("每组 10000 次 Update 分配字节 " + string.Join(", ", allocations));
        Check(allocations.All(bytes => bytes == 0), "稳定帧有托管分配");
        return active;
    }

    [MethodImpl(MethodImplOptions.NoInlining)]
    private static long MeasureFrames(Action tick)
    {
        var start = GC.GetAllocatedBytesForCurrentThread();
        for (var i = 0; i < 10000; i++) tick();
        return GC.GetAllocatedBytesForCurrentThread() - start;
    }

    [MethodImpl(MethodImplOptions.NoInlining)]
    private static WeakReference Rules(string source)
    {
        using var rules = new GameObject().AddComponent<CsayHotScript>();
        rules.Callback("Start")();
        Check(rules.Backend == CsayHotBackend.CoreClrDll, "未选择 CoreCLR");
        rules.Require("应付金额", CsayHotType.Int, CsayHotType.Int, CsayHotType.Int);
        var result = rules.CompileSourceAsync(source).GetAwaiter().GetResult();
        Check(result.Success, result.Output);
        CsayPlayer验证探针.VerifyCompilerRestart(rules, rules.SourcePath).GetAwaiter().GetResult();
        Console.WriteLine("编译服务重启前后订单 DLL 调用和重新加载通过");
        Check(rules.TryInvoke("应付金额", out var amount, out var error, 3000, 3) && (int)amount == 9000, error);
        var diagnostic = rules.ModulePath + ".error.txt";
        var beforeDiagnostic = CurrentContext();
        File.WriteAllText(diagnostic, "错误甲");
        rules.ReloadFromDisk();
        Check(rules.LastError == "错误甲", "未显示编译错误");
        var written = File.GetLastWriteTimeUtc(diagnostic);
        File.WriteAllText(diagnostic, "错误乙");
        File.SetLastWriteTimeUtc(diagnostic, written);
        rules.ReloadFromDisk();
        Check(rules.LastError == "错误乙", "手动重载遗漏了等长、同时间戳的编译诊断");
        File.Delete(diagnostic);
        rules.ReloadFromDisk();
        Check(rules.LastError == null && beforeDiagnostic.Target == CurrentContext().Target,
            "只清除编译诊断时不应重载相同的规则程序集");
        var path = Path.ChangeExtension(rules.SourcePath, ".csaybc.json");
        var bc = CsayPlayerCompiler.CompileFileAsync(rules.SourcePath, path).GetAwaiter().GetResult();
        Check(bc.Success, bc.Output);
        result = rules.CompileFileAsync().GetAwaiter().GetResult();
        Check(result.Success && result.Reused, "交替编译不同目标时应保留未改变的产物");
        var other = new CsayHotModule();
        Check(other.TryReload(File.ReadAllText(path), out error), error);
        Check(other.TryInvoke("应付金额", out var alt, out error, 3000, 3) && Equals(alt, amount), error);
        var helper = Path.Combine(Path.GetDirectoryName(rules.SourcePath), "折扣.csay");
        var entry = Path.Combine(Path.GetDirectoryName(rules.SourcePath), "报价.csay");
        var quotePath = Path.ChangeExtension(entry, ".csaybc.json");
        var quotes = new CsayHotModule();
        CsayPlayerCompileResult Quote(string text) => CsayPlayerCompiler.CompileSourceAsync(entry, text, quotePath).GetAwaiter().GetResult();
        const string quote = "引 折扣;\n公开 文本 标签() { 返回 \"//价\" + 标价(); }";
        File.WriteAllText(helper, "公开 文本 标价() { 返回 \"甲\"; }");
        var initial = Quote(quote);
        Check(initial.Success && quotes.TryReload(File.ReadAllText(quotePath), out error) &&
            quotes.TryInvoke("标签", out var label, out error) && (string)label == "//价甲", initial.Output + error);
        var originalTime = File.GetLastWriteTimeUtc(quotePath);
        foreach (var note in new[] { "原价", "会员价 // 甲" })
        {
            File.WriteAllText(helper, "公开 文本 标价() { 返回 \"甲\"; } ／／ " + note);
            var comment = Quote(quote);
            Check(comment.Success && comment.Reused && File.GetLastWriteTimeUtc(quotePath) == originalTime,
                "引用只改注释时不应重写字节码。" + comment.Output);
        }
        File.WriteAllText(helper, "公开 文本 标价() { 返回 \"乙\"; }");
        var imported = Quote(quote + " // 本文件仅改注释");
        Check(imported.Success && !imported.Reused && quotes.TryReload(File.ReadAllText(quotePath), out error) &&
            quotes.TryInvoke("标签", out label, out error) && (string)label == "//价乙", "只改注释时漏掉了依赖更新。" + imported.Output + error);
        var literal = Quote(quote.Replace("//价", "//值"));
        Check(literal.Success && !literal.Reused && quotes.TryReload(File.ReadAllText(quotePath), out error) &&
            quotes.TryInvoke("标签", out label, out error) && (string)label == "//值乙", "字符串中的双斜杠被当作注释。" + literal.Output + error);
        var more = source + "\n公开 文本 核对(文本 值) { 若 (正则匹配(值, \"^甲\")) { 返回 JSON序列化([1, 2]); } 返回 转大写(值); }";
        more += "\n公开 文本 改单(文本 数据, 文本 路径) { 返回 JSON取原文(JSON设置(数据, 路径, \"false\"), 路径); }";
        more += "\n公开 整数 逐字(文本 内容) { 整数 i = 0; 遍历 (字 在 内容) { 若 (字 != 内容[i]) 返回 -1; i++; } 返回 内容.长度; }";
        more += "\n公开 文本 去分隔(文本 原文) { 文本 结果 = \"\"; 遍历 (字 在 原文) { 若 (字 != \"|\") 结果 += 字; } 返回 结果; }";
        more += "\n公开 文本 查分组(文本 原号, 整数 分组数) { 无符号长整数 号 = (无符号长整数)原号; 若 (号 < 分组数) 返回 \"小号\"; 返回 号 + \"/\" + (号 % 分组数); }";
        more += @"
委托 调整(整数): 整数;
整数 加成(整数 值) { 返回 值 + 2; }
整数 读底价() { 返回 5; }
类 价目 { 公开 整数 单价; 私有 整数 内部值 = 5; 公开 整数 底价() { 返回 读底价(); } }
公开 文本 保存价目(整数 价格) {
    价目 数据 = 新 价目();
    数据.单价 = 价格;
    返回 JSON序列化(数据);
}
公开 文本 保存订单(整数 价格) {
    列表<任意> 明细 = 新 列表<任意>();
    明细.追加(新 价目 { 单价 = 价格 });
    明细.追加(真);
    表<文本, 任意> 数据 = 新 表<文本, 任意>();
    数据[""明细""] = 明细;
    返回 JSON序列化(数据);
}
公开 整数 读首价(整数 价格) {
    整数[] 价格表 = [价格];
    表<文本, 任意> 数据 = 新 表<文本, 任意>();
    数据[""明细""] = 价格表;
    任意 包装 = 数据;
    若 (包装 是 表<文本, 任意> 订单) {
        若 (订单[""明细""] 是 列表<整数>) 返回 -2;
        整数[] 数字 = (整数[])订单[""明细""];
        返回 数字[0];
    }
    返回 -1;
}
公开 整数 会员价() {
    调整 计算 = 加成;
    价目 价格 = 新 价目();
    返回 计算(价格.底价());
}
整数 未用函数() { 返回 33; }";
        result = rules.CompileSourceAsync(more).GetAwaiter().GetResult();
        Check(result.Success, result.Output);
        Check(rules.TryInvoke("会员价", out var memberPrice, out error) && Equals(memberPrice, 7),
            "函数值或类型中的顶层函数被错误移除。" + error);
        var sameContext = CurrentContext();
        var unused = rules.CompileSourceAsync(more.Replace("返回 33;", "返回 34;")).GetAwaiter().GetResult();
        Check(unused.Success && unused.Reused && IsCurrent(sameContext),
            "仅修改未调用的辅助函数不应重载程序集。" + unused.Output);
        Check(rules.TryInvoke("保存价目", out var json, out error, 39) && (string)json == "{\"单价\":39}",
            "动态模块未按公开字段保存对象。" + error);
        Check(rules.TryInvoke("保存订单", out json, out error, 39) && (string)json == "{\"明细\":[{\"单价\":39},true]}",
            "动态模块混合表输出错误。" + error);
        Check(rules.TryInvoke("读首价", out var firstPrice, out error, 39) && Equals(firstPrice, 39),
            "动态模块未能按原容器类型读取混合表中的数组。" + error);
        Check(rules.TryInvoke("核对", out var value, out error, "甲") && (string)value == "[1,2]", error);
        Check(rules.TryInvoke("核对", out value, out error, "abc") && (string)value == "ABC", error);
        Check(rules.TryInvoke("改单", out value, out error, "{\"单.号\":[true]}", "[\"单.号\"][0]") &&
            (string)value == "false", "动态模块 JSON 路径更新失败。" + error);
        Check(rules.TryInvoke("逐字", out value, out error, new string('甲', 80) + "😀") &&
            (int)value == 81, "动态模块文本遍历与下标不一致。" + error);
        Check(rules.TryInvoke("去分隔", out value, out error, "甲|😀|乙") &&
            (string)value == "甲😀乙", "动态模块文本追加失败。" + error);
        Check(rules.TryInvoke("查分组", out value, out error, "18446744073709551615", 10) &&
            (string)value == "18446744073709551615/5", "动态模块无符号长整数丢失高位。" + error);
        var active = CurrentContext();
        var jobs = Enumerable.Range(0, 12).Select(index =>
            CsayPlayerCompiler.CompileSourceAsync(rules.SourcePath, source.Replace("10000", (8000 + index).ToString()), rules.ModulePath)).ToArray();
        System.Threading.Tasks.Task.WaitAll(jobs);
        Check(jobs.Last().Result.Success && jobs.Any(job => !job.Result.Success), "连续保存没有取消旧请求");
        Check(File.ReadAllText(rules.SourcePath).Contains("8011"), "旧请求覆盖了最后一次源码");
        rules.ReloadFromDisk();
        Check(rules.TryInvoke("应付金额", out amount, out error, 3000, 3) && (int)amount == 8000, error);
        CheckUnloaded(active);
        return CurrentContext();
    }

    private sealed class Inventory
    {
        public List<object> Items;
    }

    private sealed class Line
    {
        public int Number;
        public string Product;
        public List<int> Prices;
        public object Alias;
    }

    private static void MeasureMigration(bool records, bool independent = false)
    {
        var shared = new List<int> { 5, 8 };
        var inventory = new Inventory { Items = new List<object>(10000) };
        for (int i = 0; i < 10000; i++)
        {
            if (independent) inventory.Items.Add(new Line { Number = i, Product = "茶", Prices = new List<int> { i, 8 },
                Alias = new Dictionary<string, int> { ["订单"] = i } });
            else if (records) inventory.Items.Add(new Line { Number = i, Product = "茶", Prices = shared, Alias = shared });
            else inventory.Items.Add(i % 2 == 0 ? (object)shared : i);
        }
        var layouts = new ConditionalWeakTable<Type, CsayHotComponentState.Layout>();
        var times = new double[11];
        var bytes = new long[11];
        for (int i = -5; i < times.Length; i++)
        {
            var next = new Inventory();
            long start = GC.GetAllocatedBytesForCurrentThread();
            long ticks = Stopwatch.GetTimestamp();
            new CsayHotComponentState(inventory, next, layouts);
            var elapsed = Stopwatch.GetElapsedTime(ticks).TotalMilliseconds;
            var allocated = GC.GetAllocatedBytesForCurrentThread() - start;
            if (independent)
            {
                var first = (Line)next.Items[0];
                var last = (Line)next.Items[9999];
                var old = (Line)inventory.Items[9999];
                Check(!ReferenceEquals(last.Prices, old.Prices) && !ReferenceEquals(last.Alias, old.Alias) &&
                    first.Prices[0] == 0 && last.Prices[0] == 9999 &&
                    ((Dictionary<string, int>)last.Alias)["订单"] == 9999, "独立列表或表迁移错误");
            }
            else if (records)
            {
                var first = (Line)next.Items[0];
                var last = (Line)next.Items[9999];
                Check(!ReferenceEquals(last, inventory.Items[9999]) && last.Number == 9999 && first.Product == "茶" &&
                    !ReferenceEquals(first.Prices, shared) && first.Prices[1] == 8 &&
                    ReferenceEquals(last.Alias, first.Prices) && ReferenceEquals(last.Prices, first.Prices), "订单迁移错误");
            }
            else
            {
                var copy = (List<int>)next.Items[0];
                Check(!ReferenceEquals(shared, copy) && copy[1] == 8 && ReferenceEquals(copy, next.Items[9998])
                    && (int)next.Items[9999] == 9999, "迁移后共享引用或值错误");
            }
            if (i < 0) continue;
            times[i] = elapsed;
            bytes[i] = allocated;
        }
        Array.Sort(times);
        Array.Sort(bytes);
        var name = independent ? "带独立列表和表的订单" : records ? "订单对象" : "混合条目";
        Console.WriteLine($"迁移 10000 个{name} {times[5]:F4} ms，分配 {bytes[5]} B");
    }

    [MethodImpl(MethodImplOptions.NoInlining)]
    private static WeakReference State()
    {
        const string source = @"枚举 阶段 { 未付款, 已付款 }
类 盒<T> { 公开 T 值; }
公开 类 订单 {
    私有 列表<盒<整数[]>> 批次 = 新 列表<盒<整数[]>>();
    私有 十进制 余额 = 123456789.123456789;
    私有 阶段 当前 = 阶段.已付款;
    私有 整数[] 明细 = [5, 8];
    私有 列表<整数> 数量 = 新 列表<整数>();
    私有 表<整数, 整数> 单价 = 新 表<整数, 整数>();
    私有 表<文本, 任意> 内容 = 新 表<文本, 任意>();
    私有 列表<任意> 备份 = 新 列表<任意>();
    公开 无 保存() {
        内容[""编号""] = 明细;
        内容[""数量""] = 数量;
        备份.追加(明细);
        备份.追加(新 列表<文本?>());
    }
    公开 真假 可读() {
        若 (内容[""编号""] 是 整数[] 编号) {
            编号[0] += 1;
            整数[] 副本 = (整数[])备份[0];
            返回 明细[0] == 编号[0] && 副本[0] == 编号[0] && 内容[""数量""] 是 列表<整数> && 备份[1] 是 列表<文本?>;
        }
        返回 假;
    }
    公开 无 扣款() { 余额 -= 1.0; 明细[1] = 42; 数量.追加(3); 单价[0] = 6; }
    公开 真假 金额正确() { 返回 余额 == 123456788.123456789; }
    公开 真假 已结清() { 返回 当前 == 阶段.已付款; }
    公开 整数 读明细() { 返回 明细[1] + 数量[0] * 单价[0]; }
    公开 无 更新() {}
}";
        using var script = (CsayHotBehaviour)new GameObject().AddCsayAsync("订单.csay", source).GetAwaiter().GetResult();
        script.Callback("Start")();
        var tick = script.Callback("Update");
        tick();
        Invoke(script, "扣款");
        Invoke(script, "保存");
        Check((bool)Invoke(script, "可读"), "换版前装箱类型或引用错误");
        Check((bool)Invoke(script, "金额正确"), "扣款计算");
        var previous = CurrentContext();
        Compile(script, source.Replace("未付款, 已付款", "已付款, 未付款"));
        tick();
        CheckUnloaded(previous);
        var money = (bool)Invoke(script, "金额正确");
        var paid = (bool)Invoke(script, "已结清");
        Check(money && paid && (int)Invoke(script, "读明细") == 60, $"迁移金额 {money}，枚举重排 {paid}");
        Check((bool)Invoke(script, "可读"), "换版后数组、列表或可空文本类型丢失");
        previous = CurrentContext();
        var start = source.IndexOf("公开 无 保存", StringComparison.Ordinal);
        var end = source.IndexOf("公开 无 扣款", StringComparison.Ordinal);
        Compile(script, source.Remove(start, end - start));
        tick();
        CheckUnloaded(previous);
        previous = CurrentContext();
        Compile(script, source);
        tick();
        CheckUnloaded(previous);
        Check((bool)Invoke(script, "可读"), "经过不读写容器的中间版本后类型丢失");
        var incompatible = script.CompileSourceAsync(source.Replace("整数[] 明细", "列表<整数> 明细")).GetAwaiter().GetResult();
        Check(!incompatible.Success && incompatible.Output.Contains("明细") && (bool)Invoke(script, "可读"),
            "将数组改成列表时必须拒绝换版并保留旧状态。" + incompatible.Output);
        var changedArgument = script.CompileSourceAsync(source.Replace("盒<整数[]>", "盒<列表<整数>>")).GetAwaiter().GetResult();
        Check(!changedArgument.Success && changedArgument.Output.Contains("批次") && (bool)Invoke(script, "可读"),
            "改变容器中的泛型实参时必须拒绝换版。" + changedArgument.Output);
        var removed = script.CompileSourceAsync(source.Replace("已付款", "已取消")).GetAwaiter().GetResult();
        Check(!removed.Success && removed.Output.Contains("已付款") && (bool)Invoke(script, "已结清"), "枚举成员丢失时应保留旧版");
        return CurrentContext();
    }

    [MethodImpl(MethodImplOptions.NoInlining)]
    private static WeakReference NewFields()
    {
        const string source = @"结构 价格 {
    公开 静态 整数 创建次数 = 0;
    公开 整数 分 = 3;
    公开 价格() { 价格.创建次数 += 1; 自.分 += 4; }
}
类 商品 {
    公开 价格 单价 = 新 价格();
    公开 静态 整数 构造次数 = 0;
    公开 整数 数量 = 2;
    公开 商品(整数 初始) { 商品.构造次数 += 1; 自.数量 = 初始; }
}
公开 类 购物车 {
    私有 列表<商品> 明细 = 新 列表<商品>();
    公开 无 启动() {
        明细.追加(新 商品(5));
        明细.追加(新 商品(8));
        明细.追加(明细[0]);
    }
    公开 整数 总件数() { 返回 明细[0].数量 + 明细[1].数量; }
    公开 整数 原价() => 明细[0].单价.分;
    公开 无 更新() {}
}";
        const string extra = @"公开 整数 数量 = 100;
    公开 整数 折扣 = 7;
    公开 只读 整数 积分 = 4;
    公开 整数[] 囤货 = [2, 3];";
        var revised = source.Replace("公开 整数 数量 = 2;", extra)
            .Replace("公开 整数 分 = 3;", "公开 整数 分 = 50; 公开 只读 整数 税率 = 6; 公开 整数[] 历史 = [1, 2];")
            .Replace("公开 无 更新()", @"公开 真假 检查() {
        明细[0].囤货[1] += 1;
        明细[0].单价.历史[0] += 1;
        返回 明细[0].折扣 == 7 && 明细[0].积分 == 4 && 商品.构造次数 == 0
            && 价格.创建次数 == 0 && 明细[0].单价.分 == 7 && 明细[0].单价.税率 == 6
            && 明细[2].单价.历史[0] == 2 && 明细[1].单价.历史[0] == 1
            && 明细[2].囤货[1] == 4 && 明细[1].囤货[1] == 3;
    }
    公开 无 更新()");
        using var script = (CsayHotBehaviour)new GameObject().AddCsayAsync("购物车.csay", source).GetAwaiter().GetResult();
        script.Callback("Start")();
        Check((int)Invoke(script, "原价") == 7, "结构字段初值和构造器没有按顺序执行");
        var tick = script.Callback("Update");
        tick();
        var previous = CurrentContext();
        Compile(script, revised);
        tick();
        CheckUnloaded(previous);
        Check((int)Invoke(script, "总件数") == 13, "新增字段覆盖了原有数量");
        Check((bool)Invoke(script, "检查"), "新增嵌套字段的初值、构造次数或共享引用有误");
        previous = CurrentContext();
        var broken = revised.Replace("整数 折扣 = 7;", @"整数 折扣 = 7;
    公开 整数 备用 = 商品.计算();
    公开 静态 整数 计算() { 抛出 状态异常(""初始化故障""); }");
        var failed = script.CompileSourceAsync(broken).GetAwaiter().GetResult();
        Check(!failed.Success && failed.Output.Contains("购物车.明细[0].备用") && failed.Output.Contains("初始化故障"), failed.Output);
        tick();
        Check(IsCurrent(previous) && (int)Invoke(script, "总件数") == 13, "初值出错后没有保留旧版");
        var brokenPrice = revised.Replace("整数 分 = 50;", @"整数 分 = 50;
    公开 整数 修正 = 价格.坏值();
    公开 静态 整数 坏值() { 抛出 状态异常(""结构初值故障""); }");
        var invalidPrice = script.CompileSourceAsync(brokenPrice).GetAwaiter().GetResult();
        Check(!invalidPrice.Success && invalidPrice.Output.Contains("购物车.明细[0].单价.修正")
            && invalidPrice.Output.Contains("结构初值故障"), invalidPrice.Output);
        tick();
        Check(IsCurrent(previous) && (int)Invoke(script, "原价") == 7, "结构初值出错后没有保留旧版");
        Compile(script, revised.Replace("整数 折扣 = 7;", "整数 折扣 = 9;")
            .Replace("整数 税率 = 6;", "整数 税率 = 8;")
            .Replace("税率 == 6", "税率 == 8")
            .Replace("历史[0] == 2", "历史[0] == 3")
            .Replace("囤货[1] == 4", "囤货[1] == 5"));
        tick();
        CheckUnloaded(previous);
        Check((bool)Invoke(script, "检查"), "再次换版时重复初始化了既有字段");
        Console.WriteLine("嵌套对象和结构的新增字段、只读字段、独立数组、别名、构造次数和失败保留通过");
        return CurrentContext();
    }

    [MethodImpl(MethodImplOptions.NoInlining)]
    private static WeakReference ReferenceMigration()
    {
        var source = File.ReadAllText("组件.csay");
        var target = new GameObject();
        using var script = (CsayHotBehaviour)target.AddCsayAsync("验收组件.csay", source).GetAwaiter().GetResult();
        script.Callback("Start")();
        script.Callback("Update")();
        var old = CurrentContext();
        Invoke(script, "保存引用", target.transform);
        Check((int)Invoke(script, "读写编号") == 2, "基线容器引用错误");
        var module = CsayComponentModule.CompileAsync("验收组件.csay", CsayPlayer验证探针.UpdatedComponent(source))
            .GetAwaiter().GetResult();
        Check(script.ReloadCsay(module) == script, "预编译模块更换了宿主");
        script.Callback("Update")();
        Check((bool)Invoke(script, "读环") && (int)Invoke(script, "读启动次数") == 1 &&
            (int)Invoke(script, "读写编号") == 3 && (int)Invoke(script, "读数量") == 7 &&
            (int)Invoke(script, "读行为") == 2 && ReferenceEquals(Invoke(script, "读取引用"), target.transform),
            "循环引用、变换或启动状态丢失");
        CheckUnloaded(old);
        return CurrentContext();
    }

    [MethodImpl(MethodImplOptions.NoInlining)]
    private static WeakReference Native(string source, bool stress)
    {
        var module = CsayComponentModule.CompileAsync("自动旋转.csay", source, default).GetAwaiter().GetResult();
        using var first = new GameObject().AddCsay(module);
        using var second = new GameObject().AddCsay(module);
        Check(first.GetType().Name == "自动旋转" && first.GetType() == second.GetType(), "原生类挂载和程序集复用");
        var samples = new double[stress ? 21 : 1];
        var written = File.GetLastWriteTimeUtc(module.ModulePath);
        for (int i = -2; i < samples.Length; i++)
        {
            var edit = source + "\n// 调整注释 " + i;
            var result = CsayPlayerCompiler.CompileSourceAsync(module.SourcePath, edit, module.ModulePath).GetAwaiter().GetResult();
            if (i >= 0) samples[i] = result.ElapsedMilliseconds;
            Check(result.Success && result.Reused && written == File.GetLastWriteTimeUtc(module.ModulePath) &&
                File.ReadAllText(module.SourcePath) == edit &&
                CsayComponentModule.Load(module.ModulePath) == module, "只改注释不应更换已挂载的原生 DLL。" + result.Output);
        }
        if (stress)
        {
            Array.Sort(samples);
            Console.WriteLine($"原生组件 21 次只改注释，中位数 {samples[10]:F2} ms，P95 {samples[19]:F2} ms");
        }
        var badComment = CsayPlayerCompiler.CompileSourceAsync(module.SourcePath, source + "\n/*",
            module.ModulePath).GetAwaiter().GetResult();
        Check(!badComment.Success && !badComment.Reused && File.GetLastWriteTimeUtc(module.ModulePath) == written,
            "未闭合注释的诊断被复用的 DLL 掩盖");
        File.WriteAllBytes(module.ModulePath, new byte[1]);
        var repaired = CsayPlayerCompiler.CompileSourceAsync(module.SourcePath, source, module.ModulePath).GetAwaiter().GetResult();
        Check(repaired.Success && !repaired.Reused && CsayComponentModule.Load(module.ModulePath) == module,
            "磁盘上的 DLL 已被替换，缓存不应跳过修复");
        var moved = CsayComponentModule.CompileAsync("自动旋转.csay", "\n" + source).GetAwaiter().GetResult();
        Check(!moved.Bytes.AsSpan().SequenceEqual(module.Bytes), "源码行号改变后复用了旧的调试信息");
        var context = CurrentContext();
        first.Callback("Update")();
        Check(first.transform.angle == 22.5f && second.transform.angle == 0, "旋转实例互相干扰");
        first.Dispose();
        second.Callback("Update")();
        Check(second.transform.angle == 22.5f && CurrentContext().Target == context.Target, "提前卸载了共享程序集");
        return context;
    }

    private static int Count(MonoBehaviour component) => (int)component.GetType().GetField("次数").GetValue(component);

    [MethodImpl(MethodImplOptions.NoInlining)]
    private static WeakReference NamespacedHost()
    {
        const string north = "命名空间 北区 { 公开 类 订单 { 公开 整数 金额 = 1; } }";
        const string south = "命名空间 配送.南区 { 公开 类 订单 { 公开 整数 金额 = 2; } }";
        const string logic = @"命名空间 游戏 { 命名空间 商店 {
            公开 类 收银 {
                私有 北区.订单 甲 = 新 北区.订单();
                私有 配送.南区.订单 乙 = 新 配送.南区.订单();
                公开 无 下单() { 甲.金额 += 3; 乙.金额 += 4; }
                公开 整数 读总额() => 甲.金额 * 10 + 乙.金额;
                公开 无 更新() {}
            }
        } }";
        using var script = (CsayHotBehaviour)new GameObject().AddCsayAsync("收银.csay", north + south + logic)
            .GetAwaiter().GetResult();
        FirstFrame(script);
        Invoke(script, "下单");
        Check((int)Invoke(script, "读总额") == 46, "同名订单绑定错误");
        var old = CurrentContext();
        Compile(script, south + north + logic.Replace("* 10", "* 100"));
        FirstFrame(script);
        Check((int)Invoke(script, "读总额") == 406, "调换声明顺序后串用了不同命名空间的字段");
        CheckUnloaded(old);
        var rejected = script.CompileSourceAsync(north + south + logic.Replace("游戏", "别处")).GetAwaiter().GetResult();
        Check(!rejected.Success && (int)Invoke(script, "读总额") == 406, "命名空间不匹配时丢失了旧实例");
        Console.WriteLine("多公开类选择、命名空间状态迁移、重排、换版拒绝和卸载通过");
        return CurrentContext();
    }

    [MethodImpl(MethodImplOptions.NoInlining)]
    private static WeakReference NamespacedNative()
    {
        const string source = @"公开 类 辅助 {}
        命名空间 游戏.界面 {
            公开 类 旋转 : MonoBehaviour {
                公开 整数 次数 = 0;
                更新() { 次数 += 北区.订单.计价() + 南区.订单.计价(); }
            }
        }
        命名空间 北区 { 公开 类 订单 { 公开 静态 整数 计价() => 1; } }
        命名空间 南区 { 公开 类 订单 { 公开 静态 整数 计价() => 2; } }";
        var target = new GameObject();
        using var first = target.AddCsayAsync("多类脚本.csay", source).GetAwaiter().GetResult();
        Check(first.GetType().FullName == "游戏.界面.旋转", "未选择唯一原生组件或遗漏命名空间");
        FirstFrame(first);
        Check(Count(first) == 3, "跨命名空间静态调用失败");
        var updated = CsayComponentModule.CompileAsync("多类脚本.csay", source.Replace("=> 2", "=> 5")).GetAwaiter().GetResult();
        using var next = first.ReloadCsay(updated);
        FirstFrame(next);
        Check(Count(next) == 9 && next.gameObject == target, "原生组件换版未保留状态");
        Console.WriteLine("命名空间 MonoBehaviour 挂载、跨区调用与换版通过");
        return CurrentContext();
    }

    // 在测试线程上像 Unity 一样调度编译完成后的延续，只有测试显式推进时才执行帧消息。
    private sealed class MainThread : SynchronizationContext
    {
        private readonly BlockingCollection<Action> queue = new BlockingCollection<Action>();
        public override void Post(SendOrPostCallback callback, object state) => queue.Add(() => callback(state));

        internal static MonoBehaviour Run(Func<Task<MonoBehaviour>> begin, Action frame)
        {
            var previous = Current;
            var loop = new MainThread();
            SetSynchronizationContext(loop);
            try
            {
                var task = begin();
                var deadline = Stopwatch.StartNew();
                while (!task.IsCompleted)
                {
                    if (deadline.Elapsed.TotalSeconds > 15) throw new TimeoutException("首帧确认超时");
                    if (loop.queue.TryTake(out var continuation, 50)) continuation();
                    if (!task.IsCompleted) frame();
                }
                return task.GetAwaiter().GetResult();
            }
            finally { SetSynchronizationContext(previous); }
        }
    }

    private static void FirstFrame(MonoBehaviour value)
    {
        value.Callback("Start")();
        value.Callback("Update")();
    }

    [MethodImpl(MethodImplOptions.NoInlining)]
    private static WeakReference NativeStartup()
    {
        CsayComponentModule Build(string body) => CsayComponentModule.CompileAsync("挂载验证.csay",
            "公开 类 挂载验证 : MonoBehaviour { 公开 整数 次数 = 0; " + body + " }").GetAwaiter().GetResult();
        var target = new GameObject();
        var good = Build("唤醒(){ 次数 += 10; } 更新(){ 次数 += 1; } 晚更新(){ 次数 += 100; }");
        using var first = target.AddCsay(good);
        var stable = CurrentContext();
        Time.timeScale = 0;
        try { Check(first.WaitForCsayAsync().IsCompletedSuccessfully, "暂停时不应阻塞首次挂载"); }
        finally { Time.timeScale = 1; }
        Check(first.WaitForCsayAsync(new CancellationToken(true)).IsCanceled && first.CurrentCsay() == first,
            "取消首次等待不应删除已挂载的组件");
        int frame = 0;
        var ready = MainThread.Run(() =>
        {
            var wait = first.WaitForCsayAsync();
            Check(!wait.IsCompleted, "原生首次挂载尚未收到帧消息就报告成功");
            return wait;
        }, () =>
        {
            if (++frame == 1) FirstFrame(first);
            else if (frame == 2) first.Callback("LateUpdate")();
        });
        Check(ready == first && Count(first) == 111, "首次确认未等待全部回调或执行了重复初始化");
        const string fail = "抛出 状态异常(\"挂载时故障\");";
        foreach (var method in new[] { "唤醒", "启用" })
        {
            var broken = Build(method + "() { " + fail + " }");
            try { target.AddCsay(broken); throw new Exception("首次挂载忽略了" + method + "异常"); }
            catch (InvalidOperationException error) when (error.Message.Contains("挂载时故障")) { }
            Check(target.Components.Single() == first && IsCurrent(stable), "初始化失败残留了实例或程序集");
        }
        foreach (var method in new[] { "启动", "更新", "异步 更新" })
        {
            var broken = Build(method + "() { " + (method.StartsWith("异步") ? "等待 延时(5);" : "") + fail + " }");
            var component = target.AddCsay(broken);
            try
            {
                MainThread.Run(() => component.WaitForCsayAsync(), () =>
                {
                    if (component.didStart) return;
                    component.Callback("Start")();
                    if (component.isActiveAndEnabled) component.Callback("Update")();
                });
                throw new Exception("首次挂载忽略了" + method + "异常");
            }
            catch (InvalidOperationException error) when (error.Message.Contains("挂载时故障"))
            {
                var lines = System.Text.RegularExpressions.Regex.Matches(error.Message, @"挂载验证\.csay:[^\d\r\n]*(\d+)");
                Check(lines.Count > 0 && lines.All(match => match.Groups[1].Value == "1"),
                    "生成的生命周期包装方法指向了不存在的源码行。" + error.Message);
            }
            try { component.WaitForCsayAsync().GetAwaiter().GetResult(); throw new Exception("丢失首次挂载诊断"); }
            catch (InvalidOperationException error) when (error.Message.Contains("挂载时故障")) { }
            Check(component.CurrentCsay() == null && target.Components.Single() == first && IsCurrent(stable),
                "挂载失败时影响其他组件或未清理失败版本");
        }
        var dormant = new GameObject();
        dormant.SetActive(false);
        var sleeping = dormant.AddCsay(Build("唤醒() { " + fail + " }"));
        Check(sleeping.WaitForCsayAsync().IsCompletedSuccessfully, "未激活对象不应阻塞首次挂载");
        dormant.SetActive(true);
        Check(sleeping.CurrentCsay() == null && dormant.Components.Count == 0 && IsCurrent(stable),
            "未激活对象推迟唤醒时，挂载失败未清理");
        using (var removed = target.AddCsay(good))
        {
            try
            {
                MainThread.Run(() => removed.WaitForCsayAsync(), removed.Dispose);
                throw new Exception("首次挂载期间销毁仍报告成功");
            }
            catch (OperationCanceledException) { }
        }
        var delayed = Build("异步 更新() { 等待 让出(); " + fail + " }");
        var rejected = Build("更新() { 抛出 状态异常(\"候选故障\"); }");
        foreach (var replaceFirst in new[] { false, true })
        {
            MainThread.Run(async () =>
            {
                using var original = target.AddCsay(delayed);
                FirstFrame(original);
                using var candidate = original.ReloadCsay(replaceFirst ? good : rejected);
                if (replaceFirst)
                {
                    FirstFrame(candidate);
                    candidate.Callback("LateUpdate")();
                }
                await Task.Yield();
                await Task.Yield();
                if (replaceFirst)
                    Check(original.CurrentCsay() == candidate && candidate.enabled, "延迟的挂载错误移除了已确认的新版本");
                else
                {
                    FirstFrame(candidate);
                    Check(original.CurrentCsay() == null && target.Components.Single() == first,
                        "两个版本都启动失败时回退到了故障实例");
                }
                return first;
            }, () => { });
            Check(IsCurrent(stable), "首次挂载与换版重叠时没有释放失败版本");
        }
        first.Callback("Update")();
        Check(Count(first) == 112, "已有实例在新挂载失败后没有继续运行");
        Console.WriteLine("原生首次挂载、全部首帧回调、同步与异步挂载异常和清理通过");
        return stable;
    }

    [MethodImpl(MethodImplOptions.NoInlining)]
    private static WeakReference[] NativeSwap()
    {
        const string source = @"类 配置项 { 公开 整数 份数 = 2; }
公开 类 转轮 : MonoBehaviour {
    私有 配置项 参数 = 新 配置项();
    公开 整数 次数 = 0;
    公开 取消源 本轮 = 新 取消源();
    私有 向量3 步长 = 新 向量3(0, 3, 0);
    公开 表<文本, 整数[]> 分组 = 新 表<文本, 整数[]>();
    公开 任意 记录;
    唤醒() { 次数 += 1000; 整数[] 初始 = [5]; 记录 = 初始; }
    启用() { 次数 += 100; }
    启动() { 次数 += 10; }
    更新() { 次数 += 1; 自身变换().旋转(步长); }
    禁用() { 请求取消(本轮); }
    销毁() { 自身变换().旋转(新 向量3(0, 10, 0)); }
    重载后() {
        若 (记录 是 整数[] 值) { 值[0] += 1; }
        否则若 (记录 != 空) { 抛出 状态异常(""数组标记丢失""); }
        次数 += 20;
    }
}";
        var next = source.Replace("次数 += 1;", "次数 += 2;").Replace("0, 3, 0", "0, 7, 0")
            .Replace("份数 = 2;", "份数 = 10; 公开 整数 倍率 = 4;")
            .Replace("次数 += 20;", "若 (参数.份数 != 2 || 参数.倍率 != 4) { 抛出 状态异常(\"嵌套配置迁移有误\"); } 次数 += 20;");
        var module = CsayComponentModule.CompileAsync("转轮.csay", source).GetAwaiter().GetResult();
        var target = new GameObject();
        using var original = target.AddCsay(module);
        using var sibling = new GameObject().AddCsay(module);
        var old = CurrentContext();
        original.Callback("Start")();
        original.Callback("Update")();
        Check(Count(original) == 1111, "原生生命周期初始化");
        Check(original.ReloadCsayAsync().GetAwaiter().GetResult() == original, "同一 DLL 无需换版");
        Check(original.ReloadCsay() == original, "从磁盘读取同一 DLL 无需换版");
        void Reject(string code, string reason)
        {
            try { original.ReloadCsayAsync(code).GetAwaiter().GetResult(); }
            catch (InvalidOperationException ex)
            {
                Check(ex.Message.Contains(reason), ex.Message);
                Check(target.Components.Single() == original && original.enabled && Count(original) == 1111,
                    "换版失败后应只保留未改动的旧实例");
                Check(CurrentContext().Target == old.Target, "失败版本仍在使用");
                return;
            }
            throw new InvalidOperationException("应拒绝换版 " + reason);
        }
        int Record(MonoBehaviour value) => ((List<int>)value.GetType().GetField("记录").GetValue(value))[0];
        Reject(next.Replace("整数 次数", "浮点数 次数"), "更改类型");
        Reject(next.Replace("表<文本, 整数[]>", "表<文本, 列表<整数>>"), "分组");
        Reject(next.Replace("转轮", "车轮"), "类名");
        Reject(next.Replace("次数 += 20;", "抛出 状态异常(\"换版失败\");"), "换版失败");
        Check(Record(original) == 5, "失败候选污染了旧版数组");
        Check(target.transform.angle == 3, "失败实例不应执行销毁回调");
        System.Threading.CancellationTokenSource Token(MonoBehaviour value) =>
            (System.Threading.CancellationTokenSource)value.GetType().GetField("本轮").GetValue(value);
        var originalToken = Token(original);
        using var changed = MainThread.Run(() => original.ReloadCsayAsync(next), () =>
        {
            var candidate = original.CurrentCsay();
            if (candidate != original && !candidate.didStart) FirstFrame(candidate);
        });
        Check(target.Components.Single() == changed && changed.gameObject == target && changed.enabled, "原对象组件替换");
        Check(originalToken.IsCancellationRequested && !Token(changed).IsCancellationRequested, "取消源不应跨版本复用");
        Check(Count(changed) == 1233 && changed.transform.angle == 16, "重复初始化、状态迁移或更新逻辑不正确");
        Check(Record(changed) == 6 && Record(sibling) == 5, "新版数组类型或实例隔离错误");
        sibling.Callback("Update")();
        Check(Count(sibling) == 1101 && sibling.transform.angle == 3, "同模块的另一个实例受到了影响");
        sibling.Dispose();
        var second = CurrentContext();
        changed.enabled = false;
        File.WriteAllText(module.SourcePath, source);
        using var disabled = changed.ReloadCsayAsync().GetAwaiter().GetResult();
        Check(!disabled.enabled && Count(disabled) == 1253, "禁用状态未保留");
        Check(Record(disabled) == 7, "禁用组件换版后失去数组类型");
        disabled.enabled = true;
        FirstFrame(disabled);
        Check(Count(disabled) == 1354, "重新启用不应重复启动");
        var third = CurrentContext();
        disabled.Dispose();
        var inactive = new GameObject();
        inactive.SetActive(false);
        using var dormant = inactive.AddCsay(module);
        var prepared = CsayComponentModule.CompileAsync("转轮.csay", next).GetAwaiter().GetResult();
        using var waiting = dormant.ReloadCsay(prepared);
        Check(Count(waiting) == 20, "未激活对象提前收到生命周期回调");
        inactive.SetActive(true);
        FirstFrame(waiting);
        Check(Count(waiting) == 1132, "首次激活应执行初始化");
        Console.WriteLine("原生组件独立换版、字段迁移、禁用、未激活和失败保留通过");
        return new[] { old, second, third, CurrentContext() };
    }

    [MethodImpl(MethodImplOptions.NoInlining)]
    private static WeakReference[] NativeAsyncLifetime()
    {
        const string head = "公开 类 异步交接 : MonoBehaviour { ";
        const string change = "自身变换().旋转(新 向量3(0, 1, 0));";
        CsayComponentModule Build(string body) =>
            CsayComponentModule.CompileAsync("异步交接.csay", head + body + " }").GetAwaiter().GetResult();
        var old = Build("公开 异步 整数 取值() { 等待 让出(); 返回 1; } " +
            "异步 更新() { 整数 值 = 等待 取值(); 若 (值 == 1) { " + change + " } }");
        var pass = Build("更新() {} 晚更新() {}");
        var fail = Build("更新() { 抛出 状态异常(\"回退\"); }");
        var cycle = Build(CsayPlayer验证探针.WaitCycleBody);
        var onStart = Build(CsayPlayer验证探针.WaitCycleBody.Replace("异步 启用()", "异步 启动()"));
        var pending = Build("公开 整数 次数 = 0; 异步 整数 取值() { 等待 让出(); " + change + " 返回 1; } " +
            "异步 禁用() { 等待 让出(); " + change + " } " +
            "异步 更新() { 试 { 整数 值 = 等待 取值(); " + change + " } 捕获 (异常 错) { " + change + " } 最终 { 次数++; } }");
        var slow = Build("公开 取消源 来源 = 新 取消源(); 公开 任务 待办; 晚更新() {} 异步 更新() { " +
            "任务[] 组 = [延时(60000), 延时(60000, 来源)]; 待办 = 限时等待(全部完成(组), 30000); 等待 待办; " + change + " }");
        var cancel = Build("公开 整数 次数 = 0; 异步 更新() { 取消源 来源 = 新 取消源(); " +
            "请求取消(来源); 试 { 等待 延时(60, 来源); } 捕获 (取消异常 错) { 次数++; } }");
        var target = new GameObject();
        var other = new GameObject();
        var contexts = new System.Collections.Generic.List<WeakReference>();
        void Track(MonoBehaviour component) =>
            contexts.Add(new WeakReference(AssemblyLoadContext.GetLoadContext(component.GetType().Assembly)));
        MainThread.Run(async () =>
        {
            using var a = target.AddCsay(old);
            using var b = other.AddCsay(old);
            Track(a);
            FirstFrame(a);
            FirstFrame(b);
            await a.WaitForCsayAsync();
            await b.WaitForCsayAsync();
            a.Callback("Update")();
            var independent = (Task)a.GetType().GetMethod("取值").Invoke(a, null);
            b.Callback("Update")();
            using var next = a.ReloadCsay(pass);
            Track(next);
            FirstFrame(next);
            await Task.Yield();
            Check(target.transform.angle == 1 && other.transform.angle == 2, "交接中旧回调仍修改场景或误暂停同模块的其他对象");
            Check(independent.IsCompletedSuccessfully, "回调返回后外部调用仍绑定到刚刚暂停的组件");
            next.Callback("LateUpdate")();
            await Task.Yield();
            Check(target.transform.angle == 1, "已退役实例在换版后继续写入");
            var blocked = next.ReloadCsay(cycle);
            Track(blocked);
            FirstFrame(blocked);
            try { await blocked.WaitForCsayAsync(); throw new Exception("首帧循环等待被当作成功"); }
            catch (InvalidOperationException error) when (error.Message.Contains("任务相互等待")) { }
            Check(next.enabled && next.CurrentCsay() == next && target.Components.Single() == next,
                "首帧循环等待后没有恢复稳定组件");
            var startup = target.AddCsay(onStart);
            Track(startup);
            FirstFrame(startup);
            try { await startup.WaitForCsayAsync(); throw new Exception("首次启动时循环等待被当作成功"); }
            catch (InvalidOperationException error) when (error.Message.Contains("任务相互等待")) { }
            Check(startup.CurrentCsay() == null && target.Components.Single() == next,
                "首次启动时循环等待没有移除失败实例");
            b.Callback("Update")();
            var bad = b.ReloadCsay(fail);
            Track(bad);
            await Task.Yield();
            Check(other.transform.angle == 2, "验证期间没有暂缓旧回调");
            FirstFrame(bad);
            await Task.Yield();
            Check(other.transform.angle == 3 && b.enabled, "回退后应继续旧回调且只执行一次");
            var candidate = next.ReloadCsay(pending);
            Track(candidate);
            FirstFrame(candidate);
            try { await candidate.WaitForCsayAsync(new CancellationToken(true)); }
            catch (OperationCanceledException) { }
            for (var i = 0; i < 4; ++i) await Task.Yield();
            Check(target.transform.angle == 1 && next.enabled && Count(candidate) == 1,
                "取消换版后嵌套任务或捕获分支仍在写入，或没有执行最终清理");
            var interim = next.ReloadCsay(pending);
            Track(interim);
            FirstFrame(interim);
            var replacement = interim.ReloadCsay(fail);
            Track(replacement);
            FirstFrame(replacement);
            for (var i = 0; i < 4; ++i) await Task.Yield();
            Check(target.transform.angle == 1 && next.enabled, "连续换版仍运行中间版本或没有恢复稳定版本");
            var removed = target.AddCsay(pending);
            Track(removed);
            FirstFrame(removed);
            removed.Dispose();
            for (var i = 0; i < 4; ++i) await Task.Yield();
            Check(target.transform.angle == 1, "删除组件后异步任务仍在写入");
            var waiting = target.AddCsay(slow);
            Track(waiting);
            FirstFrame(waiting);
            var tick = waiting.Callback("LateUpdate");
            for (var i = 0; i < 100; ++i) tick();
            var bytes = MeasureFrames(tick);
            Console.WriteLine($"带异步方法的组件 10000 次同步帧回调分配 {bytes} B");
            Check(bytes == 0, "同步帧回调绑定异步实例时不应有分配");
            var source = (CancellationTokenSource)waiting.GetType().GetField("来源").GetValue(waiting);
            var work = (Task)waiting.GetType().GetField("待办").GetValue(waiting);
            waiting.Dispose();
            Check(!source.IsCancellationRequested, "销毁组件不应取消用户持有的取消源");
            await Task.WhenAny(work, Task.Delay(2000));
            Check(work.IsCanceled, $"组件销毁后组合延时未取消，任务状态 {work.Status}");
            var cancelled = target.AddCsay(cancel);
            Track(cancelled);
            FirstFrame(cancelled);
            await cancelled.WaitForCsayAsync();
            Check(Count(cancelled) == 1, "用户主动取消仍应进入捕获分支");
            cancelled.Dispose();
            for (var i = 0; i < 4; ++i) await Task.Yield();
            return null;
        }, () => { });
        Check(target.Components.Count == 0 && other.Components.Count == 0, "异步交接残留组件");
        return contexts.ToArray();
    }

    private static void CheckAsyncLifetime()
    {
        var contexts = NativeAsyncLifetime();
        for (int i = 0; i < contexts.Length; ++i) CheckUnloaded(contexts[i], $"，异步交接实例 {i + 1}");
        Console.WriteLine("异步换版暂停、恢复、跨实例隔离、取消、销毁和卸载通过");
        foreach (var asyncFrame in new[] { true, false })
        {
            var host = new TaskCompletionSource<int>();
            var context = HostTaskLifetime(host.Task, asyncFrame);
            CheckUnloaded(context, "，宿主尚未完成的任务不应保留旧 DLL");
            Check(!host.Task.IsCompleted, "组件不能替宿主结束外部任务");
            host.SetResult(123);
        }
        Console.WriteLine("宿主任务隔离、同步与异步入口的组合清理和卸载通过");
    }

    [MethodImpl(MethodImplOptions.NoInlining)]
    private static WeakReference MeasureHostWaits(Task[] inputs)
    {
        const string script = @"公开 类 批量请求 : MonoBehaviour {
            公开 任务[] 输入组;
            公开 任务 组合;
            启动() { 组合 = 全部完成(输入组); }
        }";
        var module = CsayComponentModule.CompileAsync("批量请求.csay", script).GetAwaiter().GetResult();
        var target = new GameObject();
        using var anchor = target.AddCsay(module);
        var type = anchor.GetType();
        var input = type.GetField("输入组");
        var result = type.GetField("组合");
        var times = new double[9];
        var allocations = new long[times.Length];
        for (var i = -3; i < times.Length; ++i)
        {
            var item = target.AddCsay(module);
            input.SetValue(item, inputs.ToList());
            var start = item.Callback("Start");
            var before = GC.GetAllocatedBytesForCurrentThread();
            start();
            var group = (Task)result.GetValue(item);
            Check(!group.IsCompleted, "批量等待提前结束");
            var at = Stopwatch.GetTimestamp();
            item.Dispose();
            var elapsed = Stopwatch.GetElapsedTime(at).TotalMilliseconds;
            var bytes = GC.GetAllocatedBytesForCurrentThread() - before;
            Check(group.IsCanceled && inputs.All(task => !task.IsCompleted), "批量清理没有隔离宿主任务");
            if (i >= 0) { times[i] = elapsed; allocations[i] = bytes; }
        }
        Array.Sort(times);
        Array.Sort(allocations);
        Console.WriteLine($"挂起 {inputs.Length} 个宿主任务，销毁中位数 {times[4]:F3} ms，注册和销毁分配中位数 {allocations[4]} B");
        Task Combine(MonoBehaviour component, params Task[] tasks)
        {
            input.SetValue(component, tasks.ToList());
            component.Callback("Start")();
            return (Task)result.GetValue(component);
        }
        var failure = new InvalidOperationException("第一个错误");
        var canceled = Task.FromCanceled(new CancellationToken(true));
        var later = new TaskCompletionSource<int>();
        var mixed = Combine(anchor, canceled, later.Task, Task.FromException(failure), Task.CompletedTask);
        Check(!mixed.IsCompleted, "遇到失败项不能提前结束全部完成");
        later.SetResult(1);
        Check(ReferenceEquals(mixed.Exception?.InnerException, failure), "组合任务异常应优先于取消");
        using (var retired = target.AddCsay(module))
        {
            var group = Combine(retired, Task.FromException(failure), inputs[0]);
            retired.Dispose();
            Check(group.IsCanceled, "退役应结束未完成的组合等待");
        }
        return new WeakReference(AssemblyLoadContext.GetLoadContext(type.Assembly));
    }

    [MethodImpl(MethodImplOptions.NoInlining)]
    private static WeakReference HostTaskLifetime(Task<int> host, bool asyncFrame)
    {
        var script = CsayPlayer验证探针.HostWaitSource;
        if (asyncFrame) script = script.Replace("启动()", "异步 启动()").Replace("最快 = 任一完成([数值, 数值]);",
            "最快 = 任一完成([数值, 数值]); 等待 汇总;");
        var module = CsayComponentModule.CompileAsync("外部请求.csay", script).GetAwaiter().GetResult();
        var next = CsayComponentModule.CompileAsync("外部请求.csay", CsayPlayer验证探针.HostWaitReplacement).GetAwaiter().GetResult();
        var target = new GameObject();
        WeakReference context = null;
        MainThread.Run(async () =>
        {
            var component = target.AddCsay(module);
            var type = component.GetType();
            context = new WeakReference(AssemblyLoadContext.GetLoadContext(type.Assembly));
            type.GetField("外部").SetValue(component, host);
            type.GetField("数值").SetValue(component, host);
            component.Callback("Start")();
            var source = (CancellationTokenSource)type.GetField("来源").GetValue(component);
            var fields = new[] { "计时", "限时", "限值", "汇总", "结果", "首个", "最快" };
            var pending = fields.Select(field => (Task)type.GetField(field).GetValue(component)).ToArray();
            Check(pending.All(task => !task.IsCompleted), "测试任务在销毁前已提前结束");
            // 同一模块另一实例仍有权等待宿主，任一完成必须返回原始任务。
            using var other = target.AddCsay(module);
            var completed = new TaskCompletionSource<int>();
            type.GetField("外部").SetValue(other, completed.Task);
            type.GetField("数值").SetValue(other, completed.Task);
            other.Callback("Start")();
            var sibling = target.AddCsay(module);
            type.GetField("外部").SetValue(sibling, completed.Task);
            type.GetField("数值").SetValue(sibling, completed.Task);
            sibling.Callback("Start")();
            sibling.Dispose();
            Check(!completed.Task.IsCompleted, "销毁组件时结束了共用的宿主请求");
            if (asyncFrame) component.Dispose();
            else
            {
                using var replacement = component.ReloadCsay(next);
                Check(pending.All(task => !task.IsCompleted), "确认新版前不应取消旧版等待");
                FirstFrame(replacement);
                await replacement.WaitForCsayAsync();
            }
            var done = Task.WhenAll(pending);
            await Task.WhenAny(done, Task.Delay(2000));
            Check(pending.All(task => task.IsCanceled), "销毁后未取消的组件等待 " +
                string.Join("，", fields.Where((field, i) => !pending[i].IsCanceled)));
            Check(!source.IsCancellationRequested && !host.IsCompleted, "清理时改动了宿主任务或用户取消源");
            Task Read(string field) => (Task)type.GetField(field).GetValue(other);
            Check(fields.All(field => !Read(field).IsCompleted), "同一 DLL 的另一实例受到了影响");
            completed.SetResult(42);
            await other.WaitForCsayAsync();
            await Task.WhenAll(fields.Skip(1).Select(Read));
            Check(ReferenceEquals(await (Task<Task>)Read("首个"), completed.Task) &&
                  ReferenceEquals(await (Task<Task<int>>)Read("最快"), completed.Task), "任一完成替换了原任务");
            Check(await (Task<int>)Read("限值") == 42 &&
                  (await (Task<List<int>>)Read("结果")).SequenceEqual(new[] { 42, 42 }), "宿主的重复结果未保留");
            Check(fields.All(field => ((Task)type.GetField(field).GetValue(sibling)).IsCanceled),
                "共用请求完成后已销毁组件的等待被重新激活");
            await Task.Yield();
            return null;
        }, () => { });
        return context;
    }

    [MethodImpl(MethodImplOptions.NoInlining)]
    private static WeakReference NativeRollback()
    {
        const string source = @"公开 类 帧校验 : MonoBehaviour {
    公开 整数 次数 = 0;
    更新() { 次数 += 1; }
}";
        const string fail = "抛出 状态异常(\"首帧故障\");";
        string Script(string body) => source.Replace("更新() { 次数 += 1; }", body);
        CsayComponentModule Build(string body) =>
            CsayComponentModule.CompileAsync("帧校验.csay", Script(body)).GetAwaiter().GetResult();
        var target = new GameObject();
        using var baseline = target.AddCsayAsync("帧校验.csay", source).GetAwaiter().GetResult();
        FirstFrame(baseline);
        var stable = CurrentContext();
        void Restored(MonoBehaviour handle)
        {
            Check(handle.CurrentCsay() == baseline && baseline.enabled && target.Components.Single() == baseline &&
                Count(baseline) == 1 && IsCurrent(stable), "没有恢复原有组件、字段和程序集");
        }
        void AwaitFailure(string body, bool overlap = false)
        {
            try
            {
                MainThread.Run(() => baseline.ReloadCsayAsync(Script(body)), () =>
                {
                    var candidate = baseline.CurrentCsay();
                    if (candidate == baseline || candidate.didStart) return;
                    FirstFrame(candidate);
                    if (overlap) candidate.Callback("Update")();
                });
            }
            catch (InvalidOperationException error) when (error.Message.Contains("首帧故障"))
            {
                Restored(baseline);
                return;
            }
            throw new InvalidOperationException("异步接口未报告首帧异常");
        }
        AwaitFailure("启用() { " + fail + " }");
        AwaitFailure("更新() { 次数 += 999; " + fail + " }");
        AwaitFailure("异步 更新() { 等待 延时(5); " + fail + " }");
        AwaitFailure("异步 更新() { 取消源 来源 = 新 取消源(); 任务 工作 = 延时(60000, 来源); " +
            "试 { 等待 限时等待(工作, 5); } 捕获 (超时异常 错) { 若 (!任务完成(工作)) { 请求取消(来源); " + fail + " } } }");
        AwaitFailure("异步 更新() { 任务[] 组 = [延时(5), 让出()]; 任务 首项 = 等待 任一完成(组); 等待 首项; 等待 全部完成(组); " + fail + " }");
        AwaitFailure("异步 更新() { 次数 += 1; 若 (次数 == 2) { 等待 延时(10); " + fail + " } }", true);
        var broken = Build("更新(浮点数 秒) { 次数 += 5; } 固定更新() {} 晚更新() { " + fail + " }");
        var bad = baseline.ReloadCsay(broken);
        FirstFrame(bad);
        bad.Callback("FixedUpdate")();
        Check(!baseline.enabled && target.Components.Count == 2 && Count(bad) == 6, "晚更新前过早提交");
        bad.Callback("LateUpdate")();
        Restored(bad);
        var interim = bad.ReloadCsay(Build("更新() { 次数 += 8; } 晚更新() {}"));
        FirstFrame(interim);
        var later = interim.ReloadCsay(broken);
        FirstFrame(later);
        Check(Count(later) == 6 && target.Components.Count == 2, "从未确认的中间版本迁移了状态");
        later.Callback("LateUpdate")();
        Restored(interim);
        Time.timeScale = 0;
        var paused = baseline.ReloadCsay(broken);
        Check(paused.WaitForCsayAsync().IsCompleted, "暂停时不应阻塞等待物理帧");
        Time.timeScale = 1;
        FirstFrame(paused);
        paused.Callback("LateUpdate")();
        Restored(paused);
        baseline.enabled = false;
        var disabled = baseline.ReloadCsay(broken);
        Check(disabled.WaitForCsayAsync().IsCompleted && !disabled.enabled, "禁用期间不应阻塞");
        disabled.enabled = true;
        FirstFrame(disabled);
        disabled.Callback("LateUpdate")();
        Restored(disabled);
        var cancelled = baseline.ReloadCsay(broken);
        try { cancelled.WaitForCsayAsync(new CancellationToken(true)).GetAwaiter().GetResult(); }
        catch (OperationCanceledException) { }
        Restored(cancelled);
        baseline.Callback("Update")();
        Check(Count(baseline) == 2, "回退后无法继续执行旧逻辑");
        var final = baseline.ReloadCsay(broken);
        final.Dispose();
        Check(final.CurrentCsay() == null && target.Components.Count == 0, "删除候选组件时残留旧组件");
        var sleeping = Build("唤醒() { 自身变换().旋转(新 向量3(0, 1, 0)); } 更新() { 次数 += 1; }");
        var awake = Build("唤醒() { 自身变换().旋转(新 向量3(0, 2, 0)); } 更新() { 次数 += 2; }");
        var inactive = new GameObject();
        inactive.SetActive(false);
        using var dormant = inactive.AddCsay(sleeping);
        using var replacement = dormant.ReloadCsay(awake);
        inactive.SetActive(true);
        FirstFrame(replacement);
        Check(inactive.transform.angle == 2 && Count(replacement) == 2 && inactive.Components.Count == 1,
            "未激活对象的旧版和新版重复唤醒，角度 " + inactive.transform.angle);
        var recover = new GameObject();
        recover.SetActive(false);
        using var untouched = recover.AddCsay(sleeping);
        var earlyFailure = untouched.ReloadCsay(Build("唤醒() { " + fail + " } 更新() {}"));
        recover.SetActive(true);
        Check(earlyFailure.CurrentCsay() == untouched && untouched.enabled && recover.transform.angle == 1,
            "新版唤醒失败时旧版没有恢复初始化");
        var beforeStart = new GameObject();
        using var notStarted = beforeStart.AddCsay(sleeping);
        var startFailure = notStarted.ReloadCsay(Build("启动() { " + fail + " } 更新() {}"));
        startFailure.Callback("Start")();
        Check(startFailure.CurrentCsay() == notStarted && notStarted.enabled && !notStarted.didStart,
            "新版启动失败后旧版不能丢失第一次启动机会");
        FirstFrame(notStarted);
        Check(Count(notStarted) == 1, "回退后旧版未正常启动");
        Console.WriteLine("原生启用、同步和异步首帧异常、多种帧回调、取消、连续换版与删除通过");
        return stable;
    }

    [MethodImpl(MethodImplOptions.NoInlining)]
    private static void NativeStep(GameObject target, CsayComponentModule module, out WeakReference retired)
    {
        retired = CurrentContext();
        var next = target.Components.Single().ReloadCsay(module);
        next.Callback("Start")();
        next.Callback("Update")();
    }

    [MethodImpl(MethodImplOptions.NoInlining)]
    private static void NativeStart(GameObject target, CsayComponentModule module) =>
        target.AddCsay(module).Callback("Start")();

    [MethodImpl(MethodImplOptions.NoInlining)]
    private static void NativeBatch(CsayComponentModule a, CsayComponentModule b)
    {
        var instances = new MonoBehaviour[1000];
        for (var i = 0; i < instances.Length; i++)
        {
            instances[i] = new GameObject().AddCsay(a);
            instances[i].Callback("Start")();
            instances[i].GetType().GetField("次数").SetValue(instances[i], i);
        }
        var times = new double[7];
        var allocations = new long[7];
        var complete = new double[7];
        var totalBytes = new long[7];
        var timer = new Stopwatch();
        var expected = 0;
        for (var turn = -2; turn < times.Length; turn++)
        {
            var module = turn % 2 == 0 ? b : a;
            var start = GC.GetAllocatedBytesForCurrentThread();
            timer.Restart();
            for (var i = 0; i < instances.Length; i++) instances[i] = instances[i].ReloadCsay(module);
            if (turn >= 0)
            {
                times[turn] = timer.Elapsed.TotalMilliseconds;
                allocations[turn] = GC.GetAllocatedBytesForCurrentThread() - start;
            }
            foreach (var instance in instances) FirstFrame(instance);
            timer.Stop();
            if (turn >= 0)
            {
                complete[turn] = timer.Elapsed.TotalMilliseconds;
                totalBytes[turn] = GC.GetAllocatedBytesForCurrentThread() - start;
            }
            expected += module == b ? 2 : 1;
            Check(CurrentContext().IsAlive, "共用模块未共用加载上下文");
            for (var i = 0; i < instances.Length; i++)
                Check(Count(instances[i]) == i + expected &&
                    instances[i].gameObject.Components.Count == 1, "批量换版后状态混用");
        }
        Array.Sort(times);
        Array.Sort(allocations);
        Array.Sort(complete);
        Array.Sort(totalBytes);
        Console.WriteLine($"共用模块 1000 个原生组件换版，提交候选 {times[3]:F2} ms，分配 {allocations[3]} B，含模拟首帧确认 {complete[3]:F2} ms，分配 {totalBytes[3]} B");
        foreach (var value in instances) value.Dispose();
    }

    [MethodImpl(MethodImplOptions.NoInlining)]
    private static void SequentialMount(CsayComponentModule module, bool fromAsset)
    {
        File.WriteAllBytes(module.ModulePath, module.Bytes);
        var asset = new TextAsset { name = Path.GetFileName(module.ModulePath), bytes = module.Bytes };
        MonoBehaviour Mount(GameObject target) => fromAsset ? target.AddCsay(asset) : target.AddCsay(module.ModulePath);
        using var first = Mount(new GameObject());
        var times = new double[31];
        var sizes = new long[times.Length];
        var timer = new Stopwatch();
        int shared = 0;
        for (int i = -9; i < times.Length; i++)
        {
            var target = new GameObject();
            var start = GC.GetAllocatedBytesForCurrentThread();
            timer.Restart();
            using var instance = Mount(target);
            timer.Stop();
            if (i < 0) continue;
            sizes[i] = GC.GetAllocatedBytesForCurrentThread() - start;
            times[i] = timer.Elapsed.TotalMilliseconds;
            if (instance.GetType() == first.GetType()) shared++;
            FirstFrame(instance);
            Check(Count(instance) == 101 && Count(first) == 0, "顺序挂载时实例状态互相干扰");
        }
        Array.Sort(times);
        Array.Sort(sizes);
        var mode = fromAsset ? "TextAsset" : "路径";
        Console.WriteLine($"按{mode}逐个挂载，31 次共享 {shared} 次，中位数 {times[15]:F4} ms，P95 {times[29]:F4} ms，分配 {sizes[15]} B");
        Check(shared == times.Length, "同一来源的相同 DLL 重复加载了新的类型");
    }

    [MethodImpl(MethodImplOptions.NoInlining)]
    private static WeakReference NativeStress()
    {
        const string source = @"公开 类 多次切换 : MonoBehaviour {
    公开 整数 次数 = 0;
    启动() { 次数 += 100; }
    更新() { 次数 += 1; }
}";
        var a = CsayComponentModule.CompileAsync("多次切换.csay", source).GetAwaiter().GetResult();
        var b = CsayComponentModule.CompileAsync("多次切换.csay", source.Replace("+= 1;", "+= 2;")).GetAwaiter().GetResult();
        var target = new GameObject();
        NativeStart(target, a);
        var retired = new WeakReference[1000];
        var samples = new double[retired.Length];
        var timer = new Stopwatch();
        for (var i = 0; i < samples.Length; i++)
        {
            timer.Restart();
            NativeStep(target, i % 2 == 0 ? b : a, out retired[i]);
            samples[i] = timer.Elapsed.TotalMilliseconds;
            Check(target.Components.Count == 1, "原生组件未移除");
            if (i % 50 == 49) CheckUnloaded(retired[i]);
        }
        var instance = target.Components.Single();
        Check(Count(instance) == 1600 && retired.All(item => !item.IsAlive), "原生组件连续换版状态或卸载失败");
        var tick = instance.Callback("Update");
        for (int i = 0; i < 100; i++) tick();
        var bytes = MeasureFrames(tick);
        Check(bytes == 0, "原生换版确认后有每帧分配");
        Console.WriteLine($"确认后的原生组件 10000 次 Update 分配 {bytes} B");
        Array.Sort(samples);
        Console.WriteLine($"原生组件 1000 次预编译换版到模拟首帧，中位数 {samples[499]:F2} ms，P95 {samples[949]:F2} ms，旧加载上下文存活 0 个");
        var active = CurrentContext();
        instance.Dispose();
        NativeBatch(a, b);
        SequentialMount(a, false);
        SequentialMount(a, true);
        return active;
    }

    [MethodImpl(MethodImplOptions.NoInlining)]
    private static WeakReference EarlyReloadProbe()
    {
        var target = new GameObject();
        using var script = MainThread.Run(
            () => CsayPlayer验证探针.VerifyEarlyReload(target, File.ReadAllText("组件.csay")),
            () =>
            {
                var active = target.Components.SingleOrDefault();
                if (active == null) return;
                if (!active.didStart) FirstFrame(active);
                else active.Callback("Update")();
            });
        Check(target.Components.Single() == script, "启动前换版残留多个宿主");
        Console.WriteLine("模拟 Player 启动前换版、失败后原实例继续更新、数组与 Unity 对象引用保留通过");
        return CurrentContext();
    }

    [MethodImpl(MethodImplOptions.NoInlining)]
    private static WeakReference HostedStartup()
    {
        const string source = @"公开 类 启动轮次 {
    公开 整数 计数 = 0;
    公开 无 唤醒() { 计数 += 1; }
    公开 无 启用() { 计数 += 10; }
    公开 无 启动() { 计数 += 100; }
    公开 无 更新() { 计数 += 1000; }
    公开 整数 读取() => 计数;
}";
        CsayComponentModule Build(string code) =>
            CsayComponentModule.CompileAsync("启动轮次.csay", code).GetAwaiter().GetResult();
        var broken = Build(source.Replace("计数 += 1000;", "抛出 状态异常(\"候选首帧失败\");"));
        var interim = Build(source.Replace("计数 += 1000;", "计数 += 2000;"));
        var original = Build(source);
        using var script = (CsayHotBehaviour)new GameObject().AddCsay(original);
        var owner = CurrentContext();
        Check((int)Invoke(script, "读取") == 11, "挂载时唤醒和启用各一次");
        script.ReloadCsay(interim);
        Check(script.WaitForCsayAsync(new CancellationToken(true)).IsCanceled && IsCurrent(owner),
            "首次启动前取消换版未恢复原实例");
        script.ReloadCsay(interim);
        script.ReloadCsay(broken);
        FirstFrame(script);
        Check(script.IsReady && IsCurrent(owner) && script.LastError?.Contains("候选首帧失败") == true,
            "首次启动前换版失败后丢失原组件：" + script.LastError);
        Check((int)Invoke(script, "读取") == 111, "回退后原组件需要补发一次启动，不能重复唤醒或启用");
        script.Callback("Update")();
        Check((int)Invoke(script, "读取") == 1111, "回退后旧组件没有继续运行");
        script.enabled = false;
        script.ReloadCsay(broken);
        script.enabled = true;
        script.Callback("Update")();
        Check(IsCurrent(owner) && (int)Invoke(script, "读取") == 1121,
            "禁用期间换版回退后应补发一次启用，不能再次启动");
        Console.WriteLine("首次启动前取消、连续换版、首帧异常恢复原实例、启用和启动次数通过");
        return owner;
    }

    [MethodImpl(MethodImplOptions.NoInlining)]
    private static WeakReference HostedSwap()
    {
        const string source = @"公开 类 轮次 {
    公开 整数 计数 = 3;
    公开 整数 读取() { 返回 计数; }
    公开 无 更新() { 计数 += 1; }
}";
        string Edit(string body) => source.Replace("公开 无 更新() { 计数 += 1; }", body);
        CsayComponentModule Module(string body) =>
            CsayComponentModule.CompileAsync("轮次.csay", Edit(body)).GetAwaiter().GetResult();
        using var script = (CsayHotBehaviour)new GameObject().AddCsayAsync("轮次.csay", source).GetAwaiter().GetResult();
        FirstFrame(script);
        var before = CurrentContext();
        var update = script.Callback("Update");
        var late = script.Callback("LateUpdate");
        var startup = script.gameObject.AddCsay(Module("公开 无 启动() { 抛出 状态异常(\"普通挂载失败\"); }"));
        try
        {
            MainThread.Run(() => startup.WaitForCsayAsync(), startup.Callback("Start"));
            throw new Exception("普通组件首次启动失败仍报告成功");
        }
        catch (InvalidOperationException ex) when (ex.Message.Contains("普通挂载失败")) { }
        Check(script.gameObject.Components.Single() == script && IsCurrent(before), "首次失败残留空的动态宿主");
        var pending = Module("公开 无 更新() { 计数 += 10; } 公开 无 晚更新() { 计数 += 100; }");
        int frame = 0;
        MainThread.Run(() =>
        {
            var wait = script.ReloadCsay(pending).WaitForCsayAsync();
            Check(!wait.IsCompleted, "普通组件等待首帧时提前报告成功");
            return wait;
        }, () =>
        {
            if (++frame == 1) update();
            else if (frame == 2) late();
        });
        Check(frame >= 2 && (int)Invoke(script, "读取") == 114, "确认前未等待全部帧消息");
        CheckUnloaded(before);
        var good = CurrentContext();
        var broken = Edit("公开 无 更新() { 计数 += 1; 抛出 状态异常(\"首帧回退\"); }");
        try
        {
            MainThread.Run(() => script.ReloadCsayAsync(broken), update);
            throw new Exception("普通组件首帧失败仍报告成功");
        }
        catch (InvalidOperationException ex) when (ex.Message.Contains("首帧回退")) { }
        Check(IsCurrent(good) && (int)Invoke(script, "读取") >= 114, "没有恢复普通组件");
        var pure = Module("");
        script.ReloadCsay(pure);
        update();
        CheckUnloaded(good);
        Check(script.WaitForCsayAsync().IsCompletedSuccessfully, "没有帧方法的普通组件应能确认");
        var stable = CurrentContext();
        script.ReloadCsay(pending);
        try
        {
            script.WaitForCsayAsync(new CancellationToken(true)).GetAwaiter().GetResult();
            throw new Exception("普通组件未响应换版取消");
        }
        catch (OperationCanceledException) { }
        Check(IsCurrent(stable), "取消时没有恢复已确认的普通组件");
        File.WriteAllBytes(script.ModulePath, pending.Bytes);
        Time.realtimeSinceStartupAsDouble += 10;
        update();
        Check(IsCurrent(stable), "磁盘轮询重新激活了已取消的版本");
        script.ReloadCsay(pending);
        script.enabled = false;
        Check(script.WaitForCsayAsync().IsCompletedSuccessfully, "禁用对象不应阻塞等待");
        script.enabled = true;
        update();
        late();
        CheckUnloaded(stable);
        var staleSource = Edit("公开 无 更新() { 计数 = -1; }");
        MainThread.Run(async () =>
        {
            var stale = script.ReloadCsayAsync(staleSource);
            script.ReloadCsay(pending);
            try { await stale; throw new Exception("较早的编译覆盖了手动选择的普通组件"); }
            catch (OperationCanceledException) { }
            return script;
        }, () => { Time.realtimeSinceStartupAsDouble++; update(); late(); });
        Time.realtimeSinceStartupAsDouble++;
        update();
        Check((int)Invoke(script, "读取") > 0, "磁盘轮询恢复了被手动换版取代的旧请求");
        MainThread.Run(async () =>
        {
            var old = script.CompileSourceAsync(staleSource.Replace("-1", "-2"));
            script.ReloadCsay(pending);
            var rejected = await old;
            Check(!rejected.Success && rejected.Output.Contains("更新的换版请求"), "旧编译请求未被取代");
            return script;
        }, () => { Time.realtimeSinceStartupAsDouble++; update(); late(); });
        Time.realtimeSinceStartupAsDouble++;
        update();
        Check((int)Invoke(script, "读取") > 0, "磁盘轮询恢复了被取代的 CompileSourceAsync 结果");
        File.WriteAllBytes(script.ModulePath, pure.Bytes);
        var unchanged = (int)Invoke(script, "读取");
        Time.realtimeSinceStartupAsDouble++;
        update();
        Check((int)Invoke(script, "读取") == unchanged, "手动切换后没有继续监听后续的磁盘更新");
        var dormant = new GameObject { activeSelf = false };
        using (var other = (CsayHotBehaviour)dormant.AddCsay(pure))
        {
            Check(other.ReloadCsay(pending).WaitForCsayAsync().IsCompletedSuccessfully && !other.IsReady,
                "未激活的普通组件不能提前唤醒");
            dormant.SetActive(true);
            FirstFrame(other);
            other.Callback("LateUpdate")();
            Check((int)Invoke(other, "读取") == 113, "未激活组件首次打开时没有使用最新版本");
            var next = Edit("公开 无 更新() { 计数 = 2048; }");
            MainThread.Run(async () =>
            {
                var batch = await Task.WhenAll(script.ReloadCsayAsync(next), other.ReloadCsayAsync(next));
                Check(batch[0] == script && batch[1] == other, "普通组件换版更换了宿主");
                return script;
            }, () => { update(); other.Callback("Update")(); });
            Check((int)Invoke(script, "读取") == 2048 && (int)Invoke(other, "读取") == 2048,
                "同一份源码并发换版没有等待两个普通组件的首帧");
        }
        Console.WriteLine("普通组件共享编译、首帧确认、失败回退、取消、禁用和无帧方法确认通过");
        return CurrentContext();
    }

    [MethodImpl(MethodImplOptions.NoInlining)]
    private static WeakReference SharedCompile()
    {
        const string source = "公开 类 同步 : MonoBehaviour { 公开 整数 次数 = 0; 更新() { 次数 += 1; } }";
        using var a = new CancellationTokenSource();
        using var b = new CancellationTokenSource();
        using var c = new CancellationTokenSource();
        using var first = MainThread.Run(async () =>
        {
            var one = new GameObject().AddCsayAsync("同步.csay", source, a.Token);
            var two = new GameObject().AddCsayAsync("同步.csay", source, b.Token);
            var three = new GameObject().AddCsayAsync("同步.csay", source, c.Token);
            c.Cancel();
            try { await three; throw new Exception("取消后仍然挂载"); }
            catch (OperationCanceledException) { }
            var pair = await Task.WhenAll(one, two);
            using var other = pair[1];
            Check(pair[0].GetType() == other.GetType(), "同一份源码没有共享编译结果和动态类型");
            var more = await Task.WhenAll(Enumerable.Range(0, 8).Select(_ => new GameObject().AddCsayAsync("同步.csay")));
            foreach (var late in more)
            {
                Check(pair[0].GetType() == late.GetType(), "顺序挂载重新加载了相同的 DLL");
                late.Dispose();
            }
            var original = await CsayComponentModule.CompileAsync("同步.csay");
            var stale = pair[0].ReloadCsayAsync(source.Replace("+= 1", "+= 3"));
            Check(pair[0].ReloadCsay(original) == pair[0], "显式切回原模块失败");
            try { await stale; throw new Exception("较早的编译覆盖了已指定的版本"); }
            catch (OperationCanceledException) { }
            var latest = CsayComponentModule.Load(original.ModulePath);
            Check(latest != original && latest.Bytes.Length == original.Bytes.Length && pair[0].CurrentCsay() == pair[0],
                "同路径等长异版模块混用");
            var asset = new TextAsset { name = "同步.csaycomponent.dll", bytes = original.Bytes };
            Check(CsayComponentModule.Load(asset) == original, "相同资源和磁盘模块未共享");
            var changedAsset = new TextAsset { name = asset.name, bytes = latest.Bytes };
            Check(CsayComponentModule.Load(changedAsset) != original, "同名 TextAsset 错用了先前的版本");
            var stamp = File.GetLastWriteTimeUtc(original.ModulePath);
            File.WriteAllBytes(original.ModulePath, original.Bytes);
            File.SetLastWriteTimeUtc(original.ModulePath, stamp);
            Check(CsayComponentModule.Load(original.ModulePath) == original, "没有按完整 DLL 内容复用旧版本");
            FirstFrame(pair[0]);
            Check(Count(pair[0]) == 1 && Count(other) == 0, "共享编译时实例状态互相干扰");
            return pair[0];
        }, () => { });
        Console.WriteLine("同一源码并发挂载、独立取消和共享动态类型通过");
        return CurrentContext();
    }

    [MethodImpl(MethodImplOptions.NoInlining)]
    private static WeakReference PassText(CsayHotModule module, int divisor)
    {
        var text = new string('甲', 16384);
        var ok = module.TryInvoke("检查备注", out var value, out var error, text, divisor);
        Check(divisor == 0 ? !ok && error.Contains("备注长度") : ok && (int)value == 1, error);
        return new WeakReference(text);
    }

    private static void Bytecode()
    {
        var entry = Path.GetFullPath("计价.csay");
        var path = Path.ChangeExtension(entry, ".csaybc.json");
        string Compile(string source)
        {
            var built = CsayPlayerCompiler.CompileSourceAsync(entry, source, path).GetAwaiter().GetResult();
            Check(built.Success, built.Output);
            return File.ReadAllText(path);
        }
        const string source = @"私有 整数 单笔(整数 价, 整数 数) { 返回 价 * 数; }
公开 整数 计价(整数 价, 整数 数) {
    整数 总和 = 0;
    循环 (整数 i = 1; i <= 数; i++) { 总和 += 单笔(价, i); }
    返回 总和;
}
公开 整数 递归(整数 n) {
    若 (n <= 0) 返回 0;
    返回 n + 递归(n - 1);
}
私有 整数 备注长度(文本 数据, 整数 除数) { 若 (数据 == """") 返回 0; 返回 1 / 除数; }
公开 整数 检查备注(文本 数据, 整数 除数) { 返回 备注长度(数据, 除数); }
公开 文本 标签(文本 名, 真假 上架, 整数 价) { 返回 ""{名}/{上架}/{价}""; }
公开 浮点数 单精度(浮点数 甲, 整数 乙) { 返回 -甲 + 乙; }
公开 长小数 双精度(长小数 甲, 浮点数 乙) { 返回 甲 / 乙; }
公开 真假 通过(整数 价, 真假 检查) { 返回 !检查 || (价 != 0 && 8 % 价 == 0); }
公开 无 空操作() { }
公开 无 执行() { 空操作(); }
公开 整数 分批(整数 末) {
    整数 累计 = 0;
    整数 起 = 0;
    遍历 (末 在 (起++..末 + 起)) {
        若 (末 == 1) 跳过;
        若 (末 > 3) 跳出;
        累计 += 末;
        末 = 10;
    }
    做 {
        起++;
        若 (起 < 3) 跳过;
        累计 += 起;
    } 只要 (起 < 3);
    返回 累计 + 末;
}
公开 整数 步进() {
    整数 n = 1;
    整数 甲 = n++;
    整数 乙 = ++n;
    整数 丙 = (n += 5);
    返回 甲 * 100 + 乙 * 10 + 丙;
}
公开 整数 增减(整数 数, 真假 加) {
    若 (加) 数 += 2;
    否则 数 -= 2;
    返回 数;
}
公开 整数 选价(真假 优惠, 整数 原价, 整数 折后, 整数 运费) {
    返回 (优惠 ? 折后 : 原价) + 运费;
}
公开 真假 核价(整数 甲, 整数 乙) {
    返回 甲 >= 乙 && 乙 < 甲 && 甲 > 乙 && 乙 <= 甲 && 甲 != 乙 && 乙 == 2;
}";
        var module = new CsayHotModule();
        var json = Compile(source);
        Check(module.TryReload(json, out var error), error);
        Check(!module.TryReload(json.Replace("\"op\":\"load\"", "\"op\":\"unknown\""), out error) &&
            error.Contains("无效指令"), "错误指令覆盖了正常模块");
        Check(!module.TryReload(json.Replace("\"op\":\"binary\"", "\"op\":\"dup\""), out error) &&
            error.Contains("指令流程"), "无效栈深未拒绝");
        Check((int)module.Invoke("分批", 2) == 7 && (int)module.Invoke("分批", -1) == 2 &&
            (int)module.Invoke("分批", 1000000) == 1000008, "范围、变量遮蔽或做循环的跳转不符");
        Check((int)module.Invoke("步进") == 138, "赋值或自增返回值丢失");
        Check((int)module.Invoke("增减", int.MaxValue, true) == int.MinValue + 1 &&
            (int)module.Invoke("增减", int.MinValue, false) == int.MaxValue - 1, "整数加减写回时没有按 32 位截断");
        Check((int)module.Invoke("选价", true, 35, 22, 4) == 26 &&
            (int)module.Invoke("选价", false, 35, 22, 4) == 39, "跳转到第二个操作数时结果错误");
        Check((bool)module.Invoke("核价", 3, 2) && !(bool)module.Invoke("核价", 2, 2), "比较或短路错误");
        Check((int)module.Invoke("递归", 10) == 55, "递归的局部变量串值");
        Check(!module.TryInvoke("递归", out _, out error, 100) && error.Contains("层级"), error);
        Check(!module.TryInvoke("计价", out _, out error, 1, 100000) && error.Contains("指令上限"), error);
        Check(!module.TryInvoke("计价", out _, out error, 1.0, 3) && error.Contains("参数"), error);
        Check((string)module.Invoke("标签", "茶", true, 5) == "茶/真/5", "文本插值");
        Check((float)module.Invoke("单精度", 1.25f, 5) == 3.75f &&
            (double)module.Invoke("双精度", 1.0, 3f) == 1.0 / 3, "浮点类型或精度");
        Check((bool)module.Invoke("通过", 0, false) && !(bool)module.Invoke("通过", 0, true) &&
            (bool)module.Invoke("通过", 4, true) && module.Invoke("执行") == null, "短路或空返回");
        var references = new[] { PassText(module, 1), PassText(module, 0) };
        GC.Collect();
        Check(references.All(r => !r.IsAlive), "执行结束后仍持有外部文本");
        var args = new object[] { 3, 1000 };
        var times = new double[7];
        var sizes = new long[times.Length];
        for (var round = -2; round < times.Length; round++)
        {
            long before = GC.GetAllocatedBytesForCurrentThread();
            long start = Stopwatch.GetTimestamp();
            for (var i = 0; i < 100; i++)
                Check((int)module.Invoke("计价", args) == 1501500, "批次计价结果");
            double elapsed = Stopwatch.GetElapsedTime(start).TotalMilliseconds;
            long allocated = GC.GetAllocatedBytesForCurrentThread() - before;
            if (round >= 0) { times[round] = elapsed; sizes[round] = allocated; }
        }
        Array.Sort(times);
        Array.Sort(sizes);
        Console.WriteLine($"字节码 100 × 1000 笔计价，中位数 {times[3]:F3} ms，分配 {sizes[3]} B");
        Check(sizes[3] <= 100 * 32, "计价循环内部有临时分配");
        var bad = Compile(source.Replace("价 * 数", "价 / (数 - 数)"));
        Check(module.TryReload(bad, out error), error);
        string rollback = null;
        module.RolledBack += message => rollback = message;
        Check((int)module.Invoke("计价", 3, 2) == 9 && rollback.Contains("计价.csay:1:") && rollback.Contains("单笔") &&
            module.SuccessfulModule == json, "异常回退后旧版未重新执行");
        // 回放旧编译器的独立赋值和后缀自增仍会留下一个待 pop 的值。
        const string legacy = @"{""version"":1,""functions"":[{""name"":""次日"",""file"":""旧.csay"",
            ""exported"":true,""parameters"":[1],""returns"":1,""locals"":1,""code"":[
            {""op"":""load"",""arg"":0,""line"":1,""col"":1},{""op"":""dup"",""line"":1,""col"":1},
            {""op"":""literal"",""arg"":1,""text"":""1"",""line"":1,""col"":1},
            {""op"":""binary"",""arg"":1,""text"":""+"",""line"":1,""col"":1},
            {""op"":""store"",""arg"":0,""line"":1,""col"":1},{""op"":""pop"",""line"":1,""col"":1},
            {""op"":""load"",""arg"":0,""line"":1,""col"":1},{""op"":""return"",""line"":1,""col"":1}]}]}";
        var old = new CsayHotModule();
        Check(old.TryReload(legacy, out error) && (int)old.Invoke("次日", 12) == 13, error);
        Console.WriteLine("字节码递归、混合类型、指令上限、文本释放、调用失败与换版回退通过");
    }

    [MethodImpl(MethodImplOptions.NoInlining)]
    private static WeakReference ReadText(CsayHotModule vm)
    {
        var value = new string('甲', 16384);
        Check((int)vm.Invoke("字数", value) == value.Length, "长文本码点数不符");
        Check((string)vm.Invoke("取字", value, 11) == "甲", "返回的文本切片错误");
        Check(!vm.TryInvoke("去分隔", out _, out var error, value) && error.Contains("指令上限"), error);
        return new WeakReference(value);
    }

    private static void MeasureRule(CsayHotModule vm, CsayHotAssembly dll, string name, object expected, params object[] args)
    {
        Check(dll.TryInvoke(name, out var reference, out var error, args) && Equals(reference, expected), error);
        var times = new double[9];
        var sizes = new long[times.Length];
        for (int i = -3; i < times.Length; i++)
        {
            long before = GC.GetAllocatedBytesForCurrentThread();
            long start = Stopwatch.GetTimestamp();
            var result = vm.Invoke(name, args);
            long ticks = Stopwatch.GetTimestamp() - start;
            long bytes = GC.GetAllocatedBytesForCurrentThread() - before;
            Check(Equals(result, expected), name + " 结果与 DLL 不同");
            if (i < 0) continue;
            times[i] = ticks * 1000.0 / Stopwatch.Frequency;
            sizes[i] = bytes;
        }
        Array.Sort(times);
        Array.Sort(sizes);
        var scale = expected is string text ? text.Length : (int)args[1];
        Console.WriteLine($"字节码 {name}，规模 {scale}，中位数 {times[4]:F3} ms，分配 {sizes[4]} B");
        Check(sizes[4] < (expected is string ? 16L * scale : 128L), name + " 的分配量异常");
    }

    private static void MeasureTiers(CsayHotAssembly dll, int[] expected)
    {
        var inputs = Enumerable.Range(-401, expected.Length).Select(n => new object[] { n }).ToArray();
        var times = new double[21];
        var sizes = new long[times.Length];
        for (int round = -5; round < times.Length; round++)
        {
            long before = GC.GetAllocatedBytesForCurrentThread();
            long start = Stopwatch.GetTimestamp();
            for (int i = 0; i < inputs.Length; i++)
            {
                int j = i * 317 % inputs.Length;
                Check(dll.TryInvoke("分段累计", out var value, out var error, inputs[j]), error);
                Check((int)value == expected[j], "分档结果变化");
            }
            long ticks = Stopwatch.GetTimestamp() - start;
            if (round < 0) continue;
            times[round] = ticks * 1000.0 / Stopwatch.Frequency;
            sizes[round] = GC.GetAllocatedBytesForCurrentThread() - before;
        }
        Array.Sort(times);
        Array.Sort(sizes);
        Console.WriteLine($"DLL 800 个分档，{inputs.Length} 次调用中位数 {times[10]:F4} ms，P95 {times[19]:F4} ms，每次分配 {sizes[10] / inputs.Length} B");
    }

    private static void MeasureDispatch(CsayHotModule vm)
    {
        string[] rules = { "逐项匹配", "按范围", "提前报价" };
        var inputs = Enumerable.Range(0, 800).Select(i => new object[] { 2 * i + 1 }).ToArray();
        var times = rules.Select(_ => new double[21]).ToArray();
        var sizes = rules.Select(_ => new long[21]).ToArray();
        const int batches = 5;
        for (int round = -5; round < 21; round++)
        for (int order = 0; order < rules.Length; order++)
        {
            int index = (order + round + 5) % rules.Length;
            string rule = rules[index];
            long before = GC.GetAllocatedBytesForCurrentThread();
            long start = Stopwatch.GetTimestamp();
            for (int batch = 0; batch < batches; batch++)
            for (int i = 0; i < inputs.Length; i++)
            {
                int j = i * 317 % inputs.Length;
                Check((int)vm.Invoke(rule, inputs[j]) == (2 * j + 1) * (1000 + j), "分档取值错误");
            }
            if (round >= 0)
            {
                times[index][round] = (Stopwatch.GetTimestamp() - start) * 1000.0 / Stopwatch.Frequency / batches;
                sizes[index][round] = (GC.GetAllocatedBytesForCurrentThread() - before) / batches;
            }
        }
        for (int i = 0; i < rules.Length; i++)
        {
            Array.Sort(times[i]);
            Array.Sort(sizes[i]);
            Console.WriteLine($"字节码 {rules[i]}，800 次调用中位数 {times[i][10]:F4} ms，P95 {times[i][19]:F4} ms，每次分配 {sizes[i][10] / inputs.Length} B");
        }
    }

    [MethodImpl(MethodImplOptions.NoInlining)]
    private static WeakReference RuleCalls(bool bench)
    {
        var source = File.ReadAllText(Path.Combine("Host", "分档计价.csay")) + CsayPlayer验证探针.LabelRule;
        var entry = Path.GetFullPath(Path.Combine("Host", "计价与标签.csay"));
        string Compile(string extension)
        {
            var path = Path.ChangeExtension(entry, extension);
            var result = CsayPlayerCompiler.CompileSourceAsync(entry, source, path).GetAwaiter().GetResult();
            Check(result.Success, result.Output);
            return path;
        }
        var vm = new CsayHotModule();
        using var dll = new CsayHotAssembly();
        var json = File.ReadAllText(Compile(".csaybc.json"));
        Check(vm.TryReload(json, out var error), error);
        var input = ReadText(vm);
        Check(!vm.TryReload(json.Replace("\"version\":2", "\"version\":1"), out error) &&
            error.Contains("无效指令") && vm.SuccessfulModule == json, "格式 1 应拒绝新指令并保留已加载模块");
        GC.Collect();
        Check(!input.IsAlive, "码点游标在调用结束后仍持有输入文本");
        source += CsayPlayer验证探针.OrderRule + File.ReadAllText(Path.Combine("Host", "订单编号.csay"));
        source += @"
整数 线性(整数 数, 整数 费用) { 返回 数 * 7 - 费用 * 2; }
整数 二次计费(整数 数) { 返回 线性(数, 数) + 17; }
公开 整数 动态计费(整数 件, 整数 运) {
    整数 合 = 线性(运, 件);
    合 += 二次计费(件);
    合 *= 3;
    运 = 合 - 运;
    返回 运 + 件;
}
长整数 长差(长整数 甲, 长整数 乙) { 返回 甲 * 9223372036854775807 - 乙; }
公开 长整数 调整长差(长整数 数) { 返回 长差(数, 数) + 1; }
无符号长整数 扩号(无符号长整数 号) { 返回 号 * 18446744073709551615 + 2; }
公开 无符号长整数 再扩号(无符号长整数 号) { 返回 扩号(扩号(号)) + 号; }
整数 忽略(整数 项) { 返回 9; }
公开 整数 保留求值(整数 号) { 返回 忽略(号++) + 号; }
公开 整数 保留异常(整数 号) { 返回 忽略(10 / 号); }
公开 整数 变量相乘(整数 数, 整数 价) { 返回 二次计费(数) * 价; }
公开 整数 递减(整数 数) { 若 (数 <= 0) 返回 0; 返回 递减(数 - 1) + 1; }
公开 整数 边界(整数 值) { 整数 积 = 值 * 1073741824; 返回 积 + 积; }
整数 票价(整数 人数) { 若 (人数 < 5) 返回 人数 * 11; 返回 人数 * 9; }
整数 服务费(整数 件) { 若 (件 < 5) { 返回 3; } 否则 { 返回 0; } }
整数 返现(整数 件) { 若 (件 < 8) 返回 0; 返回 3; }
公开 整数 同档(整数 数) { 返回 票价(数) + 服务费(数); }
公开 整数 异档(整数 数) { 返回 票价(数) - 返现(数); }
公开 整数 中间价(整数 数) {
    整数 总 = 票价(数) + 返现(数);
    整数 原价 = 总;
    总 += 服务费(数);
    总 -= 票价(数);
    返回 原价 * 2 + 总;
}
公开 整数 不同实参(整数 甲, 整数 乙) { 返回 票价(甲) + 服务费(乙); }
公开 整数 调整实参(整数 甲) { 返回 票价(甲 + 2) + 服务费(甲); }
整数 负档(整数 数) { 若 (数 <= -3) 返回 -数; 返回 数 * -2; }
公开 整数 固定档(整数 数) { 返回 负档(数) + 负档(-3) + 负档(-2) + 票价(5); }
整数 校验(整数 值) { 若 (值 < 5) 返回 20 / 值; 返回 值; }
公开 整数 保留分支异常(整数 数) { 返回 校验(数) + 票价(数); }
无符号长整数 末档(无符号长整数 号码) {
    若 (号码 >= 18446744073709551614) 返回 号码 + 2;
    返回 号码;
}
公开 无符号长整数 新号(无符号长整数 编号) { 返回 末档(编号) + 1; }
公开 整数 求值(整数 参数) { 整数 总分 = 0;
";
        source += string.Concat(Enumerable.Range(0, 800).Select(i => $"总分 += 计算{i}(参数);\n"));
        source += "返回 总分; }\n";
        source += string.Concat(Enumerable.Range(0, 800).Select(i => $"整数 计算{i}(整数 参数) {{ 返回 参数 * {1000 + i}; }}\n"));
        var ops = new[] { "<", "<=", ">", ">=", "==", "!=" };
        var clauses = string.Concat(Enumerable.Range(0, 800).Select(i =>
            $"情况 {2 * i}..{2 * i + 1}: 返回 件 * {1000 + i};\n"));
        source += "公开 整数 按范围(整数 件) { 选择 (件) {\n" + clauses + "默认: 返回 0; } }\n";
        source += "公开 整数 多笔(整数 件, 整数 次数) { 整数 总 = 0; 只要 (次数 > 0) { 总 += 按范围(件); 次数--; } 返回 总; }\n";
        source += "公开 长整数 跨零区间(长整数 号) { 选择 (号) {\n";
        source += string.Concat(Enumerable.Range(-6, 12).Select(i =>
            $"情况 {i * 3000000000L}..{(i + 1) * 3000000000L - 1}: 返回 号 + {i + 7};\n")) + "默认: 返回 号; } }\n";
        // 对照组沿用顺序比较。所有采样值均命中相同的分支，不经过默认路径。
        if (bench) source += "公开 整数 逐项匹配(整数 件) { 选择 (件) {\n" + clauses + "默认: 跳出; } 返回 0; }\n";
        source += "公开 整数 提前报价(整数 件) { 若 (件 < 0) 返回 0;\n";
        source += string.Concat(Enumerable.Range(0, 800).Select(i =>
            $"若 (件 <= {2 * i + 1}) 返回 件 * {1000 + i};\n")) + "返回 0; }\n";
        source += "公开 无符号长整数 最后一批(无符号长整数 号) { 选择 (号) {\n";
        source += string.Concat(Enumerable.Range(0, 12).Select(i =>
            $"情况 {ulong.MaxValue - (ulong)i}: 返回 号 + {i + 1};\n")) + "默认: 返回 号; } }\n";
        source += "公开 整数 分段累计(整数 件) { 整数 总 = 0;\n";
        source += string.Concat(Enumerable.Range(0, 800).Select(i => $"总 += 费率{i}(件);\n"));
        source += "返回 总; }\n";
        source += string.Concat(Enumerable.Range(0, 800).Select(i =>
            $"整数 费率{i}(整数 件) {{ 若 (件 {ops[i % 6]} {i - 400}) 返回 件 * {i + 1} + {i}; 返回 件 - {i}; }}\n"));
        var levels = Enumerable.Range(0, 10).Select(i => (i * 2 - 9) * 1000000000000000000L).ToArray();
        source += "公开 长整数 跨零档(长整数 号) { 长整数 总 = 0;\n";
        source += string.Concat(levels.Select((t, i) => $"总 += 阶{i}(号);\n"));
        source += "返回 总; }\n";
        source += string.Concat(levels.Select((t, i) =>
            $"长整数 阶{i}(长整数 号) {{ 若 (号 >= {t}) 返回 1; 返回 0; }}\n"));
        foreach (var (label, type, limit) in new[] {
            ("长档", "长整数", (ulong)long.MaxValue), ("大档", "无符号长整数", ulong.MaxValue) })
        {
            source += $"公开 {type} {label}({type} 号) {{ {type} 总 = 0;\n";
            source += string.Concat(Enumerable.Range(0, 12).Select(i => $"总 += {label}{i}(号);\n"));
            source += "返回 总; }\n";
            source += string.Concat(Enumerable.Range(0, 12).Select(i =>
                $"{type} {label}{i}({type} 号) {{ 若 (号 == {limit - (ulong)i}) 返回 号 * 3 + {i}; 返回 号; }}\n"));
        }
        var wide = File.ReadAllText(Compile(".csaybc.json"));
        Check(wide.Contains("\"version\":3") && vm.TryReload(wide, out error), error);
        Check(dll.TryReload(File.ReadAllBytes(Compile(".csayhot.dll")), false, out error), error);
        var parameters = new[] { CsayHotType.ULong, CsayHotType.Int };
        vm.Require("续号", CsayHotType.ULong, parameters);
        dll.Require("续号", CsayHotType.ULong, parameters);
        void Compare(string name, object expected, params object[] args)
        {
            Check(vm.TryInvoke(name, out var a, out var why, args), why);
            Check(dll.TryInvoke(name, out var b, out why, args), why);
            if (!Equals(expected, a) || !Equals(expected, b))
                throw new InvalidOperationException($"{name} 应返回 {expected}，字节码 {a}，DLL {b}");
        }
        Compare("嵌套计价", 32221, 1);
        for (int n = -1; n <= 1600; n++)
        {
            int price = n < 0 || n >= 1600 ? 0 : n * (1000 + n / 2);
            Compare("按范围", price, n);
            Compare("提前报价", price, n);
        }
        for (int n = -2; n <= 20; n++)
        {
            Compare("优先计价", (n >= 0 && n < 4) || n == 12 ? n * 3 :
                n <= 5 ? n + 20 : n < 8 ? 30 : n < 10 ? 40 : n == 15 ? 60 : n <= 18 ? 50 : 70, n);
            Compare("分区", n < 0 ? -5 : n < 2 ? 90 : n == 3 || n == 7 ? 30 : n <= 6 ? 12 : n + 1, n);
            Compare("尾价", n == 1 ? 10 : n >= 3 && n <= 5 ? 15 : n, n);
        }
        Compare("分区", int.MinValue, int.MaxValue);
        Compare("多笔", 1000000, 1, 1000);
        Check(!vm.TryInvoke("多笔", out _, out error, 1, 3000) && error.Contains("指令上限"), "按区间跳转后仍要计算原路径的指令数");
        foreach (long n in Enumerable.Range(-6, 13).SelectMany(i => new[] { 3000000000L * i - 1, 3000000000L * i })
            .Concat(new[] { long.MinValue, long.MaxValue }))
            Compare("跨零区间", n < -18000000000L || n >= 18000000000L ? n : n + 1 + (n + 18000000000L) / 3000000000L, n);
        for (ulong i = 0; i <= 12; i++)
            Compare("最后一批", i < 12 ? 0UL : ulong.MaxValue - i, ulong.MaxValue - i);
        if (bench) MeasureDispatch(vm);
        Console.WriteLine("连续提前返回、重叠条件、共用标签和 800 个闭区间通过");
        foreach (int x in new[] { int.MinValue, -19, 0, 1, int.MaxValue })
        {
            Compare("动态计费", unchecked(((7 * 11 - x * 2) + (5 * x + 17)) * 3 - 11 + x), x, 11);
            Compare("求值", unchecked(x * 1119600), x);
            Compare("边界", unchecked(x * int.MinValue), x);
            Compare("固定档", unchecked((x <= -3 ? -x : x * -2) + 52), x);
            Compare("保留求值", unchecked(x + 10), x);
            Compare("变量相乘", unchecked((5 * x + 17) * 11), x, 11);
        }
        Compare("递减", 7, 7);
        foreach (int n in new[] { -1, 0, 3, 4, 5, 7, 8, 9 })
        {
            int ticket = n * (n < 5 ? 11 : 9);
            Compare("同档", ticket + (n < 5 ? 3 : 0), n);
            Compare("异档", ticket - (n < 8 ? 0 : 3), n);
            Compare("中间价", 2 * ticket + 3 * (n < 8 ? 0 : 3) + (n < 5 ? 3 : 0), n);
            Compare("不同实参", ticket + (10 - n < 5 ? 3 : 0), n, 10 - n);
            Compare("调整实参", (n + 2) * (n + 2 < 5 ? 11 : 9) + (n < 5 ? 3 : 0), n);
        }
        var tierResults = new int[802];
        foreach (int n in Enumerable.Range(-401, tierResults.Length).Concat(new[] { int.MinValue, int.MaxValue }))
        {
            int expected = 0;
            for (int i = 0; i < 800; i++)
            {
                int t = i - 400;
                bool hit = (i % 6) switch { 0 => n < t, 1 => n <= t, 2 => n > t, 3 => n >= t, 4 => n == t, _ => n != t };
                expected = unchecked(expected + (hit ? n * (i + 1) + i : n - i));
            }
            Compare("分段累计", expected, n);
            if (n >= -401 && n <= 400) tierResults[n + 401] = expected;
        }
        if (bench) MeasureTiers(dll, tierResults);
        foreach (var n in levels.SelectMany(t => new[] { t - 1, t, t + 1 }).Concat(new[] { long.MinValue, long.MaxValue }))
            Compare("跨零档", levels.LongCount(t => t <= n), n);
        for (int i = 0; i <= 12; i++)
        {
            long signed = long.MaxValue - i;
            ulong unsigned = ulong.MaxValue - (ulong)i;
            Compare("长档", unchecked(i < 12 ? signed * 14 + i : signed * 12), signed);
            Compare("大档", unchecked(i < 12 ? unsigned * 14 + (ulong)i : unsigned * 12), unsigned);
        }
        Compare("长档", 0L, long.MinValue);
        Compare("大档", 0UL, 0UL);
        Console.WriteLine("800 个分档的六种比较、中间值快照、64 位边界在字节码和 DLL 中一致");
        Compare("新号", ulong.MaxValue - 1, ulong.MaxValue - 2);
        Compare("新号", 1UL, ulong.MaxValue - 1);
        Compare("新号", 2UL, ulong.MaxValue);
        var guardLine = source[..source.IndexOf("整数 校验(整数 值)", StringComparison.Ordinal)].Count(ch => ch == '\n') + 1;
        Check(!vm.TryInvoke("保留分支异常", out _, out error, 0) && error.Contains("校验") &&
            error.Contains($"计价与标签.csay:{guardLine}:"), error);
        Check(!dll.TryInvoke("保留分支异常", out _, out error, new object[] { 0 }) &&
            error.Split('\n').Any(row => row.Contains("校验(") && row.Contains("计价与标签.csay:") &&
                row.TrimEnd().EndsWith(" " + guardLine)), error);
        Compare("保留分支异常", 50, 5);
        Compare("调整长差", unchecked(long.MaxValue * (long.MaxValue - 1) + 1), long.MaxValue);
        Compare("再扩号", ulong.MaxValue - 1, ulong.MaxValue);
        Check(!vm.TryInvoke("保留异常", out _, out error, 0) && error.Contains("保留异常"), error);
        Check(!dll.TryInvoke("保留异常", out _, out error, new object[] { 0 }) && error.Contains("保留异常"), error);
        Compare("保留异常", 9, 1);
        Compare("续号", 0UL, ulong.MaxValue, 1);
        Check(!vm.TryReload(wide.Replace("\"version\":3", "\"version\":2"), out error) &&
            vm.SuccessfulModule == wide, "格式 2 不能包含长整数");
        Check(!vm.TryReload(json, out error) && vm.SuccessfulModule == wide, "不能丢失已登记的大编号入口");
        Compare("续号", 9007199254740993UL, 9007199254740992UL, 1);
        Check(!vm.TryInvoke("续号", out _, out error, 0UL, 7000) && error.Contains("指令上限"), error);
        Compare("下一单", 9007199254740993UL, 9007199254740992UL, -1L);
        Compare("下一单", 0UL, ulong.MaxValue, -1L);
        Compare("编号分档", 0, 9007199254740992UL);
        Compare("编号分档", 1, 9007199254740993UL);
        Compare("编号分档", 2, ulong.MaxValue - 1);
        Compare("编号分档", 3, ulong.MaxValue);
        Compare("核对", true, ulong.MaxValue, -1L);
        Compare("核对", false, 0UL, 0L);
        Compare("核对", true, 9223372036854775808UL, long.MaxValue);
        Compare("差额", long.MinValue + 1, 0L, false);
        Compare("差额", -9007199254740992L, 9007199254740993L, true);
        Compare("读订单", "18446744073709551615/9223372036854775807/5", "18446744073709551615");
        Compare("重算", ulong.MaxValue - 2, -1L);
        Compare("解析", 84.0, "21");
        foreach (var bad in new[] { "缺少编号", "18446744073709551616", "-1" })
        {
            Check(!vm.TryInvoke("读订单", out _, out error, bad) && error.Contains("读订单"), error);
            Check(!dll.TryInvoke("读订单", out _, out error, new object[] { bad }) && error.Contains("读订单"), error);
        }
        Compare("读订单", "7/3/7", "0007");
        Compare("字数", 0, "");
        Compare("字数", 4, "龙🐉e\u0301");
        Compare("取字", "🐉", "龙🐉鱼", 1);
        Compare("取字", "鱼", "龙🐉鱼", 2);
        Compare("取字", "", "龙🐉鱼", 3);
        Compare("取字", "", "龙🐉鱼", -1);
        Compare("拼标签", "", "甲", 0);
        Compare("货号", "43号/真/42", 42, true);
        Compare("货号", "0号/假/-1", -1, false);
        Compare("拼标签", new string('甲', 1048576), new string('甲', 1024), 1024);
        Check(!vm.TryInvoke("拼标签", out _, out error, new string('龙', 1024), 1025) &&
            error.Contains("拼标签") && error.Contains("长度上限"), error);
        Compare("拼标签", "云云", "云", 2);
        Compare("取标签", "", "");
        Compare("取标签", "龙🐉鱼", "龙|🐉鱼!尾");
        var tail = new string('云', 512);
        Compare("标签摘要", "514/🐉/甲🐉" + tail, "甲|🐉|" + tail);
        Compare("分段字数", 130, new string('云', 127) + "\ud83d", "\udc09尾");
        Compare("分段字数", 131, new string('云', 127) + "\ud83d", "风尾");
        Compare("补足", "甲🐉甲🐉甲🐉", "甲🐉", 5);
        foreach (var n in new[] { 0, 31, 32, 126, 127, 128, 255, 4096 })
        {
            var seed = new string('龙', n);
            var prefix = seed + "云";
            Compare("分支追加", prefix + "/" + prefix + "风/" + string.Concat(Enumerable.Repeat(prefix + "🐉🐉🐉", 2)), seed);
            Compare("追加中读取", "🐉" + seed + "🐉" + seed + "🐉", seed);
        }
        Compare("倒取", "鱼🐉龙", "龙🐉鱼");
        Compare("倒取", "🐉" + new string('字', 80), new string('字', 80) + "🐉");
        if (bench)
        {
            MeasureRule(vm, dll, "续号", 5999UL, ulong.MaxValue, 6000);
            MeasureRule(vm, dll, "拼标签", string.Concat(Enumerable.Repeat("甲🐉", 6000)), "甲🐉", 6000);
            MeasureRule(vm, dll, "补足", string.Concat(Enumerable.Repeat("甲🐉", 4000)), "甲🐉", 8000);
            MeasureRule(vm, dll, "去分隔", string.Concat(Enumerable.Repeat("甲🐉", 1500)),
                string.Concat(Enumerable.Repeat("甲|🐉", 1500)));
            MeasureRule(vm, dll, "倒取", string.Concat(Enumerable.Repeat("🐉甲", 2000)),
                string.Concat(Enumerable.Repeat("甲🐉", 2000)));
        }
        Compare("补值", 131, 1);
        Compare("分组", "常规", "乙");
        Compare("分组", "其他", "丁");
        Compare("分档", -1, int.MinValue);
        Compare("分档", -1, -1);
        Compare("分档", 1, 0);
        Compare("分档", 2, 1);
        Compare("分档", 2, 1000000);
        Compare("分档", 3, 1000001);
        Compare("分档", 2, int.MaxValue);
        Compare("批次", 24);
        Compare("顺序匹配", 2, 1, 1);
        Compare("顺序匹配", 3, 2, 1);
        Compare("顺序匹配", -3, 3, 1);
        Compare("顺序匹配", 11, 10, 10);
        Compare("顺序匹配", 10, 10, 1);
        Compare("匹配名称", 1, "货品乙", "乙");
        Compare("匹配名称", 2, "乙", "乙");
        Check(!vm.TryInvoke("库内编码", out _, out error, 1) &&
            !dll.TryInvoke("库内编码", out _, out error, new object[] { 1 }), "依赖函数不能自动导出");
        Console.WriteLine("字节码与 DLL 的跨文件重载、泛型、默认值、命名参数、选择范围、64 位整数和文本码点处理一致");
        return CurrentContext();
    }

    [MethodImpl(MethodImplOptions.NoInlining)]
    private static WeakReference EditedRules()
    {
        var entry = Path.GetFullPath(Path.Combine("Host", "调整规则.csay"));
        var helper = Path.Combine(Path.GetDirectoryName(entry), "调整库.csay");
        const string source = "引 调整库;\n公开 整数 应付(整数 件数) { 返回 计价(件数); }\n公开 整数 故障(整数 值) { 返回 100 / 值; }";
        File.WriteAllText(entry, source);
        var vm = new CsayHotModule();
        using var dll = new CsayHotAssembly();
        var price = 0;
        foreach (var value in new[] { "3", "4", "缺失", "5", "6" })
        {
            var valid = int.TryParse(value, out var next);
            if (valid) price = next;
            if (price == 6) File.WriteAllText(entry, "\n" + source);
            var method = valid ? (price % 2 == 0 ? "甲价" : "乙价") : value;
            File.WriteAllText(helper, $"整数 甲价() {{ 返回 {price + price % 2}; }}\n" +
                $"整数 乙价() {{ 返回 {price + 1 - price % 2}; }}\n" +
                $"整数 计价(整数 件数) {{ 返回 件数 * {method}(); }}");
            foreach (var assembly in new[] { price % 2 == 0, price % 2 != 0 })
            {
                var path = Path.ChangeExtension(entry, assembly ? ".csayhot.dll" : ".csaybc.json");
                var old = valid ? null : File.ReadAllBytes(path);
                var result = CsayPlayerCompiler.CompileFileAsync(entry, path).GetAwaiter().GetResult();
                Check(result.Success == valid, result.Output);
                if (!valid)
                    Check(old.SequenceEqual(File.ReadAllBytes(path)) && result.Output.Contains("缺失"), result.Output);
                else if (assembly)
                    Check(dll.TryReload(File.ReadAllBytes(path), false, out var why), why);
                else
                    Check(vm.TryReload(File.ReadAllText(path), out var reason), reason);
            }
            Check(vm.TryInvoke("应付", out var a, out var error, 7), error);
            Check(dll.TryInvoke("应付", out var b, out error, new object[] { 7 }), error);
            Check(Equals(a, price * 7) && Equals(a, b), $"修改为 {value}，预期单价 {price}，字节码 {a}，DLL {b}");
            // 运行异常会切回上一版。仅在初版和末版触发，避免干扰中间的编译失败用例。
            if (price != 3 && price != 6) continue;
            var line = price == 6 ? 4 : 3;
            Check(!vm.TryInvoke("故障", out _, out error, 0) && error.StartsWith($"调整规则.csay:{line}:"), error);
            if (price == 6)
                Check(error.Contains("重试仍然失败") && error.Contains("调整规则.csay:3:"), error);
            Check(!dll.TryInvoke("故障", out _, out error, new object[] { 0 }) &&
                error.Split('\n').Any(row => row.Contains("调整规则.csay:") && row.TrimEnd().EndsWith(" " + line)), error);
        }
        Console.WriteLine("跨文件改价、失败保留旧版及两种后端的源码行号通过");
        return CurrentContext();
    }

    private static void CheckThrows<T>(Action action, string expected) where T : Exception
    {
        try { action(); }
        catch (T ex) { Check(ex.Message.Contains(expected), ex.ToString()); return; }
        throw new InvalidOperationException("应当报告" + expected);
    }

    [MethodImpl(MethodImplOptions.NoInlining)]
    private static WeakReference PassBoundText(Func<string, string> process)
    {
        var text = new string('文', 1000);
        Check(process(text) == text, "绑定文本失真");
        return new WeakReference(text);
    }

    private static void MeasureBound(CsayHotScript rules, Func<int, int, int> price)
    {
        int Dynamic(int a, int b)
        {
            Check(rules.TryInvoke("应付", out var value, out var error, a, b), error);
            return (int)value;
        }

        var calls = new Func<int, int, int>[] { Dynamic, price };
        var times = calls.Select(_ => new double[21]).ToArray();
        var sizes = calls.Select(_ => new long[21]).ToArray();
        for (int round = -5; round < 21; round++)
        for (int order = 0; order < calls.Length; order++)
        {
            int index = (order + round + 5) % calls.Length;
            var call = calls[index];
            long before = GC.GetAllocatedBytesForCurrentThread();
            long start = Stopwatch.GetTimestamp();
            for (int i = 0; i < 10000; i++)
                Check(call(i, 7) == i * 7 + 3, "绑定调用返回值错误");
            long end = Stopwatch.GetTimestamp();
            long size = GC.GetAllocatedBytesForCurrentThread() - before;
            if (round < 0) continue;
            sizes[index][round] = size;
            times[index][round] = (end - start) * 1000.0 / Stopwatch.Frequency;
        }
        for (int i = 0; i < calls.Length; i++)
        {
            Array.Sort(times[i]);
            Array.Sort(sizes[i]);
            Console.WriteLine($"{rules.Backend} {(i == 0 ? "TryInvoke" : "Bind")} 10000 次中位数 {times[i][10]:F4} ms，P95 {times[i][19]:F4} ms，分配 {sizes[i][10]} B");
        }
        Check(sizes[1][10] == 0, "强类型计价调用仍在分配内存");
    }

    [MethodImpl(MethodImplOptions.NoInlining)]
    private static (WeakReference Owner, Func<int, int, int> Price, Csay.Rules.订单接口 Api) BoundRules(CsayHotBackend backend, bool benchmark)
    {
        var go = new GameObject();
        go.SetActive(false);
        using var rules = go.AddComponent<CsayHotScript>();
        const System.Reflection.BindingFlags fields = System.Reflection.BindingFlags.Instance | System.Reflection.BindingFlags.NonPublic;
        typeof(CsayHotScript).GetField("backend", fields).SetValue(rules, backend);
        typeof(CsayHotScript).GetField("moduleName", fields).SetValue(rules, "绑定" + backend);
        go.SetActive(true);
        Check(rules.Backend == backend, "绑定后端不符");
        var price = rules.Bind<int, int, int>("应付");
        var show = rules.Bind<string, string>("名称");
        var ping = rules.BindAction("刷新");
        CheckThrows<InvalidOperationException>(() => price(1, 2), "尚未就绪");
        CheckThrows<ArgumentException>(() => rules.Bind<double>("应付"), "其他签名");
        CheckThrows<ArgumentException>(() => rules.Bind<decimal>("错误类型"), "不支持");
        rules.Callback("Start")();
        var source = File.ReadAllText(Path.Combine("Host", "绑定规则.csay"));
        var api = new Csay.Rules.订单接口(rules);
        void Load(string code)
        {
            var result = rules.CompileSourceAsync(code).GetAwaiter().GetResult();
            Check(result.Success, result.Output);
        }
        Load(source);
        Check(api.应付(件: 4, 价: 2) == 11 && api.名称("茶") == "茶" && api.固定() == 9, "生成的调用接口签名不符");
        api.刷新();
        Check(api.混合(1, 2L, 3UL, 4.5f, 5.25, true, "标签", 8) == 23.75, "长参数表类型或顺序不符");
        CheckUnloaded(PassBoundText(text => api.拼接(text, 1, 2, 3, "尾")), "长参数表保留了文本");
        CheckThrows<ArgumentNullException>(() => api.拼接("头", 1, 2, 3, null), "");
        api.记录十六项(1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16);
        api.记录十七项(1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17UL);
        Check(api.扩展编号(1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, ulong.MaxValue) == ulong.MaxValue,
            "十七参数入口丢失编号精度");
        int Wide() => api.计价十六项(1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16);
        Check(Wide() == 1496, "十六参数顺序错误");
        if (benchmark)
        {
            Action invoke = () => Check(Wide() == 1496, "计价错误");
            MeasureFrames(invoke);
            long bytes = MeasureFrames(invoke);
            Console.WriteLine($"{backend} 十六参数生成接口 10000 次分配 {bytes} B");
            Check(bytes == 0, "十六参数接口稳定调用仍分配内存");
        }
        ping();
        rules.BindAction<int>("一")(1);
        rules.BindAction<int, int>("二")(1, 2);
        rules.BindAction<int, int, int>("三")(1, 2, 3);
        rules.BindAction<int, int, int, int>("四")(1, 2, 3, 4);
        Check(rules.Bind<int>("固定")() == 9 && rules.Bind<long, long>("原号")(long.MinValue) == long.MinValue &&
            rules.Bind<ulong, ulong>("大号")(ulong.MaxValue) == ulong.MaxValue &&
            rules.Bind<float, float>("精度")(1.25f) == 1.25f &&
            rules.Bind<int, float, double, double>("合并")(1, 2.5f, 3.25) == 6.75 &&
            rules.Bind<bool, string, long, ulong, bool>("核对")(true, "甲", -1L, ulong.MaxValue), "绑定签名或数值精度错误");
        CheckThrows<InvalidOperationException>(() => rules.Bind<int>("不存在"), "签名");
        CheckUnloaded(PassBoundText(show), "绑定参数引用未释放");
        if (benchmark)
        {
            MeasureBound(rules, price);
            var times = new double[21];
            var retired = new System.Collections.Generic.List<WeakReference>();
            for (int i = -5; i < times.Length; i++)
            {
                if (backend == CsayHotBackend.CoreClrDll) retired.Add(CurrentContext());
                int delta = 100 + i;
                var edit = source.Replace("+ 3", "+ " + delta);
                long start = Stopwatch.GetTimestamp();
                Load(edit);
                int amount = price(2, 4);
                double elapsed = Stopwatch.GetElapsedTime(start).TotalMilliseconds;
                Check(amount == 8 + delta, "保存后绑定读到了旧版本");
                if (i >= 0) times[i] = elapsed;
            }
            Array.Sort(times);
            Console.WriteLine($"{backend} 规则源码保存到绑定首次取值中位数 {times[10]:F3} ms，P95 {times[19]:F3} ms");
            foreach (var reference in retired) CheckUnloaded(reference, "连续保存时旧 DLL 残留");
        }
        else Check(price(2, 4) == 11, "计价绑定初始值错误");
        var old = backend == CsayHotBackend.CoreClrDll ? CurrentContext() : null;
        Load(source.Replace("+ 3;", "+ 8;").Replace("项16 * 16", "项16 * 17"));
        CheckThrows<ArgumentNullException>(() => show(null), "");
        Check(price(2, 4) == 16 && show("新") == "新", "旧委托未切到新版，或无效参数错误触发回退");
        Check(api.应付(2, 4) == 16 && Wide() == 1512, "生成接口未随规则换版");
        if (old != null) CheckUnloaded(old, "绑定阻止旧 DLL 卸载");
        var invalid = rules.CompileSourceAsync(source.Replace("整数 应付", "长整数 应付")).GetAwaiter().GetResult();
        Check(!invalid.Success && price(2, 4) == 16, "签名不兼容版本替换了绑定");
        Load(source.Replace("价 * 件 + 3", "价 / 件"));
        Check(price(12, 2) == 6, "未切到新模块");
        if (backend == CsayHotBackend.CoreClrDll)
            CheckThrows<CsayHotExecutionException>(() => price(1, 0), "已切回上一版");
        else Check(price(1, 0) == 8, "字节码未重试上一版");
        Check(price(2, 4) == 16 && api.应付(2, 4) == 16 && Wide() == 1512, "绑定没有跟随回退");
        var last = backend == CsayHotBackend.CoreClrDll ? CurrentContext() : null;
        rules.Dispose();
        CheckThrows<InvalidOperationException>(() => price(1, 2), "尚未就绪");
        CheckThrows<InvalidOperationException>(() =>
            api.记录十七项(1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17UL), "尚未就绪");
        if (last != null) CheckUnloaded(last, "持有委托时销毁组件");
        GC.KeepAlive(price);
        GC.KeepAlive(show);
        Console.WriteLine(backend + " 强类型绑定、参数释放、签名、换版、失败回退与销毁通过");
        return (new WeakReference(rules), price, api);
    }

    private static double RestartDuringCompile(string root, string input, string dll, int round)
    {
        var rule = Path.ChangeExtension(input, ".csaybc.json");
        const string source = "公开 整数 计价(整数 件数) { 返回 件数 * 2; }";
        Task<CsayPlayerCompileResult> Submit() => CsayPlayerCompiler.CompileSourceAsync(input, source, rule);
        var first = Submit().GetAwaiter().GetResult();
        Check(first.Success, first.Output);
        Check(Submit().GetAwaiter().GetResult().Reused, "同一会话未复用已发布规则");
        var before = File.ReadAllBytes(rule);
        var second = Path.Combine(root, $"换版{round}.csay");
        var pending = CsayPlayerCompiler.CompileSourceAsync(second, source, dll);
        string[] Hosts() => Directory.GetDirectories(root, "csay-roslyn-*");
        bool Preparing() => CsayPlayerCompiler.HasBundledRoslyn ? File.Exists(second)
            : Hosts().Any(dir => File.Exists(Path.Combine(dir, "Host.cs")));
        Check(SpinWait.SpinUntil(() => pending.IsCompleted || Preparing(), 15000) && !pending.IsCompleted,
            "未捕获正在启动的 C# 编译器");
        var start = Stopwatch.GetTimestamp();
        CsayPlayerCompiler.Shutdown();
        var next = Submit();
        var canceled = pending.GetAwaiter().GetResult();
        var elapsed = Stopwatch.GetElapsedTime(start).TotalMilliseconds;
        Check(!canceled.Success && !File.Exists(dll) && !File.Exists(dll + ".error.txt"), "关闭后发布了旧请求或新诊断");
        var result = next.GetAwaiter().GetResult();
        Check(result.Success && File.ReadAllBytes(rule).SequenceEqual(before), "重启后规则生成失败 " + result.Output);
        Check(!result.Reused, "重启后仍在复用旧编译器的缓存");
        Check(SpinWait.SpinUntil(() => Hosts().Length == 0, 10000), "旧编译服务未释放 Roslyn 目录");
        Check(Submit().GetAwaiter().GetResult().Reused, "重启后新会话没有保留自己的缓存");
        CsayPlayerCompiler.Shutdown();
        return elapsed;
    }

    private static void CompilerRestart()
    {
        var root = Directory.CreateDirectory(Path.GetFullPath("编译重启")).FullName;
        Environment.SetEnvironmentVariable("TEMP", root);
        Environment.SetEnvironmentVariable("TMP", root);
        var input = Path.Combine(root, "计价.csay");
        var dll = Path.ChangeExtension(input, ".csayhot.dll");
        var times = Enumerable.Range(0, 3).Select(round => RestartDuringCompile(root, input, dll, round)).ToArray();
        Array.Sort(times);
        Console.WriteLine($"编译中关闭、立即重启和新会话缓存通过，旧请求结束耗时中位数 {times[1]:F2} ms");
        var active = CsayPlayerCompiler.CompileFileAsync(input, dll).GetAwaiter().GetResult();
        Check(active.Success && File.Exists(dll), "退出前 DLL 生成失败 " + active.Output);
        // 跳过 Main 的 finally，模拟 Player 未主动 Shutdown 就退出。
        Environment.Exit(0);
    }

    public static void Main(string[] args)
    {
        try
        {
            Check(CsayPlayerCompiler.IsAvailable, "找不到测试编译器");
            Check(CsayPlayerCompiler.HasBundledRoslyn == args.Contains("--portable"), "C# 编译宿主选择错误");
            if (args.Contains("--shutdown")) { CompilerRestart(); return; }
            if (args.Contains("--host-waits"))
            {
                var inputs = Enumerable.Range(0, 2048).Select(_ => (Task)new TaskCompletionSource<int>().Task).ToArray();
                CheckUnloaded(MeasureHostWaits(inputs), "，批量等待");
                GC.KeepAlive(inputs);
                return;
            }
            if (args.Contains("--lifetime")) { CheckAsyncLifetime(); return; }
            if (args.Contains("--hosted"))
            {
                CheckUnloaded(EarlyReloadProbe());
                CheckUnloaded(HostedStartup());
                CheckUnloaded(HostedSwap());
                return;
            }
            if (args.Contains("--state"))
            {
                MeasureMigration(false);
                MeasureMigration(true);
                MeasureMigration(true, true);
                CheckUnloaded(NewFields());
                CheckUnloaded(State());
                CheckUnloaded(ReferenceMigration());
                foreach (var context in NativeSwap()) CheckUnloaded(context);
                return;
            }
            foreach (var backend in new[] { CsayHotBackend.Bytecode, CsayHotBackend.CoreClrDll })
            {
                var saved = BoundRules(backend, args.Contains("--bindings"));
                CheckUnloaded(saved.Owner, "委托仍然持有已销毁的宿主。" + backend);
                GC.KeepAlive(saved.Price);
                GC.KeepAlive(saved.Api);
            }
            if (args.Contains("--bindings")) return;
            Bytecode();
            CheckUnloaded(RuleCalls(args.Contains("--bytecode")));
            CheckUnloaded(EditedRules());
            if (args.Contains("--bytecode")) return;
            // 规则用例已经启动过 Roslyn。关闭整个编译服务，单独计量组件的首次使用。
            CsayPlayerCompiler.Shutdown();
            CheckUnloaded(Components(File.ReadAllText(Path.Combine(args[0], "热重载计数.csay")), args.Contains("--stress")));
            CheckUnloaded(SharedCompile());
            CheckUnloaded(EarlyReloadProbe());
            CheckUnloaded(HostedStartup());
            CheckUnloaded(HostedSwap());
            CheckUnloaded(NewFields());
            CheckUnloaded(State());
            CheckUnloaded(ReferenceMigration());
            CheckUnloaded(NamespacedHost());
            CheckUnloaded(NamespacedNative());
            CheckUnloaded(Native(File.ReadAllText(Path.Combine(args[0], "自动旋转.csay")), args.Contains("--stress")));
            CheckUnloaded(NativeStartup());
            foreach (var context in NativeSwap()) CheckUnloaded(context);
            CheckUnloaded(NativeRollback());
            CheckAsyncLifetime();
            if (args.Contains("--stress")) CheckUnloaded(NativeStress());
            CheckUnloaded(Rules(File.ReadAllText(Path.Combine(args[0], "订单规则.csay"))));
            Console.WriteLine("CoreCLR 组件、回退、规则双后端和卸载通过");
        }
        catch (Exception ex) { Console.Error.WriteLine(ex); Environment.ExitCode = 1; }
        finally { CsayPlayerCompiler.Shutdown(); }
    }
}
