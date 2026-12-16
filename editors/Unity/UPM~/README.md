# Csay for Unity

在 Windows x64 上用 Csay 编写 Unity 组件。包内提供导入器、Csay 编译器、便携 Node.js 和自带编辑器。Unity 版本目标为 2021.3 及以上。

1. 在 Unity Package Manager 中选择 **Install package from git URL**，输入 `https://github.com/sorawithcat/Csay.git#upm`。也可以选择 **Install package from tarball** 安装 `.tgz`。
2. 通过 `接入Unity.bat` 接入过的项目会自动备份并移除旧导入器，再由包接管。备份位于工程的 `UserSettings/CsayUpmBackups/`。
3. 在 `Assets` 中保存 `.csay`，等待脚本生成和 Unity 编译。直接双击源码可打开 Csay 编辑器，拖到场景对象上可以挂载同名组件。

更新包时，导入器与随包编译器一并切换版本。生成的组件仍保存在 `.csay` 同目录，便携运行环境和编辑器缓存保存在项目的 `Library/Csay` 下。

通过官方 Git 地址安装后，打开 Unity 会自动检查新版。可在 **Preferences → Csay** 开启自动安装，或从「Csay → Package Manager → 安装可用更新」手动安装。

在「Csay → Package Manager」开启「构建时携带 Player 编译器」后，Windows x64 Player 的 `CsayHotScript` 和 `CsayHotBehaviour` 都能调用 `await 组件.CompileSourceAsync(编辑框.text)`。调用 `await 组件.CompileFileAsync()` 会读取 `组件.SourcePath` 处已保存的文件。检查返回值的 `Success` 和 `Output` 可向设计师显示编译结果。

Unity 7 桌面 CoreCLR Player 可在运行时为对象添加脚本。引入 `using Csay.Unity;` 后，用 `var 组件 = await gameObject.AddCsayAsync("巡逻.csay")` 编译并挂载源码。修改后调用 `组件 = await 组件.ReloadCsayAsync(新源码)`。直接挂载的 MonoBehaviour 会在同一对象上替换实例，首次回调失败时恢复旧组件。未激活、禁用或暂停时会先返回候选组件，恢复运行后可用 `组件 = 组件.CurrentCsay()` 取得当前实例。Windows x64 CoreCLR 构建时开启「构建时携带 Player 编译器」，在构建机安装与 Player 匹配的 .NET 8 或更新版 x64 SDK。把游戏旁边的 `CsayCompiler` 文件夹一起交给设计师。完整模式包含 C# 编译器和它所需的运行时，设计机无需另装 SDK。

已有组件 DLL 时，用 `gameObject.AddCsay(脚本资源)` 挂载 TextAsset，更新时用 `组件 = await 组件.ReloadCsay(CsayComponentModule.Load(新版资源)).WaitForCsayAsync()`。正在运行的普通组件和直接挂载的 MonoBehaviour 都会等新版首次帧回调通过。只需立即提交换版时，可直接调用 `ReloadCsay` 并保留返回值。

同时为多个对象提交同一路径、相同源码时会共享编译，每个对象可以单独取消。重复挂载相同路径或同一 TextAsset 的 MonoBehaviour 时会复用内容一致、仍在使用的动态类型。批量创建对象可以先读取模块，再逐个调用 `gameObject.AddCsay(模块)`。详见「Unity Player 热重载 → 运行时给对象添加脚本」。

如果所有设计机已有匹配的 SDK，可以勾选「精简 Player 编译器（设计机需 SDK）」减小交付体积。构建机找不到可用 SDK 时会警告并沿用精简模式。用 `CsayPlayerCompiler.HasBundledRoslyn` 检查是否带上了 C# 编译宿主。字节码平台自动跳过该宿主。

游戏需要热替换订单、任务或对话等业务规则时，可在场景添加 `CsayHotScript`。从「Csay → Package Manager → 复制 PowerShell 命令」把包内编译器接入当前 PowerShell 窗口。组件默认按 Player 的实际脚本后端选择格式。复制 Player 日志中显示的路径，用 `csay 文件.csay "--unity-hot=$modulePath" --watch` 持续编译。使用外部命令行生成 DLL 时需要匹配的 .NET 8 或更新版 SDK。完整步骤见 Csay 文档的「Unity Player 热重载」。

在 Unity 工程根目录运行 `csay 热重载源码/订单规则.csay --unity-bindings=Assets/订单接口.cs --watch`，可以为入口文件的公开规则生成 C# 调用接口。在 `Awake` 里创建 `new Csay.Rules.订单接口(rules)`，保存到字段 `订单`。`rules.IsReady` 为真时就能在主线程调用 `订单.应付金额(单价: 3000, 数量: 3)`。在同一条命令中加上 `"--unity-hot=$modulePath"` 可以同时更新 Player 指定路径下的规则模块。只改函数体时无需重新生成 C#。

只调用个别规则时也可直接用 `rules.Bind<int, int, int>("应付金额")`。无返回值用 `BindAction`。两者支持零到十六个参数，委托会跟随规则换版与回退，执行失败时可捕获 `CsayHotExecutionException`。
