// 本机草稿。每个打开的文件拥有独立草稿，恢复时再进入编辑缓冲区。
var DRAFT_PREFIX = 'csay.editor.draft.';
var draftList = document.getElementById('draftList');
var editorDraftsDialog = document.getElementById('editorDraftsDialog');
var editorDraftsTab = null;

function getEditorDraft(key) {
  try {
    var draft = JSON.parse(localStorage.getItem(key) || 'null');
    if (draft && typeof draft.path === 'string' && typeof draft.text === 'string' && typeof draft.base === 'string') {
      draft.key = key;
      return draft;
    }
  } catch (e) {}
  return null;
}

function listRecoverableEditorDrafts(t) {
  if (!t || t.readOnly) return [];
  var path = editorPathKey(t.path);
  var savedText = t.savedContent.replace(/\r\n?/g, '\n');
  var drafts = [];
  try {
    for (var i = 0; i < localStorage.length; i++) {
      var key = localStorage.key(i);
      if (!key.startsWith(DRAFT_PREFIX)) continue;
      var draft = getEditorDraft(key);
      if (draft && key !== t.draftKey && editorPathKey(draft.path) === path && draft.text !== savedText) drafts.push(draft);
    }
  } catch (e) {}
  return drafts.sort(function (a, b) { return b.time - a.time; });
}

function saveEditorDraft(t) {
  clearTimeout(t.draftTimer);
  t.draftTimer = null;
  var text = t.doc.getValue();
  if (!t.dirty || text === t.savedContent.replace(/\r\n?/g, '\n')) {
    clearEditorDraft(t);
    return;
  }
  t.draftKey = t.draftKey || DRAFT_PREFIX + crypto.randomUUID();
  try {
    localStorage.setItem(t.draftKey, JSON.stringify({
      path: t.path, base: t.savedContent, text: text, time: Date.now(), cursor: t.doc.getCursor()
    }));
  } catch (e) {
    setStatus('本机草稿保存失败，请手动保存文件。', 'err');
  }
}

function recordEditorDraft(t) {
  clearTimeout(t.draftTimer);
  t.draftTimer = setTimeout(function () {
    if (!TABS.includes(t)) return;
    saveEditorDraft(t);
    if (editorDraftsTab === t) renderEditorDrafts();
  }, 250);
}

function flushEditorDrafts() {
  TABS.forEach(function (t) { if (t.dirty) saveEditorDraft(t); });
}

function clearEditorDraft(t) {
  clearTimeout(t.draftTimer);
  t.draftTimer = null;
  try {
    if (t.draftKey) localStorage.removeItem(t.draftKey);
    if (t.recoveredDraft) {
      var saved = getEditorDraft(t.recoveredDraft.key);
      if (saved && saved.text === t.recoveredDraft.text) localStorage.removeItem(saved.key);
    }
  } catch (e) {}
  t.draftKey = null;
  t.recoveredDraft = null;
  if (editorDraftsTab === t) renderEditorDrafts();
}

async function readDraftDisk(path) {
  var response = await fetch('/api/load?file=' + encodeURIComponent(path));
  var data = await response.json();
  if (!response.ok || data.error) throw new Error(data.error || '无法读取磁盘版本。');
  return data.content;
}

async function compareEditorDraft(key) {
  var draft = getEditorDraft(key);
  if (!draft) return renderEditorDrafts();
  closeTimelineComparison();
  var comparison = timelineSelection = { draftKey: key };
  try {
    var disk = await readDraftDisk(draft.path);
    if (timelineSelection === comparison) showTimelineComparison(draft.path, '磁盘版本', disk, '本机草稿', draft.text);
  } catch (error) {
    if (timelineSelection === comparison) setStatus(error.message, 'err');
  }
}

async function restoreEditorDraft(key) {
  var draft = getEditorDraft(key);
  if (!draft) return renderEditorDrafts();
  try {
    var disk = await readDraftDisk(draft.path);
    if (disk !== draft.base && !await askConfirm('恢复草稿', '磁盘版本已改变。恢复后可以先核对内容，再选择是否保存。确定恢复到编辑区？')) return;
    if (!await openPath(draft.path)) return;
    var t = TABS.find(function (tab) { return editorPathKey(tab.path) === editorPathKey(draft.path); });
    if (!t || t.readOnly) { setStatus('当前文件无法恢复为可编辑文本。', 'err'); return; }
    if (t.dirty && t.doc.getValue() !== draft.text && !await askConfirm('恢复草稿', '当前文件也有未保存修改。确定把草稿内容恢复到编辑区？可以用撤销找回当前内容。')) return;
    if (!TABS.includes(t)) return;
    if (t.doc.getValue() !== draft.text) {
      var end = t.doc.lastLine();
      t.doc.replaceRange(draft.text, { line: 0, ch: 0 }, { line: end, ch: t.doc.getLine(end).length }, 'restoreDraft');
    }
    if (draft.cursor) t.doc.setCursor(draft.cursor);
    syncTabDirty(t);
    t.recoveredDraft = draft;
    if (t.dirty) saveEditorDraft(t);
    else clearEditorDraft(t);
    renderTabs();
    closeTimelineComparison();
    setStatus('草稿已恢复到编辑区');
  } catch (error) {
    setStatus(error.message, 'err');
  }
}

function openEditorDrafts(t) {
  var index = TABS.indexOf(t);
  if (index < 0) return;
  activate(index);
  editorDraftsTab = t;
  editorDraftsDialog.showModal();
  renderEditorDrafts();
}

function renderEditorDrafts() {
  if (!editorDraftsDialog.open) return;
  var t = editorDraftsTab;
  draftList.textContent = '';
  var drafts = listRecoverableEditorDrafts(t);
  if (!drafts.length) draftList.textContent = '没有待恢复的草稿';
  drafts.forEach(function (draft) {
    var row = document.createElement('div');
    row.className = 'search-fields';
    var label = document.createElement('span');
    label.className = 'draft-path';
    label.textContent = relPath(draft.path) + ' · ' + new Date(draft.time).toLocaleString();
    row.appendChild(label);
    var actions = [
      ['恢复到编辑区', function () { editorDraftsDialog.close(); restoreEditorDraft(draft.key); }],
      ['对比', function () { editorDraftsDialog.close(); compareEditorDraft(draft.key); }],
      ['丢弃', async function () {
        var existing = getEditorDraft(draft.key);
        if (!existing) return renderEditorDrafts();
        editorDraftsDialog.close();
        if (await askConfirm('丢弃草稿', '确定删除「' + baseName(draft.path) + '」的这份本机草稿？')) {
          var latest = getEditorDraft(draft.key);
          if (latest && latest.time === existing.time && latest.text === existing.text) localStorage.removeItem(latest.key);
          if (timelineSelection?.draftKey === draft.key) closeTimelineComparison();
        }
        if (listRecoverableEditorDrafts(t).length) openEditorDrafts(t);
      }]
    ];
    actions.forEach(function (action) {
      var button = document.createElement('button');
      button.type = 'button';
      button.textContent = action[0];
      button.addEventListener('click', action[1]);
      row.appendChild(button);
    });
    draftList.appendChild(row);
  });
}

window.addEventListener('pagehide', flushEditorDrafts);
window.addEventListener('storage', function (event) {
  if (event.key && event.key.startsWith(DRAFT_PREFIX)) renderEditorDrafts();
});
