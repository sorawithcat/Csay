// Csay 词法分析器。规格见 docs/EBNF与词法-v1.md 第 1 节。

import {
  KEYWORDS, FULLWIDTH_MAP, OPERATORS_3, OPERATORS_2, OPERATORS_1,
  type Token, type Diagnostic, type StringSegment,
} from './token.ts'

const HAN = /[\p{Script=Han}]/u
const LETTER = /[A-Za-z_]/
const DIGIT = /[0-9]/
const STRING_QUOTES = new Map([['"', '"'], ['“', '”'], ['＂', '＂']])
const CHAR_QUOTES = new Map([["'", "'"], ['‘', '’'], ['＇', '＇']])

function operatorChar(ch: string): string {
  return FULLWIDTH_MAP.get(ch) ?? ch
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

  constructor(src: string, startLine = 1, startCol = 1) {
    // 统一换行，去掉 BOM
    this.src = src.replace(/\r\n?/g, '\n').replace(/^\uFEFF/, '')
    this.line = startLine
    this.col = startCol
  }

  tokenize(withRanges = false): { tokens: Token[]; diags: Diagnostic[] } {
    this.withRanges = withRanges
    const tokens: Token[] = []
    for (;;) {
      if (withRanges) this.skipTrivia()
      const start = this.pos
      const tok = this.next()
      if (withRanges) tok.range = { start, end: this.pos }
      tokens.push(tok)
      if (tok.kind === 'eof') break
    }
    return { tokens, diags: this.diags }
  }

  // ---- 字符推进 ----

  private peek(offset = 0): string {
    if (this.pos + offset >= this.src.length) return ''
    const cp = this.src.codePointAt(this.pos + offset)
    return cp === undefined ? '' : String.fromCodePoint(cp)
  }

  private advance(): string {
    const ch = this.peek()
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

  private at(a: string, b: string): boolean {
    return commentChar(this.peek()) === a && commentChar(this.peek(1)) === b
  }

  private error(line: number, col: number, message: string, hint?: string): void {
    this.diags.push({ severity: 'error', line, col, message, hint })
  }

  // ---- 主分派 ----

  private next(): Token {
    this.skipTrivia()
    const line = this.line
    const col = this.col

    if (this.pos >= this.src.length) {
      return { kind: 'eof', text: '', line, col }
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
      return this.next()
    }

    if (DIGIT.test(ch)) return this.readNumber(line, col)

    if (this.isIdentStart(ch)) return this.readIdent(line, col)

    const next = this.peek(1)
    const half = operatorChar(ch)
    const normalized = half + operatorChar(next)
    const three = normalized + operatorChar(this.peek(2))
    if (three.length === 3 && OPERATORS_3.has(three)) {
      this.advance()
      this.advance()
      this.advance()
      return { kind: 'op', text: three, line, col }
    }
    // 保留现有的连续负号含义，例如 －－甲 仍然是两次取负。
    const two = normalized === '++' || normalized === '--' ? ch + next : normalized
    if (two.length === 2 && OPERATORS_2.has(two)) {
      this.advance()
      this.advance()
      return { kind: 'op', text: two, line, col }
    }
    if (OPERATORS_1.has(half)) {
      this.advance()
      return { kind: 'op', text: half, line, col }
    }

    this.advance()
    this.error(line, col, `无法识别的字符「${ch}」`,
      '代码区可用的中文标点见手册「词法」')
    return this.next()
  }

  // ---- 空白与注释 ----

  private skipTrivia(): void {
    for (;;) {
      const ch = this.peek()
      if (ch === ' ' || ch === '\t' || ch === '\n') {
        this.advance()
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
        this.advance()
        continue
      }
      if (this.at('/', '/')) {
        while (this.pos < this.src.length && this.peek() !== '\n') this.advance()
        continue
      }
      if (this.at('/', '*')) {
        const start = this.pos
        const line = this.line
        const col = this.col
        this.advance()
        this.advance()
        let closed = false
        while (this.pos < this.src.length) {
          if (this.at('*', '/')) {
            this.advance()
            this.advance()
            closed = true
            break
          }
          this.advance()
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

  // ---- 标识符与保留字 ----

  private isIdentStart(ch: string): boolean {
    return HAN.test(ch) || LETTER.test(ch)
  }

  private isIdentPart(ch: string): boolean {
    return HAN.test(ch) || LETTER.test(ch) || DIGIT.test(ch)
  }

  private readIdent(line: number, col: number): Token {
    let text = ''
    while (this.pos < this.src.length && this.isIdentPart(this.peek())) {
      text += this.advance()
    }

    const kind = KEYWORDS.has(text) ? 'keyword' : 'ident'
    return { kind, text, line, col }
  }

  // ---- 数字 ----

  private readNumber(line: number, col: number): Token {
    let text = ''
    while (DIGIT.test(this.peek())) text += this.advance()

    if (operatorChar(this.peek()) === '.') {
      if (!DIGIT.test(this.peek(1))) {
        if (operatorChar(this.peek(1)) === '.') return { kind: 'int', text, line, col }
        this.advance()
        this.error(line, col, `数字「${text}」后面的小数点缺少数值`,
          '小数要写成 3.14 这样，小数点两边都要有数字')
        return { kind: 'int', text, line, col }
      }
      this.advance()
      text += '.'
      while (DIGIT.test(this.peek())) text += this.advance()
      return { kind: 'float', text, line, col }
    }

    return { kind: 'int', text, line, col }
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
    const end = { line: this.line, col: this.col }
    if (this.peek() === '}') this.advance() // 吃掉 }

    const inner = new Lexer(sub, startLine, startCol + 1)
    const r = inner.tokenize()
    this.diags.push(...r.diags)
    return { kind: 'expr', tokens: r.tokens.slice(0, -1), end }
  }
}

export function tokenize(src: string, withRanges = false): { tokens: Token[]; diags: Diagnostic[] } {
  return new Lexer(src).tokenize(withRanges)
}
