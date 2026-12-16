type PinyinForms = { full: string; initials: string; parts: string[] }
export function pinyinForms(candidate: string): PinyinForms | null
export function mixedPinyinSuffix(query: string, candidate: string, forms: PinyinForms, complete?: boolean): string | null
export function pinyinPrefix(query: string, candidate: string, complete?: boolean): { kind: 'pinyin'; filterText: string; score: number } | null
