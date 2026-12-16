import { mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync, type BigIntStats } from 'node:fs'
import { basename, dirname, isAbsolute, join, relative } from 'node:path'
import { compile, type CCompiler } from './compiler.ts'

interface FileIdentity {
  object: string
  contents: string
  change: string
}

function fileIdentity(path: string): FileIdentity | undefined {
  const stat = statSync(path, { bigint: true, throwIfNoEntry: false })
  return stat?.isFile() ? statIdentity(stat) : undefined
}

function statIdentity(stat: BigIntStats): FileIdentity {
  return {
    object: stat.dev + ':' + stat.ino,
    contents: stat.size + ':' + stat.mtimeNs,
    change: stat.ctimeNs + ':' + stat.mode,
  }
}

function identityKey(identity: FileIdentity | undefined): string | undefined {
  return identity && [identity.object, identity.contents, identity.change].join(':')
}

export function inputMark(stat: BigIntStats): string {
  return identityKey(statIdentity(stat))!
}

let compilerSources: string | undefined
let compilerRoot: string | undefined
let lastSettings: { key: string; settings: string } | undefined

// 长驻的调试器跨多次构建运行，不能沿用上一次启动时的编译器源码清单。
export function refreshNativeCompilerSettings(): void {
  compilerSources = undefined
  lastSettings = undefined
}

function compilerSourceKey(root: string): string {
  if (compilerSources !== undefined && compilerRoot === root) return compilerSources
  const sourceDir = join(root, 'src')
  const files = readdirSync(sourceDir, { withFileTypes: true, recursive: true })
    .filter(entry => /\.(?:ts|js|cjs|mjs)$/.test(entry.name) && (entry.isFile() || entry.isSymbolicLink()))
    .map(entry => join(entry.parentPath, entry.name))
  files.push(join(root, 'package.json'), join(root, 'tools', 'editor-workspace.mjs'))
  compilerSources = JSON.stringify(files.sort().map(path => {
    const identity = identityKey(fileIdentity(path))
    if (!identity) throw new Error('编译器源码不可读：' + path)
    return [relative(root, path), identity]
  }))
  compilerRoot = root
  return compilerSources
}

export interface NativeBuildCache {
  entry: string
  compiler: CCompiler
  settings: string
  exePath: string
  stampPath: string
  inputs: Map<string, string | undefined>
  memo?: NativeRecordMemo
}

interface NativeBuildRecord {
  settings: string
  artifact: string
  inputs: [string, string][]
  diagnostics: string | null
}

// 监听会话内只复用已经解析的记录，仍需验证编译选项、程序和每个源文件。
export type NativeRecordMemo = Map<string, { mark: string; record: NativeBuildRecord }>

function remember(cache: NativeBuildCache, mark: string, record: NativeBuildRecord): void {
  const memo = cache.memo
  if (!memo) return
  memo.delete(cache.stampPath)
  if (memo.size >= 256) memo.delete(memo.keys().next().value!)
  memo.set(cache.stampPath, { mark, record })
}

export function nativeBuildCache(root: string, entry: string, exePath: string, stampPath: string, compiler: CCompiler,
  revision?: string, memo?: NativeRecordMemo): NativeBuildCache | undefined {
  if (!isAbsolute(compiler.path) || compiler.name === 'custom') return undefined
  try {
    const compilerKey = identityKey(fileIdentity(compiler.path))
    if (!compilerKey) return undefined
    // 多个输出共用入口时，避免为每个目标重复转义整份编译器源码清单。
    const key = JSON.stringify([root, entry, compiler.path, compiler.flags, compilerKey, revision])
    if (lastSettings?.key !== key) {
      const settings = JSON.stringify([1, process.version, entry, compiler.path, compiler.flags, compilerKey, compilerSourceKey(root), revision])
      lastSettings = { key, settings }
    }
    const settings = lastSettings.settings
    return { entry, compiler, settings, exePath, stampPath, inputs: new Map(), memo }
  } catch {
    return undefined
  }
}

export function inputIdentity(path: string): string | undefined {
  return identityKey(fileIdentity(path))
}

export function recordNativeInput(cache: NativeBuildCache, path: string): void {
  try {
    cache.inputs.set(path, inputIdentity(path))
  } catch {
    cache.inputs.set(path, undefined)
  }
}

export function nativeInputsMatch(inputs: Iterable<readonly [string, string]>, observed?: ReadonlyMap<string, string>): boolean {
  try {
    for (const entry of inputs) {
      if (!Array.isArray(entry) || typeof entry[0] !== 'string' || !isAbsolute(entry[0]) ||
          typeof entry[1] !== 'string' || entry[1] !== (observed?.get(entry[0]) ?? inputIdentity(entry[0]))) return false
    }
    return true
  } catch {
    return false
  }
}

export function readNativeBuildRecord(cache: NativeBuildCache, observed?: ReadonlyMap<string, string>): NativeBuildRecord | undefined {
  try {
    const mark = cache.memo && inputIdentity(cache.stampPath)
    const existing = cache.memo?.get(cache.stampPath)
    const saved: NativeBuildRecord = existing && existing.mark === mark
      ? existing.record : JSON.parse(readFileSync(cache.stampPath, 'utf8'))
    if (saved?.settings !== cache.settings || typeof saved.artifact !== 'string' ||
        saved.artifact !== identityKey(fileIdentity(cache.exePath)) ||
        (saved.diagnostics !== null && typeof saved.diagnostics !== 'string') ||
        !Array.isArray(saved.inputs) || saved.inputs[0]?.[0] !== cache.entry) return undefined
    if (!nativeInputsMatch(saved.inputs, observed)) return
    if (mark && existing?.record !== saved) remember(cache, mark, saved)
    return saved
  } catch {
    return undefined
  }
}

export function readNativeBuild(cache: NativeBuildCache): string | null | undefined {
  return readNativeBuildRecord(cache)?.diagnostics
}

export function nativeBuildInputs(cache: NativeBuildCache, files: string[]): [string, string][] | undefined {
  const inputs: [string, string][] = []
  for (const file of files) {
    const identity = cache.inputs.get(file)
    if (identity === undefined) return
    inputs.push([file, identity])
  }
  return inputs
}

export function saveNativeBuild(cache: NativeBuildCache, staged: string, inputs: [string, string][],
  diagnostics: string | null, temporaryStamp: string): void {
  const before = fileIdentity(staged)
  renameSync(staged, cache.exePath)
  const after = fileIdentity(cache.exePath)
  if (!before || !after || before.object !== after.object || before.contents !== after.contents)
    throw new Error('编译产物在替换时发生变化：' + cache.exePath)
  const record: NativeBuildRecord = { settings: cache.settings, artifact: identityKey(after)!, inputs, diagnostics }
  writeFileSync(temporaryStamp, JSON.stringify(record), 'utf8')
  // 先记录本次写入的文件身份，避免并发写入者的记录被误认为本次结果。
  const written = cache.memo && fileIdentity(temporaryStamp)
  renameSync(temporaryStamp, cache.stampPath)
  if (written) {
    const final = fileIdentity(cache.stampPath)
    if (final && final.object === written.object && final.contents === written.contents)
      remember(cache, identityKey(final)!, record)
  }
}

export function compileNativeBuild(cache: NativeBuildCache, cPath: string, code: string, files: string[],
  diagnostics: string | null, env: NodeJS.ProcessEnv, workingDirectory = dirname(cache.exePath)): void {
  const buildDir = dirname(cache.exePath)
  const staging = mkdtempSync(join(buildDir, '.csay-native-'))
  const source = join(staging, basename(cPath))
  const executable = join(staging, basename(cache.exePath))
  try {
    writeFileSync(source, code, 'utf8')
    try {
      compile(cache.compiler, source, executable, workingDirectory, env)
    } finally {
      renameSync(source, cPath)
    }

    // 并发构建各自编译到独立文件。发布记录只确认本次产物。
    const inputs = nativeBuildInputs(cache, files)
    if (inputs && !nativeInputsMatch(inputs)) throw new Error('源码在编译期间发生变化，请重新构建：' + cache.entry)
    if (inputs) saveNativeBuild(cache, executable, inputs, diagnostics, join(staging, 'build.stamp'))
    else renameSync(executable, cache.exePath)
  } finally {
    rmSync(staging, { recursive: true, force: true })
  }
}
