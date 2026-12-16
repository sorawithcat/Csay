// Adjacent transpositions count as one typing error, alongside insertions, deletions and substitutions.
const maxSpellingLength = 64
const surrogatePair = /[\uD800-\uDBFF][\uDC00-\uDFFF]/

function codePoints(s) {
  const points = new Array(s.length)
  let count = 0
  for (let i = 0; i < s.length; i++) {
    const code = s.codePointAt(i)
    points[count++] = code
    if (code > 0xffff) i++
  }
  if (count < points.length) points.length = count
  return points
}

// 大候选表随声明一起失效，避免每次按键重复转换大小写和拆分扩展汉字。
const preparedNames = new WeakMap()
function prepareName(candidate, entry) {
  const saved = preparedNames.get(entry)
  if (saved?.raw === candidate) return saved
  const lower = candidate.toLowerCase()
  const value = { raw: candidate, lower, points: codePoints(lower) }
  preparedNames.set(entry, value)
  return value
}

// 剩余后缀长度最多相差一。长度不同只能增删，等长时可以替换或交换相邻字符。
function oneEdit(a, b, i, j) {
  const gap = (b.length - j) - (a.length - i)
  while (i < a.length && a[i] === b[j]) { i++; j++ }
  if (gap > 0) j++
  else if (gap < 0) i++
  else {
    if (a[i] === b[j + 1] && a[i + 1] === b[j]) { i++; j++ }
    i++; j++
  }
  while (i < a.length && a[i] === b[j]) { i++; j++ }
  return i >= a.length
}

// 最多两次修改。跳过共同前缀后，只需试首个不同位置的几种操作，再核对余下的一次。
function spellingDistance(a, b, gap, i) {
  if (!gap) {
    // 编号和短后缀常在最后几位才分叉。i 已是首个差异，等长时最多还剩三位，
    // 直接核对替换、相邻交换以及首尾各增删一位的情况。
    const remaining = a.length - i
    if (remaining === 1) return 1
    if (remaining <= 3) {
      const x = a[i], y = a[i + 1], u = b[i], v = b[i + 1]
      const one = y === v || x === v && y === u
      if (remaining === 2) return one ? 1 : 2
      const z = a[i + 2], w = b[i + 2]
      if (z === w) return one ? 1 : 2
      if (one || y === w && z === v) return 2
      return x === v && y === w || u === y && v === z ? 2 : 3
    }
    // 等长时，两次操作只能是两次替换/相邻交换，或一增一删。
    // 后者只需在首个差异处分别尝试左右错开一位。
    const j = i + 1
    let k = a[i] === b[j] && a[j] === b[i] ? j + 1 : j
    while (k < a.length && a[k] === b[k]) k++
    if (k === a.length) return 1
    k += a[k] === b[k + 1] && a[k + 1] === b[k] ? 2 : 1
    while (k < a.length && a[k] === b[k]) k++
    if (k === a.length) return 2
    return oneEdit(a, b, i, j) || oneEdit(a, b, j, i) ? 2 : 3
  }
  if (a.length > b.length) return spellingDistance(b, a, gap, i)
  if (i === a.length) return gap
  if (gap < 2 && oneEdit(a, b, i, i)) return 1
  if (oneEdit(a, b, i, i + 1)) return 2
  if (gap === 2) return 3
  if (oneEdit(a, b, i + 1, i + 1)) return 2
  if (a[i] === b[i + 1] && a[i + 1] === b[i] && oneEdit(a, b, i + 2, i + 2)) return 2
  return 3
}

// 常用代码术语容易在输入法中选错的同音字。多音字只列入这里使用的读音。
const homophones = new Map()
for (const group of ['减简检剪', '加佳家', '乘成城', '除厨锄', '数树术述', '位未为味', '名明鸣',
  '值直植职', '量亮', '行型形', '列裂', '取娶', '设射涉', '印因音', '剩盛', '解姐', '连联廉',
  '接阶街', '择则责', '返反', '应英', '重众', '载再在', '度渡', '换唤患', '启起', '动洞',
  '向项象像', '键件建', '员元原园', '点典', '制志智治', '界介借', '式试视事是', '时实识',
  '参餐', '优忧悠', '调条', '求球', '任认', '停庭', '栏蓝', '间尖', '函含寒', '同童', '清轻青', '空控']) {
  const codes = codePoints(group)
  for (const code of codes) homophones.set(code, codes)
}

function homophonePrefix(query, name, i) {
  if (query[i] < 128 || query.length > name.length || !homophones.get(query[i])?.includes(name[i])) return false
  while (++i < query.length) if (query[i] !== name[i]) return false
  return true
}

function homophoneMatch(name, offset) {
  let score = 17
  while (offset < name.length && score < 23) {
    offset += name.codePointAt(offset) > 0xffff ? 2 : 1
    score++
  }
  return { kind: 'homophone', score }
}

// 短名称只允许一次编辑或一次同音替换。前两个汉字至少有一个仍在候选前两位。
// 若只有输入的第二个字和候选首字相同，只可能是误输首字。非 BMP 字符交给码点比较。
export function hanNameFilter(input) {
  if (!/^\p{Script=Han}{2}/u.test(input) || surrogatePair.test(input)) return
  const first = input.charCodeAt(0), second = input.charCodeAt(1)
  if (input.length >= 5) {
    // 最多两次编辑，前三个字符里至少一个保留在候选前五位。这里只比较不受大小写影响的字符。
    if (!/[\p{Script=Han}\d_]/u.test(input[2])) return
    const third = input.charCodeAt(2)
    return candidate => {
      for (let i = 0; i < 5 && i < candidate.length; i++) {
        const code = candidate.charCodeAt(i)
        if (code === first || code === second || code === third || (code >= 0xd800 && code <= 0xdbff)) return true
      }
      return false
    }
  }
  return candidate => candidate.charCodeAt(0) === first || candidate.charCodeAt(1) === first ||
    candidate.charCodeAt(1) === second || candidate.charCodeAt(0) === second && candidate.length < input.length ||
    surrogatePair.test(candidate)
}

// 内置编辑器与语言服务都按候选数组的身份复用初筛，名称列表更新时换用新数组。
const recentHanCandidates = new WeakMap()
export function hanCandidates(input, symbols, field) {
  if (symbols.length < 64) return symbols
  const filter = hanNameFilter(input)
  if (!filter) return symbols
  const prefix = input.slice(0, input.length >= 5 ? 3 : 2)
  const length = Math.min(input.length, 5)
  const saved = recentHanCandidates.get(symbols)
  if (saved?.prefix === prefix && saved.length === length && saved.field === field) return saved.items
  const filtered = symbols.filter(symbol => filter(symbol[field]))
  const items = filtered.length === symbols.length ? symbols : filtered
  recentHanCandidates.set(symbols, { prefix, length, field, items })
  return items
}

// 每份成员表独立保留近期排名。大查询只保留当前一次，避免随输入长度积累候选。
export class MemberRankCache {
  queries = new Map()
  size = 0

  get(key) {
    const matches = this.queries.get(key)
    if (matches && key !== this.last) {
      this.queries.delete(key)
      this.queries.set(key, matches)
      this.last = key
    }
    return matches
  }

  set(key, matches) {
    const queries = this.queries
    if (queries.has(key)) {
      this.size -= queries.get(key).length
      queries.delete(key)
    }
    while (queries.size && (queries.size >= 6 || this.size + matches.length > 2048)) {
      const oldest = queries.keys().next().value
      this.size -= queries.get(oldest).length
      queries.delete(oldest)
    }
    queries.set(key, matches)
    this.size += matches.length
    this.last = key
  }
}

export function isPinyinQuery(word) {
  return /[a-z]/.test(word) && /^[a-z0-9_\p{Script=Han}]+$/u.test(word)
}

// 拼音不会生成汉字、数字或下划线。混输中保留最长的原文片段，同长度优先编号。
export function spellingLiteral(word) {
  let longest = ''
  for (const part of word.match(/[\p{Script=Han}\d_]+/gu) ?? []) {
    if (part.length > longest.length || (part.length === longest.length && /\d/.test(part))) longest = part
  }
  return longest
}

function fuzzyMatch(query, name, i) {
  if (homophonePrefix(query, name, i)) return { kind: 'homophone', score: 17 + Math.min(6, name.length - query.length) }
  if (query.length < 2 || name.length < 2 || query.length > maxSpellingLength || name.length > maxSpellingLength) return null
  const maxErrors = query.length < 5 ? 1 : 2
  const lengthGap = Math.abs(query.length - name.length)
  if (lengthGap > maxErrors) return null
  if (maxErrors === 1) return oneEdit(query, name, i, i) ? { kind: 'typo', score: 32 + lengthGap } : null
  const distance = spellingDistance(query, name, lengthGap, i)
  if (distance > maxErrors) return null
  return { kind: 'typo', score: 24 + distance * 8 + lengthGap }
}

// 大表已按中文前缀初筛。按数组位置复用码点，避免逐项查弱映射和二次比较前缀。
const listNames = new WeakMap()
export function createListMatcher(input, symbols, field, phoneticPrefix) {
  const fallback = createNameMatcher(input, phoneticPrefix)
  if (symbols.length < 64 || input.length < 2 || input.length > maxSpellingLength || input !== input.toLowerCase())
    return candidate => fallback(candidate)
  let names = listNames.get(symbols)
  if (!names) {
    names = symbols.map(item => {
      const raw = item[field]
      return raw.length <= maxSpellingLength && raw === raw.toLowerCase() ? { raw, points: codePoints(raw) } : null
    })
    listNames.set(symbols, names)
  }
  const query = codePoints(input)
  const romanized = phoneticPrefix && isPinyinQuery(input)
  const literal = romanized && spellingLiteral(input)
  return (candidate, index) => {
    const record = names[index]
    if (record?.raw !== candidate) return fallback(candidate)
    const name = record.points
    let i = 0
    while (i < query.length && query[i] === name[i]) i++
    if (i === query.length) return { kind: 'prefix', score: input === candidate ? 0 : 3 + Math.min(15, candidate.length - input.length) }
    if (romanized && (!literal || candidate.includes(literal))) {
      const match = phoneticPrefix(input, candidate)
      if (match) return match
    }
    return fuzzyMatch(query, name, i)
  }
}

export function createNameMatcher(input, phoneticPrefix) {
  const lowerInput = input ? input.toLowerCase() : ''
  const romanized = phoneticPrefix && isPinyinQuery(lowerInput)
  const literal = romanized && spellingLiteral(lowerInput)
  // 单个汉字不参与编辑距离计算，只可能匹配前缀或常见同音字。
  if (lowerInput.length === 1 && /\p{Script=Han}/u.test(lowerInput)) {
    const group = homophones.get(lowerInput.charCodeAt(0))
    return candidate => {
      if (candidate === lowerInput) return { kind: 'prefix', score: 0 }
      if (candidate[0] === lowerInput) return { kind: 'prefix', score: 3 + Math.min(15, candidate.length - 1) }
      if (!group?.includes(candidate.charCodeAt(0))) return null
      return homophoneMatch(candidate.toLowerCase(), 1)
    }
  }
  const possible = hanNameFilter(lowerInput)
  let query
  return (candidate, entry) => {
    if (!input || input === candidate) return { kind: 'prefix', score: 0 }
    if (candidate.startsWith(input)) return { kind: 'prefix', score: 3 + Math.min(15, candidate.length - input.length) }

    if (possible && !possible(candidate)) return null
    const prepared = entry && typeof entry === 'object' && candidate.length <= 2 * maxSpellingLength
      ? prepareName(candidate, entry) : undefined
    const lowerCandidate = prepared?.lower ?? candidate.toLowerCase()
    if (lowerInput === lowerCandidate) return { kind: 'typo', score: 1 }
    if (lowerCandidate.startsWith(lowerInput)) return { kind: 'prefix', score: 5 + Math.min(15, candidate.length - input.length) }
    if (romanized && (!literal || lowerCandidate.includes(literal))) {
      const match = phoneticPrefix(lowerInput, lowerCandidate)
      if (match) return match
    }

    // 超过这个长度必然超过拼写纠错上限。仅比较同音前缀，避免为长标识符分配码点表。
    if (lowerCandidate.length > 2 * maxSpellingLength || lowerInput.length > 2 * maxSpellingLength) {
      if (lowerInput.length > lowerCandidate.length) return null
      let i = 0
      while (i < lowerInput.length && lowerInput.charCodeAt(i) === lowerCandidate.charCodeAt(i)) i++
      if (!homophones.get(lowerInput.charCodeAt(i))?.includes(lowerCandidate.charCodeAt(i)) ||
          !lowerCandidate.startsWith(lowerInput.slice(i + 1), i + 1)) return null
      return homophoneMatch(lowerCandidate, lowerInput.length)
    }
    query ??= codePoints(lowerInput)
    const name = prepared?.points ?? codePoints(lowerCandidate)
    let i = 0
    while (i < query.length && query[i] === name[i]) i++
    return fuzzyMatch(query, name, i)
  }
}

export function matchName(input, candidate) {
  return createNameMatcher(input)(candidate)
}

export function readDottedName(text) {
  const first = /^[A-Za-z_\p{Script=Han}][\w\p{Script=Han}]*/u.exec(text)
  if (!first) return null
  const parts = [first[0]]
  const ends = [first[0].length]
  const member = /[ \t]*[.．][ \t]*([A-Za-z_\p{Script=Han}][\w\p{Script=Han}]*)/uy
  member.lastIndex = ends[0]
  let next
  while ((next = member.exec(text))) {
    parts.push(next[1])
    ends.push(member.lastIndex)
  }
  return parts.length > 1 ? { parts, ends } : null
}

export function dottedNameAt(line, column) {
  const names = /[A-Za-z_\p{Script=Han}][\w\p{Script=Han}]*/gu
  let match
  while ((match = names.exec(line)) && match.index <= column) {
    const start = match.index
    const name = readDottedName(line.slice(start))
    if (!name) continue
    const end = start + name.ends[name.ends.length - 1]
    if (column <= end) return { ...name, start, end }
    names.lastIndex = end
  }
  return null
}
