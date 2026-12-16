import { createNameMatcher } from './name-match.js'
import { pinyinPrefix } from './pinyin.js'
import { type SourceRows, utf16Offset } from './text-position.ts'
import type { Diagnostic } from './token.ts'

export type NameCorrection = Pick<Diagnostic, 'hint' | 'range' | 'quickFix'>
export interface RankedName { name: string; score: number }

// 补全允许只写开头，诊断中的拼音替换须覆盖整个标识符。
export function correctionMatcher(name: string) {
  if (name.length < 2) return createNameMatcher(name)
  return createNameMatcher(name, (query, candidate) => pinyinPrefix(query, candidate, true))
}

export function offerName(matches: RankedName[], name: string, score: number): void {
  const index = matches.findIndex(entry => score < entry.score ||
    (score === entry.score && name.localeCompare(entry.name, 'zh') < 0))
  if (index < 0) {
    if (matches.length < 3) matches.push({ name, score })
  } else {
    matches.splice(index, 0, { name, score })
    if (matches.length > 3) matches.pop()
  }
}

export function suggestName(rows: SourceRows, name: string, line: number, col: number, matches: RankedName[]): NameCorrection {
  const best = matches[0]
  if (!best) return {}
  const likely = matches.filter(match => match.score <= best.score + 3)
  const clearBest = likely.length === 1 || likely[1].score - best.score >= 2
  const hint = clearBest ? `是否想写「${best.name}」？` : `可能是${likely.map(item => `「${item.name}」`).join('、')}`
  const row = rows.at(line)
  if (row === undefined) return { hint }
  const ch = utf16Offset(row.text, col - 1)
  if (row.text.slice(ch, ch + name.length) !== name) return { hint }
  const start = row.offset + ch
  const range = { start, end: start + name.length }
  return clearBest ? { hint, range, quickFix: { kind: 'replace', ...range, text: best.name } } : { hint, range }
}
