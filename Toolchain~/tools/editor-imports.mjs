import { readFileSync, readdirSync } from 'node:fs'
import { dirname, extname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { Lexer } from '../src/lexer.ts'
import { resolveImport } from '../src/loader.ts'

function relativeInside(root, path) {
  const name = relative(root, path)
  return name === '..' || name.startsWith('..' + sep) || isAbsolute(name) ? null : name
}

function movedPath(path, from, to) {
  const name = relativeInside(from, path)
  return name === null ? path : join(to, name)
}

const ignoredDirectories = new Set(['node_modules', 'build', 'dist', 'release', 'Library', 'Temp'])

function* scriptsAt(dir) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.name.startsWith('.')) continue
    const full = join(dir, entry.name)
    if (entry.isDirectory() && !ignoredDirectories.has(entry.name)) yield* scriptsAt(full)
    else if (entry.isFile() && extname(entry.name) === '.csay') yield full
  }
}

function applyImportRewrites(text, replacements) {
  let shift = text.charCodeAt(0) === 0xFEFF ? 1 : 0
  let crlf = text.indexOf('\r\n', shift)
  function originalOffset(offset) {
    while (crlf >= 0 && crlf < offset + shift) {
      shift++
      crlf = text.indexOf('\r\n', crlf + 2)
    }
    return offset + shift
  }
  let rewritten = ''
  let cursor = 0
  for (const change of replacements) {
    rewritten += text.slice(cursor, originalOffset(change.start)) + change.quoted
    cursor = originalOffset(change.end)
  }
  return rewritten + text.slice(cursor)
}

function rewriteImports(text, path, nextPath, from, to) {
  if (!text.includes('引')) return text
  const lexer = new Lexer(text)
  const replacements = []
  let token = lexer.nextToken(true)
  while (token.kind === 'keyword' && token.text === '引') {
    const first = lexer.nextToken()
    let last = first
    let name
    if (first.kind === 'string' && first.segments?.length === 1 && first.segments[0].kind === 'text') {
      name = first.segments[0].text
      token = lexer.nextToken()
    } else if (first.kind === 'ident') {
      name = first.text
      token = lexer.nextToken()
      while (token.text === '.') {
        const segment = lexer.nextToken()
        if (segment.kind !== 'ident') break
        last = segment
        name += '.' + last.text
        token = lexer.nextToken()
      }
    } else break
    if (token.text === ';') token = lexer.nextToken()
    const dependency = movedPath(resolveImport(path, name), from, to)
    if (relative(resolveImport(nextPath, name), dependency) === '') continue
    const location = relative(dirname(nextPath), dependency).split(sep).join('/')
    const quoted = JSON.stringify(location).replaceAll('{', '\\{')
    replacements.push({ start: first.range.start, end: last.range.end, quoted })
  }
  if (!replacements.length) return text
  // 只有改写候选才验证文件余下的词法，避免处理有词法错误的文件。
  while (token.kind !== 'eof') token = lexer.nextToken(false)
  if (lexer.diagnostics.some(diagnostic => diagnostic.severity === 'error')) return text
  return applyImportRewrites(text, replacements)
}

export function planImportRename(workspace, from, to, openFiles) {
  if (relativeInside(workspace, from) === null) throw new Error('改名的文件必须在当前工作区内。')
  const buffers = new Map()
  for (const entry of Array.isArray(openFiles) ? openFiles : []) {
    if (typeof entry?.path === 'string' && typeof entry.text === 'string') buffers.set(resolve(entry.path), entry.text)
  }
  const changes = []
  for (const file of scriptsAt(workspace)) {
    const path = movedPath(file, from, to)
    const before = readFileSync(file, 'utf8')
    const after = rewriteImports(before, file, path, from, to)
    const buffer = buffers.get(file)
    const nextBuffer = buffer === undefined ? undefined : rewriteImports(buffer, file, path, from, to)
    if (before !== after || buffer !== nextBuffer) changes.push({ file, path, before, after, buffer, nextBuffer })
  }
  return changes
}
