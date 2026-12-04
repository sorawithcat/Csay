// 发布前检查 Unity 预置源码能通过词法/语法解析。
// 预置里一个非法枚举成员就会让整个 --unity 预置失效，所有 Unity 枚举名都变成未定义。
import { parse } from '../src/parser.ts'
import { UNITY_PRELUDE, UNITY_PRELUDE_FUNCS } from '../src/unity-prelude.ts'

const { unit, diags } = parse(UNITY_PRELUDE)
const errors = diags.filter((d) => d.severity === 'error')
if (errors.length > 0) {
  for (const d of errors) {
    console.error(`第 ${d.line} 行，第 ${d.col} 列 — ${d.message}`)
  }
  console.error(`Unity 预置解析失败：${errors.length} 个错误`)
  process.exit(1)
}

const declared = new Set(unit.stmts.filter((s) => s.kind === 'localFunc').map((s) => s.name))
const missing = [...declared].filter((name) => !UNITY_PRELUDE_FUNCS.has(name))
const extra = [...UNITY_PRELUDE_FUNCS].filter((name) => !declared.has(name))
if (missing.length > 0 || extra.length > 0) {
  if (missing.length > 0) console.error(`UNITY_PRELUDE_FUNCS 缺少：${missing.join('、')}`)
  if (extra.length > 0) console.error(`UNITY_PRELUDE_FUNCS 多出：${extra.join('、')}`)
  console.error('Unity 预置全局函数登记不一致')
  process.exit(1)
}
console.log('Unity 预置检查通过')
