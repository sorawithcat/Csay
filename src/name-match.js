// Adjacent transpositions count as one typing error, alongside insertions, deletions and substitutions.
function spellingDistance(input, candidate) {
  let previous = Array.from({ length: candidate.length + 1 }, (_, index) => index)
  let beforePrevious = previous
  for (let row = 1; row <= input.length; row++) {
    const current = [row]
    for (let col = 1; col <= candidate.length; col++) {
      const different = input[row - 1] !== candidate[col - 1]
      current[col] = Math.min(previous[col] + 1, current[col - 1] + 1, previous[col - 1] + Number(different))
      if (row > 1 && col > 1 && input[row - 1] === candidate[col - 2] && input[row - 2] === candidate[col - 1]) {
        current[col] = Math.min(current[col], beforePrevious[col - 2] + 1)
      }
    }
    beforePrevious = previous
    previous = current
  }
  return previous[candidate.length]
}

export function matchName(input, candidate) {
  if (!input || input === candidate) return { kind: 'prefix', score: 0 }
  if (candidate.startsWith(input)) return { kind: 'prefix', score: 3 + Math.min(15, candidate.length - input.length) }

  const lowerInput = input.toLowerCase()
  const lowerCandidate = candidate.toLowerCase()
  if (lowerInput === lowerCandidate) return { kind: 'typo', score: 1 }
  if (lowerCandidate.startsWith(lowerInput)) {
    return { kind: 'prefix', score: 5 + Math.min(15, candidate.length - input.length) }
  }

  const query = Array.from(lowerInput)
  const name = Array.from(lowerCandidate)
  if (query.length < 2 || name.length < 2 || query.length > 64 || name.length > 64) return null
  const maxErrors = query.length < 5 ? 1 : 2
  const lengthGap = Math.abs(query.length - name.length)
  if (lengthGap > maxErrors) return null
  const distance = spellingDistance(query, name)
  if (distance > maxErrors) return null
  return { kind: 'typo', score: 24 + distance * 8 + lengthGap }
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
