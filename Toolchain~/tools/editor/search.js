// 快速打开，以及当前文件和工作区内的查找与替换。
var quickOpen = document.getElementById('quickOpen');
var quickInput = document.getElementById('quickOpenInput');
var quickResults = document.getElementById('quickOpenResults');
var quickFiles = [];
var quickChoice = 0;
var quickRequest = null;
var symbolRequestController = null;
var symbolSearchTimer = 0;
var quickTitle = document.getElementById('quickOpenTitle');
var quickFileLimit = 80;
var quickFileOrder = new Intl.Collator('zh');
var RECENT_FILES_KEY = 'csay.editor.recentFiles';
var recentFiles = [];
try {
  var savedRecentFiles = JSON.parse(localStorage.getItem(RECENT_FILES_KEY) || '[]');
  if (Array.isArray(savedRecentFiles)) recentFiles = savedRecentFiles.filter(function (path) { return typeof path === 'string'; });
} catch (e) {}

function rememberQuickFile(path) {
  if (recentFiles[0] === path) return;
  recentFiles = [path].concat(recentFiles.filter(function (file) { return file !== path; })).slice(0, 60);
  try { localStorage.setItem(RECENT_FILES_KEY, JSON.stringify(recentFiles)); } catch (e) {}
}

function cancelSymbolSearch() {
  clearTimeout(symbolSearchTimer);
  symbolRequestController?.abort();
  symbolRequestController = null;
}

function closeQuickFiles() {
  cancelSymbolSearch();
  quickOpen.hidden = true;
  quickRequest?.abort();
  quickRequest = null;
  quickFiles = [];
  quickResults.textContent = '';
  cm.focus();
}

async function renderQuickSymbols(file, query) {
  var controller = symbolRequestController = new AbortController();
  try {
    var response = await fetch('/api/symbols', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, signal: controller.signal,
      body: JSON.stringify({ file: file, workspace: TREE_ROOT || WORKSPACE, query: query, buffers: editorSourceBuffers() })
    });
    var data = await response.json();
    if (controller !== symbolRequestController) return;
    if (!response.ok) throw new Error(data.error);
    renderQuickRows(data.items.map(function (item) {
      return { path: item.file, name: (item.container ? item.container + '.' : '') + item.name,
        folder: item.label + ' · ' + relPath(item.file) + ' · 第 ' + item.line + ' 行', line: item.line, col: item.col };
    }), '没有匹配的符号');
  } catch (error) {
    if (controller === symbolRequestController) quickResults.textContent = error.message;
  }
}

function renderQuickFiles() {
  cancelSymbolSearch();
  var query = quickInput.value.trim().toLowerCase();
  var local = /^[@＠]/.test(query);
  if (local || /^[#＃]/.test(query)) {
    quickTitle.textContent = local ? '当前文件符号' : '项目符号';
    var file = local ? current()?.path : undefined;
    if (local && (!file || !/\.csay$/i.test(file))) {
      quickResults.textContent = '请先打开一个 Csay 文件';
      return;
    }
    quickResults.textContent = '正在查找符号…';
    symbolSearchTimer = setTimeout(function () { renderQuickSymbols(file, query.slice(1)); }, 35);
    return;
  }
  quickTitle.textContent = '快速打开';
  if (!quickFiles.length && !quickRequest) {
    loadQuickFiles();
    return;
  }
  query = query.replace(/^\.[\\/]/, '');
  var words = query.replace(/\\/g, '/').split(/\s+/).filter(Boolean);
  var rank = new Map(recentFiles.map(function (path, index) { return [path, index]; }));
  var recentPrefix = [];
  var prefix = [];
  var recent = [];
  var other = [];
  for (var file of quickFiles) {
    if (!words.every(function (word) { return file.pathKey.includes(word); })) continue;
    var nameMatches = query && file.nameKey.startsWith(query);
    var position = rank.get(file.path);
    if (position !== undefined) {
      (nameMatches ? recentPrefix : recent)[position] = file;
    } else {
      var group = nameMatches ? prefix : other;
      if (group.length < quickFileLimit) group.push(file);
    }
  }
  var files = recentPrefix.filter(Boolean).concat(prefix, recent.filter(Boolean), other).slice(0, quickFileLimit);
  renderQuickRows(files, query ? '没有匹配的文件' : '暂无可打开的文件');
}

function renderQuickRows(files, empty) {
  quickResults.textContent = '';
  quickChoice = 0;
  files.forEach(function (file, index) {
    var button = document.createElement('button');
    button.type = 'button';
    if (index === 0) button.className = 'on';
    var name = document.createElement('span');
    var folder = document.createElement('small');
    name.textContent = file.name;
    folder.textContent = file.folder;
    button.append(name, folder);
    button.addEventListener('click', function () {
      closeQuickFiles();
      if (file.line) openLocation(file.path, file.line, file.col);
      else openPath(file.path);
    });
    quickResults.appendChild(button);
  });
  if (!files.length) quickResults.textContent = empty;
}

function openQuickFiles(prefix) {
  quickRequest?.abort();
  quickRequest = null;
  quickFiles = [];
  quickOpen.hidden = false;
  quickInput.value = typeof prefix === 'string' ? prefix : '';
  quickInput.focus();
  renderQuickFiles();
}

async function loadQuickFiles() {
  var request = quickRequest = new AbortController();
  quickResults.textContent = '正在读取文件…';
  try {
    var response = await fetch('/api/workspace-files?dir=' + encodeURIComponent(TREE_ROOT || WORKSPACE), { signal: request.signal });
    var data = await response.json();
    if (request !== quickRequest) return;
    if (!response.ok) throw new Error(data.error);
    quickFiles = Array.from(new Set(data.files.concat(TABS.map(function (t) { return t.path; }))), function (path) {
      var label = relPath(path);
      var name = baseName(path);
      return { path: path, label: label, name: name, pathKey: label.toLowerCase(), nameKey: name.toLowerCase(),
        folder: relPath(parentPath(path)) || '项目根目录' };
    }).sort(function (a, b) { return quickFileOrder.compare(a.label, b.label); });
    if (!/^\s*[@＠#＃]/.test(quickInput.value)) renderQuickFiles();
  } catch (error) {
    if (request === quickRequest && !/^\s*[@＠#＃]/.test(quickInput.value)) quickResults.textContent = error.message;
  }
}

quickInput.addEventListener('input', renderQuickFiles);
quickOpen.addEventListener('click', function (e) { if (e.target === quickOpen) closeQuickFiles(); });
quickOpen.addEventListener('keydown', function (e) {
  if (e.isComposing || e.keyCode === 229) return;
  if (e.key === 'Escape') { e.preventDefault(); closeQuickFiles(); return; }
  var rows = quickResults.querySelectorAll('button');
  if (!rows.length) return;
  if (e.key === 'Enter' && e.target === quickInput) { e.preventDefault(); rows[quickChoice].click(); }
  if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
  e.preventDefault();
  rows[quickChoice].classList.remove('on');
  quickChoice = (quickChoice + (e.key === 'ArrowDown' ? 1 : rows.length - 1)) % rows.length;
  rows[quickChoice].classList.add('on');
  rows[quickChoice].scrollIntoView({ block: 'nearest' });
});

var searchScope = document.getElementById('searchScope');
var searchText = document.getElementById('searchText');
var searchCase = document.getElementById('searchCase');
var replacement = document.getElementById('replaceText');
var previewReplace = document.getElementById('previewReplace');
var applyReplace = document.getElementById('applyReplace');
var searchStatus = document.getElementById('searchStatus');
var searchResults = document.getElementById('searchResults');
var searchRequest = 0;
var searchAbort = null;
var searchMatches = null;
var replacementPreview = false;
var applyingReplacement = false;

function openEditorSearch(scope, replace) {
  searchScope.value = scope;
  var t = current();
  if (t && cm.somethingSelected()) {
    var selection = cm.getSelection();
    if (selection && !/[\r\n]/.test(selection)) searchText.value = selection;
  }
  tab('s');
  (replace && searchText.value ? replacement : searchText).select();
  if (searchText.value) runEditorSearch();
}

function renderEditorSearch() {
  searchResults.textContent = '';
  var matches = searchMatches && searchMatches.results;
  var canReplace = !!(matches && matches.length && !searchMatches.truncated && searchMatches.replaceable !== false);
  previewReplace.disabled = !canReplace || applyingReplacement;
  applyReplace.disabled = !canReplace || !replacementPreview || applyingReplacement;
  if (!matches) return;
  matches.forEach(function (result) {
    var button = document.createElement('button');
    button.className = 'search-result';
    button.type = 'button';
    var location = document.createElement('small');
    var line = document.createElement('pre');
    location.textContent = relPath(result.path) + ':' + result.line + ':' + result.col;
    line.textContent = result.text;
    button.append(location, line);
    if (replacementPreview) {
      var after = document.createElement('pre');
      after.className = 'replace-preview';
      var col = result.col - 1;
      after.textContent = result.text.slice(0, col) + replacement.value + result.text.slice(col + result.value.length);
      button.appendChild(after);
    }
    button.addEventListener('click', function () { openLocation(result.path, result.line, result.col); });
    searchResults.appendChild(button);
  });
}

async function runEditorSearch() {
  searchAbort?.abort();
  var revision = ++searchRequest;
  searchMatches = null;
  replacementPreview = false;
  renderEditorSearch();
  var query = searchText.value;
  var active = searchScope.value === 'file' ? current() : null;
  if (!query) { searchStatus.textContent = '请输入查找文字'; return; }
  if (searchScope.value === 'file' && !active) { searchStatus.textContent = '请先打开文件'; return; }
  searchStatus.textContent = '正在查找…';
  var buffers = Object.create(null);
  (active ? [active] : TABS).forEach(function (t) {
    if (t.dirty && (active || /\.csay$/i.test(t.path))) buffers[t.path] = t.doc.getValue();
  });
  var request = searchAbort = new AbortController();
  try {
    var response = await fetch('/api/search', {
      method: 'POST', signal: request.signal, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({
        query: query, dir: TREE_ROOT || WORKSPACE, file: active?.path ?? null,
        matchCase: searchCase.checked, buffers: buffers
      })
    });
    var data = await response.json();
    if (revision !== searchRequest) return;
    if (!response.ok) throw new Error(data.error);
    searchMatches = data;
    searchStatus.textContent = data.truncated ? '匹配超过 400 处，请缩小查找范围' : data.results.length + ' 处匹配';
    renderEditorSearch();
  } catch (error) {
    if (revision === searchRequest) searchStatus.textContent = error.message;
  } finally {
    if (searchAbort === request) searchAbort = null;
  }
}

async function applyEditorReplacements() {
  if (!searchMatches || !replacementPreview || applyingReplacement || searchMatches.truncated || searchMatches.replaceable === false) return;
  var sourceMatches = searchMatches;
  var replaceWith = replacement.value;
  var groups = new Map();
  sourceMatches.results.forEach(function (match) {
    if (!groups.has(match.path)) groups.set(match.path, []);
    groups.get(match.path).push(match);
  });
  applyingReplacement = true;
  renderEditorSearch();
  try {
    var edits = [];
    for (var [path, matches] of groups) {
      if (!(await openPath(path))) throw new Error('无法打开 ' + path);
      var t = TABS.find(function (tab) { return editorPathKey(tab.path) === editorPathKey(path); });
      if (!t) throw new Error('文件已经关闭，请重新查找。');
      if (t.readOnly) throw new Error('此文件无法编辑：' + path);
      var text = t.doc.getValue();
      for (var match of matches) {
        if (text.slice(match.offset, match.offset + match.value.length) !== match.value || t.doc.getLine(match.line - 1) !== match.text) {
          throw new Error('源码已改变，请重新查找后替换。');
        }
      }
      var start = matches[0].offset;
      var last = matches[matches.length - 1];
      var end = last.offset + last.value.length;
      var updated = text.slice(start, end);
      for (var i = matches.length - 1; i >= 0; i--) {
        var at = matches[i].offset - start;
        updated = updated.slice(0, at) + replaceWith + updated.slice(at + matches[i].value.length);
      }
      edits.push({ tab: t, text: text, start: start, end: end, updated: updated });
    }
    if (sourceMatches !== searchMatches || replacement.value !== replaceWith || edits.some(function (edit) {
      return !TABS.includes(edit.tab) || edit.tab.doc.getValue() !== edit.text;
    })) throw new Error('搜索条件或源码已改变，请重新预览。');
    edits.forEach(function (edit) {
      var t = edit.tab;
      t.doc.replaceRange(edit.updated, t.doc.posFromIndex(edit.start), t.doc.posFromIndex(edit.end), 'projectReplace');
      syncTabDirty(t);
    });
    searchMatches = null;
    replacementPreview = false;
    searchStatus.textContent = '已修改 ' + edits.length + ' 个编辑缓冲区，保存后写入文件。';
  } catch (error) {
    searchStatus.textContent = error.message;
  } finally {
    applyingReplacement = false;
    renderEditorSearch();
  }
}

document.getElementById('searchForm').addEventListener('submit', function (e) { e.preventDefault(); runEditorSearch(); });
previewReplace.addEventListener('click', function () { replacementPreview = true; renderEditorSearch(); });
applyReplace.addEventListener('click', applyEditorReplacements);
[searchText, searchScope, searchCase].forEach(function (control) {
  control.addEventListener('input', function () {
    searchRequest++;
    searchAbort?.abort();
    searchMatches = null;
    replacementPreview = false;
    searchStatus.textContent = '';
    renderEditorSearch();
  });
});
replacement.addEventListener('input', function () { replacementPreview = false; renderEditorSearch(); });
document.addEventListener('keydown', function (e) {
  if (!e.ctrlKey || e.altKey || e.metaKey) return;
  var key = e.key.toLowerCase();
  if (key === 'p' && !e.shiftKey) { e.preventDefault(); openQuickFiles(); }
  if (key === 'f' || (key === 'h' && !e.shiftKey)) {
    e.preventDefault();
    openEditorSearch(e.shiftKey ? 'project' : 'file', key === 'h');
  }
}, true);
