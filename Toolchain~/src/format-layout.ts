import type { CompilationUnit } from './ast.ts'
import { tokenize } from './lexer.ts'

const spaced = new Set(['=', '+=', '-=', '*=', '/=', '%=', '??=', '=>', '==', '!=', '<=', '>=', '&&', '||', '??'])

/** 只修改词法单元之间的空白，保留注释、字面量和每个原始符号。 */
export function formatSourceLayout(source: string, unit: CompilationUnit, options: {
  indent: string; braceStyle: 'same' | 'next'; blankLines?: boolean
}): string {
  source = source.replace(/\r\n?/g, '\n').replace(/^\uFEFF/, '')
  const { tokens } = tokenize(source, true)
  const attachedBlocks = new Set<string>()
  const inlineBlocks = new Set<string>()
  const declarationLines = new Set<number>()
  function visit(value: unknown, attached = false): void {
    if (value === null || typeof value !== 'object') return
    if (Array.isArray(value)) { for (const item of value) visit(item); return }
    const node = value as Record<string, unknown>
    if (node.kind === 'block' && attached) attachedBlocks.add(`${node.line}:${node.col}`)
    if (node.kind === 'localFunc' || node.kind === 'method') declarationLines.add(Number(node.line))
    if (node.kind === 'localFunc' && node.implicitVoid && Array.isArray(node.params) && !node.params.length &&
        !(node.modifiers as unknown[] | undefined)?.length && node.body) {
      const body = node.body as { line: number; col: number }
      inlineBlocks.add(`${body.line}:${body.col}`)
    }
    for (const [key, child] of Object.entries(node)) visit(child, ['body', 'then', 'els', 'fin'].includes(key))
  }
  visit(unit)
  for (const decl of unit.decls) declarationLines.add(decl.line)

  const output: string[] = []
  let depth = 0
  let cursor = 0
  for (let index = 0; index < tokens.length; index++) {
    const token = tokens[index]
    if (token.kind === 'eof') break
    const previous = tokens[index - 1]
    const { start, end } = token.range!
    const gap = source.slice(cursor, start)
    if (token.kind === 'op' && token.text === '}') depth = Math.max(0, depth - 1)
    const indentation = options.indent.repeat(depth)
    if (/^\s*$/u.test(gap)) {
      const lines = (gap.match(/\n/g) ?? []).length
      const point = `${token.line}:${token.col}`
      const attachedBrace = token.kind === 'op' && token.text === '{' && attachedBlocks.has(point) && !inlineBlocks.has(point)
      if (previous && attachedBrace && options.braceStyle === 'next' && lines === 0) output.push('\n' + indentation)
      else if (previous && attachedBrace && options.braceStyle === 'same' && lines === 1) output.push(' ')
      else if (lines || !previous) {
        const separate = previous && options.blankLines && lines > 0 && declarationLines.has(token.line) &&
          previous.text !== '{' && (token.text !== '}' || token.kind !== 'op')
        output.push('\n'.repeat(separate ? Math.max(2, lines) : lines) + indentation)
      } else if (!gap && ((token.kind === 'op' && spaced.has(token.text)) ||
          (previous.kind === 'op' && (spaced.has(previous.text) || previous.text === ',')) || attachedBrace)) output.push(' ')
      else output.push(gap)
    } else {
      output.push(gap.replace(/\n[ \t\u3000]*$/, '\n' + indentation))
    }
    output.push(source.slice(start, end))
    cursor = end
    if (token.kind === 'op' && token.text === '{') depth++
  }
  const tail = source.slice(cursor)
  if (/\S/u.test(tail)) output.push(tail.replace(/\n\s*$/u, ''))
  return output.join('') + '\n'
}
