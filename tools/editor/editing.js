// Csay 编辑器：括号、引号和注释补全。
var editingPairs = Object.assign({
  '(': ')', '（': '）',
  '[': ']', '［': '］', '【': '】',
  '{': '}', '｛': '｝', '「': '」'
}, csayQuotePairs);
var editingClosers = new Set(Object.values(editingPairs));

function canInsertInterpolation(editor, pos) {
  if (editor.getOption('readOnly') || editor.getMode().name !== 'csay' || editor.listSelections().length !== 1) return false;
  var state = editingContext(editor, pos);
  var escapes = /\\+$/.exec(editor.getLine(pos.line).slice(0, pos.ch));
  return /^["”＂]$/.test(state.quote) && (!escapes || escapes[0].length % 2 === 0);
}

function insertInterpolation(editor) {
  var pos = editor.getCursor();
  if (editor.somethingSelected() || !canInsertInterpolation(editor, pos)) return CodeMirror.Pass;
  editingReplace(editor, '{}', pos, pos, { line: pos.line, ch: pos.ch + 1 });
}

function editingContext(editor, pos) {
  var mode = editor.getMode();
  var state = pos.line === editor.firstLine()
    ? CodeMirror.startState(mode)
    : CodeMirror.copyState(mode, editor.getStateAfter(pos.line - 1, true));
  var prefix = editor.getLine(pos.line).slice(0, pos.ch);
  if (!prefix) {
    mode.blankLine(state);
    return state;
  }
  var stream = new CodeMirror.StringStream(prefix);
  while (!stream.eol()) {
    stream.start = stream.pos;
    mode.token(stream, state);
  }
  return state;
}

function editingReplace(editor, text, from, to, cursor) {
  editor.operation(function () {
    editor.replaceRange(text, from, to, '+input');
    if (cursor) editor.setCursor(cursor);
  });
}

function convertTypedCornerBraces(editor, line, cursor, text) {
  if (!SETTINGS.convertCornerBraces || !/[「」]/.test(text)) return text;
  var start = cursor.ch - text.length;
  var mode = editor.getMode();
  var state = editingContext(editor, { line: cursor.line, ch: 0 });
  var stream = new CodeMirror.StringStream(line.slice(0, cursor.ch), editor.getOption('tabSize'));
  var converted = text.split('');
  while (!stream.eol()) {
    stream.start = stream.pos;
    var type = mode.token(stream, state);
    if (stream.start < start || stream.pos !== stream.start + 1 || (type && !type.startsWith('rainbow-bracket-'))) continue;
    var symbol = line[stream.start];
    if (symbol === '「' || symbol === '」') converted[stream.start - start] = csayCodeAliases[symbol];
  }
  return converted.join('');
}

function expandEditorBraces(editor) {
  if (!SETTINGS.expandBracesOnEnter || editor.getOption('readOnly') || editor.getMode().name !== 'csay' ||
      editor.state.csayComposition || editor.somethingSelected() || editor.listSelections().length !== 1) return CodeMirror.Pass;
  var cursor = editor.getCursor();
  var line = editor.getLine(cursor.line);
  var opening = /[{｛「][ \t]*$/.exec(line.slice(0, cursor.ch));
  var closing = /^([ \t]*)([}｝」]|$)/.exec(line.slice(cursor.ch));
  if (!opening || !closing) return CodeMirror.Pass;
  var state = editingContext(editor, { line: cursor.line, ch: opening.index });
  if (state.quote || state.blockComment || state.lineComment) return CodeMirror.Pass;
  var indent = /^[ \t]*/.exec(line)[0];
  var innerIndent = indent + ' '.repeat(editor.getOption('indentUnit'));
  editingReplace(editor, '\n' + innerIndent + (closing[2] ? '\n' + indent : ''),
    { line: cursor.line, ch: opening.index + 1 }, { line: cursor.line, ch: cursor.ch + closing[1].length },
    { line: cursor.line + 1, ch: innerIndent.length });
}

function editingComplete(editor, text) {
  if ((!SETTINGS.autoClose && !SETTINGS.convertCornerBraces) || editor.getMode().name !== 'csay' || !text ||
      editor.somethingSelected() || editor.listSelections().length !== 1) return;
  var cur = editor.getCursor();
  var line = editor.getLine(cur.line);
  var before = line.slice(0, cur.ch);
  if (!before.endsWith(text)) return;
  var after = line.slice(cur.ch);
  var converted = convertTypedCornerBraces(editor, line, cur, text);
  var convertedLast = text.at(-1) !== converted.at(-1);
  if (converted !== text) {
    var inputStart = { line: cur.line, ch: cur.ch - text.length };
    editingReplace(editor, converted, inputStart, cur, cur);
    before = before.slice(0, inputStart.ch) + converted;
  }
  if (!SETTINGS.autoClose) return;
  text = converted;
  var typed = text.charAt(text.length - 1);

  var docComment = /^([ \t]*)([/／]{3})$/.exec(before);
  if (docComment) {
    var indent = docComment[1];
    var marker = docComment[2];
    var start = { line: cur.line, ch: 0 };
    var startContext = editingContext(editor, start);
    if (startContext.blockComment || startContext.quote) return;
    var template = indent + marker + ' <summary>\n' + indent + marker + ' \n' + indent + marker + ' </summary>';
    editingReplace(editor, template, start, cur, { line: cur.line + 1, ch: indent.length + 4 });
    return;
  }

  var block = (typed === '*' || typed === '＊') && before.match(/([/／])([*＊])$/);
  if (block && !/^[*＊][/／]/.test(after)) {
    var blockContext = editingContext(editor, { line: cur.line, ch: cur.ch - 2 });
    if (!blockContext.blockComment && !blockContext.lineComment && !blockContext.quote) {
      editingReplace(editor, ' ' + block[2] + block[1], cur, cur, cur);
    }
    return;
  }

  var closer = editingPairs[typed];
  if (!closer && !editingClosers.has(typed)) return;
  var from = { line: cur.line, ch: cur.ch - 1 };
  var context = editingContext(editor, from);
  if (context.blockComment || context.lineComment || (context.quote && context.quote !== typed)) return;
  var next = after.charAt(0);
  if (convertedLast && (typed === '{' || typed === '}')) next = csayCodeAliases[next] || next;
  if (editingClosers.has(typed) && next === typed) {
    editingReplace(editor, '', from, cur, cur);
  } else if (!context.quote && closer && next !== closer) {
    editingReplace(editor, closer, cur, cur, cur);
  }
}

function bindCsayEditing(editor) {
  editor.addKeyMap({ Enter: expandEditorBraces });
  var input = editor.getInputField();
  input.addEventListener('compositionstart', function () {
    hideCallSignature(editor);
    editor.state.csayComposition = { doc: editor.getDoc() };
    cancelCsayHintRefresh(editor);
    editor.closeHint();
  });
  input.addEventListener('compositionend', function (event) {
    var composition = editor.state.csayComposition;
    var text = event.data;
    // 等 CodeMirror 读完输入法的提交，再配对符号和补全名称。
    setTimeout(function () {
      if (!composition || editor.state.csayComposition !== composition) return;
      editor.state.csayComposition = null;
      if (editor.getDoc() !== composition.doc) return;
      editingComplete(editor, text);
      queueCallSignature(editor, text);
      if (text) queueCsayHint(editor);
    }, 0);
  });
  input.addEventListener('blur', function () {
    editor.state.csayComposition = null;
    cancelCsayHintRefresh(editor);
  });
  input.addEventListener('keydown', function (event) {
    if (event.key === 'Escape') {
      hideCallSignature(editor);
      cancelCsayHintRefresh(editor);
    }
  });
  editor.on('keydown', function (editor, event) {
    if (editor.state.csayComposition || event.isComposing || event.keyCode === 229) event.codemirrorIgnore = true;
  });
  editor.on('inputRead', function (editor, change) {
    if (editor.state.csayComposition || change.origin !== '+input') return;
    var text = change.text.join('\n');
    editingComplete(editor, text);
    queueCallSignature(editor, text);
  });
  editor.on('changes', function (editor, changes) {
    if (editor.state.csayComposition) return;
    if (changes.some(function (change) { return ['+input', '+delete', 'paste', 'cut', 'undo', 'redo'].includes(change.origin); })) {
      queueCsayHint(editor);
    } else {
      cancelCsayHintRefresh(editor);
      editor.closeHint();
    }
  });
  editor.on('cursorActivity', handleCsayHintCursor);
}

function bindBraceGuides(editor) {
  var wrapper = editor.getWrapperElement();
  var layer = document.createElement('div');
  layer.className = 'csay-brace-guides';
  layer.setAttribute('aria-hidden', 'true');
  wrapper.appendChild(layer);
  var frame = 0;

  function openers(line) {
    var result = new Map();
    if (line < editor.firstLine()) return result;
    for (var block = editor.getStateAfter(line).bracket; block; block = block.parent) {
      if (block.guideIndent !== null) result.set(block.guideIndent, block);
    }
    return result;
  }

  function render() {
    frame = 0;
    if (!wrapper.isConnected || !SETTINGS.braceGuides || editor.getMode().name !== 'csay' || !wrapper.clientHeight) {
      layer.replaceChildren();
      return;
    }
    var rect = wrapper.getBoundingClientRect();
    var gutterRight = editor.getGutterElement().getBoundingClientRect().right;
    var viewport = editor.getViewport();
    var lineHeight = editor.defaultTextHeight();
    var charWidth = editor.defaultCharWidth();
    var spans = new Map();
    var before = openers(viewport.from - 1);
    var pos = CodeMirror.Pos;
    for (var line = viewport.from; line < viewport.to; line++) {
      var after = openers(line);
      if (before.size || after.size) {
        var start = editor.charCoords(pos(line, 0), 'window');
        var end = line < editor.lastLine() ? editor.charCoords(pos(line + 1, 0), 'window').top
          : editor.charCoords(pos(line, editor.getLine(line).length), 'window').bottom;
        for (var indent of new Set([...before.keys(), ...after.keys()])) {
          var left = start.left + indent * charWidth - 1;
          if (left < gutterRight || left >= rect.right) continue;
          var top = before.has(indent) ? start.top : editor.charCoords(pos(line, after.get(indent).column), 'window').top + lineHeight / 2;
          var bottom = after.has(indent) ? end : start.top + lineHeight / 2;
          top = Math.max(top, rect.top) - rect.top;
          bottom = Math.min(bottom, rect.bottom) - rect.top;
          if (bottom <= top) continue;
          var x = Math.round(left - rect.left);
          if (!spans.has(x)) spans.set(x, []);
          var segments = spans.get(x);
          var previous = segments.at(-1);
          if (previous && top <= previous.bottom) previous.bottom = Math.max(previous.bottom, bottom);
          else segments.push({ top: top, bottom: bottom });
        }
      }
      before = after;
    }
    var fragment = document.createDocumentFragment();
    spans.forEach(function (segments, x) {
      segments.forEach(function (segment) {
        var guide = document.createElement('span');
        guide.style.left = x + 'px';
        guide.style.top = segment.top + 'px';
        guide.style.height = (segment.bottom - segment.top) + 'px';
        fragment.appendChild(guide);
      });
    });
    layer.replaceChildren(fragment);
  }

  function schedule() {
    if (!frame) frame = requestAnimationFrame(render);
  }
  for (var event of ['update', 'scroll', 'refresh', 'swapDoc']) editor.on(event, schedule);
  schedule();
}
