import { readFileSync, readdirSync } from 'node:fs'
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { Lexer } from '../src/lexer.ts'
import { parseEditorImports } from '../src/parser.ts'
import { resolveImport } from '../src/loader.ts'

const fileKey = path => process.platform === 'win32' ? path.toLowerCase() : path

function relativeInside(root, path) {
  const name = relative(root, path)
  return name === '..' || name.startsWith('..' + sep) || isAbsolute(name) ? null : name
}

// 以改名前的位置匹配最长路径。批量交换文件名时，一个文件只能移动一次。
export function createPathMapper(moves) {
  const paths = new Map(moves.map(({ from, to }) => [fileKey(from), to]))
  return file => {
    let path = file
    while (true) {
      const target = paths.get(fileKey(path))
      if (target !== undefined) return path === file ? target : join(target, relative(path, file))
      const parent = dirname(path)
      if (parent === path) return file
      path = parent
    }
  }
}

const ignoredDirectories = new Set(['node_modules', 'build', 'dist', 'release', 'Library', 'Temp', 'codemirror', 'tcc'])

export function* renameSources(dir, includeScripts = true) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.name.startsWith('.')) continue
    const full = join(dir, entry.name)
    if (entry.isDirectory() && !ignoredDirectories.has(entry.name)) yield* renameSources(full, includeScripts)
    else if (entry.isFile() && (/\.csayproj$/i.test(entry.name) || (includeScripts && /\.csay$/i.test(entry.name)))) yield full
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

// 先验证 JSON，再只替换路径的字符串字面量。不能把扩展字段的大整数经过 JS 数值重新序列化。
function projectEdits(text, path, nextPath, movedPath) {
  const source = text.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n')
  try { JSON.parse(source) } catch { return [] }
  const edits = []
  const stack = []
  let key
  for (const token of source.matchAll(/"(?:[^"\\]|\\.)*"(?:\s*:)?|[{}\[\]]/g)) {
    const raw = token[0]
    if (raw === '{' || raw === '[') {
      stack.push({ kind: raw, field: key })
      key = undefined
      continue
    }
    if (raw === '}' || raw === ']') { stack.pop(); key = undefined; continue }
    if (raw.endsWith(':')) { key = JSON.parse(raw.slice(0, -1)); continue }
    const parent = stack.at(-1)
    const entry = key === 'entry' && parent?.kind === '{' && (stack.length === 1 ||
      (stack.length === 3 && stack[1].kind === '[' && stack[1].field === 'targets'))
    const list = stack.length === 2 && parent.kind === '[' && ['dependencies', 'resources', 'exclude'].includes(parent.field)
    if (!entry && !list) continue
    const name = JSON.parse(raw).trim().replaceAll('\\', '/')
    if (!name) continue
    const original = resolve(dirname(path), name)
    const target = movedPath(original)
    const root = dirname(nextPath)
    if (resolve(root, name) === target) continue
    const rel = relative(root, target)
    if (!rel || (parent.field !== 'dependencies' && relativeInside(root, target) === null)) continue
    const quoted = JSON.stringify((isAbsolute(name) ? target : rel).split(sep).join('/'))
    edits.push({ start: token.index, end: token.index + raw.length, quoted })
  }
  return edits
}

export function importEdits(text, path, nextPath, movedPath) {
  if (/\.csayproj$/i.test(path)) return projectEdits(text, path, nextPath, movedPath)
  if (!text.includes('引')) return []
  const replacements = []
  let normalized
  for (const { path: name, range, quoted: literal } of parseEditorImports(text, true)) {
    if (!range) continue
    const original = resolveImport(path, name)
    const dependency = movedPath(original)
    if (path === nextPath && original === dependency) continue
    if (resolveImport(nextPath, name) === dependency) continue
    const location = relative(dirname(nextPath), dependency).split(sep).join('/')
    const quoted = JSON.stringify(location).replaceAll('{', '\\{')
    if (!literal && name.includes('.')) {
      // “引 订单 /* 说明 */ .金额”中的注释不属于路径，保留原位。
      normalized ??= text.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n')
      const fragment = normalized.slice(range.start, range.end)
      if (/[\/／]/.test(fragment)) {
        const { tokens } = new Lexer(fragment).tokenize(true)
        for (const token of tokens) {
          if (token.kind === 'eof') break
          replacements.push({ start: range.start + token.range.start, end: range.start + token.range.end,
            quoted: token === tokens[0] ? quoted : '' })
        }
        continue
      }
    }
    replacements.push({ ...range, quoted })
  }
  return replacements
}

export function planImportRename(workspace, from, to, openFiles, includeScripts = true) {
  if (relativeInside(workspace, from) === null) throw new Error('改名的文件必须在当前工作区内。')
  const movedPath = createPathMapper([{ from, to }])
  const buffers = new Map()
  for (const entry of Array.isArray(openFiles) ? openFiles : []) {
    if (typeof entry?.path === 'string') buffers.set(fileKey(resolve(entry.path)), typeof entry.text === 'string' ? entry.text : undefined)
  }
  const changes = []
  for (const file of renameSources(workspace, includeScripts)) {
    const path = movedPath(file)
    const before = readFileSync(file, 'utf8')
    const disk = importEdits(before, file, path, movedPath)
    const key = fileKey(file)
    const buffer = buffers.get(key)
    const edits = buffer === undefined || buffer === before ? disk : importEdits(buffer, file, path, movedPath)
    if (!disk.length && !edits.length) continue
    const after = disk.length ? applyImportRewrites(before, disk) : before
    changes.push({ file, path, before, after, edits, open: buffers.has(key) })
  }
  return changes
}
