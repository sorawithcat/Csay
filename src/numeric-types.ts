import type { Expr } from './ast.ts'

const INTEGER_TYPES = new Set([
  '字节', '有符号字节', '短整数', '无符号短整数',
  '整数', '无符号整数', '长整数', '无符号长整数', '字符',
])

export function isInteger(t: string): boolean {
  return INTEGER_TYPES.has(t)
}

// 按十进制位数和字典序判断，避免 Number 在 2^53 之后舍入。
export function integerLiteralType(text: string) {
  if (text.length < 10) return '整数'
  if (text[0] === '0') text = text.replace(/^0+(?=\d)/, '')
  if (text.length < 10 || text.length === 10 && text <= '2147483647') return '整数'
  if (text.length < 19 || text.length === 19 && text <= '9223372036854775807') return '长整数'
  if (text.length < 20 || text.length === 20 && text <= '18446744073709551615') return '无符号长整数'
  return null
}

export function signedMinimum(e: Extract<Expr, { kind: 'unary' }>) {
  if (e.op !== '-') return
  let n = e.operand
  while (n.kind === 'paren') n = n.expr
  if (n.kind !== 'int' || n.text.length < 10) return
  const text = n.text.replace(/^0+/, '')
  if (text === '2147483648') return '整数'
  if (text === '9223372036854775808') return '长整数'
}

export function arithmeticResult(op: string, l: string | null, r: string | null): string | null {
  if (op === '+' && (l === '文本' || r === '文本')) return '文本'
  if (l === '十进制' || r === '十进制') return '十进制'
  if (l === '长小数' || r === '长小数') return '长小数'
  if (l === '浮点数' || r === '浮点数') return '浮点数'
  if (l === '无符号长整数' || r === '无符号长整数') return '无符号长整数'
  if (l === '长整数' || r === '长整数') return '长整数'
  if (isInteger(l ?? '') || isInteger(r ?? '')) return '整数'
  return l ?? r
}
