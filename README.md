# Csay for Unity

在 Windows x64 上用 Csay 编写 Unity 组件。包内提供导入器、Csay 编译器、便携 Node.js 和自带编辑器。Unity 版本目标为 2021.3 及以上。

1. 在 Unity Package Manager 中选择 **Install package from git URL**，输入 `https://github.com/sorawithcat/Csay.git#Csay-UPM-0.6.2`。也可以选择 **Install package from tarball** 安装 `.tgz`。
2. 通过 `接入Unity.bat` 接入过的项目会自动备份并移除旧导入器，再由包接管。备份位于工程的 `UserSettings/CsayUpmBackups/`。
3. 在 `Assets` 中保存 `.csay`，等待脚本生成和 Unity 编译。直接双击源码可打开 Csay 编辑器，拖到场景对象上可以挂载同名组件。

更新包时，导入器与随包编译器一并切换版本。生成的组件仍保存在 `.csay` 同目录，便携运行环境和编辑器缓存保存在项目的 `Library/Csay` 下。

通过官方 Git 地址安装后，打开 Unity 会自动检查新版。可在 **Preferences → Csay** 开启自动安装，或从「Csay → Package Manager → 安装可用更新」手动安装。
