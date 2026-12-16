type NameMatch = { kind: 'prefix' | 'typo' | 'homophone'; score: number }
type PinyinMatch = { kind: 'pinyin'; score: number; filterText: string }
export function isPinyinQuery(word: string): boolean
export function spellingLiteral(word: string): string
export function hanNameFilter(input: string): ((candidate: string) => boolean) | undefined
export class MemberRankCache<T> {
  readonly size: number
  get(key: string): T[] | undefined
  set(key: string, matches: T[]): void
}
export function hanCandidates<K extends string, T extends Record<K, string>>(input: string, symbols: T[], field: K): T[]
export function createListMatcher<K extends string, T extends Record<K, string>>(input: string, symbols: T[], field: K, phoneticPrefix?: (query: string, candidate: string) => PinyinMatch | null): (candidate: string, index: number) => NameMatch | PinyinMatch | null
export function createNameMatcher(input: string): (candidate: string, entry?: object) => NameMatch | null
export function createNameMatcher(input: string, phoneticPrefix: (query: string, candidate: string) => PinyinMatch | null): (candidate: string, entry?: object) => NameMatch | PinyinMatch | null
export function matchName(input: string, candidate: string): NameMatch | null
export function readDottedName(text: string): { parts: string[]; ends: number[] } | null
export function dottedNameAt(line: string, column: number): { parts: string[]; ends: number[]; start: number; end: number } | null
