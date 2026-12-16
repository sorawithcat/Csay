// 编译单元加载：处理 引 指令，把被引文件合并成一个编译单元。
// 规则：
//   引 数学;             → 加载同目录下的 数学.csay
//   被引文件的顶层语句按依赖顺序执行，然后才执行主文件的顶层语句
//   所有函数并入语句区，顶层变量和主文件一样提升为全局变量
// 重复引用会去重，合并程序时按源文件区分同名私有符号。

import { readFileSync, existsSync, statSync, type BigIntStats } from 'node:fs'
import { resolve, dirname, basename, relative } from 'node:path'
import { parse } from './parser.ts'
import { startTiming } from './timings.ts'
import { alignSyntax, bodyVersion, cloneSyntax, copyUnit, createDependencyCache, declarationVersion, detachBodyVersion, lastBodyEdit, recoveredBody, type SyntaxVisitor, type RepairProbe } from './source-cache.ts'
import { prepareModuleLinks } from './module-links.ts'
import { beginAnalysis } from './analysis-cache.ts'
import { SourceRows } from './text-position.ts'
import { checkNames, checkMethodNames, collectNames, checkTypeVisibility, type GlobalSuggestions, type MethodScope, type NameLookup } from './checker.ts'
import { checkSemantics, prepareSemanticProject, updateFlowFacts, type SemanticFunctionScope } from './semantics.ts'
import { expandMethodGenerics, genericExpansion, MethodGenericError, needsTypeInference, type RefreshBody } from './method-generics.ts'
import { UNITY_PRELUDE } from './unity-prelude.ts'
import { readUnityAliases, UnityAliasError, type ProjectUnityAliases } from './unity-aliases.ts'
import { BUILTIN_FUNCTION_NAMES } from './stdlib.ts'
import type { Block, CompilationUnit, Decl, ImportDirective, Stmt } from './ast.ts'
import type { Diagnostic } from './token.ts'

export interface Loaded {
  unit: CompilationUnit
  /** 主文件自己的编译单元；Unity 多脚本输出用它，避免把被引文件的声明重复生成 */
  entryUnit?: CompilationUnit
  /** Unity 分文件生成时只查阅依赖声明，不再次输出。 */
  importedDecls?: CompilationUnit['decls']
  /** 主文件的绝对路径 */
  entry: string
  /** 所有参与编译的文件，按加载顺序 */
  files: string[]
  diags: Diagnostic[]
  /** Unity 预置声明；未启用 Unity 时为空 */
  preludeUnit?: CompilationUnit
  unityAliases?: ProjectUnityAliases['types']
  preserveNamespaces?: boolean
}

export interface LoadOptions {
  /** 注入 Unity 常用对象声明；仅 C# Unity 后端使用。 */
  unity?: boolean
  /** 工程外的 Player 脚本按入口类的实际基类启用 Unity 声明。 */
  detectUnityBehaviour?: boolean
  /** Player 的组件 DLL 一次链接所有源文件，类型按完整名称迁移。 */
  componentModule?: boolean
  /** 批量生成时复用只读的 Unity 内置预置声明。 */
  unityPrelude?: CompilationUnit
  /** 在读取输入文件前记录编译所用的输入。 */
  beforeRead?: (path: string, kind: 'source' | 'unity-aliases') => void
  /** 监听构建时记录引用路径，包括暂时不存在的文件。 */
  onImport?: (path: string) => void
  /** 记录检查使用的依赖版本，包括尚未保存的缓冲区和缺失文件。 */
  onDependency?: (path: string, version: BigIntStats | string | undefined, from: string, directive: ImportDirective) => void
  /** 在检查前同步提取编辑器所需的源码信息，不保留语法树。 */
  onSource?: (path: string, source: string, unit: CompilationUnit, aliasSource?: string, ranges?: Parameters<SyntaxVisitor>[1]) => void
  /** 同步读取编辑器入口作用域，不能修改或保留缓存节点。 */
  onEntrySyntax?: SyntaxVisitor
  /** 仅本轮输入所在块边界明确时提供，供编辑器同步验证修复候选。 */
  onEntryRecovery?: (probe: RepairProbe) => void
  /** 仅按作用域偏移取变量，未改动的函数体可能尚未更新行号。 */
  onEntryScopes?: SyntaxVisitor
  trackSources?: boolean
  quickFixes?: boolean
  /** 编辑器中的依赖缓冲区。未提供的路径仍从磁盘读取。 */
  sourceOverride?: (path: string) => string | undefined
  /** 批量构建可复用依赖的解析结果，每次返回独立的语法树和诊断。 */
  parseDependency?: (path: string, source: string) => ReturnType<typeof parse>
  parseEntry?: (path: string, source: string) => ReturnType<typeof parse>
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

/** 编辑器只取诊断，不暴露复用的语法节点。 */
export function diagnoseSource(entry: string, source: string, options: LoadOptions = {}) {
  const loaded = loadProgramInternal(entry, source, { ...options, trackSources: false, quickFixes: true }, true)
  const recovery = recoveredBody(loaded.unit)
  if (recovery) options.onEntryRecovery?.(recovery.probe)
  return { diags: loaded.diags, files: loaded.files, unitySource: !!loaded.preludeUnit }
}

let sharedUnityPrelude: CompilationUnit | undefined
export function getUnityPrelude(): CompilationUnit {
  return sharedUnityPrelude ??= parse(UNITY_PRELUDE).unit
}

export function declaresUnityBehaviour(unit: CompilationUnit): boolean {
  function containsBehaviour(decls: Decl[]): boolean {
    return decls.some(d => d.kind === 'namespace' ? containsBehaviour(d.decls) :
      d.kind === 'class' && d.bases.some(base => base.kind === 'named' && base.name === 'MonoBehaviour'))
  }
  return containsBehaviour(unit.decls)
}

const editorDependencies = createDependencyCache(1024, true)
export const checkSyntaxChange = editorDependencies.syntaxChange
export const invalidateEditorSource = editorDependencies.invalidate

type FileScope = {
  suggestions?: GlobalSuggestions
  names: NameLookup
  callables: NameLookup
  hiddenTypes?: Pick<NameLookup, 'has'>
  decls: Decl[]
  funcs: Stmt[] | SemanticFunctionScope
  regionUnit: CompilationUnit | (() => CompilationUnit)
}

// 按入口保留最近的声明索引。最多允许一个块有待修复的问题。
type CheckedDocument = {
  genericTypes?: ReadonlySet<string>
  inferred?: WeakMap<object, { block: Block; refresh: RefreshBody }>
  revisions: Map<CompilationUnit, number>
  prelude: CompilationUnit | null
  aliases?: ProjectUnityAliases
  project: ReturnType<typeof prepareSemanticProject>
  scopeFor: (file: string) => FileScope
  functions: Map<Stmt, Stmt>
  methods: Map<Stmt, MethodScope>
  pending?: Stmt
}
const checkedDocuments = new Map<CompilationUnit, CheckedDocument>()

// 有语法错误时只报告其他行中有明确建议的名称。
function addBrokenNames(issues: Diagnostic[], functions: NameLookup, file: string, entry: string, diags: Diagnostic[]) {
  const errorLines = new Set<number>()
  for (const diagnostic of diags) {
    if (diagnostic.filePath !== file || diagnostic.severity !== 'error') continue
    errorLines.add(diagnostic.line)
    const name = diagnostic.repairRequiresCallable
    if (name && !functions.has(name) && !BUILTIN_FUNCTION_NAMES.has(name)) delete diagnostic.quickFix
  }
  for (const d of issues) {
    if (!errorLines.has(d.line) && d.quickFix) {
      diags.push({ ...d, file: file === entry ? undefined : basename(file), filePath: file })
    }
  }
}

function checkEdit(main: CompilationUnit, units: Map<string, CompilationUnit>, prelude: CompilationUnit | null,
  aliases: ProjectUnityAliases | undefined, rows: Map<string, SourceRows>, entry: string, diags: Diagnostic[]): boolean {
  const recovery = recoveredBody(main)
  const prior = checkedDocuments.get(recovery?.original ?? main)
  if (!prior) return false
  if (prior.prelude !== prelude || prior.aliases !== aliases || prior.revisions.size !== units.size) return false
  let changed: string | undefined
  for (const [file, unit] of units) {
    const original = recovery && unit === main ? recovery.original : unit
    const before = prior.revisions.get(original)
    const current = lastBodyEdit(original)?.revision ?? 0
    if (before === current) continue
    if (before === undefined || changed || before + 1 !== current) return false
    changed = file
  }
  if (recovery) {
    // 括号尚未补齐时不更新有效版本，只有此前无错误且其他文件未变才能跳过其余函数。
    if (changed || prior.pending || main.decls.some(d => d.kind === 'namespace' || d.kind === 'delegate')) return false
    const scope = prior.scopeFor(entry)
    const previous = prior.inferred?.get(bodyVersion(recovery.previous)!)?.block ?? recovery.previous
    const method = prior.methods.get(previous)
    const fn = prior.functions.get(previous)
    let issues: Diagnostic[] | undefined
    if (method) {
      const member = { ...method.member, body: recovery.block }
      issues = checkMethodNames({ ...method, member }, rows.get(entry)!)
    } else if (fn?.kind === 'localFunc') {
      issues = checkNames({ usings: [], stmts: [{ ...fn, body: recovery.block }], decls: [] },
        scope.names, rows.get(entry), scope.callables)
    }
    if (!issues) return false
    addBrokenNames(issues, scope.callables, entry, entry, diags)
    return true
  }
  checkedDocuments.delete(main)
  if (!changed && !prior.pending) {
    checkedDocuments.set(main, prior)
    return true
  }
  if (!changed) return false
  const unit = units.get(changed)!
  const edit = lastBodyEdit(unit)!
  const inferred = prior.inferred?.get(edit.previous)
  if (prior.inferred && (!inferred || edit.movesCode)) return false
  if (!inferred && prior.genericTypes && needsTypeInference(edit.block, prior.genericTypes)) return false
  // 切到其他块时重新汇总，不能丢失旧错误或沿用已移动的修复位置。
  if (prior.pending && prior.pending !== edit.block) return false
  const analysis = beginAnalysis(units.values(), prelude ?? undefined, aliases?.sourceText, false, true)
  if (!analysis) return false
  const block = inferred?.block ?? edit.block
  const fn = prior.functions.get(block)
  const method = prior.methods.get(block)
  const { project } = prior
  if (!fn && (!method || !project.declarations.has(method.owner))) return false
  const previous = inferred ? bodyVersion(block)! : edit.previous
  if (inferred) {
    if (!inferred.refresh(cloneSyntax(edit.block, null).stmts)) return false
    prior.inferred!.set(bodyVersion(edit.block)!, inferred)
    if (!prior.genericTypes) detachBodyVersion(block)
  }
  // 只重算改动方法的数据流，语义检查仍用原声明查找完整类型与同文件私有函数。
  const part: CompilationUnit = { usings: [], stmts: fn ? [fn] : [], decls: method ? [method.owner] : [] }
  const body = method ? { ...part, decls: [{ ...method.owner, members: [method.member] }] } : part
  updateFlowFacts(body, analysis)
  if (!analysis.sameFlow(previous, block, method?.member.kind === 'ctor')) return false
  const scope = prior.scopeFor(changed)
  const names = method ? checkMethodNames(method, rows.get(changed)!, analysis)
    : checkNames(part, scope.names, rows.get(changed), scope.callables, analysis, scope.suggestions ??= { searches: new Map() })
  if (!names) return false
  // 命名空间和委托在单元内额外引入名字，出错时需要完整候选集合。
  if (fn && names.length && unit.decls.some(d => d.kind === 'namespace' || d.kind === 'delegate')) return false
  const visibility = scope.hiddenTypes ? checkTypeVisibility(body, scope.hiddenTypes) : []
  const errors = checkSemantics(part, scope.decls, scope.funcs, scope.regionUnit,
    { project, unity: !!prelude, unityAliases: aliases?.types, rows: rows.get(changed), analysis, annotate: false,
      isolatedMember: method?.member, nameIssues: names })
  if (project.regionEffects || !analysis.canIsolate) return false
  for (const issue of [...names, ...visibility, ...errors]) {
    diags.push({ ...issue, file: changed === entry ? undefined : basename(changed), filePath: changed })
  }
  prior.pending = diags.length ? edit.block : undefined
  prior.revisions.set(unit, edit.revision)
  checkedDocuments.set(main, prior)
  analysis.finish(true)
  return true
}

function dependencyStamp(path: string): BigIntStats | undefined {
  try { return statSync(path, { bigint: true, throwIfNoEntry: false }) }
  catch { return undefined }
}

type RuleSnapshot = {
  entry: string
  revisions: Map<object, number>
  functions: WeakMap<object, Extract<Stmt, { kind: 'localFunc' }>>
  names: Set<string>
  project: ReturnType<typeof prepareSemanticProject>
}

// 只给常驻编译器借用。下一次编译可以更新其中的函数体，不能把结果交给编辑器或普通调用方保留。
export class RuleLoader {
  readonly syntax: ReturnType<typeof createDependencyCache>['syntaxView']
  previous?: RuleSnapshot
  constructor(cache: ReturnType<typeof createDependencyCache>) { this.syntax = cache.syntaxView }

  load(entry: string, options: Pick<LoadOptions, 'beforeRead' | 'onImport' | 'sourceOverride'>) {
    return loadProgramInternal(entry, undefined, { ...options, trackSources: true }, false, this)
  }

  update(entry: string, units: Map<string, CompilationUnit>) {
    const prior = this.previous
    this.previous = undefined
    if (!prior || prior.entry !== entry || prior.revisions.size !== units.size) return
    let change: { file: string; layout: object; edit: NonNullable<ReturnType<typeof lastBodyEdit>> } | undefined
    for (const [file, unit] of units) {
      const layout = declarationVersion(unit)
      if (!layout) return
      const before = prior.revisions.get(layout)
      const edit = lastBodyEdit(unit)
      if (before === (edit?.revision ?? 0)) continue
      if (before === undefined || change || !edit || before + 1 !== edit.revision || edit.movesCode) return
      change = { file, layout, edit }
    }
    const { project } = prior
    if (change) {
      const { file, layout, edit } = change
      const fn = prior.functions.get(edit.previous)
      if (!fn) return
      const analysis = beginAnalysis(units.values(), undefined, undefined, true, false)
      if (!analysis) return
      // 只修改编译器拥有的副本。检查失败时丢弃整个借用结果，交回常规流程生成完整诊断。
      fn.body = cloneSyntax(edit.block)
      trackSource(fn.body, file)
      const part = { usings: [], stmts: [fn], decls: [] }
      updateFlowFacts(part, analysis)
      if (!analysis.sameFlow(edit.previous, edit.block)) return
      if (checkNames(part, prior.names, undefined, undefined, analysis).length) return
      const full = project.unit
      const errors = checkSemantics(part, full.decls, full.stmts, full, { project, analysis })
      if (errors.length || project.regionEffects || !analysis.canIsolate) return
      analysis.finish(true)
      prior.functions.set(bodyVersion(fn.body)!, fn)
      prior.revisions.set(layout, edit.revision)
    }
    this.previous = prior
    return project.unit
  }
}

function loadProgramInternal(entryPath: string, entrySource: string | undefined, options: LoadOptions, view = false, rules?: RuleLoader): Loaded {
  const elapsed = startTiming('analysis')
  const loaded = analyzeProgram(entryPath, entrySource, options, view, rules)
  elapsed?.({ files: loaded.files.length, unity: !!loaded.preludeUnit, diagnostics: loaded.diags.length })
  return loaded
}

function analyzeProgram(entryPath: string, entrySource: string | undefined, options: LoadOptions, view: boolean, rules?: RuleLoader): Loaded {
  const entry = resolve(entryPath)
  const diags: Diagnostic[] = []
  const files: string[] = []
  const seen = new Set<string>()
  const cache = new Map<string, CompilationUnit>()
  const diagnosticSources = options.quickFixes ? new Map<string, SourceRows>() : undefined
  const brokenSources = new Set<string>()
  const extDecls: Decl[] = []
  const extFuncs: Stmt[] = []
  let linkedFunctions: Stmt[] | undefined
  const dependencies: string[] = []
  let unity = options.unity === true
  let aliases: ProjectUnityAliases | undefined
  function readAliases(unit: CompilationUnit): void {
    const previous = view ? checkedDocuments.get(recoveredBody(unit)?.original ?? unit)?.aliases : undefined
    try { aliases = readUnityAliases(entry, path => options.beforeRead?.(path, 'unity-aliases'), previous) }
    catch (error) {
      if (!(error instanceof UnityAliasError)) throw error
      diags.push({ severity: 'error', line: 1, col: 1, file: basename(error.file), filePath: error.file, message: error.message })
    }
  }

  function loadOne(path: string, isEntry: boolean, diskStamp?: BigIntStats, buffer?: string): CompilationUnit | null {
    if (seen.has(path)) return cache.get(path) ?? null
    seen.add(path)
    files.push(path)

    let src: string
    let cachedDiskSource = false
    try {
      options.beforeRead?.(path, 'source')
      let supplied = isEntry ? entrySource : buffer
      if (supplied === undefined && (isEntry || !options.quickFixes)) supplied = options.sourceOverride?.(path)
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

    const parsers = options.quickFixes ? editorDependencies : options
    const parseSource = isEntry ? parsers.parseEntry : parsers.parseDependency
    let ranges: Parameters<SyntaxVisitor>[1] | undefined
    const visit: SyntaxVisitor | undefined = isEntry ? visitEntry :
      options.onSource && src.includes('私有') ? (_, spans) => { ranges = spans } : undefined
    const parsed = rules ? rules.syntax(path, src, isEntry)
      : view ? editorDependencies.syntaxView(path, src, isEntry, visit)
      : parseSource ? parseSource(path, src) : parse(src)
    const unit = parsed.unit
    if (diagnosticSources) {
      const edit = lastBodyEdit(unit)
      diagnosticSources.set(path, new SourceRows(src, edit?.block.line, edit?.start))
    }
    const d = view ? parsed.diags.slice() : parsed.diags
    if (isEntry) {
      if (options.detectUnityBehaviour && declaresUnityBehaviour(unit)) unity = true
      if (unity) readAliases(unit)
    }
    options.onSource?.(path, src, unit, isEntry ? aliases?.hintSource : undefined, ranges)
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
    if (d.length > 0) {
      for (const x of d) {
        diags.push({ ...x, file: isEntry ? undefined : basename(path), filePath: path })
      }
      if (d.some((x) => x.severity === 'error')) {
        if (!options.quickFixes) return null
        brokenSources.add(path)
      }
    }
    if (options.trackSources && !rules) trackSource(unit, path)

    // 先递归处理依赖，保证被引文件排在被引者前面
    for (const directive of unit.usings) {
      const dep = resolveImport(path, directive.path)
      options.onImport?.(dep)
      if (seen.has(dep)) continue
      const buffer = options.quickFixes ? options.sourceOverride?.(dep) : undefined
      const diskStamp = options.quickFixes && buffer === undefined ? dependencyStamp(dep) : undefined
      options.onDependency?.(dep, buffer ?? diskStamp, path, directive)
      if (options.quickFixes ? buffer === undefined && diskStamp === undefined : !existsSync(dep)) {
        diags.push({
          severity: 'error', line: directive.line, col: directive.col, file: basename(path), filePath: path,
          message: `引「${directive.path}」找不到对应文件`,
          hint: `期望的文件：${dep}`,
          ...(directive.range ? { range: directive.range, quickFix: { kind: 'import', ...directive.range } as const } : {}),
        })
        continue
      }
      loadOne(dep, false, diskStamp, buffer)
    }

    if (!isEntry && !view) dependencies.push(path)
    return unit
  }

  const visitEntry: SyntaxVisitor | undefined = options.onEntrySyntax ? (unit, scopes) => {
    alignSyntax(unit)
    options.onEntrySyntax!(unit, scopes)
    options.onEntryScopes?.(unit, scopes)
  } : options.onEntryScopes
  let main = loadOne(entry, true)
  const reusablePrelude = unity ? options.unityPrelude ?? (options.quickFixes || options.detectUnityBehaviour ? getUnityPrelude() : undefined) : undefined
  const prelude = unity ? reusablePrelude ?? parse(UNITY_PRELUDE).unit : null
  if (main === null) {
    return { unit: { usings: [], stmts: [], decls: [] }, entry, files, diags, preludeUnit: prelude ?? undefined }
  }

  let revisions: Map<object, number> | undefined
  if (rules) {
    const updated = !diags.length && rules.update(entry, cache)
    if (updated) return { unit: updated, entry, files, diags }
    rules.previous = undefined
    revisions = new Map()
    for (const [file, raw] of cache) {
      const layout = declarationVersion(raw)
      if (layout) revisions.set(layout, lastBodyEdit(raw)?.revision ?? 0)
      alignSyntax(raw)
      const unit = copyUnit(raw)
      trackSource(unit, file)
      cache.set(file, unit)
    }
    main = cache.get(entry)!
  }

  const reusableView = view && !diags.length
  // 工作区外单独打开的组件使用 Player 的类型规则。Assets 中的脚本遵循项目设置。
  const preserveNamespaces = options.componentModule || aliases?.preserveNamespaces ||
    (view && unity && !options.unity && !!options.detectUnityBehaviour)
  const recoveredEntry = view && recoveredBody(main) && diags.every(d => d.syntax && d.filePath === entry)
  if ((reusableView || recoveredEntry) && checkEdit(main, cache, prelude, aliases, diagnosticSources!, entry, diags)) {
    return { unit: main, entry, files, diags, preludeUnit: prelude ?? undefined }
  }

  if (view) for (const unit of cache.values()) alignSyntax(unit)

  // 名字与成员检查：所有依赖都加载完后，被 引 文件的顶层名和类型也对主文件可见
  {
    const syntaxErr = diags.some((x) => x.severity === 'error')
    if (!syntaxErr || brokenSources.size > 0) {
      // 泛型实例化会改写调用并追加声明，先把本次请求的节点与解析快照隔离。
      const generics = syntaxErr ? undefined : genericExpansion(cache.values())
      const genericTypes = generics === true ? undefined : generics
      const expand = generics === true || (genericTypes && [...cache.values()].some(u => needsTypeInference(u, genericTypes)))
      // 诊断副本保留展开结果，源码快照仍保持用户输入的名称和类型。
      const inferred: CheckedDocument['inferred'] = reusableView && expand ? new WeakMap() : undefined
      const originalUnits = inferred ? [...cache.values()] : undefined
      if (view && expand) for (const [file, unit] of cache) cache.set(file, inferred ? copyUnit(unit, true) : cloneSyntax(unit, null))
      const allNames = new Set<string>()
      const allDecls: Decl[] = []
      const allFuncs: Stmt[] = []
      const allTop: Stmt[] = []
      const privateDeclOwners = new Map<Decl, string>()
      const privateFuncOwners = new Map<Stmt, string>()
      const privateNames = new Map<string, Set<string>>()
      const privateTypeNames = new Map<string, Set<string>>()
      const publicNames = new Set<string>()
      const publicTypes = new Map<string, string>()
      const qualifiedTypes = new Map<string, Exclude<Decl, { kind: 'namespace' }>>()
      const namespaceTypes = new Map<string, string>()
      function registerNamespace(file: string, prefix: string, decls: Decl[]) {
        for (const decl of decls) {
          const full = prefix + '.' + decl.name
          if (decl.kind === 'namespace') {
            registerNamespace(file, full, decl.decls)
            continue
          }
          if (qualifiedTypes.has(full)) {
            diags.push({ severity: 'error', line: decl.line, col: decl.col, filePath: file,
              file: file === entry ? undefined : basename(file), message: `类型「${full}」重复定义` })
          } else if (unity && !preserveNamespaces && (namespaceTypes.has(decl.name) || publicTypes.has(decl.name))) {
            diags.push({ severity: 'error', line: decl.line, col: decl.col, filePath: file,
              file: file === entry ? undefined : basename(file), message: `Unity 脚本类型「${decl.name}」重名`,
              hint: '请在 Assets/Csay中文别名.json 中开启「保留命名空间」，或给类型使用不同名称' })
          }
          qualifiedTypes.set(full, decl)
          if (unity && !preserveNamespaces) namespaceTypes.set(decl.name, file)
        }
      }
      const markPrivate = (owners: Map<string, Set<string>>, file: string, name: string): void => {
        const files = owners.get(name)
        if (files) files.add(file)
        else owners.set(name, new Set([file]))
      }
      const privateElsewhere = (owners: Map<string, Set<string>>, file: string, name: string): boolean => {
        const files = owners.get(name)
        return files !== undefined && !files.has(file)
      }
      const isPrivateFunc = (s: Stmt): boolean =>
        s.kind === 'localFunc' && (s.modifiers ?? []).includes('私有')
      const isPrivateDecl = (d: Decl): boolean =>
        'modifiers' in d && d.modifiers.includes('私有')
      const registerDecl = (file: string, decl: Decl): void => {
        allDecls.push(decl)
        if (decl.kind === 'namespace') return registerNamespace(file, decl.name, decl.decls)
        const local = isPrivateDecl(decl)
        const existing = publicTypes.get(decl.name) ?? (unity ? namespaceTypes.get(decl.name) : undefined)
        const repeated = privateTypeNames.get(decl.name)?.has(file) || existing === file
        if (file !== '<prelude>' && (repeated || (!local && existing && existing !== '<prelude>'))) {
          diags.push({ severity: 'error', line: decl.line, col: decl.col, filePath: file,
            file: file === entry ? undefined : basename(file), message: `类型「${decl.name}」重复定义`,
            hint: repeated ? '同一文件中的类型不能重名' : `已在「${relative(dirname(file), existing!)}」声明，若仅供本文件使用，可加上 私有` })
        }
        if (local) {
          privateDeclOwners.set(decl, file)
          markPrivate(privateTypeNames, file, decl.name)
        } else publicTypes.set(decl.name, file)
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
          allNames.add(ud.kind === 'namespace' ? ud.name.split('.')[0] : ud.name)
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
      const declsFor = (file: string): Decl[] => {
        if (privateNames.size === 0 || privateDeclOwners.size === 0) return allDecls
        const visible = allDecls.filter(decl => privateDeclOwners.has(decl)
          ? privateDeclOwners.get(decl) === file : !privateTypeNames.get(decl.name)?.has(file))
        return visible.length === allDecls.length ? allDecls : visible
      }
      const funcsFor = (file: string): Stmt[] =>
        privateNames.size === 0 || privateFuncOwners.size === 0 ? allFuncs
          : allFuncs.filter((fn) => !privateFuncOwners.has(fn) || privateFuncOwners.get(fn) === file)
      if (syntaxErr) {
        for (const file of brokenSources) {
          const unit = cache.get(file)
          const source = diagnosticSources?.get(file)
          if (!unit || source === undefined) continue
          const functions = new Set(funcsFor(file).filter(isFunc).map((f) => f.name))
          addBrokenNames(checkNames(unit, namesFor(file), source, functions), functions, file, entry, diags)
        }
        return { unit: main, entry, files, diags, preludeUnit: prelude ?? undefined }
      }
      try {
        if (expand) expandMethodGenerics([...cache.values()], inferred ? (block, refresh) => {
          const key = bodyVersion(block)
          if (key) {
            inferred.set(key, { block, refresh })
            if (generics === true) detachBodyVersion(block)
          }
        } : undefined)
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
      const analysis = generics === true && !inferred ? undefined : beginAnalysis(cache.values(), prelude ?? undefined,
        aliases?.sourceText, !!options.trackSources, view)
      // 缓存里的调用保留源码名，合并数据流时才按声明文件区分同名私有函数。
      let flowNames: WeakMap<Stmt | Decl, Map<string, string>> | undefined
      if (privateFuncOwners.size && cache.size > 1) {
        const local = new Map<string, Map<string, string>>()
        for (const [fn, file] of privateFuncOwners) {
          if (!isFunc(fn) || publicNames.has(fn.name) || privateNames.get(fn.name)?.size === 1) continue
          let names = local.get(file)
          if (!names) local.set(file, names = new Map())
          names.set(fn.name, file + '\0' + fn.name)
        }
        for (const [file, names] of local) {
          flowNames ??= new WeakMap()
          const u = cache.get(file)!
          for (const node of u.stmts) flowNames.set(node, names)
          for (const node of u.decls) flowNames.set(node, names)
        }
      }
      const project = prepareSemanticProject(programUnit, reusablePrelude, analysis, flowNames)
      // 重载序号按注册顺序分配，生成两种后端时也必须保持同一顺序。
      if (!view && (!unity || options.componentModule)) linkedFunctions = allFuncs
      const links = !view && (qualifiedTypes.size || (linkedFunctions && (privateFuncOwners.size || privateTypeNames.size)))
        ? prepareModuleLinks(programUnit, cache, linkedFunctions ? privateFuncOwners : new Map(),
            linkedFunctions ? privateTypeNames : new Map(), publicTypes, qualifiedTypes, analysis, preserveNamespaces) : undefined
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
      const hiddenFor = (file: string) => privateTypeNames.size
        ? { has: (name: string) => !publicTypes.has(name) && privateElsewhere(privateTypeNames, file, name) } : undefined
      const methods = reusableView && analysis ? new Map<Stmt, MethodScope>() : undefined
      const nameIssues = diagnosticSources && new Map<string, Diagnostic[]>()
      for (const [file, u] of cache) {
        const issues = checkNames(u, namesFor(file), diagnosticSources?.get(file), callableScope(file), analysis, undefined, methods)
        if (issues.length) nameIssues?.set(file, issues)
        for (const nd of issues) {
          nd.file = file === entry ? undefined : basename(file)
          nd.filePath = file
          diags.push(nd)
        }
        const hiddenTypes = hiddenFor(file)
        if (hiddenTypes) {
          for (const nd of checkTypeVisibility(u, hiddenTypes)) {
            diags.push({ ...nd, file: file === entry ? undefined : basename(file), filePath: file })
          }
        }
      }
      const semanticScope = (file: string) => {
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
        return { decls, funcs, regionUnit }
      }
      for (const [file, u] of cache) {
        const { decls, funcs, regionUnit } = semanticScope(file)
        const rows = diagnosticSources?.get(file)
        const context = { project, unity, unityAliases: aliases?.types, rows, analysis, annotate: !view, nameIssues: nameIssues?.get(file),
          linkFunction: links?.bind, linkType: links?.typeBinder(file) }
        for (const nd of checkSemantics(u, decls, funcs, regionUnit, context)) {
          diags.push({ ...nd, file: file === entry ? undefined : basename(file), filePath: file })
        }
      }
      if (prelude !== null) {
        const check = () => checkSemantics(prelude, allDecls, allFuncs, programUnit, { project, prelude: true, annotate: !reusablePrelude })
        const diagnostics = analysis && reusablePrelude ? analysis.checkPrelude(project, check) : check()
        for (const nd of diagnostics) diags.push(nd)
      }
      analysis?.finish()
      if (!diags.some(d => d.severity === 'error')) links?.apply()
      if (aliases?.types.size) {
        const aliasUnit = { usings: [], stmts: [], decls: aliases.declarations }
        for (const nd of checkSemantics(aliasUnit, allDecls)) {
          diags.push({ ...nd, line: 1, col: 1, file: basename(aliases.path), filePath: aliases.path, message: 'Unity 中文别名：' + nd.message })
        }
      }
      if (rules && revisions && revisions.size === cache.size && analysis?.canIsolate && !project.regionEffects &&
          !diags.length && !links && !allDecls.length && !allTop.length) {
        const functions: RuleSnapshot['functions'] = new WeakMap()
        for (const fn of allFuncs) if (isFunc(fn)) {
          const key = bodyVersion(fn.body)
          if (key) functions.set(key, fn)
        }
        rules.previous = { entry, revisions, functions, names: allNames, project }
        return { unit: project.unit, entry, files, diags }
      }
      if (methods && analysis?.canIsolate && !diags.length && !project.regionEffects &&
          allTop.every(s => s.kind === 'expr' || s.kind === 'var')) {
        const functions = new Map<Stmt, Stmt>()
        const revisions = new Map<CompilationUnit, number>()
        for (const unit of originalUnits ?? cache.values()) revisions.set(unit, lastBodyEdit(unit)?.revision ?? 0)
        for (const unit of cache.values()) {
          for (const stmt of unit.stmts) if (isFunc(stmt)) functions.set(stmt.body, stmt)
        }
        // 只保留最近编辑文件的可见集合，避免为每个文件保留一份完整工程的声明。
        let lastFile: string, lastScope: FileScope
        const scopeFor = (file: string): FileScope => {
          if (file !== lastFile) {
            lastFile = file
            lastScope = { names: namesFor(file), callables: callableScope(file)!, hiddenTypes: hiddenFor(file), ...semanticScope(file) }
          }
          return lastScope
        }
        if (checkedDocuments.size >= 4) checkedDocuments.delete(checkedDocuments.keys().next().value!)
        checkedDocuments.set(main, { revisions, prelude, aliases, project, scopeFor, functions, methods, genericTypes, inferred })
      }
    }
  }

  if (view) return { unit: main, entry, files, diags, preludeUnit: prelude ?? undefined }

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
      if (!linkedFunctions) extFuncs.push(fn)
      if (unity && fn.genericInstance) {
        unityInstances.push({ ...fn, genericOrigin: relative(dirname(entry), f).replace(/\\/g, '/') })
      }
    }
  }
  if (!linkedFunctions) for (const stmt of main.stmts) if (isFunc(stmt)) extFuncs.push(stmt)

  const preludeDecls = prelude === null ? [] : prelude.decls
  // 依赖的顶层语句按加载完成顺序先于引用者执行。
  const depTop: Stmt[] = []
  for (const file of dependencies) for (const stmt of cache.get(file)!.stmts) if (!isFunc(stmt)) depTop.push(stmt)
  const preludeFuncs = prelude === null ? [] : prelude.stmts.filter(isFunc)
  const statements = linkedFunctions ? [...linkedFunctions, ...depTop] : [...preludeFuncs, ...extFuncs, ...depTop]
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
    importedDecls: unity && extDecls.length ? extDecls : undefined,
    preludeUnit: prelude ?? undefined,
    unityAliases: aliases?.types,
    preserveNamespaces,
  }
}
