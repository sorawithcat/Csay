export function matchName(input: string, candidate: string): { kind: 'prefix' | 'typo'; score: number } | null
export function readDottedName(text: string): { parts: string[]; ends: number[] } | null
export function dottedNameAt(line: string, column: number): { parts: string[]; ends: number[]; start: number; end: number } | null
