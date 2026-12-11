import {
  chmodSync, copyFileSync, cpSync, lstatSync, mkdirSync, mkdtempSync, readFileSync,
  readdirSync, readlinkSync, realpathSync, renameSync, rmSync, statSync, symlinkSync, writeFileSync,
  type BigIntStats,
} from 'node:fs'
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'

const stateName = '.csay-resources.json'
const stateFormat = 'csay-resources-v1'
type CopyMark = [source: string, target: string]

function fileMark(stat: BigIntStats): string {
  return [stat.dev, stat.ino, stat.size, stat.mtimeNs, stat.ctimeNs, stat.mode].join(':')
}

function sameFile(left: BigIntStats, right: BigIntStats): boolean {
  return left.dev === right.dev && left.ino === right.ino &&
    left.size === right.size && left.mtimeNs === right.mtimeNs
}

function pathWithin(parent: string, child: string): boolean {
  const rel = relative(parent, child)
  return rel !== '..' && !rel.startsWith('..' + sep) && !isAbsolute(rel)
}

function loadState(path: string, project: string): { text: string; old: Map<string, CopyMark> } | undefined {
  const info = lstatSync(path, { throwIfNoEntry: false })
  if (!info) return { text: '', old: new Map() }
  if (!info.isFile() || (info.mode & 0o200) === 0) return undefined
  try {
    const text = readFileSync(path, 'utf8')
    const data = JSON.parse(text)
    if (data?.format !== stateFormat || !Array.isArray(data.files)) return undefined
    return { text, old: data.project === project ? new Map(data.files) : new Map() }
  } catch {
    return undefined
  }
}

function replaceFile(staged: string, target: string, output?: BigIntStats): void {
  if (process.platform !== 'win32' || !output?.isFile() || (output.mode & 0o200n) !== 0n) {
    renameSync(staged, target)
    return
  }
  const mode = Number(output.mode & 0o7777n)
  chmodSync(target, mode | 0o200)
  try {
    renameSync(staged, target)
  } catch (error) {
    const current = lstatSync(target, { bigint: true, throwIfNoEntry: false })
    if (current && sameFile(output, current)) chmodSync(target, mode)
    throw error
  }
}

function copySpecial(source: string, staged: string, input: BigIntStats): void {
  try {
    cpSync(source, staged, { recursive: true })
  } catch (error) {
    if (process.platform !== 'win32' || !input.isSymbolicLink() || (error as NodeJS.ErrnoException).code !== 'EPERM') throw error
    const link = resolve(dirname(source), readlinkSync(source))
    // Windows 可在没有创建符号链接权限时复制指向本地目录的连接。
    if (!/^[A-Za-z]:[\\/]/.test(link) || !statSync(link, { throwIfNoEntry: false })?.isDirectory()) throw error
    symlinkSync(link, staged, 'junction')
  }
}

export function syncProjectResources(project: string, resources: string[], buildDir: string, rebuild = false): void {
  if (resources.length === 0 && !lstatSync(join(buildDir, stateName), { throwIfNoEntry: false })) return
  mkdirSync(buildDir, { recursive: true })
  const outputRoot = realpathSync(buildDir)
  const statePath = join(outputRoot, stateName)
  // 资源列表可以显式包含构建目录中的同名文件，此时不把它当作复制记录。
  const state = resources.some(rel => pathWithin(statePath, resolve(outputRoot, rel)))
    ? undefined : loadState(statePath, project)
  const published = new Map<string, CopyMark>()
  let staging: string | undefined
  let sequence = 0
  function stage(path: string): string {
    staging ??= mkdtempSync(join(outputRoot, '.csay-copy-'))
    return join(staging, String(++sequence) + '-' + basename(path))
  }

  function sync(source: string, target: string): void {
    const input = lstatSync(source, { bigint: true })
    const output = lstatSync(target, { bigint: true, throwIfNoEntry: false })
    const key = relative(outputRoot, target)
    const previous = published.get(key) ?? state?.old.get(key)
    if (input.isDirectory()) {
      const names = readdirSync(source)
      if (output?.isFile() && previous && previous[1] !== fileMark(output)) {
        throw new Error('资源已改为目录，构建目录中的同名文件有改动，请先移走：' + target)
      }
      if (output && !output.isDirectory()) rmSync(target, { recursive: true })
      if (!output?.isDirectory()) mkdirSync(target)
      const stale = new Set(output?.isDirectory() ? readdirSync(target) : [])
      for (const name of names) stale.delete(name)
      const caseAliases = stale.size > 0 ? new Map([...stale].map(name => [name.toLowerCase(), name])) : undefined
      for (const name of names) {
        const path = join(target, name)
        const alias = caseAliases?.get(name.toLowerCase())
        if (alias) {
          const from = join(target, alias)
          const old = lstatSync(from, { bigint: true, throwIfNoEntry: false })
          const current = lstatSync(path, { bigint: true, throwIfNoEntry: false })
          if (old && current && sameFile(old, current)) {
            renameSync(from, path)
            stale.delete(alias)
            caseAliases?.delete(name.toLowerCase())
          }
        }
        sync(join(source, name), path)
      }
      // 构建目录也可能包含程序运行后写入的存档。稍后只清理本工具复制的文件。
      return
    }

    if (output?.isDirectory() && readdirSync(target).length > 0) {
      throw new Error('资源已改为文件，构建目录中的同名目录还有内容，请先移走：' + target)
    }
    if (input.isFile()) {
      const sourceMark = fileMark(input)
      if (previous && output?.isFile()) {
        if (previous[1] !== fileMark(output)) {
          if (previous[0] !== sourceMark) throw new Error('源资源和构建目录中的副本都已修改，请先合并或移走副本：' + target)
          published.set(key, previous)
          return
        }
        if (!rebuild && previous[0] === sourceMark) {
          published.set(key, previous)
          return
        }
      }
    } else if (!rebuild && input.isSymbolicLink() && output?.isSymbolicLink() &&
        readlinkSync(target) === resolve(dirname(source), readlinkSync(source))) {
      return
    }

    const temporary = stage(target)
    if (input.isFile()) {
      copyFileSync(source, temporary)
      chmodSync(temporary, Number(input.mode & 0o7777n))
      // 源文件在复制期间变化时保留上一次发布的副本。
      const after = lstatSync(source, { bigint: true })
      if (fileMark(after) !== fileMark(input)) throw new Error('资源在复制期间发生变化：' + source)
    } else {
      copySpecial(source, temporary, input)
    }

    const staged = lstatSync(temporary, { bigint: true })
    if (output && (!output.isFile() || !input.isFile())) {
      rmSync(target, { recursive: true })
      renameSync(temporary, target)
    } else {
      replaceFile(temporary, target, output)
    }
    if (state && input.isFile()) {
      const final = lstatSync(target, { bigint: true })
      if (final.isFile() && sameFile(staged, final)) published.set(key, [fileMark(input), fileMark(final)])
    }
  }

  let complete = false
  try {
    for (const rel of resources) {
      const source = resolve(project, rel)
      const target = resolve(outputRoot, rel)
      if (source === project || target === outputRoot || !pathWithin(project, source) || !pathWithin(outputRoot, target)) {
        throw new Error('项目资源路径超出项目或构建目录：' + rel)
      }

      let parent = dirname(target)
      while (!lstatSync(parent, { throwIfNoEntry: false })) parent = dirname(parent)
      const actualParent = realpathSync(parent)
      const actualTarget = resolve(actualParent, relative(parent, target))
      const actualSource = join(realpathSync(dirname(source)), basename(source))
      if (!pathWithin(outputRoot, actualTarget) || pathWithin(actualSource, actualTarget) || pathWithin(actualTarget, actualSource)) {
        throw new Error('项目资源与构建输出路径重叠：' + rel)
      }
      mkdirSync(dirname(target), { recursive: true })
      sync(source, target)
    }

    if (state) {
      const outputKey = (path: string) => process.platform === 'win32' ? path.toLowerCase() : path
      const included = new Set([...published.keys()].map(outputKey))
      for (const [key, previous] of state.old) {
        if (included.has(outputKey(key))) continue
        const target = resolve(outputRoot, key)
        if (target === outputRoot || !pathWithin(outputRoot, target)) continue
        const output = lstatSync(target, { bigint: true, throwIfNoEntry: false })
        if (output?.isFile() && pathWithin(outputRoot, realpathSync(target))) {
          if (fileMark(output) === previous[1]) rmSync(target)
          else published.set(key, previous)
        }
      }
    }
    complete = true
  } finally {
    try {
      if (state) {
        const files = complete ? published : new Map([...state.old, ...published])
        const text = JSON.stringify({ format: stateFormat, project, files: [...files] })
        if (text !== state.text) {
          const temporary = stage(statePath)
          writeFileSync(temporary, text, 'utf8')
          renameSync(temporary, statePath)
        }
      }
    } finally {
      if (staging) rmSync(staging, { recursive: true, force: true })
    }
  }
}
