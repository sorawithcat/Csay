// 编辑器和文档共用的逐行语法着色。
(function () {
  'use strict';

  const lexical = typeof module === 'object' && module.exports ? require('../../src/lexical-rules.cjs') : globalThis.CsayLexical;

  const quotePairs = {
    '"': '"', "'": "'", '“': '”', '‘': '’', '＂': '＂', '＇': '＇'
  };
  const stringOpen = /["“＂]/;
  const stringClose = /["”＂]/;
  const rawQuote = '"""';
  const wordTypes = new Map();
  for (const [type, words] of Object.entries({
    type: '字节 有符号字节 短整数 无符号短整数 整数 无符号整数 长整数 无符号长整数 浮点数 长小数 十进制 文本 字符 真假 无 列表 集合 队列 栈 表 字典 条目 异常 任意 动作 函数 任务 取消源 取消异常 超时异常',
    def: '类 结构 接口 枚举 委托',
    modifier: '公开 私有 保护 内部 静态 只读 抽象 虚拟 覆盖 常 密封 异步',
    keyword: '若 否则若 否则 选择 情况 默认 循环 遍历 只要 做 在 返回 跳出 跳过 区域 使用 命名空间 试 捕获 最终 抛出 引 等待',
    atom: '新 空 真 假 自 基 取 写 值'
  })) {
    for (const word of words.split(' ')) wordTypes.set(word, type);
  }

  function startState() {
    return { quote: '', blockComment: false, lineComment: false, interpolations: [] };
  }

  function startLine(state) {
    if (state.interpolations.length) {
      state.interpolations.length = 0;
      state.blockComment = false;
      state.quote = '';
    }
    if (state.quote !== rawQuote) state.quote = '';
    state.lineComment = false;
  }

  // 与 lexer.ts 的 readInterpolation 一样，嵌套括号可用中文标点，
  // 最外层仍由半角 } 结束，字面量里的括号不参与配对。
  function interpolationEnd(line, start, limit) {
    let depth = 0;
    for (let pos = start; pos < limit; pos++) {
      const ch = line[pos];
      const close = quotePairs[ch];
      if (close) {
        for (pos++; pos < limit && line[pos] !== close; pos++) {
          if (line[pos] === '\\') pos++;
        }
      } else if (/[{｛「]/.test(ch)) {
        depth++;
      } else if (/[}｝」]/.test(ch)) {
        if (depth) depth--;
        else if (ch === '}') return pos;
      }
    }
    return limit;
  }

  function quoteToken(end, quote, state) {
    const base = quote === rawQuote ? 3 : /['’＇]/.test(quote) ? 1 : 0;
    return { end, type: 'string', quoteColor: (base + state.interpolations.length) % 5 };
  }

  function readLiteral(line, start, limit, state) {
    const quote = state.quote;
    const interpolates = quote !== rawQuote && stringClose.test(quote);
    let pos = start;
    while (pos < limit) {
      if (pos + quote.length <= limit && line.startsWith(quote, pos)) {
        if (pos > start) return { end: pos, type: 'string' };
        state.quote = '';
        return quoteToken(pos + quote.length, quote, state);
      }
      if (quote !== rawQuote && line[pos] === '\\') {
        pos += 2;
      } else if (line[pos] === '{' && interpolates) {
        if (pos > start) return { end: pos, type: 'string' };
        state.interpolations.push({ end: interpolationEnd(line, pos + 1, limit), quote });
        state.quote = '';
        return { end: pos + 1, type: 'interpolation' };
      } else {
        pos++;
      }
    }
    return { end: limit, type: 'string' };
  }

  const blockCommentEnd = /[*＊][/／]/g;
  const whitespace = /\s+/y;
  const number = new RegExp(lexical.digit.source + '+(?:[.．]' + lexical.digit.source + '+)?', 'y');
  const identifier = new RegExp(lexical.identifier, 'uy');

  function readToken(line, start, state) {
    if (start === 0) startLine(state);
    const frame = state.interpolations[state.interpolations.length - 1];
    const limit = frame ? frame.end : line.length;
    if (frame && start === limit) {
      do {
        state.quote = state.interpolations.pop().quote;
      } while (state.interpolations[state.interpolations.length - 1]?.end === limit);
      state.blockComment = false;
      state.lineComment = false;
      return { end: start + 1, type: 'interpolation' };
    }

    const ch = line[start];
    const next = start + 1 < limit ? line[start + 1] : '';
    if (state.blockComment || (!state.quote && /[/／]/.test(ch) && /[*＊]/.test(next))) {
      blockCommentEnd.lastIndex = state.blockComment ? start : start + 2;
      const close = blockCommentEnd.exec(line);
      state.blockComment = !close || blockCommentEnd.lastIndex > limit;
      return { end: state.blockComment ? limit : blockCommentEnd.lastIndex, type: 'comment' };
    }
    if (state.quote) return readLiteral(line, start, limit, state);
    if (/[/／]/.test(ch) && /[/／]/.test(next)) {
      state.lineComment = true;
      return { end: limit, type: 'comment' };
    }
    if (start + 3 <= limit && line.startsWith(rawQuote, start)) {
      state.quote = rawQuote;
      return quoteToken(start + 3, rawQuote, state);
    }
    if (/[$＄]/.test(ch) && stringOpen.test(next)) return { end: start + 1, type: 'string' };
    const close = quotePairs[ch];
    if (close) {
      state.quote = close;
      return quoteToken(start + 1, close, state);
    }

    whitespace.lastIndex = number.lastIndex = identifier.lastIndex = start;
    if (whitespace.test(line)) return { end: whitespace.lastIndex, type: null };
    if (number.test(line)) return { end: number.lastIndex, type: 'number' };
    const word = identifier.exec(line);
    if ((word?.[0] === '且' || word?.[0] === '或') && lexical.followsOperand(line, start)) {
      return { end: identifier.lastIndex, type: 'keyword' };
    }
    if (word?.[0] === '是' && start && /[\s)）\]］】]/.test(line[start - 1]) && /^\s+[\w\p{Script=Han}]/u.test(line.slice(start + 1))) {
      return { end: identifier.lastIndex, type: 'keyword' };
    }
    if (word) return { end: identifier.lastIndex, type: wordTypes.get(word[0]) || 'variable' };
    return { end: start + 1, type: null };
  }

  function escapeHtml(text) {
    return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }

  function highlightCsay(code, onlyInterpolated = false) {
    const state = startState();
    let closedInterpolation = false;
    const highlighted = code.split('\n').map(line => {
      let html = '';
      for (let start = 0; start < line.length;) {
        const { end, type } = readToken(line, start, state);
        if (type === 'interpolation' && line[start] === '}') closedInterpolation = true;
        const style = type === 'variable' && /^\s*[(（]/.test(line.slice(end)) ? 'function' : type;
        const text = escapeHtml(line.slice(start, end));
        html += style ? '<span class="cm-' + style + '">' + text + '</span>' : text;
        start = end;
      }
      return html;
    }).join('\n');
    return onlyInterpolated && !closedInterpolation ? escapeHtml(code) : highlighted;
  }


  const csayHighlight = { quotePairs, startState, startLine, readToken, highlightCsay };
  if (typeof module === 'object' && module.exports) module.exports = csayHighlight;
  else globalThis.CsayHighlight = csayHighlight;
})();
