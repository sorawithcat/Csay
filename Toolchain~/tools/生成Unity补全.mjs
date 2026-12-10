import fs from 'node:fs'

const source = fs.readFileSync('src/unity-prelude.ts', 'utf8')
const types = {}
const bases = {}
const enums = {}
const structs = {}
const funcs = []

function parseParams(text) {
  return text.trim()
}

for (const match of source.matchAll(/公开\s+抽象\s+类\s+([A-Za-z_\u4e00-\u9fa5][\w\u4e00-\u9fa5]*)(?:\s*:\s*([A-Za-z_\u4e00-\u9fa5][\w\u4e00-\u9fa5]*))?[^{]*\{([\s\S]*?)\n\}/g)) {
  const name = match[1]
  const body = match[3]
  const members = []
  for (const line of body.split('\n')) {
    const method = line.match(/^\s*公开\s+抽象\s+([^\s]+)\s+([A-Za-z_\u4e00-\u9fa5][\w\u4e00-\u9fa5]*)\s*\((.*?)\)\s*;/)
    if (method) members.push({ kind: 'method', name: method[2], ret: method[1], params: parseParams(method[3]) })
  }
  types[name] = members
  bases[name] = match[2] || ''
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

for (const match of source.matchAll(/^(?:公开\s+)?枚举\s+([A-Za-z_\u4e00-\u9fa5][\w\u4e00-\u9fa5]*)\s*\{([\s\S]*?)\n\}/gm)) {
  const name = match[1]
  const values = []
  for (const line of match[2].split('\n')) {
    const value = line.match(/^\s*([A-Za-z_\u4e00-\u9fa5][\w\u4e00-\u9fa5]*)\s*,?\s*$/)
    if (value) values.push(value[1])
  }
  enums[name] = values
}

for (const match of source.matchAll(/公开\s+结构\s+([A-Za-z_\u4e00-\u9fa5][\w\u4e00-\u9fa5]*)\s*\{([\s\S]*?)\n\}/g)) {
  const fields = []
  for (const line of match[2].split('\n')) {
    const field = line.match(/^\s*公开\s+([^\s]+)\s+([A-Za-z_\u4e00-\u9fa5][\w\u4e00-\u9fa5]*)\s*;/)
    if (field) {
      fields.push({ name: field[2], type: field[1] })
      continue
    }
    const method = line.match(/^\s*公开\s+([^\s]+)\s+([A-Za-z_\u4e00-\u9fa5][\w\u4e00-\u9fa5]*)\s*\(([^)]*)\)\s*\{/)
    if (method && method[2] !== match[1]) {
      fields.push({ name: method[2], type: method[1], params: method[3].trim(), method: true })
    }
  }
  structs[match[1]] = fields
}

for (const rawLine of source.split('\n')) {
  const line = rawLine.replace(/\r$/, '')
  const fn = line.match(/^(?:公开\s+)?([^\s]+)\s+([A-Za-z_\u4e00-\u9fa5][\w\u4e00-\u9fa5]*)\s*\((.*?)\)\s*\{$/)
  if (!fn) continue
  const params = fn[3].trim().split(',').map((p) => p.trim()).filter(Boolean).join(', ')
  funcs.push({ name: fn[2], ret: fn[1], params })
}

const out = [
  '// 由 tools/生成Unity补全.mjs 从 src/unity-prelude.ts 生成，不要手改。',
  `var UNITY_TYPE_MEMBERS = ${JSON.stringify(types, null, 2)};`,
  `var UNITY_ENUM_MEMBERS = ${JSON.stringify(enums, null, 2)};`,
  `var UNITY_STRUCT_NAMES = ${JSON.stringify(Object.keys(structs))};`,
  `var UNITY_STRUCT_MEMBERS = ${JSON.stringify(structs, null, 2)};`,
  `var UNITY_FUNCTIONS = ${JSON.stringify(funcs, null, 2)};`,
  ''
].join('\n')
fs.writeFileSync('tools/editor/unity-hints.js', out)
console.log(`生成 ${Object.keys(types).length} 个类型、${Object.keys(enums).length} 个枚举、${Object.keys(structs).length} 个结构、${funcs.length} 个全局函数`)
