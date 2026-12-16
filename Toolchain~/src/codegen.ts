// Csay 代码生成器：AST → C 源码。
// 类型用字符串编码，避免引入庞大的联合类型：
//   基本类型  整数 / 浮点数 / 长小数 / 文本 / 真假 / 无
//   数组      整数[] 等
//   对象      类:点 / 结构:点
//   枚举      枚举:星期
//   容器      列表:整数 / 表:文本:整数
//   内置      条目（CsayEntry）/ 异常（CsayStr）
// 遇到真正做不了的东西抛 Unsupported，绝不生成半截错误的 C。

import { Buffer } from 'node:buffer'
import { canQueryInPlace, freshList, iterationSource, arrayOf, arrayElement, isArrayType, isBoxedContainer, isMapValue, isJsonDataField } from './stdlib.ts'
import { isYieldCall, lambdaReferences, patternBinding } from './ast.ts'
import { planTextLoops } from './text-loops.ts'
import { integerLiteralType, signedMinimum } from './numeric-types.ts'
import type { CompilationUnit, Stmt, Expr, StringSeg, TypeRef, Param, Accessor, Decl } from './ast.ts'
import { caseBounds, isLiteralCase, selectionGroups } from './selection.ts'
import { arrangeArguments } from './arguments.ts'
import { RUNTIME_C } from './runtime.ts'
import { RUNTIME_ASYNC_C } from './runtime/async.ts'
import { expandGenerics } from './generics.ts'
import { builtinCallable, callableSignatureKey, callableTypeError } from './callable-types.ts'

export class Unsupported extends Error {}

type CType = string
type Assignment = Extract<Expr, { kind: 'assign' }> & { postfix?: boolean }
function needsUpdateRef(e: Assignment, type: CType): boolean {
  return e.postfix !== undefined || !!e.uint64 || type === '十进制' && e.op !== '=' || type === '文本' && e.op === '+='
}
const decimalUpdates: Record<string, string> = { '+=': 'csay_dec_add', '-=': 'csay_dec_sub', '*=': 'csay_dec_mul', '/=': 'csay_dec_div', '%=': 'csay_dec_mod' }
const jumpCode = { return: 1, break: 2, continue: 3 }
type Jump = keyof typeof jumpCode
interface ExitScope {
  kind: 'region' | 'handler' | 'cleanup'
  id: string
  loopDepth: number
  switchDepth: number
  jumps: Set<Jump>
  result?: CType
}

function minArgsOf(params: Param[]): number {
  const i = params.findIndex((p) => p.def !== null)
  return i < 0 ? params.length : i
}

const PRIM: Record<string, CType> = {
  '字节': '字节', '有符号字节': '有符号字节',
  '短整数': '短整数', '无符号短整数': '无符号短整数',
  '整数': '整数', '无符号整数': '无符号整数',
  '长整数': '长整数', '无符号长整数': '无符号长整数',
  '浮点数': '浮点数', '长小数': '长小数', '十进制': '十进制',
  '文本': '文本', '字符': '字符', '真假': '真假', '无': '无', '任意': '任意',
}

const INT_CASTS: Record<string, string> = {
  '字节': 'uint8_t', '有符号字节': 'int8_t',
  '短整数': 'int16_t', '无符号短整数': 'uint16_t',
  '整数': 'int32_t', '无符号整数': 'uint32_t',
  '长整数': 'int64_t', '无符号长整数': 'uint64_t',
  '字符': 'uint16_t',
}

const ANY_TAGS = new Map<string, number>([
  ['空', 0], ['整数', 1], ['长小数', 2], ['浮点数', 3], ['真假', 4], ['文本', 5], ['字符', 6],
  ['十进制', 8], ['字节', 9], ['有符号字节', 10], ['短整数', 11], ['无符号短整数', 12],
  ['无符号整数', 13], ['长整数', 14], ['无符号长整数', 15],
])

function isIntegerType(t: CType): boolean {
  return INT_CASTS[t] !== undefined
}

function listScalar(t: CType) {
  if (isIntegerType(t)) return 'int'
  return t === '浮点数' ? 'float32' : t === '长小数' ? 'float' : t === '文本' ? 'str' : t === '真假' ? 'bool' : null
}

function listOrder(t: CType) {
  return t === '无符号长整数' ? 'uint' : listScalar(t)
}

const ERROR_KINDS: Record<string, number> = {
  '异常': 0, '参数异常': 1, '状态异常': 2, '文件异常': 3, '越界异常': 4, '格式异常': 5, '取消异常': 6, '超时异常': 7,
}

function isErrorType(t: CType): boolean {
  return t === '异常' || t.startsWith('异常:')
}

function errorKindOf(t: CType): number {
  return t.startsWith('异常:') ? ERROR_KINDS[t.slice(3)] : 0
}

type Visibility = '公开' | '私有' | '保护' | '内部'

interface FieldInfo { name: string; cn: string; type: CType; vis: Visibility; isPrivate: boolean; isReadonly: boolean; isConst: boolean; isStatic: boolean; exported: boolean; init: Expr | null; constC: string | null }
interface MethodInfo {
  dispatch?: string
  name: string; cn: string; ret: CType; params: CType[]; paramNames: string[]; defaults: (Expr | null)[]; modes: ('ref' | 'out' | null)[]; minArgs: number; isStatic: boolean; vis: Visibility; isPrivate: boolean; raw: any
}
interface PropInfo {
  name: string; type: CType; getCn: string | null; setCn: string | null; vis: Visibility; isPrivate: boolean; isStatic: boolean; raw: any
}
interface CallSignature { params: CType[]; paramNames: string[]; defaults?: (Expr | null)[]; modes?: ('ref' | 'out' | null)[] }
interface CallArguments { args: string[]; setup: string }
interface CtorInfo extends CallSignature { cn: string; initCn: string; defaults: (Expr | null)[]; modes: ('ref' | 'out' | null)[]; minArgs: number; vis: Visibility; raw: any }
interface IfaceMethod { owner: string; name: string; cn: string; ret: CType; params: CType[]; modes: ('ref' | 'out' | null)[]; defaults: (Expr | null)[]; minArgs: number; paramNames: string[] }
interface IfaceProp { name: string; type: CType; hasGet: boolean; hasSet: boolean }
interface DelegateInfo { name: string; cn: string; params: CType[]; ret: CType; paramNames: string[] }
interface OwnedMethod { owner: string; method: MethodInfo }
type MethodSignature = Pick<MethodInfo, 'name' | 'params' | 'modes'>
const closeSignature: MethodSignature = { name: '关闭', params: [], modes: [] }
const noMethods: readonly OwnedMethod[] = []
interface IfaceMethodSlot { method: IfaceMethod; index: number }
interface AbstractMethods { owner: TypeInfo; methods: MethodInfo[]; inherited?: AbstractMethods }
interface TypeInfo {
  kind: 'class' | 'struct' | 'interface' | 'enum'
  name: string
  cn: string
  base: string | null
  /** 是否抽象类：不能直接 新 */
  isAbstract: boolean
  /** 是否密封类：不能被继承 */
  isSealed: boolean
  /** 实现的接口名，按声明顺序 */
  impls: string[]
  interfaceTables?: ReadonlyMap<string, string>
  tagPath: string
  abstractMethods?: AbstractMethods
  fields: FieldInfo[]
  fieldsByName?: Map<string, FieldInfo>
  staticFieldsByName?: Map<string, FieldInfo>
  methods: MethodInfo[]
  methodsByName?: Map<string, OwnedMethod[]>
  props: PropInfo[]
  propsByName?: Map<string, PropInfo>
  staticPropsByName?: Map<string, PropInfo>
  ctors: CtorInfo[]
  tag: number
  lastClassTag?: number
  enumItems: { name: string; cn: string }[]
  /** 仅接口：按声明顺序，索引即虚表槽位 */
  ifaceMethods: IfaceMethod[]
  ifaceMethodsByName?: Map<string, IfaceMethodSlot[]>
  ifaceProps: IfaceProp[]
}

function strLit(s: string): string {
  const bytes = Buffer.from(s, 'utf8')
  let esc = ''
  for (const b of bytes) esc += '\\' + b.toString(8).padStart(3, '0')
  return `csay_str("${esc}", ${bytes.length})`
}

interface Value { c: string; t: CType; env?: string; direct?: boolean }

/** 命名空间只做声明分组，编译时展开为同一作用域的声明。 */
type FlatDecl = Exclude<Decl, { kind: 'namespace' }>
function flattenDecls(decls: Decl[], out: FlatDecl[] = []): FlatDecl[] {
  for (const d of decls) {
    if (d.kind === 'namespace') flattenDecls(d.decls, out)
    else out.push(d)
  }
  return out
}

function insertLines(out: string[], index: number, ...sections: string[][]): void {
  let count = 0
  for (const section of sections) count += section.length
  if (count === 0) return
  const end = out.length
  out.length += count
  out.copyWithin(index + count, index, end)
  for (const section of sections) {
    for (const line of section) out[index++] = line
  }
}

interface FuncInfo { cn: string; ret: CType; params: CType[]; defaults: (Expr | null)[]; minArgs: number; paramNames: string[]; modes: ('ref' | 'out' | null)[] }

export class CodeGen {
  private out: string[] = []
  private names = new Map<string, string>()
  private counter = 0
  private scopes: Map<string, CType>[] = [new Map()]
  private funcs = new Map<string, FuncInfo[]>()
  private refNames = new Map<string, string>()
  private types = new Map<string, TypeInfo>()
  private inheritanceRoots?: TypeInfo[]
  private derivedTypes = new Map<TypeInfo, TypeInfo[]>()
  private inheritedMethods = new WeakMap<TypeInfo, Map<string, readonly OwnedMethod[]>>()
  private implementations = new WeakMap<MethodSignature, Map<TypeInfo, OwnedMethod | null>>()
  private interfaceCasts = new Set<string>()
  /** 命名空间限定的类型名（A.B.C）→ 实际类型名。 */
  private typeAliases = new Map<string, string>()
  private delegates = new Map<string, DelegateInfo>()
  private delegateOrder: DelegateInfo[] = []
  private lambdaProtos: string[] = []
  private lambdaBodies: string[] = []
  private lambdaCounter = 0
  private mapEntryTypes = new Map<CType, { cn: string; key: CType; value: CType }>()
  private lambdaBlockRet: CType | null = null
  private file: string
  private debug: boolean
  private indent = 0
  private selfType: string | null = null
  private inCtor = false
  private currentRet: CType | null = null
  // 按词法嵌套顺序退出区域、异常处理器和清理块。
  private exits: ExitScope[] = []
  private loopDepth = 0
  /** 文本 选择 用 if 链生成，跳出 需要跳到链尾而不是跳出外层循环。 */
  private switchBreakStack: { label?: string; loopDepth: number }[] = []
  /** 当前正在生成的方法所属的类，方法表供裸调用同类方法使用 */
  private textLoops?: ReturnType<typeof planTextLoops>
  private debuggerMode = false
  private debuggerName: string | null = null
  private debugDumps = new Map<string, string>()
  private debugItems = new Map<string, string>()
  private debugObjects = new Map<string, { emit: string; count: number }>()
  private debugSources = new Map<string, string>()
  private debugHelpers: string[] = []
  private jsonTypes = new Set<TypeInfo | '任意'>()
  private boxedTypes = new Set<TypeInfo | '任意'>()
  private containerTypes = new Map<CType, string>()

  constructor(file: string, debug = false, debuggerMode = false) {
    this.file = file
    this.debug = debug
    this.debuggerMode = debuggerMode
  }

  // ---------------- 基础设施 ----------------

  private debuggerEnter(name: string): void {
    this.push('CsayDbgFrame csay_frame = {0};')
    this.push(`csay_dbg_enter(&csay_frame, ${JSON.stringify(name)});`)
  }

  private debuggerAt(line: number, source: string): void {
    const file = source.replace(/\\/g, '\\\\').replace(/"/g, '\\"')
    this.push(`#line ${line} "${file}"`)
    const addresses: string[] = []
    const dump: string[] = []
    const reads: string[] = []
    const seen = new Set<string>()
    const labels = new Set<string>()
    for (let i = this.scopes.length - 1; i >= 0; i--) {
      const scope = this.scopes[i]
      for (const [cn, t] of scope) {
        if (seen.has(cn)) continue
        seen.add(cn)
        if (!this.debuggable(t)) continue
        const ref = cn !== '自' ? this.cname(cn) :
          t.startsWith('结构:') && this.debuggerName !== '匿名函数' ? '(*self)' : 'self'
        const label = cn === '__value__' && ref === '_value' ? '值' : cn
        if (labels.has(label)) continue
        labels.add(label)
        const slot = addresses.length
        const value = `(*(${this.cType(t)} const*)v[${slot}])`
        addresses.push(`&(${ref})`)
        const array = this.isArray(t)
        const list = t.startsWith('列表:')
        const map = t.startsWith('表:')
        const elem = array ? arrayElement(t) : list ? t.slice(3) : t
        const length = array ? `csay_array_len(${value})` : `(${value} ? ${value}->len : 0)`
        if (array || list || map) {
          const keys = [label + '.长度']
          if (list || map) keys.push(label + '.数量')
          reads.push(`        if (${keys.map(k => `!strcmp(key, ${JSON.stringify(k)})`).join(' || ')}) { *out = ${length}; return 'i'; }`)
        }
        if (map) {
          const { k, v } = this.mapParts(t)
          if (this.debugComparable(v)) {
            const prefix = JSON.stringify(label + (k === '文本' ? '#' : k === '真假' ? '?' : ''))
            const test = k === '文本' ? `!strncmp(key, ${prefix}, sizeof(${prefix}) - 1)` : `!strcmp(key, ${prefix})`
            const key = k === '文本' ? `csay_str(key + sizeof(${prefix}) - 1, index)` : 'index'
            reads.push(`        if (index >= 0 && ${test} && ${value}) {
            ${this.cType(k)} mapKey = ${key};
            const ${this.cType(v)}* found = csay_map_ptr(${value}, &mapKey);
            if (!found) return 0;
            *out = (CsayInt)*found;
            return '${v === '真假' ? 'b' : 'i'}';
        }`)
          }
        } else if (!array && this.isObj(t)) {
          const { emit } = this.debugObject(t)
          const prefix = JSON.stringify(label + '.')
          const data = this.isClass(t) ? value : `&(${value})`
          reads.push(`        if (index < 0 && !strncmp(key, ${prefix}, sizeof(${prefix}) - 1)) return ${emit}_read(${data}, key + sizeof(${prefix}) - 1, out);`)
        }
        if (this.debugComparable(elem)) {
          const check = array || list ? `index >= 0 && index < ${length}` : 'index < 0'
          const item = array ? `${value}[index]` : list ? `((const ${this.cType(elem)}*)${value}->data)[index]` : value
          reads.push(`        if (!strcmp(key, ${JSON.stringify(label)}) && ${check}) { *out = (CsayInt)${item}; return '${elem === '真假' ? 'b' : 'i'}'; }`)
        }
        dump.push('    ' + this.debugVariable(label, value, t, slot))
      }
    }
    // 同一组局部变量共用一个取值函数。未停下时不做格式化和跨进程传输。
    const body = dump.length ? ['    if (key) {', ...reads, '        return 0;', '    }', ...dump, '    return 0;'].join('\n') : ''
    let name = this.debugDumps.get(body)
    if (!name && body) {
      name = 'csay_dump_' + this.debugDumps.size
      this.debugDumps.set(body, name)
      this.debugHelpers.push(`static int ${name}(const void** v, const char* key, CsayInt index, CsayInt* out, CsayDbgPage* page) {\n${body}\n}`)
    }
    const vars = addresses.length ? `(const void*[]){${addresses.join(', ')}}` : 'NULL'
    let table = this.debugSources.get(file)
    if (!table) {
      table = 'csay_dbg_source_' + this.debugSources.size
      this.debugSources.set(file, table)
      this.debugHelpers.push(`static CsayDbgSource ${table};`)
    }
    this.push(`csay_dbg_probe(&${table}, __FILE__, __LINE__, ${name ?? 'NULL'}, ${vars});`)
    // 探针和执行语句映射到同一行。
    if (!this.debug) this.push(`#line ${line} "${file}"`)
  }

  private debuggable(t: CType): boolean {
    if (this.isArray(t)) return this.debuggable(arrayElement(t))
    if (t.startsWith('列表:')) return this.debuggable(t.slice(3))
    if (t.startsWith('表:')) return this.debuggable(this.mapParts(t).v)
    if (this.isObj(t)) return this.types.has(this.objName(t))
    return isIntegerType(t) || t.startsWith('枚举:') || ['字符', '文本', '真假', '浮点数', '长小数', '任意', '十进制'].includes(t)
  }

  private debugComparable(t: CType): boolean {
    return t === '真假' || (isIntegerType(t) && t !== '无符号长整数')
  }

  private debugItem(elem: CType): string {
    const existing = this.debugItems.get(elem)
    if (existing) return existing
    const emit = 'csay_dbg_item_' + this.debugItems.size
    this.debugItems.set(elem, emit)
    const signature = `static void ${emit}(const void* data, CsayInt i, CsayDbgPage* page)`
    this.debugHelpers.push(signature + ';')
    const item = this.debugVariable('', `((${this.cType(elem)} const*)data)[i]`, elem, -1)
    this.debugHelpers.push(`${signature} {\n    ${item}\n}`)
    return emit
  }

  private debugObject(t: CType): { emit: string; count: number } {
    const existing = this.debugObjects.get(t)
    if (existing) return existing
    const info = this.types.get(this.objName(t))!
    const fields = new Map<string, { type: CType; path: string }>()
    let base = ''
    for (let cur: typeof info | undefined = info; cur; cur = cur.base ? this.types.get(cur.base) : undefined) {
      for (const field of cur.fields) {
        if (field.isStatic || fields.has(field.name) || !this.debuggable(field.type)) continue
        fields.set(field.name, { type: field.type, path: base + field.cn })
      }
      base += 'base.'
    }
    // 字段可以直接或通过容器引用自身，先登记读取函数再生成各个分支。
    const emit = 'csay_dbg_fields_' + this.debugObjects.size
    const result = { emit, count: fields.size }
    this.debugObjects.set(t, result)
    const signature = `static void ${emit}(const void* data, CsayInt i, CsayDbgPage* page)`
    this.debugHelpers.push(signature + ';', `static const char* const ${emit}_names[] = {${[...fields.keys()].map(f => JSON.stringify(f)).join(', ') || 'NULL'}};`)
    const cases = [...fields.values()].map(({ type, path }, index) =>
      `    case ${index}: ${this.debugVariable('', 'obj->' + path, type, -1)} break;`)
    this.debugHelpers.push(`${signature} {\n    const ${info.cn}* obj = data;\n    switch (i) {\n${cases.join('\n')}\n    }\n}`)
    const reads = [...fields.entries()].filter(([, field]) => this.debugComparable(field.type)).map(([name, field]) =>
      `    if (!strcmp(key, ${JSON.stringify(name)})) { *out = (CsayInt)obj->${field.path}; return '${field.type === '真假' ? 'b' : 'i'}'; }`)
    this.debugHelpers.push(`static int ${emit}_read(const ${info.cn}* obj, const char* key, CsayInt* out) {
    if (!obj) return 0;
${reads.join('\n')}
    return 0;
}`)
    return result
  }

  private debugVariable(name: string, value: string, t: CType, slot: number): string {
    const key = JSON.stringify(name + '|' + t)
    if (this.isArray(t) || t.startsWith('列表:')) {
      const array = this.isArray(t)
      const elem = array ? arrayElement(t) : t.slice(3)
      const emit = this.debugItem(elem)
      const data = array ? value : `${value} ? ${value}->data : NULL`
      const len = array ? `csay_array_len(${value})` : `${value}->len`
      return `if (!page || page->slot == ${slot}) csay_dbg_collection(${key}, ${slot}, ${data}, ${value} ? ${len} : -1, ${emit}, page, NULL);`
    }
    if (t.startsWith('表:')) {
      const { k, v } = this.mapParts(t)
      const kind = k === '文本' ? 's' : k === '真假' ? 'b' : k === '无符号长整数' ? 'u' : 'i'
      return `if (!page || page->slot == ${slot}) csay_dbg_map(${key}, ${slot}, ${value}, '${kind}', ${this.debugItem(v)}, page);`
    }
    if (this.isObj(t)) {
      const { emit, count } = this.debugObject(t)
      const data = this.isClass(t) ? value : `&(${value})`
      const len = this.isClass(t) ? `${value} ? ${count} : -1` : String(count)
      return `if (!page || page->slot == ${slot}) csay_dbg_collection(${key}, ${slot}, ${data}, ${len}, ${emit}, page, ${emit}_names);`
    }
    // 数值直接写到调试管道，避免每次暂停都在程序堆里分配临时文本。
    const number = (fmt: string, cast: string) =>
      `if (!page) fprintf(stderr, "##CSAYDBG|V|%s|${fmt}\\n", ${key}, (${cast})${value});`
    if (t === '浮点数') return number('%.9g', 'double')
    if (t === '长小数') return number('%.17g', 'double')
    if (t === '无符号长整数') return number('%llu', 'unsigned long long')
    if (isIntegerType(t) || t === '字符' || t.startsWith('枚举:')) return number('%lld', 'long long')
    const render = t === '真假' ? 'csay_str_of_bool' : t === '任意' ? 'csay_any_to_str' : t === '十进制' ? 'csay_dec_to_text' : ''
    return `if (!page) csay_dbg_var_str(${key}, ${render}(${value}));`
  }

  private push(line: string): void {
    this.out.push('    '.repeat(this.indent) + line)
  }

  private fresh(prefix: string): string {
    return prefix + this.counter++
  }

  private cname(cn: string): string {
    const ref = this.refNames.get(cn)
    if (ref !== undefined) return ref
    let v = this.names.get(cn)
    if (v === undefined) {
      v = 'n' + this.counter++
      this.names.set(cn, v)
    }
    return v
  }

  private declareVar(cn: string, t: CType): void {
    this.scopes[this.scopes.length - 1].set(cn, t)
  }

  private lookup(cn: string): CType | undefined {
    for (let i = this.scopes.length - 1; i >= 0; i--) {
      const t = this.scopes[i].get(cn)
      if (t === undefined) continue
      // 局部变量优先于成员，成员优先于入口的同名变量。调试器仍可读取入口变量。
      if (i === 0 && this.selfType) {
        const owner = this.objName(this.selfType)
        if (this.findField(owner, cn) || this.findStaticField(owner, cn) || this.findProp(owner, cn)) return undefined
      }
      return t
    }
    return undefined
  }

  private enter(): void { this.scopes.push(new Map()) }
  private leave(): void { this.scopes.pop() }

  // ---------------- 类型 ----------------

  private needsAsync = false

  private resolveType(t: TypeRef): CType {
    if (t.kind === 'array') return arrayOf(this.resolveType(t.elem))
    if (t.kind === 'named' && t.name.endsWith('?')) {
      return `可空:${this.resolveType({ ...t, name: t.name.slice(0, -1) })}`
    }
    const alias = this.typeAliases.get(t.name)
    if (alias !== undefined && t.typeArgs.length === 0) return alias
    if (t.name === '任务' || t.name === '取消源') {
      this.needsAsync = true
      return t.name === '任务' ? `任务<${t.typeArgs.length ? this.resolveType(t.typeArgs[0]) : '无'}>` : t.name
    }
    const signature = builtinCallable(t, alias !== undefined)
    if (signature) {
      const invalid = callableTypeError(signature)
      if (invalid) throw new Unsupported(invalid)
      const params = signature.params.map((p) => this.resolveType(p))
      const ret = this.resolveType(signature.ret)
      const key = callableSignatureKey(params, ret)
      if (!this.delegates.has(key)) {
        let name: string
        do { name = `builtin_delegate_${this.counter++}` }
        while (this.types.has(name) || this.delegates.has(name))
        const info: DelegateInfo = {
          name: t.name, cn: `Csay_${name}`, params, ret, paramNames: params.map((_, i) => `p${i}`),
        }
        this.delegates.set(key, info)
        this.delegateOrder.push(info)
      }
      return `委托:${key}`
    }
    if (t.name === '列表' || t.name === '集合' || t.name === '队列' || t.name === '栈') {
      if (t.typeArgs.length !== 1) throw new Unsupported(`${t.name} 需要 1 个类型参数`)
      return `列表:${this.resolveType(t.typeArgs[0])}`
    }
    if (t.name === '表' || t.name === '字典') {
      if (t.typeArgs.length !== 2) throw new Unsupported('表 需要 2 个类型参数')
      const k = this.resolveType(t.typeArgs[0])
      const v = this.resolveType(t.typeArgs[1])
      if (k !== '文本' && k !== '真假' && !isIntegerType(k)) throw new Unsupported('表的键只支持 文本、整数或真假类型')
      if (!isMapValue(v)) throw new Unsupported(`表的值不支持类型「${v}」`)
      return `表:${k}:${v}`
    }
    if (t.typeArgs.length > 0) throw new Unsupported('自定义泛型')

    if (ERROR_KINDS[t.name] !== undefined) {
      return t.name === '异常' ? '异常' : `异常:${t.name}`
    }

    const prim = PRIM[t.name]
    if (prim !== undefined) return prim

    if (this.delegates.has(t.name)) return `委托:${t.name}`

    const info = this.types.get(t.name)
    if (info === undefined) throw new Unsupported(`类型「${t.name}」`)
    if (info.kind === 'enum') return `枚举:${info.name}`
    if (info.kind === 'interface') return `接口:${info.name}`
    return `${info.kind === 'class' ? '类' : '结构'}:${info.name}`
  }

  private cType(t: CType): string {
    switch (t) {
      case '字节': case '有符号字节': case '短整数': case '无符号短整数':
      case '整数': case '无符号整数': case '长整数': case '无符号长整数': case '字符':
        return 'CsayInt'
      case '浮点数': return 'CsayFloat32'
      case '长小数': return 'CsayFloat'
      case '十进制': return 'CsayDec'
      case '文本': return 'CsayStr'
      case '真假': return 'CsayBool'
      case '任意': return 'CsayAny'
      case '无': return 'void'
      case '条目': return 'CsayEntry'
      case '异常': return 'CsayError'
      default: break
    }
    if (t.startsWith('异常:')) return 'CsayError'
    if (t.startsWith('任务<') && t.endsWith('>')) return 'CsayTask*'
    if (t === '取消源') return 'CsayCancellation*'
    if (t.startsWith('条目:')) return this.mapEntryType(t).cn
    if (t.startsWith('表:')) return 'CsayMap*'
    if (this.isArray(t)) return this.cType(arrayElement(t)) + '*'
    if (t.startsWith('列表:')) return 'CsayList*'
    if (t.startsWith('委托:')) return this.delegates.get(t.slice(3))!.cn
    if (t.startsWith('枚举:')) return 'Csay_' + t.slice(3)
    if (t.startsWith('接口:')) return 'Csay_' + t.slice(3) + '_Ref'
    if (t.startsWith('类:')) return 'Csay_' + t.slice(2) + '*'
    if (t.startsWith('结构:')) return 'Csay_' + t.slice(3)
    if (t.startsWith('可空:')) return 'CsayAny'
    throw new Unsupported(`类型 ${t}`)
  }

  /** JSON序列化 的递归类型描述。 */
  private jsonDesc(t: CType, types = this.jsonTypes): string | null {
    if (t === '任意') {
      types.add(t)
      return 'v'
    }
    if (t === '文本') return 's'
    if (t === '字符') return 'c'
    if (t === '无符号长整数') return 'u'
    if (isIntegerType(t)) return 'i'
    if (t === '浮点数') return 'f'
    if (t === '长小数') return 'd'
    if (t === '真假') return 'b'
    if (t === '十进制') return 'D'
    if (t.startsWith('表:')) {
      const { k, v } = this.mapParts(t)
      const key = k === '文本' || k === '真假' || isIntegerType(k) ? this.jsonDesc(k) : null
      if (key === null) return null
      const val = this.jsonDesc(v, types)
      return val === null ? null : 'm' + key + val
    }
    if (this.isArray(t)) {
      const elem = this.jsonDesc(arrayElement(t), types)
      return elem === null ? null : 'A' + elem
    }
    if (t.startsWith('列表:')) {
      const elem = this.jsonDesc(t.slice(3), types)
      return elem === null ? null : 'l' + elem
    }
    if (t.startsWith('枚举:')) return 'i'
    if (t.startsWith('可空:')) return '?'
    if (this.isObj(t) || t.startsWith('接口:')) {
      const info = this.typeInfo(t)
      types.add(info)
      if (info.kind === 'interface') {
        for (const cls of this.types.values()) {
          if (cls.interfaceTables?.has(info.name)) types.add(cls)
        }
      }
      return info.kind === 'struct' ? 'S' + info.tag : 'o'
    }
    return null
  }

  // 遍历中登记字段类型和派生类，递归引用只生成一次。
  private jsonFields(): string[] {
    if (!this.jsonTypes.size) return []
    const code = ['static void csay_json_fields(CsayJsonWriter* out, const void* data, CsayInt tag) {', '    switch (tag) {']
    for (const info of this.jsonTypes) {
      // 只有真正输出任意值时，才为装箱时出现过的类型生成写入代码。
      if (info === '任意') {
        for (const boxed of this.boxedTypes) this.jsonTypes.add(boxed)
        continue
      }
      if (info.kind === 'interface') continue
      for (const sub of this.derivedTypes.get(info) ?? []) this.jsonTypes.add(sub)
      code.push(`    case ${info.kind === 'struct' ? -info.tag : info.tag}: {`,
        `        const ${info.cn}* obj = data;`)
      const seen = new Set<string>()
      let path = '', separator = ''
      for (let cur: TypeInfo | undefined = info; cur; cur = cur.base ? this.types.get(cur.base) : undefined) {
        for (const field of cur.fields) {
          if (seen.has(field.name)) continue
          seen.add(field.name)
          if (!field.exported) continue
          const desc = this.jsonDesc(field.type)
          if (desc === null) {
            const error = strLit(`JSON序列化不支持字段「${cur.name}.${field.name}」`)
            code.push(`        csay_throw_error(csay_error(${error}, CSAY_ERR_STATE));`)
            continue
          }
          const key = separator + JSON.stringify(field.name) + ':'
          code.push(`        csay_json_write(out, ${strLit(key)}.p, ${Buffer.byteLength(key)});`,
            `        csay_json_write_value(out, &obj->${path}${field.cn}, 0, 0, "${desc}");`)
          separator = ','
        }
        for (const p of cur.props) seen.add(p.name)
        for (const m of cur.methods) seen.add(m.name)
        path += 'base.'
      }
      code.push('        return;', '    }')
    }
    code.push('    default: csay_json_fail();', '    }', '}')
    return code
  }

  private jsonData(v: Value, print: boolean): string {
    const desc = this.jsonDesc(v.t)
    if (desc === null) throw new Unsupported(`${print ? '打印' : 'JSON序列化'}暂不支持「${v.t}」`)
    const fields = /[oSv]/.test(desc) ? 'csay_json_fields' : 'NULL'
    const self = v.c === 'self' && desc.startsWith('S')
    return this.withTemp(v.t, self ? '*self' : v.c, x => {
      const data = `csay_json_data(&${x}, "${desc}", ${fields})`
      if (print && 'olAm'.includes(desc[0])) {
        const pointer = v.t.startsWith('接口:') ? x + '.obj' : x
        return `${pointer} ? ${data} : ${strLit('空')}`
      }
      if (!print && desc.startsWith('l')) return `${x} ? ${data} : csay_lit("[]")`
      return data
    })
  }

  /** 接口引用的 C 类型名，用于构造复合字面量 */
  private refType(t: CType): string {
    return this.cType(t)
  }

  /** 将普通函数包装成带环境参数的委托入口。 */
  private delegateThunk(d: DelegateInfo, fn: string): string {
    const cn = `Csay_delegate_${this.counter++}`
    const params = ['void* env', ...d.params.flatMap((p, i) =>
      this.isArray(p) ? [`${this.cType(p)} a${i}`, `CsayInt a${i}_len`] : [`${this.cType(p)} a${i}`])]
    this.lambdaProtos.push(`static ${this.cType(d.ret)} ${cn}(${params.join(', ')});`)
    this.lambdaBodies.push(`static ${this.cType(d.ret)} ${cn}(${params.join(', ')}) {`)
    this.lambdaBodies.push('    (void)env;')
    const call = `${fn}(${d.params.flatMap((p, i) => this.isArray(p) ? [`a${i}`, `a${i}_len`] : [`a${i}`]).join(', ')})`
    this.lambdaBodies.push(d.ret === '无' ? `    ${call};` : `    return ${call};`)
    this.lambdaBodies.push('}')
    this.lambdaBodies.push('')
    return cn
  }

  private coerce(v: Value, target: CType): string {
    if (v.t === '任意' && isBoxedContainer(target)) return this.unboxAny(v, target)
    if (target.startsWith('任务<') && target.endsWith('>') && v.t !== target && v.c !== 'NULL')
      throw new Unsupported(`不能把「${v.t}」用作「${target}」`)
    if (target.startsWith('委托:')) {
      const d = this.delegates.get(target.slice(3))
      if (d === undefined) throw new Unsupported(`委托 ${target}`)
      if (v.t === target) return v.c
      if (v.c === 'NULL') return `(${this.cType(target)}){ 0 }`
      if (v.t.startsWith('函数:')) {
        const sig = `函数:${d.params.join(',')}->${d.ret}`
        if (v.t !== sig) throw new Unsupported(`函数签名与委托「${d.name}」不一致`)
        if (v.direct === true) {
          const thunk = this.delegateThunk(d, v.c)
          return `(${this.cType(target)}){ 0, ${thunk} }`
        }
        return `(${this.cType(target)}){ ${v.env ?? '0'}, ${v.c} }`
      }
      throw new Unsupported(`把「${v.t}」赋给委托「${d.name}」`)
    }
    if (v.t.startsWith('函数:')) throw new Unsupported('Lambda 只能赋给委托变量或参数')
    if (isErrorType(target)) {
      if (v.c === 'NULL') return 'csay_error_null()'
      if (v.t === '文本') return `csay_error(${v.c}, ${errorKindOf(target)})`
      return v.c
    }
    if (target.startsWith('可空:')) {
      const base = target.slice(3)
      if (v.t === target) return v.c
      if (v.t === '空' || v.c === 'NULL') return 'csay_any_null()'
      if (v.t === base) return this.boxAny(v)
      throw new Unsupported(`把「${v.t}」放进「${target}」`)
    }
    if (target === '任意') {
      if (v.t === '任意') return v.c
      return this.boxAny(v)
    }
    if (target === '文本' && v.t !== '文本') return this.toStr(v)
    if (target === '十进制') {
      if (v.t === '十进制') return v.c
      if (v.t === '无符号长整数') return `csay_dec_from_uint((uint64_t)(${v.c}))`
      if (v.t === '文本') return `csay_dec_from_text(${v.c})`
      if (v.t === '任意') return `csay_dec_from_text(csay_any_to_str(${v.c}))`
      if (v.t === '浮点数' || v.t === '长小数') {
        if (!/^-?\d+(\.\d+)?$/.test(v.c)) return `csay_dec_from_double((double)(${v.c}))`
        const text = v.c.replace(/\.0$/, '')
        return `csay_dec_from_text(csay_lit("${text}"))`
      }
      return `csay_dec_from_long((CsayInt)(${v.c}))`
    }
    if (isIntegerType(target)) {
      const base = v.t === '任意' ? `csay_any_to_int(${v.c})`
        : v.t === '文本' ? `csay_str_to_int(${v.c})`
        : v.t === '十进制' ? `${target === '无符号长整数' ? 'csay_dec_to_uint' : 'csay_dec_to_long'}(${v.c})`
        : (v.t === '浮点数' || v.t === '长小数') ? `((CsayInt)(${v.c}))`
        : v.c
      return `((CsayInt)((${INT_CASTS[target]})(${base})))`
    }
    if (target === '浮点数' && v.t === '任意') return `((CsayFloat32)csay_any_to_float(${v.c}))`
    if (target === '长小数' && v.t === '任意') return `csay_any_to_float(${v.c})`
    if (target === '浮点数' && v.t === '文本') return `csay_str_to_float32(${v.c})`
    if (target === '长小数' && v.t === '文本') return `csay_str_to_float(${v.c})`
    if ((target === '浮点数' || target === '长小数') && v.t === '无符号长整数')
      return `((${this.cType(target)})(uint64_t)(${v.c}))`
    if (target === '浮点数' && v.t !== '浮点数') return `((CsayFloat32)(${v.t === '十进制' ? `csay_dec_to_double(${v.c})` : v.c}))`
    if (target === '长小数' && v.t !== '长小数') return `((CsayFloat)(${v.t === '十进制' ? `csay_dec_to_double(${v.c})` : v.c}))`
    if (v.t === '任意') return this.unboxAny(v, target)
    if (!target.startsWith('接口:')) return v.c
    const iface = target.slice(3)
    if (v.c === 'NULL') return `(${this.refType(target)}){ 0 }`
    if (v.t === target) return v.c
    if (v.t.startsWith('类:') || v.t.startsWith('结构:')) {
      const cls = this.objName(v.t)
      const info = this.types.get(cls)!
      const table = info.interfaceTables?.get(iface)
      if (!table) throw new Unsupported(`类型「${cls}」没有实现接口「${iface}」`)
      if (info.kind === 'struct')
        return `(${this.refType(target)}){ (${this.boxAny(v)}).u.p, &${table} }`
      if (!this.derivedTypes.has(info))
        return `(${this.refType(target)}){ (void*)(${v.c}), &${table} }`
      this.interfaceCasts.add(iface)
      return `Csay_as_${iface}(${v.c})`
    }
    if (v.t.startsWith('接口:') && this.types.get(v.t.slice(3))?.impls.includes(iface)) {
      this.interfaceCasts.add(iface)
      return `Csay_as_${iface}((${v.c}).obj)`
    }
    throw new Unsupported(`把「${v.t}」赋给接口变量`)
  }

  private defaultOf(t: CType): string {
    if (isIntegerType(t)) return '0'
    if (t === '浮点数') return '0.0f'
    if (t === '长小数') return '0.0'
    if (t === '十进制') return 'csay_dec_zero()'
    if (t === '文本') return 'csay_str("", 0)'
    if (t === '真假') return 'false'
    if (t === '无') return ''
    if (isErrorType(t)) return 'csay_error_null()'
    if (t.startsWith('委托:')) return `(${this.cType(t)}){ 0 }`
    if (t.startsWith('接口:')) return `(${this.cType(t)}){ 0 }`
    if (t.startsWith('可空:') || t === '任意') return 'csay_any_null()'
    if (t.startsWith('结构:') && !t.endsWith('[]')) return `(${this.cType(t)}){ 0 }`
    return 'NULL'
  }

  private isArray(t: CType): boolean {
    return isArrayType(t)
  }
  private isSelfField(name: string): boolean {
    if (this.selfType === null || this.lookup(name) !== undefined) return false
    return this.findField(this.objName(this.selfType), name) !== null
  }
  private isArrayField(e: Expr): boolean {
    return e.kind === 'member' || (e.kind === 'name' && this.isSelfField(e.name))
  }
  private declareParam(p: Param, type: CType): void {
    this.declareVar(p.name, type)
    if (!p.mode && this.isArray(type)) {
      const name = this.cname(p.name)
      this.push(`if (${name}_len < 0) ${name}_len = csay_array_len(${name});`)
    }
  }
  private isObj(t: CType): boolean { return t.startsWith('类:') || t.startsWith('结构:') }
  private isClass(t: CType): boolean { return t.startsWith('类:') }
  private objName(t: CType): string { return t.slice(t.indexOf(':') + 1) }

  private visOf(mods: string[]): Visibility {
    if (mods.includes('私有')) return '私有'
    if (mods.includes('保护')) return '保护'
    if (mods.includes('内部')) return '内部'
    return '公开'
  }

  private isSubclassOf(cur: string, owner: string): boolean {
    let c: string | null = cur
    while (c !== null) {
      if (c === owner) return true
      c = this.types.get(c)?.base ?? null
    }
    return false
  }

  private checkAccess(vis: Visibility, owner: string, kind: string, name: string): void {
    if (vis === '公开' || vis === '内部') return
    const cur = this.selfType === null ? null : this.objName(this.selfType)
    if (vis === '保护') {
      if (cur !== null && this.isSubclassOf(cur, owner)) return
      throw new Unsupported(`不能访问保护${kind}「${name}」`)
    }
    if (cur !== null && cur === owner) return
    throw new Unsupported(`不能访问私有${kind}「${name}」`)
  }
  private constructorCall(info: TypeInfo, source: Expr[], index?: number) {
    const ctor = info.ctors[index ?? 0]
    if (!ctor || (index === undefined && info.ctors.length > 1)) throw new Unsupported(`${info.name} 没有匹配的构造器`)
    this.checkAccess(ctor.vis, info.name, '构造器', info.name)
    const call = this.prepareCall(source, ctor, `构造器「${info.name}」`, true)
    return { ctor, call }
  }

  private typeInfo(t: CType): TypeInfo {
    const info = this.types.get(this.objName(t))
    if (info === undefined) throw new Unsupported(`类型 ${t}`)
    return info
  }

  /** 找属性并返回它定义在哪个类，用于虚表跳板转型 */
  private findPropWithOwner(owner: string, name: string): { owner: string; prop: PropInfo } | null {
    let cur: string | null = owner
    while (cur !== null) {
      const info = this.types.get(cur)
      if (info === undefined) return null
      const p = info.propsByName?.get(name)
      if (p !== undefined) return { owner: cur, prop: p }
      if (info.base === null) return null
      cur = info.base
    }
    return null
  }

  private findField(owner: string, name: string): { path: string[]; type: CType; name: string; vis: Visibility; isReadonly: boolean; isConst: boolean; constC: string | null; owner: string } | null {
    let cur: string | null = owner
    const path: string[] = []
    while (cur !== null) {
      const info = this.types.get(cur)
      if (info === undefined) return null
      const f = info.fieldsByName?.get(name)
      if (f !== undefined) return { path: [...path, f.cn], type: f.type, name: f.name, vis: f.vis, isReadonly: f.isReadonly, isConst: f.isConst, constC: f.constC, owner: cur }
      if (info.base === null) return null
      const baseInfo = this.types.get(info.base)
      if (baseInfo === undefined || baseInfo.kind === 'interface') return null
      path.push('base')
      cur = info.base
    }
    return null
  }

  private findStaticField(owner: string, name: string): (FieldInfo & { owner: string }) | null {
    let cur: string | null = owner
    while (cur !== null) {
      const info = this.types.get(cur)
      if (info === undefined) return null
      const f = info.staticFieldsByName?.get(name)
      if (f !== undefined) return { ...f, owner: cur }
      if (info.base === null) return null
      const baseInfo = this.types.get(info.base)
      if (baseInfo === undefined || baseInfo.kind === 'interface') return null
      cur = info.base
    }
    return null
  }

  private findStaticProp(owner: string, name: string): (PropInfo & { owner: string }) | null {
    let cur: string | null = owner
    while (cur !== null) {
      const info = this.types.get(cur)
      if (info === undefined) return null
      const p = info.staticPropsByName?.get(name)
      if (p !== undefined) return { ...p, owner: cur }
      if (info.base === null) return null
      const baseInfo = this.types.get(info.base)
      if (baseInfo === undefined || baseInfo.kind === 'interface') return null
      cur = info.base
    }
    return null
  }

  private staticFieldCName(owner: string, field: FieldInfo): string {
    return `${this.types.get(owner)!.cn}_${field.cn}`
  }

  /** 静态字段声明处的初始化表达式，按类型和字段顺序生成一个初始化函数。 */
  private emitStaticInitializers(out: string[]): void {
    for (const info of this.types.values()) {
      if (info.kind === 'interface' || info.kind === 'enum') continue
      const inits = info.fields.filter((f) => f.isStatic && f.init !== null)
      if (inits.length === 0) continue
      const savedOut = this.out
      const savedSelf = this.selfType
      out.push(`static void ${info.cn}_static_init(void) {`)
      this.out = out
      this.selfType = info.kind === 'class' ? `类:${info.name}` : `结构:${info.name}`
      this.enter()
      for (const f of inits) {
        const v = this.expr(f.init!)
        this.out.push(`    ${this.staticFieldCName(info.name, f)} = ${this.coerce(v, f.type)};`)
      }
      this.leave()
      out.push('}')
      this.out = savedOut
      this.selfType = savedSelf
    }
  }

  private findMethodsWithOwner(owner: string, name: string): readonly OwnedMethod[] {
    let path: TypeInfo[] | undefined
    let result = noMethods
    for (let info = this.types.get(owner); info !== undefined; ) {
      const list = info.methodsByName?.get(name) ?? this.inheritedMethods.get(info)?.get(name)
      if (list !== undefined) {
        result = list
        break
      }
      if (info.base === null) break
      // 常字段的初值可能在成员收集完成前查询方法。
      if (this.inheritanceRoots) (path ??= []).push(info)
      info = this.types.get(info.base)
    }
    if (path) {
      for (const info of path) {
        let methods = this.inheritedMethods.get(info)
        if (!methods) this.inheritedMethods.set(info, methods = new Map())
        methods.set(name, result)
      }
    }
    return result
  }

  // 类标签按深度优先排列。只在覆盖处拆分区间，直接继承的子类不增加分支。
  private emitDispatch(out: string[], methods: { owner: TypeInfo; method: MethodInfo }[], sig: MethodInfo): void {
    type Range = { first: number; last: number; call: string }
    const ranges: Range[] = []
    const stack: { last: number; call: string }[] = []
    const types = this.methodParamTypes(sig)
    const forwarded = types.map((_, i) => `a${i}`)
    let next = 0
    const append = (last: number) => {
      const current = stack[stack.length - 1]
      if (current && next <= last) ranges.push({ first: next, last, call: current.call })
      next = last + 1
    }
    const finishBefore = (tag: number) => {
      while (stack.length && stack[stack.length - 1].last < tag) {
        append(stack[stack.length - 1].last)
        stack.pop()
      }
    }
    for (const { owner, method } of methods) {
      finishBefore(owner.tag)
      append(owner.tag - 1)
      const args = [`((${owner.cn}*)self)`, ...forwarded]
      stack.push({ last: owner.lastClassTag!, call: `${method.cn}(${args.join(', ')})` })
    }
    finishBefore(Infinity)
    const ps = ['void* self', ...types.map((p, i) => `${p} a${i}`)]
    out.push(`static ${this.cType(sig.ret)} ${sig.dispatch}(${ps.join(', ')}) {`)
    if (ranges.length) out.push('    CsayInt tag = ((CsayClassHeader*)self)->tag;')
    const emit = (start: number, end: number, indent: string) => {
      if (end - start > 1) {
        const mid = (start + end) >>> 1
        out.push(`${indent}if (tag < ${ranges[mid].first}LL) {`)
        emit(start, mid, indent + '    ')
        out.push(`${indent}} else {`)
        emit(mid, end, indent + '    ')
        out.push(indent + '}')
        return
      }
      const { first, last, call } = ranges[start]
      const test = first === last ? `tag == ${first}LL` : `tag >= ${first}LL && tag <= ${last}LL`
      const invoke = sig.ret === '无' ? `${call}; return;` : `return ${call};`
      out.push(`${indent}if (${test}) { ${invoke} }`)
    }
    if (ranges.length > 1 && ranges.every(r => r.first === r.last)) {
      out.push('    switch (tag) {')
      for (const { first, call } of ranges)
        out.push(`        case ${first}LL: ` + (sig.ret === '无' ? `${call}; return;` : `return ${call};`))
      out.push('    }')
    } else if (ranges.length) emit(0, ranges.length, '    ')
    if (sig.ret !== '无') out.push(`    return ${this.defaultOf(sig.ret)};`)
    out.push('}', '')
  }
  private findMethod(owner: string, name: string): MethodInfo | null {
    return this.findMethodsWithOwner(owner, name)[0]?.method ?? null
  }

  private findProp(owner: string, name: string): PropInfo | null {
    let cur: string | null = owner
    while (cur !== null) {
      const info = this.types.get(cur)
      if (info === undefined) return null
      const p = info.propsByName?.get(name)
      if (p !== undefined) return p
      if (info.base === null) return null
      cur = info.base
    }
    return null
  }

  // ---------------- 收集 ----------------

  // 同一父接口即使经多条路径到达也只保留一份，声明顺序不影响继承。
  private expandInterfaces(): void {
    for (const info of this.types.values()) {
      if (!info.impls.length) continue
      const parents = new Set(info.impls)
      for (const name of parents) {
        for (const ancestor of this.types.get(name)!.impls) parents.add(ancestor)
      }
      if (parents.has(info.name)) throw new Unsupported('接口继承关系存在循环')
      info.impls = [...parents]
    }
  }

  private inheritInterfaceSlots(): void {
    const declared = new Map<TypeInfo, { methods: IfaceMethod[]; props: IfaceProp[] }>()
    for (const info of this.types.values()) {
      if (info.kind === 'interface') declared.set(info, { methods: info.ifaceMethods, props: info.ifaceProps })
    }
    for (const [info, own] of declared) {
      info.ifaceMethods = own.methods.slice()
      info.ifaceProps = own.props.slice()
      for (const name of info.impls) {
        const parent = declared.get(this.types.get(name)!)!
        info.ifaceMethods.push(...parent.methods)
        info.ifaceProps.push(...parent.props)
      }
      info.ifaceMethods.forEach((method, index) => {
        const byName = info.ifaceMethodsByName ??= new Map()
        const slots = byName.get(method.name) ?? []
        slots.push({ method, index })
        if (slots.length === 1) byName.set(method.name, slots)
      })
    }
  }

  private indexInheritance(): void {
    const roots: TypeInfo[] = []
    for (const info of this.types.values()) {
      const parent = info.base === null ? undefined : this.types.get(info.base)
      if (!parent) roots.push(info)
      else {
        let children = this.derivedTypes.get(parent)
        if (!children) this.derivedTypes.set(parent, children = [])
        children.push(info)
      }
    }
    const ordered = roots.slice()
    for (let index = 0; index < ordered.length; index++) {
      const info = ordered[index]
      const parent = info.base === null ? undefined : this.types.get(info.base)
      if (parent) info.tagPath = 'base.' + parent.tagPath
      // 只有显式实现接口才会重新绑定。普通子类共享基类的表，覆盖方法由虚分派选择。
      if ((info.kind === 'class' || info.kind === 'struct') && info.impls.length) {
        const tables = new Map(parent?.interfaceTables)
        for (const name of info.impls) tables.set(name, `Csay_${info.name}_impl_${name}_VT`)
        info.interfaceTables = tables
      } else info.interfaceTables = parent?.interfaceTables
      const abstracts: MethodInfo[] = []
      for (const method of info.methods) {
        const mods = method.raw.modifiers
        if (mods.includes('抽象')) abstracts.push(method)
        if (mods.includes('覆盖')) {
          const base = parent && this.findMethodBySignature(parent.name, method, false)?.method
          if (!base?.dispatch || base.ret !== method.ret)
            throw new Unsupported(`方法「${method.name}」标了 覆盖，但父类没有可覆盖的 虚拟 方法`)
          method.dispatch = base.dispatch
        } else if (mods.includes('虚拟') || mods.includes('抽象')) {
          method.dispatch = 'Csay_dispatch_' + method.cn
        }
      }
      info.abstractMethods = abstracts.length === 0
        ? parent?.abstractMethods
        : { owner: info, methods: abstracts, inherited: parent?.abstractMethods }
      for (const child of this.derivedTypes.get(info) ?? []) ordered.push(child)
    }
    if (ordered.length !== this.types.size) throw new Unsupported('继承关系存在循环')
    this.inheritanceRoots = roots
  }

  private collect(unit: CompilationUnit): TypeInfo[] {
    const decls = flattenDecls(unit.decls)
    for (const d of decls) {
      if (d.kind !== 'delegate') continue
      const info: DelegateInfo = { name: d.name, cn: `Csay_${d.name}`, params: [], ret: '无', paramNames: d.params.map((p) => p.name) }
      this.delegates.set(d.name, info)
      this.delegateOrder.push(info)
    }
    // 第一遍：登记名字与种类，先不解析基类（此时后面的类型还没登记）
    for (const d of decls) {
      if (d.kind === 'delegate') continue
      const common = {
        name: d.name, cn: `Csay_${d.name}`, base: null as string | null,
        isAbstract: ('modifiers' in d ? d.modifiers : []).includes('抽象'),
        isSealed: ('modifiers' in d ? d.modifiers : []).includes('密封'),
        impls: [] as string[], tagPath: '_tag', fields: [], methods: [], props: [], ctors: [], tag: 0,
        enumItems: [], ifaceMethods: [], ifaceProps: [],
      }
      if (d.kind === 'enum') {
        this.types.set(d.name, {
          ...common, kind: 'enum',
          enumItems: d.items.map((it) => ({ name: it.name, cn: `E_${d.name}_${it.name}` })),
        })
      } else {
        this.types.set(d.name, { ...common, kind: d.kind })
      }
    }

    const addAliases = (list: Decl[], path: string[]): void => {
      for (const d of list) {
        if (d.kind === 'namespace') {
          addAliases(d.decls, [...path, ...d.name.split('.')])
          continue
        }
        const qualified = [...path, d.name].join('.')
        if (d.kind === 'delegate') {
          this.typeAliases.set(qualified, `委托:${d.name}`)
          continue
        }
        const info = this.types.get(d.name)
        if (info === undefined) continue
        const kind = info.kind === 'enum' ? '枚举' : info.kind === 'interface' ? '接口' : info.kind === 'class' ? '类' : '结构'
        this.typeAliases.set(qualified, `${kind}:${info.name}`)
      }
    }
    addAliases(unit.decls, [])

    for (const d of decls) {
      if (d.kind !== 'delegate') continue
      const info = this.delegates.get(d.name)!
      info.params = d.params.map((p) => this.resolveType(p.type))
      info.ret = this.resolveType(d.ret)
    }

    // 第二遍：解析基类与接口（enums/interfaces/classes 都已登记，能正确分类）
    for (const d of decls) {
      if (d.kind !== 'class' && d.kind !== 'struct' && d.kind !== 'interface') continue
      const info = this.types.get(d.name)!
      for (const b of d.bases) {
        if (b.kind !== 'named') throw new Unsupported('泛型基类')
        const alias = this.typeAliases.get(b.name)
        const bi = this.types.get(b.name) ?? (alias && this.types.get(this.objName(alias)))
        if (!bi) throw new Unsupported(`基类型「${b.name}」`)
        if (bi.kind === 'interface') info.impls.push(bi.name)
        else if (d.kind !== 'class' || bi.kind !== 'class') throw new Unsupported(`不能继承「${b.name}」`)
        else if (bi.isSealed) throw new Unsupported(`密封类「${b.name}」不能被继承`)
        else if (info.base === null) info.base = bi.name
        else throw new Unsupported('同时继承多个类')
      }
    }

    // 第三遍：成员
    for (const d of decls) {
      if (d.kind !== 'class' && d.kind !== 'struct') continue
      const info = this.types.get(d.name)!
      let fi = 0
      for (const m of d.members) {
        if (m.kind === 'field') {
          const vis = this.visOf(m.modifiers)
          const isStatic = m.modifiers.includes('静态')
          const type = this.resolveType(m.type)
          const isConst = m.modifiers.includes('常')
          const constC = isConst && m.init !== null ? this.coerce(this.expr(m.init), type) : null
          const exported = !isStatic && !isConst && m.modifiers.includes('公开') &&
            isJsonDataField(m.type, name => this.delegates.has(name) || this.typeAliases.get(name)?.startsWith('委托:')
              ? 'delegate' : this.types.get(name)?.kind)
          const field: FieldInfo = { name: m.name, cn: `m${fi++}`, type, vis, isPrivate: vis === '私有', isReadonly: m.modifiers.includes('只读') || isConst, isConst, isStatic, exported, init: m.init, constC }
          info.fields.push(field)
          const index = isStatic ? (info.staticFieldsByName ??= new Map()) : (info.fieldsByName ??= new Map())
          if (!index.has(m.name)) index.set(m.name, field)
        } else if (m.kind === 'method') {
          const vis = this.visOf(m.modifiers)
          const index = info.methodsByName ??= new Map()
          const overloads = index.get(m.name) ?? []
          const overloadNo = overloads.length
          const method: MethodInfo = {
            name: m.name,
            cn: overloadNo === 0 ? `${info.cn}_${m.name}` : `${info.cn}_${m.name}__${overloadNo + 1}`,
            ret: this.resolveType(m.ret),
            params: m.params.map((p) => this.resolveType(p.type)),
            paramNames: m.params.map((p) => p.name),
            defaults: m.params.map((p) => p.def),
            modes: m.params.map((p) => p.mode ?? null),
            minArgs: minArgsOf(m.params),
            isStatic: m.modifiers.includes('静态'),
            vis,
            isPrivate: vis === '私有',
            raw: m,
          }
          info.methods.push(method)
          overloads.push({ owner: info.name, method })
          if (overloadNo === 0) index.set(m.name, overloads)
        } else if (m.kind === 'ctor') {
          const suffix = info.ctors.length ? '__' + (info.ctors.length + 1) : ''
          info.ctors.push({
            cn: `${info.cn}_new${suffix}`,
            initCn: `${info.cn}_init${suffix}`,
            params: m.params.map((p) => this.resolveType(p.type)),
            paramNames: m.params.map(p => p.name),
            defaults: m.params.map((p) => p.def),
            modes: m.params.map((p) => p.mode ?? null),
            minArgs: minArgsOf(m.params),
            vis: this.visOf(m.modifiers),
            raw: m,
          })
        } else if (m.kind === 'prop') {
          const getA = m.accessors.find((a) => a.kind === 'get')
          const setA = m.accessors.find((a) => a.kind === 'set')
          const vis = this.visOf(m.modifiers)
          const prop: PropInfo = {
            name: m.name,
            type: this.resolveType(m.type),
            getCn: getA === undefined ? null : `${info.cn}_get_${m.name}`,
            setCn: setA === undefined ? null : `${info.cn}_set_${m.name}`,
            vis,
            isPrivate: vis === '私有',
            isStatic: m.modifiers.includes('静态'),
            raw: m,
          }
          info.props.push(prop)
          const index = info.propsByName ??= new Map()
          if (!index.has(m.name)) index.set(m.name, prop)
          if (prop.isStatic) {
            const staticIndex = info.staticPropsByName ??= new Map()
            if (!staticIndex.has(m.name)) staticIndex.set(m.name, prop)
          }
        }
      }
    }

    this.expandInterfaces()
    this.indexInheritance()


    // 抽象方法只能出现在抽象类里，且非抽象类必须实现继承来的抽象方法
    for (const info of this.types.values()) {
      if (info.kind !== 'class') continue
      const abstracts = info.abstractMethods
      if (abstracts?.owner === info) {
        for (const m of abstracts.methods) {
          if (!info.isAbstract) throw new Unsupported(`方法「${m.name}」是抽象方法，类「${info.name}」必须也是抽象类`)
          if (m.isStatic) throw new Unsupported(`抽象方法「${m.name}」不能是静态方法`)
        }
      }
      if (info.isAbstract) continue
      for (let group = abstracts; group; group = group.inherited) {
        for (const bm of group.methods) {
          const found = this.findMethodBySignature(info.name, bm)
          if (found === null || found.method.raw.modifiers.includes('抽象')) {
            throw new Unsupported(`类「${info.name}」没有实现抽象方法「${bm.name}」`)
          }
        }
      }
    }

    // 第四遍：接口成员，顺序即虚表槽位
    for (const d of decls) {
      if (d.kind !== 'interface') continue
      const info = this.types.get(d.name)!
      for (const m of d.members) {
        if (m.kind === 'ifaceMethod') {
          const method: IfaceMethod = {
            owner: info.name,
            name: m.name,
            cn: `${info.cn}_${m.name}`,
            ret: this.resolveType(m.ret),
            params: m.params.map((p) => this.resolveType(p.type)),
            modes: m.params.map((p) => p.mode ?? null),
            defaults: m.params.map((p) => p.def),
            minArgs: minArgsOf(m.params),
            paramNames: m.params.map((p) => p.name),
          }
          info.ifaceMethods.push(method)
        } else if (m.kind === 'ifaceProp') {
          info.ifaceProps.push({
            name: m.name,
            type: this.resolveType(m.type),
            hasGet: m.hasGet,
            hasSet: m.hasSet,
          })
        }
      }
    }

    this.inheritInterfaceSlots()
    // 深度优先编号使同一继承树的子类连续，判断基类只需比较区间。
    const pending = this.inheritanceRoots!.slice().reverse()
    const classes: TypeInfo[] = []
    while (pending.length) {
      const info = pending.pop()!
      if (info.kind !== 'class') continue
      classes.push(info)
      info.tag = info.lastClassTag = classes.length
      const children = this.derivedTypes.get(info)
      if (children) for (let i = children.length - 1; i >= 0; i--) pending.push(children[i])
    }
    for (let i = classes.length - 1; i >= 0; i--) {
      const info = classes[i]
      if (info.base === null) continue
      const parent = this.types.get(info.base)!
      parent.lastClassTag = Math.max(parent.lastClassTag!, info.lastClassTag!)
    }
    let valueTag = 32
    for (const info of this.types.values()) {
      if (info.kind !== 'struct' && info.kind !== 'enum') continue
      info.tag = valueTag + (info.kind === 'struct' ? 1 : 0)
      valueTag += 2
    }
    return classes
  }

  // 接口与覆盖按完整签名沿父类链查找，中间类的其他重载不能遮住目标。
  private findMethodBySignature(className: string, m: MethodSignature, cache = true): OwnedMethod | null {
    let memo = this.implementations.get(m)
    if (!memo && cache) this.implementations.set(m, memo = new Map())
    const path: TypeInfo[] | undefined = memo && []
    let result: OwnedMethod | null = null
    for (let info = this.types.get(className); info !== undefined; ) {
      const cached = memo?.get(info)
      if (cached !== undefined) {
        result = cached
        break
      }
      path?.push(info)
      const md = info.methodsByName?.get(m.name)?.find(({ method }) =>
        method.params.length === m.params.length &&
        method.params.every((p, i) => p === m.params[i]) &&
        method.modes.every((mode, i) => mode === m.modes[i]))
      if (md !== undefined) {
        result = md
        break
      }
      info = info.base === null ? undefined : this.types.get(info.base)
    }
    if (path && memo) for (const info of path) memo.set(info, result)
    return result
  }

  // ---------------- 表达式 ----------------

  expr(e: Expr, expected?: CType): Value {
    switch (e.kind) {
      case 'int': {
        const text = e.text[0] === '0' ? e.text.replace(/^0+(?=\d)/, '') : e.text
        const t = integerLiteralType(text) ?? '整数'
        return { c: t === '无符号长整数' ? `((CsayInt)${text}ULL)` : `${text}LL`, t }
      }
      case 'float': return { c: e.text, t: '长小数' }
      case 'char': return { c: `${e.value}LL`, t: '字符' }
      case 'string': return { c: this.interp(e.segs), t: '文本' }
      case 'bool': return { c: e.value ? 'true' : 'false', t: '真假' }
      case 'null': return { c: 'NULL', t: '未知' }
      case 'name': {
        const t = this.lookup(e.name)
        if (t !== undefined) return { c: this.cname(e.name), t }
        // C# 里方法内可以直接写字段名，这里同样允许：名字找不到就找当前类型的成员
        if (this.selfType !== null) {
          const owner = this.objName(this.selfType)
          const sf = this.findStaticField(owner, e.name)
          if (sf !== null) {
            this.checkAccess(sf.vis, sf.owner, '字段', sf.name)
            if (sf.isConst && sf.constC !== null) return { c: sf.constC, t: sf.type }
            return { c: this.staticFieldCName(sf.owner, sf), t: sf.type }
          }
          const field = this.findField(owner, e.name)
          if (field !== null) {
            this.checkAccess(field.vis, field.owner, '字段', field.name)
            if (field.isConst && field.constC !== null) return { c: field.constC, t: field.type }
            const path = 'self->' + field.path.join('.')
            return { c: path, t: field.type }
          }
          const prop = this.findProp(owner, e.name)
          if (prop !== null && prop.getCn !== null) {
            const found = this.findPropWithOwner(owner, e.name)!
            this.checkAccess(prop.vis, found.owner, '属性', prop.name)
            return { c: `${prop.getCn}(${prop.isStatic ? '' : 'self'})`, t: prop.type }
          }
        }
        const fns = this.funcs.get(e.name)
        if (fns !== undefined) {
          if (fns.length !== 1) throw new Unsupported(`重载函数「${e.name}」不能直接作为值`)
          const f = fns[0]
          if (f.modes.some((m) => m !== null)) throw new Unsupported('带引用/输出参数的函数不能直接作为委托值')
          return { c: f.cn, t: `函数:${f.params.join(',')}->${f.ret}`, direct: true }
        }
        throw new Unsupported(`变量「${e.name}」尚未声明`)
      }
      case 'this': {
        if (this.selfType === null) throw new Unsupported('自 只能写在方法里')
        return { c: 'self', t: this.selfType }
      }
      case 'base': {
        if (this.selfType === null) throw new Unsupported('基 只能写在方法里')
        const info = this.typeInfo(this.selfType)
        if (info.base === null) throw new Unsupported('基（当前类型没有父类）')
        const baseInfo = this.types.get(info.base)
        if (baseInfo === undefined) throw new Unsupported('基')
        const bt = `${baseInfo.kind === 'class' ? '类' : '结构'}:${info.base}`
        const cast = baseInfo.kind === 'class' ? `((Csay_${info.base}*)self)` : '(&self->base)'
        return { c: cast, t: bt }
      }
      case 'value': {
        if (this.lookup('__value__') === undefined) throw new Unsupported('值 只能在属性的 写 里用')
        return { c: '_value', t: this.lookup('__value__')! }
      }
      case 'cast': {
        const target = this.resolveType(e.type)
        return { c: this.coerce(this.expr(e.expr), target), t: target }
      }
      case 'paren': return this.expr(e.expr, expected)
      case 'unary': {
        const minimum = signedMinimum(e)
        if (minimum) return { c: minimum === '整数' ? '(-2147483648LL)' : '(-9223372036854775807LL - 1)', t: minimum }
        if (e.op === '等待' && isYieldCall(e.operand) && !this.funcs.has('让出') &&
            !(this.selfType && this.findMethod(this.objName(this.selfType), '让出')) && !this.lookup('让出')) {
          this.needsAsync = true
          return { c: '(csay_yield(), 0LL)', t: '无' }
        }
        if ((e.op === '++' || e.op === '--') && this.memberUpdate(e.operand)) return this.assign(this.increment(e))
        const v = this.expr(e.operand)
        if (e.op === '等待') {
          if (!v.t.startsWith('任务<') || !v.t.endsWith('>')) throw new Unsupported('等待 需要任务')
          this.needsAsync = true
          const t = v.t.slice(3, -1)
          const call = `csay_await(${v.c})`
          return { c: t === '无' ? `(${call}, 0LL)` : `(*(${this.cType(t)}*)${call})`, t }
        }
        if (e.op === '!') return { c: `(!${v.c})`, t: '真假' }
        if (e.op === '+') return v
        if (v.t === '十进制') {
          if (e.op === '-') return { c: `csay_dec_neg(${v.c})`, t: '十进制' }
          if (e.op === '++' || e.op === '--') return this.updateRef(this.increment(e), v.c, v.t)
        }
        if (e.op === '-') return { c: `(-${v.c})`, t: v.t }
        if (e.op === '++' || e.op === '--') return { c: `(${e.op}${v.c})`, t: v.t }
        throw new Unsupported(`前缀运算符 ${e.op}`)
      }
      case 'postfix': {
        if (this.memberUpdate(e.operand)) return this.assign(this.increment(e))
        // 表下标自增：C 里不存在可写回的表达式，展开成 get + set
        if (e.operand.kind === 'index') {
          const tgt = this.expr(e.operand.target)
          if (tgt.t.startsWith('表:')) {
            const { k, v } = this.mapParts(tgt.t)
            const key = this.expr(e.operand.index)
            const op = e.op === '++' ? '+' : '-'
            return {
              c: this.kvBlock(k, key.c, null, null,
                (kk) => `(csay_map_set(${tgt.c}, &${kk}, &(${this.cType(v)}){ *(${this.cType(v)}*)csay_map_at(${tgt.c}, &${kk}) ${op} 1LL }), 0LL)`),
              t: v,
            }
          }
        }
        const v = this.expr(e.operand)
        if (v.t === '十进制') return this.updateRef(this.increment(e), v.c, v.t)
        return { c: `(${v.c}${e.op})`, t: v.t }
      }
      case 'binary': {
        if (!e.textConcat) return this.binary(e.op, e.left, e.right)
        const parts: string[] = []
        const collect = (node: Expr) => {
          if (node.kind === 'binary' && node.textConcat) {
            collect(node.left)
            collect(node.right)
          } else parts.push(this.toStr(this.expr(node)))
        }
        collect(e)
        return { c: this.joinText(parts, this.literalArg(e.left) || this.literalArg(e.right)), t: '文本' }
      }
      case 'cond': {
        const c = this.expr(e.cond)
        const a = this.expr(e.then)
        const b = this.expr(e.else)
        if (e.boxBranches) return { c: `(${c.c} ? ${this.coerce(a, '任意')} : ${this.coerce(b, '任意')})`, t: '任意' }
        return { c: `(${c.c} ? ${a.c} : ${b.c})`, t: a.t }
      }
      case 'assign': return this.assign(e)
      case 'named': return this.expr(e.value)
      case 'byref': throw new Unsupported('引用和输出参数只能传给对应的调用参数')
      case 'call': return this.call(e)
      case 'member': return this.member(e)
      case 'index': return this.index(e)
      case 'new': return this.newObject(e)
      case 'copy': return this.copyObject(e)
      case 'array': {
        let elem = expected && this.isArray(expected) ? arrayElement(expected) : undefined
        const items: string[] = []
        for (const item of e.elems) {
          const value = this.expr(item, elem)
          elem ??= value.t
          items.push(this.coerce(value, elem))
        }
        if (elem === undefined) throw new Unsupported('空数组字面量缺少元素类型')
        const elemC = this.cType(elem)
        const tmp = this.fresh('_arr')
        return {
          c: `({ ${elemC}* ${tmp} = (${elemC}*)csay_array_alloc(${items.length}, (int64_t)sizeof(${elemC})); ${items.map((x, i) => `${tmp}[${i}] = ${x};`).join(' ')} ${tmp}; })`,
          t: arrayOf(elem),
        }
      }
      case 'lambda': return this.compileLambda(e)
    }
  }

  /** 生成 Lambda 的 C 包装函数；外层局部变量按值放进环境结构体。 */
  private compileLambda(e: Extract<Expr, { kind: 'lambda' }>): Value {
    const id = this.lambdaCounter++
    const cn = `Csay_lambda_${id}`
    const envCn = `Csay_env_${id}`
    const params = e.params.map((p) => this.resolveType(p.type))

    const captures: Array<{ name: string; type: CType; c: string; len?: string }> = []
    for (const name of lambdaReferences(e)) {
      if (name === '自') {
        if (this.selfType !== null) captures.push({ name, type: this.selfType, c: 'self' })
        continue
      }
      const t = this.lookup(name)
      if (t === undefined) continue
      // 顶层数组和局部数组一样，闭包保存创建时的指针和长度。
      if (!this.isArray(t) && this.scopes[0]?.has(name) &&
          !this.scopes.some((scope, i) => i > 0 && scope.has(name))) continue
      captures.push({
        name,
        type: t,
        c: this.cname(name),
        len: this.isArray(t) ? this.cname(name) + '_len' : undefined,
      })
    }
    const hasSelf = captures.some((c) => c.name === '自')

    const savedOut = this.out
    const savedIndent = this.indent
    const savedScopes = this.scopes
    const savedRet = this.currentRet
    const savedSelf = this.selfType
    const savedCtor = this.inCtor
    const savedExits = this.exits
    const savedSwitches = this.switchBreakStack
    const savedLoop = this.loopDepth
    const savedBlockRet = this.lambdaBlockRet
    const savedDbgName = this.debuggerName

    this.out = []
    this.indent = 1
    this.scopes = [new Map(this.scopes[0] ?? [])]
    this.currentRet = null
    this.selfType = hasSelf ? savedSelf : null
    this.inCtor = false
    this.exits = []
    this.switchBreakStack = []
    this.loopDepth = 0
    this.enter()
    if (this.debuggerMode) {
      this.debuggerName = '匿名函数'
      this.debuggerEnter(this.debuggerName)
    }
    params.forEach((t, i) => this.declareParam(e.params[i], t))
    for (const c of captures) {
      if (c.name === '自') this.declareVar('自', c.type)
      else this.declareVar(c.name, c.type)
    }
    let ret: CType = '无'
    if (e.body.kind === 'block') {
      this.lambdaBlockRet = (e.retType as CType | undefined) ?? null
      this.currentRet = this.lambdaBlockRet
      for (const st of e.body.stmts) this.stmt(st)
      ret = this.lambdaBlockRet ?? '无'
    } else {
      if (e.retType === '无') {
        ret = '无'
        this.stmt({ kind: 'expr', expr: e.body, line: e.body.line, col: e.body.col, sourceFile: e.body.sourceFile ?? e.sourceFile })
      } else {
        if (this.debuggerMode) this.debuggerAt(e.body.line, e.sourceFile ?? this.file)
        const v = this.expr(e.body)
        ret = v.t
        if (this.debuggerMode && ret !== '无') {
          this.push(`${this.cType(ret)} csay_result = ${v.c};`)
          this.push('csay_dbg_leave();')
          this.push('return csay_result;')
        } else this.push(ret === '无' ? `${v.c};` : `return ${v.c};`)
      }
    }
    if (this.debuggerMode && ret === '无') this.push('csay_dbg_leave();')
    this.leave()
    const body = this.out

    this.out = savedOut
    this.indent = savedIndent
    this.scopes = savedScopes
    this.currentRet = savedRet
    this.selfType = savedSelf
    this.inCtor = savedCtor
    this.exits = savedExits
    this.switchBreakStack = savedSwitches
    this.loopDepth = savedLoop
    this.lambdaBlockRet = savedBlockRet
    this.debuggerName = savedDbgName

    const decls = this.paramDecls(e.params, params)
    const ps = ['void* env', ...decls].join(', ')
    const bindings: string[] = []
    let env: string | undefined
    if (captures.length > 0) {
      const fields = captures.map((c, i) => `${this.cType(c.type)} c${i};${c.len !== undefined ? ` CsayInt c${i}_len;` : ''}`)
      this.lambdaProtos.push(`typedef struct ${envCn} { ${fields.join(' ')} } ${envCn};`)
      const envParams = captures.map((c, i) => `${this.cType(c.type)} a${i}${c.len !== undefined ? `, CsayInt a${i}_len` : ''}`).join(', ')
      this.lambdaProtos.push(`static void* ${envCn}_alloc(${envParams});`)
      this.lambdaBodies.push(`static void* ${envCn}_alloc(${envParams}) {`)
      this.lambdaBodies.push(`    ${envCn}* e = (${envCn}*)csay_alloc((int64_t)sizeof(${envCn}));`)
      captures.forEach((c, i) => {
        this.lambdaBodies.push(`    e->c${i} = a${i};`)
        if (c.len !== undefined) this.lambdaBodies.push(`    e->c${i}_len = a${i}_len;`)
      })
      this.lambdaBodies.push('    return (void*)e;')
      this.lambdaBodies.push('}')
      this.lambdaBodies.push('')
      bindings.push(`    ${envCn}* e = (${envCn}*)env;`)
      captures.forEach((c, i) => {
        if (c.name === '自') bindings.push(`    ${this.cType(c.type)} self = e->c${i};`)
        else {
          bindings.push(`    ${this.cType(c.type)} ${c.c} = e->c${i};`)
          if (c.len !== undefined) bindings.push(`    CsayInt ${c.c}_len = e->c${i}_len;`)
        }
      })
      env = `${envCn}_alloc(${captures.map((c) => c.len !== undefined ? `${c.c}, ${c.len}` : c.c).join(', ')})`
    } else {
      bindings.push('    (void)env;')
    }
    this.lambdaProtos.push(`static ${this.cType(ret)} ${cn}(${ps});`)
    this.lambdaBodies.push(`static ${this.cType(ret)} ${cn}(${ps}) {`)
    for (const line of bindings) this.lambdaBodies.push(line)
    for (const line of body) this.lambdaBodies.push(line)
    this.lambdaBodies.push('}')
    this.lambdaBodies.push('')
    return { c: cn, t: `函数:${params.join(',')}->${ret}`, env }
  }

  private interp(segs: StringSeg[]): string {
    const parts = segs.map(seg => seg.kind === 'text' ? strLit(seg.text) : this.toStr(this.expr(seg.expr)))
    return this.joinText(parts, segs.some(seg => seg.kind === 'text'))
  }

  private joinText(parts: string[], hasLiteral: boolean): string {
    if (parts.length <= 1) return parts[0] ?? 'csay_str("", 0)'
    if (parts.length === 2) return this.catText(parts[0], parts[1], hasLiteral)
    // C 不保证实参或初始化列表的求值顺序。先逐段求值，再一次性拷贝。
    const name = this.fresh('parts')
    const storage = parts.length <= 64 ? `CsayStr ${name}[${parts.length}]` :
      `CsayStr* ${name} = (CsayStr*)csay_alloc(${parts.length} * sizeof(CsayStr)); ` +
      `if (!${name}) csay_throw_error(csay_error(csay_lit("分配文本片段时内存不足"), CSAY_ERR_STATE))`
    const steps = parts.map((part, i) => `${name}[${i}] = ${part};`).join(' ')
    return `({ ${storage}; ${steps} csay_join_text(${name}, ${parts.length}); })`
  }

  private catText(left: string, right: string, hasLiteral: boolean): string {
    const concat = (first: string) => `csay_cat(${first}, ${right})`
    return hasLiteral ? concat(left) : this.withTemp('文本', left, concat)
  }

  private nullableUnbox(v: Value, base: string): string {
    if (base === '真假') return `${v.c}.u.b`
    if (base === '浮点数') return `${v.c}.u.f32`
    if (base === '长小数') return `${v.c}.u.f`
    if (base === '文本') return `${v.c}.u.s`
    if (base === '十进制') return `csay_dec_from_text(${v.c}.u.s)`
    if (isIntegerType(base) || base.startsWith('枚举:')) {
      return `((${this.cType(base)})(${v.c}.u.i))`
    }
    throw new Unsupported(`可空值不支持类型「${base}」`)
  }

  private nullableEquals(base: CType, left: string, right: string): string {
    if (base === '文本') return `csay_str_eq(${left}, ${right})`
    if (base === '十进制') return `csay_dec_cmp(${left}, ${right}) == 0`
    return `${left} == ${right}`
  }

  // 每种完整类型共用一份描述。相同的 JSON 写法可能属于不同的整数宽度或类。
  private containerId(t: CType): string {
    let id = this.containerTypes.get(t)
    if (!id) {
      id = 'csay_container_' + this.containerTypes.size
      this.containerTypes.set(t, id)
    }
    return '&' + id
  }

  private boxAny(v: Value): string {
    if (v.c === 'NULL' || v.t === '空' || v.t === '未知') return 'csay_any_null()'
    if (isBoxedContainer(v.t)) return `csay_any_container((void*)(${v.c}), ${this.containerId(v.t)})`
    if (v.t.startsWith('可空:')) return v.c
    if (v.t === '文本') return `csay_any_text(${v.c})`
    if (v.t === '字符') return `csay_any_char(${v.c})`
    if (v.t === '真假') return `csay_any_bool(${v.c})`
    if (v.t === '浮点数') return `csay_any_float32(${v.c})`
    if (v.t === '长小数') return `csay_any_float(${v.c})`
    if (v.t === '十进制') return `csay_any_decimal(${v.c})`
    if (isIntegerType(v.t)) return `csay_any_integer(${v.c}, ${ANY_TAGS.get(v.t)})`
    if (v.t.startsWith('枚举:')) return `csay_any_integer((CsayInt)(${v.c}), ${this.typeInfo(v.t).tag})`
    if (this.isObj(v.t) || v.t.startsWith('接口:')) this.jsonDesc(v.t, this.boxedTypes)
    if (v.t.startsWith('类:')) return `csay_any_object((void*)(${v.c}))`
    if (v.t.startsWith('接口:')) return `csay_any_object((${v.c}).obj)`
    if (v.t.startsWith('结构:')) {
      const tmp = this.fresh('boxed')
      const value = v.c === 'self' ? '*self' : v.c
      const info = this.typeInfo(v.t)
      // 接口引用与类共用对象头。值类型在装箱副本中写负编号，任意中的编号仍为正。
      const header = info.interfaceTables ? ` ${tmp}._tag = -${info.tag}LL;` : ''
      return `({ ${this.cType(v.t)} ${tmp} = ${value};${header} csay_any_struct(&${tmp}, sizeof(${tmp}), ${info.tag}); })`
    }
    throw new Unsupported(`把「${v.t}」放进任意`)
  }

  private anyMatches(tag: string, name: string): string {
    const primitive = ANY_TAGS.get(name)
    if (primitive !== undefined) return `${tag} == ${primitive}`
    const info = this.types.get(name)
    if (!info) throw new Unsupported(`「是」不支持类型「${name}」`)
    if (info.kind === 'class') return info.tag === info.lastClassTag ? `${tag} == -${info.tag}`
      : `(${tag} <= -${info.tag} && ${tag} >= -${info.lastClassTag})`
    if (info.kind === 'interface') {
      const tests: string[] = []
      for (const cls of this.types.values()) {
        if (cls.interfaceTables?.has(name)) tests.push(`${tag} == ${cls.kind === 'struct' ? cls.tag : -cls.tag}`)
      }
      return tests.join(' || ') || '0'
    }
    return `${tag} == ${info.tag}`
  }

  private unboxAny(value: Value, target: CType): string {
    if (isBoxedContainer(target))
      return `((${this.cType(target)})csay_container_cast(${value.c}, ${this.containerId(target)}))`
    const tmp = this.fresh('any')
    const name = this.objName(target)
    const type = this.cType(target)
    const start = `({ CsayAny ${tmp} = ${value.c};`
    if (target.startsWith('接口:')) {
      const ref = this.fresh('iface')
      const cases: string[] = []
      for (const cls of this.types.values()) {
        const table = cls.interfaceTables?.get(name)
        if (table) cases.push(`case ${cls.kind === 'struct' ? cls.tag : -cls.tag}: ${ref}.vt = &${table}; break;`)
      }
      return `${start} ${type} ${ref} = { 0 }; switch (${tmp}.tag) { case 0: break; ${cases.join(' ')} default: csay_any_mismatch(); } if (${tmp}.tag) ${ref}.obj = ${tmp}.u.p; ${ref}; })`
    }
    const matches = this.anyMatches(`${tmp}.tag`, name)
    if (target.startsWith('类:')) {
      return `${start} if (${tmp}.tag && !(${matches})) csay_any_mismatch(); ${tmp}.tag ? (${type})${tmp}.u.p : NULL; })`
    }
    const result = target === '真假' ? `${tmp}.u.b`
      : target.startsWith('结构:') ? `*((${type}*)${tmp}.u.p)` : `(${type})${tmp}.u.i`
    return `${start} if (!(${matches})) csay_any_mismatch(); ${result}; })`
  }

  private toStr(v: Value): string {
    if (v.c === 'NULL') return strLit('空')
    if (v.t.startsWith('可空:')) return `csay_any_to_str(${v.c})`
    if (isErrorType(v.t)) return `${v.c}.msg`
    switch (v.t) {
      case '文本': return v.c
      case '字符': return `csay_char_of_code(${v.c})`
      case '浮点数': return `csay_str_of_float32(${v.c})`
      case '长小数': return `csay_str_of_float(${v.c})`
      case '十进制': return `csay_dec_to_text(${v.c})`
      case '真假': return `csay_str_of_bool(${v.c})`
      case '无符号长整数': return `csay_str_of_uint(${v.c})`
      case '任意':
        this.jsonTypes.add('任意')
        return `csay_display_any(${v.c}, csay_json_fields)`
      default:
        if (isIntegerType(v.t)) return `csay_str_of_int(${v.c})`
        if (v.t.startsWith('枚举:')) return `csay_str_of_int((CsayInt)(${v.c}))`
        throw new Unsupported('把这种值转成文本')
    }
  }

  private throwValue(v: Value): string {
    if (isErrorType(v.t)) return `csay_throw_error(${v.c})`
    return `csay_throw(${this.toStr(v)})`
  }

  private binary(op: string, le: Expr, re: Expr): Value {
    if (op === '是') {
      if (re.kind !== 'name') throw new Unsupported('「是」右边必须是类型名')
      const l = this.expr(le)
      if (l.t !== '任意') throw new Unsupported('「是」左边必须是 任意')
      if (re.testType) return { c: `csay_container_is(${l.c}, ${this.containerId(this.resolveType(re.testType))})`, t: '真假' }
      const tag = this.fresh('type')
      return { c: `({ int ${tag} = (${l.c}).tag; ${this.anyMatches(tag, re.name)}; })`, t: '真假' }
    }
    let l = this.expr(le)
    let r = this.expr(re)
    if (l.t === '无符号长整数' && (r.t === '浮点数' || r.t === '长小数')) l = { c: this.coerce(l, r.t), t: r.t }
    if (r.t === '无符号长整数' && (l.t === '浮点数' || l.t === '长小数')) r = { c: this.coerce(r, l.t), t: l.t }
    if ((l.t === '无符号长整数' || r.t === '无符号长整数') && isIntegerType(l.t) && isIntegerType(r.t) && op !== '..') {
      const both = l.t === r.t
      const compare = ['==', '!=', '<', '<=', '>', '>='].includes(op)
      const emit = (left: string) => {
        if (!compare) return `((CsayInt)((uint64_t)(${left}) ${op} (uint64_t)(${r.c})))`
        if (both) return `((uint64_t)(${left}) ${op} (uint64_t)(${r.c}))`
        return l.t === '无符号长整数'
          ? `(csay_compare_unsigned(${left}, ${r.c}) ${op} 0)` : `(0 ${op} csay_compare_unsigned(${r.c}, ${left}))`
      }
      const c = this.literalArg(le) || this.literalArg(re) ? emit(l.c) : this.withTemp(l.t, l.c, emit)
      return { c, t: compare ? '真假' : '无符号长整数' }
    }
    if (op === '..') {
      const a = this.fresh('range_start')
      const b = this.fresh('range_end')
      return {
        c: `({ CsayInt ${a} = ${l.c}; CsayInt ${b} = ${r.c}; csay_list_range(${a}, ${b}); })`,
        t: '列表:整数',
      }
    }
    if (op === '??') {
      const nb = l.t.startsWith('可空:') ? l.t.slice(3) : null
      if (nb !== null) {
        const tmp = this.fresh('opt')
        if (r.t === nb) {
          return { c: `({ CsayAny ${tmp} = ${l.c}; ${tmp}.tag ? ${this.nullableUnbox({ c: tmp, t: l.t }, nb)} : ${r.c}; })`, t: nb }
        }
        if (r.t === l.t || r.c === 'NULL') {
          return { c: `({ CsayAny ${tmp} = ${l.c}; ${tmp}.tag ? ${tmp} : ${this.coerce(r, l.t)}; })`, t: l.t }
        }
        throw new Unsupported(`?? 右边不能是「${r.t}」`)
      }
      if (l.t === '任意' || isErrorType(l.t)) {
        const tmp = this.fresh('coalesce')
        const field = l.t === '任意' ? 'tag' : 'ok'
        return { c: `({ ${this.cType(l.t)} ${tmp} = ${l.c}; ${tmp}.${field} ? ${tmp} : ${this.coerce(r, l.t)}; })`, t: l.t }
      }
      if (l.t.startsWith('接口:') && !this.isArray(l.t)) {
        const tmp = this.fresh('coalesce')
        return {
          c: `({ ${this.cType(l.t)} ${tmp} = ${l.c}; ${tmp}.obj != NULL ? ${tmp} : ${this.coerce(r, l.t)}; })`,
          t: l.t,
        }
      }
      if (l.t.startsWith('委托:')) {
        const tmp = this.fresh('coalesce')
        return {
          c: `({ ${this.cType(l.t)} ${tmp} = ${l.c}; ${tmp}.fn != NULL ? ${tmp} : ${this.coerce(r, l.t)}; })`,
          t: l.t,
        }
      }
      if (!this.isClass(l.t) && !this.isArray(l.t) && !l.t.startsWith('列表:') && !l.t.startsWith('表:')) {
        throw new Unsupported(`?? 不支持类型 ${l.t}`)
      }
      const tmp = this.fresh('coalesce')
      return {
        c: `({ ${this.cType(l.t)} ${tmp} = ${l.c}; ${tmp} != NULL ? ${tmp} : ${this.coerce(r, l.t)}; })`,
        t: l.t,
      }
    }
    if (op === '==' || op === '!=') {
      if ((l.t === '任意' && r.c === 'NULL') || (r.t === '任意' && l.c === 'NULL')) {
        return { c: `((${l.t === '任意' ? l.c : r.c}).tag ${op} 0)`, t: '真假' }
      }
      const err = isErrorType(l.t) ? l : isErrorType(r.t) ? r : null
      if (err !== null) {
        const target = err.t
        const eq = `csay_error_equal(${this.coerce(l, target)}, ${this.coerce(r, target)})`
        return { c: op === '==' ? eq : `(!${eq})`, t: '真假' }
      }
      if (l.t.startsWith('可空:') || r.t.startsWith('可空:')) {
        const opt = l.t.startsWith('可空:') ? l : r
        const other = opt === l ? r : l
        const base = opt.t.slice(3)
        const isNull = other.t === '空' || other.c === 'NULL' || other.c === 'csay_any_null()'
        let eq: string
        if (isNull) {
          eq = `(${opt.c}.tag == 0)`
        } else if (other.t === base) {
          const a = this.fresh('opt')
          const same = this.nullableEquals(base, this.nullableUnbox({ c: a, t: opt.t }, base), other.c)
          eq = `({ CsayAny ${a} = ${opt.c}; ${a}.tag != 0 && (${same}); })`
        } else if (other.t === opt.t) {
          const a = this.fresh('opt')
          const b = this.fresh('opt')
          const same = this.nullableEquals(base, this.nullableUnbox({ c: a, t: opt.t }, base), this.nullableUnbox({ c: b, t: opt.t }, base))
          eq = `({ CsayAny ${a} = ${l.c}; CsayAny ${b} = ${r.c}; ${a}.tag == ${b}.tag && (${a}.tag == 0 || (${same})); })`
        } else {
          throw new Unsupported(`可空值不能与「${other.t}」比较`)
        }
        return { c: op === '==' ? eq : `(!${eq})`, t: '真假' }
      }
      const leftIface = l.t.startsWith('接口:') && !this.isArray(l.t)
      const rightIface = r.t.startsWith('接口:') && !this.isArray(r.t)
      if (leftIface || rightIface) {
        const a = leftIface ? `(${l.c}).obj` : `(void*)(${l.c})`
        const b = rightIface ? `(${r.c}).obj` : `(void*)(${r.c})`
        return { c: `(${a} ${op} ${b})`, t: '真假' }
      }
      if (l.t.startsWith('委托:') && r.t.startsWith('委托:')) {
        const a = this.fresh('dg')
        const b = this.fresh('dg')
        return {
          c: `({ ${this.cType(l.t)} ${a} = ${l.c}; ${this.cType(r.t)} ${b} = ${r.c}; ${op === '!=' ? '!' : ''}(${a}.fn == ${b}.fn && ${a}.env == ${b}.env); })`,
          t: '真假',
        }
      }
      const dg = l.t.startsWith('委托:') ? l : r.t.startsWith('委托:') ? r : null
      if (dg !== null) {
        const eq = this.withTemp(dg.t, dg.c, (v) => `(${v}.fn == NULL)`)
        return { c: op === '==' ? eq : `(!${eq})`, t: '真假' }
      }
      if (l.t === '文本' || r.t === '文本') {
        const eq = `csay_str_eq(${l.c}, ${r.c})`
        return { c: op === '==' ? eq : `(!${eq})`, t: '真假' }
      }
      if (l.t === '十进制' || r.t === '十进制') {
        const cmp = `(csay_dec_cmp(${this.coerce(l, '十进制')}, ${this.coerce(r, '十进制')}) == 0)`
        return { c: op === '==' ? cmp : `(!${cmp})`, t: '真假' }
      }
      return { c: `(${l.c} ${op} ${r.c})`, t: '真假' }
    }
    if (op === '<' || op === '<=' || op === '>' || op === '>=') {
      if (l.t === '文本') throw new Unsupported('文本比较大小')
      if (l.t === '十进制' || r.t === '十进制') {
        return { c: `(csay_dec_cmp(${this.coerce(l, '十进制')}, ${this.coerce(r, '十进制')}) ${op} 0)`, t: '真假' }
      }
      return { c: `(${l.c} ${op} ${r.c})`, t: '真假' }
    }
    if (op === '&&' || op === '||') return { c: `(${l.c} ${op} ${r.c})`, t: '真假' }
    if (op === '+' && (l.t === '文本' || r.t === '文本')) {
      return { c: this.catText(this.toStr(l), this.toStr(r), this.literalArg(le) || this.literalArg(re)), t: '文本' }
    }
    if (op === '+' || op === '-' || op === '*' || op === '/' || op === '%') {
      if (l.t === '十进制' || r.t === '十进制') {
        const a = this.coerce(l, '十进制')
        const b = this.coerce(r, '十进制')
        const fn = op === '+' ? 'csay_dec_add' : op === '-' ? 'csay_dec_sub'
          : op === '*' ? 'csay_dec_mul' : op === '/' ? 'csay_dec_div' : 'csay_dec_mod'
        return { c: `${fn}(${a}, ${b})`, t: '十进制' }
      }
      const t: CType = l.t === '长小数' || r.t === '长小数'
        ? '长小数'
        : l.t === '浮点数' || r.t === '浮点数'
          ? '浮点数'
          : l.t === '长整数' || r.t === '长整数' ? '长整数' : '整数'
      if (op === '%' && (t === '浮点数' || t === '长小数')) throw new Unsupported('浮点取余')
      return { c: `(${l.c} ${op} ${r.c})`, t }
    }
    throw new Unsupported(`运算符 ${op}`)
  }

  /** 数组参数在 C 里要拆成「指针 + 长度」两个形参 */
  private paramTypes(t: CType, mode?: 'ref' | 'out' | null): string[] {
    if (mode === 'ref' || mode === 'out') return [this.cType(t) + '*']
    if (this.isArray(t)) return [this.cType(t), 'CsayInt']
    return [this.cType(t)]
  }

  private ctorParamTypes(c: CtorInfo): string[] {
    return c.params.map((p, i) => c.modes[i] === 'ref' || c.modes[i] === 'out' ? this.cType(p) + '*' : this.cType(p))
  }

  private methodParamTypes(m: { params: CType[]; modes: ('ref' | 'out' | null)[] }): string[] {
    return m.params.flatMap((p, i) => this.paramTypes(p, m.modes[i]))
  }

  private paramDecls(params: Param[], types: CType[]): string[] {
    const out: string[] = []
    params.forEach((p, i) => {
      const cn = p.mode === 'ref' || p.mode === 'out' ? p.name : this.cname(p.name)
      if (p.mode === 'ref' || p.mode === 'out') {
        out.push(`${this.cType(types[i])}* ${cn} /* ${p.name} */`)
      } else if (this.isArray(types[i])) {
        out.push(`${this.cType(types[i])} ${cn} /* ${p.name} */`, `CsayInt ${cn}_len`)
      } else {
        out.push(`${this.cType(types[i])} ${cn} /* ${p.name} */`)
      }
    })
    return out
  }

  private literalArg(a: Expr): boolean {
    return a.kind === 'int' || a.kind === 'float' || a.kind === 'char' || a.kind === 'bool' ||
      a.kind === 'null' || (a.kind === 'string' && !a.interpolated)
  }

  /** 先按源码顺序求值，再按签名位置传参。临时变量只在调用表达式实际执行时初始化。 */
  private prepareCall(source: Expr[], sig: CallSignature, what: string, arraysAsPointer = false): CallArguments {
    if (!source.length && !sig.params.length) return { args: [], setup: '' }
    const defaults = sig.defaults ?? []
    const ordered = arrangeArguments(source, sig.paramNames, defaults)
    if (ordered.error) throw new Unsupported(what + ordered.error)
    const full = ordered.args
    if (full.length > sig.params.length) throw new Unsupported(what + '参数太多')
    const args: string[] = []
    const steps: string[] = []
    const sequence = source.length > 1 && source.some(item => {
      const a = item.kind === 'named' ? item.value : item
      return !this.literalArg(a) && a.kind !== 'byref' && !(a.kind === 'name' && this.lookup(a.name) !== undefined)
    })
    const positions = sequence && source !== full
      ? new Map(source.map((a, i) => [a.kind === 'named' ? a.value : a, i])) : undefined
    for (let i = 0; i < sig.params.length; i++) {
      const a = full[i] ?? defaults[i]
      if (!a) throw new Unsupported(what + '缺少参数')
      const target = sig.params[i]
      if (sig.modes?.[i]) {
        if (a.kind !== 'byref' || a.expr.kind !== 'name') throw new Unsupported('引用/输出实参必须是变量')
        args.push('&' + this.cname(a.expr.name))
        continue
      }
      if (a.kind === 'byref') throw new Unsupported('参数不是引用/输出参数')
      const array = this.isArray(target)
      const value = this.expr(a, target)
      if (array && value.c !== 'NULL' && !this.isArray(value.t)) throw new Unsupported('数组参数需要数组或空')
      let c = array ? value.c : this.coerce(value, target)
      const position = positions ? positions.get(a) : i
      const capture = sequence && position !== undefined && !this.literalArg(a)
      if (capture) {
        const tmp = this.fresh('arg')
        steps[position] = `${this.cType(target)} ${tmp} = ${c};`
        c = tmp
      }
      args.push(c)
      // 数组长度可由被调方从数组头读取，避免再次求值或在后续实参执行后读取旧变量的长度。
      if (array && !arraysAsPointer) args.push(!capture && a.kind === 'name' && !this.isSelfField(a.name) ? c + '_len' : '-1LL')
    }
    return { args, setup: steps.join(' ') }
  }

  private invoke(fn: string, call: CallArguments, self?: string): string {
    const args = self === undefined ? call.args : [self, ...call.args]
    const value = `${fn}(${args.join(', ')})`
    return call.setup ? `({ ${call.setup} ${value}; })` : value
  }

  private invokeMember(recv: Value, target: Expr, args: CallArguments, method: MethodInfo | IfaceMethod,
    fn: string, safe = false): Value {
    const iface = recv.t.startsWith('接口:')
    const cls = this.isClass(recv.t)
    const temporary = !cls && !iface && (target.kind === 'new' || target.kind === 'call' || target.kind === 'copy')
    if (!safe && !iface && !temporary && (!args.args.length || target.kind === 'this' || target.kind === 'base'))
      return { c: this.invoke(fn, args, this.objPtr(recv)), t: method.ret }
    const tmp = this.fresh('recv')
    let setup: string
    let self: string
    if (cls || iface) {
      setup = `${this.cType(recv.t)} ${tmp} = ${recv.c};`
      self = iface ? tmp + '.obj' : tmp
      if (iface) fn = tmp + '.vt->' + fn
    } else if (temporary) {
      setup = `${this.cType(recv.t)} ${tmp} = ${recv.c};`
      self = '&' + tmp
    } else {
      setup = `${this.cType(recv.t)}* ${tmp} = ${this.objPtr(recv)};`
      self = tmp
    }
    const call = this.invoke(fn, args, self)
    if (!safe) return { c: `({ ${setup} ${call}; })`, t: method.ret }
    // 不把实参传到空检查辅助函数。接收者为空时，整个调用（包括实参）都必须跳过。
    const result = this.fresh('result')
    const init = `${this.cType(method.ret)} ${result} = ${this.nullValue(method.ret)};`
    return { c: `({ ${setup} ${init} if (${self} != NULL) { ${result} = ${call}; } ${result}; })`, t: method.ret }
  }

  private objPtr(v: Value): string {
    return this.isClass(v.t) ? v.c : `(&${v.c})`
  }

  /** 表类型的键值类型：'表:文本:整数' → { k:'文本', v:'整数' } */
  private mapParts(t: CType): { k: CType; v: CType } {
    if (!t.startsWith('表:')) throw new Unsupported(`表类型 ${t}`)
    const rest = t.slice(2)
    const i = rest.indexOf(':')
    if (i < 0) throw new Unsupported(`表类型 ${t}`)
    return { k: rest.slice(0, i), v: rest.slice(i + 1) }
  }

  private mapEntryType(t: CType): { cn: string; key: CType; value: CType } {
    let entry = this.mapEntryTypes.get(t)
    if (entry === undefined) {
      const { k, v } = this.mapParts('表:' + t.slice('条目:'.length))
      entry = { cn: `CsayMapEntry_${this.mapEntryTypes.size}`, key: k, value: v }
      this.mapEntryTypes.set(t, entry)
    }
    return entry
  }

  /** 列表字段/变量用数组字面量赋值时，构造真正的 CsayList。 */
  private listAssign(target: string, t: CType, elems: Expr[]): string {
    const elem = t.slice(3)
    const elemC = this.cType(elem)
    const list = this.fresh('list')
    let code = `({ CsayList* ${list} = csay_list_new((int64_t)sizeof(${elemC})); `
    for (const x of elems) {
      const item = this.fresh('item')
      code += `{ ${elemC} ${item} = ${this.coerce(this.expr(x), elem)}; csay_list_add(${list}, &${item}); } `
    }
    code += `(${target} = ${list}); })`
    return code
  }

  /** 生成容器深复制描述；叶子只支持基本类型和文本，支持任意层嵌套。 */
  private keepDescExpr(t: CType): string | null {
    const basic = (x: CType): boolean =>
      x === '浮点数' || x === '长小数' || x === '十进制' || x === '真假' || isIntegerType(x)
    if (basic(t)) {
      return `&(CsayKeepDesc){0, (int64_t)sizeof(${this.cType(t)}), NULL, NULL}`
    }
    if (t === '文本') {
      return '&(CsayKeepDesc){1, (int64_t)sizeof(CsayStr), NULL, NULL}'
    }
    if (t.startsWith('列表:')) {
      const elem = this.keepDescExpr(t.slice(3))
      if (elem === null) return null
      return `&(CsayKeepDesc){2, (int64_t)sizeof(CsayList*), ${elem}, NULL}`
    }
    if (t.startsWith('表:')) {
      const { k, v } = this.mapParts(t)
      const key = this.keepDescExpr(k)
      const val = this.keepDescExpr(v)
      if (key === null || val === null) return null
      return `&(CsayKeepDesc){3, (int64_t)sizeof(CsayMap*), ${val}, ${key}}`
    }
    return null
  }

  private keepRegionValue(a: Value): Value {
    if (a.t === '文本') return { c: `csay_keep_str(${a.c})`, t: a.t }
    if (a.t.startsWith('列表:') || a.t.startsWith('表:')) {
      const desc = this.keepDescExpr(a.t)
      if (desc !== null) {
        const fn = a.t.startsWith('列表:') ? 'csay_keep_list_as' : 'csay_keep_map_as'
        return { c: `${fn}(${a.c}, ${desc})`, t: a.t }
      }
    }
    if (a.t.startsWith('类:')) {
      const name = a.t.slice(2)
      if (this.keepClassHelper(name) !== null) return { c: `csay_keep_obj_${this.types.get(name)!.cn}(${a.c})`, t: a.t }
    }
    throw new Unsupported(`移出区域() 暂不支持「${a.t}」`)
  }

  /** 类对象移出区域时使用的深复制辅助函数；字段含类/结构/数组时暂不支持。 */
  private keepClassHelper(name: string): string | null {
    const info = this.types.get(name)
    if (info === undefined || info.kind !== 'class' || info.base !== null) return null
    const basic = (t: CType): boolean =>
      t === '文本' || t === '浮点数' || t === '长小数' || t === '十进制' || t === '真假' || isIntegerType(t)
    const lines: string[] = []
    for (const f of info.fields) {
      if (f.isStatic) continue
      const t = f.type
      if (basic(t)) {
        if (t === '文本') {
          lines.push(`out->${f.cn} = v->${f.cn}.p == NULL ? v->${f.cn} : csay_keep_str(v->${f.cn});`)
        }
        continue
      }
      if (t.startsWith('列表:')) {
        const desc = this.keepDescExpr(t)
        if (desc === null) return null
        lines.push(`out->${f.cn} = v->${f.cn} == NULL ? NULL : csay_keep_list_as(v->${f.cn}, ${desc});`)
        continue
      }
      if (t.startsWith('表:')) {
        const desc = this.keepDescExpr(t)
        if (desc === null) return null
        lines.push(`out->${f.cn} = v->${f.cn} == NULL ? NULL : csay_keep_map_as(v->${f.cn}, ${desc});`)
        continue
      }
      return null
    }
    return [
      `static ${info.cn}* csay_keep_obj_${info.cn}(${info.cn}* v) {`,
      '    if (v == NULL) return NULL;',
      '    CsayRegion* r = csay_region_top;',
      '    csay_region_top = r == NULL ? NULL : r->prev;',
      `    ${info.cn}* out = (${info.cn}*)csay_alloc(sizeof(${info.cn}));`,
      '    *out = *v;',
      '    csay_region_top = r;',
      ...lines.map((x) => `    ${x}`),
      '    return out;',
      '}',
    ].join('\n')
  }

  /**
   * 表的读写都要传地址。文本是结构体，没法用复合字面量取地址，
   * 所以统一用 GNU 语句表达式：先在块内落成局部变量，再取地址调用。
   */
  private kvBlock(
    kType: CType, kExpr: string,
    vType: CType | null, vExpr: string | null,
    retFn: (k: string, v: string) => string,
  ): string {
    const k = this.fresh('k')
    const v = this.fresh('v')
    const parts = [`${this.cType(kType)} ${k} = ${kExpr};`]
    if (vType !== null && vExpr !== null) parts.push(`${this.cType(vType)} ${v} = ${vExpr};`)
    parts.push(retFn(k, v) + ';')
    return `({ ${parts.join(' ')} })`
  }

  /** 单个值取地址：同样绕开「文本是结构体」的问题 */
  private withTemp(t: CType, expr: string, retFn: (v: string) => string): string {
    const v = this.fresh('v')
    return `({ ${this.cType(t)} ${v} = ${expr}; ${retFn(v)}; })`
  }

  private memberUpdate(target: Expr): boolean {
    return target.kind === 'member' || target.kind === 'name' && this.selfType !== null && this.lookup(target.name) === undefined
  }

  private increment(e: Extract<Expr, { kind: 'unary' | 'postfix' }>): Assignment {
    const { line, col } = e
    return { kind: 'assign', line, col, target: e.operand, op: e.op === '++' ? '+=' : '-=', postfix: e.kind === 'postfix',
      value: { kind: 'int', line, col, text: '1' } }
  }

  private writeValue(e: Assignment, type: CType, setup: string,
    read: string | null, write: (value: string) => string): Value {
    const next = this.fresh('assigned')
    let value = this.coerce(this.expr(e.value), type)
    let result = next
    if (e.op !== '=') {
      if (!read) throw new Unsupported('复合赋值需要 取 访问器')
      // 接收者和取值在右侧表达式之前各执行一次。
      const before = this.fresh('before')
      setup += ` ${this.cType(type)} ${before} = ${read};`
      if (e.postfix) result = before
      const op = e.op.slice(0, -1)
      if (e.op === '+=' && type === '文本') value = `csay_cat(${before}, ${value})`
      else if (type === '十进制' && decimalUpdates[e.op]) value = `${decimalUpdates[e.op]}(${before}, ${value})`
      else if (e.op === '??=') throw new Unsupported(`属性上的 ${e.op}`)
      else if (type === '无符号长整数') value = `(CsayInt)((uint64_t)${before} ${op} (uint64_t)(${value}))`
      else if (isIntegerType(type) || (type === '浮点数' || type === '长小数') && op !== '%') value = `${before} ${op} (${value})`
      else throw new Unsupported(`属性上的 ${e.op}`)
    }
    return { c: `({ ${setup} ${this.cType(type)} ${next} = ${value}; ${write(next)}; ${result}; })`, t: type }
  }

  private updateRef(e: Assignment, target: string, type: CType): Value {
    if (e.postfix !== undefined && type !== '十进制' && type !== '无符号长整数') {
      const op = e.op === '+=' ? '++' : '--'
      return { c: e.postfix ? `(${target}${op})` : `(${op}${target})`, t: type }
    }
    const ref = this.fresh('update_ref')
    return this.writeValue(e, type, `${this.cType(type)}* ${ref} = &(${target});`, '*' + ref, v => `*${ref} = ${v}`)
  }

  private assign(e: Assignment): Value {
    if (e.target.kind === 'member') {
      if (e.target.target.kind === 'name') {
        const info = this.types.get(e.target.target.name)
        if (info !== undefined && info.kind !== 'enum' && info.kind !== 'interface') {
          const sf = this.findStaticField(info.name, e.target.name)
          if (sf !== null) {
            this.checkAccess(sf.vis, sf.owner, '字段', sf.name)
            if (sf.isConst) throw new Unsupported(`常字段「${sf.name}」不能赋值`)
            if (needsUpdateRef(e, sf.type)) return this.updateRef(e, this.staticFieldCName(sf.owner, sf), sf.type)
            const v = this.coerce(this.expr(e.value), sf.type)
            return { c: `(${this.staticFieldCName(sf.owner, sf)} ${e.op} ${v})`, t: sf.type }
          }
          const sp = this.findStaticProp(info.name, e.target.name)
          if (sp !== null) {
            this.checkAccess(sp.vis, sp.owner, '属性', sp.name)
            if (sp.setCn === null) throw new Unsupported(`属性「${sp.name}」没有 写 访问器`)
            return this.writeValue(e, sp.type, '', sp.getCn && `${sp.getCn}()`, v => `${sp.setCn}(${v})`)
          }
        }
      }
      const tgt = this.expr(e.target.target)
      if (tgt.t.startsWith('接口:')) {
        const iface = this.types.get(tgt.t.slice(3))
        if (iface === undefined) throw new Unsupported(`接口 ${tgt.t}`)
        let slot = iface.ifaceMethods.length
        for (const p of iface.ifaceProps) {
          if (p.hasGet) slot++
          if (p.hasSet) {
            if (p.name === e.target.name) {
              const recv = this.fresh('recv')
              return this.writeValue(e, p.type, `${this.cType(tgt.t)} ${recv} = ${tgt.c};`,
                p.hasGet ? `${recv}.vt->m${slot - 1}(${recv}.obj)` : null,
                v => `${recv}.vt->m${slot}(${recv}.obj, ${v})`)
            }
            slot++
          }
        }
        throw new Unsupported(`接口「${iface.name}」没有可写的属性「${e.target.name}」`)
      }
      if (this.isObj(tgt.t)) {
        const field = this.findField(this.objName(tgt.t), e.target.name)
        if (field !== null) {
          this.checkAccess(field.vis, field.owner, '字段', field.name)
          if (field.isConst) throw new Unsupported(`常字段「${field.name}」不能赋值`)
          if (field.isReadonly && !this.inCtor) throw new Unsupported(`只读字段「${field.name}」只能在构造器里赋值`)
          const path = field.path.join('.')
          const acc = this.isClass(tgt.t) ? `${this.objPtr(tgt)}->${path}` : e.target.target.kind === 'this' ? `self->${path}` : `${tgt.c}.${path}`
          if (needsUpdateRef(e, field.type)) return this.updateRef(e, acc, field.type)
          if (e.op === '=' && field.type.startsWith('列表:') && e.value.kind === 'array') {
            return { c: this.listAssign(acc, field.type, e.value.elems), t: field.type }
          }
          const v = this.coerce(this.expr(e.value), field.type)
          if (e.op !== '=' && field.type.startsWith('委托:')) throw new Unsupported('委托字段只能用 = 赋值')
          return { c: `(${acc} ${e.op} ${v})`, t: field.type }
        }
        const prop = this.findProp(this.objName(tgt.t), e.target.name)
        if (prop !== null) {
          const propOwner = this.findPropWithOwner(this.objName(tgt.t), e.target.name)!
          this.checkAccess(prop.vis, propOwner.owner, '属性', prop.name)
          if (prop.setCn === null) throw new Unsupported(`属性「${prop.name}」没有 写 访问器`)
          const recv = this.fresh('recv')
          const setup = `Csay_${propOwner.owner}* ${recv} = (Csay_${propOwner.owner}*)${this.objPtr(tgt)};`
          return this.writeValue(e, prop.type, setup, prop.getCn && `${prop.getCn}(${recv})`, v => `${prop.setCn}(${recv}, ${v})`)
        }
      }
    }
    if (e.target.kind === 'index') {
      const tgt = this.expr(e.target.target)
      if ((e.uint64 && (tgt.t === '列表:无符号长整数' || tgt.t === '无符号长整数[]')) ||
          (e.op === '+=' && (tgt.t === '列表:文本' || tgt.t === '文本[]'))) {
        const type = e.uint64 ? '无符号长整数' : '文本'
        const recv = this.fresh('seq'), index = this.fresh('index')
        const setup = `${this.cType(tgt.t)} ${recv} = ${tgt.c}; CsayInt ${index} = ${this.expr(e.target.index).c};`
        const at = this.isArray(tgt.t) ? 'csay_array_at' : 'csay_list_at'
        const item = `*(${this.cType(type)}*)${at}(${recv}, ${index})`
        // 右侧可能使列表扩容，写入时重新按下标定位。
        return this.writeValue(e, type, setup, item, v => `${item} = ${v}`)
      }
      if (tgt.t.startsWith('表:')) {
        const { k, v } = this.mapParts(tgt.t)
        const key = this.expr(e.target.index)
        if (e.uint64 || v === '文本' && e.op === '+=') {
          const recv = this.fresh('map'), idx = this.fresh('key')
          const setup = `CsayMap* ${recv} = ${tgt.c}; ${this.cType(k)} ${idx} = ${this.coerce(key, k)};`
          return this.writeValue(e, v, setup, `*(${this.cType(v)}*)csay_map_at(${recv}, &${idx})`,
            value => `csay_map_set(${recv}, &${idx}, &${value})`)
        }
        const val = this.expr(e.value)
        if (e.op === '=') {
          return {
            c: this.kvBlock(k, this.coerce(key, k), v, this.coerce(val, v),
              (kk, vv) => `(csay_map_set(${tgt.c}, &${kk}, &${vv}), ${vv})`),
            t: v,
          }
        }
        // += -= *= /=：读改写
        const op = e.op.slice(0, -1)
        return {
          c: this.kvBlock(k, key.c, v, val.c,
            (kk, vv) => `(csay_map_set(${tgt.c}, &${kk}, &(${this.cType(v)}){ *(${this.cType(v)}*)csay_map_at(${tgt.c}, &${kk}) ${op} ${vv} }), ${vv})`),
          t: v,
        }
      }
    }
    if (e.target.kind === 'name' && this.selfType !== null && this.lookup(e.target.name) === undefined) {
      const owner = this.objName(this.selfType)
      const field = this.findField(owner, e.target.name)
      if (field !== null) {
        this.checkAccess(field.vis, field.owner, '字段', field.name)
        if (field.isConst) throw new Unsupported(`常字段「${field.name}」不能赋值`)
        if (field.isReadonly && !this.inCtor) throw new Unsupported(`只读字段「${field.name}」只能在构造器里赋值`)
      } else {
        const prop = this.findPropWithOwner(owner, e.target.name)
        if (prop) {
          const p = prop.prop
          this.checkAccess(p.vis, prop.owner, '属性', p.name)
          if (!p.setCn) throw new Unsupported(`属性「${p.name}」没有 写 访问器`)
          const recv = p.isStatic ? '' : 'self'
          return this.writeValue(e, p.type, '', p.getCn && `${p.getCn}(${recv})`,
            v => `${p.setCn}(${recv ? recv + ', ' : ''}${v})`)
        }
      }
    }
    const target = this.expr(e.target)
    if (needsUpdateRef(e, target.t)) return this.updateRef(e, target.c, target.t)
    if (e.op === '=' && target.t.startsWith('列表:') && e.value.kind === 'array') {
      return { c: this.listAssign(target.c, target.t, e.value.elems), t: target.t }
    }
    if (e.op === '??=' && target.t.startsWith('列表:') && e.value.kind === 'array') {
      const reference = this.fresh('list_ref')
      const init = this.listAssign(`*${reference}`, target.t, e.value.elems)
      return {
        c: `({ CsayList** ${reference} = &(${target.c}); *${reference} != NULL ? *${reference} : ${init}; })`,
        t: target.t,
      }
    }
    const value = this.expr(e.value, this.isArray(target.t) ? target.t : undefined)
    if (e.op === '??=') {
      if (!target.t.startsWith('类:') && !target.t.startsWith('列表:') && !target.t.startsWith('表:')) {
        throw new Unsupported('??= 只支持类、列表或表引用')
      }
      const v = this.coerce(value, target.t)
      return { c: `(${target.c} = ${target.c} != NULL ? ${target.c} : ${v})`, t: target.t }
    }
    if (e.op === '=' && this.isArray(target.t)) {
      const field = this.isArrayField(e.target)
      if (e.value.kind === 'null') {
        return field
          ? { c: `(${target.c} = NULL, NULL)`, t: target.t }
          : { c: `(${target.c} = NULL, ${target.c}_len = 0, NULL)`, t: target.t }
      }
      if (this.isArray(value.t)) {
        if (field) return { c: `(${target.c} = ${value.c}, ${target.c})`, t: target.t }
        if (e.value.kind === 'name') {
          return { c: `(${target.c} = ${value.c}, ${target.c}_len = ${value.c}_len, ${value.c})`, t: target.t }
        }
        return { c: `(${target.c} = ${value.c}, ${target.c}_len = csay_array_len(${target.c}), ${target.c})`, t: target.t }
      }
      if (e.value.kind === 'array') {
        if (field) return { c: `(${target.c} = ${value.c}, ${target.c})`, t: target.t }
        return { c: `(${target.c} = ${value.c}, ${target.c}_len = ${e.value.elems.length}, ${target.c})`, t: target.t }
      }
      throw new Unsupported('数组变量只能赋另一个数组变量、数组字面量或 空')
    }
    if (e.op === '=' && target.t.startsWith('接口:')) {
      return { c: `(${target.c} = ${this.coerce(value, target.t)})`, t: target.t }
    }
    if (e.op === '=' && target.t.startsWith('委托:')) {
      return { c: `(${target.c} = ${this.coerce(value, target.t)})`, t: target.t }
    }
    if (target.t.startsWith('委托:')) throw new Unsupported('委托只能用 = 赋值')
    if (target.t.startsWith('可空:')) {
      if (e.op !== '=') throw new Unsupported('可空值只支持 = 赋值')
      return { c: `(${target.c} = ${this.coerce(value, target.t)})`, t: target.t }
    }
    if (target.t === '任意') {
      if (e.op !== '=') throw new Unsupported('任意 只支持 = 赋值')
      return { c: `(${target.c} = ${this.coerce(value, '任意')})`, t: '任意' }
    }
    const rhs = e.op === '=' && isIntegerType(target.t) ? this.coerce(value, target.t) : value.c
    return { c: `(${target.c} ${e.op} ${rhs})`, t: target.t }
  }

  private index(e: Extract<Expr, { kind: 'index' }>): Value {
    const tgt = this.expr(e.target)
    const idx = this.expr(e.index)
    if (tgt.t === '文本') {
      const read = (text: string) => `csay_char_at(${text}, ${idx.c})`
      return { c: this.literalArg(e.index) ? read(tgt.c) : this.withTemp('文本', tgt.c, read), t: '文本' }
    }
    if (this.isArray(tgt.t)) {
      const elem = arrayElement(tgt.t)
      return { c: `(*(${this.cType(elem)}*)csay_array_at(${tgt.c}, ${idx.c}))`, t: elem }
    }
    if (tgt.t.startsWith('列表:')) {
      const elem = tgt.t.slice(3)
      return { c: `(*(${this.cType(elem)}*)csay_list_at(${tgt.c}, ${idx.c}))`, t: elem }
    }
    if (tgt.t.startsWith('表:')) {
      const { k, v } = this.mapParts(tgt.t)
      return {
        c: this.kvBlock(k, idx.c, null, null,
          (kk) => `*(${this.cType(v)}*)csay_map_at(${tgt.c}, &${kk})`),
        t: v,
      }
    }
    throw new Unsupported('对这个值取下标')
  }

  private nullValue(t: CType): string {
    if (t === '文本') return '(CsayStr){0}'
    if (t === '异常' || t.startsWith('异常:')) return 'csay_error_null()'
    if (t.startsWith('委托:') || t.startsWith('接口:')) return `(${this.cType(t)}){ 0 }`
    return `(${this.cType(t)})0`
  }

  /** 为文本结果生成带空检查的小函数，避免 TCC 在实参里生成结构体三目表达式。 */
  private nullSafeTextHelper(selfType: CType, bodyExpr: string, label: string): string {
    const cn = this.fresh('Csay_ns_') + label
    const signature = `static CsayStr ${cn}(${this.cType(selfType)} self)`
    const ptr = selfType.startsWith('接口:') ? 'self.obj' : 'self'
    this.lambdaProtos.push(signature + ';')
    this.lambdaBodies.push(signature + ' {')
    this.lambdaBodies.push(`    if (${ptr} == NULL) return (CsayStr){0};`)
    this.lambdaBodies.push(`    return ${bodyExpr};`)
    this.lambdaBodies.push('}')
    this.lambdaBodies.push('')
    return cn
  }

  private nullSafeMember(e: Extract<Expr, { kind: 'member' }>): Value {
    const tgt = this.expr(e.target)
    if (isErrorType(tgt.t)) {
      if (e.name === '信息') return { c: `csay_error_ns_msg(${tgt.c})`, t: '文本' }
      if (e.name === '类型') return { c: `csay_error_ns_kind(${tgt.c})`, t: '文本' }
      throw new Unsupported(`异常没有成员「${e.name}」`)
    }
    if ((tgt.t.startsWith('列表:') || tgt.t.startsWith('表:')) && (e.name === '数量' || e.name === '长度')) {
      const tmp = this.fresh('_ns')
      this.push(`${this.cType(tgt.t)} ${tmp};`)
      return { c: `((${tmp} = ${tgt.c}), ${tmp} != NULL ? ${tmp}->len : 0LL)`, t: '整数' }
    }
    if (this.isArray(tgt.t) && e.name === '长度') {
      if (e.target.kind === 'name' && !this.isSelfField(e.target.name)) return { c: `(${tgt.c} != NULL ? ${tgt.c}_len : 0LL)`, t: '整数' }
      return { c: `csay_array_len(${tgt.c})`, t: '整数' }
    }
    if (tgt.t.startsWith('接口:')) {
      const iface = this.types.get(tgt.t.slice(3))
      if (iface === undefined) throw new Unsupported(`接口 ${tgt.t}`)
      let slot = iface.ifaceMethods.length
      for (const p of iface.ifaceProps) {
        if (p.name === e.name && p.hasGet) {
          if (p.type === '文本') {
            const cn = this.nullSafeTextHelper(tgt.t, `self.vt->m${slot}(self.obj)`, 'ip')
            return { c: `${cn}(${tgt.c})`, t: p.type }
          }
          const tmp = this.fresh('_ns')
          this.push(`${this.cType(tgt.t)} ${tmp};`)
          return {
            c: `((${tmp} = ${tgt.c}), ${tmp}.obj != NULL ? ${tmp}.vt->m${slot}(${tmp}.obj) : ${this.nullValue(p.type)})`,
            t: p.type,
          }
        }
        if (p.hasGet) slot++
        if (p.hasSet) slot++
      }
      throw new Unsupported(`接口「${iface.name}」没有成员「${e.name}」`)
    }
    if (!this.isClass(tgt.t)) throw new Unsupported('?. 左边必须是类或接口对象')
    const owner = this.objName(tgt.t)
    const field = this.findField(owner, e.name)
    if (field !== null) {
      this.checkAccess(field.vis, field.owner, '字段', field.name)
      if (field.isConst && field.constC !== null) return { c: field.constC, t: field.type }
      const path = field.path.join('.')
      if (field.type === '文本') {
        const cn = this.nullSafeTextHelper(tgt.t, `self->${path}`, 'f')
        return { c: `${cn}(${tgt.c})`, t: field.type }
      }
      const tmp = this.fresh('_ns')
      this.push(`${this.cType(tgt.t)} ${tmp};`)
      return {
        c: `((${tmp} = ${tgt.c}), ${tmp} != NULL ? ${tmp}->${path} : ${this.nullValue(field.type)})`,
        t: field.type,
      }
    }
    const prop = this.findProp(owner, e.name)
    if (prop !== null) {
      if (prop.isStatic) throw new Unsupported(`静态属性「${e.name}」要通过类型名访问`)
      const propOwner = this.findPropWithOwner(owner, e.name)!
      this.checkAccess(prop.vis, propOwner.owner, '属性', prop.name)
      if (prop.getCn === null) throw new Unsupported(`属性「${e.name}」没有 取 访问器`)
      if (prop.type === '文本') {
        const cn = this.nullSafeTextHelper(tgt.t, `${prop.getCn}(self)`, 'p')
        return { c: `${cn}(${tgt.c})`, t: prop.type }
      }
      const tmp = this.fresh('_ns')
      this.push(`${this.cType(tgt.t)} ${tmp};`)
      return {
        c: `((${tmp} = ${tgt.c}), ${tmp} != NULL ? ${prop.getCn}(${tmp}) : ${this.nullValue(prop.type)})`,
        t: prop.type,
      }
    }
    throw new Unsupported(`成员「${e.name}」`)
  }

  private memberPath(e: Extract<Expr, { kind: 'member' }>): string | null {
    if (e.target.kind === 'name') return `${e.target.name}.${e.name}`
    if (e.target.kind === 'member') {
      const base = this.memberPath(e.target)
      return base === null ? null : `${base}.${e.name}`
    }
    return null
  }

  private member(e: Extract<Expr, { kind: 'member' }>): Value {
    if (e.nullSafe === true) return this.nullSafeMember(e)
    const path = this.memberPath(e)
    if (path !== null) {
      const dot = path.lastIndexOf('.')
      const owner = path.slice(0, dot)
      const alias = this.typeAliases.get(owner)
      if (alias !== undefined && alias.startsWith('枚举:')) {
        const info = this.types.get(alias.slice(3))
        const item = info?.enumItems.find((x) => x.name === e.name)
        if (item === undefined) throw new Unsupported(`枚举「${alias.slice(3)}」没有成员「${e.name}」`)
        return { c: item.cn, t: alias }
      }
    }
    if (e.target.kind === 'name') {
      const info = this.types.get(e.target.name)
      if (info !== undefined && info.kind === 'enum') {
        const item = info.enumItems.find((x) => x.name === e.name)
        if (item === undefined) throw new Unsupported(`枚举「${info.name}」没有成员「${e.name}」`)
        return { c: item.cn, t: `枚举:${info.name}` }
      }
      if (info !== undefined && info.kind !== 'enum' && info.kind !== 'interface') {
        const sf = this.findStaticField(info.name, e.name)
        if (sf !== null) {
          this.checkAccess(sf.vis, sf.owner, '字段', sf.name)
          if (sf.isConst && sf.constC !== null) return { c: sf.constC, t: sf.type }
          return { c: this.staticFieldCName(sf.owner, sf), t: sf.type }
        }
        const sp = this.findStaticProp(info.name, e.name)
        if (sp !== null) {
          this.checkAccess(sp.vis, sp.owner, '属性', sp.name)
          if (sp.getCn === null) throw new Unsupported(`属性「${sp.name}」没有 取 访问器`)
          return { c: `${sp.getCn}()`, t: sp.type }
        }
      }
    }

    const tgt = this.expr(e.target)
    const name = e.name

    // 接口引用：只能访问接口里声明的方法与属性，走虚表
    if (tgt.t.startsWith('接口:')) {
      const iface = this.types.get(tgt.t.slice(3))
      if (iface === undefined) throw new Unsupported(`接口 ${tgt.t}`)
      let slot = iface.ifaceMethods.length
      for (const p of iface.ifaceProps) {
        if (p.hasGet) {
          if (p.name === name) return { c: this.withTemp(tgt.t, tgt.c, x => `${x}.vt->m${slot}(${x}.obj)`), t: p.type }
          slot++
        } else if (p.name === name) {
          throw new Unsupported(`属性「${name}」没有 取 访问器`)
        }
        if (p.hasSet) slot++
      }
      throw new Unsupported(`接口「${iface.name}」没有成员「${name}」`)
    }

    if (this.isObj(tgt.t)) {
      const owner = this.objName(tgt.t)
      const field = this.findField(owner, name)
      if (field !== null) {
        this.checkAccess(field.vis, field.owner, '字段', field.name)
        if (field.isConst && field.constC !== null) return { c: field.constC, t: field.type }
        const path = field.path.join('.')
        const code = this.isClass(tgt.t) ? `${this.objPtr(tgt)}->${path}` : e.target.kind === 'this' ? `self->${path}` : `${tgt.c}.${path}`
        return { c: code, t: field.type }
      }
      const prop = this.findProp(owner, name)
      if (prop !== null) {
        if (prop.isStatic) throw new Unsupported(`静态属性「${name}」要通过类型名访问`)
        const propOwner = this.findPropWithOwner(owner, name)!; this.checkAccess(prop.vis, propOwner.owner, '属性', prop.name)
        if (prop.getCn === null) throw new Unsupported(`属性「${name}」没有 取 访问器`)
        return { c: `${prop.getCn}(${this.objPtr(tgt)})`, t: prop.type }
      }
      throw new Unsupported(`成员「${name}」`)
    }

    if (tgt.t.startsWith('条目:')) {
      const { key, value } = this.mapEntryType(tgt.t)
      if (name === '键') return { c: `${tgt.c}.key`, t: key }
      if (name === '值') return { c: `${tgt.c}.val`, t: value }
      throw new Unsupported(`条目的成员「${name}」`)
    }
    if (isErrorType(tgt.t)) {
      if (name === '信息') return { c: `${tgt.c}.msg`, t: '文本' }
      if (name === '类型') return { c: `csay_error_kind_name(${tgt.c}.kind)`, t: '文本' }
      throw new Unsupported(`异常的成员「${name}」`)
    }
    if (tgt.t.startsWith('列表:') && (name === '数量' || name === '长度')) return { c: `${tgt.c}->len`, t: '整数' }
    if (tgt.t.startsWith('表:') && name === '数量') return { c: `${tgt.c}->len`, t: '整数' }
    if (this.isArray(tgt.t) && name === '长度') {
      if (e.target.kind === 'name' && !this.isSelfField(e.target.name)) return { c: `${tgt.c}_len`, t: '整数' }
      return { c: `csay_array_len(${tgt.c})`, t: '整数' }
    }
    if (tgt.t === '文本' && name === '长度') return { c: `csay_utf8_len(${tgt.c})`, t: '整数' }

    throw new Unsupported(`成员访问「${name}」`)
  }

  private copyObject(e: Extract<Expr, { kind: 'copy' }>): Value {
    const target = this.expr(e.target)
    const t = target.t
    if (!this.isObj(t)) throw new Unsupported('只能复制类或结构对象')
    const info = this.typeInfo(t)
    if (info.isAbstract) throw new Unsupported(`抽象类「${info.name}」不能复制`)
    const cn = this.cType(t)
    const tmp = this.fresh('copyobj')
    const src = this.fresh('copysrc')
    const assigns: string[] = []
    for (const init of e.inits) {
      const field = this.findField(info.name, init.name)
      if (field === null) throw new Unsupported(`类型「${info.name}」没有字段「${init.name}」`)
      this.checkAccess(field.vis, field.owner, '字段', field.name)
      if (field.isConst) throw new Unsupported(`常字段「${field.name}」不能复制更新`)
      if (field.isReadonly) throw new Unsupported(`只读字段「${field.name}」不能在复制更新里赋值`)
      const value = this.coerce(this.expr(init.value), field.type)
      const access = this.isClass(t) ? `${tmp}->${field.path.join('.')}` : `${tmp}.${field.path.join('.')}`
      assigns.push(`${access} = ${value};`)
    }
    if (this.isClass(t)) {
      return {
        c: `({ ${cn} ${src} = ${target.c}; ${cn} ${tmp} = (${cn})csay_clone((const void*)${src}, (int64_t)sizeof(*${src})); ${assigns.join(' ')} ${tmp}; })`,
        t,
      }
    }
    return { c: `({ ${cn} ${tmp} = ${target.c}; ${assigns.join(' ')} ${tmp}; })`, t }
  }

  private newObject(e: Extract<Expr, { kind: 'new' }>): Value {
    const t = this.resolveType(e.type)
    if (t === '取消源') return { c: 'csay_cancel_new()', t }
    if (t.startsWith('列表:')) {
      const elem = t.slice(3)
      return { c: `csay_list_new((int64_t)sizeof(${this.cType(elem)}))`, t }
    }
    if (t.startsWith('表:')) {
      const { k, v } = this.mapParts(t)
      return { c: this.newMap(k, v), t }
    }
    if (!this.isObj(t)) throw new Unsupported(`新 ${t}`)
    const info = this.typeInfo(t)
    if (info.isAbstract) throw new Unsupported(`抽象类「${info.name}」不能实例化`)
    const { ctor, call: prepared } = this.constructorCall(info, e.args, e.overload)
    const call = this.invoke(ctor.cn, prepared)
    const inits = e.inits ?? []
    if (inits.length === 0) return { c: call, t }
    const tmp = this.fresh('newobj')
    const assigns: string[] = []
    for (const init of inits) {
      const field = this.findField(info.name, init.name)
      if (field === null) throw new Unsupported(`类型「${info.name}」没有字段「${init.name}」`)
      this.checkAccess(field.vis, field.owner, '字段', field.name)
      if (field.isConst) throw new Unsupported(`常字段「${field.name}」不能初始化`)
      if (field.isReadonly) throw new Unsupported(`只读字段「${field.name}」不能在对象初始化里赋值`)
      const value = this.coerce(this.expr(init.value), field.type)
      const access = this.isClass(t) ? `${tmp}->${field.path.join('.')}` : `${tmp}.${field.path.join('.')}`
      assigns.push(`${access} = ${value};`)
    }
    const cn = this.cType(t)
    return {
      c: `({ ${cn} ${tmp} = ${call}; ${assigns.join(' ')} ${tmp}; })`,
      t,
    }
  }

  private delegateCall(t: CType, recv: string, args: Expr[]): Value {
    const d = this.delegates.get(t.slice(3))
    if (d === undefined) throw new Unsupported(`委托 ${t}`)
    const vals = this.prepareCall(args, d, `委托「${d.name}」`)
    const tmp = this.fresh('dg')
    const fn = this.invoke(tmp + '.fn', vals, tmp + '.env')
    return {
      c: `({ ${this.cType(t)} ${tmp} = ${recv}; if (${tmp}.fn == NULL) csay_throw_error(csay_error(${strLit('委托为空')}, 2)); ${fn}; })`,
      t: d.ret,
    }
  }

  private newMap(key: CType, value: CType): string {
    const suffix = key === '文本' ? 'str' : key === '真假' ? 'bool' : 'int'
    return `csay_map_new((int64_t)sizeof(${this.cType(key)}), (int64_t)sizeof(${this.cType(value)}), csay_hash_${suffix}, csay_eq_${suffix})`
  }

  private listQuery(recv: Value, name: string, args: Expr[], resultType: TypeRef | undefined): Value {
    const element = recv.t.slice('列表:'.length)
    const fold = name === '归并'
    const group = name === '分组'
    const quantifier = name === '任一' || name === '全部'
    const argument = args[fold ? 1 : 0]
    const callback = this.expr(argument)
    const source = this.fresh('query')
    const snapshot = canQueryInPlace(argument) ? source : source + '_snapshot'
    const state = source + '_capture'
    const index = source + '_i'
    const item = source + '_item'
    const result = source + '_result'
    const mapped = source + '_mapped'
    const bucket = source + '_bucket'
    const itemType = this.cType(element)
    const outElement = resultType === undefined ? element : this.resolveType(resultType)
    const targetType = this.cType(outElement)
    const callArgs = callback.direct === true ? [] : [state]
    if (fold) callArgs.push(result)
    callArgs.push(item)
    const call = `${callback.c}(${callArgs.join(', ')})`
    const out = [`CsayList* ${source} = ${recv.c};`]
    let type: CType
    if (fold) {
      out.push(`${targetType} ${result} = ${this.coerce(this.expr(args[0]), outElement)};`)
      type = outElement
    } else if (group) {
      out.push(`CsayMap* ${result} = ${this.newMap(outElement, recv.t)};`)
      type = `表:${outElement}:${recv.t}`
    } else if (quantifier) {
      out.push(`bool ${result} = ${name === '全部' ? 'true' : 'false'};`)
      type = '真假'
    } else {
      const capacity = name === '映射' ? `${source} == NULL ? 0 : ${source}->len` : '8'
      out.push(`CsayList* ${result} = csay_list_new_with_capacity((int64_t)sizeof(${targetType}), ${capacity});`)
      type = `列表:${outElement}`
    }
    if (callback.direct !== true) out.push(`void* ${state} = ${callback.env ?? 'NULL'};`)
    if (snapshot !== source) out.push(`CsayList* ${snapshot} = ${source} == NULL ? NULL : csay_list_snapshot(${source});`)
    out.push(
      `for (CsayInt ${index} = 0; ${snapshot} != NULL && ${index} < ${snapshot}->len; ${index}++) {`,
      `${itemType} ${item} = ((${itemType}*)${snapshot}->data)[${index}];`,
    )
    if (group) {
      out.push(
        `${targetType} ${mapped} = ${call};`,
        `CsayList** ${bucket}_entry = (CsayList**)csay_map_ptr(${result}, &${mapped});`,
        `CsayList* ${bucket} = ${bucket}_entry != NULL ? *${bucket}_entry : csay_list_new((int64_t)sizeof(${itemType}));`,
        `if (${bucket}_entry == NULL) csay_map_set(${result}, &${mapped}, &${bucket});`,
        `csay_list_add(${bucket}, &${item});`,
      )
    } else if (fold) out.push(`${result} = ${call};`)
    else if (name === '筛选') out.push(`if (${call}) csay_list_add(${result}, &${item});`)
    else if (name === '任一') out.push(`if (${call}) { ${result} = true; break; }`)
    else if (name === '全部') out.push(`if (!${call}) { ${result} = false; break; }`)
    else out.push(`${targetType} ${mapped} = ${call}; csay_list_add(${result}, &${mapped});`)
    out.push('}', `${result};`)
    return { c: `({ ${out.join(' ')} })`, t: type }
  }

  private interfaceSlot(iface: TypeInfo, name: string, e: Extract<Expr, { kind: 'call' }>): IfaceMethodSlot | undefined {
    const candidates = iface.ifaceMethodsByName?.get(name)
    if (!candidates || candidates.length < 2) return candidates?.[0]
    let index = e.overload ?? 0
    for (const slot of candidates) {
      if (e.methodOwner && slot.method.owner !== e.methodOwner) continue
      if (index-- === 0) return slot
    }
  }

  private nullSafeCall(e: Extract<Expr, { kind: 'call' }>): Value {
    const member = e.callee as Extract<Expr, { kind: 'member' }>
    const tgt = this.expr(member.target)
    if (tgt.t.startsWith('接口:')) {
      const iface = this.types.get(tgt.t.slice(3))
      if (iface === undefined) throw new Unsupported(`接口 ${tgt.t}`)
      const picked = this.interfaceSlot(iface, member.name, e)
      if (picked === undefined) throw new Unsupported(`方法「${member.name}」`)
      const slot = picked.index
      const m = picked.method
      const args = this.prepareCall(e.args, m, `接口方法「${m.name}」`)
      return this.invokeMember(tgt, member.target, args, m, 'm' + slot, true)
    }
    if (tgt.t.startsWith('列表:')) {
      const elem = tgt.t.slice(3)
      if (member.name !== '最大' && member.name !== '最小') throw new Unsupported(`?. 列表只支持 最大/最小`)
      const suffix = listOrder(elem)
      if (suffix === null) throw new Unsupported(`?. 列表${member.name}（元素类型 ${elem}）`)
      const fn = `csay_list_${member.name === '最大' ? 'max' : 'min'}_${suffix}`
      if (elem === '文本') {
        const helper = this.nullSafeTextHelper(tgt.t, `${fn}(self)`, 'list')
        return { c: `${helper}(${tgt.c})`, t: elem }
      }
      const tmp = this.fresh('_ns')
      this.push(`${this.cType(tgt.t)} ${tmp};`)
      return { c: `((${tmp} = ${tgt.c}), ${tmp} != NULL ? ${fn}(${tmp}) : 0)`, t: elem }
    }
    if (tgt.t.startsWith('表:')) {
      const { k, v } = this.mapParts(tgt.t)
      if (member.name === '取值') {
        const key = this.expr(e.args[0])
        const def = this.expr(e.args[1])
        const tmp = this.fresh('_ns')
        this.push(`${this.cType(tgt.t)} ${tmp};`)
        const fallback = this.coerce(def, v)
        const call = this.kvBlock(k, this.coerce(key, k), v, fallback, (kk, vv) => `*(${this.cType(v)}*)csay_map_ptr_or(${tmp}, &${kk}, &${vv})`)
        return { c: `((${tmp} = ${tgt.c}), ${tmp} != NULL ? ${call} : ${fallback})`, t: v }
      }
      if (member.name !== '含') throw new Unsupported(`?. 表只支持 含/取值`)
      const key = this.expr(e.args[0])
      const tmp = this.fresh('_ns')
      this.push(`${this.cType(tgt.t)} ${tmp};`)
      const call = this.kvBlock(k, key.c, null, null, (kk) => `csay_map_has(${tmp}, &${kk})`)
      return { c: `((${tmp} = ${tgt.c}), ${tmp} != NULL ? ${call} : false)`, t: '真假' }
    }
    if (!this.isClass(tgt.t)) throw new Unsupported('?. 左边必须是类、接口或列表对象')
    const owner = this.objName(tgt.t)
    const list = this.findMethodsWithOwner(owner, member.name)
    const found = list.length > 1 ? list[e.overload ?? 0] : list[0]
    if (found === undefined) throw new Unsupported(`方法「${member.name}」`)
    const m = found.method
    if (m.isStatic) throw new Unsupported(`?. 不能调用静态方法「${member.name}」`)
    this.checkAccess(m.vis, found.owner, '方法', m.name)
    const args = this.prepareCall(e.args, m, `方法「${m.name}」`)
    const fn = m.dispatch ?? m.cn
    return this.invokeMember(tgt, member.target, args, m, fn, true)
  }

  private call(e: Extract<Expr, { kind: 'call' }>): Value {
    if (e.callee.kind === 'name' && e.callee.name === '取可空值') {
      const v = this.expr(e.args[0])
      const base = v.t.startsWith('可空:') ? v.t.slice(3) : null
      if (base === null) throw new Unsupported('取可空值 的参数必须是可空值')
      const tmp = this.fresh('opt')
      return {
        c: `({ CsayAny ${tmp} = ${v.c}; if (!${tmp}.tag) csay_throw_error(csay_error(csay_lit("可空值为 空"), CSAY_ERR_STATE)); ${this.nullableUnbox({ c: tmp, t: v.t }, base)}; })`,
        t: base,
      }
    }
    if (e.callee.kind === 'member' && e.listQuery) {
      return this.listQuery(this.expr(e.callee.target), e.callee.name, e.args, e.typeArgs?.[0])
    }
    if (e.callee.kind === 'member' && e.callee.nullSafe === true) return this.nullSafeCall(e)
    if (e.callee.kind === 'name') {
      const t = this.lookup(e.callee.name)
      if (t !== undefined && t.startsWith('委托:')) {
        return this.delegateCall(t, this.cname(e.callee.name), e.args)
      }
    }
    if (e.callee.kind === 'member' && e.callee.target.kind === 'name') {
      const info = this.types.get(e.callee.target.name)
      if (info !== undefined && (info.kind === 'class' || info.kind === 'struct')) {
        const list = this.findMethodsWithOwner(info.name, e.callee.name)
        const found = list.length > 1 ? list[e.overload ?? 0] : list[0]
        const m = found?.method ?? null
        if (m !== null) {
          if (!m.isStatic) throw new Unsupported(`方法「${e.callee.name}」不是静态方法`)
          this.checkAccess(m.vis, info.name, '方法', m.name)
          const args = this.prepareCall(e.args, m, `方法「${m.name}」`)
          return { c: this.invoke(m.cn, args), t: m.ret }
        }
      }
    }
    if (e.callee.kind === 'member') {
      const recv = this.expr(e.callee.target)
      const name = e.callee.name

      if (recv.t.startsWith('委托:')) return this.delegateCall(recv.t, recv.c, e.args)

      if (this.isObj(recv.t)) {
        const df = this.findField(this.objName(recv.t), name)
        if (df !== null && df.type.startsWith('委托:')) {
          return this.delegateCall(df.type, this.member(e.callee).c, e.args)
        }
      }

      // 接口方法：查槽位，走虚表分派
      if (recv.t.startsWith('接口:')) {
        const iface = this.types.get(recv.t.slice(3))
        if (iface === undefined) throw new Unsupported(`接口 ${recv.t}`)
        const picked = this.interfaceSlot(iface, name, e)
        if (picked === undefined) throw new Unsupported(`接口「${iface.name}」没有方法「${name}」`)
        const idx = picked.index
        const m = picked.method
        const args = this.prepareCall(e.args, m, `接口方法「${name}」`)
        return this.invokeMember(recv, e.callee.target, args, m, 'm' + idx)
      }

      if (this.isObj(recv.t)) {
        const list = this.findMethodsWithOwner(this.objName(recv.t), name)
        const found = list.length > 1 ? list[e.overload ?? 0] : list[0]
        if (found === undefined) throw new Unsupported(`方法「${name}」`)
        const m = found.method
        this.checkAccess(m.vis, found.owner, '方法', m.name)
        const args = this.prepareCall(e.args, m, `方法「${m.name}」`)
        if (m.isStatic) return { c: this.invoke(m.cn, args), t: m.ret }
        const mods = m.raw.modifiers as string[]
        const base = e.callee.target.kind === 'base'
        if (base && mods.includes('抽象')) throw new Unsupported(`不能通过「基」调用抽象方法「${name}」`)
        const fn = base ? m.cn : m.dispatch ?? m.cn
        return this.invokeMember(recv, e.callee.target, args, m, fn)
      }

      if (this.isArray(recv.t)) {
        const elem = arrayElement(recv.t)
        const field = this.isArrayField(e.callee.target)
        if (!field && e.callee.target.kind !== 'name') throw new Unsupported('数组添加、删除、插入只支持数组变量或字段')
        const arr = recv.c
        const elemC = this.cType(elem)
        const slot = field ? this.fresh('slot') : null
        const arrLen = field ? this.fresh('len') : `${recv.c}_len`
        const prelude = field
          ? `${this.cType(recv.t)}* ${slot} = &(${arr}); CsayInt ${arrLen} = csay_array_len(*${slot});`
          : ''
        const arrPtr = field ? `(void**)${slot}` : `(void**)&${arr}`
        if (name === '添加') {
          const v = this.expr(e.args[0])
          const x = this.fresh('v')
          return {
            c: `({ ${elemC} ${x} = ${this.coerce(v, elem)}; ${prelude} csay_array_append(${arrPtr}, &${arrLen}, sizeof(${elemC}), &${x}); 0LL; })`,
            t: '无',
          }
        }
        if (name === '删除') {
          const at = this.expr(e.args[0])
          const i = this.fresh('i')
          return {
            c: `({ CsayInt ${i} = ${at.c}; ${prelude} csay_array_remove(${arrPtr}, &${arrLen}, sizeof(${elemC}), ${i}); 0LL; })`,
            t: '无',
          }
        }
        if (name === '插入') {
          const at = this.expr(e.args[0])
          const v = this.expr(e.args[1])
          const i = this.fresh('i')
          const x = this.fresh('v')
          return {
            c: `({ CsayInt ${i} = ${at.c}; ${elemC} ${x} = ${this.coerce(v, elem)}; ${prelude} csay_array_insert(${arrPtr}, &${arrLen}, sizeof(${elemC}), ${i}, &${x}); 0LL; })`,
            t: '无',
          }
        }
        throw new Unsupported(`数组的方法「${name}」`)
      }

      if (recv.t.startsWith('列表:')) {
        const elem = recv.t.slice(3)
        if (name === '追加') {
          return {
            c: this.withTemp(elem, this.coerce(this.expr(e.args[0]), elem),
              (v) => `(csay_list_add(${recv.c}, &${v}), 0LL)`),
            t: '无',
          }
        }
        if (name === '插入') {
          const at = this.expr(e.args[0])
          return {
            c: this.withTemp(elem, this.coerce(this.expr(e.args[1]), elem),
              (v) => `(csay_list_insert(${recv.c}, ${at.c}, &${v}), 0LL)`),
            t: '无',
          }
        }
        if (name === '删除') {
          return { c: `(csay_list_remove(${recv.c}, ${this.expr(e.args[0]).c}), 0LL)`, t: '无' }
        }
        const simple = listScalar(elem)
        if (name === '清空') {
          const fn = simple !== null && simple !== 'str' ? 'csay_list_reset' : 'csay_list_clear'
          return { c: `(${fn}(${recv.c}), 0LL)`, t: '无' }
        }
        if (name === '含' || name === '查找') {
          if (simple === null) throw new Unsupported(`列表${name}（元素类型 ${elem}）`)
          const find = `csay_list_index_${simple}(${recv.c}, ${this.expr(e.args[0]).c})`
          return name === '含' ? { c: `(${find} >= 0)`, t: '真假' } : { c: find, t: '整数' }
        }
        if (name === '排序') {
          if (simple === null) throw new Unsupported(`列表排序（元素类型 ${elem}）`)
          return { c: `(csay_list_sort(${recv.c}, csay_cmp_${listOrder(elem)}), 0LL)`, t: '无' }
        }
        if (name === '最大' || name === '最小') {
          if (simple === null) throw new Unsupported(`列表的${name}值（元素类型 ${elem}）`)
          const fn = `csay_list_${name === '最大' ? 'max' : 'min'}_${listOrder(elem)}`
          return { c: `${fn}(${recv.c})`, t: elem }
        }
        if (name === '反转') {
          return { c: `(csay_list_reverse(${recv.c}), 0LL)`, t: '无' }
        }
        if (name === '切片') {
          const from = this.expr(e.args[0])
          const to = this.expr(e.args[1])
          return { c: `csay_list_slice(${recv.c}, ${from.c}, ${to.c})`, t: recv.t }
        }
        if (name === '去重') {
          if (simple === null) throw new Unsupported(`列表去重（元素类型 ${elem}）`)
          return { c: `(csay_list_unique_${simple}(${recv.c}), 0LL)`, t: '无' }
        }
        if (name === '集合添加') {
          if (simple === null) throw new Unsupported(`集合添加（元素类型 ${elem}）`)
          const v = this.expr(e.args[0])
          return { c: `csay_list_add_unique_${simple}(${recv.c}, ${v.c})`, t: '真假' }
        }
        if (name === '入队' || name === '入栈') {
          const v = this.expr(e.args[0])
          return {
            c: this.withTemp(elem, v.c, (x) => `(csay_list_add(${recv.c}, &${x}), 0LL)`),
            t: '无',
          }
        }
        if (name === '出队' || name === '出栈') {
          if (simple === null) throw new Unsupported(`${name}（元素类型 ${elem}）`)
          const side = name === '出队' ? 'front' : 'back'
          return { c: `csay_list_pop_${side}_${simple}(${recv.c})`, t: elem }
        }
        throw new Unsupported(`列表的方法「${name}」`)
      }

      if (recv.t.startsWith('表:')) {
        const { k, v } = this.mapParts(recv.t)
        if (name === '含') {
          return {
            c: this.kvBlock(k, this.expr(e.args[0]).c, null, null,
              (kk) => `csay_map_has(${recv.c}, &${kk})`),
            t: '真假',
          }
        }
        if (name === '取值') {
          return {
            c: this.kvBlock(k, this.coerce(this.expr(e.args[0]), k), v, this.coerce(this.expr(e.args[1]), v),
              (kk, vv) => `*(${this.cType(v)}*)csay_map_ptr_or(${recv.c}, &${kk}, &${vv})`),
            t: v,
          }
        }
        if (name === '条目') {
          const entryType = `条目:${k}:${v}`
          const { cn } = this.mapEntryType(entryType)
          return { c: `${cn}_list(${recv.c})`, t: `列表:${entryType}` }
        }
        if (name === '设置') {
          return {
            c: this.kvBlock(k, this.coerce(this.expr(e.args[0]), k), v, this.coerce(this.expr(e.args[1]), v),
              (kk, vv) => `(csay_map_set(${recv.c}, &${kk}, &${vv}), 0LL)`),
            t: '无',
          }
        }
        if (name === '删除') {
          return {
            c: this.kvBlock(k, this.expr(e.args[0]).c, null, null,
              (kk) => `(csay_map_remove(${recv.c}, &${kk}), 0LL)`),
            t: '无',
          }
        }
        throw new Unsupported(`表的方法「${name}」`)
      }

      if (recv.t === '文本') {
        if (name === '截取') {
          const from = this.expr(e.args[0]), to = this.expr(e.args[1])
          const limit = (x: Value) => x.t === '无符号长整数' ? `csay_text_limit(${x.c})` : x.c
          return { c: this.withTemp('文本', recv.c, text => this.withTemp('整数', limit(from),
            start => `csay_str_slice(${text}, ${start}, ${limit(to)})`)), t: '文本' }
        }
        if (name === '开头是' || name === '结尾是') {
          const fn = name === '开头是' ? 'csay_str_starts_with' : 'csay_str_ends_with'
          return { c: `${fn}(${recv.c}, ${this.expr(e.args[0]).c})`, t: '真假' }
        }
        if (name === '切分') return { c: `csay_split(${recv.c}, ${this.expr(e.args[0]).c})`, t: '列表:文本' }
        if (name === '切分空白') return { c: `csay_split_ws(${recv.c})`, t: '列表:文本' }
        if (name === '替换') {
          return {
            c: `csay_str_replace(${recv.c}, ${this.expr(e.args[0]).c}, ${this.expr(e.args[1]).c})`,
            t: '文本',
          }
        }
        if (name === '含') return { c: `csay_str_contains(${recv.c}, ${this.expr(e.args[0]).c})`, t: '真假' }
        if (name === '转大写') return { c: `csay_str_upper(${recv.c})`, t: '文本' }
        if (name === '转小写') return { c: `csay_str_lower(${recv.c})`, t: '文本' }
        if (name === '去除空白') return { c: `csay_str_trim(${recv.c})`, t: '文本' }
        if (name === '转整数') return { c: `csay_str_to_int(${recv.c})`, t: '整数' }
        if (name === '转长小数') return { c: `csay_str_to_float(${recv.c})`, t: '长小数' }
        if (name === '转浮点数') return { c: `csay_str_to_float32(${recv.c})`, t: '浮点数' }
        throw new Unsupported(`文本的方法「${name}」`)
      }
      throw new Unsupported(`这个类型的方法「${name}」`)
    }

    if (e.callee.kind !== 'name') throw new Unsupported('把表达式当函数调用')
    const name = e.callee.name

    if (name === '打印') throw new Unsupported('打印 只能作为语句使用')
    if (name === '回收') return { c: '(csay_gc_collect(), 0LL)', t: '无' }
    if (name === '内存块数') return { c: 'csay_gc_block_count', t: '整数' }
    if (name === '内存字节数') return { c: 'csay_gc_bytes', t: '整数' }
    if (name === '退出') {
      const a = e.args[0] === undefined ? { c: '0', t: '整数' } : this.expr(e.args[0])
      return { c: `(csay_exit(${a.c}), 0LL)`, t: '无' }
    }
    if (name === '读文件') return { c: `csay_read_file(${this.expr(e.args[0]).c})`, t: '文本' }
    if (name === '当前时间') return { c: 'csay_now()', t: '文本' }
    if (name === '当前日期') return { c: 'csay_today()', t: '文本' }
    if (name === '时间戳') return { c: 'csay_timestamp()', t: '整数' }
    if (name === '解析时间') return { c: `csay_parse_time(${this.expr(e.args[0]).c})`, t: '整数' }
    if (name === '格式化时间') {
      const seconds = this.expr(e.args[0]).c
      const format = this.expr(e.args[1]).c
      if (e.args.length >= 3) {
        return { c: `csay_format_time_zone(${seconds}, ${format}, ${this.expr(e.args[2]).c})`, t: '文本' }
      }
      return { c: `csay_format_time(${seconds}, ${format})`, t: '文本' }
    }
    if (name === '本地化时间') {
      return { c: `csay_localized_time(${this.expr(e.args[0]).c}, ${this.expr(e.args[1]).c})`, t: '文本' }
    }
    if (name === '当前目录') return { c: 'csay_current_dir()', t: '文本' }
    if (name === '路径合并') {
      return { c: `csay_path_join(${this.expr(e.args[0]).c}, ${this.expr(e.args[1]).c})`, t: '文本' }
    }
    if (name === '路径存在') return { c: `csay_path_exists(${this.expr(e.args[0]).c})`, t: '真假' }
    if (name === '目录列表') return { c: `csay_list_dir(${this.expr(e.args[0]).c})`, t: '列表:文本' }
    if (name === '创建目录') return { c: `csay_make_dir(${this.expr(e.args[0]).c})`, t: '真假' }
    if (name === '删除文件') return { c: `csay_remove_file(${this.expr(e.args[0]).c})`, t: '真假' }
    if (name === '删除目录') return { c: `csay_remove_dir(${this.expr(e.args[0]).c})`, t: '真假' }
    if (name === '是目录') return { c: `csay_is_dir(${this.expr(e.args[0]).c})`, t: '真假' }
    if (name === '是文件') return { c: `csay_is_file(${this.expr(e.args[0]).c})`, t: '真假' }
    if (name === '文件大小') return { c: `csay_file_size(${this.expr(e.args[0]).c})`, t: '整数' }
    if (name === '读环境变量') return { c: `csay_getenv(${this.expr(e.args[0]).c})`, t: '文本' }
    if (name === '系统平台') return { c: 'csay_platform()', t: '文本' }
    if (name === '运行命令') return { c: `csay_run_command(${this.expr(e.args[0]).c})`, t: '整数' }
    if (name === '运行命令输出') return { c: `csay_run_capture(${this.expr(e.args[0]).c})`, t: '文本' }
    if (name === '打开文件') {
      const p = this.expr(e.args[0])
      const m = this.expr(e.args[1])
      return { c: `csay_file_open(${p.c}, ${m.c})`, t: '整数' }
    }
    if (name === '读文件行') return { c: `csay_file_read_line(${this.expr(e.args[0]).c})`, t: '文本' }
    if (name === '写文件行') {
      const h = this.expr(e.args[0])
      const t = this.expr(e.args[1])
      return { c: `csay_file_write_line(${h.c}, ${t.c})`, t: '真假' }
    }
    if (name === '文件末尾') return { c: `csay_file_eof(${this.expr(e.args[0]).c})`, t: '真假' }
    if (name === '关闭文件') {
      const h = this.expr(e.args[0])
      return { c: `(csay_file_close(${h.c}), 0LL)`, t: '无' }
    }
    if (name === '命令行参数') return { c: 'csay_args()', t: '列表:文本' }
    if (name === '断言') {
      const cond = this.expr(e.args[0])
      if (cond.t !== '真假') throw new Unsupported('断言() 的第一个参数必须是真假')
      const msg = e.args[1] === undefined ? null : this.expr(e.args[1])
      if (msg !== null && msg.t !== '文本') throw new Unsupported('断言() 的消息必须是文本')
      return { c: `(csay_assert(${cond.c}, ${msg === null ? 'csay_lit("")' : msg.c}), 0LL)`, t: '无' }
    }
    if (name === '开方') return { c: `sqrt((double)(${this.expr(e.args[0]).c}))`, t: '长小数' }
    if (name === '正弦') return { c: `sin((double)(${this.expr(e.args[0]).c}))`, t: '长小数' }
    if (name === '余弦') return { c: `cos((double)(${this.expr(e.args[0]).c}))`, t: '长小数' }
    if (name === '正切') return { c: `tan((double)(${this.expr(e.args[0]).c}))`, t: '长小数' }
    if (name === '反正弦') return { c: `asin((double)(${this.expr(e.args[0]).c}))`, t: '长小数' }
    if (name === '反余弦') return { c: `acos((double)(${this.expr(e.args[0]).c}))`, t: '长小数' }
    if (name === '反正切') return { c: `atan((double)(${this.expr(e.args[0]).c}))`, t: '长小数' }
    if (name === '反正切2') {
      const y = this.expr(e.args[0])
      const x = this.expr(e.args[1])
      return { c: `atan2((double)(${y.c}), (double)(${x.c}))`, t: '长小数' }
    }
    if (name === '自然对数') return { c: `log((double)(${this.expr(e.args[0]).c}))`, t: '长小数' }
    if (name === '常用对数') return { c: `log10((double)(${this.expr(e.args[0]).c}))`, t: '长小数' }
    if (name === '指数') return { c: `exp((double)(${this.expr(e.args[0]).c}))`, t: '长小数' }
    if (name === '幂') {
      const a = this.expr(e.args[0])
      const b = this.expr(e.args[1])
      return { c: `pow((double)(${a.c}), (double)(${b.c}))`, t: '长小数' }
    }
    if (name === '向下取整') {
      const a = this.expr(e.args[0])
      if (a.t === '十进制') return { c: `csay_dec_to_long(csay_dec_floor(${a.c}))`, t: '整数' }
      return { c: `(int64_t)floor((double)(${a.c}))`, t: '整数' }
    }
    if (name === '向上取整') {
      const a = this.expr(e.args[0])
      if (a.t === '十进制') return { c: `csay_dec_to_long(csay_dec_ceil(${a.c}))`, t: '整数' }
      return { c: `(int64_t)ceil((double)(${a.c}))`, t: '整数' }
    }
    if (name === '截断') {
      const a = this.expr(e.args[0])
      if (a.t === '十进制') return { c: `csay_dec_to_long(csay_dec_trunc(${a.c}))`, t: '整数' }
      return { c: `(int64_t)trunc((double)(${a.c}))`, t: '整数' }
    }
    if (name === '符号') {
      const a = this.expr(e.args[0])
      if (a.t === '十进制') return { c: `csay_dec_sign(${a.c})`, t: '整数' }
      return { c: `((${a.c}) > 0 ? 1LL : ((${a.c}) < 0 ? -1LL : 0LL))`, t: '整数' }
    }
    if (name === '最大' || name === '最小') {
      const a = this.expr(e.args[0])
      const b = this.expr(e.args[1])
      if (a.t === '十进制' || b.t === '十进制') {
        const da = this.coerce(a, '十进制')
        const db = this.coerce(b, '十进制')
        const op = name === '最大' ? '>' : '<'
        return { c: `(csay_dec_cmp(${da}, ${db}) ${op} 0 ? ${da} : ${db})`, t: '十进制' }
      }
      const rt = a.t === '长小数' || b.t === '长小数'
        ? '长小数'
        : a.t === '浮点数' || b.t === '浮点数'
          ? '浮点数'
          : '整数'
      const op = name === '最大' ? '>' : '<'
      return { c: `((${a.c}) ${op} (${b.c}) ? (${a.c}) : (${b.c}))`, t: rt }
    }
    if (name === '圆周率') return { c: '3.14159265358979323846', t: '长小数' }
    if (name === '随机') return { c: 'csay_random()', t: '长小数' }
    if (name === '随机整数') {
      const a = this.expr(e.args[0])
      const b = this.expr(e.args[1])
      return { c: `csay_random_int(${a.c}, ${b.c})`, t: '整数' }
    }
    if (name === '随机种子') {
      const a = this.expr(e.args[0])
      return { c: `(csay_random_seed(${a.c}), 0LL)`, t: '无' }
    }
    if (name === '文本长度') return { c: `csay_utf8_len(${this.expr(e.args[0]).c})`, t: '整数' }
    if (name === '转大写') return { c: `csay_str_upper(${this.expr(e.args[0]).c})`, t: '文本' }
    if (name === '转小写') return { c: `csay_str_lower(${this.expr(e.args[0]).c})`, t: '文本' }
    if (name === '去除空白') return { c: `csay_str_trim(${this.expr(e.args[0]).c})`, t: '文本' }
    if (name === '重复文本') {
      const s = this.expr(e.args[0])
      const n = this.expr(e.args[1])
      return { c: `csay_repeat(${s.c}, ${n.c})`, t: '文本' }
    }
    if (name === '连接文本') {
      const l = this.expr(e.args[0])
      if (l.t !== '列表:文本') throw new Unsupported('连接文本() 的第一个参数必须是 列表<文本>')
      const sep = this.expr(e.args[1])
      return { c: `csay_join(${l.c}, ${sep.c})`, t: '文本' }
    }
    if (name === '格式化浮点') {
      const v = this.expr(e.args[0])
      const d = this.expr(e.args[1])
      return { c: `csay_format_float((CsayFloat)(${v.c}), ${d.c})`, t: '文本' }
    }
    if (name === '格式化') {
      const f = this.expr(e.args[0])
      const l = this.expr(e.args[1])
      if (l.t !== '列表:文本') throw new Unsupported('格式化() 的第二个参数必须是 列表<文本>')
      return { c: `csay_format_text(${f.c}, ${l.c})`, t: '文本' }
    }
    if (name === '填充文本') {
      const s = this.expr(e.args[0])
      const w = this.expr(e.args[1])
      const f = this.expr(e.args[2])
      return { c: `csay_fill_text(${s.c}, ${w.c}, ${f.c})`, t: '文本' }
    }
    if (name === '查找文本') {
      const s = this.expr(e.args[0])
      const sub = this.expr(e.args[1])
      return { c: `csay_find_text(${s.c}, ${sub.c})`, t: '整数' }
    }
    if (name === '正则匹配') {
      const s = this.expr(e.args[0])
      const p = this.expr(e.args[1])
      return { c: `csay_regex_match(${s.c}, ${p.c})`, t: '真假' }
    }
    if (name === '正则查找') {
      const s = this.expr(e.args[0])
      const p = this.expr(e.args[1])
      return { c: `csay_regex_find(${s.c}, ${p.c})`, t: '整数' }
    }
    if (name === '正则查找全部') {
      const s = this.expr(e.args[0])
      const p = this.expr(e.args[1])
      return { c: `csay_regex_find_all(${s.c}, ${p.c})`, t: '列表:整数' }
    }
    if (name === '正则取匹配') {
      const s = this.expr(e.args[0])
      const p = this.expr(e.args[1])
      return { c: `csay_regex_match_text(${s.c}, ${p.c})`, t: '文本' }
    }
    if (name === '正则取匹配全部') {
      const s = this.expr(e.args[0])
      const p = this.expr(e.args[1])
      return { c: `csay_regex_match_all_text(${s.c}, ${p.c})`, t: '列表:文本' }
    }
    if (name === '正则捕获') {
      const s = this.expr(e.args[0])
      const p = this.expr(e.args[1])
      return { c: `csay_regex_captures(${s.c}, ${p.c})`, t: '列表:文本' }
    }
    if (name === '正则分割') {
      const s = this.expr(e.args[0])
      const p = this.expr(e.args[1])
      return { c: `csay_regex_split(${s.c}, ${p.c})`, t: '列表:文本' }
    }
    if (name === '正则转义') {
      const s = this.expr(e.args[0])
      return { c: `csay_regex_escape(${s.c})`, t: '文本' }
    }
    if (name === '正则替换') {
      const s = this.expr(e.args[0])
      const p = this.expr(e.args[1])
      const r = this.expr(e.args[2])
      return { c: `csay_regex_replace(${s.c}, ${p.c}, ${r.c})`, t: '文本' }
    }
    if (name === '正则替换全部') {
      const s = this.expr(e.args[0])
      const p = this.expr(e.args[1])
      const r = this.expr(e.args[2])
      return { c: `csay_regex_replace_all(${s.c}, ${p.c}, ${r.c})`, t: '文本' }
    }
    if (name === 'JSON字符串') return { c: `csay_json_text(${this.expr(e.args[0]).c})`, t: '文本' }
    if (name === 'JSON解析') {
      const s = this.expr(e.args[0])
      if (s.t !== '文本') throw new Unsupported('JSON解析() 的参数必须是文本')
      return { c: `csay_json_parse(${s.c})`, t: '表:文本:文本' }
    }
    if (name === 'JSON取值' || name === 'JSON取原文' || name === 'JSON设置') {
      const fn = name === 'JSON设置' ? 'csay_json_set' : name === 'JSON取原文' ? 'csay_json_raw' : 'csay_json_get'
      const paramNames = name === 'JSON设置' ? ['文本', '路径', '新值'] : ['文本', '路径']
      const call = this.prepareCall(e.args, { params: paramNames.map(() => '文本'), paramNames }, name)
      return { c: this.invoke(fn, call), t: '文本' }
    }
    if (name === 'JSON序列化') {
      const v = this.expr(e.args[0])
      if (v.t === '文本') return { c: `csay_json_text(${v.c})`, t: '文本' }
      if (v.t === '字符') return { c: `csay_json_text(csay_char_of_code(${v.c}))`, t: '文本' }
      if (isIntegerType(v.t)) return { c: this.toStr(v), t: '文本' }
      if (v.t === '浮点数') return { c: `csay_str_of_float32(${v.c})`, t: '文本' }
      if (v.t === '长小数') return { c: `csay_str_of_float(${v.c})`, t: '文本' }
      if (v.t === '真假') return { c: `csay_json_bool(${v.c})`, t: '文本' }
      if (v.c === 'NULL') return { c: 'csay_lit("null")', t: '文本' }
      if (v.t === '十进制') return { c: this.toStr(v), t: '文本' }
      return { c: this.jsonData(v, false), t: '文本' }
    }
    if (name === '字符') return { c: `csay_char_of_code(${this.expr(e.args[0]).c})`, t: '文本' }
    if (name === '移出区域') return this.keepRegionValue(this.expr(e.args[0]))
    if (name === '输入' || name === '询问') {
      return e.args.length === 0
        ? { c: 'csay_read_line()', t: '文本' }
        : { c: 'csay_ask(' + this.expr(e.args[0]).c + ')', t: '文本' }
    }
    if (name === '转整数') return { c: 'csay_str_to_int(' + this.expr(e.args[0]).c + ')', t: '整数' }
    if (name === '转长小数') return { c: 'csay_str_to_float(' + this.expr(e.args[0]).c + ')', t: '长小数' }
    if (name === '转浮点数') return { c: 'csay_str_to_float32(' + this.expr(e.args[0]).c + ')', t: '浮点数' }
    if (name === '转文本') return { c: this.toStr(this.expr(e.args[0])), t: '文本' }
    if (name === '四舍五入') {
      const a = this.expr(e.args[0])
      if (a.t === '十进制') return { c: `csay_dec_to_long(csay_dec_round(${a.c}))`, t: '整数' }
      return { c: `csay_round(${a.c})`, t: '整数' }
    }
    if (name === '绝对值') {
      const a = this.expr(e.args[0])
      if (a.t === '十进制') return { c: `csay_dec_abs(${a.c})`, t: '十进制' }
      if (a.t === '浮点数') return { c: `fabsf(${a.c})`, t: '浮点数' }
      return { c: `fabs((double)(${a.c}))`, t: '长小数' }
    }
    if (name === '写文件') {
      const p = this.expr(e.args[0])
      const c = this.expr(e.args[1])
      return { c: `csay_write_file(${p.c}, ${c.c})`, t: '真假' }
    }
    if (ERROR_KINDS[name] !== undefined) {
      const msg = e.args.length > 0 ? this.toStr(this.expr(e.args[0])) : strLit('')
      const t: CType = name === '异常' ? '异常' : `异常:${name}`
      return { c: `csay_error(${msg}, ${ERROR_KINDS[name]})`, t }
    }
    if (name === '抛出') return { c: `(${this.throwValue(this.expr(e.args[0]))}, 0LL)`, t: '无' }

    const list = this.funcs.get(name)
    if (list === undefined) {
      if (this.selfType !== null) {
        const owner = this.objName(this.selfType)
        const overloads = this.findMethodsWithOwner(owner, name)
        const selected = overloads[overloads.length > 1 ? e.overload ?? 0 : 0]
        if (selected) {
          const m = selected.method
          const args = this.prepareCall(e.args, m, `方法「${m.name}」`)
          const receiver = owner === selected.owner ? 'self' : `((${this.types.get(selected.owner)!.cn}*)self)`
          const call = this.invoke(m.dispatch ?? m.cn, args, m.isStatic ? undefined : receiver)
          if (m.ret === '无') return { c: `(${call}, 0LL)`, t: '整数' }
          return { c: call, t: m.ret }
        }
      }
      if (name === '全部完成' || name === '任一完成') {
        const v = this.expr(e.args[0])
        const list = v.t.startsWith('列表:')
        const task = list ? v.t.slice(3) : this.isArray(v.t) ? arrayElement(v.t) : ''
        if (!task.startsWith('任务<') || !task.endsWith('>')) throw new Unsupported(name + ' 需要任务数组或列表')
        this.needsAsync = true
        const any = name === '任一完成'
        const inner = task.slice(3, -1)
        const width = any || inner === '无' ? '0' : `sizeof(${this.cType(inner)})`
        const t = any ? `任务<${task}>` : inner === '无' ? task : `任务<${arrayOf(inner)}>`
        return { c: `csay_join_${list ? 'list' : 'array'}(${v.c}, ${width}, ${any ? 1 : 0})`, t }
      }
      if (name === '延时' || name === '限时等待') {
        this.needsAsync = true
        const task = name === '限时等待' ? this.expr(e.args[0]) : undefined
        const args = task ? e.args.slice(1) : e.args
        const call = this.prepareCall(args, { params: args.length === 1 ? ['整数'] : ['整数', '取消源'],
          paramNames: ['毫秒数', '取消源'] }, name)
        if (args.length === 1) call.args.push('NULL')
        if (!task) {
          return { c: this.invoke('csay_delay', call), t: '任务<无>' }
        }
        const input = this.fresh('input')
        call.setup = `CsayTask* ${input} = ${task.c}; ${call.setup}`
        return { c: this.invoke('csay_wait_for', call, input), t: task.t }
      }
      if (name === '让出' || name === '任务完成' || name === '请求取消' || name === '已取消') {
        this.needsAsync = true
        const args = e.args.map(a => this.expr(a).c)
        switch (name) {
          case '让出': return { c: 'csay_yield_task()', t: '任务<无>' }
          case '任务完成': return { c: `csay_task_done(${args[0]})`, t: '真假' }
          case '已取消': return { c: `csay_cancelled(${args[0]})`, t: '真假' }
          case '请求取消': return { c: `(csay_cancel(${args[0]}), 0LL)`, t: '无' }
        }
      }
      throw new Unsupported(`函数「${name}」`)
    }
    let sig: FuncInfo
    if (list.length === 1) {
      sig = list[0]
    } else if (e.overload !== undefined && list[e.overload] !== undefined) {
      sig = list[e.overload]
    } else {
      if (e.args.some((a) => a.kind === 'named')) throw new Unsupported(`重载函数「${name}」的命名参数`)
      const matches = list.filter((s) => s.params.length === e.args.length)
      if (matches.length !== 1) throw new Unsupported(`重载函数「${name}」`)
      sig = matches[0]
    }
    const args = this.prepareCall(e.args, sig, `函数「${name}」`)
    return { c: this.invoke(sig.cn, args), t: sig.ret }
  }

  // ---------------- 语句 ----------------

  private enterExit(kind: ExitScope['kind'], id: string): ExitScope {
    const scope: ExitScope = {
      kind, id, loopDepth: this.loopDepth, switchDepth: this.switchBreakStack.length, jumps: new Set(),
    }
    this.exits.push(scope)
    return scope
  }

  private leaveVia(jump: Jump, value?: { expr: string; type: CType }): void {
    if (this.debuggerMode && (jump !== 'return' || this.exits.length)) this.push('csay_dbg_clear();')
    const sw = this.switchBreakStack.at(-1)
    const breaksSwitch = jump === 'break' && sw?.loopDepth === this.loopDepth
    for (let i = this.exits.length - 1; i >= 0; i--) {
      const scope = this.exits[i]
      if (jump !== 'return' && scope.loopDepth < this.loopDepth) break
      if (breaksSwitch && scope.switchDepth < this.switchBreakStack.length) break
      const id = scope.id
      if (scope.kind === 'region') {
        this.push(`csay_region_end(${id});`)
      } else if (scope.kind === 'handler') {
        this.push(`csay_try_top = ${id}.prev;`)
      } else {
        if (value) {
          scope.result = value.type
          this.push(`${id}_result = ${value.expr};`)
        }
        scope.jumps.add(jump)
        this.push(`${id}_exit = ${jumpCode[jump]};`)
        this.push(`goto ${id}_cleanup;`)
        return
      }
    }
    if (jump === 'return') {
      if (this.debuggerMode && this.debuggerName !== null) this.push('csay_dbg_leave();')
      this.push(value ? `return ${value.expr};` : 'return;')
    } else this.push(breaksSwitch && sw.label ? `goto ${sw.label};` : `${jump};`)
  }

  // 正常结束、提前退出和异常共用一份清理代码。清理自身抛错时交给外层处理。
  private protectedBlock(body: () => void, cleanup: () => void): void {
    const id = this.fresh('guard')
    this.push('{')
    this.indent++
    const slot = this.out.length
    this.push(`CsayTry ${id};`)
    this.push(`csay_try_init(&${id});`)
    this.push(`int ${id}_failed = 0;`)
    this.push(`if (setjmp(${id}.buf) == 0) {`)
    this.indent++
    this.push(`csay_try_top = &${id};`)
    const scope = this.enterExit('cleanup', id)
    body()
    this.exits.pop()
    this.indent--
    this.push(`} else { ${id}_failed = 1; }`)
    if (scope.jumps.size) {
      this.out[slot] += ` int ${id}_exit = 0;`
      if (scope.result) this.out[slot] += ` ${this.cType(scope.result)} ${id}_result;`
      this.push(`${id}_cleanup:`)
    }
    this.push(`csay_try_top = ${id}.prev;`)
    cleanup()
    this.push(`if (${id}_failed) csay_throw_error(${id}.err);`)
    for (const jump of scope.jumps) {
      this.push(`if (${id}_exit == ${jumpCode[jump]}) {`)
      this.indent++
      this.leaveVia(jump, jump === 'return' && scope.result ? { expr: id + '_result', type: scope.result } : undefined)
      this.indent--
      this.push('}')
    }
    this.indent--
    this.push('}')
  }

  stmt(s: Stmt, hook = true): void {
    const buffers = this.textLoops?.loops.get(s)
    if (buffers) {
      this.push('{')
      this.indent++
      for (const buffer of buffers) this.push(`CsayInt ${buffer.temp} = 0;`)
      this.emitStatement(s)
      this.indent--
      this.push('}')
      return
    }
    const write = this.textLoops?.writes.get(s)
    if (write) {
      const target = this.cname(write.buffer.name)
      const part = this.expr(write.value)
      if (isIntegerType(part.t) && part.t !== '无符号长整数')
        this.push(`csay_append_int(&${target}, ${part.c}, &${write.buffer.temp});`)
      else this.push(`csay_append_text(&${target}, ${this.toStr(part)}, &${write.buffer.temp});`)
      return
    }
    if (!this.debuggerMode || s.kind === 'block') return this.emitStatement(s)
    if (!hook) this.push('{')
    this.debuggerAt(s.line, s.sourceFile ?? this.file)
    this.emitStatement(s)
    if (!['return', 'break', 'continue', 'throw'].includes(s.kind)) this.push('csay_dbg_clear();')
    if (!hook) this.push('}')
  }

  private emitStatement(s: Stmt): void {
    const source = s.sourceFile ?? this.file
    if (this.debug) {
      const file = source.replace(/\\/g, '\\\\').replace(/"/g, '\\"')
      this.push(`#line ${s.line} "${file}"`)
    }
    switch (s.kind) {
      case 'block': {
        this.push('{')
        this.indent++
        this.enter()
        for (const x of s.stmts) this.stmt(x)
        this.leave()
        this.indent--
        this.push('}')
        return
      }
      case 'var': this.varDecl(s); return
      case 'expr': this.exprStmt(s.expr); return
      case 'if': {
        const binding = patternBinding(s.then)
        if (binding && s.then.kind === 'block' && s.cond.kind === 'binary' && s.cond.right.kind === 'name') {
          const tmp = this.fresh('match')
          const type = this.resolveType(binding.type)
          this.push('{')
          this.indent++
          this.push(`CsayAny ${tmp} = ${this.expr(s.cond.left).c};`)
          const container = isBoxedContainer(type)
          const test = container ? `csay_container_is(${tmp}, ${this.containerId(type)})` : this.anyMatches(tmp + '.tag', s.cond.right.name)
          this.push(`if (${test}) {`)
          this.indent++
          this.enter()
          const value = container ? `${tmp}.u.container.data` : this.coerce({ c: tmp, t: '任意' }, type)
          const cn = this.cname(binding.name)
          this.push(`${this.cType(type)} ${cn} = ${value};`)
          if (this.isArray(type)) this.push(`CsayInt ${cn}_len = csay_array_len(${cn});`)
          this.declareVar(binding.name, type)
          for (const st of s.then.stmts.slice(1)) this.stmt(st)
          this.leave()
          this.indent--
          this.push('}')
        } else {
          this.push(`if (${this.expr(s.cond).c})`)
          this.stmt(s.then, false)
        }
        if (s.els !== null) {
          this.push('else')
          this.stmt(s.els, false)
        }
        if (binding) {
          this.indent--
          this.push('}')
        }
        return
      }
      case 'while': {
        this.push(`while (${this.expr(s.cond).c})`)
        this.loopDepth++
        this.stmt(s.body, false)
        this.loopDepth--
        return
      }
      case 'dowhile': {
        this.push('do')
        this.loopDepth++
        this.stmt(s.body, false)
        this.loopDepth--
        this.push(`while (${this.expr(s.cond).c});`)
        return
      }
      case 'for': {
        this.enter()
        let init = ''
        if (s.init !== null) {
          if (s.init.kind === 'var') {
            const t = this.resolveType(s.init.type)
            const cn = this.cname(s.init.name)
            const v = s.init.init === null ? this.defaultOf(t) : this.expr(s.init.init).c
            init = `${this.cType(t)} ${cn} = ${v}`
            this.declareVar(s.init.name, t)
          } else if (s.init.kind === 'expr') {
            init = this.expr(s.init.expr).c
          } else {
            throw new Unsupported('循环 的第一段')
          }
        }
        const cond = s.cond === null ? '' : this.expr(s.cond).c
        const step = s.step.map((x) => this.expr(x).c).join(', ')
        this.push(`for (${init}; ${cond}; ${step})`)
        this.loopDepth++
        this.stmt(s.body, false)
        this.loopDepth--
        this.leave()
        return
      }
      case 'foreach':
        this.loopDepth++
        this.forEach(s)
        this.loopDepth--
        return
      case 'switch': this.switchStmt(s); return
      case 'try': this.tryStmt(s); return
      case 'region': {
        const id = this.fresh('rg')
        this.push('{')
        this.indent++
        this.push(`CsayRegion* ${id} = csay_region_begin();`)
        this.enterExit('region', id)
        this.enter()
        for (const st of (s.body as Extract<Stmt, { kind: 'block' }>).stmts) this.stmt(st)
        this.leave()
        this.exits.pop()
        this.push(`csay_region_end(${id});`)
        this.indent--
        this.push('}')
        return
      }
      case 'using': {
        const recv = this.expr(s.target)
        if (!recv.t.startsWith('类:')) throw new Unsupported('使用 的目标必须是类对象')
        const cls = this.objName(recv.t)
        const found = this.findMethodBySignature(cls, closeSignature)
        if (found === null) throw new Unsupported(`类「${cls}」没有 关闭 方法，不能用于 使用`)
        const m = found.method
        if (m.isStatic) throw new Unsupported('使用 不能调用静态 关闭 方法')
        this.checkAccess(m.vis, found.owner, '方法', m.name)
        const ptr = this.fresh('use_target')
        const target = this.objPtr(recv)
        const receiver = found.owner === cls ? ptr : `((${this.types.get(found.owner)!.cn}*)${ptr})`
        const closeCall = `${m.dispatch ?? m.cn}(${receiver})`
        const close = `if (${ptr} != NULL) { ${closeCall}; }`
        this.push('{')
        this.indent++
        this.push(`${this.cType(recv.t)} ${ptr} = ${target};`)
        this.protectedBlock(() => this.stmt(s.body, false), () => this.push(close))
        this.indent--
        this.push('}')
        return
      }
      case 'throw':
        this.push(`${this.throwValue(this.expr(s.value))};`)
        return
      case 'return': {
        if (s.value === null) {
          this.leaveVia('return')
          return
        }
        const regions = this.exits.filter(scope => scope.kind === 'region')
        const move = regions.length && s.value.kind === 'call' && s.value.callee.kind === 'name' && s.value.callee.name === '移出区域'
          ? s.value.args[0] : null
        let v = this.expr(move ?? s.value)
        if (regions.length && (move || v.t === '文本')) {
          // 在清理前求值一次，直接复制到调用方所在的区域。
          const tmp = this.fresh('saved')
          this.push(`${this.cType(v.t)} ${tmp} = ${v.c};`)
          if (regions.length > 1) this.push(`csay_region_top = ${regions[0].id};`)
          const kept = this.keepRegionValue({ t: v.t, c: tmp })
          this.push(`${tmp} = ${kept.c};`)
          if (regions.length > 1) this.push(`csay_region_top = ${regions[regions.length - 1].id};`)
          v = { t: kept.t, c: tmp }
        } else if (regions.length && !(isIntegerType(v.t) || ['浮点数', '长小数', '十进制', '真假'].includes(v.t) || v.t.startsWith('枚举:'))) {
          throw new Unsupported(`区域块里不能返回「${v.t}」类型的值，区域结束后内部引用会失效。先 移出区域(...) 再返回，或收窄区域范围`)
        }
        const type = this.currentRet ?? v.t
        let expr = this.coerce(v, type)
        if (this.exits.length || (this.debuggerMode && this.debuggerName !== null)) {
          const tmp = this.fresh('ret')
          this.push(`${this.cType(type)} ${tmp} = ${expr};`)
          expr = tmp
        }
        this.leaveVia('return', { expr, type })
        return
      }
      case 'break':
      case 'continue':
        this.leaveVia(s.kind)
        return
      case 'empty': this.push(';'); return
      case 'localFunc': throw new Unsupported('在函数内部再定义函数')
    }
  }

  private initGlobal(s: Extract<Stmt, { kind: 'var' }>): void {
    const t = this.resolveType(s.type)
    const cn = this.cname(s.name)
    if (this.isArray(t)) {
      this.initArray(s, t, cn, true)
      return
    }
    if (s.init === null) {
      if (t === '文本') this.push(`${cn} = csay_str("", 0);`)
      return
    }
    if (t.startsWith('结构:') && s.init !== null && s.init.kind === 'new') {
      const info = this.typeInfo(t)
      const { ctor, call } = this.constructorCall(info, s.init.args, s.init.overload)
      this.push(`${cn} = ${this.invoke(ctor.cn, call)};`)
      this.pushStructInits(info, cn, s.init.inits ?? [])
      return
    }
    if (t.startsWith('列表:') && s.init !== null && s.init.kind === 'array') {
      const elem = t.slice(3)
      const elemC = this.cType(elem)
      this.push(`${cn} = csay_list_new((int64_t)sizeof(${elemC}));`)
      for (const x of s.init.elems) {
        this.push(`{ ${elemC} item = ${this.coerce(this.expr(x), elem)}; csay_list_add(${cn}, &item); }`)
      }
      return
    }
    const v = this.expr(s.init)
    this.push(`${cn} = ${this.coerce(v, t)};`)
  }

  private pushStructInits(info: TypeInfo, target: string, inits: { name: string; value: Expr }[]): void {
    for (const init of inits) {
      const field = this.findField(info.name, init.name)
      if (field === null) throw new Unsupported(`类型「${info.name}」没有字段「${init.name}」`)
      this.checkAccess(field.vis, field.owner, '字段', field.name)
      if (field.isConst) throw new Unsupported(`常字段「${field.name}」不能初始化`)
      if (field.isReadonly) throw new Unsupported(`只读字段「${field.name}」不能在对象初始化里赋值`)
      this.push(`${target}.${field.path.join('.')} = ${this.coerce(this.expr(init.value), field.type)};`)
    }
  }

  private initArray(s: Extract<Stmt, { kind: 'var' }>, t: CType, cn: string, global: boolean): void {
    const type = this.cType(t)
    let value = 'NULL', length = '0'
    if (s.init && s.init.kind !== 'null') {
      const v = this.expr(s.init, t)
      if (!this.isArray(v.t)) throw new Unsupported('数组只能用字面量、另一个数组或 空 初始化')
      value = this.coerce(v, t)
      if (!global) {
        // 在局部同名变量遮住外层数组之前求完整初值。
        const tmp = this.fresh('arr')
        this.push(`${type} ${tmp} = ${value};`)
        value = tmp
      }
      length = s.init.kind === 'array' ? String(s.init.elems.length) : `csay_array_len(${cn})`
    }
    this.push(`${global ? '' : type + ' '}${cn} = ${value}; /* ${s.name} */`)
    this.push(`${global ? '' : 'CsayInt '}${cn}_len = ${length};`)
  }

  private varDecl(s: Extract<Stmt, { kind: 'var' }>): void {
    const t = this.resolveType(s.type)
    const cn = this.cname(s.name)

    if (this.isArray(t)) {
      this.initArray(s, t, cn, false)
      this.declareVar(s.name, t)
      return
    }

    if (t.startsWith('列表:') && s.init !== null && s.init.kind === 'array') {
      const elem = t.slice(3)
      const elemC = this.cType(elem)
      const tmp = this.fresh('list')
      this.push(`CsayList* ${tmp} = csay_list_new((int64_t)sizeof(${elemC}));`)
      for (const x of s.init.elems) {
        this.push(`{ ${elemC} item = ${this.coerce(this.expr(x), elem)}; csay_list_add(${tmp}, &item); }`)
      }
      this.push(`${this.cType(t)} ${cn} = ${tmp}; /* ${s.name} */`)
      this.declareVar(s.name, t)
      return
    }

    if (t.startsWith('结构:') && s.init !== null && s.init.kind === 'new') {
      const info = this.typeInfo(t)
      const { ctor, call } = this.constructorCall(info, s.init.args, s.init.overload)
      this.push(`${this.cType(t)} ${cn}; /* ${s.name} */`)
      this.push(this.invoke(ctor.initCn, call, '&' + cn) + ';')
      this.pushStructInits(info, cn, s.init.inits ?? [])
      this.declareVar(s.name, t)
      return
    }

    if (s.init === null) {
      this.push(`${this.cType(t)} ${cn} = ${this.defaultOf(t)}; /* ${s.name} */`)
    } else {
      const v = this.expr(s.init)
      this.push(`${this.cType(t)} ${cn} = ${this.coerce(v, t)}; /* ${s.name} */`)
    }
    this.declareVar(s.name, t)
  }

  private printText(v: Value): string {
    if (v.t.startsWith('列表:') || v.t.startsWith('表:') || this.isArray(v.t) ||
        this.isObj(v.t) || v.t.startsWith('接口:')) return this.jsonData(v, true)
    return this.toStr(v)
  }

  private exprStmt(e: Expr): void {
    if (e.kind === 'call' && e.callee.kind === 'name' && e.callee.name === '打印') {
      if (e.args.length === 0) { this.push('csay_println_str(csay_lit(""));'); return }
      if (e.args.length > 1) {
        const parts: string[] = []
        for (const arg of e.args) {
          if (parts.length) parts.push(strLit(' '))
          parts.push(this.printText(this.expr(arg)))
        }
        this.push(`csay_println_str(${this.joinText(parts, true)});`)
        return
      }
      if (e.args[0].kind === 'null') {
        this.push(`csay_println_str(${strLit('空')});`)
        return
      }
      const v = this.expr(e.args[0])
      if (isErrorType(v.t) && !this.isArray(v.t)) { this.push(`csay_println_str(${v.c}.msg);`); return }
      switch (v.t) {
        case '浮点数': this.push(`csay_println_float32(${v.c});`); return
        case '长小数': this.push(`csay_println_float(${v.c});`); return
        case '十进制': this.push(`csay_println_str(csay_dec_to_text(${v.c}));`); return
        case '文本': this.push(`csay_println_str(${v.c});`); return
        case '字符': this.push(`csay_println_str(csay_char_of_code(${v.c}));`); return
        case '真假': this.push(`csay_println_bool(${v.c});`); return
        case '无符号长整数': this.push(`csay_println_str(csay_str_of_uint(${v.c}));`); return
        case '空':
        case '未知': this.push(`csay_println_str(${strLit('空')});`); return
        default:
          if (isIntegerType(v.t)) { this.push(`csay_println_int(${v.c});`); return }
          if (v.t.startsWith('枚举:') && !this.isArray(v.t)) { this.push(`csay_println_int(${v.c});`); return }
          this.push(`csay_println_str(${this.printText(v)});`)
          return
      }
    }
    this.push(`${this.expr(e).c};`)
  }

  private forEach(s: Extract<Stmt, { kind: 'foreach' }>): void {
    const cn = this.cname(s.name)
    const body = s.body as Extract<Stmt, { kind: 'block' }>

    const source = iterationSource(s.iter)
    if (source.kind === 'binary' && source.op === '..') {
      const idx = this.fresh('i')
      const end = this.fresh('end')
      this.push('{')
      this.indent++
      this.push(`CsayInt ${idx} = ${this.expr(source.left).c};`)
      this.push(`CsayInt ${end} = ${this.expr(source.right).c};`)
      this.push(`for (; ${idx} < ${end}; ${idx}++) {`)
      this.indent++
      this.enter()
      this.push(`CsayInt ${cn} = ${idx}; /* ${s.name} */`)
      this.declareVar(s.name, '整数')
      for (const st of body.stmts) this.stmt(st)
      this.leave()
      this.indent--
      this.push('}')
      this.indent--
      this.push('}')
      return
    }

    if (source.kind === 'array') {
      if (!source.elems.length) return this.push('{}')
      const tmp = this.fresh('t')
      const values = source.elems.map(x => this.expr(x))
      const elemType = values[0].t
      const items = values.map(x => this.coerce(x, elemType))
      this.push('{')
      this.indent++
      this.enter()
      this.push(`${this.cType(elemType)} ${tmp}[${items.length}] = {${items.join(', ')}};`)
      const idx = this.fresh('i')
      this.push(`for (CsayInt ${idx} = 0; ${idx} < ${items.length}; ${idx}++) {`)
      this.indent++
      this.push(`${this.cType(elemType)} ${cn} = ${tmp}[${idx}]; /* ${s.name} */`)
      if (this.isArray(elemType)) this.push(`CsayInt ${cn}_len = csay_array_len(${cn});`)
      this.declareVar(s.name, elemType)
      for (const st of body.stmts) this.stmt(st)
      this.indent--
      this.push('}')
      this.leave()
      this.indent--
      this.push('}')
      return
    }

    const v = this.expr(s.iter)

    if (v.t === '文本') {
      const text = this.fresh('text'), pos = this.fresh('pos')
      this.push(`CsayStr ${text} = ${v.c};`)
      this.push(`for (CsayInt ${pos} = 0; ${pos} < ${text}.n;) {`)
      this.indent++
      this.enter()
      const type = s.elemType ? this.resolveType(s.elemType) : '文本'
      const value = this.coerce({ c: `csay_next_text(${text}, &${pos})`, t: '文本' }, type)
      this.push(`${this.cType(type)} ${cn} = ${value}; /* ${s.name} */`)
      this.declareVar(s.name, type)
      for (const st of body.stmts) this.stmt(st)
      this.leave()
      this.indent--
      this.push('}')
      return
    }

    if (this.isArray(v.t)) {
      const elemType = arrayElement(v.t)
      const idx = this.fresh('i')
      const snap = this.fresh('arr')
      this.push(`${this.cType(v.t)} ${snap} = ${v.c};`)
      this.push(`CsayInt ${snap}_len = csay_array_len(${snap});`)
      this.push(`for (CsayInt ${idx} = 0; ${idx} < ${snap}_len; ${idx}++)`)
      this.push('{')
      this.indent++
      this.enter()
      this.push(`${this.cType(elemType)} ${cn} = ${snap}[${idx}]; /* ${s.name} */`)
      if (this.isArray(elemType)) this.push(`CsayInt ${cn}_len = csay_array_len(${cn});`)
      this.declareVar(s.name, elemType)
      for (const st of body.stmts) this.stmt(st)
      this.leave()
      this.indent--
      this.push('}')
      return
    }

    if (v.t.startsWith('列表:')) {
      const elemType = v.t.slice(3)
      const idx = this.fresh('i')
      const snap = this.fresh('snap')
      this.push('{')
      this.indent++
      this.push(`CsayList* ${snap} = ${v.c};`)
      if (!freshList(s.iter)) this.push(`if (${snap} != NULL) ${snap} = csay_list_snapshot(${snap});`)
      this.push(`for (CsayInt ${idx} = 0; ${snap} != NULL && ${idx} < ${snap}->len; ${idx}++)`)
      this.push('{')
      this.indent++
      this.enter()
      this.push(`${this.cType(elemType)} ${cn} = ((${this.cType(elemType)}*)${snap}->data)[${idx}]; /* ${s.name} */`)
      if (this.isArray(elemType)) this.push(`CsayInt ${cn}_len = csay_array_len(${cn});`)
      this.declareVar(s.name, elemType)
      for (const st of body.stmts) this.stmt(st)
      this.leave()
      this.indent--
      this.push('}')
      this.indent--
      this.push('}')
      return
    }

    throw new Unsupported('遍历这个类型的值')
  }

  private switchStmt(s: Extract<Stmt, { kind: 'switch' }>): void {
    const subj = this.expr(s.subject)
    if (subj.t !== '文本' && !isIntegerType(subj.t) && !subj.t.startsWith('枚举:'))
      throw new Unsupported('选择 只支持整数、枚举或文本')
    const groups = selectionGroups(s.clauses)
    const guarded = subj.t === '文本' || groups.some(g => g.labels.some(label => !isLiteralCase(label)))
    const end = guarded ? this.fresh('sw_end') : undefined
    this.switchBreakStack.push({ label: end, loopDepth: this.loopDepth })
    if (guarded) {
      const id = this.fresh('sw')
      this.push('{')
      this.indent++
      this.push(`${this.cType(subj.t)} ${id} = ${subj.c};`)
      let fallback = end
      for (const [i, group] of groups.entries()) {
        if (group.fallback) fallback = `${id}_${i}`
        for (const label of group.labels) {
          const range = caseBounds(label)
          let cond: string
          if (range && label.kind === 'binary') {
            const unsigned = subj.t === '无符号长整数'
            const cast = unsigned ? '(uint64_t)' : ''
            const low = this.expr(label.left).c, high = this.expr(label.right).c
            cond = `(${cast}${id} >= ${cast}(${low}) && ${cast}${id} <= ${cast}(${high}))`
          } else {
            const part = this.expr(label)
            if (subj.t === '文本') cond = `csay_str_eq(${id}, ${part.c})`
            else if (subj.t === '无符号长整数' && part.t !== subj.t) cond = `csay_compare_unsigned(${id}, ${part.c}) == 0`
            else if (part.t === '无符号长整数' && part.t !== subj.t) cond = `csay_compare_unsigned(${part.c}, ${id}) == 0`
            else cond = `${id} == (${part.c})`
          }
          this.push(`if (${cond}) goto ${id}_${i};`)
        }
      }
      this.push(`goto ${fallback};`)
      for (const [i, group] of groups.entries()) {
        this.push(`${id}_${i}:`)
        this.caseBody(group.stmts)
        this.push(`goto ${end};`)
      }
      this.push(`${end}: ;`)
    } else {
      this.push(`switch (${subj.c}) {`)
      this.indent++
      for (const group of groups) {
        for (const label of group.labels) this.push(`case ${this.expr(label).c}:`)
        if (group.fallback) this.push('default:')
        this.caseBody(group.stmts)
        this.push('break;')
      }
    }
    this.indent--
    this.push('}')
    this.switchBreakStack.pop()
  }

  private caseBody(stmts: Stmt[]): void {
    this.push('{')
    this.indent++
    this.enter()
    for (const st of stmts) this.stmt(st)
    this.leave()
    this.indent--
    this.push('}')
  }

  private catchKind(t: TypeRef): number {
    if (t.kind !== 'named' || ERROR_KINDS[t.name] === undefined) {
      throw new Unsupported(`捕获类型「${t.kind === 'named' ? t.name : '数组'}」不是异常类型`)
    }
    return ERROR_KINDS[t.name]
  }

  private tryStmt(s: Extract<Stmt, { kind: 'try' }>): void {
    const fin = s.fin
    if (fin) {
      this.protectedBlock(
        () => s.catches.length ? this.tryStmt({ ...s, fin: null }) : this.stmt(s.body, false),
        () => this.stmt(fin, false),
      )
      return
    }
    const id = this.fresh('try')
    this.push('{')
    this.indent++
    this.push(`CsayTry ${id};`)
    this.push(`int ${id}_failed = 0;`)
    this.push(`int ${id}_handled = 0;`)
    this.push(`csay_try_init(&${id});`)
    this.push(`if (setjmp(${id}.buf) == 0) {`)
    this.indent++
    this.push(`csay_try_top = &${id};`)
    this.enterExit('handler', id)
    this.stmt(s.body, false)
    this.exits.pop()
    this.push(`csay_try_top = ${id}.prev;`)
    this.indent--
    this.push('} else {')
    this.indent++
    this.push(`${id}_failed = 1;`)
    this.push(`csay_try_top = ${id}.prev;`)
    const declaredCatches = new Set<string>()
    s.catches.forEach((c) => {
      if (declaredCatches.has(c.name)) return
      declaredCatches.add(c.name)
      this.push(`CsayError ${this.cname(c.name)} = ${id}.err; /* ${c.name} */`)
    })
    s.catches.forEach((c, i) => {
      const kind = this.catchKind(c.type)
      const cn = this.cname(c.name)
      this.enter()
      this.declareVar(c.name, '异常')
      const filter = c.filter === undefined || c.filter === null ? null : this.expr(c.filter).c
      this.leave()
      const typeCond = kind === 0 ? '1' : `${id}.err.kind == ${kind}`
      const cond = filter === null ? typeCond : `(${typeCond}) && (${filter})`
      this.push(`${i === 0 ? 'if' : 'else if'} (${cond}) {`)
      this.indent++
      this.push(`${id}_handled = 1;`)
      this.enter()
      this.declareVar(c.name, '异常')
      for (const st of (c.body as Extract<Stmt, { kind: 'block' }>).stmts) this.stmt(st)
      this.leave()
      this.indent--
      this.push('}')
    })
    this.indent--
    this.push('}')
    this.push(`if (${id}_failed && !${id}_handled) { csay_throw_error(${id}.err); }`)
    this.indent--
    this.push('}')
  }

  // ---------------- 顶层 ----------------

  generate(unit: CompilationUnit): { code: string } {
    try {
      unit = expandGenerics(unit)
    } catch (e) {
      throw new Unsupported(e instanceof Error ? e.message : String(e))
    }
    const classes = this.collect(unit)
    if (!this.debuggerMode && !this.debug) this.textLoops = planTextLoops(unit, true)

    const localInfos: { f: Extract<Stmt, { kind: 'localFunc' }>; sig: FuncInfo }[] = []
    for (const f of unit.stmts) {
      if (f.kind !== 'localFunc') continue
      const list = this.funcs.get(f.name) ?? []
      const index = list.length
      const sig: FuncInfo = {
        cn: index === 0 ? `f_${f.name}` : `f_${f.name}__${index + 1}`,
        ret: this.resolveType(f.ret),
        params: f.params.map((p) => this.resolveType(p.type)),
        defaults: f.params.map((p) => p.def),
        minArgs: minArgsOf(f.params),
        paramNames: f.params.map((p) => p.name),
        modes: f.params.map((p) => p.mode ?? null),
      }
      list.push(sig)
      this.funcs.set(f.name, list)
      localInfos.push({ f, sig })
    }

    const head = this.debuggerMode ? ['#define CSAY_DEBUGGER 1', RUNTIME_C] : [RUNTIME_C]

    // 顶层变量提升为文件级全局变量：函数体里也能访问。
    const globalDecls: string[] = []
    const globalRoots: { cn: string; t: string }[] = []
    const staticRoots: { cn: string; t: string }[] = []
    for (const s of unit.stmts) {
      if (s.kind !== 'var') continue
      const t = this.resolveType(s.type)
      const cn = this.cname(s.name)
      const cType = this.cType(t)
      this.declareVar(s.name, t)
      globalDecls.push(`static ${cType} ${cn}; /* ${s.name} */`)
      if (this.isArray(t)) globalDecls.push(`static CsayInt ${cn}_len;`)
      globalRoots.push({ cn, t: cType })
    }

    for (const info of this.types.values()) {
      if (info.kind !== 'enum') continue
      head.push(`typedef CsayInt ${info.cn};`)
      info.enumItems.forEach((it, i) => head.push(`#define ${it.cn} ${i}LL`))
      head.push('')
    }

    for (const info of this.types.values()) {
      if (info.kind !== 'class' && info.kind !== 'interface') continue
      head.push('typedef struct { CsayInt tag; } CsayClassHeader;')
      head.push('')
      break
    }

    for (const info of this.types.values()) {
      if (info.kind === 'interface') {
        head.push(`typedef struct ${info.cn}_VT ${info.cn}_VT;`,
          `typedef struct ${info.cn}_Ref { void* obj; ${info.cn}_VT* vt; } ${info.cn}_Ref;`)
      }
      else if (info.kind !== 'enum') head.push(`typedef struct ${info.cn} ${info.cn};`)
    }
    const delegatePosition = head.length

    // 泛型实例会追加在使用者之后。按值嵌入的结构和基类必须先有完整定义。
    const structs = new Map<TypeInfo, boolean>()
    const emitLayout = (info: TypeInfo): void => {
      if (info.kind === 'struct') {
        if (structs.get(info)) return
        if (structs.has(info)) throw new Unsupported(`结构「${info.name}」不能按值包含自身`)
        structs.set(info, false)
        for (const f of info.fields) {
          if (!f.isStatic && f.type.startsWith('结构:') && !this.isArray(f.type))
            emitLayout(this.types.get(f.type.slice(3))!)
        }
        structs.set(info, true)
      }
      head.push(`struct ${info.cn} {`)
      if (info.base !== null) {
        const b = this.types.get(info.base)
        if (b === undefined || b.kind === 'interface') head.push('    char _iface;')
        else head.push(`    ${b.cn} base;`)
      } else if (info.kind === 'class' || info.interfaceTables) {
        head.push('    CsayInt _tag;')
      }
      for (const f of info.fields) {
        if (!f.isStatic) head.push(`    ${this.cType(f.type)} ${f.cn}; /* ${f.name} */`)
      }
      if (info.fields.every((f) => f.isStatic) && info.base === null && info.kind === 'struct') head.push('    char _empty;')
      head.push('};', '')
    }
    for (const info of this.types.values()) if (info.kind === 'struct') emitLayout(info)
    for (const info of classes) emitLayout(info)

    for (const info of this.types.values()) {
      const helper = this.keepClassHelper(info.name)
      if (helper !== null) head.push(helper, '')
    }

    for (const info of this.types.values()) {
      if (info.kind === 'interface' || info.kind === 'enum') continue
      for (const f of info.fields) {
        if (f.isStatic) {
          const cn = this.staticFieldCName(info.name, f)
          const cType = this.cType(f.type)
          head.push(`static ${cType} ${cn};`)
          staticRoots.push({ cn, t: cType })
        }
      }
    }
    if (staticRoots.length > 0) head.push('')

    // 接口：一份虚表结构 + 一份「对象指针 + 虚表指针」的引用结构
    for (const info of this.types.values()) {
      if (info.kind !== 'interface') continue
      head.push(`struct ${info.cn}_VT {`)
      const firstSlot = head.length
      info.ifaceMethods.forEach((m, i) => {
        const ps = ['void*', ...this.methodParamTypes(m)].join(', ')
        head.push(`    ${this.cType(m.ret)} (*m${i})(${ps});`)
      })
      let slot = info.ifaceMethods.length
      for (const p of info.ifaceProps) {
        if (p.hasGet) head.push(`    ${this.cType(p.type)} (*m${slot++})(void*);`)
        if (p.hasSet) head.push(`    void (*m${slot++})(void*, ${this.cType(p.type)});`)
      }
      if (head.length === firstSlot) head.push('    char _empty;')
      head.push('};')
      head.push('')
    }

    for (const { sig } of localInfos) {
      const ps = sig.params.flatMap((p, i) => this.paramTypes(p, sig.modes[i]))
      head.push(`static ${this.cType(sig.ret)} ${sig.cn}(${ps.length > 0 ? ps.join(', ') : 'void'});`)
    }
    for (const info of this.types.values()) {
      if (info.kind === 'interface' || info.kind === 'enum') continue
      for (const c of info.ctors) {
        const ps = this.ctorParamTypes(c)
        head.push(`static void ${c.initCn}(${[`${info.cn}* self`, ...ps].join(', ')});`)
        if (info.kind === 'class') {
          head.push(`static ${info.cn}* ${c.cn}(${ps.length > 0 ? ps.join(', ') : 'void'});`)
        } else {
          head.push(`static ${info.cn} ${c.cn}(${ps.length > 0 ? ps.join(', ') : 'void'});`)
        }
      }
      for (const m of info.methods) {
        if (m.raw.body === null) continue
        const ps = m.params.flatMap((p, i) => this.paramTypes(p, m.modes[i]))
        const self = m.isStatic ? [] : [`${info.cn}* self`]
        head.push(`static ${this.cType(m.ret)} ${m.cn}(${[...self, ...ps].join(', ')});`)
      }
      for (const p of info.props) {
        const self = p.isStatic ? [] : [`${info.cn}* self`]
        if (p.getCn !== null) head.push(`static ${this.cType(p.type)} ${p.getCn}(${self.join(', ')});`)
        if (p.setCn !== null) head.push(`static void ${p.setCn}(${[...self, `${this.cType(p.type)} _value`].join(', ')});`)
      }
    }

    const virtualMethods = new Map<string, { sig: MethodInfo; targets: { owner: TypeInfo; method: MethodInfo }[] }>()
    for (const owner of classes) {
      for (const method of owner.methods) {
        if (!method.dispatch) continue
        let group = virtualMethods.get(method.dispatch)
        if (!group) virtualMethods.set(method.dispatch, group = { sig: method, targets: [] })
        if (method.raw.body !== null) group.targets.push({ owner, method })
      }
    }
    for (const [name, { sig }] of virtualMethods) {
      const ps = ['void* self', ...this.methodParamTypes(sig).map((p, i) => `${p} a${i}`)]
      head.push(`static ${this.cType(sig.ret)} ${name}(${ps.join(', ')});`)
    }

    head.push('')

    if (globalDecls.length > 0) {
      for (const line of globalDecls) head.push(line)
      head.push('')
    }

    // 接口实现：每个「类 × 接口」生成一组跳板函数和一份静态虚表。
    // 跳板把 void* 转回具体类指针，再调用真实方法；虚表实例的地址在
    // 「类对象 → 接口引用」转换时被写进引用结构。
    for (const info of this.types.values()) {
      if (info.kind !== 'class' && info.kind !== 'struct') continue
      for (const ifaceName of info.impls) {
        const iface = this.types.get(ifaceName)
        if (iface === undefined) continue
        const entries: string[] = []
        let slot = 0

        for (const m of iface.ifaceMethods) {
          const r = this.findMethodBySignature(info.name, m)
          if (r === null) {
            throw new Unsupported(`类「${info.name}」没有实现接口「${ifaceName}」的方法「${m.name}」`)
          }
          const fn = `Csay_${info.name}_impl_${ifaceName}_m${slot}`
          const types = this.methodParamTypes(m)
          const ps = ['void* s', ...types.map((p, k) => `${p} a${k}`)]
          const args = [`((Csay_${r.owner}*)s)`, ...types.map((_, k) => `a${k}`)]
          head.push(`static ${this.cType(m.ret)} ${fn}(${ps.join(', ')}) {`)
          const fnName = r.method.dispatch ?? r.method.cn
          head.push(`    ${m.ret === '无' ? '' : 'return '}${fnName}(${args.join(', ')});`)
          head.push('}')
          entries.push(fn)
          slot++
        }

        for (const p of iface.ifaceProps) {
          const found = this.findPropWithOwner(info.name, p.name)
          if (found === null) {
            throw new Unsupported(`类「${info.name}」没有实现接口属性「${p.name}」`)
          }
          if (p.hasGet) {
            if (found.prop.getCn === null) throw new Unsupported(`属性「${p.name}」缺少 取 访问器`)
            const fn = `Csay_${info.name}_impl_${ifaceName}_m${slot}`
            head.push(`static ${this.cType(p.type)} ${fn}(void* s) {`)
            head.push(`    return ${found.prop.getCn}((Csay_${found.owner}*)s);`)
            head.push('}')
            entries.push(fn)
            slot++
          }
          if (p.hasSet) {
            if (found.prop.setCn === null) throw new Unsupported(`属性「${p.name}」缺少 写 访问器`)
            const fn = `Csay_${info.name}_impl_${ifaceName}_m${slot}`
            head.push(`static void ${fn}(void* s, ${this.cType(p.type)} v) {`)
            head.push(`    ${found.prop.setCn}((Csay_${found.owner}*)s, v);`)
            head.push('}')
            entries.push(fn)
            slot++
          }
        }

        if (entries.length === 0) entries.push('0')
        head.push(`static ${iface.cn}_VT Csay_${info.name}_impl_${ifaceName}_VT = { ${entries.join(', ')} };`)
        head.push('')
      }
    }
    head.push('')

    const firstBodyLine = head.length
    // 函数体接着写入同一份输出，最后只拼接一次源码。
    const bodies = head

    for (const { f, sig } of localInfos) {
      const ps = this.paramDecls(f.params, sig.params)
      const result = f.modifiers?.includes('异步')
        ? this.asyncWrapper(bodies, sig.cn, sig.ret, f.params, sig.params, ps)
        : sig.ret
      if (result === sig.ret) bodies.push(`static ${this.cType(sig.ret)} ${sig.cn}(${ps.length > 0 ? ps.join(', ') : 'void'}) {`)
      this.emitBody(bodies, f.params, sig.params, (f.body as Extract<Stmt, { kind: 'block' }>).stmts, null, result, f.sourceName ?? f.name)
      bodies.push('}')
      bodies.push('')
    }

    for (const info of this.types.values()) {
      if (info.kind === 'interface' || info.kind === 'enum') continue
      const selfT = `${info.kind === 'class' ? '类' : '结构'}:${info.name}`

      for (const c of info.ctors) {
        const node = c.raw
        const params = node.params as Param[]
        const ps = params.map((p, i) => {
          const isRef = c.modes[i] === 'ref' || c.modes[i] === 'out'
          return `${isRef ? this.cType(c.params[i]) + '*' : this.cType(c.params[i])} ${isRef ? p.name : this.cname(p.name)} /* ${p.name} */`
        })
        bodies.push(`static void ${c.initCn}(${[`${info.cn}* self`, ...ps].join(', ')}) {`)
        const saved = this.out
        this.out = bodies
        this.indent = 1
        this.selfType = selfT
        this.inCtor = true
        const savedDbgName = this.debuggerName
        this.debuggerName = info.name
        if (this.debuggerMode) this.debuggerEnter(info.name)
        const savedRefs = this.refNames
        this.refNames = new Map(savedRefs)
        this.enter()
        if (this.debuggerMode) this.declareVar('自', selfT)
        params.forEach((p, i) => {
          if (c.modes[i] === 'ref' || c.modes[i] === 'out') this.refNames.set(p.name, `(*${p.name})`)
          this.declareVar(p.name, c.params[i])
        })
        params.forEach((p, i) => {
          if (this.isArray(c.params[i])) this.push(`CsayInt ${this.cname(p.name)}_len = csay_array_len(${this.cname(p.name)});`)
        })
        if (info.base !== null) {
          const baseInfo = this.types.get(info.base)!
          const baseArgs = node.baseArgs ?? []
          if (baseInfo.ctors.length > 0) {
            const { ctor: baseCtor, call } = this.constructorCall(baseInfo, baseArgs, node.baseOverload)
            const selfPtr = baseInfo.kind === 'class' ? `((Csay_${info.base}*)self)` : '(&self->base)'
            this.push(this.invoke(baseCtor.initCn, call, selfPtr) + ';')
          }
        }
        for (const f of info.fields) {
          if (f.isStatic) continue
          if (f.init !== null) {
            const v = this.expr(f.init)
            this.push(`self->${f.cn} = ${this.coerce(v, f.type)};`)
          } else {
            this.push(`self->${f.cn} = ${this.defaultOf(f.type)};`)
          }
        }
        for (const st of (node.body as Extract<Stmt, { kind: 'block' }>).stmts) this.stmt(st)
        this.leave()
        this.refNames = savedRefs
        if (this.debuggerMode) this.push('csay_dbg_leave();')
        this.debuggerName = savedDbgName
        this.inCtor = false
        this.selfType = null
        bodies.push('}')
        bodies.push('')
        this.out = saved
        this.indent = 0

        if (info.kind === 'class') {
          const ptrs = c.params.map((_p, i) => `p${i}`)
          const decl = c.params.length > 0
            ? this.ctorParamTypes(c).map((p, i) => `${p} ${ptrs[i]}`).join(', ')
            : 'void'
          bodies.push(`static ${info.cn}* ${c.cn}(${decl}) {`)
          bodies.push(`    ${info.cn}* self = (${info.cn}*)csay_alloc((int64_t)sizeof(${info.cn}));`)
          bodies.push(`    self->${info.tagPath} = ${info.tag}LL;`)
          bodies.push(`    ${c.initCn}(${['self', ...ptrs].join(', ')});`)
          bodies.push('    return self;')
          bodies.push('}')
          bodies.push('')
        } else {
          const ptrs = c.params.map((_p, i) => `p${i}`)
          const decl = c.params.length > 0
            ? this.ctorParamTypes(c).map((p, i) => `${p} ${ptrs[i]}`).join(', ')
            : 'void'
          bodies.push(`static ${info.cn} ${c.cn}(${decl}) {`)
          bodies.push(`    ${info.cn} self;`)
          bodies.push(`    ${c.initCn}(${['&self', ...ptrs].join(', ')});`)
          bodies.push('    return self;')
          bodies.push('}')
          bodies.push('')
        }
      }

      for (const m of info.methods) {
        if (m.raw.body === null) continue
        const node = m.raw
        const params = node.params as Param[]
        const ps = this.paramDecls(params, m.params)
        const selfParam = m.isStatic ? [] : [`${info.cn}* self`]
        const result = node.modifiers.includes('异步')
          ? this.asyncWrapper(bodies, m.cn, m.ret, params, m.params, [...selfParam, ...ps], m.isStatic ? undefined : selfT)
          : m.ret
        if (result === m.ret) bodies.push(`static ${this.cType(m.ret)} ${m.cn}(${[...selfParam, ...ps].join(', ')}) {`)
        const saved = this.out
        const savedRet = this.currentRet
        const savedExits = this.exits
        const savedSwitches = this.switchBreakStack
        const savedLoop = this.loopDepth
        const savedDbgName = this.debuggerName
        this.debuggerName = m.cn
        this.out = bodies
        this.indent = 1
        this.selfType = selfT
        this.currentRet = result
        this.exits = []
        this.switchBreakStack = []
        this.loopDepth = 0
        this.enter()
        if (this.debuggerMode) this.debuggerEnter(info.name + '.' + node.name)
        const savedRefs = this.refNames
        this.refNames = new Map(savedRefs)
        if (!m.isStatic) this.declareVar('自', selfT)
        params.forEach((p, i) => {
          this.declareParam(p, m.params[i])
          if (p.mode === 'ref' || p.mode === 'out') this.refNames.set(p.name, `(*${p.name})`)
        })
        for (const st of (node.body as Extract<Stmt, { kind: 'block' }>).stmts) this.stmt(st)
        if (this.debuggerMode) this.push('csay_dbg_leave();')
        this.refNames = savedRefs
        this.leave()
        this.selfType = null
        this.currentRet = savedRet
        this.exits = savedExits
        this.switchBreakStack = savedSwitches
        this.loopDepth = savedLoop
        this.debuggerName = savedDbgName
        bodies.push('}')
        bodies.push('')
        this.out = saved
        this.indent = 0
      }

      for (const p of info.props) {
        const node = p.raw
        this.selfType = p.isStatic ? null : selfT
        const selfParam = p.isStatic ? [] : [`${info.cn}* self`]
        for (const a of node.accessors as Accessor[]) {
          if (a.kind === 'get' && p.getCn !== null) {
            bodies.push(`static ${this.cType(p.type)} ${p.getCn}(${selfParam.join(', ')}) {`)
            this.emitBody(bodies, [], [], (a.body as Extract<Stmt, { kind: 'block' }>).stmts, null, p.type, info.name + '.' + p.name + '.取')
            bodies.push('}')
            bodies.push('')
          }
          if (a.kind === 'set' && p.setCn !== null) {
            bodies.push(`static void ${p.setCn}(${[...selfParam, `${this.cType(p.type)} _value`].join(', ')}) {`)
            this.emitBody(bodies, [], [], (a.body as Extract<Stmt, { kind: 'block' }>).stmts, p.type, '无', info.name + '.' + p.name + '.写')
            bodies.push('}')
            bodies.push('')
          }
        }
        this.selfType = null
      }
    }

    for (const { sig, targets } of virtualMethods.values()) this.emitDispatch(bodies, targets, sig)

    let hasReturn = false
    for (const s of unit.stmts) if (s.kind === 'return') hasReturn = true

    const staticInitTypes = [...this.types.values()].filter((info) =>
      info.kind !== 'interface' && info.kind !== 'enum' && info.fields.some((f) => f.isStatic && f.init !== null))
    this.emitStaticInitializers(bodies)
    bodies.push('int main(int argc, char** argv) {')
    bodies.push('    csay_gc_init(&argc);')
    for (const r of [...globalRoots, ...staticRoots]) {
      bodies.push(`    csay_gc_add_root(&${r.cn}, (int64_t)sizeof(${r.cn}));`)
    }
    bodies.push('    csay_win_init();')
    if (this.debuggerMode) bodies.push('    csay_dbg_init();')
    // 用 atexit 保证任何退出路径（顶层 返回、异常、正常结束）都会走收尾
    bodies.push('    atexit(csay_win_finish);')
    bodies.push('    g_csay_argc = argc; g_csay_argv = argv;')
    for (const info of staticInitTypes) bodies.push(`    ${info.cn}_static_init();`)
    const saved = this.out
    this.out = bodies
    this.indent = 1
    this.selfType = null
    this.enter()
    for (const s of unit.stmts) {
      if (s.kind === 'localFunc') continue
      if (s.kind === 'var') {
        if (this.debuggerMode) this.debuggerAt(s.line, s.sourceFile ?? this.file)
        this.initGlobal(s)
        if (this.debuggerMode) this.push('csay_dbg_clear();')
        continue
      }
      this.stmt(s)
    }
    this.leave()
    if (!hasReturn) bodies.push('    return 0;')
    bodies.push('}')
    this.out = saved
    this.indent = 0

    const mapEntries: string[] = []
    for (const { cn, key, value } of this.mapEntryTypes.values()) {
      mapEntries.push(
        `typedef struct { ${this.cType(key)} key; ${this.cType(value)} val; } ${cn};`,
        `static CsayList* ${cn}_list(CsayMap* map) {`,
        `    CsayList* list = csay_list_new_with_capacity(sizeof(${cn}), map->len);`,
        '    for (int64_t i = 0; i < map->cap; i++) {',
        '        if (!map->used[i]) continue;',
        `        ${cn} entry = {0};`,
        '        memcpy(&entry.key, map->keys + i * map->keySize, map->keySize);',
        '        memcpy(&entry.val, map->vals + i * map->valSize, map->valSize);',
        '        csay_list_add(list, &entry);',
        '    }',
        '    return list;',
        '}',
      )
    }
    const delegates = this.delegateOrder.map((d) => `typedef struct ${d.cn} ${d.cn};`)
    for (const d of this.delegateOrder) {
      const ps = ['void*', ...d.params.flatMap((p) => this.paramTypes(p))].join(', ')
      delegates.push(`struct ${d.cn} {`, '    void* env;', `    ${this.cType(d.ret)} (*fn)(${ps});`, '};', '')
    }
    // 这些声明在生成表达式时才收集，最后补到使用它们的代码之前。
    const containers = Array.from(this.containerTypes, ([type, id]) => {
      const desc = this.jsonDesc(type, this.boxedTypes)
      return `static const CsayContainerType ${id} = { ${desc ? JSON.stringify(desc) : 'NULL'} };`
    })
    // 同一对象通过基类或子接口转入另一接口时，按运行时类型选择虚表。实参只求值一次。
    const casts: string[] = []
    for (const name of this.interfaceCasts) {
      const ref = this.refType('接口:' + name)
      casts.push(`static ${ref} Csay_as_${name}(void* obj) {`, `    ${ref} result = { obj, NULL };`,
        '    if (!obj) return result;', '    switch (((CsayClassHeader*)obj)->tag) {')
      for (const cls of this.types.values()) {
        const table = cls.interfaceTables?.get(name)
        if (table) casts.push(`        case ${cls.kind === 'struct' ? -cls.tag : cls.tag}LL: result.vt = &${table}; break;`)
      }
      casts.push('        default: csay_any_mismatch();', '    }', '    return result;', '}')
    }
    insertLines(bodies, firstBodyLine, mapEntries, containers, casts, this.jsonFields(), this.debugHelpers, this.lambdaProtos, this.lambdaBodies)
    insertLines(bodies, delegatePosition, delegates)
    if (this.needsAsync) {
      const at = this.debuggerMode ? 1 : 0
      bodies[at] = '#define CSAY_ASYNC 1\n' + bodies[at] + RUNTIME_ASYNC_C
    }
    bodies.push('')
    return { code: bodies.join('\n') }
  }

  // 把参数复制到任务存储。类保留对象引用，结构复制值，避免保留调用者的栈地址。
  private asyncWrapper(out: string[], cn: string, task: CType, params: Param[], types: CType[], declarations: string[], self?: CType): CType {
    if (params.some(p => p.mode)) throw new Unsupported('异步函数不能带引用或输出参数')
    const ret = task.slice(3, -1)
    const name = this.fresh('csay_async')
    const signature = declarations.join(', ') || 'void'
    const fields: string[] = []
    const initial: string[] = []
    const args: string[] = []
    const capture = (type: string, value: string, address = false) => {
      const field = 'p' + fields.length
      fields.push(`    ${type} ${field};`)
      initial.push(`    data->${field} = ${value};`)
      args.push((address ? '&' : '') + 'data->' + field)
    }
    if (self) capture(this.cType(self), self.startsWith('结构:') ? '*self' : 'self', self.startsWith('结构:'))
    params.forEach((p, i) => {
      capture(this.cType(types[i]), this.cname(p.name))
      if (this.isArray(types[i])) capture('CsayInt', this.cname(p.name) + '_len')
    })
    if (ret !== '无') fields.push(`    ${this.cType(ret)} result;`)
    const captured = !args.length ? '0' : (ret === '无' ? `sizeof(${name})` : `offsetof(${name}, result)`) + ' - sizeof(CsayTask)'
    const body = `static ${this.cType(ret)} ${name}_body(${signature})`
    out.push(`${body};`, 'typedef struct {', '    CsayTask task;', ...fields, `} ${name};`,
      `static void ${name}_run(void* ptr) {`, `    ${name}* data = (${name}*)ptr;`,
      `    ${ret === '无' ? '' : 'data->result = '}${name}_body(${args.join(', ')});`,
      '}',
      `static CsayTask* ${cn}(${signature}) {`, `    ${name}* data = (${name}*)csay_task_alloc(sizeof(${name}));`,
      ...initial, `    return csay_start(${name}_run, &data->task, ${ret === '无' ? 'NULL' : '&data->result'}, ${captured});`, '}',
      `${body} {`)
    return ret
  }

  /** 直接写出函数体，保持参数作用域和可选的属性值上下文。 */
  private emitBody(
    out: string[], params: Param[], paramTypes: CType[], stmts: Stmt[],
    valueType: CType | null, retType: CType | null = null, dbgName: string | null = null,
  ): void {
    const savedDbgName = this.debuggerName
    this.debuggerName = dbgName
    const saved = this.out
    const savedIndent = this.indent
    const savedRet = this.currentRet
    const savedExits = this.exits
    const savedSwitches = this.switchBreakStack
    const savedLoop = this.loopDepth
    this.out = out
    this.indent = 1
    this.currentRet = retType
    this.exits = []
    this.switchBreakStack = []
    this.loopDepth = 0
    this.enter()
    if (this.debuggerMode && dbgName !== null) this.debuggerEnter(dbgName)
    if (this.debuggerMode && this.selfType) this.declareVar('自', this.selfType)
    const savedRefs = this.refNames
    this.refNames = new Map(savedRefs)
    params.forEach((p, i) => {
      if (p.mode === 'ref' || p.mode === 'out') this.refNames.set(p.name, `(*${p.name})`)
      this.declareParam(p, paramTypes[i])
    })
    if (valueType !== null) {
      this.declareVar('__value__', valueType)
      this.refNames.set('__value__', '_value')
    }
    for (const st of stmts) this.stmt(st)
    if (this.debuggerMode && dbgName !== null) this.push('csay_dbg_leave();')
    this.leave()
    this.refNames = savedRefs
    this.out = saved
    this.indent = savedIndent
    this.currentRet = savedRet
    this.exits = savedExits
    this.switchBreakStack = savedSwitches
    this.loopDepth = savedLoop
    this.debuggerName = savedDbgName
  }
}

export function generate(unit: CompilationUnit, file: string, debug = false, debuggerMode = false): { code: string } {
  return new CodeGen(file, debug, debuggerMode).generate(unit)
}
