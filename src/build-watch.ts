import { statSync, watch, type BigIntStats, type FSWatcher } from 'node:fs'
import { dirname, join } from 'node:path'
import { defaultProjectFile, projectFile, projectPathKey } from './project-paths.ts'
import { inputMark, type NativeRecordMemo } from './native-cache.ts'
import { startTiming } from './timings.ts'

function stamp(file: string, known?: BigIntStats): string {
  try {
    const stat = known ?? statSync(file, { bigint: true, throwIfNoEntry: false })
    if (!stat) return 'missing'
    return inputMark(stat)
  } catch (error) {
    // 保存过程中某些文件会短暂不可读，状态恢复后要重试。
    return 'error:' + (error as NodeJS.ErrnoException).code
  }
}

type Snapshot = Map<string, string>
type Target = { inputs: Snapshot; outputs: Snapshot; diagnostics: string | null }

/** 一轮只保留本次读过的路径，新的依赖图替换旧图。 */
export class BuildWatch {
  readonly inputs: Snapshot = new Map()
  readonly changedSources = new Set<string>()
  onSource?: (path: string) => void
  readonly nativeRecords: NativeRecordMemo = new Map()
  readonly resourceDirs = new Set<string>()
  private projectDirs = new Map<string, { mark: string; selected?: string }>()
  private observed = new Set<string>()
  private previous = new Map<string, Target>()
  private next = new Map<string, Target>()

  begin(): void {
    this.inputs.clear()
    this.resourceDirs.clear()
    this.projectDirs.clear()
    this.observed.clear()
  }

  track(path: string, stat?: BigIntStats): void {
    if (stat?.isDirectory()) this.resourceDirs.add(path)
    if (!this.observed.has(path)) this.inputs.set(path, stamp(path, stat))
  }

  selectProject(dir: string): string {
    const standard = join(dir, defaultProjectFile)
    this.track(standard)
    if (this.inputs.get(standard) !== 'missing') return standard
    // 没有默认项目时，候选数量也影响选择。即使本轮有歧义，也继续观察该目录。
    const search: { mark: string; selected?: string } = { mark: stamp(dir) }
    this.projectDirs.set(dir, search)
    search.selected = projectFile(dir)
    return search.selected
  }

  selectionChanged(dir: string): boolean {
    const search = this.projectDirs.get(dir)
    if (!search) return false
    const mark = stamp(dir)
    if (search.mark === mark) return false
    search.mark = mark
    let selected: string | undefined
    try { selected = projectFile(dir) } catch { /* 多个候选时仍然无法选中 */ }
    return selected !== search.selected
  }

  private record(path: string, value: string): void {
    // 一个输入可以被多个目标读取。保留首次读取时的版本，避免后续读取掩盖中途保存。
    if (this.observed.has(path)) return
    this.onSource?.(path)
    this.inputs.set(path, value)
    this.observed.add(path)
  }

  observeNative(inputs: [string, string][]): void {
    // 复用校验原生产物时实际读到的版本，避免二次读取恰好跨过一次保存。
    for (const [path, mark] of inputs) this.record(path, mark)
  }

  target(key: string) {
    const inputs: Snapshot = new Map()
    const source = (path: string) => {
      if (inputs.has(path)) return
      const mark = stamp(path)
      inputs.set(path, mark)
      this.record(path, mark)
    }
    const previous = this.previous.get(key)
    return {
      source,
      reuse: () => {
        if (!previous) return
        for (const [path, before] of previous.inputs) if (this.changedSources.has(path) || stamp(path) !== before) return
        for (const [path, before] of previous.outputs) if (stamp(path) !== before) return
        for (const [path, value] of previous.inputs) this.record(path, value)
        this.next.set(key, previous)
        return previous.diagnostics
      },
      save: (diagnostics: string | null, outputs: string[]) => {
        this.next.set(key, { inputs, outputs: new Map(outputs.map(path => [path, ''])), diagnostics })
      },
    }
  }

  finish(ok: boolean): void {
    // 暂存的脚本到项目提交后才有最终文件标识。失败时不得沿用尚未提交的结果。
    if (ok) {
      this.changedSources.clear()
      for (const target of this.next.values()) {
        for (const [file, value] of target.outputs) {
          if (value) continue
          const mark = stamp(file)
          if (mark === 'missing' || mark.startsWith('error:')) {
            this.next.clear()
            break
          }
          target.outputs.set(file, mark)
        }
      }
    } else this.next.clear()
    this.previous = this.next
    this.next = new Map()
  }
}

export async function watchBuild(build: (cycle: BuildWatch) => Promise<number>): Promise<number> {
  const cycle = new BuildWatch()
  const folders = new Map<string, FSWatcher>()
  const notified = new Set<string>()
  let paths = new Map<string, string>()
  const sources = new Set<string>()
  cycle.onSource = path => {
    if (sources.has(path)) return
    sources.add(path)
    paths.set(projectPathKey(path), path)
    listen(dirname(path))
  }
  let busy = false
  let stopped = false
  let pending: ReturnType<typeof setTimeout> | undefined
  let round = 0
  let pollPaths: Iterator<string> | undefined

  function changed(path: string): boolean {
    return cycle.inputs.get(path) !== stamp(path) ||
      (path.endsWith(defaultProjectFile) && cycle.selectionChanged(dirname(path)))
  }

  function schedule(): void {
    if (busy || stopped) return
    if (pending) pending.refresh()
    else pending = setTimeout(rebuild, 8)
  }

  function inspect(): void {
    if (busy || stopped || pending) return
    for (const path of cycle.inputs.keys()) {
      if (changed(path)) { schedule(); return }
    }
  }

  // 定时检查只补充可能遗漏的文件通知，分批处理大型资源目录。
  function poll(): void {
    if (busy || stopped || pending) return
    pollPaths ??= cycle.inputs.keys()
    const end = performance.now() + 3
    do {
      const item = pollPaths.next()
      if (item.done) { pollPaths = undefined; return }
      if (changed(item.value)) { schedule(); return }
    } while (performance.now() < end)
  }

  function subscribe(): void {
    pollPaths = undefined
    paths = new Map()
    for (const path of sources) if (!cycle.inputs.has(path)) sources.delete(path)
    const wanted = new Set(cycle.resourceDirs)
    for (const path of cycle.inputs.keys()) {
      paths.set(projectPathKey(path), path)
      wanted.add(dirname(path))
    }
    for (const [dir, handle] of folders) {
      if (wanted.has(dir)) continue
      handle.close()
      folders.delete(dir)
    }
    for (const dir of wanted) listen(dir)
  }

  // 在首次读取源码时就监听父目录，覆盖构建后命令的修改和临时文件替换。
  function listen(dir: string): void {
    if (stopped || folders.has(dir)) return
    try {
      const handle = watch(dir, (_event, name) => {
        if (stopped) return
        if (!name) return inspect()
        const path = paths.get(projectPathKey(join(dir, name)))
        if (path && (sources.has(path) || /\.csayproj$/i.test(path))) {
          // 同一时间刻度内可以有多次等长保存。编译中收到的通知交给下一轮。
          notified.add(path)
          schedule()
          return
        }
        if (busy) return
        if (path && changed(path)) schedule()
        else if (/\.csayproj$/i.test(name) && cycle.selectionChanged(dir)) schedule()
        else if (cycle.inputs.has(dir) && changed(dir)) schedule()
      })
      folders.set(dir, handle)
      handle.on('error', () => {
        handle.close()
        if (folders.get(dir) === handle) folders.delete(dir)
        inspect()
      })
    } catch {
      // 父目录尚未创建或文件系统不支持通知时仍有定时检查。
    }
  }

  async function rebuild(): Promise<void> {
    pending = undefined
    if (stopped || busy) return
    busy = true
    const start = performance.now()
    const timing = startTiming('watch-build')
    for (const path of notified) cycle.changedSources.add(path)
    notified.clear()
    cycle.begin()
    let status = 1
    try {
      status = await build(cycle)
    } catch (error) {
      console.error(error instanceof Error ? error.message : String(error))
    }
    cycle.finish(status === 0)
    if (stopped) return
    subscribe()
    busy = false
    // 首次订阅前的改动以及编译期间的连续保存不能漏掉。
    for (const path of notified) if (!cycle.inputs.has(path)) notified.delete(path)
    if (notified.size) schedule()
    else inspect()
    round++
    timing?.({ round, status, inputs: cycle.inputs.size })
    console.log(`监听第 ${round} 轮${status ? '失败' : '完成'}，${(performance.now() - start).toFixed(1)} ms，正在等待修改。`)
  }

  const timer = setInterval(poll, 500)
  function stop(code: number): void {
    stopped = true
    process.exitCode = code
    clearInterval(timer)
    if (pending) clearTimeout(pending)
    for (const handle of folders.values()) handle.close()
  }
  process.once('SIGINT', () => stop(130))
  process.once('SIGTERM', () => stop(143))
  if (process.connected) process.once('disconnect', () => stop(0))
  console.log('自动构建已启动。按 Ctrl+C 停止。')
  await rebuild()
  return process.exitCode === undefined ? 0 : Number(process.exitCode)
}
