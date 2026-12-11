// 检查文档里可运行的 Csay 示例是否误用了 Unity 专用名字。
// Unity 示例应使用 ```csay-unity，只展示、不提供运行按钮。
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { checkNames, checkTypeVisibility } from '../src/checker.ts'
import { parse } from '../src/parser.ts'
import { UNITY_PRELUDE_TYPES, UNITY_PRELUDE_FUNCS } from '../src/unity-prelude.ts'
import { docFenceInfo } from './docs.mjs'

const root = fileURLToPath(new URL('..', import.meta.url))
const dir = join(root, 'docs', '手册')
const bad = []

function dependencies(code) {
  const { unit } = parse(code)
  const declared = new Set()
  function addTypes(decls) {
    for (const decl of decls) {
      if (decl.kind === 'namespace') addTypes(decl.decls)
      else declared.add(decl.name)
    }
  }
  addTypes(unit.decls)
  return [
    ...checkNames(unit).filter(d => UNITY_PRELUDE_FUNCS.has(/^未定义的名字「(.+)」$/.exec(d.message)?.[1])),
    ...checkTypeVisibility(unit, { has: name => UNITY_PRELUDE_TYPES.has(name) && !declared.has(name) }),
  ]
}

for (const file of readdirSync(dir, { recursive: true }).filter((f) => f.endsWith('.md')).sort()) {
  const lines = readFileSync(join(dir, file), 'utf8').split(/\r?\n/)
  let fence = null
  let start = 0
  const body = []
  for (let i = 0; i < lines.length; i++) {
    const mark = docFenceInfo(lines[i])
    if (mark && !fence) {
      fence = mark
      start = i + 1
      continue
    }
    if (mark) {
      if (fence.language === 'csay') {
        const dependency = dependencies(body.join('\n'))[0]
        if (dependency) bad.push(file + ':' + (start + dependency.line) + ' ' + dependency.message.match(/「[^」]+」/)?.[0])
      }
      fence = null
      body.length = 0
      continue
    }
    if (fence?.language === 'csay') body.push(lines[i])
  }
}

if (bad.length) {
  console.error('文档示例检查失败：以下可运行示例依赖 Unity 类型，应改用 ```csay-unity')
  for (const item of bad) console.error('  ' + item)
  process.exitCode = 1
} else {
  console.log('文档示例检查通过')
}
