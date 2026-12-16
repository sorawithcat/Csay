// 调试表达式只读取暂停快照，不在被调试的程序里执行用户输入。
const pairs = { '"': '"', "'": "'", '“': '”', '‘': '’', '＂': '＂', '＇': '＇' }
const symbols = { '×': '*', '÷': '/', '【': '[', '】': ']', '《': '<', '》': '>' }
function normalizeCode(text) {
  let result = '', end = ''
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]
    if (end) {
      if (ch === '\\' && i + 1 < text.length) result += ch + text[++i]
      else {
        result += ch
        if (ch === end) end = ''
      }
    } else if (pairs[ch]) {
      end = pairs[ch]
      result += ch
    } else result += symbols[ch] ?? (ch >= '！' && ch <= '～' ? ch.normalize('NFKC') : ch)
  }
  return result
}

export function parseHitCondition(text) {
  text = normalizeCode(text)
  const m = /^\s*(>=|<=|==|>|<|=|%)?\s*(\d+)\s*$/.exec(text)
  if (m === null) return null
  const op = m[1] === '=' ? '==' : m[1] ?? '>='
  const count = Number(m[2])
  if (!Number.isSafeInteger(count)) return null
  if (count <= 0 && (op === '%' || op === '<' || op === '<=' || op === '==')) return null
  return { op, count }
}

const precedence = new Map([
  ['||', 1], ['&&', 2], ['==', 3], ['!=', 3],
  ['<', 4], ['<=', 4], ['>', 4], ['>=', 4],
  ['+', 5], ['-', 5], ['*', 6], ['/', 6], ['%', 6],
])

// 条件、监视和日志点共享同一套只读表达式。仅接受下列运算，不执行脚本。
function parseExpression(text) {
  if (text.length > 1024) return null
  text = normalizeCode(text)
  let i = 0
  const identifier = /[\p{L}_][\p{L}\p{N}_]*/uy
  const number = /(?:[0-9]+(?:\.[0-9]*)?|\.[0-9]+)(?:[eE][+-]?[0-9]+)?/y
  function skip() {
    while (i < text.length && /\s/.test(text[i])) i++
  }
  function primary() {
    skip()
    const ch = text[i]
    if (ch === '!' || ch === '-' || ch === '+') {
      i++
      return { kind: 'unary', op: ch, inner: primary() }
    }
    let target = atom()
    for (;;) {
      skip()
      if (text[i] === '[') {
        i++
        const index = expression(1)
        if (text[i++] !== ']') throw new Error('缺少右方括号')
        target = { kind: 'index', target, index }
      } else if (text[i] === '.') {
        i++
        skip()
        identifier.lastIndex = i
        const member = identifier.exec(text)?.[0]
        if (!member) throw new Error('缺少字段名')
        i += member.length
        target = { kind: 'member', target, member }
      } else return target
    }
  }
  function atom() {
    const ch = text[i]
    if (ch === '(') {
      i++
      const inner = expression(1)
      if (text[i++] !== ')') throw new Error('缺少右括号')
      return inner
    }
    const end = pairs[ch]
    if (end) {
      i++
      let value = ''
      while (i < text.length && text[i] !== end) {
        if (text[i] === '\\') {
          const escaped = text[++i]
          value += escaped === 'n' ? '\n' : escaped === 'r' ? '\r' : escaped === 't' ? '\t' : escaped
          i++
        } else value += text[i++]
      }
      if (text[i++] !== end) throw new Error('未闭合的文本')
      return { kind: 'literal', value }
    }
    identifier.lastIndex = i
    const name = identifier.exec(text)?.[0]
    if (name) {
      i += name.length
      if (name === '真' || name === '假') return { kind: 'literal', value: name === '真' }
      if (name === '空') return { kind: 'literal', value: emptyValue }
      if (name === '文本长度') {
        skip()
        if (text[i] === '(') return { kind: 'length', target: atom(), member: '文本长度' }
      }
      return { kind: 'var', name }
    }
    number.lastIndex = i
    const raw = number.exec(text)?.[0]
    if (!raw) throw new Error('缺少操作数')
    i += raw.length
    const value = /[.eE]/.test(raw) ? Number(raw) : BigInt(raw)
    if (typeof value === 'bigint' && value > 18446744073709551615n) throw new Error('整数超出 64 位范围')
    return { kind: 'literal', value }
  }
  function expression(min) {
    let left = primary()
    for (;;) {
      skip()
      const two = text.slice(i, i + 2)
      const token = precedence.has(two) ? two : text[i]
      if ((token === '且' || token === '或') && /^[\p{L}\p{N}_]/u.test(text.slice(i + 1))) return left
      const op = token === '且' ? '&&' : token === '或' ? '||' : token
      const level = precedence.get(op)
      if (!level || level < min) return left
      i += token.length
      left = { kind: 'binary', op, left, right: expression(level + 1) }
    }
  }
  try {
    const node = expression(1)
    return i === text.length ? node : null
  } catch {
    return null
  }
}

export function parseCondition(text) {
  const node = parseExpression(text)
  if (!node) return null
  if (node.kind === 'var' || node.kind === 'index' || node.kind === 'member' || typeof node.value === 'boolean' || node.op === '!') return node
  return precedence.get(node.op) <= 4 ? node : null
}

const emptyValue = Symbol('空')

// 中间值即使回绕为零也要保留无符号类型。读取下标和展示结果时才取出数字。
class UInt64 {
  constructor(value) { this.value = BigInt.asUintN(64, value) }
}

function rawScalar(value) {
  return value instanceof UInt64 ? value.value : value
}

function readVariable(variable) {
  if (!variable) return null
  if (variable.indexedVariables !== undefined || variable.namedVariables !== undefined) return variable
  const { type, value } = variable
  if (type === '文本') return value
  if (type === '真假' || type === '任意' || !type) {
    if (value === '真' || value === '假') return value === '真'
  }
  if (type === '浮点数' || type === '长小数' || type === '十进制') return Number(value)
  if (/^-?\d+$/.test(value)) return type === '无符号长整数' ? new UInt64(BigInt(value)) : BigInt(value)
  return value
}

function numeric(value) {
  return typeof value === 'bigint' || (typeof value === 'number' && Number.isFinite(value))
}

function displayScalar(value) {
  if (value === emptyValue) return '空'
  if (typeof value === 'boolean') return value ? '真' : '假'
  return typeof value === 'string' || numeric(value) ? String(value) : null
}

function evaluate(node, vars, read) {
  if (node.kind === 'literal') return typeof node.value === 'bigint' && node.value > 9223372036854775807n
    ? new UInt64(node.value) : node.value
  if (node.kind === 'var') return readVariable(vars.find(v => v.name === node.name))
  if (node.kind === 'length' || node.kind === 'index' || node.kind === 'member') {
    const text = evaluate(node.target, vars, read)
    if (text?.namedVariables !== undefined) {
      if (node.kind !== 'member' || !read || !text.variablesReference) return null
      return readVariable(read(text, node.member))
    }
    const index = node.index ? rawScalar(evaluate(node.index, vars, read)) : null
    if (text?.indexedVariables !== undefined) {
      const map = text.type.startsWith('表<') && text.type.endsWith('>')
      if (!node.index) {
        const list = text.type.startsWith('列表<') && text.type.endsWith('>')
        if (node.member !== '长度' && !(node.member === '数量' && (list || map))) return null
        return BigInt(text.indexedVariables)
      }
      if (!read || !text.variablesReference) return null
      if (map) {
        if (!['string', 'bigint', 'boolean'].includes(typeof index)) return null
        return readVariable(read(text, index))
      }
      if (typeof index !== 'bigint' || index < 0n || index >= text.indexedVariables) return null
      return readVariable(read(text, Number(index)))
    }
    if (typeof text !== 'string' || (node.kind === 'member' && node.member !== '长度')) return null
    if (node.index && typeof index !== 'bigint') return null
    if (index !== null && (index < 0n || index >= text.length)) return ''
    const position = index === null ? -1 : Number(index)
    let count = 0
    for (const ch of text) {
      if (count === position) return ch
      count++
    }
    return node.index ? '' : BigInt(count)
  }
  if (node.kind === 'unary') {
    const value = evaluate(node.inner, vars, read)
    if (node.op === '!') return typeof value === 'boolean' ? !value : null
    if (value instanceof UInt64) {
      if (node.op === '+') return value
      return node.inner.kind === 'literal' && value.value === 9223372036854775808n ? -value.value : null
    }
    return numeric(value) ? (node.op === '-' ? -value : value) : null
  }
  let a = evaluate(node.left, vars, read)
  const op = node.op
  if (a === null) return null
  if (op === '&&' || op === '||') {
    if (typeof a !== 'boolean') return null
    if (op === '&&' ? !a : a) return a
    const b = evaluate(node.right, vars, read)
    return typeof b === 'boolean' ? b : null
  }
  let b = evaluate(node.right, vars, read)
  if (b === null) return null
  const unsigned = a instanceof UInt64 || b instanceof UInt64
  if (unsigned) { a = rawScalar(a); b = rawScalar(b) }
  if (op === '+' && (typeof a === 'string' || typeof b === 'string')) {
    const left = displayScalar(a), right = displayScalar(b)
    return left === null || right === null ? null : left + right
  }
  if (op === '==' || op === '!=') {
    if (a === emptyValue || b === emptyValue) {
      const other = a === emptyValue ? b : a
      if (other !== emptyValue && typeof other !== 'object') return null
      const empty = other === emptyValue || other.value === '空'
      return op === '==' ? empty : !empty
    }
    if (typeof a === 'object' || typeof b === 'object') return null
    if (typeof a !== typeof b && !(numeric(a) && numeric(b))) return null
    const equal = a === b || (numeric(a) && numeric(b) && a <= b && a >= b)
    return op === '==' ? equal : !equal
  }
  if (!numeric(a) || !numeric(b)) return null
  if (op === '>=') return a >= b
  if (op === '<=') return a <= b
  if (op === '>') return a > b
  if (op === '<') return a < b
  if (typeof a !== typeof b) { a = Number(a); b = Number(b) }
  if (unsigned && typeof a === 'bigint') {
    a = BigInt.asUintN(64, a)
    b = BigInt.asUintN(64, b)
    const result = arithmetic(op, a, b)
    return result === null ? null : new UInt64(result)
  }
  return arithmetic(op, a, b)
}

function arithmetic(op, a, b) {
  switch (op) {
    case '+': return a + b
    case '-': return a - b
    case '*': return a * b
    case '/': return b === 0 || b === 0n ? null : a / b
    case '%': return typeof a === 'bigint' && b !== 0n ? a % b : null
  }
}

export function conditionSatisfied(record, vars, read) {
  return record.condition === null || evaluate(record.condition, vars, read) === true
}

// 距下一次满足次数条件还要跳过多少次。-1 表示该断点在本轮不会再命中。
export function hitsToSkip(record, hits = record.hits) {
  if (record.hit === null) return 0
  const { op, count } = record.hit
  switch (op) {
    case '>=': return Math.max(0, count - hits - 1)
    case '>': return Math.max(0, count - hits)
    case '<=': return hits < count ? 0 : -1
    case '<': return hits + 1 < count ? 0 : -1
    case '==': return hits >= count ? -1 : count - hits - 1
    case '%': return count - hits % count - 1
  }
  return 0
}

export function hitSatisfied(record) {
  return hitsToSkip(record, record.hits - 1) === 0
}

function inspect(node, vars, read) {
  if (!node) return null
  if (node.kind === 'var') return vars.find(v => v.name === node.name) ?? null
  const value = rawScalar(evaluate(node, vars, read))
  if (value === null) return null
  if (typeof value === 'object') return value
  const text = displayScalar(value)
  return text === null ? null : { value: text, variablesReference: 0 }
}

export function inspectExpression(text, vars, read) {
  return inspect(parseExpression(text), vars, read)
}

export function evaluateExpression(text, vars) {
  return inspectExpression(text, vars)?.value ?? null
}

// 断点重设时解析一次。引号内的花括号属于文本，不能提前结束占位符。
export function compileLogMessage(message) {
  const parts = []
  let start = 0
  for (let i = 0; i < message.length; i++) {
    const ch = message[i]
    if (!'{}｛｝'.includes(ch)) continue
    if (message[i + 1] === ch) {
      parts.push(message.slice(start, i + 1))
      start = i + 2
      i++
      continue
    }
    if (ch !== '{' && ch !== '｛') continue
    let end = '', j = i + 1
    for (; j < message.length && j <= i + 1025; j++) {
      const next = message[j]
      if (end) {
        if (next === '\\') j++
        else if (next === end) end = ''
      } else if (pairs[next]) end = pairs[next]
      else if ('{}｛｝'.includes(next)) break
    }
    if (end || j === i + 1 || (message[j] !== '}' && message[j] !== '｝')) continue
    parts.push(message.slice(start, i), parseExpression(message.slice(i + 1, j)))
    start = j + 1
    i = j
  }
  parts.push(message.slice(start))
  return (vars, read) => parts.map(part => typeof part === 'string' ? part : inspect(part, vars, read)?.value ?? '〈不可用〉').join('')
}

export function logText(message, vars) {
  return compileLogMessage(message)(vars)
}
