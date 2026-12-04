// Csay 编辑器：workspace.js
function esc(s) {
  return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}
function current() { return ACTIVE >= 0 && ACTIVE < TABS.length ? TABS[ACTIVE] : null; }
function editorPathKey(path) { return path.replace(/\\/g, '/').toLowerCase(); }
function parentPath(p) { return p.replace(/[\\/][^\\/]*$/, ''); }
function baseName(p) { return p.replace(/^.*[\\/]/, ''); }
function under(p, root) {
  var a = p.replace(/\//g, '\\').toLowerCase();
  var b = root.replace(/\//g, '\\').toLowerCase();
  return a === b || a.indexOf(b + '\\') === 0;
}
function setStatus(text, cls) {
  statusEl.textContent = text;
  statusEl.title = text;
  statusEl.className = cls || '';
}
function targetDir() {
  if (SELECTED && SELECTED.dir) return SELECTED.path;
  var t = current();
  if (t) return parentPath(t.path);
  return TREE_ROOT || WORKSPACE;
}

function updateWelcome() { welcome.classList.toggle('hidden', !!mainEditor.state.csayTab); }
function updateTitle() {
  var t = current();
  document.title = t ? (t.name + ' - Csay 编辑器') : 'Csay 编辑器';
  document.getElementById('btnSave').textContent = t && t.preview === 'image' ? '另存 PNG' : '保存';
  updateWelcome();
}
function currentText() { return cm.getValue(); }
var restoringFiles = false;
var closedEditorTabs = [];
var UPDATE_SESSION_KEY = SESSION_KEY + '.update';

function captureEditorSession() {
  var cur = current();
  var files = [];
  for (var i = 0; i < TABS.length; i++) {
    var t = TABS[i];
    if (t.floating || !t.path) continue;
    files.push({ path: t.path, cursor: t.doc.getCursor(), dock: t.dock, order: t.dockOrder, pinned: t.pinned, markdownMode: t.markdownPreference });
  }
  return {
    root: TREE_ROOT || WORKSPACE || '',
    active: cur ? cur.path : '',
    cursor: cur ? cur.doc.getCursor() : null,
    files: files
  };
}

function saveSession() {
  try { localStorage.setItem(SESSION_KEY, JSON.stringify(captureEditorSession())); } catch (e) {}
}

function readSession() {
  try {
    var session = JSON.parse(localStorage.getItem(SESSION_KEY) || 'null');
    if (!session || typeof session.root !== 'string' || !Array.isArray(session.files)) return null;
    return session;
  } catch (e) { return null; }
}

function restoreSession() {
  var session;
  if (resumeAfterUpdate) {
    try {
      var snapshot = sessionStorage.getItem(UPDATE_SESSION_KEY);
      sessionStorage.removeItem(UPDATE_SESSION_KEY);
      if (snapshot) session = JSON.parse(snapshot);
    } catch (error) {}
  }
  session ||= readSession();
  if (!session || (!session.root && session.files.length === 0)) return false;
  restoringFiles = true;
  var chain = Promise.resolve();
  if (session.root) chain = chain.then(function () { return loadTree(session.root); });
  session.files.forEach(function (f) {
    if (!f || typeof f.path !== 'string') return;
    chain = chain.then(function () {
      return openPath(f.path, f.cursor && f.cursor.line + 1, f.cursor && f.cursor.ch + 1, f);
    });
  });
  chain.then(function () {
    restoringFiles = false;
    if (session.active) {
      for (var i = 0; i < TABS.length; i++) {
        if (TABS[i].path === session.active) { activate(i); break; }
      }
    }
    if (current() && session.cursor) cm.setCursor(session.cursor);
    saveSession();
  }).catch(function (e) { restoringFiles = false; setStatus('恢复上次打开失败：' + e, 'err'); });
  return true;
}

function showDockedFile(editor, t) {
  if (editor.state.csayTab === t) return;
  loading = true;
  editor.state.csayTab = t;
  editor.setOption('readOnly', !!(t && t.readOnly));
  editor.swapDoc(t ? t.doc : new CodeMirror.Doc('', 'csay'));
  if (t) refreshTabFileView(t);
  else {
    showMarkdownView(editor, null);
    showImageView(editor, null);
  }
  loading = false;
}
function refreshTabFileView(t) {
  if (isMarkdownTab(t) && !t.markdownMode) t.markdownMode = t.markdownPreference = readMarkdownMode(t);
  var editor = t.doc.getEditor();
  if (!editor) return;
  if (editor.getOption('readOnly') !== t.readOnly) editor.setOption('readOnly', t.readOnly);
  var mode = t.preview ? 'text/plain' : 'csay';
  if (editor.getOption('mode') !== mode) editor.setOption('mode', mode);
  showMarkdownView(editor, t);
  showImageView(editor, t);
}
function syncDockedFile(editor, dock) {
  if (!editor) return;
  var selected = editor.state.csayTab;
  if (selected && selected.dock === dock && !selected.floating && TABS.includes(selected)) return;
  var next = TABS.find(function (t) { return t.dock === dock && !t.floating; });
  showDockedFile(editor, next || null);
}

function buildFileTab(t, editor) {
  var tab = document.createElement('div');
  tab.className = 'tab' + (editor && editor.state.csayTab === t ? ' active' : '');
  if (current() === t) tab.setAttribute('aria-current', 'true');
  tab.title = t.path + (t.truncated ? ' · 只读预览（节选）' : '');
  tab.dockItem = t;
  var name = document.createElement('span');
  name.textContent = t.pinned ? '📌 ' + t.name : t.name;
  if (t.dirty) {
    var dot = document.createElement('span');
    dot.className = 'dirty';
    dot.textContent = '●';
    name.appendChild(dot);
  }
  tab.appendChild(name);
  var close = document.createElement('span');
  close.className = 'close';
  close.textContent = '×';
  close.title = '关闭';
  close.addEventListener('click', function (ev) {
    ev.stopPropagation();
    var idx = TABS.indexOf(t);
    if (idx >= 0) closeTab(idx);
  });
  tab.appendChild(close);
  tab.addEventListener('click', function () {
    collapseTabStrips();
    if (!timelineDiff.hidden) closeTimelineComparison();
    activate(TABS.indexOf(t));
  });
  bindFloatTabDrag(tab, t, function () { return floatTab(t); }, close);
  tab.addEventListener('contextmenu', function (ev) {
    ev.preventDefault();
    ev.stopPropagation();
    showMenu(ev.clientX, ev.clientY, tabMenu(t));
  });
  return tab;
}
function renderTabs() {
  if (timelineTab && !TABS.includes(timelineTab)) selectTimelineFile(current());
  if (problemTab && !TABS.includes(problemTab)) selectProblemTab(current());
  var mainScroll = [tabsEl.scrollLeft, tabsEl.scrollTop];
  var panelScroll = [panelTabsEl.scrollLeft, panelTabsEl.scrollTop];
  syncDockedFile(mainEditor, 'main');
  syncDockedFile(panelEditor, 'panel');
  tabsEl.textContent = '';
  panelTabsEl.querySelectorAll('.tab').forEach(function (node) { node.remove(); });
  dockItems('main').forEach(function (item) { tabsEl.appendChild(buildFileTab(item, mainEditor)); });
  dockItems('panel').forEach(function (item) {
    var element = item.button || buildFileTab(item, panelEditor);
    if (panelTabsEl.lastElementChild !== element) panelTabsEl.appendChild(element);
  });
  renderToolTabs();
  tabsEl.scrollTo(mainScroll[0], mainScroll[1]);
  panelTabsEl.scrollTo(panelScroll[0], panelScroll[1]);
  updateWelcome();
  renderDiskChanges();
}
function activate(idx, focus) {
  if (idx < 0 || idx >= TABS.length) return;
  if (TABS[idx].floating) { if (focus !== false && TABS[idx].floatEditor) focusEditorView(TABS[idx].floatEditor); return; }
  var previousDoc = cm.getDoc();
  ACTIVE = idx;
  var t = TABS[idx];
  if (!restoringFiles) rememberQuickFile(t.path);
  FILE = t.path;
  if (t.dock === 'panel') {
    if (!panelEditor) {
      panelEditor = createDockEditor(panelCmhost);
      bindDockEditor(panelEditor);
      applyEditorSettings(panelEditor);
    }
    activeToolTab = null;
    cm = panelEditor;
  } else {
    cm = mainEditor;
  }
  showDockedFile(cm, t);
  selectProblemTab(t);
  selectTimelineFile(t);
  updateTitle();
  renderTabs();
  var tabList = t.dock === 'panel' ? panelTabsEl : tabsEl;
  revealTab(tabList, tabList.querySelector('.tab.active'));
  selectTreePath(t.path);
  if (focus !== false) focusEditorView(cm);
  if (previousDoc !== t.doc || !t.problems) scheduleCheck(t);
  updateCursor();
  refreshWorkspaceSources();
  saveSession();
}
function tabDisplayText(data) {
  return data.truncated ? data.content + '\n\n[预览仅显示文件开头]' : data.content;
}
function tabFileReadOnly(data) {
  return !!(data.truncated || data.preview === 'image' || data.preview === 'unsupported');
}
function addTab(data, placement) {
  var existing = -1;
  for (var i = 0; i < TABS.length; i++) if (editorPathKey(TABS[i].path) === editorPathKey(data.file)) existing = i;
  if (existing >= 0) { activate(existing); return; }
  var t = {
    path: data.file, name: data.name, doc: new CodeMirror.Doc(tabDisplayText(data), data.preview ? 'text/plain' : 'csay'),
    savedContent: data.content, unityProject: data.unityProject, dirty: false,
    diskStamp: data.diskStamp, imageStamp: data.diskStamp,
    preview: data.preview, truncated: data.truncated, textFormat: data.textFormat,
    readOnly: tabFileReadOnly(data),
    dock: placement && placement.dock === 'panel' ? 'panel' : 'main',
    dockOrder: placement && Number.isSafeInteger(placement.order) ? placement.order : Number.MAX_SAFE_INTEGER,
    pinned: !!(placement && placement.pinned)
  };
  if (isMarkdownTab(t)) t.markdownMode = t.markdownPreference = readMarkdownMode(t, placement);
  TABS.push(t);
  t.doc.on('change', function () {
    if (t.readOnly || !TABS.includes(t)) return;
    syncTabDirty(t);
    queueEditorSourceCheck(t);
    if (timelineSelection?.tab === t) {
      clearTimeout(t.timelineDiffTimer);
      t.timelineDiffTimer = setTimeout(function () { refreshTimelineComparison(t); }, 120);
    }
  });
  activate(TABS.length - 1);
}
function syncTabDirty(t) {
  var wasDirty = t.dirty;
  t.dirty = t.doc.getValue() !== t.savedContent.replace(/\r\n?/g, '\n');
  if (t.dirty) recordEditorDraft(t);
  else if (wasDirty) clearEditorDraft(t);
  if (t.dirty !== wasDirty) renderTabs();
}
function clearEditor() {
  ACTIVE = -1;
  FILE = '';
  cm = mainEditor;
  selectTimelineFile(null);
  updateTitle();
  renderTabs();
  selectProblemTab(null);
  saveSession();
}
function removeTab(idx) {
  removeTabs([TABS[idx]]);
}

function removeTabs(tabs) {
  var closing = new Set(tabs.filter(function (t) { return TABS.includes(t); }));
  if (!closing.size) return;
  var active = current();
  var next = TABS.slice(0, Math.max(0, ACTIVE)).filter(function (t) { return !closing.has(t); }).length;
  TABS = TABS.filter(function (t) {
    if (!closing.has(t)) return true;
    rememberClosedTab(t);
    clearEditorDraft(t);
    if (t.floating) removeFloat(t);
    return false;
  });
  closing.forEach(function (t) { if (t.dirty) recheckDependencies(t.path); });
  if (active && !closing.has(active)) {
    ACTIVE = TABS.indexOf(active);
    renderTabs();
    saveSession();
    return;
  }
  next = Math.min(next, TABS.length - 1);
  if (next >= 0 && TABS[next].floating) next = TABS.findIndex(function (t) { return !t.floating; });
  if (next >= 0) activate(next);
  else { clearEditor(); setStatus('就绪'); }
}

function rememberClosedTab(t) {
  closedEditorTabs.unshift({ path: t.path, cursor: t.doc.getCursor(), dock: t.dock, order: t.dockOrder, pinned: t.pinned, markdownMode: t.markdownPreference });
  if (closedEditorTabs.length > 30) closedEditorTabs.pop();
}

async function reopenClosedTab() {
  while (closedEditorTabs.length) {
    var entry = closedEditorTabs.shift();
    if (await openPath(entry.path, entry.cursor.line + 1, entry.cursor.ch + 1, entry)) return;
  }
  setStatus('没有可以重新打开的标签。');
}
var tabCloseInProgress = false;
async function closeTabsInOrder(tabs, title) {
  if (tabCloseInProgress) return 'busy';
  tabCloseInProgress = true;
  try { return await closeEditorTabs(tabs, title); }
  finally { tabCloseInProgress = false; }
}

async function closeEditorTabs(tabs, title) {
  var pending = tabs.map(function (t) { return t.pendingSave; }).filter(Boolean);
  if (pending.length) await Promise.all(pending);
  removeTabs(tabs.filter(function (t) { return !t.dirty; }));
  var saveAllRemaining = false;
  for (var t of tabs) {
    var index = TABS.indexOf(t);
    if (index < 0) continue;
    if (!t.dirty) { removeTab(index); continue; }
    var unsaved = tabs.filter(function (entry) { return TABS.includes(entry) && entry.dirty; });
    var choice = 'save';
    if (!saveAllRemaining) {
      activate(index);
      var message = '「' + t.name + '」有未保存的修改。\n' + t.path;
      if (unsaved.length > 1) message += '\n还有 ' + unsaved.length + ' 个文件待处理。';
      choice = await askCloseTabs(title, message, unsaved.length);
      if (!choice) return 'cancelled';
      if (choice === 'discardAll') {
        removeTabs(tabs);
        return 'closed';
      }
      if (choice === 'saveAll') saveAllRemaining = true;
    }
    if ((choice === 'save' || choice === 'saveAll') && TABS.includes(t) && t.dirty) {
      if (!await saveTab(t)) return 'save-failed';
      if (t.dirty) {
        setStatus('「' + t.name + '」还有未保存的修改，标签已保留。', 'err');
        return 'save-failed';
      }
    }
    removeTab(TABS.indexOf(t));
  }
  return 'closed';
}
async function closeTab(idx) {
  var t = TABS[idx];
  if (!t) return;
  await closeTabsInOrder([t], '关闭文件');
}
async function closeOtherTabs(keep) {
  var tabs = TABS.filter(function (t) { return t !== keep && !t.pinned; });
  if (await closeTabsInOrder(tabs, '关闭其他文件') === 'closed' && TABS.includes(keep)) activate(TABS.indexOf(keep));
}
function selectTreePath(path) {
  if (!path) return;
  var target = String(path).split('\\').join('/');
  var rows = treeEl.querySelectorAll('[data-path]');
  for (var i = 0; i < rows.length; i++) {
    if (String(rows[i].dataset.path).split('\\').join('/') !== target) continue;
    var box = rows[i].closest('details');
    while (box) { box.open = true; box = box.parentElement ? box.parentElement.closest('details') : null; }
    SELECTED = { path: rows[i].dataset.path, dir: false, name: baseName(rows[i].dataset.path) };
    selectNode(SELECTED);
    rows[i].scrollIntoView({ block: 'nearest' });
    return;
  }
}
function openPath(path, line, col, placement) {
  if (!path) return Promise.resolve(false);
  if (/\.csayproj$/i.test(path)) { selectTreePath(path); editProject(); return Promise.resolve(true); }
  for (var i = 0; i < TABS.length; i++) {
    if (editorPathKey(TABS[i].path) === editorPathKey(path)) {
      activate(i);
      selectTreePath(path);
      if (line) gotoLine(line, col || 1, TABS[i].floatEditor, !!placement);
      return Promise.resolve(true);
    }
  }
  return fetch('/api/load?file=' + encodeURIComponent(path))
    .then(function (r) { return r.json(); })
    .then(function (d) {
      if (d.error) { setStatus(d.error, 'err'); return false; }
      addTab(d, placement);
      if (!TREE_ROOT) loadTree(d.unityProject ? d.unityProject.assets : d.dir);
      selectTreePath(d.path);
      if (line) gotoLine(line, col || 1, cm, !!placement);
      return true;
    })
    .catch(function (e) { setStatus('打开失败：' + e, 'err'); return false; });
}

async function readEditorFile(path) {
  var response = await fetch('/api/load?file=' + encodeURIComponent(path));
  var data = await response.json();
  if (!response.ok || data.error) {
    var error = new Error(data.error || '无法读取文件。');
    error.status = response.status;
    throw error;
  }
  return data;
}

async function reloadEditorTab(t, allowDirty) {
  if (t.pendingSave || (t.dirty && !allowDirty)) return false;
  var path = t.path;
  var original = t.doc.getValue();
  var saved = t.savedContent;
  var d = await readEditorFile(path);
  if (!TABS.includes(t) || t.path !== path || t.pendingSave || t.doc.getValue() !== original || t.savedContent !== saved) return false;
  if (t.dirty) clearEditorDraft(t);
  t.dirty = false;
  t.savedContent = d.content;
  t.diskStamp = t.imageStamp = d.diskStamp;
  t.diskChange = null;
  t.preview = d.preview;
  t.truncated = d.truncated;
  t.textFormat = d.textFormat;
  t.readOnly = tabFileReadOnly(d);
  var text = tabDisplayText(d);
  if (text.replace(/\r\n?/g, '\n') !== original) replaceTabText(t, text);
  refreshTabFileView(t);
  renderTabs();
  if (timelineTab === t) refreshSavedTimeline(t);
  if (current() === t) { updateTitle(); selectProblemTab(t); scheduleCheck(t); }
  return true;
}

function reloadTabFile(path) {
  var t = TABS.find(function (tab) { return tab.path === path; });
  if (t) return reloadEditorTab(t, false).catch(function () { return false; });
}

function replaceTabText(t, text) {
  var cursor = t.doc.getCursor();
  t.doc.setValue(text);
  t.doc.setCursor(cursor);
}

function requestFormat(text) {
  return fetch('/api/format', {
    method: 'POST', headers: {'Content-Type':'application/json'},
    body: JSON.stringify({
      text: text,
      indent: ' '.repeat(Number(SETTINGS.tabSize) || 4),
      braceStyle: SETTINGS.formatBrace,
      blankLines: SETTINGS.formatBlankLines
    })
  }).then(function (r) { return r.json(); });
}

function formatForSave(text) {
  if (!SETTINGS.autoFormat) return Promise.resolve(text);
  return requestFormat(text)
    .then(function (d) {
      if (!d.ok) { setStatus('自动排版跳过：' + d.error, 'err'); return text; }
      return d.content;
    })
    .catch(function () { return text; });
}

function saveTab(t, options) {
  if (!t) return Promise.resolve(false);
  if (t.readOnly) return Promise.resolve(true);
  var restoreId = options?.restoreId;
  var pending = t.pendingSave || Promise.resolve();
  var save = pending.then(function () {
    var path = t.path;
    var text = t.doc.getValue();
    return (t.preview || restoreId ? Promise.resolve(text) : formatForSave(text)).then(function (formatted) {
      return fetch('/api/save', {
        method: 'POST', headers: {'Content-Type':'application/json'},
        body: JSON.stringify({
          file: path, content: formatted, baseContent: t.savedContent, textFormat: t.textFormat,
          restoreId: restoreId
        })
      })
        .then(function (r) { return r.json(); })
        .then(function (d) {
          if (!d.ok) { setStatus(d.error || '保存失败', 'err'); return false; }
          if (t.path === path && typeof d.diskStamp === 'string') {
            t.diskStamp = d.diskStamp;
            if (t.diskChange) { t.diskChange = null; renderDiskChanges(); }
          }
          t.savedContent = typeof d.content === 'string' ? d.content : formatted;
          if (d.textFormat) t.textFormat = d.textFormat;
          var savedText = t.savedContent.replace(/\r\n?/g, '\n');
          if (savedText !== text && t.doc.getValue() === text) replaceTabText(t, savedText);
          syncTabDirty(t);
          refreshWorkspaceSources();
          t.timelineError = d.timelineError;
          if (d.timelineError) setStatus(d.timelineError, 'err');
          if (d.timelineVersion || d.timelineError) refreshSavedTimeline(t);
          return true;
        });
    });
  }).catch(function (e) { setStatus('保存失败：' + e, 'err'); return false; }).finally(function () {
    if (t.pendingSave === save) t.pendingSave = null;
  });
  t.pendingSave = save;
  return save;
}
function doSave(silent) {
  var t = current();
  if (!t) { if (!silent) setStatus('没有打开的文件', 'err'); return Promise.resolve(false); }
  if (t.preview === 'image') return Promise.resolve(!silent && exportEditorImage(t));
  if (t.readOnly) { if (!silent) setStatus('当前标签为只读预览。'); return Promise.resolve(false); }
  return saveTab(t).then(function (ok) {
    if (ok && !silent && !t.timelineError) setStatus(t.dirty ? '仍有未保存的修改' : '已保存', t.dirty ? '' : 'ok');
    return ok;
  });
}
function saveAll() {
  var chain = Promise.resolve(true);
  for (var i = 0; i < TABS.length; i++) {
    (function (t) { chain = chain.then(function (ok) { return ok ? saveTab(t) : false; }); })(TABS[i]);
  }
  return chain;
}
function doRun() {
  var t = current();
  if (!t) { setStatus('没有打开的文件', 'err'); return; }
  if (t.preview) { setStatus('请选择要运行的 Csay 源文件。'); return; }
  if (t.unityProject) { setStatus('请在 Unity 中进入 Play 模式运行此脚本'); return; }
  setStatus('编译运行中…');
  tab('o');
  saveTab(t).then(function (ok) {
    if (!ok) return;
    if (t.dirty) { setStatus('文件仍有未保存的修改，请再次运行'); return; }
    var revision = t.checkRevision;
    return fetch('/api/run', { method: 'POST', headers: {'Content-Type':'application/json'}, body: JSON.stringify({ file: t.path, content: t.doc.getValue() }) })
      .then(function (r) { return r.json(); })
      .then(function (d) {
        if (revision === t.checkRevision && TABS.includes(t) && d.diags?.length && !t.problems?.diagnostics?.length) {
          publishProblems(t, d.diags);
        }
        var html = '';
        if (d.output) html += esc(d.output);
        if (d.error) html += '<span class="errline">' + esc(d.error) + '</span>';
        showOutput(html, d.ok);
        setStatus(d.ok ? '运行完成' : '运行失败', d.ok ? 'ok' : 'err');
      });
  }).catch(function (e) { setStatus('运行失败：' + e, 'err'); });
}
function showOutput(html, ok) {
  var box = document.getElementById('output');
  box.innerHTML = html || '(无输出)';
  box.classList.toggle('ok', !!ok);
  tab('o');
}
function openLocation(file, line, col) {
  return openPath(file, line, col).then(function (ok) {
    if (ok) setStatus('已跳转', 'ok');
  });
}
function showReferences(d) {
  var box = document.getElementById('refs');
  tab('r');
  if (!d || !d.refs || !d.refs.length) {
    box.innerHTML = '<div style="color:#d7ba7d">没有找到「' + esc(d && d.name ? d.name : '') + '」的引用</div>';
    setStatus('没有找到引用');
    return;
  }
  var html = '<div class="prob" style="cursor:default"><strong>' + esc(d.name) + '</strong> 共 ' + d.refs.length + ' 处引用'
    + (d.truncated ? '（只显示前 200 处）' : '') + '</div>';
  for (var i = 0; i < d.refs.length; i++) {
    var r = d.refs[i];
    html += '<div class="prob" data-file="' + esc(r.file) + '" data-line="' + r.line + '" data-col="' + r.col + '">'
      + '<span class="sev' + (r.definition ? ' warn' : '') + '">' + (r.definition ? '定义' : '引用') + '</span>'
      + esc(baseName(r.file)) + ' · 第 ' + r.line + ' 行：' + esc(r.text)
      + '</div>';
  }
  box.innerHTML = html;
  var items = box.querySelectorAll('.prob[data-file]');
  for (var j = 0; j < items.length; j++) {
    items[j].addEventListener('click', function () {
      openLocation(this.dataset.file, Number(this.dataset.line), Number(this.dataset.col));
    });
  }
  setStatus(d.refs.length + ' 处引用', 'ok');
}
function gotoLine(line, col, editor, preserveMarkdownPreview) {
  editor = editor || cm;
  var view = editor.state.markdownView;
  if (!preserveMarkdownPreview && view && !view.article.hidden) setMarkdownMode(editor, view.tab, 'source');
  editor.setCursor({ line: Math.max(0, line - 1), ch: Math.max(0, col - 1) });
  focusEditorView(editor);
  if (editor === cm) updateCursor();
}
function updateCursor() {
  var c = cm.getCursor();
  document.getElementById('pos').textContent = '行 ' + (c.line + 1) + '，列 ' + (c.ch + 1);
}
