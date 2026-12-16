import { parse } from '../src/parser.ts'

function syntaxErrors(text, probe, edit, probeEdit) {
  const local = edit && probeEdit?.(edit)
  if (edit && (!local || local.some(d => !d.range))) {
    text = text.slice(0, edit.start) + edit.text + text.slice(edit.end)
  }
  const diags = local ?? probe?.(text) ?? parse(text, true, true).diags
  if (!diags.length) return []
  let lineStarts
  return diags.filter((diagnostic) => diagnostic.severity === 'error').map((diagnostic) => {
    if (diagnostic.range) return { diagnostic, offset: diagnostic.range.start }
    if (!lineStarts) {
      lineStarts = [0]
      for (const newline of text.matchAll(/\n/g)) lineStarts.push(newline.index + 1)
    }
    const start = lineStarts[diagnostic.line - 1] ?? text.length
    const lineEnd = lineStarts[diagnostic.line] ?? text.length
    const offset = start + Array.from(text.slice(start, lineEnd)).slice(0, diagnostic.col - 1).join('').length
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

function checkRepair(context, edit, issueKey) {
  const { text, probe, budget } = context
  for (let step = 0; step < 4 && budget.remaining > 0; step++) {
    budget.remaining--
    const errors = syntaxErrors(text, probe, edit, context.probeEdit)
    const keys = errors.map(({ diagnostic, offset }) => errorKey(diagnostic.message, originalOffset(offset, edit)))
    if (!keys.includes(issueKey)) {
      if (!keys.length) return { edit, errors: 0 }
      context.existing ??= new Set(syntaxErrors(text, probe).map(({ diagnostic, offset }) => errorKey(diagnostic.message, offset)))
      if (keys.every((key) => context.existing.has(key))) return { edit, errors: errors.length }
    }

    if (edit.kind !== 'insert' || !closingSymbols.test(edit.text)) break
    const next = errors.find(({ diagnostic }) => diagnostic.quickFix?.kind === 'insert' &&
      diagnostic.quickFix.start === edit.start + edit.text.length && closingSymbols.test(diagnostic.quickFix.text))
    if (!next) break
    edit = { ...edit, text: edit.text + next.diagnostic.quickFix.text }
  }
  return null
}

export function validateEditorRepairs(diagnostics, sourceForFile, syntaxChange, probeEdit) {
  const sources = new Map()
  return diagnostics.map(({ repairAlternatives, repairRequiresCallable, syntax, ...diagnostic }) => {
    if (!syntax || !diagnostic.quickFix || !diagnostic.range) return diagnostic
    const file = diagnostic.filePath ?? ''
    if (!sources.has(file)) {
      let text = sourceForFile(file)
      if (text?.charCodeAt(0) === 0xfeff) text = text.slice(1)
      if (text?.includes('\r')) text = text.replace(/\r\n?/g, '\n')
      sources.set(file, text === undefined ? null : {
        text,
        probeEdit: probeEdit && (edit => probeEdit(file, edit)),
        probe: syntaxChange && (candidate => syntaxChange(file, candidate)),
        budget: { remaining: Math.min(24, Math.max(2, Math.floor(2_000_000 / Math.max(1, text.length)))) },
      })
    }
    const context = sources.get(file)
    const { quickFix, ...result } = diagnostic
    if (!context) return result
    const candidates = [quickFix, ...(repairAlternatives ?? [])]
    const key = errorKey(diagnostic.message, diagnostic.range.start)
    const valid = candidates.map((edit) => checkRepair(context, edit, key)).filter(Boolean)
    if (context.budget.remaining === 0 && candidates.length > 1) return result
    valid.sort((a, b) => a.errors - b.errors)
    if (!valid.length || (valid[1] && valid[0].errors === valid[1].errors)) return result
    return { ...diagnostic, quickFix: valid[0].edit }
  })
}
