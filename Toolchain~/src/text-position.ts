const surrogatePair = /[\uD800-\uDBFF][\uDC00-\uDFFF]/g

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
