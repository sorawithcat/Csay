import { copyFileSync, mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const target = process.argv[2] ?? join(root, 'build', 'Unity验证工程')

mkdirSync(join(target, 'Assets', 'Editor'), { recursive: true })
mkdirSync(join(target, 'Assets', 'Scripts'), { recursive: true })
mkdirSync(join(target, 'Assets', 'CsayGenerated'), { recursive: true })
mkdirSync(join(target, 'ProjectSettings'), { recursive: true })

copyFileSync(join(root, 'editors', 'Unity', 'CsayImporter.cs'), join(target, 'Assets', 'Editor', 'CsayImporter.cs'))
writeFileSync(join(target, 'ProjectSettings', 'ProjectVersion.txt'), 'm_EditorVersion: 2021.3.33f1\n')

writeFileSync(join(target, 'Assets', 'Scripts', '共享.csay'), `公开 类 工具 {
    公开 静态 整数 值() {
        返回 42;
    }
}

公开 整数 双倍(整数 x) {
    返回 x * 2;
}
`)

writeFileSync(join(target, 'Assets', 'Scripts', '主脚本.csay'), `引 "共享.csay"

类 主脚本 : MonoBehaviour {
    公开 整数 次数;

    公开 无 启动() {
        打印("启动 " + 工具.值());
    }

    公开 无 更新() {
        次数 = 次数 + 1;
        若 (次数 == 1) {
            打印("更新 " + 双倍(2));
        }
    }
}
`)

writeFileSync(join(target, 'README.md'), `# Csay Unity 验证工程

由 \`node tools/初始化Unity验证工程.mjs\` 生成。

1. 用 Unity Hub 添加本目录，使用 Unity 2021.3.33f1 打开。
2. 确认 \`csay\` 已在 PATH 中，或设置环境变量 \`CSAY_CLI\` 指向 CLI。
3. 有 Unity 时可运行 \`node tools/验证Unity工程.mjs build/Unity验证工程\`，自动以 batchmode 生成并检查编译。也可以打开菜单 \`Csay/重新生成全部脚本\`，等待 \`Assets/Scripts/\` 下出现生成脚本。
4. 新建场景，从 Project 窗口把 \`主脚本.csay\` 拖到场景空白处，确认出现带同名组件的对象，再进入 Play。
5. Console 应依次出现 \`启动 42\` 和 \`更新 4\`；修改 \`共享.csay\` 的返回值后重新生成，确认组件仍可挂载。

验证记录请写明 Unity 版本、目标平台和结果；未实际运行不能标记为已验证。
`)

console.log(`Unity 验证工程已生成：${target}`)
