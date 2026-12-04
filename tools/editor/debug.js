// Csay 编辑器的断点、调试会话和检查面板。
var DEBUG_BREAKPOINTS_KEY = 'csay.editor.breakpoints';
var debugBreakpoints = new Map();
var debugSession = null;
var debugPhase = 'idle';
var debugLocation = null;
var debugCommandPending = false;
var debugStatus = document.getElementById('debugStatus');
var debugStart = document.getElementById('debugStart');
var debugStack = document.getElementById('debugStack');
var debugVariables = document.getElementById('debugVariables');
var debugOutput = document.getElementById('debugOutput');
var debugInputForm = document.getElementById('debugInputForm');
var debugInput = document.getElementById('debugInput');
var sendDebugInput = debugInputForm.querySelector('button');
var debugBreakpointList = document.getElementById('debugBreakpoints');
var debugActions = document.querySelectorAll('[data-debug]');

try {
  var savedDebugBreakpoints = JSON.parse(localStorage.getItem(DEBUG_BREAKPOINTS_KEY) || '{}');
  Object.keys(savedDebugBreakpoints).forEach(function (path) {
    var lines = savedDebugBreakpoints[path];
    if (!Array.isArray(lines)) return;
    var entries = Array.from(new Set(lines.filter(function (line) { return Number.isSafeInteger(line) && line > 0; })))
      .map(function (line) { return { line: line }; });
    if (entries.length) debugBreakpoints.set(editorPathKey(path), { path: path, entries: entries });
  });
} catch (e) {}

function debugBreakpointLines() {
  var files = Object.create(null);
  debugBreakpoints.forEach(function (file) {
    files[file.path] = file.entries.map(function (entry) { return entry.line; });
  });
  return files;
}

function paintDebugEditor(editor) {
  var getTab = editor.state.csayDebugTab;
  var t = getTab && getTab();
  var doc = editor.getDoc();
  var markers = new Map();
  var file = t && t.doc === doc && debugBreakpoints.get(editorPathKey(t.path));
  if (file) {
    file.entries.forEach(function (entry) {
      if (entry.line > doc.lastLine() + 1) return;
      var line = entry.line - 1;
      entry.doc = doc;
      entry.handle = doc.getLineHandle(line);
      markers.set(line, '●');
    });
  }
  var currentLine = t && t.doc === doc && debugLocation && editorPathKey(t.path) === editorPathKey(debugLocation.path)
    ? debugLocation.line - 1 : -1;
  if (currentLine >= 0 && currentLine <= doc.lastLine()) markers.set(currentLine, markers.has(currentLine) ? '◆' : '▶');
  editor.operation(function () {
    editor.clearGutter('csay-breakpoints');
    if (editor.state.csayDebugMarker) {
      editor.state.csayDebugMarker.clear();
      editor.state.csayDebugMarker = null;
    }
    markers.forEach(function (symbol, line) {
      var marker = document.createElement('span');
      marker.className = 'csay-breakpoint' + (line === currentLine ? ' at-stop' : '');
      marker.textContent = symbol;
      marker.title = line === currentLine ? '当前暂停位置' : '断点';
      editor.setGutterMarker(line, 'csay-breakpoints', marker);
    });
    if (currentLine >= 0 && currentLine <= doc.lastLine()) {
      editor.state.csayDebugMarker = doc.markText(
        { line: currentLine, ch: 0 }, { line: currentLine, ch: doc.getLine(currentLine).length },
        { className: 'csay-debug-line' }
      );
    }
  });
}

function paintDebugEditors() {
  paintDebugEditor(mainEditor);
  if (panelEditor) paintDebugEditor(panelEditor);
  TABS.forEach(function (t) { if (t.floatEditor) paintDebugEditor(t.floatEditor); });
}

function breakpointLocationButton(path, line) {
  var button = document.createElement('button');
  button.type = 'button';
  button.textContent = baseName(path) + ':' + line;
  button.title = path;
  button.addEventListener('click', function () { openLocation(path, line, 1); });
  return button;
}

function renderDebugBreakpoints() {
  debugBreakpointList.textContent = '';
  debugBreakpoints.forEach(function (file) {
    file.entries.forEach(function (entry) {
      var row = document.createElement('div');
      row.className = 'debug-row';
      row.appendChild(breakpointLocationButton(file.path, entry.line));
      var remove = document.createElement('button');
      remove.type = 'button';
      remove.textContent = '×';
      remove.setAttribute('aria-label', '移除断点 ' + baseName(file.path) + ':' + entry.line);
      remove.addEventListener('click', function () { changeDebugBreakpoint(file.path, entry.line); });
      row.appendChild(remove);
      debugBreakpointList.appendChild(row);
    });
  });
  if (!debugBreakpointList.childElementCount) debugBreakpointList.textContent = '暂无断点';
}

function saveDebugBreakpoints(path, sync) {
  try { localStorage.setItem(DEBUG_BREAKPOINTS_KEY, JSON.stringify(debugBreakpointLines())); } catch (e) {}
  renderDebugBreakpoints();
  paintDebugEditors();
  if (!debugSession || sync === false) return;
  if (!debugSession.id) {
    debugSession.changed.add(path);
  } else {
    syncDebugBreakpoints(debugSession, path);
  }
}

function changeDebugBreakpoint(path, line) {
  var key = editorPathKey(path);
  var file = debugBreakpoints.get(key) || { path: path, entries: [] };
  var index = file.entries.findIndex(function (entry) { return entry.line === line; });
  if (index >= 0) file.entries.splice(index, 1);
  else file.entries.push({ line: line });
  file.entries.sort(function (a, b) { return a.line - b.line; });
  if (file.entries.length) debugBreakpoints.set(key, file);
  else debugBreakpoints.delete(key);
  saveDebugBreakpoints(path, !TABS.some(function (t) { return editorPathKey(t.path) === key && t.dirty; }));
}

function moveDebugBreakpoints(from, to) {
  var moved = false;
  for (var file of Array.from(debugBreakpoints.values())) {
    if (!under(file.path, from)) continue;
    debugBreakpoints.delete(editorPathKey(file.path));
    file.path = to + file.path.slice(from.length);
    debugBreakpoints.set(editorPathKey(file.path), file);
    moved = true;
  }
  if (moved) saveDebugBreakpoints(to, false);
}

function toggleDebugBreakpoint(t, line) {
  if (!t || t.preview || t.unityProject) return;
  changeDebugBreakpoint(t.path, line + 1);
}

function bindDebugEditor(editor, getTab) {
  editor.state.csayDebugTab = getTab;
  editor.setOption('gutters', ['csay-breakpoints']);
  editor.on('gutterClick', function (_, line, gutter, event) {
    if (event.button !== 0 || (gutter !== 'csay-breakpoints' && gutter !== 'CodeMirror-linenumbers')) return;
    toggleDebugBreakpoint(getTab(), line);
  });
  editor.on('swapDoc', function () {
    var t = getTab();
    var showBreakpoints = !(t && t.preview);
    if (editor.getOption('gutters').includes('csay-breakpoints') !== showBreakpoints) {
      editor.setOption('gutters', showBreakpoints ? ['csay-breakpoints'] : []);
    }
    paintDebugEditor(editor);
  });
  editor.on('changes', function (_, changes) {
    var t = getTab();
    if (!t) return;
    var file = debugBreakpoints.get(editorPathKey(t.path));
    if (!file) return;
    var wholeDocument = changes.some(function (change) { return change.origin === 'setValue'; });
    var moved = false;
    file.entries = file.entries.filter(function (entry) {
      if (entry.doc !== t.doc || !entry.handle) return true;
      var number = t.doc.getLineNumber(entry.handle);
      if (number === null && wholeDocument) {
        entry.handle = null;
        return entry.line <= t.doc.lastLine() + 1;
      }
      if (number === null) { moved = true; return false; }
      if (number + 1 !== entry.line) { entry.line = number + 1; moved = true; }
      return true;
    });
    if (!file.entries.length) debugBreakpoints.delete(editorPathKey(t.path));
    if (moved || wholeDocument) saveDebugBreakpoints(t.path, false);
  });
  paintDebugEditor(editor);
}

async function debugRequest(url, body) {
  var response = await fetch(url, body ? {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body)
  } : undefined);
  var data = await response.json();
  if (!response.ok) throw new Error(data.error || '调试请求失败。');
  return data;
}

async function syncDebugBreakpoints(session, path) {
  var file = debugBreakpoints.get(editorPathKey(path));
  try {
    await debugRequest('/api/debug/command', {
      session: session.id, action: 'breakpoints', file: path,
      lines: file ? file.entries.map(function (entry) { return entry.line; }) : []
    });
  } catch (error) {
    if (debugSession === session) setStatus('更新断点失败：' + error.message, 'err');
  }
}

function updateDebugControls() {
  debugStart.disabled = !!debugSession;
  debugInputForm.hidden = !debugSession || !debugSession.input;
  sendDebugInput.disabled = debugCommandPending;
  debugActions.forEach(function (button) {
    var action = button.dataset.debug;
    button.disabled = !debugSession || !debugSession.id || debugCommandPending
      || (action !== 'stop' && (action === 'pause' ? debugPhase !== 'running' : debugPhase !== 'paused'));
  });
}

function showDebugDetails(state) {
  var labels = { starting: '正在编译调试版本…', running: '运行中', paused: '已暂停', input: '程序等待输入', finished: '程序已结束', error: '调试失败' };
  var reasons = { entry: '入口', breakpoint: '断点', step: '单步', pause: '手动暂停' };
  debugStatus.textContent = state.error || (state.reason === 'stop' ? '已停止' : labels[state.phase]);
  if (state.phase === 'paused' && reasons[state.reason]) debugStatus.textContent += ' · ' + reasons[state.reason];
  debugStack.textContent = '';
  state.stack.forEach(function (frame) {
    var item;
    if (frame.source && frame.source.path && frame.line > 0) {
      item = breakpointLocationButton(frame.source.path, frame.line);
      item.textContent = frame.name + ' · ' + item.textContent;
    } else {
      item = document.createElement('div');
      item.textContent = frame.name;
    }
    debugStack.appendChild(item);
  });
  if (!debugStack.childElementCount) debugStack.textContent = '暂停后显示';
  debugVariables.textContent = '';
  state.variables.forEach(function (variable) {
    var name = document.createElement('dt');
    var value = document.createElement('dd');
    name.textContent = variable.name;
    value.textContent = variable.value;
    debugVariables.append(name, value);
  });
  if (!debugVariables.childElementCount) {
    var empty = document.createElement('dt');
    empty.textContent = state.phase === 'paused' ? '无' : '暂停后显示';
    debugVariables.appendChild(empty);
  }
  if (debugOutput.textContent !== state.output) {
    var follow = debugOutput.scrollTop + debugOutput.clientHeight >= debugOutput.scrollHeight - 4;
    debugOutput.textContent = state.output;
    if (follow) debugOutput.scrollTop = debugOutput.scrollHeight;
  }
}

function applyDebugState(session, state) {
  if (debugSession !== session || !state.phase || state.revision < session.revision) return;
  session.revision = state.revision;
  debugPhase = state.phase;
  var newInput = state.input && session.input !== state.input;
  session.input = state.input;
  showDebugDetails(state);
  if (debugPhase === 'paused' && session.stop !== state.stop) {
    session.stop = state.stop;
    var frame = state.stack[0];
    if (frame && frame.source && frame.source.path && frame.line > 0) {
      debugLocation = { path: frame.source.path, line: frame.line };
      paintDebugEditors();
      openPath(frame.source.path, frame.line, frame.column || 1);
    }
  } else if (debugPhase !== 'paused' && debugLocation) {
    debugLocation = null;
    paintDebugEditors();
  }
  if (debugPhase === 'finished' || debugPhase === 'error') {
    clearTimeout(session.timer);
    debugSession = null;
  }
  updateDebugControls();
  if (newInput) {
    debugInput.value = '';
    document.getElementById('debugOutputBox').open = true;
    tab('d');
    debugInput.focus();
  }
}

async function pollEditorDebug(session) {
  if (debugSession !== session) return;
  try {
    var state = await debugRequest('/api/debug?session=' + encodeURIComponent(session.id) + '&revision=' + session.revision);
    applyDebugState(session, state);
  } catch (error) {
    if (debugSession !== session) return;
    debugStatus.textContent = error.message;
    debugSession = null;
    debugLocation = null;
    paintDebugEditors();
    updateDebugControls();
  }
  if (debugSession === session) session.timer = setTimeout(function () { pollEditorDebug(session); }, 150);
}

async function startEditorDebug() {
  if (debugSession) {
    tab('d');
    return;
  }
  var t = current();
  if (!t) { setStatus('请先打开要调试的 .csay 文件。', 'err'); return; }
  if (t.preview) { setStatus('请选择要调试的 Csay 源文件。'); return; }
  if (t.unityProject) { setStatus('Unity 脚本请在 Unity 中调试。', 'err'); return; }
  var session = { id: null, revision: 0, stop: 0, input: null, changed: new Set(), timer: 0 };
  debugSession = session;
  debugPhase = 'starting';
  debugOutput.textContent = '';
  debugStatus.textContent = '正在保存并启动调试…';
  updateDebugControls();
  tab('d');
  try {
    for (var file of TABS.slice()) {
      if (file.dirty && !(await saveTab(file))) throw new Error('保存失败，调试未启动。');
    }
    if (!TABS.includes(t) || TABS.some(function (file) { return file.dirty; })) {
      throw new Error('文件在保存期间发生变化，请重新启动调试。');
    }
    var breakpoints = debugBreakpointLines();
    session.changed.clear();
    var state = await debugRequest('/api/debug/start', {
      file: t.path, content: t.doc.getValue(), breakpoints: breakpoints,
      stopOnEntry: !debugBreakpoints.has(editorPathKey(t.path))
    });
    session.id = state.session;
    applyDebugState(session, state);
    session.changed.forEach(function (path) { syncDebugBreakpoints(session, path); });
    pollEditorDebug(session);
  } catch (error) {
    if (debugSession !== session) return;
    debugSession = null;
    debugPhase = 'error';
    debugStatus.textContent = error.message;
    updateDebugControls();
  }
}

async function editorDebugCommand(action) {
  var session = debugSession;
  if (!session || !session.id || debugCommandPending) return;
  if (action === 'input') {
    if (debugPhase !== 'input' || !session.input) return;
  } else if (action !== 'stop' && (action === 'pause' ? debugPhase !== 'running' : debugPhase !== 'paused')) return;
  debugCommandPending = true;
  updateDebugControls();
  try {
    var request = { session: session.id, action: action };
    if (action === 'input') {
      request.input = session.input;
      request.text = debugInput.value;
    }
    var state = await debugRequest('/api/debug/command', request);
    applyDebugState(session, state);
  } catch (error) {
    if (debugSession === session) setStatus(error.message, 'err');
  } finally {
    debugCommandPending = false;
    updateDebugControls();
  }
}

document.getElementById('btnDebug').addEventListener('click', startEditorDebug);
debugStart.addEventListener('click', startEditorDebug);
debugInputForm.addEventListener('submit', function (event) {
  event.preventDefault();
  editorDebugCommand('input');
});
debugActions.forEach(function (button) {
  button.addEventListener('click', function () { editorDebugCommand(button.dataset.debug); });
});
document.addEventListener('keydown', function (e) {
  if (!debugSession || !debugSession.id || e.ctrlKey || e.altKey || e.metaKey) return;
  var action = e.key === 'F10' && !e.shiftKey ? 'next'
    : e.key === 'F11' ? (e.shiftKey ? 'stepOut' : 'stepIn')
    : e.key === 'F5' && e.shiftKey ? 'stop' : '';
  if (!action) return;
  e.preventDefault();
  editorDebugCommand(action);
});
window.addEventListener('pagehide', function () {
  if (!debugSession || !debugSession.id) return;
  var payload = new Blob([JSON.stringify({ session: debugSession.id, action: 'stop' })], { type: 'application/json' });
  if (!navigator.sendBeacon('/api/debug/command', payload)) fetch('/api/debug/command', { method: 'POST', body: payload, keepalive: true }).catch(function () {});
});
renderDebugBreakpoints();
