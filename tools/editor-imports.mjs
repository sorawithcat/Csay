import { readFileSync, readdirSync } from 'node:fs'
import { dirname, extname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { tokenize } from '../src/lexer.ts'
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

function originalOffsets(text) {
  const offsets = []
  for (let i = text.charCodeAt(0) === 0xFEFF ? 1 : 0; i < text.length; i++) {
    offsets.push(i)
    if (text[i] === '\r' && text[i + 1] === '\n') i++
  }
  offsets.push(text.length)
  return offsets
}

function rewriteImports(text, path, nextPath, from, to) {
  if (!text.includes('引')) return text
  const { tokens, diags } = tokenize(text, true)
  if (diags.some((d) => d.severity === 'error')) return text
  const replacements = []
  let index = 0
  while (tokens[index]?.kind === 'keyword' && tokens[index].text === '引') {
    const first = tokens[++index]
    let last = first
    let name
    if (first.kind === 'string' && first.segments?.length === 1 && first.segments[0].kind === 'text') {
      name = first.segments[0].text
      index++
    } else if (first.kind === 'ident') {
      name = first.text
      index++
      while (tokens[index]?.text === '.' && tokens[index + 1]?.kind === 'ident') {
        last = tokens[index + 1]
        name += '.' + last.text
        index += 2
      }
    } else break
    if (tokens[index]?.text === ';') index++
    const dependency = movedPath(resolveImport(path, name), from, to)
    if (relative(resolveImport(nextPath, name), dependency) === '') continue
    const location = relative(dirname(nextPath), dependency).split(sep).join('/')
    const quoted = JSON.stringify(location).replaceAll('{', '\\{')
    replacements.push({ start: first.range.start, end: last.range.end, quoted })
  }
  if (!replacements.length) return text
  const offsets = originalOffsets(text)
  for (const change of replacements.reverse()) {
    text = text.slice(0, offsets[change.start]) + change.quoted + text.slice(offsets[change.end])
  }
  return text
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
