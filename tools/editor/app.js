// Csay 编辑器：app.js
document.getElementById('btnSave').addEventListener('click', function () { doSave(false); });
document.getElementById('btnOpen').addEventListener('click', function (e) {
  e.stopPropagation();
  var r = e.currentTarget.getBoundingClientRect();
  showMenu(r.left, r.bottom + 4, [
    menuItem('打开文件', openFileDialog, false, 'Ctrl+Shift+O'),
    menuItem('打开文件夹', openFolder, false, 'Ctrl+O'),
    menuItem('快速打开', openQuickFiles, false, 'Ctrl+P'),
    menuItem('当前文件符号', function () { openQuickFiles('@'); }, false, 'Ctrl+P @'),
    menuItem('项目符号', function () { openQuickFiles('#'); }, false, 'Ctrl+P #'),
    menuItem('重新打开已关闭的标签', reopenClosedTab)
  ]);
});
document.getElementById('btnRun').addEventListener('click', doRun);
document.getElementById('btnProject').addEventListener('click', editProject);
document.getElementById('btnPackage').addEventListener('click', packageProject);
document.getElementById('projCancel').addEventListener('click', closeProjectDialog);
document.getElementById('projSave').addEventListener('click', saveProjectForm);
document.getElementById('projUnityAliases').addEventListener('click', openUnityAliases);
document.getElementById('projPick').addEventListener('click', chooseProjectEntry);
projectModal.addEventListener('click', function (e) { if (e.target === projectModal) closeProjectDialog(); });
projectModal.addEventListener('keydown', function (e) {
  if (e.key === 'Enter' && e.target.tagName !== 'BUTTON') { e.preventDefault(); saveProjectForm(); }
  if (e.key === 'Escape') { e.preventDefault(); closeProjectDialog(); }
});
document.getElementById('btnDocs').addEventListener('click', function () { window.open('/docs'); });
document.getElementById('btnSettings').addEventListener('click', openSettings);
document.getElementById('settingsModal').addEventListener('click', function (e) { if (e.target === document.getElementById('settingsModal')) closeSettingsDialog(); });
document.getElementById('filter').addEventListener('input', function (e) { FILTER = e.target.value.trim(); renderTree(); });

document.addEventListener('click', hideMenu);
document.addEventListener('scroll', hideMenu, true);
window.addEventListener('resize', hideMenu);
document.addEventListener('keydown', function (e) { if (e.key === 'Escape') hideMenu(); });

function bindDockEditor(editor) {
  var wrapper = editor.getWrapperElement();
  function activateFocusedEditor() {
    var t = editor.state.csayTab;
    if (t && current() !== t) activate(TABS.indexOf(t), false);
    else if (t && problemTab !== t) selectProblemTab(t);
    if (t) selectTimelineFile(t);
  }
  editor.on('focus', activateFocusedEditor);
  wrapper.addEventListener('contextmenu', function (e) {
    e.preventDefault();
    e.stopPropagation();
    activateFocusedEditor();
    var pos = editor.coordsChar({ left: e.clientX, top: e.clientY }, 'window');
    var index = editor.indexFromPos(pos);
    var keep = editor.listSelections().some(function (range) {
      var anchor = editor.indexFromPos(range.anchor);
      var head = editor.indexFromPos(range.head);
      return index >= Math.min(anchor, head) && index <= Math.max(anchor, head);
    });
    if (!keep) editor.setCursor(pos);
    editor.focus();
    hideProblemHover();
    showMenu(e.clientX, e.clientY, editorMenu(pos));
  }, true);
  editor.on('change', function () {
    if (loading) return;
    var t = editor.state.csayTab;
    if (t && t.readOnly) return;
    if (editor === cm) {
      updateCursor();
    }
  });
  editor.on('cursorActivity', function () { if (editor === cm) updateCursor(); });
  bindEditorAssist(editor);
  bindDebugEditor(editor, function () { return editor.state.csayTab; });
  editor.setOption('extraKeys', dockEditorKeys);
}

var dockEditorKeys = {
  'Ctrl-S': function () { doSave(false); },
  'Shift-Ctrl-S': saveChangedTabs,
  'Ctrl-,': function () { openSettings(); },
  'Ctrl-Enter': function () { doRun(); },
  'F5': function () { doRun(); },
  'Alt-F5': startEditorDebug,
  'F9': function (editor) { toggleDebugBreakpoint(editor.state.csayTab, editor.getCursor().line); },
  'Ctrl-N': function () { newFile(); },
  'Ctrl-O': function () { openFolder(); },
  'Shift-Ctrl-O': function () { openFileDialog(); },
  'Ctrl-W': function () { if (ACTIVE >= 0) closeTab(ACTIVE); },
  'Ctrl-/': function () { if (!cm.getOption('readOnly')) cm.execCommand('toggleComment'); },
  'Ctrl-Space': function (editor) { showCsayHint(editor); },
  'Ctrl-Alt-I': insertInterpolation,
  'Ctrl-.': fixProblemAtCursor,
  'F12': function () { symbolRequest('definition', cm.getCursor()); },
  'Shift-F12': function () { symbolRequest('references', cm.getCursor()); },
  'F2': renameSymbol,
  'Shift-Alt-F': formatDocument,
  'Ctrl-Alt-F': formatSelection,
  'F1': function () { window.open('/docs'); },
  'Tab': completeEditorTab,
  'Shift-Tab': function (editor) {
    if (editor.getOption('readOnly')) return CodeMirror.Pass;
    editor.execCommand('indentLess');
  }
};
bindDockEditor(mainEditor);
renderTabs();

function hasUnsavedChanges() {
  return TABS.some(function (tab) { return tab.dirty; });
}

window.addEventListener('beforeunload', function (e) {
  flushEditorDrafts();
  saveSession();
  if (hasUnsavedChanges()) { e.preventDefault(); e.returnValue = ''; }
});

var editorInstance = document.querySelector('meta[name="csay-editor-instance"]');
var pendingEditorInstance = '';
var deferredEditorInstance = '';
var applyingEditorUpdate = false;
var releaseUpdateSession = null;
var resumeEditorUpdate = document.getElementById('resumeEditorUpdate');
var editorPageStorageKey = SESSION_KEY + '.page';
var editorPage = null;
var checkingEditorPage = null;
var diskCheckPending = false;
var editorEvents = null;
var editorEventsWorkspace = '';
var editorSessionTimer = 0;

function editorUpdateBlocked() {
  return restoringFiles || tabCloseInProgress || debugSession ||
    document.querySelector('#modal:not(.hidden), #projectModal:not(.hidden), #settingsModal:not(.hidden)');
}

async function applyEditorUpdate(force) {
  var instance = pendingEditorInstance;
  if (!instance || applyingEditorUpdate) return;
  if (!force && instance === deferredEditorInstance) return;
  if (editorUpdateBlocked()) {
    if (force) setStatus(debugSession ? '请先结束调试。' : '请先完成当前操作。');
    return;
  }
  applyingEditorUpdate = true;
  try {
    var pending = TABS.map(function (t) { return t.pendingSave; }).filter(Boolean);
    if (pending.length) await Promise.all(pending);
    if (editorUpdateBlocked()) return;
    resumeEditorUpdate.hidden = true;
    var session = releaseUpdateSession || captureEditorSession();
    if (hasUnsavedChanges()) {
      var result = await closeTabsInOrder(TABS.slice(), '更新编辑器');
      if (result !== 'closed' || hasUnsavedChanges()) {
        deferredEditorInstance = instance;
        resumeEditorUpdate.hidden = false;
        if (result !== 'save-failed') setStatus('已暂缓更新。');
        return;
      }
    }
    var openAfterPrompt = captureEditorSession();
    for (var file of openAfterPrompt.files) {
      if (!session.files.some(function (previous) { return previous.path === file.path; })) session.files.push(file);
    }
    try { sessionStorage.setItem(UPDATE_SESSION_KEY, JSON.stringify(session)); } catch (error) {}
    saveSession();
    location.replace('/?resume=1');
  } catch (error) {
    deferredEditorInstance = instance;
    resumeEditorUpdate.hidden = false;
    setStatus('更新前处理文件失败：' + error.message, 'err');
  } finally {
    applyingEditorUpdate = false;
  }
}

resumeEditorUpdate.addEventListener('click', function () { applyEditorUpdate(true); });

function checkEditorSession() {
  var page = editorPage;
  if (!page || checkingEditorPage === page) return;
  checkingEditorPage = page;
  var watched = collectEditorDiskFiles();
  fetch('/api/editor-session', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    signal: AbortSignal.timeout(10_000),
    body: JSON.stringify({ page: page, activeFile: current()?.path, files: watched.map(function (item) {
      return { file: item.file, diskStamp: item.diskStamp };
    }) })
  }).then(function (response) {
    return response.json();
  }).then(function (info) {
    if (page !== editorPage || !info.instance) return;
    if (info.instance === editorInstance.content) {
      checkEditorDiskChanges(watched, info.changes);
      return;
    }
    if (pendingEditorInstance !== info.instance && debugSession) {
      setStatus('编辑器已更新，调试结束后会继续更新页面。');
    }
    pendingEditorInstance = info.instance;
    void applyEditorUpdate(false);
  }).catch(function () {
    // 服务切换期间，等下一次轮询恢复连接。
  }).finally(function () {
    if (checkingEditorPage !== page) return;
    checkingEditorPage = null;
    if (diskCheckPending && page === editorPage) {
      diskCheckPending = false;
      checkEditorSession();
    }
  });
}

function startEditorSession() {
  if (editorPage) return;
  // 浏览器回收后台页后会重新加载，沿用该标签之前的登记。
  try {
    if (document.wasDiscarded) editorPage = sessionStorage.getItem(editorPageStorageKey);
    editorPage ||= crypto.randomUUID();
    sessionStorage.setItem(editorPageStorageKey, editorPage);
  } catch (error) {}
  editorPage ||= crypto.randomUUID();
  connectEditorEvents();
  checkEditorSession();
  editorSessionTimer = setInterval(checkEditorSession, 2000);
}

if (editorInstance) {
  startEditorSession();
  window.addEventListener('pageshow', startEditorSession);
  window.addEventListener('focus', checkEditorSession);
  document.addEventListener('visibilitychange', function () {
    connectEditorEvents();
    if (!document.hidden) checkEditorSession();
  });
  window.addEventListener('pagehide', function () {
    if (!editorPage) return;
    clearInterval(editorSessionTimer);
    editorEvents?.close();
    editorEvents = null;
    diskCheckPending = false;
    var payload = new Blob([JSON.stringify({ page: editorPage, closed: true })], { type: 'application/json' });
    editorPage = null;
    try { sessionStorage.removeItem(editorPageStorageKey); } catch (error) {}
    if (!navigator.sendBeacon('/api/editor-session', payload)) {
      fetch('/api/editor-session', { method: 'POST', body: payload, keepalive: true }).catch(function () {});
    }
  });
}

var launchParams = new URLSearchParams(location.search);
var resumeAfterUpdate = launchParams.get('resume') === '1';
if (resumeAfterUpdate) {
  launchParams.delete('resume');
  var launchQuery = launchParams.toString();
  history.replaceState(history.state, '', location.pathname + (launchQuery ? '?' + launchQuery : '') + location.hash);
}
var initial = launchParams.get('file') || '';
var initialWorkspace = launchParams.get('workspace') || '';
var initialLine = Number(launchParams.get('line')) || 0;
var initialColumn = Number(launchParams.get('column')) || 1;
var openRequests = Promise.resolve();
function connectEditorEvents() {
  if (!editorPage) return;
  var unity = currentUnityProject();
  var workspace = unity && TREE.editorEvents ? unity.assets : '';
  // 后台标签可能暂停心跳。保留事件连接，让服务能区分休眠和页面异常关闭。
  if (editorEvents?.readyState === EventSource.CLOSED && !document.hidden) editorEvents = null;
  if (editorEvents && workspace === editorEventsWorkspace) return;
  editorEvents?.close();
  editorEventsWorkspace = workspace;
  editorEvents = new EventSource('/api/editor-events?page=' + editorPage + '&' + (workspace ? 'workspace=' + encodeURIComponent(workspace) : 'disk=1'));
  editorEvents.addEventListener('disk', function () {
    if (document.hidden && !workspace) return;
    if (checkingEditorPage === editorPage) diskCheckPending = true;
    else checkEditorSession();
  });
  if (workspace) editorEvents.onmessage = function (event) {
    var request = JSON.parse(event.data);
    openRequests = openRequests.then(function () {
      if (editorEventsWorkspace !== workspace) return;
      return openPath(request.file, request.line, request.column).then(function (ok) { if (ok) window.focus(); });
    }).catch(function (error) { setStatus('打开 Unity 脚本失败：' + error, 'err'); });
  };
}
if (!initial) {
  var shouldRestore = !initialWorkspace && (SETTINGS.restoreTabs || resumeAfterUpdate);
  if (!shouldRestore || !restoreSession()) {
    updateTitle();
    loadTree(initialWorkspace);
  }
} else {
  fetch('/api/load?file=' + encodeURIComponent(initial))
    .then(function (r) { return r.json(); })
    .then(function (d) {
      if (d.error) { setStatus(d.error, 'err'); loadTree(''); return; }
      WORKSPACE = d.unityProject ? d.unityProject.assets : d.dir;
      TREE_ROOT = WORKSPACE;
      var session = d.unityProject ? readSession() : null;
      var previous = session && under(session.root, WORKSPACE) && session.files.find(function (file) { return file && file.path === d.file; });
      addTab(d, previous);
      if (initialLine > 0) gotoLine(initialLine, initialColumn);
      else if (previous && previous.cursor) cm.setCursor(previous.cursor);
      loadTree(TREE_ROOT);
    })
    .catch(function (e) { setStatus('编辑器初始化失败：' + e, 'err'); });
}
