// 诊断信息的终端渲染。教学语言的核心体验之一：报错必须能让初学者看懂。

import type { Diagnostic } from './token.ts'

/** 终端里把全角字符按 2 列宽对齐。 */
function charWidth(ch: string): number {
  const cp = ch.codePointAt(0)!
  if (cp < 0x80) return 1
  if (/\p{Mark}/u.test(ch)) return 0
  const wide =
    (cp >= 0x1100 && cp <= 0x115f) ||
    (cp >= 0x2e80 && cp <= 0xa4cf) ||
    (cp >= 0xac00 && cp <= 0xd7a3) ||
    (cp >= 0xf900 && cp <= 0xfaff) ||
    (cp >= 0xfe30 && cp <= 0xfe6f) ||
    (cp >= 0xff00 && cp <= 0xff60) ||
    (cp >= 0xffe0 && cp <= 0xffe6) || /\p{Script=Han}/u.test(ch)
  return wide ? 2 : 1
}

function lineUnderlines(line: string, columns: Iterable<number>): Map<number, string> {
  const underlines = new Map<number, string>()
  const chars = line[Symbol.iterator]()
  let next = chars.next()
  let consumed = 0
  let width = 0
  for (const column of [...columns].sort((a, b) => (a || 0) - (b || 0))) {
    const index = Math.trunc(column - 1)
    while (!next.done && consumed < index) {
      width += charWidth(next.value)
      consumed++
      next = chars.next()
    }
    underlines.set(column, ' '.repeat(width) +
      (Number.isInteger(column) && column > 0 && !next.done && charWidth(next.value) === 2 ? '^^' : '^'))
  }
  return underlines
}

export function formatDiagnostic(d: Diagnostic, source: string): string {
  const line = source.split(/\r\n?|\n/)[d.line - 1] ?? ''
  return formatDiagnosticLine(d, line, lineUnderlines(line, [d.col]).get(d.col)!)
}

function formatDiagnosticLine(d: Diagnostic, srcLine: string, underline: string): string {
  const gutter = String(d.line)
  const pad = ' '.repeat(gutter.length)
  const prefix = pad + ' | '

  const label = d.severity === 'error' ? '错误' : '提示'
  const where = d.file === undefined ? '' : `${d.file}：`
  const head = `${label}：${where}第 ${d.line} 行，第 ${d.col} 列 — ${d.message}`

  let out = head + '\n'
  out += `${gutter} | ${srcLine}\n`
  out += `${prefix}${underline}\n`
  if (d.hint) {
    out += `${prefix}建议：${d.hint}\n`
  }
  return out
}

export function formatAll(diags: Diagnostic[], source: string, sourceForFile?: (file: string) => string): string {
  if (diags.length === 0) return ''
  let errors = 0
  let mainLines: string[] | undefined
  const linesByFile = new Map<string, string[]>()
  const columnsByLine = new Map<string, Set<number>>()
  const snippets = diags.map((d) => {
    if (d.severity === 'error') errors++
    const file = d.filePath ?? d.file
    let lines: string[]
    if (file === undefined || sourceForFile === undefined) {
      lines = mainLines ??= source.split(/\r\n?|\n/)
    } else {
      const cached = linesByFile.get(file)
      lines = cached ?? sourceForFile(file).split(/\r\n?|\n/)
      if (!cached) linesByFile.set(file, lines)
    }
    const line = lines[d.line - 1] ?? ''
    const columns = columnsByLine.get(line)
    if (columns) columns.add(d.col)
    else columnsByLine.set(line, new Set([d.col]))
    return line
  })
  const underlines = new Map<string, Map<number, string>>()
  for (const [line, columns] of columnsByLine) underlines.set(line, lineUnderlines(line, columns))
  const body = diags.map((d, i) => {
    const snippet = snippets[i]
    return formatDiagnosticLine(d, snippet, underlines.get(snippet)!.get(d.col)!)
  }).join('\n')
  const warns = diags.length - errors
  const summary = errors > 0
    ? `共 ${errors} 个错误${warns > 0 ? `，${warns} 个提示` : ''}。`
    : `共 ${warns} 个提示，没有错误。`
  return body + '\n' + summary
}
