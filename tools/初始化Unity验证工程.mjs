import { copyFileSync, existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const args = process.argv.slice(2)
const version = args.find(arg => arg.startsWith('--unity-version='))?.split('=')[1] ?? '2021.3.33f1'
if (!/^\d+\.\d+\.\d+[abfp]\d+(?:[a-z]\d+)?$/.test(version)) throw new Error('请提供完整 Unity 版本，例如 2021.3.33f1。')
const assemblies = args.includes('--assemblies')
const packageArgument = args.find(arg => arg.startsWith('--package='))
const archive = packageArgument === undefined ? undefined : resolve(packageArgument.slice('--package='.length))
if (archive !== undefined && (!archive.endsWith('.tgz') || !statSync(archive, { throwIfNoEntry: false })?.isFile())) {
  throw new Error('请用 --package 指向要验证的 Csay Unity .tgz 文件。')
}
const packageDependency = archive === undefined ? undefined : 'file:' + archive.replaceAll('\\', '/')
const target = resolve(args.find(arg => !arg.startsWith('--')) ?? join(root, 'build', 'Unity验证工程'))
const assets = join(target, 'Assets')
const scripts = join(assets, 'Scripts')
const library = assemblies ? join(assets, 'CsayLibrary') : scripts
const projectVersion = join(target, 'ProjectSettings', 'ProjectVersion.txt')
const referenceFixture = join(target, 'Csay引用验证.cs.txt')
const manifestFile = join(target, 'Packages', 'manifest.json')
const importer = join(assets, 'Editor', 'CsayImporter.cs')
const manifest = existsSync(manifestFile) ? JSON.parse(readFileSync(manifestFile, 'utf8')) : {}
if (existsSync(projectVersion)) {
  if (!existsSync(referenceFixture)) throw new Error('所选目录已有 Unity 工程，请使用独立的验证目录。')
  const previous = /^m_EditorVersion:\s*(\S+)/m.exec(readFileSync(projectVersion, 'utf8'))?.[1]
  const previousAssemblies = existsSync(join(assets, 'CsayLibrary', 'Csay.Validation.Library.asmdef'))
  if (previous !== version || previousAssemblies !== assemblies) throw new Error('Unity 版本或程序集方案不同，请使用新的验证目录。')
  if (manifest.dependencies?.['com.sorawithcat.csay'] !== packageDependency ||
      (packageDependency && existsSync(importer))) throw new Error('请为不同的 Csay 接入方式或包文件使用新的验证目录。')
}

mkdirSync(scripts, { recursive: true })
mkdirSync(library, { recursive: true })
mkdirSync(join(target, 'Assets', 'CsayGenerated'), { recursive: true })
mkdirSync(join(target, 'ProjectSettings'), { recursive: true })

if (packageDependency) {
  mkdirSync(dirname(manifestFile), { recursive: true })
  manifest.dependencies ??= {}
  manifest.dependencies['com.sorawithcat.csay'] = packageDependency
  writeFileSync(manifestFile, JSON.stringify(manifest, null, 2) + '\n')
} else {
  mkdirSync(dirname(importer), { recursive: true })
  copyFileSync(join(root, 'editors', 'Unity', 'CsayImporter.cs'), importer)
}
if (!existsSync(projectVersion)) writeFileSync(projectVersion, `m_EditorVersion: ${version}\n`)

if (assemblies) {
  writeFileSync(join(assets, 'CsayGenerated', 'Csay.Unity.Runtime.asmdef'),
    '{\n  "name": "Csay.Unity.Runtime",\n  "references": [],\n  "autoReferenced": true\n}\n')
  writeFileSync(join(library, 'Csay.Validation.Library.asmdef'), JSON.stringify({
    name: 'Csay.Validation.Library', references: ['Csay.Unity.Runtime'], autoReferenced: true,
  }, null, 2) + '\n')
}

writeFileSync(join(library, '共享.csay'), `公开 类 工具 {
    公开 静态 整数 值() {
        返回 42;
    }
}

公开 整数 双倍(整数 x) {
    返回 x * 2;
}
`)

writeFileSync(join(scripts, '主脚本.csay'), `引 "${assemblies ? '../CsayLibrary/' : ''}共享.csay"

公开 类 主脚本 : MonoBehaviour {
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

writeFileSync(referenceFixture, `using UnityEngine;

public class Csay引用验证 : MonoBehaviour
{
    public 主脚本 目标;
    public int 读次数() => 目标.次数;
    public int 读工具() => 工具.值();
}
`)

writeFileSync(join(target, 'README.md'), `# Csay Unity 验证工程

由 \`node tools/初始化Unity验证工程.mjs\` 生成。

1. 用 Unity Hub 添加本目录，使用 Unity ${version} 打开。
2. ${packageDependency ? '工程通过 Package Manager 安装 Csay 离线包，并使用包内编译器。' : '确认 `csay` 已在 PATH 中，或设置环境变量 `CSAY_CLI` 指向 CLI。'}
3. 有 Unity 时可运行 \`node tools/验证Unity工程.mjs "${target}"\`，自动以 batchmode 生成并检查编译。也可以打开菜单 \`Csay/${packageDependency ? 'Package Manager/' : ''}重新生成全部脚本\`，等待 \`Assets/Scripts/\` 下出现生成脚本。
4. 新建场景，从 Project 窗口把 \`主脚本.csay\` 拖到场景空白处，确认出现带同名组件的对象，再进入 Play。
5. Console 应依次出现 \`启动 42\` 和 \`更新 4\`。手动验收时，把根目录的 \`Csay引用验证.cs.txt\` 复制为 \`Assets/Scripts/Csay引用验证.cs\`，等 Unity 编译后挂到对象上并绑定目标，保存场景和 Prefab。修改 \`共享.csay\` 的返回值后重新生成，重新打开场景检查组件和字段引用。

验证记录请写明 Unity 版本、目标平台和结果；未实际运行不能标记为已验证。
`)

console.log(`Unity 验证工程已生成：${target}`)
