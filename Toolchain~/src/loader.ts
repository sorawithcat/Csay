// 编译单元加载：处理 引 指令，把被引文件合并成一个编译单元。
// 规则：
//   引 数学;             → 加载同目录下的 数学.csay
//   被引文件的顶层语句按依赖顺序执行，然后才执行主文件的顶层语句
//   所有函数并入语句区，顶层变量和主文件一样提升为全局变量
// 重复引用会去重；同名类型不做冲突检查（教学规模用不上）。

import { readFileSync, existsSync, statSync, type BigIntStats } from 'node:fs'
import { resolve, dirname, basename, relative } from 'node:path'
import { parse } from './parser.ts'
import { createDependencyCache } from './source-cache.ts'
import { checkNames, collectNames, checkTypeVisibility, type NameLookup } from './checker.ts'
import { checkSemantics, prepareSemanticProject } from './semantics.ts'
import { inferGenericArgs } from './generic-infer.ts'
import { expandMethodGenerics, MethodGenericError } from './method-generics.ts'
import { UNITY_PRELUDE } from './unity-prelude.ts'
import { readUnityAliases, UnityAliasError, type ProjectUnityAliases } from './unity-aliases.ts'
import { BUILTIN_FUNCTION_NAMES } from './stdlib.ts'
import type { CompilationUnit, Decl, Stmt } from './ast.ts'
import type { Diagnostic } from './token.ts'

export interface Loaded {
  unit: CompilationUnit
  /** 主文件自己的编译单元；Unity 多脚本输出用它，避免把被引文件的声明重复生成 */
  entryUnit?: CompilationUnit
  /** 主文件的绝对路径 */
  entry: string
  /** 所有参与编译的文件，按加载顺序 */
  files: string[]
  diags: Diagnostic[]
  /** Unity 预置声明；未启用 Unity 时为空 */
  preludeUnit?: CompilationUnit
  unityAliases?: ProjectUnityAliases['types']
}

export interface LoadOptions {
  /** 注入 Unity 常用对象声明；仅 C# Unity 后端使用。 */
  unity?: boolean
  /** 批量生成时复用只读的 Unity 内置预置声明。 */
  unityPrelude?: CompilationUnit
  /** 在读取输入文件前记录编译所用的输入。 */
  beforeRead?: (path: string, kind: 'source' | 'unity-aliases') => void
  /** 监听构建时记录引用路径，包括暂时不存在的文件。 */
  onImport?: (path: string) => void
  trackSources?: boolean
  quickFixes?: boolean
  /** 编辑器中的依赖缓冲区。未提供的路径仍从磁盘读取。 */
  sourceOverride?: (path: string) => string | undefined
  /** 批量构建可复用依赖的解析结果，每次返回独立的语法树和诊断。 */
  parseDependency?: (path: string, source: string) => ReturnType<typeof parse>
}

function trackSource(node: unknown, file: string): void {
  if (node === null || typeof node !== 'object') return
  const fields = node as Record<string, unknown>
  if (typeof fields.line === 'number' && typeof fields.col === 'number') fields.sourceFile = file
  for (const child of Object.values(node)) trackSource(child, file)
}

function isFunc(s: Stmt): s is Extract<Stmt, { kind: 'localFunc' }> {
  return s.kind === 'localFunc'
}

/** Windows 编辑器保存 UTF-8 时常带 BOM，词法器不该把它当作源字符。 */
function withoutBom(src: string): string {
  return src.charCodeAt(0) === 0xFEFF ? src.slice(1) : src
}

/** 引 的路径相对当前文件；不带扩展名时补 .csay。 */
export function resolveImport(from: string, name: string): string {
  return resolve(dirname(from), /\.csay$/i.test(name) ? name : name + '.csay')
}

export function loadProgram(entryPath: string, options: LoadOptions = {}): Loaded {
  return loadProgramInternal(entryPath, undefined, options)
}

/** 与 loadProgram 相同，但入口文件用调用方提供的文本（用于编辑器的未保存缓冲区）。 */
export function loadProgramSource(entryPath: string, source: string, options: LoadOptions = {}): Loaded {
  return loadProgramInternal(entryPath, source, options)
}

let editorUnityPrelude: CompilationUnit | undefined
const editorDependencies = createDependencyCache(1024, true)

function dependencyStamp(path: string): BigIntStats | undefined {
  try { return statSync(path, { bigint: true, throwIfNoEntry: false }) }
  catch { return undefined }
}

function loadProgramInternal(entryPath: string, entrySource?: string, options: LoadOptions = {}): Loaded {
  const entry = resolve(entryPath)
  const diags: Diagnostic[] = []
  const files: string[] = []
  const seen = new Set<string>()
  const cache = new Map<string, CompilationUnit>()
  const diagnosticSources = options.quickFixes ? new Map<string, string>() : undefined
  const brokenSources = new Set<string>()
  const extDecls: Decl[] = []
  const extFuncs: Stmt[] = []
  const depTop: Stmt[] = []
  const prelude = options.unity !== true ? null : options.unityPrelude ?? (entrySource !== undefined && options.quickFixes
    ? (editorUnityPrelude ??= parse(UNITY_PRELUDE).unit)
    : parse(UNITY_PRELUDE).unit)
  let aliases: ProjectUnityAliases | undefined
  if (options.unity) {
    try { aliases = readUnityAliases(entry, path => options.beforeRead?.(path, 'unity-aliases')) }
    catch (error) {
      if (!(error instanceof UnityAliasError)) throw error
      diags.push({ severity: 'error', line: 1, col: 1, file: basename(error.file), filePath: error.file, message: error.message })
    }
  }

  function loadOne(path: string, isEntry: boolean, diskStamp?: BigIntStats): CompilationUnit | null {
    if (seen.has(path)) return cache.get(path) ?? null
    seen.add(path)
    files.push(path)

    let src: string
    let cachedDiskSource = false
    try {
      options.beforeRead?.(path, 'source')
      const supplied = isEntry && entrySource !== undefined ? entrySource : options.sourceOverride?.(path)
      cachedDiskSource = supplied === undefined && diskStamp !== undefined
      src = withoutBom(supplied ?? (cachedDiskSource
        ? editorDependencies.read(path, diskStamp).source
        : readFileSync(path, 'utf8')))
    } catch {
      diags.push({
        severity: 'error', line: 1, col: 1, file: isEntry ? undefined : basename(path), filePath: path,
        message: `读不到文件：${path}`,
        hint: '检查 引 后面的名字是否和文件名一致',
      })
      return null
    }

    diagnosticSources?.set(path, src)
    const parseDependency = cachedDiskSource ? editorDependencies.parseDependency : options.parseDependency
    const { unit, diags: d } = !isEntry && parseDependency && (cachedDiskSource || !options.quickFixes)
      ? parseDependency(path, src) : parse(src, options.quickFixes, options.quickFixes)
    function checkAliasConflicts(decls: Decl[]): void {
      for (const decl of decls) {
        if (decl.kind === 'namespace') checkAliasConflicts(decl.decls)
        else if (aliases?.types.has(decl.name)) {
          d.push({ severity: 'error', line: decl.line, col: decl.col, message: `类型「${decl.name}」与 Unity 中文别名同名` })
        }
      }
    }
    if (aliases?.types.size) checkAliasConflicts(unit.decls)
    cache.set(path, unit)
    if (d.length > 0) {      for (const x of d) {
        diags.push({ ...x, file: isEntry ? undefined : basename(path), filePath: path })
      }
      if (d.some((x) => x.severity === 'error')) {
        if (!options.quickFixes) return null
        brokenSources.add(path)
      }
    }
    if (options.trackSources) trackSource(unit, path)
    if (!brokenSources.has(path)) inferGenericArgs(unit)

    // 先递归处理依赖，保证被引文件排在被引者前面
    for (const directive of unit.usings) {
      const dep = resolveImport(path, directive.path)
      options.onImport?.(dep)
      if (seen.has(dep)) continue
      const diskStamp = options.quickFixes ? dependencyStamp(dep) : undefined
      if (options.quickFixes ? diskStamp === undefined : !existsSync(dep)) {
        diags.push({
          severity: 'error', line: directive.line, col: directive.col, file: basename(path), filePath: path,
          message: `引「${directive.path}」找不到对应文件`,
          hint: `期望的文件：${dep}`,
          ...(directive.range ? { range: directive.range, quickFix: { kind: 'import', ...directive.range } as const } : {}),
        })
        continue
      }
      loadOne(dep, false, diskStamp)
    }

    if (!isEntry) {
      // 后序压入：依赖的顶层语句先于引用者执行。
      for (const stmt of unit.stmts) if (!isFunc(stmt)) depTop.push(stmt)
    }
    return unit
  }

  const main = loadOne(entry, true)
  if (main === null) {
    return { unit: { usings: [], stmts: [], decls: [] }, entry, files, diags, preludeUnit: prelude ?? undefined }
  }

  // 名字与成员检查：所有依赖都加载完后，被 引 文件的顶层名和类型也对主文件可见
  {
    const syntaxErr = diags.some((x) => x.severity === 'error')
    if (!syntaxErr || brokenSources.size > 0) {
      const allNames = new Set<string>()
      const allDecls: Decl[] = []
      const allFuncs: Stmt[] = []
      const allTop: Stmt[] = []
      const privateDeclOwners = new Map<Decl, string>()
      const privateFuncOwners = new Map<Stmt, string>()
      const privateNames = new Map<string, string | null>()
      const privateTypeNames = new Map<string, string | null>()
      const publicNames = new Set<string>()
      const markPrivate = (owners: Map<string, string | null>, file: string, name: string): void => {
        const owner = owners.get(name)
        // null 表示多个文件声明了同名的私有符号。
        if (owner !== file) owners.set(name, owner === undefined ? file : null)
      }
      const privateElsewhere = (owners: Map<string, string | null>, file: string, name: string): boolean => {
        const owner = owners.get(name)
        return owner !== undefined && owner !== file
      }
      const isPrivateFunc = (s: Stmt): boolean =>
        s.kind === 'localFunc' && (s.modifiers ?? []).includes('私有')
      const isPrivateDecl = (d: Decl): boolean =>
        'modifiers' in d && d.modifiers.includes('私有')
      const registerDecl = (file: string, decl: Decl): void => {
        allDecls.push(decl)
        if (isPrivateDecl(decl)) {
          privateDeclOwners.set(decl, file)
          markPrivate(privateTypeNames, file, decl.name)
        }
      }
      const registerFunc = (file: string, f: Extract<Stmt, { kind: 'localFunc' }>): void => {
        allFuncs.push(f)
        allNames.add(f.name)
        if (isPrivateFunc(f)) {
          privateFuncOwners.set(f, file)
          markPrivate(privateNames, file, f.name)
        } else publicNames.add(f.name)
      }
      if (prelude !== null) {
        collectNames(prelude.stmts, allNames)
        for (const d of [...prelude.decls, ...(aliases?.declarations ?? [])]) {
          registerDecl('<prelude>', d)
          allNames.add(d.name)
          publicNames.add(d.name)
        }
        for (const f of prelude.stmts.filter(isFunc)) {
          allFuncs.push(f)
          if (isPrivateFunc(f)) privateFuncOwners.set(f, '<prelude>')
          publicNames.add(f.name)
        }
      }
      for (const [file, u] of cache) {
        collectNames(u.stmts.filter((s) => !isFunc(s) || !s.typeParams?.length), allNames)
        for (const ud of u.decls) {
          registerDecl(file, ud)
          if (ud.kind === 'class' || ud.kind === 'struct' || ud.kind === 'interface' || ud.kind === 'enum') allNames.add(ud.name)
          if (privateDeclOwners.has(ud)) {
            markPrivate(privateNames, file, ud.name)
          } else {
            publicNames.add(ud.name)
          }
        }
        for (const stmt of u.stmts) {
          if (!isFunc(stmt)) allTop.push(stmt)
          else if (!stmt.typeParams?.length) registerFunc(file, stmt)
        }
      }
      const namesFor = (file: string): NameLookup => {
        if (privateNames.size === 0) return allNames
        const visible = (name: string): boolean => !privateElsewhere(privateNames, file, name) || publicNames.has(name)
        return {
          has: (name) => allNames.has(name) && visible(name),
          *[Symbol.iterator]() {
            for (const name of allNames) if (visible(name)) yield name
          },
        }
      }
      const declsFor = (file: string): Decl[] =>
        privateNames.size === 0 || privateDeclOwners.size === 0 ? allDecls
          : allDecls.filter((decl) => !privateDeclOwners.has(decl) || privateDeclOwners.get(decl) === file)
      const funcsFor = (file: string): Stmt[] =>
        privateNames.size === 0 || privateFuncOwners.size === 0 ? allFuncs
          : allFuncs.filter((fn) => !privateFuncOwners.has(fn) || privateFuncOwners.get(fn) === file)
      if (syntaxErr) {
        for (const file of brokenSources) {
          const unit = cache.get(file)
          const source = diagnosticSources?.get(file)
          if (!unit || source === undefined) continue
          const functions = new Set(funcsFor(file).filter(isFunc).map((f) => f.name))
          const errorLines = new Set<number>()
          for (const diagnostic of diags) {
            if (diagnostic.filePath !== file || diagnostic.severity !== 'error') continue
            errorLines.add(diagnostic.line)
            const name = diagnostic.repairRequiresCallable
            if (name && !functions.has(name) && !BUILTIN_FUNCTION_NAMES.has(name)) {
              delete diagnostic.quickFix
            }
          }
          // 有语法错误的单元只报告其余位置有明确建议的名称，避免构造不完整的类型上下文。
          for (const d of checkNames(unit, namesFor(file), source, functions)) {
            if (!errorLines.has(d.line) && d.quickFix) {
              diags.push({ ...d, file: file === entry ? undefined : basename(file), filePath: file })
            }
          }
        }
        return { unit: main, entry, files, diags, preludeUnit: prelude ?? undefined }
      }
      try {
        expandMethodGenerics([...cache.values()])
      } catch (e) {
        const at = e instanceof MethodGenericError ? e : null
        const location = at?.unit === undefined ? undefined : [...cache].find(([, u]) => u === at.unit)?.[0]
        diags.push({
          severity: 'error', line: at?.line ?? 1, col: at?.col ?? 1,
          file: location === undefined || location === entry ? undefined : basename(location), filePath: location,
          message: e instanceof Error ? e.message : String(e),
        })
        if (location !== undefined) {
          return { unit: main, entry, files, diags, preludeUnit: prelude ?? undefined }
        }
      }
      for (const [file, u] of cache) {
        for (const stmt of u.stmts) if (isFunc(stmt) && stmt.genericInstance) registerFunc(file, stmt)
      }
      const programUnit: CompilationUnit = { usings: [], stmts: [...allFuncs, ...allTop], decls: allDecls }
      const project = prepareSemanticProject(programUnit, prelude === options.unityPrelude ? prelude : undefined)
      const scopedFunctions = privateNames.size > 0 && privateFuncOwners.size > 0
      const publicFunctions: Stmt[] = scopedFunctions ? [] : allFuncs
      const privateFunctions = new Map<string, Stmt[]>()
      const noFunctions: Stmt[] = []
      if (scopedFunctions) {
        for (const fn of allFuncs) {
          const owner = privateFuncOwners.get(fn)
          if (owner === undefined) publicFunctions.push(fn)
          else {
            let own = privateFunctions.get(owner)
            if (!own) privateFunctions.set(owner, own = [])
            own.push(fn)
          }
        }
      }
      const callableNames = (functions: Stmt[]): Set<string> => {
        const names = new Set<string>()
        for (const fn of functions) if (isFunc(fn) && !fn.genericInstance) names.add(fn.name)
        return names
      }
      const publicCallableNames = diagnosticSources ? callableNames(publicFunctions) : undefined
      const callableScope = (file: string): NameLookup | undefined => {
        if (!publicCallableNames) return undefined
        const own = privateFunctions.get(file)
        if (!own) return publicCallableNames
        const localNames = callableNames(own)
        let ordered: Set<string> | undefined
        return {
          has: name => publicCallableNames.has(name) || localNames.has(name),
          *[Symbol.iterator]() { yield* (ordered ??= callableNames(funcsFor(file))) },
        }
      }
      for (const [file, u] of cache) {
        const functions = callableScope(file)
        for (const nd of checkNames(u, namesFor(file), diagnosticSources?.get(file), functions)) {
          diags.push({ ...nd, file: file === entry ? undefined : basename(file), filePath: file })
        }
        if (privateNames.size > 0 && privateTypeNames.size > 0) {
          const hiddenTypes = { has: (name: string) => privateElsewhere(privateTypeNames, file, name) }
          for (const nd of checkTypeVisibility(u, hiddenTypes)) {
            diags.push({ ...nd, file: file === entry ? undefined : basename(file), filePath: file })
          }
        }
      }
      for (const [file, u] of cache) {
        const decls = declsFor(file)
        let visible: Stmt[] | undefined
        const visibleFunctions = () => visible ??= funcsFor(file)
        const funcs = scopedFunctions
          ? { publicFunctions, privateFunctions: privateFunctions.get(file) ?? noFunctions, visible: visibleFunctions }
          : allFuncs
        let regionView: CompilationUnit | undefined
        const regionUnit = !scopedFunctions && decls.length === allDecls.length ? programUnit : () => {
          const functions = visibleFunctions()
          if (decls.length === allDecls.length && functions.length === allFuncs.length) return programUnit
          return regionView ??= { usings: [], stmts: [...functions, ...allTop], decls }
        }
        for (const nd of checkSemantics(u, decls, funcs, regionUnit, { project, unity: options.unity, unityAliases: aliases?.types })) {
          diags.push({ ...nd, file: file === entry ? undefined : basename(file), filePath: file })
        }
      }
      if (prelude !== null) {
        for (const nd of checkSemantics(prelude, allDecls, allFuncs, programUnit, { project, annotate: prelude !== options.unityPrelude })) diags.push(nd)
      }
      if (aliases?.types.size) {
        const aliasUnit = { usings: [], stmts: [], decls: aliases.declarations }
        for (const nd of checkSemantics(aliasUnit, allDecls)) {
          diags.push({ ...nd, line: 1, col: 1, file: basename(aliases.path), filePath: aliases.path, message: 'Unity 中文别名：' + nd.message })
        }
      }
    }
  }

  // Unity 每次只输出入口文件，将本次用到的外部泛型实例带进该文件。
  const unityInstances: Stmt[] = []
  // files 里除了 entry 都是依赖；按加载顺序取它们的声明与函数
  for (const f of files) {
    if (f === entry) continue
    const dep = cache.get(f)
    if (dep === undefined) continue
    for (const decl of dep.decls) extDecls.push(decl)
    for (const fn of dep.stmts) {
      if (!isFunc(fn)) continue
      extFuncs.push(fn)
      if (options.unity && fn.genericInstance) {
        unityInstances.push({ ...fn, genericOrigin: relative(dirname(entry), f).replace(/\\/g, '/') })
      }
    }
  }
  for (const stmt of main.stmts) if (isFunc(stmt)) extFuncs.push(stmt)

  const preludeDecls = prelude === null ? [] : prelude.decls
  const preludeFuncs = prelude === null ? [] : prelude.stmts.filter(isFunc)
  const statements = [...preludeFuncs, ...extFuncs, ...depTop]
  for (const stmt of main.stmts) if (!isFunc(stmt)) statements.push(stmt)
  return {
    unit: {
      usings: [],
      stmts: statements,
      decls: [...preludeDecls, ...extDecls, ...main.decls],
    },
    entry,
    files,
    diags,
    entryUnit: unityInstances.length === 0 ? main : { ...main, stmts: [...main.stmts, ...unityInstances] },
    preludeUnit: prelude ?? undefined,
    unityAliases: aliases?.types,
  }
}
