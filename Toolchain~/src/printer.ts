// 语法树打印器：把 AST 还原成规范格式源码。
// 用途：用「解析 → 打印 → 再解析」的往返比对验证解析器正确性。
// 表达式括号依赖 paren 节点（解析时保留了所有显式括号），因此无需再做优先级加括号。

import { patternBinding } from './ast.ts'
import type {
  CompilationUnit, Decl, Member, Stmt, Expr, TypeRef, Param, Accessor, StringSeg, CaseClause,
} from './ast.ts'

let indentUnit = '    '
let braceStyle: 'same' | 'next' = 'same'
let blankLines: boolean | undefined

function ind(n: number): string {
  return indentUnit.repeat(n)
}

function joinCodeLines<T>(items: readonly T[], print: (item: T) => string, isDeclaration: (item: T) => boolean): string {
  const lines: string[] = []
  for (let i = 0; i < items.length; i++) {
    const item = items[i]
    if (blankLines && i > 0 && (isDeclaration(items[i - 1]) || isDeclaration(item))) lines.push('')
    lines.push(print(item))
  }
  return lines.join('\n')
}

function printStatements(stmts: readonly Stmt[], depth: number): string {
  return joinCodeLines(stmts, (item) => stmt(item, depth), (item) => item.kind === 'localFunc')
}

export function typeRef(t: TypeRef): string {
  if (t.kind === 'array') return typeRef(t.elem) + '[]'
  if (t.typeArgs.length > 0) return `${t.name}<${t.typeArgs.map(typeRef).join(', ')}>`
  return t.name
}

function typeParameters(node: { typeParams?: string[]; typeConstraints?: Record<string, TypeRef[]> }): string {
  if (!node.typeParams?.length) return ''
  const parameters = node.typeParams.map((name) => {
    const constraints = node.typeConstraints?.[name]
    return constraints === undefined ? name : `${name}: ${constraints.map(typeRef).join(' & ')}`
  })
  return `<${parameters.join(', ')}>`
}

function stringLit(segs: StringSeg[], interpolated: boolean): string {
  const body = segs.map((s) => {
    if (s.kind === 'expr') return `{${expr(s.expr)}}`
    return s.text
      .replace(/\\/g, '\\\\')
      .replace(/"/g, '\\"')
      .replace(/\n/g, '\\n')
      .replace(/\r/g, '\\r')
      .replace(/\t/g, '\\t')
      .replace(/\{/g, '\\{')
      .replace(/\}/g, '\\}')
  }).join('')
  return (interpolated ? '$"' : '"') + body + '"'
}

function charLit(code: number): string {
  if (code === 10) return "'\\n'"
  if (code === 9) return "'\\t'"
  if (code === 13) return "'\\r'"
  if (code === 0) return "'\\0'"
  if (code === 39) return "'\\''"
  if (code === 92) return "'\\\\'"
  if (code < 32) return `'\\u${code.toString(16).padStart(4, '0')}'`
  return `'${String.fromCodePoint(code)}'`
}

export function expr(e: Expr): string {
  switch (e.kind) {
    case 'int': return e.text
    case 'float': return e.text
    case 'char': return charLit(e.value)
    case 'string': return stringLit(e.segs, e.interpolated)
    case 'bool': return e.value ? '真' : '假'
    case 'null': return '空'
    case 'name': return e.name
    case 'this': return '自'
    case 'base': return '基'
    case 'value': return '值'
    case 'binary': return `${expr(e.left)} ${e.writtenOp ?? e.op} ${e.right.kind === 'name' && e.right.testType ? typeRef(e.right.testType) : expr(e.right)}`
    case 'unary': return `${e.op}${e.op === '等待' ? ' ' : ''}${expr(e.operand)}`
    case 'postfix': return `${expr(e.operand)}${e.op}`
    case 'assign': return `${expr(e.target)} ${e.op} ${expr(e.value)}`
    case 'cond': return `${expr(e.cond)} ? ${expr(e.then)} : ${expr(e.else)}`
    case 'call': return `${expr(e.callee)}${e.typeArgs === undefined ? '' : `<${e.typeArgs.map(typeRef).join(', ')}>`}(${e.args.map(expr).join(', ')})`
    case 'named': return `${e.name}: ${expr(e.value)}`
    case 'byref': return `${e.mode === 'ref' ? '引用' : '输出'} ${expr(e.expr)}`
    case 'member': return `${expr(e.target)}${e.nullSafe ? '?.' : '.'}${e.name}`
    case 'index': return `${expr(e.target)}[${expr(e.index)}]`
    case 'copy': {
      const inits = e.inits.length === 0
        ? ''
        : ` { ${e.inits.map((x) => `${x.name} = ${expr(x.value)}`).join(', ')} }`
      return `${expr(e.target)} 复制${inits}`
    }
    case 'new': {
      const inits = e.inits === undefined || e.inits.length === 0
        ? ''
        : ` { ${e.inits.map((x) => `${x.name} = ${expr(x.value)}`).join(', ')} }`
      return `新 ${typeRef(e.type)}(${e.args.map(expr).join(', ')})${inits}`
    }
    case 'array': return `[${e.elems.map(expr).join(', ')}]`
    case 'cast': return `(${typeRef(e.type)}) ${expr(e.expr)}`
    case 'paren': return `(${expr(e.expr)})`
    case 'lambda': {
      const body = e.body.kind === 'block' ? blockInline(e.body) : expr(e.body)
      return `(${params(e.params)}) => ${body}`
    }
  }
}

export function params(list: Param[]): string {
  return list.map((p) => {
    const prefix = p.mode === 'ref' ? '引用 ' : p.mode === 'out' ? '输出 ' : ''
    const base = `${prefix}${typeRef(p.type)} ${p.name}`
    return p.def === null ? base : `${base} = ${expr(p.def)}`
  }).join(', ')
}

function resultType(fn: { ret: TypeRef; modifiers?: string[] }): string {
  if (fn.modifiers?.includes('异步') && fn.ret.kind === 'named') {
    return fn.ret.typeArgs.length ? typeRef(fn.ret.typeArgs[0]) : '无'
  }
  return typeRef(fn.ret)
}

function modifiers(list: string[]): string {
  return list.length > 0 ? list.join(' ') + ' ' : ''
}

function accessors(list: Accessor[]): string {
  const parts = list.map((a) => `${a.kind === 'get' ? '取' : '写'} ${blockInline(a.body)}`)
  return parts.join(' ')
}

/** 访问器体与方法体都尽量单行输出，保持打印结果紧凑 */
function blockInline(b: Stmt): string {
  if (b.kind === 'block') {
    if (b.stmts.length === 0) return '{ }'
    return '{ ' + b.stmts.map((s) => stmtInline(s)).join(' ') + ' }'
  }
  return '{ ' + stmtInline(b) + ' }'
}

function stmtInline(s: Stmt): string {
  switch (s.kind) {
    case 'return': return s.value === null ? '返回;' : `返回 ${expr(s.value)};`
    case 'break': return '跳出;'
    case 'continue': return '跳过;'
    case 'throw': return `抛出 ${expr(s.value)};`
    case 'expr': return `${expr(s.expr)};`
    case 'var': return `${typeRef(s.type)} ${s.name}${s.init === null ? '' : ' = ' + expr(s.init)};`
    case 'empty': return ';'
    default: return stmt(s, 0).replace(/\n\s*/g, ' ')
  }
}

function printBranch(s: Extract<Stmt, { kind: 'if' }>, depth: number): string {
  const binding = patternBinding(s.then)
  const body = binding && s.then.kind === 'block' ? { ...s.then, stmts: s.then.stmts.slice(1) } : s.then
  return `(${expr(s.cond)}${binding ? ' ' + binding.name : ''})${blockBody(body, depth)}`
}

export function stmt(s: Stmt, depth: number): string {
  const p = ind(depth)
  switch (s.kind) {
    case 'block': {
      if (s.stmts.length === 0) return p + '{ }'
      return p + '{\n' + printStatements(s.stmts, depth + 1) + '\n' + p + '}'
    }
    case 'var':
      return `${p}${typeRef(s.type)} ${s.name}${s.init === null ? '' : ' = ' + expr(s.init)};`
    case 'expr':
      return `${p}${expr(s.expr)};`
    case 'return':
      return s.value === null ? `${p}返回;` : `${p}返回 ${expr(s.value)};`
    case 'break':
      return `${p}跳出;`
    case 'continue':
      return `${p}跳过;`
    case 'throw':
      return `${p}抛出 ${expr(s.value)};`
    case 'empty':
      return `${p};`
    case 'localFunc': {
      const body = s.exprBody ? ` => ${expr(s.exprBody)};` : blockBody(s.body, depth, s.implicitVoid && s.params.length === 0 && !s.modifiers?.length)
      return `${p}${s.modifiers?.length ? modifiers(s.modifiers) : ''}${s.implicitVoid ? '' : resultType(s) + ' '}${s.name}${typeParameters(s)}(${params(s.params)})${body}`
    }
    case 'if': {
      let out = `${p}若 ${printBranch(s, depth)}`
      let els = s.els
      while (els !== null) {
        if (els.kind === 'if') {
          out += ` 否则若 ${printBranch(els, depth)}`
          els = els.els
        } else {
          out += ` 否则${blockBody(els, depth)}`
          els = null
        }
      }
      return out
    }
    case 'while':
      return `${p}只要 (${expr(s.cond)})${blockBody(s.body, depth)}`
    case 'dowhile':
      return `${p}做${blockBody(s.body, depth)} 只要 (${expr(s.cond)});`
    case 'for': {
      const init = s.init === null ? '' : stmtInline(s.init).replace(/;$/, '')
      const cond = s.cond === null ? '' : expr(s.cond)
      const step = s.step.map(expr).join(', ')
      return `${p}循环 (${init}; ${cond}; ${step})${blockBody(s.body, depth)}`
    }
    case 'foreach': {
      const t = s.elemType === null ? '' : typeRef(s.elemType) + ' '
      return `${p}遍历 (${t}${s.name} 在 ${expr(s.iter)})${blockBody(s.body, depth)}`
    }
    case 'switch': {
      const lines = [p + `选择 (${expr(s.subject)}) {`]
      let labels: Expr[] = []
      for (const c of s.clauses) {
        if (c.nextLabel && c.label !== null) labels.push(c.label)
        else {
          lines.push(...clause(c, depth + 1, labels))
          labels = []
        }
      }
      lines.push(p + '}')
      return lines.join('\n')
    }
    case 'try': {
      let out = `${p}试${blockBody(s.body, depth)}`
      for (const c of s.catches) {
        out += ` 捕获 (${typeRef(c.type)} ${c.name})${c.filter ? ` 若 ${expr(c.filter)}` : ''}${blockBody(c.body, depth)}`
      }
      if (s.fin !== null) out += ` 最终${blockBody(s.fin, depth)}`
      return out
    }
    case 'region':
      return `${p}区域${blockBody(s.body, depth)}`
    case 'using':
      return `${p}使用 (${expr(s.target)})${blockBody(s.body, depth)}`
  }
}

function clause(c: CaseClause, depth: number, labels: Expr[]): string[] {
  const p = ind(depth)
  const head = c.label === null ? `${p}默认:` : `${p}情况 ${[...labels, c.label].map(expr).join(', ')}:`
  if (c.stmts.length === 0) return [head]
  return [head, printStatements(c.stmts, depth + 1)]
}

/** 控制语句的体：块直接跟在关键字后，单语句也补成块，保证打印结果可再解析 */
function blockBody(s: Stmt, depth: number, sameLine = false): string {
  const sep = braceStyle === 'next' && !sameLine ? '\n' + ind(depth) : ' '
  if (s.kind === 'block') return sep + stmt(s, depth).replace(/^\s+/, '')
  return sep + '{\n' + stmt(s, depth + 1) + '\n' + ind(depth) + '}'
}

function member(m: Member, depth: number): string {
  const p = ind(depth)
  switch (m.kind) {
    case 'field':
      return `${p}${modifiers(m.modifiers)}${typeRef(m.type)} ${m.name}${m.init === null ? '' : ' = ' + expr(m.init)};`
    case 'method': {
      const body = m.body === null ? ';' : m.exprBody != null ? ` => ${expr(m.exprBody)};` : blockBody(m.body, depth)
      const tps = typeParameters(m)
      return `${p}${modifiers(m.modifiers)}${m.implicitVoid ? '' : resultType(m) + ' '}${m.name}${tps}(${params(m.params)})${body}`
    }
    case 'ctor': {
      const base = m.baseArgs === null ? '' : ` : 基(${m.baseArgs.map(expr).join(', ')})`
      const body = m.exprBody != null ? ` => ${expr(m.exprBody)};` : blockBody(m.body, depth)
      return `${p}${modifiers(m.modifiers)}${m.name}(${params(m.params)})${base}${body}`
    }
    case 'prop':
      return `${p}${modifiers(m.modifiers)}${typeRef(m.type)} ${m.name} ${m.exprBody != null ? `=> ${expr(m.exprBody)};` : `{ ${accessors(m.accessors)} }`}`
    case 'ifaceMethod':
      return `${p}${m.implicitVoid ? '' : typeRef(m.ret) + ' '}${m.name}(${params(m.params)});`
    case 'ifaceProp': {
      const parts: string[] = []
      if (m.hasGet) parts.push('取;')
      if (m.hasSet) parts.push('写;')
      return `${p}${typeRef(m.type)} ${m.name} { ${parts.join(' ')} }`
    }
  }
}

export function decl(d: Decl, depth: number): string {
  const p = ind(depth)
  switch (d.kind) {
    case 'class':
    case 'struct':
    case 'interface': {
      const kw = d.kind === 'class' ? '类' : d.kind === 'struct' ? '结构' : '接口'
      const tparams = typeParameters(d)
      const bases = d.bases.length > 0 ? ' : ' + d.bases.map(typeRef).join(', ') : ''
      const nl = braceStyle === 'next' ? '\n' + p : ' '
      if (d.members.length === 0) {
        return `${p}${modifiers(d.modifiers)}${kw} ${d.name}${tparams}${bases}${nl}{ }`
      }
      const body = joinCodeLines(d.members, (item) => member(item, depth + 1), (item) => item.kind !== 'field')
      return `${p}${modifiers(d.modifiers)}${kw} ${d.name}${tparams}${bases}${nl}{\n${body}\n${p}}`
    }
    case 'enum': {
      const items = d.items.map((i) => (i.value === null ? i.name : `${i.name} = ${expr(i.value)}`))
      return `${p}${modifiers(d.modifiers)}枚举 ${d.name} { ${items.join(', ')} }`
    }
    case 'delegate':
      return `${p}${modifiers(d.modifiers)}委托 ${d.name}(${d.params.map((p) => typeRef(p.type)).join(', ')})${d.implicitVoid ? '' : ': ' + typeRef(d.ret)};`
    case 'namespace': {
      const body = d.decls.map((x) => decl(x, depth + 1)).join(blankLines === false ? '\n' : '\n\n')
      return `${p}命名空间 ${d.name} {\n${body}\n${p}}`
    }
  }
}

export function printUnit(u: CompilationUnit, options?: { indent?: string; braceStyle?: 'same' | 'next'; blankLines?: boolean }): string {
  indentUnit = options?.indent ?? '    '
  braceStyle = options?.braceStyle === 'next' ? 'next' : 'same'
  blankLines = options?.blankLines
  const sectionSeparator = blankLines === false ? '\n' : '\n\n'
  const parts: string[] = []
  if (u.usings.length > 0) {
    parts.push(u.usings.map(({ path, quoted }) => {
      const name = quoted ? stringLit([{ kind: 'text', text: path }], false) : path
      return `引 ${name};`
    }).join('\n'))
  }
  if (u.stmts.length > 0) {
    parts.push(printStatements(u.stmts, 0))
  }
  if (u.decls.length > 0) {
    parts.push(u.decls.map((d) => decl(d, 0)).join(sectionSeparator))
  }
  return parts.join(sectionSeparator) + '\n'
}
