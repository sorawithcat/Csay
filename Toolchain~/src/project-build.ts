import { copyFileSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync } from 'node:fs'
import { basename, join } from 'node:path'
import { inputIdentity, nativeBuildInputs, nativeInputsMatch, saveNativeBuild, type NativeBuildCache } from './native-cache.ts'

interface Artifact {
  cache: NativeBuildCache
  inputs: [string, string][]
  diagnostics: string | null
}

/** 同一项目先生成所有发生变化的目标，全部成功后再替换上一次的产物。 */
export class ProjectOutputs {
  private directory: string
  private temporary?: string
  private preserve = false
  private files = new Set<string>()
  private artifacts = new Map<string, Artifact>()
  private byEntry = new Map<string, Artifact>()
  private inputs = new Map<string, string>()
  private messages: string[] = []

  constructor(directory: string) {
    this.directory = directory
  }

  get observedInputs(): ReadonlyMap<string, string> {
    return this.inputs
  }

  get staging(): string {
    if (!this.temporary) {
      mkdirSync(this.directory, { recursive: true })
      this.temporary = mkdtempSync(join(this.directory, '.csay-targets-'))
    }
    return this.temporary
  }

  add(path: string): string {
    const name = basename(path)
    this.files.add(name)
    return join(this.staging, name)
  }

  report(message: string): void {
    this.messages.push(message)
  }

  source(path: string): void {
    const mark = inputIdentity(path)
    if (!mark) throw new Error('无法读取编译输入：' + path)
    this.observe([[path, mark]])
  }

  observe(inputs: [string, string][]): void {
    for (const [path, mark] of inputs) {
      const previous = this.inputs.get(path)
      if (previous !== undefined && mark !== previous) throw new Error('源码在构建期间发生变化：' + path)
      this.inputs.set(path, mark)
    }
  }

  register(cache: NativeBuildCache, files: string[], diagnostics: string | null): void {
    const inputs = nativeBuildInputs(cache, files)
    if (!inputs) throw new Error('无法确认编译输入：' + cache.entry)
    this.observe(inputs)
    const artifact = { cache, inputs, diagnostics }
    this.byEntry.set(cache.entry, artifact)
    this.artifacts.set(basename(cache.exePath), artifact)
  }

  reuse(cache: NativeBuildCache): boolean {
    const previous = this.byEntry.get(cache.entry)
    if (!previous || previous.cache.settings !== cache.settings) return false
    const source = join(this.staging, basename(previous.cache.exePath))
    const dest = this.add(cache.exePath)
    copyFileSync(source, dest)
    copyFileSync(source.slice(0, -4) + '.c', this.add(dest.slice(0, -4) + '.c'))
    this.artifacts.set(basename(dest), { ...previous, cache })
    this.report('复用同一入口的编译结果：' + cache.exePath)
    return true
  }

  commit(afterBuild?: () => void): void {
    // 多个目标共用本轮已核对的输入。即使全部命中缓存，也要在发布前统一复查。
    if (!nativeInputsMatch(this.inputs)) throw new Error('源码在构建期间发生变化，请重新构建')
    if (!this.temporary) {
      afterBuild?.()
      return
    }
    const saved = join(this.temporary, 'previous')
    mkdirSync(saved)
    const replacements: { target: string; backup?: string }[] = []
    const reserve = (name: string) => {
      const target = join(this.directory, name)
      const old = lstatSync(target, { throwIfNoEntry: false })
      if (old && !old.isFile()) throw new Error('输出路径已被目录或链接占用：' + target)
      const backup = old ? join(saved, name) : undefined
      if (backup) renameSync(target, backup)
      replacements.push({ target, backup })
      return target
    }
    try {
      for (const name of this.files) {
        const artifact = this.artifacts.get(name)
        const source = join(this.temporary, name)
        // 避免内容未变的脚本触发 Unity 重新导入。
        if (name.endsWith('.cs')) {
          const path = join(this.directory, name)
          const stat = lstatSync(path, { throwIfNoEntry: false })
          if (stat?.isFile() && stat.size === lstatSync(source).size && readFileSync(path).equals(readFileSync(source))) continue
        }
        const target = reserve(name)
        if (artifact) {
          const { cache, inputs, diagnostics } = artifact
          reserve(basename(cache.stampPath))
          saveNativeBuild(cache, source, inputs, diagnostics, join(this.temporary, basename(cache.stampPath)))
        } else renameSync(source, target)
      }
      afterBuild?.()
    } catch (error) {
      const failures = []
      for (const { target, backup } of replacements.reverse()) {
        try {
          if (backup) renameSync(backup, target)
          else rmSync(target, { force: true })
        } catch (failure) {
          failures.push(String(failure))
        }
      }
      if (failures.length) {
        this.preserve = true
        throw new Error(`${error}。部分产物无法还原，备份位于 ${saved}。${failures.join('，')}`)
      }
      throw error
    }
    for (const message of this.messages) console.log(message)
  }

  close(): void {
    if (this.temporary && !this.preserve) rmSync(this.temporary, { recursive: true, force: true, maxRetries: 3 })
  }
}
