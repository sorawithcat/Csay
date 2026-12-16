var problemTab = null;
var problemFilters = { error: true, warning: true };
var problemHover = null;
var problemHoverTimer = 0;

document.querySelectorAll('[data-problem-filter]').forEach(function (button) {
  button.addEventListener('click', function () {
    var type = button.dataset.problemFilter;
    setProblemVisibility(type, !problemFilters[type]);
    collapseTabStrips();
    tab('p');
  });
});

function setProblemVisibility(type, visible) {
  problemFilters[type] = visible;
  renderProblems();
}

function editorSourceBuffers(except, references, scope) {
  var buffers = Object.create(null);
  TABS.forEach(function (t) {
    if (t === except || !t.dirty || t.preview || (scope && !under(t.path, scope))) return;
    var checked = t.checkedDocument;
    if (references && checked && checked.path === t.path && checked.text.length >= 512 && t.doc.isClean(checked.generation)) {
      references.push(checked);
    } else buffers[t.path] = t.doc.getValue();
  });
  return buffers;
}

// 按 UTF-16 偏移比较最终文档，覆盖输入法、撤销以及一次操作里的多处替换。
function editorTextEdit(before, after) {
  var start = 0, end = before.length, last = after.length;
  var limit = Math.min(end, last);
  while (start + 1024 <= limit && after.slice(start, start + 1024) === before.slice(start, start + 1024)) start += 1024;
  while (start < limit && before.charCodeAt(start) === after.charCodeAt(start)) start++;
  while (end - start >= 1024 && last - start >= 1024 && after.slice(last - 1024, last) === before.slice(end - 1024, end)) {
    end -= 1024;
    last -= 1024;
  }
  while (end > start && last > start && before.charCodeAt(end - 1) === after.charCodeAt(last - 1)) {
    end--;
    last--;
  }
  return { start, end, insert: after.slice(start, last) };
}

async function requestSourceCheck(t, text, signal) {
  return requestEditorSource(t, text, signal, '/api/check');
}

async function requestEditorSource(t, text, signal, endpoint, position, workspace, rename) {
  var prior = t.checkedDocument;
  var references = [];
  var buffers = editorSourceBuffers(t, references, rename && workspace);
  var body = { file: t.path, buffers, position, workspace, documentVersion: prior?.version || '', ...rename };
  if (endpoint === '/api/check') {
    body.sourceVersion = t.sourceContext?.version || '';
    if (prior?.variableVersion && prior.path === t.path) body.variableVersion = prior.variableVersion;
  }
  if (references.length) body.bufferVersions = Object.fromEntries(references.map(item => [item.path, item.version]));
  if (prior && prior.path === t.path && text.length >= 512) body.edit = prior.text === text
    ? { start: 0, end: 0, insert: '' } : editorTextEdit(prior.text, text);
  else body.text = text;
  for (;;) {
    var response = await fetch(endpoint, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body), signal: signal
    });
    var data = await response.json();
    if (response.status === 409 && data.needText && (body.edit || body.bufferVersions)) {
      for (var ref of references) buffers[ref.path] = ref.text;
      delete body.bufferVersions;
      delete body.edit;
      body.text = text;
      body.documentVersion = '';
      continue;
    }
    if (!response.ok || data.error) throw new Error(data.error || '未收到编辑器服务的结果。');
    return data;
  }
}

function selectProblemTab(t) {
  problemTab = t && !t.preview ? t : null;
  renderProblems();
}

function clearProblemMarks(t) {
  if (problemHover?.tab === t) hideProblemHover();
  if (!t.problemMarks?.length) return;
  function clearMarks() { t.problemMarks.forEach(function (mark) { mark.clear(); }); }
  var editor = t.doc.getEditor();
  if (editor) editor.operation(clearMarks);
  else clearMarks();
  t.problemMarks = [];
}

function scheduleCheck(t) {
  if (!t || t.preview) return;
  var editor = t.doc.getEditor();
  if (editor) clearSymbolHighlights(editor);
  clearTimeout(t.checkTimer);
  t.checkRequest?.abort();
  var revision = t.checkRevision = (t.checkRevision || 0) + 1;
  if (t.problems?.state !== 'pending') {
    clearProblemMarks(t);
    t.problems = { state: 'pending' };
    if (problemTab === t) renderProblems();
  }
  var size = t.docSize;
  var delay = t.checkedDocument?.variableVersion
    ? Math.min(350, Math.max(16, t.checkDuration))
    : Math.max(40, Math.min(350, Math.max(size / 1500, t.checkDuration || 0)));
  t.checkTimer = setTimeout(function () { checkSourceTab(t, revision); }, delay);
}

function queueEditorSourceCheck(t) {
  if (t.preview) return;
  scheduleCheck(t);
  recheckDependencies(t.path, t);
}

function recheckDependencies(path, except, includeChildren) {
  var pathKey = editorPathKey(path);
  TABS.forEach(function (entry) {
    if (entry === except || !entry.checkFiles) return;
    if (entry.checkFiles.has(pathKey) || (includeChildren && Array.from(entry.checkFiles).some(function (file) { return under(file, path); }))) {
      scheduleCheck(entry);
    }
  });
}

async function checkSourceTab(t, revision) {
  if (!TABS.includes(t) || t.preview || t.checkRevision !== revision) return;
  var started = performance.now();
  var request = t.checkRequest = new AbortController();
  var path = t.path;
  var text = t.doc.getValue();
  var versions = new Map(TABS.filter(function (tab) { return tab !== t && !tab.preview; }).map(function (tab) {
    return [editorPathKey(tab.path), { tab: tab, generation: tab.doc.changeGeneration(), dirty: tab.dirty }];
  }));
  function isCurrent() {
    return !request.signal.aborted && t.checkRevision === revision && t.path === path && !t.preview && TABS.includes(t);
  }
  try {
    var data = await requestSourceCheck(t, text, request.signal);
    if (!isCurrent()) return;
    var duration = performance.now() - started;
    t.checkDuration = t.checkedDocument ? duration : Math.min(40, duration);
    t.checkFiles = new Set((data.files || []).map(editorPathKey));
    var changedDependency = TABS.some(function (tab) {
      if (tab === t || tab.preview || !t.checkFiles.has(editorPathKey(tab.path))) return false;
      var previous = versions.get(editorPathKey(tab.path));
      return previous ? previous.tab !== tab || !tab.doc.isClean(previous.generation) || tab.dirty !== previous.dirty : tab.dirty;
    });
    var closedDependency = Array.from(versions).some(function ([file, entry]) {
      return entry.dirty && t.checkFiles.has(file) && !TABS.includes(entry.tab);
    });
    if (changedDependency || closedDependency) { scheduleCheck(t); return; }
    t.diskInputs = data.diskInputs || [];
    t.unitySource = data.unitySource;
    if (t.unitySource && typeof UNITY_FUNCTIONS === 'undefined') loadUnityHints();
    // 语法未闭合时只保留上次有效表作为同步基准，补全和悬浮仍按当前正文计算。
    var prior = t.checkedDocument?.path === path ? t.checkedDocument : null;
    var variables = data.variableEdit === undefined
      ? data.variables && new CsayVariableRows(data.variables)
      : prior.rows.updated(data.variableEdit);
    var generation = t.doc.changeGeneration();
    t.checkedDocument = data.documentVersion && {
      path, text, generation, version: data.documentVersion,
      rows: variables || prior?.rows, variableVersion: data.variableVersion || prior?.variableVersion
    };
    t.checkedVariables = variables && { generation, values: variables };
    if (data.sources) t.sourceContext = editorSourceContext(data.sources, t.sourceContext);
    var editor = t.doc.getEditor();
    if (data.sources && editor?.state.csaySignature?.tip && editor.state.csaySignature.revision !== revision) {
      hideCallSignature(editor);
      showCallSignature(editor, false);
    }
    if (data.sources || t.checkedVariables) refreshCsayHintSources(editor);
    publishProblems(t, data.diags);
    if (editor) scheduleSymbolHighlights(editor);
  } catch (error) {
    if (!isCurrent()) return;
    t.problems = { state: 'failed', error: error.message };
    if (problemTab === t) renderProblems();
  } finally {
    if (t.checkRequest === request) t.checkRequest = null;
  }
}

function problemPositions(doc, diagnostic) {
  if (diagnostic.range) {
    return { from: doc.posFromIndex(diagnostic.range.start), to: doc.posFromIndex(diagnostic.range.end) };
  }
  var line = Math.max(doc.firstLine(), Math.min(doc.lastLine(), diagnostic.line - 1));
  var text = doc.getLine(line);
  var col = Array.from(text).slice(0, Math.max(0, diagnostic.col - 1)).join('').length;
  var token = /^[\w\p{Script=Han}]+|^./u.exec(text.slice(col));
  return { from: CodeMirror.Pos(line, col), to: CodeMirror.Pos(line, col + (token ? token[0].length : 0)) };
}

function problemFile(t, diagnostic) {
  return diagnostic.filePath || (!diagnostic.file || diagnostic.file === t.name ? t.path : '');
}

function publishProblems(t, diagnostics) {
  clearProblemMarks(t);
  t.problems = { state: 'ready', diagnostics: diagnostics };
  t.problemMarks = [];
  var editor = t.doc.getEditor();
  if (editor) editor.operation(function () { markSourceProblems(t, diagnostics); });
  else markSourceProblems(t, diagnostics);
  if (problemTab === t) renderProblems();
}

function markSourceProblems(t, diagnostics) {
  diagnostics.forEach(function (diagnostic, index) {
    if (!diagnostic.line || editorPathKey(problemFile(t, diagnostic)) !== editorPathKey(t.path)) return;
    var pos = problemPositions(t.doc, diagnostic);
    var className = 'csay-problem-' + (diagnostic.severity === 'error' ? 'error' : 'warning');
    var marker;
    if (CodeMirror.cmpPos(pos.from, pos.to) === 0) {
      var widget = document.createElement('span');
      widget.className = className + ' csay-problem-anchor';
      widget.dataset.csayProblem = String(index);
      widget.textContent = '\u00a0\u00a0';
      marker = t.doc.setBookmark(pos.from, { widget: widget });
    } else marker = t.doc.markText(pos.from, pos.to, { className: className, attributes: { 'data-csay-problem': String(index) } });
    t.problemMarks.push(marker);
  });
}

function problemFixLabel(fix) {
  if (fix.kind === 'import') return '选择引用文件';
  if (fix.kind === 'remove') return '删除多余的 ' + fix.symbol;
  if (fix.kind === 'replace' && fix.text === ' ') return '改为半角空格';
  if (fix.kind === 'insert' && fix.text === ' ') return '插入空格';
  if (fix.kind === 'replace') return '替换为 ' + fix.text;
  return '补上 ' + fix.text;
}

function hideProblemHover() {
  clearTimeout(problemHoverTimer);
  problemHoverTimer = 0;
  if (!problemHover) return;
  problemHover.element.hidden = true;
  problemHover.tab = null;
  problemHover.diagnostic = null;
}

function queueHideProblemHover() {
  if (problemHover?.tab && !problemHoverTimer) problemHoverTimer = setTimeout(hideProblemHover, 250);
}

function showProblemHover(editor, event) {
  var marker = event.target.closest('[data-csay-problem]');
  var t = editor.state.csayTab;
  var diagnostic = marker && t?.problems?.diagnostics?.[Number(marker.dataset.csayProblem)];
  if (!diagnostic) { queueHideProblemHover(); return false; }
  clearTimeout(problemHoverTimer);
  problemHoverTimer = 0;
  if (problemHover?.tab === t && problemHover.diagnostic === diagnostic) return true;
  if (!problemHover) {
    var element = document.createElement('div');
    element.className = 'problem-hover';
    element.addEventListener('mouseenter', function () {
      clearTimeout(problemHoverTimer);
      problemHoverTimer = 0;
    });
    element.addEventListener('mouseleave', queueHideProblemHover);
    document.body.appendChild(element);
    problemHover = { element: element };
  }
  var box = problemHover.element;
  problemHover.tab = t;
  problemHover.diagnostic = diagnostic;
  var message = document.createElement('div');
  message.className = 'problem-hover-message ' + (diagnostic.severity === 'error' ? 'error' : 'warning');
  message.textContent = diagnostic.message;
  box.replaceChildren(message);
  if (diagnostic.hint) {
    var hint = document.createElement('div');
    hint.className = 'problem-hover-hint';
    hint.textContent = diagnostic.hint;
    box.appendChild(hint);
  }
  if (diagnostic.quickFix) {
    var button = document.createElement('button');
    button.type = 'button';
    button.className = 'problem-fix';
    button.textContent = problemFixLabel(diagnostic.quickFix);
    button.addEventListener('click', function () { hideProblemHover(); applyProblemFix(t.path, diagnostic); });
    box.appendChild(button);
  }
  box.hidden = false;
  var rect = marker.getBoundingClientRect();
  var left = Math.max(8, Math.min(event.clientX, window.innerWidth - box.offsetWidth - 8));
  var top = rect.bottom + 4;
  if (top + box.offsetHeight > window.innerHeight - 8) top = rect.top - box.offsetHeight - 4;
  box.style.left = left + 'px';
  box.style.top = Math.max(8, top) + 'px';
  return true;
}

window.addEventListener('resize', hideProblemHover);
document.addEventListener('keydown', function (event) { if (event.key === 'Escape') hideProblemHover(); });

function renderProblems() {
  var t = problemTab;
  var box = document.getElementById('problemRows');
  var data = t?.problems;
  var diagnostics = data?.diagnostics || [];
  var errors = diagnostics.filter(function (d) { return d.severity === 'error'; }).length;
  setProblemCount('problemErrors', errors, '错误');
  setProblemCount('problemWarnings', diagnostics.length - errors, '警告');
  box.textContent = '';
  if (!t) return;
  if (!diagnostics.length) {
    box.textContent = data?.state === 'failed' ? '检查失败：' + data.error : data?.state === 'ready' ? '没有问题' : '正在检查…';
    return;
  }
  var visible = diagnostics.filter(function (diagnostic) { return problemFilters[diagnostic.severity]; });
  if (!visible.length) { box.textContent = '当前筛选下没有诊断。'; return; }
  var fragment = document.createDocumentFragment();
  visible.forEach(function (diagnostic) {
    var file = problemFile(t, diagnostic);
    var row = document.createElement('div');
    row.className = 'prob problem-row';
    var detail = document.createElement(file ? 'button' : 'span');
    detail.className = 'problem-detail';
    if (file) {
      detail.type = 'button';
      detail.addEventListener('click', function () { locateProblem(file, diagnostic); });
    }
    var severity = document.createElement('span');
    severity.className = 'sev' + (diagnostic.severity === 'error' ? '' : ' warn');
    severity.textContent = diagnostic.severity === 'error' ? '错误' : '警告';
    detail.appendChild(severity);
    var location = (diagnostic.file || t.name) + ' · ' + diagnostic.line + ':' + diagnostic.col;
    detail.append(location + '  ' + diagnostic.message);
    if (diagnostic.hint) {
      var hint = document.createElement('span');
      hint.className = 'hint';
      hint.textContent = diagnostic.hint;
      detail.appendChild(hint);
    }
    row.appendChild(detail);
    if (file && diagnostic.quickFix) {
      var fix = document.createElement('button');
      fix.type = 'button';
      fix.className = 'problem-fix';
      fix.textContent = problemFixLabel(diagnostic.quickFix);
      fix.addEventListener('click', function () { applyProblemFix(file, diagnostic); });
      row.appendChild(fix);
    }
    fragment.appendChild(row);
  });
  box.appendChild(fragment);
}

async function locateProblem(file, diagnostic) {
  if (!await openPath(file)) return null;
  var t = TABS.find(function (tab) { return editorPathKey(tab.path) === editorPathKey(file); });
  if (!t || t.preview) return null;
  var from = problemPositions(t.doc, diagnostic).from;
  gotoLine(from.line + 1, from.ch + 1, t.doc.getEditor());
  return t;
}

function problemAt(t, pos, fixesOnly) {
  var diagnostics = t?.problems?.diagnostics?.filter(function (diagnostic) {
    return (!fixesOnly || diagnostic.quickFix) && editorPathKey(problemFile(t, diagnostic)) === editorPathKey(t.path);
  }) || [];
  return diagnostics.find(function (diagnostic) {
    var range = problemPositions(t.doc, diagnostic);
    return CodeMirror.cmpPos(pos, range.from) >= 0 && CodeMirror.cmpPos(pos, range.to) <= 0;
  }) || diagnostics.find(function (diagnostic) {
    return diagnostic.line === pos.line + 1 || (diagnostic.quickFix && t.doc.posFromIndex(diagnostic.quickFix.start).line === pos.line);
  });
}

function problemContextItems(t, pos) {
  var issue = problemAt(t, pos);
  if (!issue) return [];
  var items = [];
  if (issue.quickFix) items.push(menuItem('快速修复 · ' + problemFixLabel(issue.quickFix), function () {
    applyProblemFix(t.path, issue);
  }, false, 'Ctrl+.'));
  items.push(menuItem('查看问题', function () {
    selectProblemTab(t);
    tab('p');
    if (!problemFilters[issue.severity]) setProblemVisibility(issue.severity, true);
  }));
  return items;
}

function fixProblemAtCursor(editor) {
  var t = editor.state.csayTab;
  if (!t || t.preview || t.readOnly) return CodeMirror.Pass;
  var diagnostic = problemAt(t, editor.getCursor(), true);
  if (diagnostic) applyProblemFix(t.path, diagnostic);
  else setStatus('光标所在行没有可用的快速修复。');
}

async function applyProblemFix(file, diagnostic) {
  try {
    var t = await locateProblem(file, diagnostic);
    if (!t || t.readOnly) return;
    var path = t.path;
    var text = t.doc.getValue();
    var checked = await requestSourceCheck(t, text);
    var fresh = checked.diags.find(function (entry) {
      return entry.quickFix && editorPathKey(problemFile(t, entry)) === editorPathKey(path)
        && entry.line === diagnostic.line && entry.col === diagnostic.col && entry.message === diagnostic.message;
    });
    if (!fresh || fresh.quickFix.kind !== diagnostic.quickFix.kind || fresh.quickFix.text !== diagnostic.quickFix.text ||
        fresh.quickFix.symbol !== diagnostic.quickFix.symbol) {
      throw new Error('修复建议已经变化，请重新检查后再修复。');
    }
    var fix = fresh.quickFix;
    var replacement = fix.text;
    if (fix.kind === 'import') {
      var target = await nativePick('source', parentPath(path));
      if (!target) return;
      var response = await fetch('/api/import-path', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ file: path, target: target })
      });
      var result = await response.json();
      if (!response.ok || result.error) throw new Error(result.error);
      replacement = result.text;
    }
    if (!TABS.includes(t) || t.path !== path || t.doc.getValue() !== text) throw new Error('源码已变化，请重新检查后再修复。');
    t.doc.replaceRange(replacement, t.doc.posFromIndex(fix.start), t.doc.posFromIndex(fix.end), 'quickFix');
    setStatus('修复已应用，可用撤销恢复。', 'ok');
  } catch (error) {
    setStatus(error.message, 'err');
  }
}

function setProblemCount(id, count, label) {
  var badge = document.getElementById(id);
  var caption = count ? count + ' 个' + label : '';
  var visible = problemFilters[badge.dataset.problemFilter];
  if (badge.textContent !== caption) badge.textContent = caption;
  badge.setAttribute('aria-pressed', String(visible));
  badge.title = (visible ? '隐藏' : '显示') + label;
  badge.hidden = !count;
}
