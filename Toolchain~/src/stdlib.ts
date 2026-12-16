import type { Expr, TypeRef } from './ast.ts'
import { builtinCallable } from './callable-types.ts'
import { isInteger } from './numeric-types.ts'
import { typeKey } from './generic-infer.ts'

// 内建函数与内建类型名的注册表。
// 语义检查只关心“这个名字是不是内建”；具体 C 实现在 runtime.ts，代码生成在 codegen.ts。

export const STDLIB = {
  io: ['打印', '输入', '询问', '断言', '退出', '命令行参数'],
  convert: ['转整数', '转长小数', '转浮点数', '转文本', '字符', '移出区域', '取可空值'],
  text: [
    '文本长度', '转大写', '转小写', '去除空白', '重复文本', '连接文本',
    '格式化浮点', '格式化', '填充文本', '查找文本',
  ],
  json: ['JSON字符串', 'JSON序列化', 'JSON解析', 'JSON取值', 'JSON取原文', 'JSON设置'],
  regex: ['正则匹配', '正则查找', '正则查找全部', '正则取匹配', '正则取匹配全部', '正则捕获', '正则分割', '正则转义', '正则替换', '正则替换全部'],
  math: [
    '绝对值', '开方', '幂', '指数', '自然对数', '常用对数',
    '正弦', '余弦', '正切', '反正弦', '反余弦', '反正切', '反正切2',
    '向下取整', '向上取整', '截断', '符号', '最大', '最小',
    '圆周率', '随机', '随机整数', '随机种子', '四舍五入',
  ],
  time: ['当前时间', '当前日期', '时间戳', '解析时间', '格式化时间', '本地化时间'],
  path: [
    '当前目录', '路径合并', '路径存在', '目录列表', '创建目录',
    '删除文件', '删除目录', '是目录', '是文件', '文件大小',
    '读环境变量', '系统平台', '运行命令', '运行命令输出',
  ],
  file: ['读文件', '写文件', '打开文件', '读文件行', '写文件行', '文件末尾', '关闭文件'],
  error: ['异常', '参数异常', '状态异常', '文件异常', '越界异常', '格式异常', '取消异常', '超时异常'],
  async: ['延时', '让出', '请求取消', '已取消', '任务完成', '全部完成', '任一完成', '限时等待'],
  memory: ['回收', '内存块数', '内存字节数'],
  literal: ['真', '假', '空', '自', '基'],
} as const

export const BUILTIN_NAMES = new Set<string>(Object.values(STDLIB).flat())
export const BUILTIN_FUNCTION_NAMES = new Set([...BUILTIN_NAMES].filter((name) => !(STDLIB.literal as readonly string[]).includes(name)))

export const LIST_QUERIES = new Set(['筛选', '映射', '任一', '全部', '归并', '分组'])
export const TEXT_QUERIES = new Set(['开头是', '结尾是', '截取'])

// 保留数组后缀的归属，区分 (列表:整数)[] 和 列表:整数[]。
function isContainer(type: string): boolean {
  return type.startsWith('列表:') || type.startsWith('表:') || type.startsWith('条目:')
}

export function arrayOf(element: string): string {
  return isContainer(element) ? `(${element})[]` : element + '[]'
}

export function isArrayType(type: string): boolean {
  return type.endsWith('[]') && !isContainer(type)
}

export function isBoxedContainer(type: string): boolean {
  return isArrayType(type) || type.startsWith('列表:') || type.startsWith('表:')
}

// CLR 的泛型实参也可能丢失数组和可空文本的区别。保留参数层次和位置，类型名由 CLR 检查。
function genericShape(name: string): string {
  if (!name.includes('<') || (!name.includes('[]') && !name.includes('文本?'))) return ''
  return name.slice(name.indexOf('<')).replace(/[^<>,\[\]?]/g, '')
}

// CLR 将数组和列表都表示为 List<T>，也不区分 string 与 string?。
// 只记录这些会消失的区别，键和实际元素类型仍由泛型检查。
export function containerShape(type: string | TypeRef): string {
  let path = ''
  while (true) {
    if (typeof type === 'string') {
      if (isArrayType(type)) { path += 'a'; type = arrayElement(type) }
      else if (type.startsWith('列表:')) { path += 'l'; type = type.slice(3) }
      else if (type.startsWith('表:')) { path += 'm'; type = type.slice(type.indexOf(':', 2) + 1) }
      else {
        const tag = type === '可空:文本' ? '?' : genericShape(type)
        return tag || path.includes('a') ? path + tag : ''
      }
    } else if (type.kind === 'array') { path += 'a'; type = type.elem }
    else if (['列表', '集合', '队列', '栈'].includes(type.name)) { path += 'l'; type = type.typeArgs[0] }
    else if (type.name === '表' || type.name === '字典') { path += 'm'; type = type.typeArgs[1] }
    else {
      const tag = type.name === '文本?' ? '?' : type.typeArgs.length ? genericShape(typeKey(type)) : ''
      return tag || path.includes('a') ? path + tag : ''
    }
  }
}

export function isMapValue(type: string): boolean {
  return isInteger(type) || isArrayType(type) || /^(类|结构|接口|枚举|可空|列表|表):/.test(type) ||
    ['任意', '文本', '真假', '浮点数', '长小数', '十进制'].includes(type)
}

// 回调和异步操作属于正在运行的程序，不能随数据一起保存。
export function isJsonDataField(type: TypeRef, kindOf: (name: string) => string | undefined): boolean {
  if (type.kind === 'array') return isJsonDataField(type.elem, kindOf)
  const kind = kindOf(type.name)
  if (kind) return kind !== 'delegate'
  if (type.name === '任务' || type.name === '取消源' || builtinCallable(type, false)) return false
  if (['列表', '集合', '队列', '栈', '表', '字典'].includes(type.name))
    return type.typeArgs.every(arg => isJsonDataField(arg, kindOf))
  return true
}

export function arrayElement(type: string): string {
  return type.startsWith('(') && type.endsWith(')[]') ? type.slice(1, -3) : type.slice(0, -2)
}

export function iterationSource(expr: Expr): Expr {
  while (expr.kind === 'paren') expr = expr.expr
  return expr
}

// 筛选和映射的结果尚未交给调用方，遍历期间没有别名能增删这份新列表。
export function freshList(expr: Expr): boolean {
  expr = iterationSource(expr)
  return expr.kind === 'call' && !!expr.listQuery && expr.callee.kind === 'member' &&
    (expr.callee.name === '筛选' || expr.callee.name === '映射')
}

const scalarParameters = new Set([
  '字节', '有符号字节', '短整数', '无符号短整数', '整数', '无符号整数', '长整数', '无符号长整数',
  '浮点数', '长小数', '真假', '字符', '文本',
])

// 只能省略不会执行用户代码、也不读取外部状态的回调快照。属性访问可能调用 getter。
export function canQueryInPlace(callback: Expr): boolean {
  while (callback.kind === 'paren') callback = callback.expr
  if (callback.kind !== 'lambda') return false
  const { params, body } = callback
  if (!params.every(p => !p.mode && p.type.kind === 'named' && scalarParameters.has(p.type.name))) return false
  function pure(e: Expr): boolean {
    switch (e.kind) {
      case 'int': case 'float': case 'char': case 'bool': case 'null': return true
      case 'string': return e.segs.every(s => s.kind === 'text' || pure(s.expr))
      case 'name': return params.some(p => p.name === e.name)
      case 'paren': return pure(e.expr)
      case 'unary': return ['!', '+', '-', '~'].includes(e.op) && pure(e.operand)
      case 'binary': return pure(e.left) && pure(e.right)
      case 'cond': return pure(e.cond) && pure(e.then) && pure(e.else)
      default: return false
    }
  }
  if (body.kind !== 'block') return pure(body)
  const first = body.stmts[0]
  return body.stmts.length === 1 && first.kind === 'return' && first.value !== null && pure(first.value)
}
