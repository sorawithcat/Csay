import { writeFileSync } from 'node:fs'
import { parse } from '../src/parser.ts'
import { params, typeRef } from '../src/printer.ts'
import { UNITY_PRELUDE } from '../src/unity-prelude.ts'

const { unit, diags } = parse(UNITY_PRELUDE)
const errors = diags.filter(d => d.severity === 'error')
if (errors.length) throw new Error(errors.map(d => `Unity 预置第 ${d.line} 行：${d.message}`).join('\n'))

const types = {}
const bases = {}
const enums = {}
const structs = {}
const delegates = {}
const funcs = unit.stmts.filter(s => s.kind === 'localFunc').map(signature)

function signature(method) {
  return { name: method.name, ret: typeRef(method.ret), params: params(method.params) }
}

for (const decl of unit.decls) {
  const name = decl.name
  if (decl.kind === 'enum') {
    enums[name] = decl.items.map(item => item.name)
  } else if (decl.kind === 'delegate') {
    delegates[name] = `(${decl.params.map(p => typeRef(p.type)).join(', ')}) : ${typeRef(decl.ret)}`
  } else if (decl.kind === 'class') {
    bases[name] = decl.bases[0]?.name
    types[name] = decl.members.filter(m => m.kind === 'method' && m.modifiers.includes('公开'))
      .map(m => ({ kind: 'method', ...signature(m) }))
  } else if (decl.kind === 'struct') {
    const fields = structs[name] = []
    for (const m of decl.members) {
      if (!m.modifiers.includes('公开')) continue
      if (m.kind === 'field') fields.push({ name: m.name, type: typeRef(m.type) })
      if (m.kind === 'method') fields.push({ name: m.name, type: typeRef(m.ret), params: params(m.params), method: true })
    }
  }
}

const rawTypes = { ...types }
function resolveMembers(name, seen = new Set()) {
  const own = rawTypes[name] || []
  if (seen.has(name)) return []
  seen.add(name)
  const inherited = bases[name] ? resolveMembers(bases[name], seen) : []
  const ownNames = new Set(own.map((m) => m.name))
  return [...inherited.filter((m) => !ownNames.has(m.name)), ...own]
}
for (const name of Object.keys(types)) types[name] = resolveMembers(name)

const out = [
  '// 由 tools/生成Unity补全.mjs 从 src/unity-prelude.ts 生成，不要手改。',
  `var UNITY_TYPE_MEMBERS = ${JSON.stringify(types, null, 2)};`,
  `var UNITY_ENUM_MEMBERS = ${JSON.stringify(enums, null, 2)};`,
  `var UNITY_DELEGATES = ${JSON.stringify(delegates, null, 2)};`,
  `var UNITY_STRUCT_NAMES = ${JSON.stringify(Object.keys(structs))};`,
  `var UNITY_STRUCT_MEMBERS = ${JSON.stringify(structs, null, 2)};`,
  `var UNITY_FUNCTIONS = ${JSON.stringify(funcs, null, 2)};`,
  ''
].join('\n')
writeFileSync(new URL('./editor/unity-hints.js', import.meta.url), out)
console.log(`生成 ${Object.keys(types).length} 个类型、${Object.keys(enums).length} 个枚举、${Object.keys(structs).length} 个结构、${Object.keys(delegates).length} 个委托、${funcs.length} 个全局函数`)
