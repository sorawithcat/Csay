import { parse } from '../src/parser.ts'

function syntaxErrors(text) {
  const { diags } = parse(text, true, true)
  const lineStarts = [0]
  for (const newline of text.matchAll(/\n/g)) lineStarts.push(newline.index + 1)
  return diags.filter((diagnostic) => diagnostic.severity === 'error').map((diagnostic) => {
    const start = lineStarts[diagnostic.line - 1] ?? text.length
    const lineEnd = lineStarts[diagnostic.line] ?? text.length
    const offset = diagnostic.range?.start ?? start + Array.from(text.slice(start, lineEnd)).slice(0, diagnostic.col - 1).join('').length
    return { diagnostic, offset }
  })
}

function errorKey(message, offset) {
  return `${offset}:${message}`
}

function originalOffset(offset, edit) {
  if (offset < edit.start) return offset
  if (offset < edit.start + edit.text.length) return edit.start
  return offset + edit.end - edit.start - edit.text.length
}

const closingSymbols = /^[)\]}＞》）］】｝」>]+$/

function checkRepair(text, edit, issueKey, existing, budget) {
  for (let step = 0; step < 4 && budget.remaining > 0; step++) {
    budget.remaining--
    const modified = text.slice(0, edit.start) + edit.text + text.slice(edit.end)
    const errors = syntaxErrors(modified)
    const keys = errors.map(({ diagnostic, offset }) => errorKey(diagnostic.message, originalOffset(offset, edit)))
    if (!keys.includes(issueKey) && keys.every((key) => existing.has(key))) return { edit, errors: errors.length }

    if (edit.kind !== 'insert' || !closingSymbols.test(edit.text)) break
    const next = errors.find(({ diagnostic }) => diagnostic.quickFix?.kind === 'insert' &&
      diagnostic.quickFix.start === edit.start + edit.text.length && closingSymbols.test(diagnostic.quickFix.text))
    if (!next) break
    edit = { ...edit, text: edit.text + next.diagnostic.quickFix.text }
  }
  return null
}

export function validateEditorRepairs(diagnostics, sourceForFile) {
  const sources = new Map()
  return diagnostics.map(({ repairAlternatives, repairRequiresCallable, syntax, ...diagnostic }) => {
    if (!syntax || !diagnostic.quickFix || !diagnostic.range) return diagnostic
    const file = diagnostic.filePath ?? ''
    if (!sources.has(file)) {
      const text = sourceForFile(file)?.replace(/\r\n?/g, '\n').replace(/^\uFEFF/, '')
      sources.set(file, text === undefined ? null : {
        text,
        errors: new Set(syntaxErrors(text).map(({ diagnostic, offset }) => errorKey(diagnostic.message, offset))),
        budget: { remaining: Math.min(24, Math.max(2, Math.floor(2_000_000 / Math.max(1, text.length)))) },
      })
    }
    const context = sources.get(file)
    const { quickFix, ...result } = diagnostic
    if (!context) return result
    const candidates = [quickFix, ...(repairAlternatives ?? [])]
    const key = errorKey(diagnostic.message, diagnostic.range.start)
    const valid = candidates.map((edit) => checkRepair(context.text, edit, key, context.errors, context.budget)).filter(Boolean)
    if (context.budget.remaining === 0 && candidates.length > 1) return result
    valid.sort((a, b) => a.errors - b.errors)
    if (!valid.length || (valid[1] && valid[0].errors === valid[1].errors)) return result
    return { ...diagnostic, quickFix: valid[0].edit }
  })
}
