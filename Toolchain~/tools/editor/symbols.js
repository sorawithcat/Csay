// Csay 编辑器：symbols.js
function showBuiltin(name) {
  var detail = HINT_DETAIL[name] !== undefined ? HINT_DETAIL[name] : '';
  var desc = HINT_DESC[name] || '内建函数由运行时提供';
  askConfirm('内建函数 ' + name, name + '(' + detail + ')\n' + desc + '\n\n内建函数由 src/stdlib.ts 注册、src/codegen.ts 生成，不能像普通函数一样跳转到定义。');
  setStatus('内建函数：' + name, 'ok');
}

function symbolRequest(kind, pos) {
  var t = current();
  if (!t || t.preview) return;
  if (kind === 'definition') {
    var w = cursorWord();
    if (w && HINT_DETAIL[w] !== undefined) { showBuiltin(w); return; }
  }
  var url = kind === 'references' ? '/api/references' : '/api/definition';
  var original = t.path, revision = t.checkRevision;
  setStatus(kind === 'references' ? '查找引用…' : '查找定义…');
  requestEditorSource(t, t.doc.getValue(), undefined, url, { line: pos.line, character: pos.ch }, WORKSPACE || TREE_ROOT || '')
    .then(function (d) {
      if (current() !== t || t.path !== original || t.checkRevision !== revision) return;
      if (kind === 'references') {
        showReferences(d);
        return;
      }
      if (!d.found || !d.definition) {
        var api = unityFunctionHint(t.unitySource, w);
        if (api) {
          askConfirm('Unity 函数 ' + w, w + '(' + api.params + ') : ' + api.ret);
          setStatus('Unity 函数：' + w, 'ok');
          return;
        }
        setStatus('没有找到「' + (d.name || '当前名字') + '」的定义', 'err');
        return;
      }
      openLocation(d.definition.file, d.definition.line, d.definition.col);
    })
    .catch(function (e) { setStatus('符号查找失败：' + e, 'err'); });
}

function clearSymbolHighlights(editor) {
  var state = editor.state.csayHighlights;
  if (!state) return;
  editor.state.csayHighlights = null;
  clearTimeout(state.timer);
  state.request?.abort();
  editor.operation(function () { state.marks.forEach(mark => mark.clear()); });
}

function symbolPositionIndex(positions, line, ch) {
  var low = 0, high = positions.length;
  while (low < high) {
    var mid = (low + high) >> 1;
    var point = positions[mid];
    if (point[0] < line || point[0] === line && point[1] < ch) low = mid + 1;
    else high = mid;
  }
  return low;
}

function paintSymbolHighlights(editor) {
  var state = editor.state.csayHighlights;
  if (!state?.positions?.length) return;
  var { from, to } = editor.getViewport();
  if (from === state.from && to === state.to) return;
  state.from = from;
  state.to = to;
  var positions = state.positions, low = symbolPositionIndex(positions, from, 0);
  editor.operation(function () {
    state.marks.forEach(mark => mark.clear());
    state.marks = [];
    for (var i = low; i < positions.length && positions[i][0] < to; i++) {
      var [line, ch, kind] = positions[i];
      state.marks.push(editor.markText({ line, ch }, { line, ch: ch + state.word.length },
        { className: kind === 3 ? 'csay-symbol-write' : 'csay-symbol-read' }));
    }
  });
}

function scheduleSymbolHighlights(editor) {
  var t = editor.state.csayTab;
  var checked = t?.checkedDocument;
  if (!SETTINGS.symbolHighlights || !checked || t.preview || checked.path !== t.path ||
      t.problems?.state !== 'ready' || editor.getDoc() !== t.doc || !t.doc.isClean(checked.generation) ||
      editor.somethingSelected()) return clearSymbolHighlights(editor);
  var pos = editor.getCursor();
  var hit = csayIdentifierAt(editor.getLine(pos.line), pos.ch);
  if (!hit || editorHintWords.has(hit.word)) return clearSymbolHighlights(editor);
  var old = editor.state.csayHighlights;
  if (old?.checked === checked && old.word === hit.word) {
    if (old.line === pos.line && old.start === hit.start) return;
    if (old.positions) {
      var point = old.positions[symbolPositionIndex(old.positions, pos.line, hit.start)];
      if (point && point[0] === pos.line && point[1] === hit.start) return;
    }
  }
  clearSymbolHighlights(editor);
  var state = editor.state.csayHighlights = { checked, line: pos.line, start: hit.start, word: hit.word, marks: [] };
  state.timer = setTimeout(async function () {
    if (state !== editor.state.csayHighlights) return;
    state.request = new AbortController();
    try {
      var data = await requestEditorSource(t, checked.text, state.request.signal, '/api/highlights',
        { line: pos.line, character: hit.start });
      if (state !== editor.state.csayHighlights || t.checkedDocument !== checked ||
          t.path !== checked.path || !t.doc.isClean(checked.generation) || data.name !== hit.word) return;
      state.positions = data.positions;
      paintSymbolHighlights(editor);
    } catch (error) {
      if (!state.request.signal.aborted) {
        clearSymbolHighlights(editor);
        console.warn('引用高亮失败', error);
      }
    }
  }, 140);
}
function cursorWord() {
  var c = cm.getCursor();
  var line = cm.getLine(c.line) || '';
  return csayIdentifierAt(line, c.ch)?.word || '';
}
function escapeRegExp(text) { return String(text).replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }
function renameDraftEdit(before, offsets, word, next) {
  var start = offsets[0], end = start, parts = [];
  for (var at of offsets) {
    if (at < end || !before.startsWith(word, at)) throw new Error('名字位置已改变，请重新选择');
    parts.push(before.slice(end, at), next);
    end = at + word.length;
  }
  return { start, end, insert: parts.join('') };
}

function renameSymbol(editor) {
  var view = editor?.state?.csayTab ? editor : cm;
  var t = view.state.csayTab || current();
  if (!t || t.preview || t.readOnly) return;
  var pos = view.getCursor();
  var word = csayIdentifierAt(t.doc.getLine(pos.line) || '', pos.ch)?.word;
  if (!word) { setStatus('把光标放在要重命名的名字上', 'err'); return; }
  if (HINT_WORDS.indexOf(word) >= 0 || HINT_TYPE_NAMES.indexOf(word) >= 0) {
    setStatus('不能重命名关键字或内建类型', 'err');
    return;
  }
  var path = t.path, generation = t.doc.changeGeneration();
  return askText('重命名符号', '把「' + word + '」改为：', word).then(async function (next) {
    if (!next || next === word) return;
    if (!new RegExp('^' + CsayLexical.identifier + '$', 'u').test(next)) {
      setStatus('名字只能由字母、数字、下划线或汉字组成，且不能以数字开头', 'err');
      return;
    }
    if (HINT_WORDS.indexOf(next) >= 0 || HINT_TYPE_NAMES.indexOf(next) >= 0) {
      setStatus('不能使用关键字或内建类型作为名字', 'err');
      return;
    }
    if (!TABS.includes(t) || t.path !== path || !t.doc.isClean(generation)) throw new Error('源码已改变，请重新选择');
    var workspace = WORKSPACE || TREE_ROOT || '';
    var snapshots = new Map(), openFiles = Object.create(null);
    var staged = false;
    for (var tab of TABS) {
      if (tab.preview || (tab !== t && workspace && !under(tab.path, workspace))) continue;
      snapshots.set(editorPathKey(tab.path), { tab, generation: tab.doc.changeGeneration(), saved: tab.savedContent });
      // 收到外部更改通知时，diskStamp 已是新版，但标签还保留旧文。
      openFiles[tab.path] = tab.diskChange ? false : tab.diskStamp || null;
      if (tab.dirty || tab.pendingSave) staged = true;
    }
    setStatus('重命名中…');
    var d = await requestEditorSource(t, t.doc.getValue(), undefined, staged ? '/api/plan-rename-symbol' : '/api/rename-symbol',
      { line: pos.line, character: pos.ch }, workspace, { next, openFiles });
    var edits = [], review = false;
    var opened = new Map(TABS.map(item => [editorPathKey(item.path), item]));
    for (var change of d.changed) {
      var key = editorPathKey(change.file), snapshot = snapshots.get(key), target = opened.get(key);
      if (!snapshot && !target && !staged) continue;
      if (target ? !snapshot || target !== snapshot.tab || target.pendingSave || target.readOnly || target.diskChange ||
          target.savedContent !== snapshot.saved || !target.doc.isClean(snapshot.generation) : !change.tab) {
        if (staged) throw new Error('文件在改名期间已改变，请重新操作：' + change.file);
        review = true;
        continue;
      }
      var before = target ? target.doc.getValue() : change.tab.content.replace(/\r\n?/g, '\n');
      var edit = staged ? renameDraftEdit(before, change.offsets, word, next) :
        editorTextEdit(before, change.content.replace(/\r\n?/g, '\n'));
      edits.push({ target, change, edit });
    }
    for (var item of edits) {
      var file = item.target || addTab(item.change.tab, null, true);
      if (!staged) {
        file.savedContent = item.change.content;
        file.diskStamp = item.change.diskStamp;
        file.timelineError = item.change.timelineError;
      }
      var doc = file.doc, cursor = doc.getCursor(), edit = item.edit;
      doc.replaceRange(edit.insert, doc.posFromIndex(edit.start), doc.posFromIndex(edit.end), 'renameSymbol');
      doc.setCursor(cursor);
      syncTabDirty(file);
      if (!staged) refreshSavedTimeline(file);
    }
    renderTabs();
    if (staged) saveSession();
    var message = '已重命名 ' + d.count + ' 处「' + word + '」为「' + next + '」';
    if (staged) message += '，涉及 ' + edits.length + ' 个标签。Ctrl+Shift+S 保存全部更改';
    if (review) message += '。改名期间有标签发生变化，请核对磁盘版本';
    var timelineFailure = d.changed.find(change => change.timelineError);
    if (timelineFailure) message += '。' + timelineFailure.timelineError;
    setStatus(message, timelineFailure ? 'err' : review ? '' : 'ok');
  }).catch(function (e) { setStatus('重命名失败：' + e.message, 'err'); });
}
function formatSelection() {
  var t = current();
  if (!t || t.preview) return;
  var version = t.doc.changeGeneration();
  var sel = cm.listSelections()[0];
  if (!sel) return;
  var from = sel.from().line, to = sel.to().line;
  if (to > from && !sel.to().ch) to--;
  var begin = { line: from, ch: 0 }, end = { line: to, ch: t.doc.getLine(to).length };
  var selection = { start: t.doc.indexFromPos(begin), end: t.doc.indexFromPos(end) };
  setStatus('格式化选中区域…');
  return requestFormat(t.doc.getValue(), selection).then(function (d) {
    if (!d.ok) { setStatus('排版前请先修复语法错误：' + d.error, 'err'); return; }
    if (d.selection?.start !== selection.start || d.selection?.end !== selection.end) {
      setStatus('排版选区不匹配，请刷新编辑器后重试。', 'err');
      return;
    }
    if (!t.doc.isClean(version) || !TABS.includes(t)) return;
    if (t.doc.getRange(begin, end) === d.content) { setStatus('格式已符合设置'); return; }
    t.doc.replaceRange(d.content, begin, end, '+format');
    setStatus('已格式化第 ' + (from + 1) + '–' + (from + d.content.split('\n').length) + ' 行');
  }).catch(function (e) { setStatus('格式化失败：' + e, 'err'); });
}

function formatDocument() {
  var t = current();
  if (!t || t.preview) return;
  var version = t.doc.changeGeneration();
  setStatus('格式化整个文件…');
  requestFormat(cm.getValue()).then(function (d) {
    if (!d.ok) { setStatus('格式化失败：' + d.error, 'err'); return; }
    if (!t.doc.isClean(version) || !TABS.includes(t)) return;
    if (d.content === t.doc.getValue()) { setStatus('格式已符合设置'); return; }
    replaceTabText(t, d.content);
    setStatus('已格式化整个文件', 'ok');
  }).catch(function (e) { setStatus('格式化失败：' + e, 'err'); });
}
function editorMenu(pos) {
  if (cm.getOption('readOnly')) return [
    menuItem('复制', function () { cm.execCommand('copy'); }, false, 'Ctrl+C'),
    menuItem('全选', function () { cm.execCommand('selectAll'); }, false, 'Ctrl+A')
  ];
  var csaySource = cm.getMode().name === 'csay';
  var items = [];
  if (csaySource) {
    var problems = problemContextItems(current(), pos);
    if (problems.length) items.push(...problems, menuSep());
    if (!cm.somethingSelected() && canInsertInterpolation(cm, cm.getCursor())) {
      items.push(menuItem('插入表达式', function () { insertInterpolation(cm); }, false, 'Ctrl+Alt+I'));
    }
    if (cursorWord()) {
      items.push(menuItem('转到定义', function () { symbolRequest('definition', pos); }, false, 'F12'));
      items.push(menuItem('查找引用', function () { symbolRequest('references', pos); }, false, 'Shift+F12'));
      items.push(menuItem('重命名符号', renameSymbol, false, 'F2'));
      items.push(menuSep());
    }
    items.push(menuItem('格式化整个文件', formatDocument, false, 'Shift+Alt+F'));
    items.push(menuItem('格式化选中行', formatSelection, false, 'Ctrl+Alt+F'));
    items.push(menuSep());
  }
  items.push(menuItem('撤销', function () { cm.undo(); }, false, 'Ctrl+Z'));
  items.push(menuItem('重做', function () { cm.redo(); }, false, 'Ctrl+Y'));
  items.push(menuSep());
  items.push(menuItem('剪切', function () { cm.execCommand('cut'); }, false, 'Ctrl+X'));
  items.push(menuItem('复制', function () { cm.execCommand('copy'); }, false, 'Ctrl+C'));
  items.push(menuItem('粘贴', function () { cm.execCommand('paste'); }, false, 'Ctrl+V'));
  items.push(menuItem('全选', function () { cm.execCommand('selectAll'); }, false, 'Ctrl+A'));
  items.push(menuSep());
  items.push(menuItem('保存', function () { doSave(false); }, false, 'Ctrl+S'));
  if (csaySource && !currentUnityProject() && !(current() && current().unityProject)) {
    items.push(menuItem('运行', doRun, false, 'Ctrl+Enter'));
  }
  return items;
}
