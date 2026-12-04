// Csay 编辑器：括号、引号和注释补全。
var editingPairs = Object.assign({
  '(': ')', '（': '）',
  '[': ']', '［': '］', '【': '】',
  '{': '}', '｛': '｝', '「': '」'
}, csayQuotePairs);
var editingClosers = new Set(Object.values(editingPairs));

function editingContext(editor, pos) {
  var mode = editor.getMode();
  var state = pos.line === editor.firstLine()
    ? CodeMirror.startState(mode)
    : CodeMirror.copyState(mode, editor.getStateAfter(pos.line - 1, true));
  var prefix = editor.getLine(pos.line).slice(0, pos.ch);
  if (!prefix) {
    state.lineComment = false;
    if (state.quote !== '"""') state.quote = '';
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

function editingComplete(editor, text) {
  if (!SETTINGS.autoClose || editor.getMode().name !== 'csay' || !text || editor.somethingSelected()) return;
  var cur = editor.getCursor();
  var line = editor.getLine(cur.line);
  var before = line.slice(0, cur.ch);
  if (!before.endsWith(text)) return;
  var after = line.slice(cur.ch);
  var typed = text.charAt(text.length - 1);

  // 文档注释保留 ASCII ///，供悬浮信息识别。
  if (typed === '/' && /^\s*\/\/\/$/.test(before)) {
    var indent = before.match(/^\s*/)[0];
    var start = { line: cur.line, ch: 0 };
    var startContext = editingContext(editor, start);
    if (startContext.blockComment || startContext.quote) return;
    var template = indent + '/// <summary>\n' + indent + '/// \n' + indent + '/// </summary>';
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
  if (editingClosers.has(typed) && after.charAt(0) === typed) {
    editingReplace(editor, '', from, cur, cur);
  } else if (!context.quote && closer && after.charAt(0) !== closer) {
    editingReplace(editor, closer, cur, cur, cur);
  }
}

function bindCsayEditing(editor) {
  var editingComposition = null;
  var input = editor.getInputField();
  input.addEventListener('compositionstart', function () {
    editingComposition = { doc: editor.getDoc() };
    cancelCsayHintRefresh(editor);
    editor.closeHint();
  });
  input.addEventListener('compositionend', function (event) {
    var composition = editingComposition;
    var text = event.data;
    // 等 CodeMirror 读完输入法的提交，再配对符号和补全名称。
    setTimeout(function () {
      if (!composition || editingComposition !== composition) return;
      editingComposition = null;
      if (editor.getDoc() !== composition.doc) return;
      editingComplete(editor, text);
      if (text) queueCsayHint(editor);
    }, 0);
  });
  input.addEventListener('blur', function () {
    editingComposition = null;
    cancelCsayHintRefresh(editor);
  });
  input.addEventListener('keydown', function (event) {
    if (event.key === 'Escape') cancelCsayHintRefresh(editor);
  });
  editor.on('inputRead', function (editor, change) {
    if (editingComposition || change.origin !== '+input') return;
    editingComplete(editor, change.text.join('\n'));
  });
  editor.on('changes', function (editor, changes) {
    if (editingComposition) return;
    if (changes.some(function (change) { return ['+input', '+delete', 'paste', 'cut', 'undo', 'redo'].includes(change.origin); })) {
      queueCsayHint(editor);
    } else {
      cancelCsayHintRefresh(editor);
      editor.closeHint();
    }
  });
  editor.on('cursorActivity', handleCsayHintCursor);
}
