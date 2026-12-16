import { readFileSync } from 'node:fs'
import { isAbsolute, relative, resolve, sep } from 'node:path'
import { KEYWORDS } from '../src/token.ts'
import lexical from '../src/lexical-rules.cjs'
import { findReferences } from './符号索引.mjs'
import { replaceSourceFile } from './editor-source-file.mjs'

export function planRename(entry, source, line, col, next, workspace, sourceOverride, extraFiles) {
  if (!new RegExp('^' + lexical.identifier + '$', 'u').test(next) || KEYWORDS.has(next)) {
    throw new Error('请使用有效的标识符，不能使用关键字')
  }
  const snapshots = new Map()
  const found = findReferences(entry, source, line, col, workspace, {
    sourceOverride, extraFiles, renameTo: next, limit: Infinity, snapshots,
  })
  const name = found.name
  if (!found.definition) throw new Error('没有找到「' + (name || '当前名字') + '」的定义')
  if (found.definition.kind === 'file') throw new Error('请在文件树中重命名文件')
  if (name === next) throw new Error('新名字和旧名字相同')
  if (!found.refs.some(ref => ref.definition) ||
      !found.refs.some(ref => relative(entry, ref.file) === '' && ref.line === line && ref.col === found.word.start)) {
    throw new Error('当前位置无法确认对应的代码标识符，请重新选择')
  }
  const root = workspace ? resolve(workspace) : resolve(entry, '..')
  const groups = new Map()
  for (const ref of found.refs) {
    const path = relative(root, ref.file)
    if (path.startsWith('..' + sep) || isAbsolute(path) || !/\.csay$/i.test(ref.file)) {
      throw new Error('引用超出当前工作区，请打开共同的上级目录：' + ref.file)
    }
    if (!groups.has(ref.file)) groups.set(ref.file, { file: ref.file, source: snapshots.get(ref.file), refs: [] })
    groups.get(ref.file).refs.push(ref)
  }
  return { name, groups, count: found.total }
}

const normalize = text => text.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n')

// 按原文件一次扫描，编辑器偏移不计文件头的 BOM 和 CRLF 中的 CR。
function renameOffsets(before, name, refs, staged) {
  const breaks = /\r\n?|\n/g
  const offsets = []
  let removed = staged && before.startsWith('\uFEFF') ? 1 : 0
  let row = 1, offset = 0, cursor = 0
  for (const { line, col } of refs) {
    while (row < line) {
      const match = breaks.exec(before)
      if (!match) throw new Error('名字位置已变化，请重新查找引用')
      if (staged && match[0].length === 2) removed++
      offset = breaks.lastIndex
      row++
    }
    const start = offset + col - 1
    if (start < cursor || !before.startsWith(name, start)) throw new Error('名字位置已变化，请重新查找引用')
    offsets.push(start - removed)
    cursor = start + name.length
  }
  return offsets
}

function applyRefs(before, name, next, offsets) {
  const parts = []
  let cursor = 0
  for (const start of offsets) {
    parts.push(before.slice(cursor, start), next)
    cursor = start + name.length
  }
  parts.push(before.slice(cursor))
  return parts.join('')
}

export function renameSymbol(entry, source, line, col, next, workspace, options = {}) {
  const current = resolve(entry)
  const original = options.staged ? source : readFileSync(current, 'utf8')
  if (!options.staged && normalize(source) !== normalize(original)) return { error: '当前文件已更改，请先刷新或保存后重试' }
  const bom = Number(original.startsWith('\uFEFF')) - Number(source.startsWith('\uFEFF'))
  const { name, groups, count } = planRename(current, original, line, line === 1 ? col + bom : col, next, workspace,
    options.staged ? options.sourceOverride : undefined, options.extraFiles)
  const writes = []
  const changed = []
  let entryContent
  for (const { file, source: before, refs } of groups.values()) {
    const disk = readFileSync(file, 'utf8')
    if (disk !== before && !(options.staged && (relative(current, file) === '' || options.sourceOverride?.(file) !== undefined)))
      throw new Error('文件已在其他窗口修改：' + file)
    const offsets = renameOffsets(before, name, refs, options.staged)
    if (options.staged) {
      changed.push({ file, count: refs.length, offsets, ...options.describe(file, disk) })
      continue
    }
    const after = applyRefs(before, name, next, offsets)
    writes.push({ file, before, after })
    changed.push({ file, count: refs.length, ...options.describe?.(file, disk, after) })
    if (!options.describe && relative(current, file) === '') entryContent = normalize(after)
  }
  if (options.staged) return { ok: true, staged: true, count, changed }
  const completed = []
  try {
    for (const change of writes) {
      replaceSourceFile(change.file, change.before, change.after)
      completed.push(change)
    }
  } catch (error) {
    const failures = []
    for (const { file, before, after } of completed.reverse()) {
      try { replaceSourceFile(file, after, before) }
      catch (rollback) { failures.push(file + '：' + rollback.message) }
    }
    if (failures.length) throw new Error(error.message + '，以下文件未能回退：' + failures.join('、'))
    throw error
  }
  return { ok: true, count, entryContent, changed }
}
