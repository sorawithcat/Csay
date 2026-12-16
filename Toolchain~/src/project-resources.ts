import {
  chmodSync, copyFileSync, cpSync, lstatSync, mkdirSync, mkdtempSync, readFileSync,
  readdirSync, readlinkSync, realpathSync, renameSync, rmdirSync, rmSync, statSync, symlinkSync, writeFileSync,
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

export function syncProjectResources(project: string, resources: string[], buildDir: string, rebuild = false,
  observe?: (source: string, stat: BigIntStats) => void, publish?: () => void): void {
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

  // 仅暂存本轮被替换或移除的资源。发布失败时逆序恢复，保留运行期间另写的文件。
  const undo: (() => void)[] = []
  let preserve = false
  let refreshState = false
  function reserve(target: string, output: BigIntStats): void {
    const backup = stage(target)
    renameSync(target, backup)
    undo.push(() => {
      if (lstatSync(target, { throwIfNoEntry: false })) throw new Error('回退路径已占用：' + target)
      renameSync(backup, target)
      const previous = state?.old.get(relative(outputRoot, target))
      if (!previous || previous[1] !== fileMark(output)) return
      // 移回旧文件可能改变 ctime，更新复制记录，避免下一次被误判为用户修改。
      const restored = lstatSync(target, { bigint: true })
      if (sameFile(output, restored) && previous[1] !== fileMark(restored)) {
        previous[1] = fileMark(restored)
        refreshState = true
      }
    })
  }
  function install(source: string, target: string, output?: BigIntStats): BigIntStats {
    if (output) reserve(target, output)
    renameSync(source, target)
    const installed = lstatSync(target, { bigint: true })
    undo.push(() => {
      const current = lstatSync(target, { bigint: true, throwIfNoEntry: false })
      if (!current) return
      if (fileMark(installed) !== fileMark(current)) throw new Error('资源在发布后被修改：' + target)
      rmSync(target)
    })
    return installed
  }
  function createDirectory(target: string): void {
    mkdirSync(target)
    undo.push(() => {
      if (lstatSync(target, { throwIfNoEntry: false })?.isDirectory() && !readdirSync(target).length) rmdirSync(target)
    })
  }
  function sync(source: string, target: string): void {
    const input = lstatSync(source, { bigint: true })
    if (!input.isSymbolicLink()) observe?.(source, input)
    const output = lstatSync(target, { bigint: true, throwIfNoEntry: false })
    const key = relative(outputRoot, target)
    const previous = published.get(key) ?? state?.old.get(key)
    if (input.isDirectory()) {
      const names = readdirSync(source)
      if (output?.isFile() && previous && previous[1] !== fileMark(output)) {
        throw new Error('资源已改为目录，构建目录中的同名文件有改动，请先移走：' + target)
      }
      if (output && !output.isDirectory()) reserve(target, output)
      if (!output?.isDirectory()) createDirectory(target)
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
            undo.push(() => renameSync(path, from))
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
    const final = install(temporary, target, output)
    if (state && input.isFile()) {
      if (final.isFile() && sameFile(staged, final)) published.set(key, [fileMark(input), fileMark(final)])
    }
  }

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
      const missing: string[] = []
      for (let path = dirname(target); path !== parent; path = dirname(path)) missing.push(path)
      for (const path of missing.reverse()) createDirectory(path)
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
          if (fileMark(output) === previous[1]) reserve(target, output)
          else published.set(key, previous)
        }
      }
    }
    if (state) {
      const text = JSON.stringify({ format: stateFormat, project, files: [...published] })
      if (text !== state.text) {
        const temporary = stage(statePath)
        writeFileSync(temporary, text, 'utf8')
        install(temporary, statePath, lstatSync(statePath, { bigint: true, throwIfNoEntry: false }))
      }
    }
    publish?.()
  } catch (error) {
    const failures: string[] = []
    for (const revert of undo.reverse()) {
      try { revert() } catch (failure) { failures.push(String(failure)) }
    }
    if (refreshState && state && !failures.length) {
      try {
        const temporary = stage(statePath)
        writeFileSync(temporary, JSON.stringify({ format: stateFormat, project, files: [...state.old] }), 'utf8')
        renameSync(temporary, statePath)
      } catch (failure) { failures.push(String(failure)) }
    }
    if (failures.length) {
      preserve = true
      throw new Error(`${error}。部分资源无法还原，备份位于 ${staging}。${failures.join('，')}`)
    }
    throw error
  } finally {
    if (staging && !preserve) rmSync(staging, { recursive: true, force: true, maxRetries: 3 })
  }
}
