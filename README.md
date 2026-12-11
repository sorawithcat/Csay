# Csay for Unity

在 Windows x64 上用 Csay 编写 Unity 组件。包内提供导入器、Csay 编译器、便携 Node.js 和自带编辑器。Unity 版本目标为 2021.3 及以上。

1. 在 Unity Package Manager 中选择 **Install package from git URL**，输入 `https://github.com/sorawithcat/Csay.git#upm`。也可以选择 **Install package from tarball** 安装 `.tgz`。
2. 通过 `接入Unity.bat` 接入过的项目会自动备份并移除旧导入器，再由包接管。备份位于工程的 `UserSettings/CsayUpmBackups/`。
3. 在 `Assets` 中保存 `.csay`，等待脚本生成和 Unity 编译。直接双击源码可打开 Csay 编辑器，拖到场景对象上可以挂载同名组件。

更新包时，导入器与随包编译器一并切换版本。生成的组件仍保存在 `.csay` 同目录，便携运行环境和编辑器缓存保存在项目的 `Library/Csay` 下。

通过官方 Git 地址安装后，打开 Unity 会自动检查新版。可在 **Preferences → Csay** 开启自动安装，或从「Csay → Package Manager → 安装可用更新」手动安装。

游戏需要热替换订单、任务或对话等业务规则时，可在场景添加 `CsayHotScript`。从「Csay → Package Manager → 复制 PowerShell 命令」把包内编译器接入当前 PowerShell 窗口。组件默认按 Player 的实际脚本后端选择格式。复制 Player 日志中显示的路径，用 `csay 文件.csay "--unity-hot=$modulePath" --watch` 持续编译。生成 DLL 的电脑需要 .NET 8 或更新版 SDK。完整步骤见 Csay 文档的「Unity Player 热重载」。
