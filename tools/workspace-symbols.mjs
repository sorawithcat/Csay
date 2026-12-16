import { lstatSync, watch } from 'node:fs'
import { isAbsolute, relative, resolve, sep } from 'node:path'
import { setImmediate as yieldToEditor } from 'node:timers/promises'
import { isPinyinQuery, spellingLiteral } from '../src/name-match.js'
import { mixedPinyinSuffix, pinyinForms } from '../src/pinyin.js'
import lexical from '../src/lexical-rules.cjs'
import { cachedSource, collectFiles, documentSymbols, findReferences, invalidateSource, prefetchLayer, readLayer, skipSymbolEntry } from './符号索引.mjs'

const key = file => process.platform === 'win32' ? file.toLowerCase() : file
const workspaces = new Map()
const labels = {
  namespace: '命名空间', class: '类', struct: '结构', interface: '接口', enum: '枚举',
  enumItem: '枚举成员', delegate: '委托', method: '方法', function: '函数', property: '属性',
  field: '字段', variable: '变量',
}

export function inside(root, file) {
  const path = relative(root, file)
  return path !== '..' && !path.startsWith('..' + sep) && !isAbsolute(path)
}

function invalidate(index, file, membershipChanged) {
  const entry = file && index.files.get(key(file))
  if (entry) {
    entry.symbols = undefined
    if (entry.file !== file) invalidateSource(entry.file)
    if (membershipChanged) {
      if (entry.file !== file) index.refresh = true
      else index.replaced.add(file)
    }
    if (index.candidates.size) index.changed.add(entry)
    entry.dirty = true
    entry.loading = undefined
  } else index.refresh = true
}

export function invalidateSymbols(file, membershipChanged = false) {
  invalidateSource(file)
  for (const index of workspaces.values()) {
    if (!inside(index.root, file) || relative(index.root, file).split(sep).some(skipSymbolEntry)) continue
    invalidate(index, file, membershipChanged)
  }
}

export function closeSymbolWorkspace(root) {
  const id = key(root)
  workspaces.get(id)?.watcher?.close()
  workspaces.delete(id)
}

function workspace(root) {
  const id = key(root)
  let index = workspaces.get(id)
  if (!index) {
    if (workspaces.size >= 4) {
      const oldest = workspaces.keys().next().value
      closeSymbolWorkspace(oldest)
    }
    index = { root, files: new Map(), candidates: new Map(), changed: new Set(), replaced: new Set(), refresh: true }
    try {
      index.watcher = watch(root, { recursive: true, persistent: false }, (event, path) => {
        if (!path) {
          closeSymbolWorkspace(root)
          return
        }
        if (path.split(sep).some(skipSymbolEntry)) return
        if (/\.csay$/i.test(path)) {
          const file = resolve(root, path)
          invalidateSource(file)
          invalidate(index, file, event === 'rename')
        } else if (event === 'rename') index.until = 0
      })
      index.watcher.on('error', () => {
        index.watcher?.close()
        index.watcher = undefined
      })
    } catch { /* 文件系统不支持监听时，每次查询重新核对。 */ }
  }
  workspaces.delete(id)
  workspaces.set(id, index)
  const verify = !index.watcher || performance.now() >= (index.until ?? 0)
  // 原子保存会产生删除和新增通知。查询时原路径仍是普通文件就只更新该文件。
  if (!verify && !index.refresh) for (const file of index.replaced) {
    if (!lstatSync(file, { throwIfNoEntry: false })?.isFile()) {
      index.refresh = true
      break
    }
  }
  index.replaced.clear()
  if (verify || index.refresh) {
    const paths = []
    collectFiles(root, paths)
    const files = new Map()
    let reset = verify || paths.length !== index.files.size
    for (const file of paths) {
      const id = key(file)
      const old = index.files.get(id)
      const item = old?.file === file ? old : { file, dirty: true }
      if (verify) {
        item.dirty = true
        item.loading = undefined
      }
      if (item.order !== files.size) reset = true
      item.order = files.size
      files.set(id, item)
    }
    index.files = files
    if (reset) {
      index.candidates.clear()
      index.changed.clear()
    }
    index.refresh = false
    if (verify) index.until = performance.now() + 15000
  }
  return index
}

function prefetch(item) {
  if (item.loading) return item.loading
  const job = prefetchLayer(item.file).then(layer => {
    // 文件通知和同步查询都能使正在预读的结果过期。
    if (layer && item.loading === job) remember(item, layer)
  }).finally(() => {
    if (item.loading === job) item.loading = undefined
  })
  return item.loading = job
}

function read(item, strict) {
  item.loading = undefined
  return remember(item, readLayer(item.file, strict))
}

function remember(item, layer) {
  if (item.stamp !== layer?.stamp) item.symbols = undefined
  item.stamp = layer?.stamp
  item.dirty = !layer
  return layer
}

function candidateText(item) {
  const layer = !item.dirty && cachedSource(item.file, item.stamp)
  return (layer || read(item, true))?.text
}

// 源码可能已从缓存淘汰，仍可保留各名字的候选路径。普通内容变化只更新对应文件。
function refreshCandidates(index) {
  for (const item of index.changed) {
    const text = candidateText(item)
    for (const [name, matches] of index.candidates) {
      let lo = 0, hi = matches.length
      while (lo < hi) {
        const mid = (lo + hi) >>> 1
        if (matches[mid].order < item.order) lo = mid + 1
        else hi = mid
      }
      if (text?.includes(name)) {
        if (matches[lo] !== item) matches.splice(lo, 0, item)
        if (matches.length > 2048) index.candidates.delete(name)
      } else if (matches[lo] === item) matches.splice(lo, 1)
    }
  }
  index.changed.clear()
}

// 写入前的改名始终重新枚举、读取并检查冲突。
export function workspaceReferences(entry, source, line, col, root, options) {
  let index
  return findReferences(entry, source, line, col, root, {
    ...options,
    candidates(name) {
      if (!index) {
        index = workspace(root)
        refreshCandidates(index)
      }
      const cached = index.candidates.get(name)
      if (cached) return cached.map(item => item.file)
      const files = [], missing = []
      // 先查完仍驻留的源码，再读取淘汰项，避免按目录顺序反复挤掉下一份源码。
      for (const item of index.files.values()) {
        const cached = !item.dirty && cachedSource(item.file, item.stamp)
        if (!cached) missing.push(item)
        else if (cached.text.includes(name)) files.push(item)
      }
      for (const item of missing) if (read(item, true)?.text.includes(name)) files.push(item)
      if (missing.length && missing.length < index.files.size) files.sort((a, b) => a.order - b.order)
      if (files.length <= 2048) {
        if (index.candidates.size >= 64) index.candidates.delete(index.candidates.keys().next().value)
        index.candidates.set(name, files)
      }
      return files.map(item => item.file)
    },
  })
}

// 对尚未建索引的文件只做排除。注释和调用可以让文件入选，最终只收录解析器确认的声明。
const identifiers = new RegExp(lexical.identifier, 'gu')
const spellingPrefixes = new WeakMap()
function mayMatchSpelling(layer, word, maxRank) {
  let prefixes = spellingPrefixes.get(layer)
  const latin = prefixes?.latin ?? /[a-zA-Z]/.test(layer.text)
  if (latin && layer.text.toLowerCase().includes(word)) return true
  if (maxRank < 3) return false
  // 以汉字开始或第二个字符是汉字时，前两位可能横跨拼音和原字。
  if (maxRank >= 5 && /\p{Script=Han}/u.test(word.slice(0, 2))) return true
  if (!prefixes) {
    const full = new Set(), initials = new Set(), heads = new Set()
    identifiers.lastIndex = 0
    let token
    while ((token = identifiers.exec(layer.text))) {
      // 前两位可能受后一字的多音字读法影响，保留第三字作上下文。
      const head = token[0].slice(0, 3).toLowerCase()
      if (heads.has(head)) continue
      heads.add(head)
      const forms = pinyinForms(head)
      // 前缀全是拉丁字母时，后面仍可能跟着汉字，例如 API订单。
      full.add((forms?.full ?? head).slice(0, 2))
      initials.add((forms?.initials ?? head).slice(0, 2))
    }
    prefixes = { latin, full, initials }
    spellingPrefixes.set(layer, prefixes)
  }
  const prefix = word.slice(0, 2)
  const has = set => {
    if (prefix.length === 2) return set.has(prefix)
    for (const letters of set) if (letters.startsWith(prefix)) return true
    return false
  }
  return has(prefixes.full) || (maxRank >= 4 && has(prefixes.initials))
}

const spelling = new WeakMap()
function score(symbol, word, romanized, maxRank) {
  const name = symbol.name.toLowerCase()
  if (name === word) return 0
  if (name.startsWith(word)) return 1
  if (name.includes(word)) return 2
  if (romanized && maxRank >= 3) {
    if (!spelling.has(symbol)) spelling.set(symbol, pinyinForms(name))
    const forms = spelling.get(symbol)
    if (forms?.full.startsWith(word)) return 3
    if (maxRank >= 4 && forms?.initials.startsWith(word)) return 4
    if (maxRank >= 5 && forms && mixedPinyinSuffix(word, name, forms) !== null) return 5
  }
  return -1
}

export async function searchSymbols({ roots = [], buffers = [], file, query = '', limit = 200, cancelled }) {
  const word = query.trim().toLowerCase()
  const romanized = isPinyinQuery(word)
  // 中文片段和数字不会被大小写折叠或拼音转写改变，先排除不可能命中的文件。
  const literal = spellingLiteral(word)
  const buckets = [[], [], [], [], [], []]
  // 更靠前的结果已经填满列表时，后续文件只可能通过更高的匹配级别入选。
  const counts = buckets.map(() => 0)
  let maxRank = buckets.length - 1
  const seen = new Set()
  function add(items) {
    for (const symbol of items) {
      if (maxRank < 0) break
      if (literal && !symbol.name.includes(literal)) continue
      const rank = word ? score(symbol, word, romanized, maxRank) : 0
      if (rank < 0 || rank > maxRank) continue
      buckets[rank].push(symbol)
      for (let i = rank; i <= maxRank; i++) {
        if (++counts[i] === limit) { maxRank = i - 1; break }
      }
    }
  }
  // 未保存文本只属于本次请求，不污染其他窗口的磁盘索引。
  for (const [path, text] of buffers) {
    if (!/\.csay$/i.test(path) || typeof text !== 'string') continue
    if (file ? key(file) !== key(path) : !roots.some(root => inside(root, path))) continue
    seen.add(key(path))
    add(documentSymbols(path, text))
  }
  if (file && !seen.size) add(documentSymbols(file, readLayer(file, true)?.text ?? ''))
  let nextYield = performance.now() + 6
  if (!file) for (const root of roots) {
    const entries = [...workspace(root).files]
    const batchSize = 64
    for (let i = 0; i < entries.length; i++) {
      if (i % batchSize === 0) {
        const batch = []
        for (let j = i; j < Math.min(i + batchSize, entries.length); j++) {
          const [id, item] = entries[j]
          if (item.dirty && !seen.has(id)) batch.push(prefetch(item))
        }
        if (batch.length) await Promise.allSettled(batch)
        if (cancelled?.()) return []
      }
      const [id, item] = entries[i]
      if (seen.has(id)) continue
      if (roots.length > 1) seen.add(id)
      let layer = item.dirty ? read(item, false) : cachedSource(item.file, item.stamp)
      if (!item.dirty && (!literal || !layer || layer.text.includes(literal))) {
        if (!item.symbols) {
          layer ??= read(item, false)
          if (layer && (!romanized || mayMatchSpelling(layer, word, maxRank)))
            item.symbols = documentSymbols(item.file, layer.text)
        }
        if (item.symbols) add(item.symbols)
      }
      if (buckets[0].length >= limit) break
      if (performance.now() >= nextYield) {
        await yieldToEditor()
        if (cancelled?.()) return []
        nextYield = performance.now() + 6
      }
    }
  }
  return buckets.flat().slice(0, limit).map(item => ({ ...item, label: labels[item.kind] }))
}
