// 用导入器相同的批次入口生成分文件 C#，再用测试宿主引用生成的组件。
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { generateUnityBatch } from '../src/unity-emit.ts'
import { diagnoseSource, loadProgramSource } from '../src/loader.ts'
import { generateCSharp } from '../src/csharp.ts'

const root = mkdtempSync(join(tmpdir(), 'Csay Unity 命名空间-'))
function write(path, text) {
  const file = join(root, path)
  mkdirSync(dirname(file), { recursive: true })
  writeFileSync(file, text)
  return file
}
const read = file => readFileSync(file, 'utf8')
try {
  write('ProjectSettings/ProjectVersion.txt', 'm_EditorVersion: 6000.0.1f1')
  const config = write('Assets/Csay中文别名.json', '{"类型":[]}')
  const jobs = []
  function script(file, text) {
    const sourcePath = 'Assets/' + file + '.csay'
    const job = { sourcePath, file: write(sourcePath, text), name: String(jobs.length + 1).padStart(32, '0') }
    jobs.push(job)
    return job
  }
  const north = script('北区/显示', `命名空间 北区 {
    公开 接口 按件<T> { 整数 计价(T 数量); }
    公开 接口 可称重 : 按件<整数> { 整数 计价(长小数 重量); }
    公开 接口 有编号 { 整数 编号 { 取; } }
    公开 结构 价格 {
        公开 整数 分 = 3;
        公开 价格() { 自.分 += 4; }
        公开 价格(整数 加价) { 自.分 += 加价; }
        公开 静态 价格 创建() => 新 价格();
    }
    公开 结构 配额 { 公开 整数 件数 = 9; }
    公开 结构 编号盒<T> {
        公开 T 内容;
        公开 整数 序号 = 1;
        公开 编号盒() { 自.序号++; }
    }
    公开 结构 计数 {
        公开 整数 次数 = 1;
        公开 计数(整数 初始 = 4) { 自.次数 += 初始; }
    }
    公开 类 单据 { 公开 整数 编号 = 41; }
    公开 类 显示 : MonoBehaviour {
        公开 文本 信息 = "北区";
        公开 静态 整数 读值() => 3;
        公开 静态 异步 转交(任务 输入项) { 等待 输入项; }
    }
}`)
  const south = script('南区/显示', '命名空间 配送.南区 { 公开 类 显示 : MonoBehaviour { 公开 配送.南区.显示 信息; 公开 静态 整数 读值() => 5; } }')
  const source = `引 "北区/显示.csay";
引 "南区/显示.csay";
${read(new URL('./分区订单库.csay', import.meta.url))}
命名空间 容器 {
    公开 类 盒子<T> {
        公开 T 值;
        公开 盒子(T 初值) => 自.值 = 初值;
    }
}
命名空间 商店 {
    公开 结构 轻货 : 北区.可称重, 北区.有编号 {
        公开 整数 货号;
        公开 整数 编号 => 货号;
        公开 整数 计价(整数 数量) => 数量 * 2;
        公开 整数 计价(长小数 重量) => 99;
    }
    公开 类 重货 : 北区.可称重, 北区.有编号 {
        公开 整数 编号 => 8;
        公开 整数 计价(整数 数量) => 数量 * 3;
        公开 整数 计价(长小数 重量) => 88;
    }
    公开 类 对账单 : 北区.单据 { 公开 整数 总计 = 26; }
    公开 类 面板 : MonoBehaviour {
        公开 整数 计件(北区.可称重 商品) => 商品.计价(2);
        公开 整数 计重(北区.可称重 商品) => 商品.计价(2.5);
        公开 整数 初始化() {
            北区.价格 原价 = 新 北区.价格();
            北区.价格 加价 = 新 北区.价格(5);
            北区.价格 特价 = 新 北区.价格 { 分 = 2 };
            北区.配额 额度 = 新 北区.配额();
            轻货 货 = 新 轻货();
            返回 原价.分 * 1000 + 加价.分 * 100 + 特价.分 * 10 + 额度.件数 + 货.货号;
        }
        公开 整数 泛型初始化() {
            北区.编号盒<整数> 盒 = 新 北区.编号盒<整数> { 内容 = 3 };
            北区.计数 初始 = 新 北区.计数();
            返回 盒.序号 * 100 + 盒.内容 * 10 + 初始.次数;
        }
        公开 北区.显示 北栏;
        公开 配送.南区.显示 南栏;
        公开 文本 读北区() => 北栏?.信息;
        公开 配送.南区.显示 读南区() => 南栏?.信息;
        公开 任务 信号;
        公开 任务 工作;
        公开 整数 次数;
        异步 查询() {
            等待 自.信号;
            等待 全部完成([北区.显示.转交(自.工作), 让出()]);
        }
        异步 启动() {
            自.工作 = 自.查询();
            试 { 等待 限时等待(自.工作, 1500); }
            捕获 (状态异常 错) { 若 (错.信息 == "任务相互等待") { 自.次数++; } }
        }
        公开 文本 存档() => JSON序列化(新 容器.盒子<整数>(7));
        公开 整数 合计() {
            北区.订单 甲 = 新 北区.订单(2);
            配送.南区.订单 乙 = 新 配送.南区.订单(2);
            盒子<整数> 计数 = 新 容器.盒子<整数>(甲.件数);
            北区.状态 进度 = 北区.状态.待发;
            若 (进度 == 北区.状态.已发 || 甲.折扣 == 乙.折扣) { 返回 0; }
            返回 计数.值 * 北区.显示.读值() + 乙.件数 * 配送.南区.显示.读值();
        }
    }
}`
  const main = script('面板', source)
  const diagnose = () => diagnoseSource(main.file, source, { unity: true }).diags
  assert.ok(diagnose().some(d => d.message.includes('重名')))
  writeFileSync(config, '{"类型":[], "保留命名空间":"true"}')
  assert.ok(diagnose().some(d => d.message.includes('应为 true 或 false')))
  writeFileSync(config, '{"类型":[], "保留命名空间":true}')
  assert.deepEqual(diagnose(), [])
  write('staging/layout.json', JSON.stringify({ primary: 'Assembly-CSharp', ugui: false,
    scripts: jobs.map(j => ({ path: j.file, assembly: j === north ? 'North' : 'Assembly-CSharp' })) }))
  const manifest = write('staging/jobs.json', JSON.stringify({ jobs }))
  const batch = () => {
    generateUnityBatch(manifest)
    return JSON.parse(read(join(root, 'staging/batch-results.json'))).failures
  }
  assert.deepEqual(batch(), [])
  const output = (job, file) => read(join(root, 'staging', job.name, file + '.cs'))
  assert.match(output(north, '显示'), /namespace 北区/)
  assert.match(output(south, '显示'), /namespace 配送\.南区/)
  assert.match(output(main, '面板'), /global::配送\.南区\.显示 南栏/)
  assert.doesNotMatch(output(main, '对账单'), /__Csay克隆/)
  // 取本批真实共享运行时。后面的物理、动画等 Unity 专用封装不在此宿主的 API 范围内。
  const shared = read(join(root, 'staging', 'CsayUnity运行时.cs'))
  const start = shared.indexOf('public static partial class Csay运行时')
  const end = shared.indexOf('\n}\n', start)
  assert.ok(start >= 0 && end > start)
  write('Shared/Csay运行时.cs', shared.slice(0, end + 3))
  copyFileSync(new URL('./Player~/UnityStubs.cs', import.meta.url), join(root, 'Shared/UnityStubs.cs'))
  write('Shared/UnityTypes.cs', `namespace UnityEngine {
    public class PhysicsMaterial {} public enum PhysicsMaterialCombine {}
    public sealed class OnExitingPlayModeAttribute : System.Attribute {}
}`)
  write('Shared/Runtime.csproj', `<Project Sdk="Microsoft.NET.Sdk"><PropertyGroup>
    <TargetFramework>netstandard2.1</TargetFramework><LangVersion>8.0</LangVersion><NuGetAudit>false</NuGetAudit>
    <DefineConstants>UNITY_7000_0_OR_NEWER</DefineConstants></PropertyGroup></Project>`)
  write('North/North.csproj', `<Project Sdk="Microsoft.NET.Sdk"><PropertyGroup>
    <TargetFramework>netstandard2.1</TargetFramework><LangVersion>8.0</LangVersion><NuGetAudit>false</NuGetAudit>
    <DefineConstants>UNITY_7000_0_OR_NEWER</DefineConstants></PropertyGroup>
    <ItemGroup><Compile Include="../staging/${north.name}/*.cs" /><ProjectReference Include="../Shared/Runtime.csproj" /></ItemGroup></Project>`)
  write('Program.cs', `using System.Threading.Tasks;
class Program {
    static int Main() {
        var go = new UnityEngine.GameObject();
        var panel = go.AddComponent<商店.面板>();
        var light = new 商店.轻货 { 货号 = 5 };
        var heavy = new 商店.重货();
        if (((北区.有编号)light).编号 != 5 || ((北区.有编号)heavy).编号 != 8) return 5;
        if (北区.价格.创建().分 != 7 || new 北区.价格().分 != 0) return 9;
        if (panel.计件(light) != 4 || panel.计重(light) != 99 || panel.计件(heavy) != 6 || panel.计重(heavy) != 88) return 6;
        if (panel.初始化() != 7829) return 7;
        if (panel.泛型初始化() != 235) return 8;
        var signal = new TaskCompletionSource<bool>();
        panel.信号 = signal.Task;
        panel.Callback("Start")();
        if (panel.工作 == null || panel.工作.IsCompleted) return 2;
        signal.SetResult(true);
        if (!System.Threading.SpinWait.SpinUntil(() => panel.次数 == 1, 3000) || !panel.工作.IsFaulted) return 3;
        if (panel.读北区() != "" || panel.读南区() != null) return 4;
        panel.北栏 = go.AddComponent<北区.显示>();
        panel.南栏 = go.AddComponent<配送.南区.显示>();
        return panel.读北区() == "北区" && panel.合计() == 26 && panel.存档() == @"{""值"":7}" &&
            Csay运行时.JSON序列化(new 商店.对账单()) == @"{""总计"":26,""编号"":41}" &&
            Csay运行时.JSON序列化(new 北区.订单(2)) == @"{""件数"":2}" ? 0 : 1;
    }
}`)
  write('Check.csproj', `<Project Sdk="Microsoft.NET.Sdk"><PropertyGroup><OutputType>Exe</OutputType>
    <TargetFramework>net9.0</TargetFramework><LangVersion>8.0</LangVersion><NuGetAudit>false</NuGetAudit>
    <DefineConstants>UNITY_7000_0_OR_NEWER</DefineConstants></PropertyGroup>
    <ItemGroup><Compile Remove="staging/*.cs;staging/${north.name}/*.cs;Shared/**/*.cs;North/**/*.cs" />
      <ProjectReference Include="North/North.csproj" /></ItemGroup></Project>`)
  execFileSync('dotnet', ['run', '--project', 'Check.csproj', '-c', 'Release'], { cwd: root, windowsHide: true, stdio: 'inherit' })
  writeFileSync(main.file, read(north.file) + '\n' + read(south.file))
  assert.match(batch()[0].error, /不同文件夹/)
  writeFileSync(config, '{"类型":[], "保留命名空间":false}')
  writeFileSync(main.file, source)
  assert.ok(batch().some(f => f.file === main.file && f.output.includes('重名')))
  assert.doesNotMatch(output(north, '显示'), /namespace 北区/)
  writeFileSync(main.file, '公开 类 Item {} 公开 类 item {}')
  assert.match(batch()[0].error, /输出文件名冲突/)
  console.log('Unity 批量生成、项目配置切换、跨程序集循环等待与接口重载、结构初始化、同名组件和 C# 宿主调用通过')
  if (process.argv.includes('--bench')) {
    for (const count of [1, 100]) {
      const library = Array.from({ length: count }, (_, i) => '公开 类 类别' + i + ' { ' +
        Array.from({ length: 800 / count }, (_, j) => '公开 整数 计价' + j + '(整数 数量) => 数量+' + j + ';').join('\n') + ' }').join('\n')
      write('Assets/工具.csay', library)
      const loaded = loadProgramSource(main.file, '引 工具; 公开 类 商城 { 公开 整数 价格(类别0 数据) => 数据.计价3(10); }', { unity: true })
      assert.deepEqual(loaded.diags, [])
      assert.equal(loaded.importedDecls.length, count)
      const options = { unity: true, runtime: false, importedDecls: loaded.importedDecls, preserveNamespaces: loaded.preserveNamespaces }
      const samples = []
      for (let i = 0; i < 50; i++) {
        const start = performance.now()
        const result = generateCSharp(loaded.entryUnit, options)
        if (i >= 9) samples.push(performance.now() - start)
        assert.match(result, /数据\.计价3\(10\)/)
        assert.doesNotMatch(result, /class 类别/)
      }
      samples.sort((a, b) => a - b)
      console.log('Unity 引用 800 个方法、调用其中一个，入口 C# 生成耗时（毫秒）', { types: count, median: samples[20], p95: samples[38] })
    }
  }
} finally {
  rmSync(root, { recursive: true, force: true, maxRetries: 5 })
}
