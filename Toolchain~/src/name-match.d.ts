type NameMatch = { kind: 'prefix' | 'typo' | 'homophone'; score: number }
export function createNameMatcher(input: string): (candidate: string) => NameMatch | null
export function matchName(input: string, candidate: string): NameMatch | null
export function readDottedName(text: string): { parts: string[]; ends: number[] } | null
export function dottedNameAt(line: string, column: number): { parts: string[]; ends: number[]; start: number; end: number } | null
