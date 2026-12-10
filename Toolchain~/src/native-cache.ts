import { mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { basename, dirname, isAbsolute, join, relative } from 'node:path'
import { compile, type CCompiler } from './compiler.ts'

interface FileIdentity {
  object: string
  contents: string
  change: string
}

function fileIdentity(path: string): FileIdentity | undefined {
  const stat = statSync(path, { bigint: true, throwIfNoEntry: false })
  if (!stat?.isFile()) return undefined
  return {
    object: stat.dev + ':' + stat.ino,
    contents: stat.size + ':' + stat.mtimeNs,
    change: stat.ctimeNs + ':' + stat.mode,
  }
}

function identityKey(identity: FileIdentity | undefined): string | undefined {
  return identity && [identity.object, identity.contents, identity.change].join(':')
}

let compilerSources: string | undefined

function compilerSourceKey(root: string): string {
  if (compilerSources !== undefined) return compilerSources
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
  return compilerSources
}

export interface NativeBuildCache {
  entry: string
  compiler: CCompiler
  settings: string
  exePath: string
  stampPath: string
  inputs: Map<string, string | undefined>
}

interface NativeBuildRecord {
  settings: string
  artifact: string
  inputs: [string, string][]
  diagnostics: string | null
}

export function nativeBuildCache(root: string, entry: string, exePath: string, stampPath: string, compiler: CCompiler, revision?: string): NativeBuildCache | undefined {
  if (!isAbsolute(compiler.path) || compiler.name === 'custom') return undefined
  try {
    const compilerKey = identityKey(fileIdentity(compiler.path))
    if (!compilerKey) return undefined
    const settings = JSON.stringify([1, process.version, entry, compiler.path, compiler.flags, compilerKey, compilerSourceKey(root), revision])
    return { entry, compiler, settings, exePath, stampPath, inputs: new Map() }
  } catch {
    return undefined
  }
}

export function recordNativeInput(cache: NativeBuildCache, path: string): void {
  try {
    cache.inputs.set(path, identityKey(fileIdentity(path)))
  } catch {
    cache.inputs.set(path, undefined)
  }
}

export function nativeInputsMatch(inputs: Iterable<readonly [string, string]>): boolean {
  try {
    for (const entry of inputs) {
      if (!Array.isArray(entry) || typeof entry[0] !== 'string' || !isAbsolute(entry[0]) ||
          typeof entry[1] !== 'string' || entry[1] !== identityKey(fileIdentity(entry[0]))) return false
    }
    return true
  } catch {
    return false
  }
}

export function readNativeBuildRecord(cache: NativeBuildCache): NativeBuildRecord | undefined {
  try {
    const saved = JSON.parse(readFileSync(cache.stampPath, 'utf8')) as NativeBuildRecord
    if (saved?.settings !== cache.settings || typeof saved.artifact !== 'string' ||
        saved.artifact !== identityKey(fileIdentity(cache.exePath)) ||
        (saved.diagnostics !== null && typeof saved.diagnostics !== 'string') ||
        !Array.isArray(saved.inputs) || saved.inputs[0]?.[0] !== cache.entry) return undefined
    return nativeInputsMatch(saved.inputs) ? saved : undefined
  } catch {
    return undefined
  }
}

export function readNativeBuild(cache: NativeBuildCache): string | null | undefined {
  return readNativeBuildRecord(cache)?.diagnostics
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
    const staged = fileIdentity(executable)
    renameSync(executable, cache.exePath)
    const published = fileIdentity(cache.exePath)
    if (!staged || !published || staged.object !== published.object || staged.contents !== published.contents) return
    const inputs: [string, string][] = []
    for (const file of files) {
      const identity = cache.inputs.get(file)
      if (identity === undefined) return
      inputs.push([file, identity])
    }
    const stamp = join(staging, 'build.stamp')
    const record: NativeBuildRecord = { settings: cache.settings, artifact: identityKey(published)!, inputs, diagnostics }
    writeFileSync(stamp, JSON.stringify(record), 'utf8')
    renameSync(stamp, cache.stampPath)
  } finally {
    rmSync(staging, { recursive: true, force: true })
  }
}
