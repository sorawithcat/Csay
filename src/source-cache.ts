import { readFileSync, statSync, type BigIntStats } from 'node:fs'
import { parse } from './parser.ts'

type Syntax = ReturnType<typeof parse>

// 解析结果由普通对象和数组组成。依赖的语义标注留在本次编译的副本上。
function cloneSyntax<T>(node: T): T {
  if (node === null || typeof node !== 'object') return node
  if (Array.isArray(node)) return node.map(cloneSyntax) as T
  const copy = {} as T
  for (const key in node) copy[key] = cloneSyntax(node[key])
  return copy
}

export function createDependencyCache(maxFiles: number, quickFixes = false) {
  const entries = new Map<string, { stat: BigIntStats; source: string; syntax?: Syntax }>()
  const maxSourceLength = 512 * 1024
  let sourceLength = 0

  function read(path: string, stat = statSync(path, { bigint: true })): { source: string; stat: BigIntStats } {
    const cached = entries.get(path)
    if (cached) {
      entries.delete(path)
      const previous = cached.stat
      if (stat.ino !== 0n && previous.dev === stat.dev && previous.ino === stat.ino && previous.size === stat.size &&
          previous.mtimeNs === stat.mtimeNs && previous.ctimeNs === stat.ctimeNs) {
        entries.set(path, cached)
        return { source: cached.source, stat }
      }
      sourceLength -= cached.source.length
    }
    const source = readFileSync(path, 'utf8')
    if (!stat.isFile() || stat.ino === 0n || source.length > maxSourceLength) return { source, stat }
    for (const [file, entry] of entries) {
      if (entries.size < maxFiles && sourceLength + source.length <= maxSourceLength) break
      entries.delete(file)
      sourceLength -= entry.source.length
    }
    entries.set(path, { stat, source })
    sourceLength += source.length
    return { source, stat }
  }

  function parseDependency(path: string, source: string): Syntax {
    const cached = entries.get(path)
    if (!cached) return parse(source, quickFixes, quickFixes)
    cached.syntax ??= parse(source, quickFixes, quickFixes)
    return cloneSyntax(cached.syntax)
  }

  return { read, parseDependency }
}
