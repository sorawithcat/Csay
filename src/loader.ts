// 编译单元加载：处理 引 指令，把被引文件合并成一个编译单元。
// 规则：
//   引 数学;             → 加载同目录下的 数学.csay
//   被引文件的顶层语句按依赖顺序执行，然后才执行主文件的顶层语句
//   所有函数并入语句区，顶层变量和主文件一样提升为全局变量
// 重复引用会去重；同名类型不做冲突检查（教学规模用不上）。

import { readFileSync, existsSync } from 'node:fs'
import { resolve, dirname, basename } from 'node:path'
import { parse } from './parser.ts'
import { checkNames, collectNames, checkTypeVisibility } from './checker.ts'
import { checkSemantics, collectNullArgs } from './semantics.ts'
import { inferGenericArgs } from './generic-infer.ts'
import { expandMethodGenerics, MethodGenericError } from './method-generics.ts'
import { UNITY_PRELUDE } from './unity-prelude.ts'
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
}

export interface LoadOptions {
  /** 注入 Unity 常用对象声明；仅 C# Unity 后端使用。 */
  unity?: boolean
  /** 在读取每个源文件前记录编译所用的输入。 */
  beforeRead?: (path: string) => void
}

function isFunc(s: Stmt): s is Extract<Stmt, { kind: 'localFunc' }> {
  return s.kind === 'localFunc'
}

/** Windows 编辑器保存 UTF-8 时常带 BOM，词法器不该把它当作源字符。 */
function withoutBom(src: string): string {
  return src.charCodeAt(0) === 0xFEFF ? src.slice(1) : src
}

/** 引 的路径相对当前文件；不带扩展名时补 .csay。 */
function resolveImport(from: string, name: string): string {
  const dir = dirname(from)
  if (name.endsWith('.csay')) return resolve(dir, name)
  if (name.includes('/') || name.includes('\\')) return resolve(dir, name + '.csay')
  return resolve(dir, name + '.csay')
}

export function loadProgram(entryPath: string, options: LoadOptions = {}): Loaded {
  return loadProgramInternal(entryPath, undefined, options)
}

/** 与 loadProgram 相同，但入口文件用调用方提供的文本（用于编辑器的未保存缓冲区）。 */
export function loadProgramSource(entryPath: string, source: string, options: LoadOptions = {}): Loaded {
  return loadProgramInternal(entryPath, source, options)
}

function loadProgramInternal(entryPath: string, entrySource?: string, options: LoadOptions = {}): Loaded {
  const entry = resolve(entryPath)
  const diags: Diagnostic[] = []
  const files: string[] = []
  const seen = new Set<string>()
  const cache = new Map<string, CompilationUnit>()
  const extDecls: Decl[] = []
  const extFuncs: Stmt[] = []
  const depTop: Stmt[] = []
  const prelude = options.unity === true ? parse(UNITY_PRELUDE).unit : null

  function loadOne(path: string, isEntry: boolean): CompilationUnit | null {
    if (seen.has(path)) return cache.get(path) ?? null
    seen.add(path)
    files.push(path)

    let src: string
    try {
      options.beforeRead?.(path)
      src = withoutBom(isEntry && entrySource !== undefined ? entrySource : readFileSync(path, 'utf8'))
    } catch {
      diags.push({
        severity: 'error', line: 1, col: 1, file: isEntry ? undefined : basename(path), filePath: path,
        message: `读不到文件：${path}`,
        hint: '检查 引 后面的名字是否和文件名一致',
      })
      return null
    }

    const { unit, diags: d } = parse(src)
    cache.set(path, unit)
    if (d.length > 0) {      for (const x of d) {
        diags.push({ ...x, file: isEntry ? undefined : basename(path), filePath: path })
      }
      if (d.some((x) => x.severity === 'error')) return null
    }
    inferGenericArgs(unit)

    // 先递归处理依赖，保证被引文件排在被引者前面
    for (const u of unit.usings) {
      const dep = resolveImport(path, u)
      if (!existsSync(dep)) {
        diags.push({
          severity: 'error', line: 1, col: 1, file: basename(path), filePath: path,
          message: `引「${u}」找不到对应文件`,
          hint: `期望的文件：${dep}`,
        })
        continue
      }
      loadOne(dep, false)
    }

    if (!isEntry) {
      // 后序压入：依赖的顶层语句先于引用者执行。
      depTop.push(...unit.stmts.filter((s) => !isFunc(s)))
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
    if (!syntaxErr) {
      const allNames = new Set<string>()
      const allDecls: Decl[] = []
      const allFuncs: Stmt[] = []
      const allTop: Stmt[] = []
      const declOwner = new Map<Decl, string>()
      const funcOwner = new Map<Stmt, string>()
      const privateNames = new Map<string, Set<string>>()
      const publicNames = new Set<string>()
      const isPrivateFunc = (s: Stmt): boolean =>
        s.kind === 'localFunc' && (s.modifiers ?? []).includes('私有')
      const isPrivateDecl = (d: Decl): boolean =>
        'modifiers' in d && d.modifiers.includes('私有')
      if (prelude !== null) {
        collectNames(prelude.stmts, allNames)
        for (const d of prelude.decls) {
          allDecls.push(d)
          declOwner.set(d, '<prelude>')
          allNames.add(d.name)
          publicNames.add(d.name)
        }
        for (const f of prelude.stmts.filter(isFunc)) {
          allFuncs.push(f)
          funcOwner.set(f, '<prelude>')
          publicNames.add(f.name)
        }
      }
      for (const [file, u] of cache) {
        collectNames(u.stmts, allNames)
        for (const ud of u.decls) {
          allDecls.push(ud)
          declOwner.set(ud, file)
          if (ud.kind === 'class' || ud.kind === 'struct' || ud.kind === 'interface' || ud.kind === 'enum') allNames.add(ud.name)
          if (isPrivateDecl(ud)) {
            const set = privateNames.get(file) ?? new Set<string>()
            set.add(ud.name)
            privateNames.set(file, set)
          } else {
            publicNames.add(ud.name)
          }
        }
        for (const f of u.stmts.filter(isFunc)) {
          allFuncs.push(f)
          funcOwner.set(f, file)
          allNames.add(f.name)
          if (isPrivateFunc(f)) {
            const set = privateNames.get(file) ?? new Set<string>()
            set.add(f.name)
            privateNames.set(file, set)
          } else {
            publicNames.add(f.name)
          }
        }
        allTop.push(...u.stmts.filter((s) => !isFunc(s)))
      }
      const namesFor = (file: string): Set<string> => {
        const out = new Set(allNames)
        for (const [owner, names] of privateNames) {
          if (owner === file) continue
          for (const name of names) if (!publicNames.has(name)) out.delete(name)
        }
        return out
      }
      const declsFor = (file: string): Decl[] =>
        allDecls.filter((d) => !isPrivateDecl(d) || declOwner.get(d) === file)
      const funcsFor = (file: string): Stmt[] =>
        allFuncs.filter((f) => !isPrivateFunc(f) || funcOwner.get(f) === file)
      const globalNullParams = collectNullArgs({ usings: [], stmts: [...allFuncs, ...allTop], decls: allDecls })
      const nullUnit: CompilationUnit = { usings: [], stmts: [...allFuncs, ...allTop], decls: allDecls }
      try {
        expandMethodGenerics([...cache.values()])
      } catch (e) {
        const at = e instanceof MethodGenericError ? e : null
        diags.push({
          severity: 'error', line: at?.line ?? 1, col: at?.col ?? 1,
          message: e instanceof Error ? e.message : String(e),
        })
      }
      for (const [file, u] of cache) {
        for (const nd of checkNames(u, namesFor(file))) {
          diags.push({ ...nd, file: file === entry ? undefined : basename(file), filePath: file })
        }
        const hiddenTypes = new Set(
          allDecls.filter((d) => isPrivateDecl(d) && declOwner.get(d) !== file).map((d) => d.name),
        )
        for (const nd of checkTypeVisibility(u, hiddenTypes)) {
          diags.push({ ...nd, file: file === entry ? undefined : basename(file), filePath: file })
        }
      }
      for (const [file, u] of cache) {
        const decls = declsFor(file)
        const funcs = funcsFor(file)
        const regionUnit: CompilationUnit = { usings: [], stmts: [...funcs, ...allTop], decls }
        for (const nd of checkSemantics(u, decls, funcs, regionUnit, globalNullParams, { nullUnit, unity: options.unity })) {
          diags.push({ ...nd, file: file === entry ? undefined : basename(file), filePath: file })
        }
      }
      if (prelude !== null) {
        for (const nd of checkSemantics(prelude, allDecls, allFuncs, { usings: [], stmts: [...allFuncs, ...allTop], decls: allDecls }, globalNullParams)) diags.push(nd)
      }
    }
  }

  // files 里除了 entry 都是依赖；按加载顺序取它们的声明与函数
  for (const f of files) {
    if (f === entry) continue
    const dep = cache.get(f)
    if (dep === undefined) continue
    extDecls.push(...dep.decls)
    extFuncs.push(...dep.stmts.filter(isFunc))
  }
  extFuncs.push(...main.stmts.filter(isFunc))

  const preludeDecls = prelude === null ? [] : prelude.decls
  const preludeFuncs = prelude === null ? [] : prelude.stmts.filter(isFunc)
  return {
    unit: {
      usings: [],
      stmts: [...preludeFuncs, ...extFuncs, ...depTop, ...main.stmts.filter((s) => !isFunc(s))],
      decls: [...preludeDecls, ...extDecls, ...main.decls],
    },
    entry,
    files,
    diags,
    entryUnit: main,
    preludeUnit: prelude ?? undefined,
  }
}
