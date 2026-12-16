// 补全与悬浮共用等长文本。只有原始字符串和块注释的状态可以延续到下一行。
var editorPunctuation = new RegExp('[' + Object.keys(csayCodeAliases).join('') + '０-９]', 'g');
function normalizeEditorSymbol(ch) {
  return csayCodeAliases[ch] || CsayLexical.halfwidthNumber(ch);
}

function analyzeEditorLine(line, state, includeExpressions) {
  CsayHighlight.startLine(state);
  if (!state.quote && !state.blockComment && !/["'“‘＂＇/／]/.test(line)) {
    var code = line.replace(editorPunctuation, normalizeEditorSymbol);
    return { raw: line, code: code, mask: code };
  }
  var parts = [], masked = [];
  for (var start = 0; start < line.length;) {
    var { end, type } = CsayHighlight.readToken(line, start, state);
    var value = line.slice(start, end);
    var hidden = type === 'comment' || type === 'string' || type === 'interpolation';
    if (!hidden) value = value.replace(editorPunctuation, normalizeEditorSymbol);
    parts.push(value);
    masked.push(hidden || (!includeExpressions && state.interpolations.length) ? value.replace(/[^\t ]/g, ' ') : value);
    start = end;
  }
  CsayHighlight.startLine(state);
  return { raw: line, code: parts.join(''), mask: masked.join(''), quote: state.quote, comment: state.blockComment };
}

function editorSourceView(text, previous) {
  var lines = text.split('\n');
  var old = previous?.lines;
  var state = CsayHighlight.startState();
  var code = [], masked = [];
  var delta = (old?.length || 0) - lines.length;
  for (var i = 0; i < lines.length; i++) {
    var line = lines[i];
    var found = old?.[i];
    if (delta && found?.raw !== line) found = old?.[i + delta];
    if (found?.raw === line && found.inQuote === state.quote && found.inComment === state.blockComment) {
      state.quote = found.quote || '';
      state.blockComment = !!found.comment;
    } else {
      var quote = state.quote, comment = state.blockComment;
      found = analyzeEditorLine(line, state);
      found.inQuote = quote;
      found.inComment = comment;
    }
    lines[i] = found;
    code.push(found.code);
    masked.push(found.mask);
  }
  return { text: code.join('\n'), masked: masked.join('\n'), lines: lines };
}

function editorBlockEnds(cache, masked) {
  if (cache.ends) return cache.ends;
  var stack = [], ends = new Map();
  var braces = /[{}]/g;
  var match;
  while ((match = braces.exec(masked))) {
    if (match[0] === '{') stack.push(match.index);
    else if (stack.length) ends.set(stack.pop(), match.index);
  }
  return cache.ends = ends;
}

// 输入期间可能还没有右花括号。用等长遮罩配对，跳过引号、注释和回调参数中的括号。
function editorLoopHeaders(scan) {
  if (scan.loops) return scan.loops;
  var loops = scan.loops = new Map();
  var masked = scan.masked || scan.text;
  if (!masked.includes('遍历')) return loops;
  var re = /(?<![\w\p{Script=Han}])遍历\s*\(\s*(?:([A-Za-z_\p{Script=Han}][\w\p{Script=Han}]*(?:<[^;(){}]+?>)?(?:\[\])*\??)\s+)?([A-Za-z_\p{Script=Han}][\w\p{Script=Han}]*)\s+在(?![\w\p{Script=Han}])\s*/gu;
  for (var match; (match = re.exec(masked));) {
    var depth = 1, end = re.lastIndex, range = false, brackets = 0;
    for (; end < masked.length; end++) {
      if (masked[end] === '(') depth++;
      else if (masked[end] === ')' && --depth === 0) break;
      else if (masked[end] === '[') brackets++;
      else if (masked[end] === ']') brackets--;
      else if (!brackets && depth === 1 && masked.startsWith('..', end)) range = true;
    }
    if (depth) continue;
    var start = end + 1;
    while (start < masked.length && /\s/.test(masked[start])) start++;
    var stop = masked.length;
    if (masked[start] === '{') stop = editorBlockEnds(scan, masked).get(start) ?? stop;
    else {
      var terminator = /[;\n}]/g;
      terminator.lastIndex = start;
      stop = terminator.exec(masked)?.index ?? stop;
    }
    // 字符串在遮罩中也是空格，按原文确定集合的起点。
    var from = match.index + match[0].trimEnd().length;
    while (from < end && /\s/.test(scan.text[from])) from++;
    loops.set(start, { name: match[2], type: match[1], from, end, stop, range });
  }
  return loops;
}

// 函数/方法声明的参数表，带正文范围，用于悬浮参数时显示它属于哪个签名。
function scanFunctionDecls(text, cache = sourceScans(text)) {
  if (cache.bodyDeclarations) return cache.bodyDeclarations;
  var masked = cache.masked || text;
  var out = [];
  var re = /(?:^|\n)[ \t]*((?:(?:公开|私有|保护|内部|静态|虚拟|覆盖|抽象|只读|常|密封|异步)[ \t]+)*)(?:([A-Za-z_\p{Script=Han}][\w\p{Script=Han}\[\]:?]*(?:[<＜][^(){};\r\n]*[>＞])?(?:\[\])*)[ \t]+)?([A-Za-z_\p{Script=Han}][\w\p{Script=Han}]*)(?:[ \t]*[<＜][^()\r\n（）]*[>＞])?\s*[（(]([^）)]*)[）)](\s*)(\{|=>)/gu;
  var m;
  while ((m = re.exec(masked)) !== null) {
    if (!m[2]) {
      if (HINT_WORDS.includes(m[3])) continue;
      var parameters = m[4].trim() ? splitParamsText(m[4]) : [];
      if (parameters.some(function (parameter) { return !/^.+\s+[\p{L}_][\p{L}\p{N}_]*(?:\s*=[\s\S]*)?$/u.test(parameter.trim()); })) continue;
      if (!m[1] && !m[4].trim() && /[\r\n]/.test(m[5])) continue;
    }
    var start = m.index + (m[0].charAt(0) === '\n' ? 1 : 0);
    var closeParen = re.lastIndex - m[6].length - m[5].length - 1;
    var openParen = closeParen - m[4].length - 1;
    var ret = m[2] || '无';
    if (m[1].includes('异步')) ret = ret === '无' ? '任务' : '任务<' + ret + '>';
    var d = {
      name: m[3], ret: ret, paramsText: text.slice(openParen + 1, closeParen),
      start: start, openParen: openParen, closeParen: closeParen, bodyOpen: -1, bodyClose: -1
    };
    if (m[6] === '{') {
      d.bodyOpen = re.lastIndex - 1;
      d.bodyClose = editorBlockEnds(cache, masked).get(d.bodyOpen) ?? text.length;
    } else {
      d.bodyOpen = closeParen + 1;
      d.bodyClose = text.indexOf('\n', closeParen + 1);
      if (d.bodyClose < 0) d.bodyClose = text.length;
    }
    out.push(d);
    re.lastIndex = closeParen + 1;
  }
  return cache.bodyDeclarations = out;
}

function splitParamsText(text) {
  var out = [], depth = 0, start = 0;
  for (var i = 0; i < text.length; i++) {
    var ch = text.charAt(i);
    if (ch === '<' || ch === '[' || ch === '(') depth++;
    else if (ch === '>' || ch === ']' || ch === ')') depth--;
    else if (ch === ',' && depth === 0) {
      out.push(text.slice(start, i));
      start = i + 1;
    }
  }
  out.push(text.slice(start));
  return out;
}
