import type { CompilationUnit } from './ast.ts'
import type { Token } from './token.ts'
import { Lexer } from './lexer.ts'
import { parseTokens } from './parser.ts'
import { printUnit } from './printer.ts'

const spaced = new Set(['=', '+=', '-=', '*=', '/=', '%=', '??=', '=>', '==', '!=', '<=', '>=', '&&', '||', '??'])

type LayoutOptions = {
  indent: string; braceStyle: 'same' | 'next'; blankLines?: boolean
  preservePunctuation?: boolean; finalNewline?: boolean
}
type Change = { start: number; end: number; text: string }

// 使用词法分析的 UTF-16 坐标。把未改动的前后缀留在原处，尤其是跨行注释和选区外的换行。
function layoutChanges(source: string, tokens: Token[], unit: CompilationUnit, comments: number[], options: LayoutOptions): Change[] {
  const edits: Change[] = []
  function replace(start: number, end: number, text: string) {
    let left = 0, right = text.length
    while (start < end && left < right && source[start] === text[left]) { start++; left++ }
    while (start < end && left < right && source[end - 1] === text[right - 1]) { end--; right-- }
    if (start !== end || left !== right) edits.push({ start, end, text: text.slice(left, right) })
  }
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

  let depth = 0
  let cursor = 0
  let comment = 0
  for (let index = 0; index < tokens.length; index++) {
    const token = tokens[index]
    const { start, end } = token.range!
    while (comment < comments.length && comments[comment] < start) {
      const at = comments[comment++]
      if (at < cursor) continue
      const lineStart = source.lastIndexOf('\n', at - 1) + 1
      if (lineStart >= cursor && /^[ \t\u3000]*$/.test(source.slice(lineStart, at)))
        replace(lineStart, at, options.indent.repeat(depth))
    }
    if (token.kind === 'eof') break
    const previous = tokens[index - 1]
    const gap = source.slice(cursor, start)
    if (token.kind === 'op' && token.text === '}') depth = Math.max(0, depth - 1)
    const indentation = options.indent.repeat(depth)
    let space = gap
    if (/^\s*$/u.test(gap)) {
      const lines = (gap.match(/\n/g) ?? []).length
      const point = `${token.line}:${token.col}`
      const attachedBrace = token.kind === 'op' && token.text === '{' && attachedBlocks.has(point) && !inlineBlocks.has(point)
      if (previous && attachedBrace && options.braceStyle === 'next' && lines === 0) space = '\n' + indentation
      else if (previous && attachedBrace && options.braceStyle === 'same' && lines === 1) space = ' '
      else if (lines || !previous) {
        const separate = previous && options.blankLines && lines > 0 && declarationLines.has(token.line) &&
          previous.text !== '{' && (token.text !== '}' || token.kind !== 'op')
        space = '\n'.repeat(separate ? Math.max(2, lines) : lines) + indentation
      } else if (!gap && ((token.kind === 'op' && spaced.has(token.text)) ||
          (previous.kind === 'op' && (spaced.has(previous.text) || previous.text === ',')) || attachedBrace)) space = ' '
    } else {
      space = gap.replace(/\n[ \t\u3000]*$/, '\n' + indentation)
    }
    if (space !== gap) replace(cursor, start, space)
    if (options.preservePunctuation === false && token.kind === 'op' && token.written) replace(start, end, token.text)
    cursor = end
    if (token.kind === 'op' && token.text === '{') depth++
  }
  if (options.finalNewline) {
    const tail = source.slice(cursor)
    replace(cursor, source.length, (/\S/u.test(tail) ? tail.replace(/\n\s*$/u, '') : '') + '\n')
  }
  return edits
}

function applyChanges(source: string, changes: Change[], start: number, end: number): string {
  const output = []
  for (const edit of changes) {
    if (edit.start < start || edit.end > end) continue
    output.push(source.slice(start, edit.start), edit.text)
    start = edit.end
  }
  output.push(source.slice(start, end))
  return output.join('')
}

/** 保留标点的排版只动间隔。选区仍按完整文档识别上下文和多行文本。 */
export function formatSourceLayout(source: string, unit: CompilationUnit, options: LayoutOptions): string {
  const lexer = new Lexer(source)
  lexer.commentStarts = []
  const { tokens } = lexer.tokenize(true)
  const text = lexer.sourceText
  return applyChanges(text, layoutChanges(text, tokens, unit, lexer.commentStarts, { ...options, finalNewline: true }), 0, text.length)
}

function parseLayout(input: string) {
  const lexer = new Lexer(input)
  lexer.commentStarts = []
  const { tokens, diags } = lexer.tokenize(true)
  const source = lexer.sourceText
  return { source, tokens, comments: lexer.commentStarts, ...parseTokens(tokens, diags, false, source) }
}

export function formattingEdits(input: string, options: LayoutOptions): Change[] {
  const { source, tokens, unit, comments, diags } = parseLayout(input)
  if (diags.some(d => d.severity === 'error')) return []
  return layoutChanges(source, tokens, unit, comments, options)
}

export function formatSource(input: string, options: LayoutOptions, selection?: { start: number; end: number }) {
  const { source, tokens, unit, comments, diags } = parseLayout(input)
  if (diags.some(d => d.severity === 'error')) return { diags, content: input }
  let start = selection?.start ?? 0, end = selection?.end ?? source.length
  // 编辑器选区使用原文偏移，词法分析会先跳过 BOM 并把 CRLF 合并为 LF。
  if (selection && input.length !== source.length) {
    const prefix = input.charCodeAt(0) === 0xfeff ? 1 : 0
    start = Math.max(0, start - prefix)
    end = Math.max(0, end - prefix)
    for (let i = input.indexOf('\r\n'); i >= 0 && i + 1 < selection.end; i = input.indexOf('\r\n', i + 2)) {
      if (i + 1 < selection.start) start--
      end--
    }
  }
  // 语法树不含注释，普通打印还会将原始文本改成带转义的普通字符串。
  const text = options.preservePunctuation || selection || comments.length || tokens.some(t => t.kind === 'string' && !t.interpolated)
    ? applyChanges(source, layoutChanges(source, tokens, unit, comments, options), start, end)
    : printUnit(unit, options).trimEnd() + '\n'
  const eol = /\r\n?|\n/.exec(input)?.[0] ?? '\n'
  const bom = (!selection || selection.start === 0 && selection.end > 0) && input.startsWith('\uFEFF') ? '\uFEFF' : ''
  return { diags, content: bom + (eol === '\n' ? text : text.replaceAll('\n', eol)) }
}
