const surrogatePair = /[\uD800-\uDBFF][\uDC00-\uDFFF]/g

/** 原文使用 LF。只有光标行前后的内容都没变时才沿用行索引，偏移按跳过 BOM 后的文本计算。 */
export function updateSourceLine(text: string, row: number, before: string, lines: string[], rows: number[]) {
  if (row < 0 || row >= lines.length || text.startsWith('\uFEFF') !== before.startsWith('\uFEFF')) return
  const start = rows[row] - rows[0]
  const tail = rows[row + 1] - rows[0] - 1
  const delta = text.length - before.length
  const end = tail + delta
  if (end < start || text.slice(0, start) !== before.slice(0, start) ||
      text.slice(end) !== before.slice(tail) || text.slice(start, end).includes('\n')) return
  const next = lines.slice()
  next[row] = text.slice(start, end)
  const starts = delta ? rows.slice() : rows
  if (delta) for (let i = row + 1; i < starts.length; i++) starts[i] += delta
  return { lines: next, rows: starts }
}

/** 名称检查和类型检查共享。只有需要定位修复时才扫描到指定行。 */
export class SourceRows {
  private source: string
  private ends = /\r\n?|\n/g
  private firstLine = 1
  private anchor?: number
  private starts: number[] = []
  private offsets: number[] = []

  constructor(source: string, firstLine = 1, anchor?: number) {
    this.source = source
    this.firstLine = firstLine
    this.anchor = anchor
  }

  at(line: number): { text: string; offset: number } | undefined {
    if (line < this.firstLine) {
      this.starts.length = this.offsets.length = 0
      this.firstLine = 1
      this.anchor = undefined
    }
    if (!this.starts.length) {
      const bom = this.source.charCodeAt(0) === 0xfeff ? 1 : 0
      let start = bom
      // 解析器的偏移按 LF 计算。普通编辑可从块首行开始定位，CRLF 则沿用逐行换算。
      if (this.anchor !== undefined && !this.source.includes('\r')) {
        start = Math.max(bom, this.source.lastIndexOf('\n', this.anchor + bom) + 1)
      } else this.firstLine = 1
      this.starts.push(start)
      this.offsets.push(start - bom)
      this.anchor = undefined
    }
    line -= this.firstLine - 1
    while (this.starts.length <= line) {
      const i = this.starts.length - 1
      const start = this.starts[i]
      if (start > this.source.length) break
      this.ends.lastIndex = start
      const match = this.ends.exec(this.source)
      const end = match?.index ?? this.source.length
      this.starts.push(match ? this.ends.lastIndex : end + 1)
      this.offsets.push(this.offsets[i] + end - start + 1)
    }
    if (line <= 0 || line >= this.starts.length) return undefined
    const offset = this.offsets[line - 1]
    return { text: this.source.slice(this.starts[line - 1], this.starts[line - 1] + this.offsets[line] - offset - 1), offset }
  }
}

/** 把一行内从零开始的码点下标转换成 UTF-16 偏移。 */
export function utf16Offset(text: string, codePoints: number): number {
  let offset = Math.min(text.length, Math.max(0, codePoints))
  surrogatePair.lastIndex = 0
  while (offset < text.length) {
    const pair = surrogatePair.exec(text)
    if (!pair || pair.index >= offset) break
    offset++
  }
  return offset
}
