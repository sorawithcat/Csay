// Csay 词法分析器。规格见 docs/EBNF与词法-v1.md 第 1 节。

import lexical from './lexical-rules.cjs'
import {
  KEYWORDS, OPERATORS_3, OPERATORS_2, OPERATORS_1,
  type Token, type Diagnostic, type StringSegment,
} from './token.ts'

const IDENTIFIER = new RegExp(lexical.identifier, 'uy')
const SURROGATE = /[\uD800-\uDBFF]/
const DIGIT = lexical.digit
const DIGITS = new RegExp(DIGIT.source + '+', 'y')
const TWO_CHAR_PREFIXES = new Set([...OPERATORS_2, ...OPERATORS_3].map(op => op[0]))
const THREE_CHAR_PREFIXES = new Set([...OPERATORS_3].map(op => op.slice(0, 2)))
const STRING_QUOTES = new Map([['"', '"'], ['“', '”'], ['＂', '＂']])
const CHAR_QUOTES = new Map([["'", "'"], ['‘', '’'], ['＇', '＇']])

function operatorChar(ch: string): string {
  return ch < '\x80' ? ch : lexical.codeAliases[ch as keyof typeof lexical.codeAliases] ?? ch
}

function commentChar(ch: string): string {
  if (ch === '／') return '/'
  if (ch === '＊') return '*'
  return ch
}

export class Lexer {
  private src: string
  private pos = 0
  private line: number
  private col: number
  private diags: Diagnostic[] = []
  private withRanges = false
  private warnedFullwidthSpace = false
  /** 只有排版时收集，避免把字符串里的斜杠当成注释。 */
  commentStarts?: number[]

  constructor(src: string, startLine = 1, startCol = 1) {
    // 统一换行，去掉 BOM
    const text = src.charCodeAt(0) === 0xfeff ? src.slice(1) : src
    this.src = text.includes('\r') ? text.replace(/\r\n?/g, '\n') : text
    this.line = startLine
    this.col = startCol
  }

  get sourceText(): string { return this.src }
  get diagnostics(): readonly Diagnostic[] { return this.diags }

  tokenize(withRanges = false, trackBlocks = false): { tokens: Token[]; diags: Diagnostic[] } {
    this.withRanges = withRanges
    const tokens: Token[] = []
    for (;;) {
      const tok = this.nextToken()
      if (trackBlocks && !withRanges && tok.kind === 'op' && (tok.text === '{' || tok.text === '}')) {
        tok.range = { start: this.pos - 1, end: this.pos }
      }
      tokens.push(tok)
      if (tok.kind === 'eof') break
    }
    return { tokens, diags: this.diags }
  }

  nextToken(withRanges?: boolean): Token {
    if (withRanges !== undefined) this.withRanges = withRanges
    this.skipTrivia()
    let start = this.pos
    let token = this.readToken()
    while (!token) {
      this.skipTrivia()
      start = this.pos
      token = this.readToken()
    }
    if (this.withRanges) token.range = { start, end: this.pos }
    return token
  }

  // ---- 字符推进 ----

  private peek(offset = 0): string {
    const index = this.pos + offset
    const code = this.src.charCodeAt(index)
    return code >= 0xd800 && code <= 0xdbff
      ? String.fromCodePoint(this.src.codePointAt(index)!)
      : this.src[index] ?? ''
  }

  private advance(ch = this.peek()): string {
    if (ch === '') return ''
    this.pos += ch.length
    if (ch === '\n') {
      this.line++
      this.col = 1
    } else {
      this.col++
    }
    return ch
  }

  private error(line: number, col: number, message: string, hint?: string): void {
    this.diags.push({ severity: 'error', line, col, message, hint })
  }

  // ---- 主分派 ----

  private readToken(): Token | undefined {
    const line = this.line
    const col = this.col

    if (this.pos >= this.src.length) {
      return { kind: 'eof', text: '', line, col }
    }

    // 直接在源码当前位置匹配完整名称，省去重复检查首字和分配正则结果数组。
    if (this.src.charCodeAt(this.pos) >= 65) {
      IDENTIFIER.lastIndex = this.pos
      if (IDENTIFIER.test(this.src)) {
        const text = this.src.slice(this.pos, IDENTIFIER.lastIndex)
        this.pos = IDENTIFIER.lastIndex
        this.col += SURROGATE.test(text) ? [...text].length : text.length
        const kind = KEYWORDS.has(text) ? 'keyword' : 'ident'
        return { kind, text, line, col }
      }
    }
    const ch = this.peek()

    if (ch === '"' && this.peek(1) === '"' && this.peek(2) === '"') {
      return this.readRawString(line, col)
    }
    const stringClose = STRING_QUOTES.get(ch)
    if (stringClose) return this.readString(line, col, stringClose)
    const charClose = CHAR_QUOTES.get(ch)
    if (charClose) return this.readChar(line, col, charClose)
    if (ch === '$' || ch === '＄') {
      const close = STRING_QUOTES.get(this.peek(1))
      this.advance()
      if (close) return this.readString(line, col, close)
      this.error(line, col, '$ 只能作为文本插值前缀使用，例如 $"共 {数量} 个"',
        '如果只是想写美元符号，请放进字符串里："$100"')
      return
    }

    if (DIGIT.test(ch)) return this.readNumber(line, col)

    const half = operatorChar(ch)
    if (TWO_CHAR_PREFIXES.has(half)) {
      const next = this.peek(1)
      const normalized = half + operatorChar(next)
      if (THREE_CHAR_PREFIXES.has(normalized)) {
        const third = this.peek(2)
        const three = normalized + operatorChar(third)
        if (OPERATORS_3.has(three)) {
          this.advance(ch)
          this.advance(next)
          this.advance(third)
          const written = ch + next + third
          return { kind: 'op', text: three, line, col, ...(written !== three ? { written } : {}) }
        }
      }
      // 保留现有的连续负号含义，例如 －－甲 仍然是两次取负。
      const written = ch + next
      const two = normalized === '++' || normalized === '--' ? written : normalized
      if (OPERATORS_2.has(two)) {
        this.advance(ch)
        this.advance(next)
        return { kind: 'op', text: two, line, col, ...(written !== two ? { written } : {}) }
      }
    }
    if (OPERATORS_1.has(half)) {
      this.advance(ch)
      return ch === half ? { kind: 'op', text: half, line, col } : { kind: 'op', text: half, line, col, written: ch }
    }

    this.advance(ch)
    this.error(line, col, `无法识别的字符「${ch}」`,
      '代码区可用的中文标点见手册「词法」')
  }

  // ---- 空白与注释 ----

  private skipTrivia(): void {
    for (;;) {
      const ch = this.src[this.pos]
      if (ch === ' ' || ch === '\t' || ch === '\n') {
        this.advance(ch)
        continue
      }
      // 全角空格：当空白处理，但提醒一次，避免整屏刷同一个错
      if (ch === '　') {
        if (!this.warnedFullwidthSpace) {
          this.warnedFullwidthSpace = true
          this.diags.push({
            severity: 'warning', line: this.line, col: this.col,
            message: '这里出现了全角空格',
            hint: '全角空格容易被误当成缩进，建议改用半角空格',
            ...(this.withRanges ? {
              range: { start: this.pos, end: this.pos + 1 },
              quickFix: { kind: 'replace' as const, start: this.pos, end: this.pos + 1, text: ' ' },
            } : {}),
          })
        }
        this.advance(ch)
        continue
      }
      const next = ch === '/' || ch === '／' ? commentChar(this.peek(1)) : ''
      if (next === '/') {
        this.commentStarts?.push(this.pos)
        while (this.pos < this.src.length && this.peek() !== '\n') this.advance()
        continue
      }
      if (next === '*') {
        this.commentStarts?.push(this.pos)
        const start = this.pos
        const line = this.line
        const col = this.col
        this.advance()
        this.advance()
        let closed = false
        while (this.pos < this.src.length) {
          const current = this.peek()
          if (commentChar(current) === '*' && commentChar(this.peek(1)) === '/') {
            this.advance(current)
            this.advance()
            closed = true
            break
          }
          this.advance(current)
        }
        if (!closed) {
          const slash = this.src[start]
          const star = this.src[start + 1]
          this.diags.push({
            severity: 'error', line, col, message: '块注释没有闭合', hint: '每一处 /* 都要有对应的 */',
            ...(this.withRanges ? {
              range: { start, end: start + 2 },
              quickFix: { kind: 'insert' as const, start: this.pos, end: this.pos, text: star + slash },
            } : {}),
          })
        }
        continue
      }
      return
    }
  }

  // ---- 数字 ----

  private readDigits(): string {
    DIGITS.lastIndex = this.pos
    const text = DIGITS.exec(this.src)![0]
    this.pos = DIGITS.lastIndex
    this.col += text.length
    return text
  }

  private readNumber(line: number, col: number): Token {
    const text = this.readDigits()

    if (operatorChar(this.peek()) === '.') {
      if (!DIGIT.test(this.peek(1))) {
        if (operatorChar(this.peek(1)) === '.') return { kind: 'int', text: lexical.halfwidthNumber(text), line, col }
        this.advance()
        this.error(line, col, `数字「${text}」后面的小数点缺少数值`,
          '小数要写成 3.14 这样，小数点两边都要有数字')
        return { kind: 'int', text: lexical.halfwidthNumber(text), line, col }
      }
      this.advance()
      return { kind: 'float', text: lexical.halfwidthNumber(text + '.' + this.readDigits()), line, col }
    }

    return { kind: 'int', text: lexical.halfwidthNumber(text), line, col }
  }

  // ---- 字符 ----

  private readChar(line: number, col: number, close: string): Token {
    this.advance() // 开引号
    let text = ''
    if (this.pos >= this.src.length || this.peek() === '\n') {
      this.error(line, col, '字符没有闭合', '字符字面量写成 \'甲\' 这样')
      return { kind: 'char', text: '', line, col }
    }
    if (this.peek() === '\\') {
      this.advance()
      const esc = this.advance()
      if (esc === close) text = esc
      else switch (esc) {
        case 'n': text = '\n'; break
        case 't': text = '\t'; break
        case 'r': text = '\r'; break
        case '0': text = '\0'; break
        case "'": text = "'"; break
        case '"': text = '"'; break
        case '\\': text = '\\'; break
        case 'u': {
          let hex = ''
          for (let i = 0; i < 4; i++) {
            const c = this.peek()
            if (!/[0-9a-fA-F]/.test(c)) break
            hex += this.advance()
          }
          if (hex.length !== 4) this.error(this.line, this.col, '\\u 后面需要 4 位十六进制数')
          else text = String.fromCharCode(parseInt(hex, 16))
          break
        }
        default:
          this.error(this.line, this.col - 2, `不认识转义「\\${esc}」`, '字符里可用 \\n \\t \\r \\0 \\\' \\\\ \\uXXXX')
          text = esc
      }
    } else {
      text = this.advance()
    }
    if (this.peek() === close) this.advance()
    else this.error(line, col, '字符字面量只能有一个字符')
    return { kind: 'char', text, line, col }
  }

  // ---- 文本 ----

  private readRawString(line: number, col: number): Token {
    this.advance()
    this.advance()
    this.advance()
    let text = ''
    for (;;) {
      if (this.pos >= this.src.length) {
        this.error(line, col, '原始文本没有闭合', '用三个双引号结束："""')
        break
      }
      if (this.peek() === '"' && this.peek(1) === '"' && this.peek(2) === '"') {
        this.advance()
        this.advance()
        this.advance()
        break
      }
      text += this.advance()
    }
    return {
      kind: 'string', text: '', line, col,
      segments: [{ kind: 'text', text }], interpolated: false,
    }
  }

  private readString(line: number, col: number, close: string): Token {
    const openLine = line
    const openCol = col
    this.advance() // 开引号

    const segments: StringSegment[] = []
    let buf = ''

    for (;;) {
      if (this.pos >= this.src.length) {
        this.error(openLine, openCol, '文本没有闭合', '每一处开引号都要有对应的闭引号')
        break
      }
      const ch = this.peek()

      if (ch === close) {
        this.advance()
        break
      }
      if (ch === '\n') {
        this.error(this.line, this.col, '文本不能跨行',
          '需要换行请写 \\n，或者用三个双引号包围原始文本')
        break
      }
      if (ch === '\\') {
        this.advance()
        const esc = this.advance()
        if (esc === close) buf += esc
        else switch (esc) {
          case 'n': buf += '\n'; break
          case 't': buf += '\t'; break
          case 'r': buf += '\r'; break
          case '"': buf += '"'; break
          case '\\': buf += '\\'; break
          case '{': buf += '{'; break
          case '}': buf += '}'; break
          case '': this.error(this.line, this.col, '文本末尾有孤立的反斜杠'); break
          default:
            this.error(this.line, this.col - 2, `不认识转义「\\${esc}」`,
              '可用的转义只有 \\n \\t \\r \\" \\\\ \\{ \\}')
            buf += esc
        }
        continue
      }
      if (ch === '{') {
        if (buf !== '') {
          segments.push({ kind: 'text', text: buf })
          buf = ''
        }
        const exprLine = this.line
        const exprCol = this.col
        this.advance() // '{'
        segments.push(this.readInterpolation(exprLine, exprCol))
        continue
      }

      buf += this.advance()
    }

    if (buf !== '' || segments.length === 0) {
      segments.push({ kind: 'text', text: buf })
    }

    return { kind: 'string', text: '', line: openLine, col: openCol, segments, interpolated: true }
  }

  /** 读 `{` 之后到配对 `}` 之前的内容，递归词法分析 */
  private readInterpolation(startLine: number, startCol: number): StringSegment {
    const start = this.pos
    let depth = 0

    for (;;) {
      if (this.pos >= this.src.length) {
        this.error(startLine, startCol, '插值表达式没有闭合', '补上 }')
        break
      }
      const ch = this.peek()

      if (ch === '\n') {
        this.error(this.line, this.col, '插值表达式不能跨行')
        break
      }
      const close = STRING_QUOTES.get(ch) ?? CHAR_QUOTES.get(ch)
      if (close) {
        const quoteLine = this.line
        const quoteCol = this.col
        this.advance()
        while (this.pos < this.src.length && this.peek() !== '\n' && this.peek() !== close) {
          if (this.peek() === '\\') {
            this.advance()
            if (this.peek() === '\n') break
          }
          this.advance()
        }
        if (this.peek() === close) this.advance()
        else this.error(quoteLine, quoteCol, '插值里的字面量没有闭合', `补上收尾的 ${close}`)
        continue
      }
      if (operatorChar(ch) === '{') { depth++; this.advance(); continue }
      if (operatorChar(ch) === '}') {
        if (depth === 0 && ch === '}') break
        if (depth === 0) { this.advance(); continue }
        depth--
        this.advance()
        continue
      }
      this.advance()
    }

    const sub = this.src.slice(start, this.pos)
    const end = { line: this.line, col: this.col, ...(this.withRanges ? { range: { start: this.pos, end: this.pos } } : {}) }
    if (this.peek() === '}') this.advance() // 吃掉 }

    const inner = new Lexer(sub, startLine, startCol + 1)
    if (this.commentStarts) inner.commentStarts = []
    const r = inner.tokenize(this.withRanges)
    if (inner.commentStarts) for (const offset of inner.commentStarts) this.commentStarts!.push(start + offset)
    if (this.withRanges) {
      function shift(range: { start: number; end: number } | undefined): void {
        if (range) { range.start += start; range.end += start }
      }
      function shiftTokens(tokens: Token[]): void {
        for (const token of tokens) {
          shift(token.range)
          for (const segment of token.segments ?? []) {
            if (segment.kind !== 'expr') continue
            shift(segment.end.range)
            shiftTokens(segment.tokens)
          }
        }
      }
      shiftTokens(r.tokens)
      for (const diagnostic of r.diags) { shift(diagnostic.range); shift(diagnostic.quickFix) }
    }
    this.diags.push(...r.diags)
    return { kind: 'expr', tokens: r.tokens.slice(0, -1), end }
  }
}

export function tokenize(src: string, withRanges = false): { tokens: Token[]; diags: Diagnostic[] } {
  return new Lexer(src).tokenize(withRanges)
}
