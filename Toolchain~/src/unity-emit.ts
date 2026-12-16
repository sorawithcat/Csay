import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { basename, dirname, isAbsolute, join, resolve } from 'node:path'
import { CSharpGen, CSharpUnsupported, csharpIdentifier } from './csharp.ts'
import { formatAll } from './diag.ts'
import { getUnityPrelude, loadProgramSource, type Loaded } from './loader.ts'
import { createDependencyCache } from './source-cache.ts'
import { startTiming } from './timings.ts'

interface UnityLayout {
  primary: string
  ugui: boolean
  assemblies: Map<string, string>
}

const pathKey = (file: string): string => process.platform === 'win32' ? resolve(file).toLowerCase() : resolve(file)

export function readUnityLayout(path?: string): UnityLayout | undefined {
  if (!path) return undefined
  const layout = JSON.parse(readFileSync(path, 'utf8')) as {
    primary: string; ugui: boolean; scripts: Array<{ path: string; assembly: string }>
  }
  return { primary: layout.primary, ugui: layout.ugui,
    assemblies: new Map(layout.scripts.map(script => [pathKey(script.path), script.assembly])) }
}

export function emitUnity(loaded: Loaded, options: {
  file: string; name: string; directory: string; runtimeDirectory?: string; sourcePath?: string; layout?: UnityLayout
  sharedBatch?: boolean
}): { runtimePath: string; scripts: string[] } {
  const { file, name, directory, runtimeDirectory, sourcePath, layout } = options
  const { preludeUnit } = loaded
  const runtimePath = join(runtimeDirectory ?? directory, 'CsayUnity运行时.cs')
  const globalClass = (assembly: string) => assembly === layout?.primary ? 'Csay全局' : 'Csay全局_' +
    Array.from(assembly, (ch) => /^[a-zA-Z0-9]$/.test(ch) ? ch : '_' + ch.codePointAt(0)!.toString(16) + '_').join('')
  const ownAssembly = layout?.assemblies.get(pathKey(file))
  const imports = new Set<string>()
  if (layout) {
    for (const path of loaded.files) {
      const assembly = layout.assemblies.get(pathKey(path))
      if (assembly !== undefined && assembly !== ownAssembly) imports.add(globalClass(assembly))
    }
  }
  const preludeNames = new Set((preludeUnit?.decls ?? []).map(d => d.name))
  const entryName = `Csay入口_${name.replace(/[^\p{L}\p{N}_]/gu, '_')}`
  const output = new CSharpGen(loaded.entryUnit ?? loaded.unit, {
    unity: true, runtime: false, skipDecls: preludeNames, entryName, sourcePath, importedDecls: loaded.importedDecls,
    unityGlobals: ownAssembly === undefined ? undefined : globalClass(ownAssembly),
    unityImports: [...imports], unityAliases: loaded.unityAliases, preserveNamespaces: loaded.preserveNamespaces,
  })
  const scripts = runtimeDirectory === undefined
    ? [{ name: csharpIdentifier(basename(join(directory, name + '.cs'))), code: output.generate() }]
    : output.generateUnityFiles()
  if (layout?.ugui === false && scripts.some(script => {
    const code = script.code.replace(/"(?:\\.|[^"\\\r\n])*"|'(?:\\.|[^'\\\r\n])*'|\/\/[^\n]*/g, '')
    return /\bUnityEngine\.(?:UI|EventSystems)\.|Unity运行时\.(?:[取设](?:选择颜色|颜色倍数|按钮精灵状态|按钮动画触发器|导航模式))\(/.test(code)
  })) throw new CSharpUnsupported('此脚本使用了 uGUI，请在 Unity Package Manager 启用 Unity UI（com.unity.ugui）。')
  if (preludeUnit && ((runtimeDirectory === undefined && !options.sharedBatch) || !existsSync(runtimePath))) {
    const shared = dirname(runtimePath)
    mkdirSync(shared, { recursive: true })
    const runtime = new CSharpGen(preludeUnit, { unity: true, entry: false, unityUi: layout === undefined })
    writeFileSync(runtimePath, runtime.generate(), 'utf8')
    if (layout?.ugui) writeFileSync(join(shared, 'CsayUnity界面.cs'), runtime.generateUnityUiFile(), 'utf8')
  }
  mkdirSync(directory, { recursive: true })
  const paths = scripts.map(script => {
    const path = join(directory, script.name)
    writeFileSync(path, script.code, 'utf8')
    return path
  })
  return { runtimePath, scripts: paths }
}

function unityInputStamp(file: string, stat = statSync(file, { bigint: true })) {
  return { path: file, modified: Number(stat.mtimeNs / 1_000_000n), size: Number(stat.size) }
}

interface UnityBatchJob { file: string; name: string; sourcePath: string }

export function generateUnityBatch(manifestPath: string): void {
  const elapsed = startTiming('unity-batch')
  const staging = dirname(manifestPath)
  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8')) as { jobs: UnityBatchJob[] }
  if (!Array.isArray(manifest?.jobs)) throw new Error('Unity 批量构建缺少脚本列表。')
  const names = new Set<string>()
  for (const job of manifest.jobs) {
    if (!job || typeof job.file !== 'string' || !isAbsolute(job.file) || typeof job.sourcePath !== 'string' ||
        typeof job.name !== 'string' || !/^[0-9a-f]{32}$/i.test(job.name) || names.has(job.name.toLowerCase())) {
      throw new Error('Unity 批量构建的脚本路径或 GUID 无效。')
    }
    names.add(job.name.toLowerCase())
  }
  const layout = readUnityLayout(join(staging, 'layout.json'))
  // 内置预置不参与代码生成标注。批次内复用其语法树和类型索引。
  const prelude = getUnityPrelude()
  const dependencies = createDependencyCache(192)
  const failures: Array<{ file: string; output: string; error: string }> = []
  for (const { file, name, sourcePath } of manifest.jobs) {
    try {
      const entry = resolve(file)
      const entryStamp = unityInputStamp(entry)
      const source = readFileSync(file, 'utf8')
      const inputs: ReturnType<typeof unityInputStamp>[] = []
      const loaded = loadProgramSource(file, source, {
        unity: true, unityPrelude: prelude, parseEntry: dependencies.parseEntry, parseDependency: dependencies.parseDependency,
        beforeRead: (path, kind) => {
          if (kind === 'unity-aliases') inputs.push(unityInputStamp(path))
          else if (path === entry) inputs.push(entryStamp)
        },
        sourceOverride: path => {
          const { source, stat } = dependencies.read(path)
          inputs.push(unityInputStamp(path, stat))
          return source
        },
      })
      if (loaded.diags.some(d => d.severity === 'error')) {
        const diags = loaded.diags.map(d => ({ ...d, file: d.filePath ?? d.file }))
        const output = formatAll(diags, source, path => path === file || !existsSync(path) ? source : readFileSync(path, 'utf8'))
        failures.push({ file, output, error: '' })
        continue
      }
      const directory = join(staging, name)
      emitUnity(loaded, { file, name, directory, runtimeDirectory: staging, sourcePath, layout })
      writeFileSync(join(directory, 'dependencies.json'), JSON.stringify({ inputs, layout: 1 }), 'utf8')
    } catch (error) {
      failures.push({ file, output: '', error: error instanceof CSharpUnsupported
        ? 'C# 后端暂时不支持：' + error.message : String(error) })
    }
  }
  writeFileSync(join(staging, 'batch-results.json'), JSON.stringify({ failures }), 'utf8')
  elapsed?.({ jobs: manifest.jobs.length, failures: failures.length })
}
