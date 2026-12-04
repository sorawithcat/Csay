// 检查文档里可运行的 Csay 示例是否误用了 Unity 专用名字。
// Unity 示例应使用 ```csay-unity，只展示、不提供运行按钮。
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { UNITY_PRELUDE_TYPES, UNITY_PRELUDE_FUNCS } from '../src/unity-prelude.ts'

const root = fileURLToPath(new URL('..', import.meta.url))
const dir = join(root, 'docs', '手册')
const unityNames = new Set([...UNITY_PRELUDE_TYPES, ...UNITY_PRELUDE_FUNCS])
const bad = []

for (const file of readdirSync(dir).filter((f) => f.endsWith('.md')).sort()) {
  const lines = readFileSync(join(dir, file), 'utf8').split(/\r?\n/)
  let start = 0
  const body = []
  for (let i = 0; i < lines.length; i++) {
    if (!start && lines[i].trim() === '```csay') {
      start = i + 1
      continue
    }
    if (start && lines[i].startsWith('```')) {
      const used = new Set(body.join('\n').match(/[A-Za-z_\u4e00-\u9fa5][\w\u4e00-\u9fa5]*/g) || [])
      for (const name of used) if (unityNames.has(name)) { bad.push(file + ':' + start + ' (' + name + ')'); break }
      start = 0
      body.length = 0
      continue
    }
    if (start) body.push(lines[i])
  }
}

if (bad.length) {
  console.error('文档示例检查失败：以下可运行示例依赖 Unity 类型，应改用 ```csay-unity')
  for (const item of bad) console.error('  ' + item)
  process.exitCode = 1
} else {
  console.log('文档示例检查通过')
}
