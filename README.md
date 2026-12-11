# Csay

Csay 是一门使用中文关键字的静态类型编程语言，语法接近 C#，支持中文标点和全角数字。它主要用于编写 Windows 命令行工具和自动化程序，默认生成可独立运行的原生 exe，也可以生成 C# 源码和 Unity 组件脚本。

## 安装

[下载 Csay 0.6.6（Windows 10/11，64 位）](https://github.com/sorawithcat/Csay/releases/download/Csay-0.6.6-win64/Csay-0.6.6-win64.zip)

解压后双击 `安装Csay.bat`。安装包自带 C 编译器。安装完成后打开新终端，运行 `csay --version`，应显示安装包标注的 Csay 版本。升级时可在安装器中选择原安装目录并覆盖安装。[安装、升级与恢复](docs/手册/01-安装.md)

## 第一个程序

新建 UTF-8 文件 `你好.csay`，写入以下代码。

```csay
打印("你好，世界！")
```

在文件所在目录编译并运行。

```bat
csay 你好.csay
```

终端会输出 `你好，世界！`。默认在 `build\` 中生成 C 源码和 exe。也可运行 `csay-editor`，打开该文件后按 `F5`。

| 要做的事 | 命令 |
|---|---|
| 检查语法和类型 | `csay 你好.csay --check` |
| 只生成 exe | `csay 你好.csay --build` |
| 给程序传参数 | `csay 你好.csay -- 甲 "乙 丙"` |
| 按项目配置编译 | `csay --project 目录` |
| 生成实验性 C# 源码 | `csay 你好.csay --csharp` |

调试、格式化、测试运行器及其他开关见[命令行手册](docs/手册/30-命令行.md)。

## 选择编辑器

运行 `csay-editor` 打开自带编辑器，可以使用语法高亮、跨文件补全、交互调试和保存时间线。[编辑器手册](docs/手册/32-编辑器.md)

在「设置 → 外部编辑器」可以为 VS Code、Cursor、Trae、Windsurf 或 Visual Studio 安装 Csay 扩展，并查看安装后的版本。其他支持 LSP 的编辑器可通过 `csay --lsp` 接入。[外部编辑器接入](docs/手册/32-编辑器.md#外部编辑器)

## 接入 Unity

在 Unity Package Manager 中选择 **+ → Install package from git URL**，粘贴下方地址。包内提供 Windows x64 编译器和编辑器。

```text
https://github.com/sorawithcat/Csay.git#upm
```

请复制完整地址，`#upm` 指向 Unity 专用包分支。

也可[下载 Unity 离线包](https://github.com/sorawithcat/Csay/releases/download/Csay-0.6.6-win64/com.sorawithcat.csay-0.6.6.tgz)，通过 **Install package from tarball** 安装。以前用 `接入Unity.bat` 接入过的项目会自动备份并迁移旧导入器。使用 Windows 安装版时，也可以继续通过 `接入Unity.bat` 选择项目。

如果 Console 报告 `Packages/csay/` 下的文件缺少 `.meta`，在 Package Manager 移除包标识为 `csay` 的旧依赖。即使已经安装 `com.sorawithcat.csay`，也需要单独移除 `csay`。

保存 `Assets` 内的 `.csay` 后，导入器会在原目录生成 C#。Unity 编译完成后，可把包含组件类的 `.csay` 拖到场景对象上。

打包后的游戏也能更新 Csay 规则。热重载组件默认按 Player 的实际脚本后端选择模块格式，更新时用一条命令监听源码。[Unity Player 热重载](docs/手册/39.11-UnityPlayer热重载.md)

第一次使用可以跟着[第一个 Unity 组件](docs/手册/39.5-Unity第一个组件.md)走完编辑、挂载和运行。版本要求和已有工程的操作见[接入、升级与恢复 Unity 工程](docs/手册/39.4-Unity接入与升级.md)。

## 文档与示例

- 学习语言，从[阅读目录](docs/手册/00-导读.md)或[语言基础](docs/手册/00-导读.md#语言基础)开始。
- 按任务查找[终端与数据处理示例](docs/手册/示例/终端与数据处理.md)、[Unity 组件示例](docs/手册/示例/Unity组件示例.md)及[示例源码](examples/)。
- 查语法和接口，见[语言规范](docs/语言规范.md)和[标准库索引](docs/手册/36-标准库索引.md)。
- 0.6.6 新增 Unity Player 自动热重载，并改进 Windows 安装恢复、项目资源保留和内置文档示例。[0.6.6 更新日志](docs/手册/38-更新日志.md) · [未来计划](docs/未来计划.md)
