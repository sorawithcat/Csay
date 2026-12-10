// Adjacent transpositions count as one typing error, alongside insertions, deletions and substitutions.
const maxSpellingLength = 64
const surrogatePair = /[\uD800-\uDBFF][\uDC00-\uDFFF]/

function codePoints(s) {
  return surrogatePair.test(s) ? Array.from(s) : s
}

function boundedDistance(input, candidate, limit, rows) {
  let [beforePrevious, previous, current] = rows
  const outside = limit + 1
  for (let col = 0; col <= limit; col++) previous[col] = col
  previous[outside] = outside
  for (let row = 1; row <= input.length; row++) {
    const first = Math.max(1, row - limit)
    const last = Math.min(candidate.length, row + limit)
    const inputChar = input[row - 1]
    current[first - 1] = first === 1 ? row : outside
    current[last + 1] = outside
    let best = current[first - 1]
    for (let col = first; col <= last; col++) {
      const candidateChar = candidate[col - 1]
      let cost = Math.min(previous[col] + 1, current[col - 1] + 1, previous[col - 1] + Number(inputChar !== candidateChar))
      if (row > 1 && col > 1 && inputChar === candidate[col - 2] && input[row - 2] === candidateChar) {
        cost = Math.min(cost, beforePrevious[col - 2] + 1)
      }
      current[col] = cost
      best = Math.min(best, cost)
    }
    // 超出错字上限的前缀无法通过追加字符重新进入上限。
    if (best > limit) return outside
    const next = beforePrevious
    beforePrevious = previous
    previous = current
    current = next
  }
  return previous[candidate.length]
}

// 常用代码术语容易在输入法中选错的同音字。多音字只列入这里使用的读音。
const homophones = new Map()
for (const group of ['减简检剪', '加佳家', '乘成城', '除厨锄', '数树术述', '位未为味', '名明鸣',
  '值直植职', '量亮', '行型形', '列裂', '取娶', '设射涉', '印因音', '剩盛', '解姐', '连联廉',
  '接阶街', '择则责', '返反', '应英', '重众', '载再在', '度渡', '换唤患', '启起', '动洞',
  '向项象像', '键件建', '员元原园', '点典', '制志智治', '界介借', '式试视事是', '时实识',
  '参餐', '优忧悠', '调条', '求球', '任认', '停庭', '栏蓝', '间尖', '函含寒', '同童', '清轻青', '空控']) {
  for (const ch of group) homophones.set(ch, group)
}

function homophonePrefix(query, name) {
  if (query.length > name.length) return false
  let replacement = false
  for (let i = 0; i < query.length; i++) {
    if (query[i] === name[i]) continue
    if (replacement || !homophones.get(query[i])?.includes(name[i])) return false
    replacement = true
  }
  return replacement
}

export function createNameMatcher(input) {
  const lowerInput = input ? input.toLowerCase() : ''
  let query
  let rows
  return (candidate) => {
    if (!input || input === candidate) return { kind: 'prefix', score: 0 }
    if (candidate.startsWith(input)) return { kind: 'prefix', score: 3 + Math.min(15, candidate.length - input.length) }

    const lowerCandidate = candidate.toLowerCase()
    if (lowerInput === lowerCandidate) return { kind: 'typo', score: 1 }
    if (lowerCandidate.startsWith(lowerInput)) return { kind: 'prefix', score: 5 + Math.min(15, candidate.length - input.length) }

    query ??= codePoints(lowerInput)
    const name = codePoints(lowerCandidate)
    if (homophonePrefix(query, name)) return { kind: 'homophone', score: 17 + Math.min(6, name.length - query.length) }
    if (query.length < 2 || name.length < 2 || query.length > maxSpellingLength || name.length > maxSpellingLength) return null
    const maxErrors = query.length < 5 ? 1 : 2
    const lengthGap = Math.abs(query.length - name.length)
    if (lengthGap > maxErrors) return null
    rows ??= Array.from({ length: 3 }, () => new Uint8Array(Math.min(maxSpellingLength, query.length + maxErrors) + 2))
    const distance = boundedDistance(query, name, maxErrors, rows)
    if (distance > maxErrors) return null
    return { kind: 'typo', score: 24 + distance * 8 + lengthGap }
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
