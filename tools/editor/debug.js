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
var debugWatches = [];
var debugWatchValues = null;
var debugInspectFrame = null;
var debugExpressions;
var debugExpressionUrl = document.currentScript?.dataset.debugExpressions || '/editor/debug-expressions.js';

function breakpointData(entry) {
  if (!entry.condition && !entry.hitCondition && !entry.logMessage) return entry.line;
  return { line: entry.line, condition: entry.condition, hitCondition: entry.hitCondition, logMessage: entry.logMessage };
}

try {
  var savedDebugBreakpoints = JSON.parse(localStorage.getItem(DEBUG_BREAKPOINTS_KEY) || '{}');
  Object.keys(savedDebugBreakpoints).forEach(function (path) {
    var lines = savedDebugBreakpoints[path];
    if (!Array.isArray(lines)) return;
    var entries = lines.map(function (item) { return typeof item === 'number' ? { line: item } : item; })
      .filter(function (item) { return Number.isSafeInteger(item?.line) && item.line > 0; });
    if (entries.length) debugBreakpoints.set(editorPathKey(path), { path: path, entries: entries });
  });
} catch (e) {}

function debugBreakpointLines() {
  var files = Object.create(null);
  debugBreakpoints.forEach(function (file) {
    files[file.path] = file.entries.map(breakpointData);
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
      markers.set(line, entry.logMessage ? '◇' : entry.condition || entry.hitCondition ? '◉' : '●');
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

async function configureBreakpoint(file, entry, key, title, description) {
  var text = await askText(title, description + '。留空可清除。', entry[key]);
  if (text === null) return;
  text = text.trim();
  var expressions = await import(debugExpressionUrl);
  if (text.length > 1024) { setStatus('断点设置最多 1024 个字符', 'err'); return; }
  if (text && ((key === 'condition' && !expressions.parseCondition(text)) ||
      (key === 'hitCondition' && !expressions.parseHitCondition(text)))) {
    setStatus('无法解析' + title + '，已保留原设置', 'err');
    return;
  }
  entry[key] = text;
  saveDebugBreakpoints(file.path, !TABS.some(function (t) { return t.dirty && editorPathKey(t.path) === editorPathKey(file.path); }));
}

function renderDebugBreakpoints() {
  debugBreakpointList.textContent = '';
  debugBreakpoints.forEach(function (file) {
    file.entries.forEach(function (entry) {
      var row = document.createElement('div');
      row.className = 'debug-row';
      row.appendChild(breakpointLocationButton(file.path, entry.line));
      var config = document.createElement('button');
      config.type = 'button';
      config.textContent = entry.logMessage ? '日志' : entry.condition || entry.hitCondition ? '条件' : '设置';
      if (typeof breakpointData(entry) !== 'number') config.className = 'configured';
      config.title = [entry.condition, entry.hitCondition, entry.logMessage].filter(Boolean).join('\n') || '设置断点';
      config.addEventListener('click', function () {
        var rect = config.getBoundingClientRect();
        function option(key, label, description) {
          return menuItem(label + (entry[key] ? ' ✓' : ''), function () { configureBreakpoint(file, entry, key, label, description); });
        }
        showMenu(rect.left, rect.bottom, [
          option('condition', '断点条件', '例如 次数 >= 3 && 剩余 > 0'),
          option('hitCondition', '命中次数', '例如 == 3 只在第三次触发，% 2 每两次触发'),
          option('logMessage', '日志点', '输出后继续执行，例如 当前次数 {次数}'),
        ]);
      });
      row.appendChild(config);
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
  if (!t || t.preview || t.unitySource) return;
  changeDebugBreakpoint(t.path, line + 1);
}

function bindDebugEditor(editor, getTab) {
  editor.state.csayDebugTab = getTab;
  editor.setOption('gutters', ['csay-breakpoints']);
  editor.on('gutterClick', function (_, line, gutter, event) {
    if (event.button !== 0 || gutter !== 'csay-breakpoints') return;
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
  paintDebugEditor(editor);
}

// 整段替换会销毁 CodeMirror 的行对象。按文档的实际改动更新断点，后台标签也能跟随。
function trackDebugBreakpoints(t, change) {
  if (debugSession?.edited) {
    debugSession.edited.add(editorPathKey(t.path));
    if (debugLocation && editorPathKey(debugLocation.path) === editorPathKey(t.path)) {
      debugLocation = null;
      paintDebugEditors();
      debugStatus.textContent = '源码已修改，重新调试后生效。';
    }
  }
  if (!debugBreakpoints.size || (change.removed.length === 1 && change.text.length === 1)) return;
  var key = editorPathKey(t.path), file = debugBreakpoints.get(key);
  if (!file) return;
  var start = change.from.line + 1, end = change.to.line + 1;
  var delta = change.text.length - change.removed.length;
  if (file.entries[file.entries.length - 1].line < start) return;
  // 整行插入、删除时，末尾的空串属于下一行，不能与重复语句配对。
  var wholeLines = !change.from.ch && !change.to.ch && change.text.at(-1) === '';
  var mapping;
  file.entries = file.entries.filter(function (entry) {
    if (entry.line < start) return true;
    if (entry.line > end || (wholeLines && entry.line === end)) {
      entry.line += delta;
      return true;
    }
    if (!delta && change.origin !== 'setValue' && change.origin !== '+format') return true;
    mapping ??= debugLineMapping(t.doc, change, wholeLines);
    var line = mapping[entry.line - start];
    if (line === undefined) return false;
    entry.line = start + line;
    return true;
  });
  if (!file.entries.length) debugBreakpoints.delete(key);
  saveDebugBreakpoints(t.path, false);
}

function debugLineMapping(doc, change, wholeLines) {
  var before = change.removed.slice(), after = change.text.slice();
  if (wholeLines) {
    before.pop();
    after.pop();
  } else {
    var prefix = doc.getLine(change.from.line)?.slice(0, change.from.ch) || '';
    var suffix = doc.getLine(change.from.line + after.length - 1)?.slice(after.at(-1).length + (after.length === 1 ? prefix.length : 0)) || '';
    for (var lines of [before, after]) {
      lines[0] = prefix + lines[0];
      lines[lines.length - 1] += suffix;
    }
  }
  var edits = CsayTimelineEdits(before.map(line => line.trim()), after.map(line => line.trim()));
  var mapping = [], left = 0, right = 0;
  for (var index = 0; index < edits.length;) {
    if (edits[index] === '=') {
      mapping[left++] = right++;
      index++;
      continue;
    }
    var removed = left, added = right;
    while (index < edits.length && edits[index] !== '=') {
      if (edits[index++] === '-') left++;
      else right++;
    }
    while (removed < left && added < right) mapping[removed++] = added++;
  }
  return mapping;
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
  if (session.edited?.has(editorPathKey(path))) {
    setStatus('源码已修改，此文件的断点将在重新调试后生效。');
    return;
  }
  var file = debugBreakpoints.get(editorPathKey(path));
  try {
    await debugRequest('/api/debug/command', {
      session: session.id, action: 'breakpoints', file: path,
      lines: file ? file.entries.map(breakpointData) : []
    });
  } catch (error) {
    if (debugSession === session) setStatus('更新断点失败：' + error.message, 'err');
  }
}

function updateDebugControls() {
  debugStart.textContent = debugSession ? '重新调试' : '开始调试';
  debugStart.title = debugSession ? '从原入口重新调试 (Ctrl+Shift+F5)' : '开始调试 (Alt+F5)';
  debugStart.disabled = debugCommandPending || !!(debugSession && !debugSession.id);
  debugInputForm.hidden = !debugSession || !debugSession.input;
  sendDebugInput.disabled = debugCommandPending;
  debugActions.forEach(function (button) {
    var action = button.dataset.debug;
    button.disabled = !debugSession || !debugSession.id || debugCommandPending
      || (action !== 'stop' && (action === 'pause' ? debugPhase !== 'running' : debugPhase !== 'paused'));
  });
}

function inspectDebugValue(args) {
  return debugRequest('/api/debug/inspect', { session: debugSession.id, frame: debugInspectFrame, ...args });
}

function appendDebugVariable(box, variable) {
  var name = document.createElement('dt');
  var value = document.createElement('dd');
  name.textContent = variable.name;
  name.title = variable.type;
  value.textContent = variable.value === '' ? '""' : variable.value;
  box.append(name, value);
  if (!variable.variablesReference) return;
  var children = document.createElement('dd');
  value.replaceChildren(debugExpansion(variable, children));
  box.appendChild(children);
}

function debugExpansion(variable, children, compact) {
  var expand = document.createElement('button');
  expand.type = 'button';
  expand.className = 'debug-expand';
  expand.setAttribute('aria-expanded', 'false');
  if (!compact) expand.textContent = variable.value;
  expand.title = '展开或折叠 ' + variable.name;
  if (compact) expand.setAttribute('aria-label', expand.title);
  children.className = 'debug-children';
  children.hidden = true;
  expand.onclick = function () {
    children.hidden = !children.hidden;
    expand.setAttribute('aria-expanded', String(!children.hidden));
    if (!children.hidden && !children.childElementCount) loadPage(0);
  };
  return expand;

  async function loadPage(start) {
    var count = 32;
    var total = variable.indexedVariables ?? variable.namedVariables;
    children.textContent = '读取中…';
    expand.disabled = true;
    try {
      var page = await inspectDebugValue({ reference: variable.variablesReference, start, count });
      if (!children.isConnected) return;
      children.textContent = '';
      if (total > count) {
        var nav = document.createElement('div');
        nav.className = 'debug-pages';
        function step(label, description, offset) {
          var button = document.createElement('button');
          button.type = 'button';
          button.textContent = label;
          button.title = description;
          button.setAttribute('aria-label', description);
          button.disabled = offset < 0 || offset >= total;
          button.onclick = function () { loadPage(offset); };
          return button;
        }
        var jump = document.createElement('input');
        jump.inputMode = 'numeric';
        jump.value = start;
        var positionName = variable.namedVariables || /^表<.*>$/.test(variable.type) ? '显示位置' : '下标';
        jump.title = '输入' + positionName + '并按回车跳转，从 0 开始';
        jump.setAttribute('aria-label', jump.title);
        var warning = document.createElement('div');
        warning.className = 'debug-page-warning';
        warning.setAttribute('role', 'alert');
        jump.oninput = function () {
          jump.removeAttribute('aria-invalid');
          warning.textContent = '';
        };
        jump.onkeydown = function (event) {
          if (event.key !== 'Enter' || event.isComposing) return;
          event.preventDefault();
          var digits = jump.value.trim().replace(/[０-９]/g, ch => String.fromCharCode(ch.charCodeAt(0) - 0xfee0));
          if (/^\d+$/.test(digits) && Number(digits) < total) loadPage(Number(digits));
          else {
            jump.setAttribute('aria-invalid', 'true');
            warning.textContent = positionName + '必须是 0 到 ' + (total - 1) + ' 之间的整数';
            jump.select();
          }
        };
        nav.append(step('‹', '上一页', start === 0 ? -1 : Math.max(0, start - count)), jump,
          '–' + (start + page.variables.length - 1), step('›', '下一页', start + count));
        children.append(nav, warning);
      }
      var items = document.createElement('dl');
      page.variables.forEach(function (item) { appendDebugVariable(items, item); });
      children.appendChild(items);
      expand.scrollIntoView({ block: 'nearest' });
    } catch (error) {
      children.textContent = error.message;
    } finally {
      expand.disabled = false;
    }
  }
}

function renderDebugWatches() {
  var box = document.getElementById('debugWatches');
  box.textContent = debugWatches.length ? '' : '暂无监视表达式';
  debugWatches.forEach(function (expr, index) {
    var row = document.createElement('div');
    row.className = 'debug-row';
    var label = document.createElement('button');
    label.type = 'button';
    function show(value, variable) {
      label.textContent = expr + ' = ' + (value === '' ? '""' : value ?? '不可用');
      if (variable?.variablesReference && row.isConnected) {
        var children = document.createElement('div');
        row.insertBefore(debugExpansion({ ...variable, name: expr }, children, true), remove);
        row.after(children);
      }
    }
    label.title = '编辑监视表达式';
    label.onclick = function () { editDebugWatch(index); };
    var remove = document.createElement('button');
    remove.type = 'button';
    remove.textContent = '×';
    remove.setAttribute('aria-label', '移除监视 ' + expr);
    remove.onclick = function () { debugWatches.splice(index, 1); saveDebugWatches(); };
    row.append(label, remove);
    box.appendChild(row);
    if (debugWatchValues && /[.．【［\[]/.test(expr) && debugWatchValues.some(v => v.variablesReference)) {
      show('读取中…');
      inspectDebugValue({ expression: expr }).then(function (data) {
        show(data.result, data);
      }, function (error) {
        show(null);
        label.title = error.message;
      });
    } else if (debugWatchValues && debugExpressions) {
      var variable = debugExpressions.inspectExpression(expr, debugWatchValues);
      show(variable?.value, variable);
    } else show('暂停后显示');
  });
}

function saveDebugWatches() {
  try { localStorage.setItem('csay.editor.watches', JSON.stringify(debugWatches)); } catch (e) {}
  renderDebugWatches();
}

async function editDebugWatch(index) {
  var expr = await askText('监视表达式', '输入变量或表达式，例如 单价 × 数量、订单【０】.编号、库存【“茶”】', debugWatches[index]);
  if (!expr || !expr.trim()) return;
  if (expr.length > 1024) { setStatus('监视表达式最多 1024 个字符', 'err'); return; }
  debugExpressions = await import(debugExpressionUrl);
  debugWatches[index] = expr.trim();
  saveDebugWatches();
}

document.getElementById('debugAddWatch').onclick = function () { editDebugWatch(debugWatches.length); };
try {
  var savedWatches = JSON.parse(localStorage.getItem('csay.editor.watches') || '[]');
  if (Array.isArray(savedWatches)) debugWatches = savedWatches.filter(function (item) { return typeof item === 'string' && item.length <= 1024; });
} catch (e) {}
if (debugWatches.length) import(debugExpressionUrl).then(function (module) { debugExpressions = module; renderDebugWatches(); });
renderDebugWatches();

function showDebugDetails(state) {
  var keepVariables = state.phase === 'paused' && debugWatchValues !== null && debugInspectFrame === state.frame;
  debugInspectFrame = state.frame;
  debugWatchValues = state.phase === 'paused' ? state.variables : null;
  if (!keepVariables) renderDebugWatches();
  var labels = { starting: '正在编译调试版本…', running: '运行中', paused: '已暂停', input: '程序等待输入', finished: '程序已结束', error: '调试失败' };
  var reasons = { entry: '入口', breakpoint: '断点', step: '单步', pause: '手动暂停' };
  debugStatus.textContent = state.error || (state.reason === 'stop' ? '已停止' : labels[state.phase]);
  if (state.phase === 'paused' && reasons[state.reason]) debugStatus.textContent += ' · ' + reasons[state.reason];
  debugStack.textContent = '';
  state.stack.forEach(function (frame) {
    var item;
    if (frame.source && frame.source.path && frame.line > 0) {
      item = document.createElement('button');
      item.type = 'button';
      item.title = frame.source.path;
      item.textContent = frame.name + ' · ' + baseName(frame.source.path) + ':' + frame.line;
      item.setAttribute('aria-current', frame.id === state.frame ? 'true' : 'false');
      item.onclick = function () {
        if (state.frame === frame.id) openPath(frame.source.path, frame.line, frame.column || 1);
        else editorDebugCommand('frame', frame.id);
      };
    } else {
      item = document.createElement('div');
      item.textContent = frame.name;
    }
    debugStack.appendChild(item);
  });
  debugStack.querySelector('[aria-current=true]')?.scrollIntoView({ block: 'nearest' });
  if (!debugStack.childElementCount) debugStack.textContent = '暂停后显示';
  if (!keepVariables) {
    debugVariables.textContent = '';
    state.variables.forEach(function (variable) { appendDebugVariable(debugVariables, variable); });
  }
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
  if (debugSession !== session || !state.phase || state.revision <= session.revision) return;
  session.revision = state.revision;
  debugPhase = state.phase;
  var newInput = state.input && session.input !== state.input;
  session.input = state.input;
  showDebugDetails(state);
  if (debugPhase === 'paused' && (session.stop !== state.stop || session.frame !== state.frame)) {
    session.stop = state.stop;
    session.frame = state.frame;
    var frame = state.stack.find(function (item) { return item.id === state.frame; });
    if (frame && frame.source && frame.source.path && frame.line > 0) {
      var edited = session.edited.has(editorPathKey(frame.source.path));
      debugLocation = edited ? null : { path: frame.source.path, line: frame.line };
      paintDebugEditors();
      if (edited) debugStatus.textContent = '已暂停 · 源码已修改，重新调试后生效。';
      else openPath(frame.source.path, frame.line, frame.column || 1);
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
    var state = await debugRequest('/api/debug?session=' + encodeURIComponent(session.id) + '&revision=' + session.revision + '&wait=1');
    applyDebugState(session, state);
  } catch (error) {
    if (debugSession !== session) return;
    debugStatus.textContent = error.message;
    debugSession = null;
    debugLocation = null;
    paintDebugEditors();
    updateDebugControls();
  }
  if (debugSession === session) session.timer = setTimeout(function () { pollEditorDebug(session); }, 0);
}

async function startEditorDebug() {
  if (debugSession || debugCommandPending) {
    tab('d');
    return;
  }
  var t = current();
  if (!t) { setStatus('请先打开要调试的 .csay 文件。', 'err'); return; }
  if (t.preview) { setStatus('请选择要调试的 Csay 源文件。'); return; }
  if (t.unitySource) { setStatus('Unity 脚本请在 Unity 中调试。', 'err'); return; }
  return launchEditorDebug(t);
}

async function saveDebugSources(t) {
  var sources = TABS.filter(file => !file.preview && !file.unitySource);
  var conflict = sources.find(file => file.diskChange && (file === t || file.dirty || file.pendingSave || t.checkFiles?.has(editorPathKey(file.path))));
  if (conflict) throw new Error('请先核对磁盘上的更改：' + conflict.path);
  if (!(await saveAll(sources))) throw new Error('保存失败，调试未启动。');
  if (!TABS.includes(t) || TABS.some(file => !file.preview && !file.unitySource && (file.dirty || file.pendingSave))) {
    throw new Error('文件在保存期间发生变化，请重新启动调试。');
  }
}

async function restartEditorDebug() {
  var previous = debugSession;
  if (!previous?.id || debugCommandPending) return;
  debugCommandPending = true;
  updateDebugControls();
  try {
    var t = TABS.find(file => editorPathKey(file.path) === editorPathKey(previous.entry));
    if (!t) t = addTab(await readEditorFile(previous.entry), null, true);
    if (t.preview || t.unitySource) throw new Error('原入口不再是可调试的 Csay 文件。');
    await saveDebugSources(t);
    if (debugSession === previous) {
      var state = await debugRequest('/api/debug/command', { session: previous.id, action: 'stop' });
      applyDebugState(previous, state);
    }
    if (!debugSession) await launchEditorDebug(t);
  } catch (error) {
    setStatus(error.message, 'err');
  } finally {
    debugCommandPending = false;
    updateDebugControls();
  }
}

async function launchEditorDebug(t) {
  var session = { id: null, entry: t.path, revision: 0, stop: 0, input: null, changed: new Set(), timer: 0 };
  debugSession = session;
  debugPhase = 'starting';
  debugOutput.textContent = '';
  debugStatus.textContent = '正在保存并启动调试…';
  updateDebugControls();
  tab('d');
  try {
    await saveDebugSources(t);
    var breakpoints = debugBreakpointLines();
    session.changed.clear();
    session.edited = new Set();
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

async function editorDebugCommand(action, frame) {
  var session = debugSession;
  if (!session || !session.id || debugCommandPending) return;
  if (action === 'input') {
    if (debugPhase !== 'input' || !session.input) return;
  } else if (action !== 'stop' && (action === 'pause' ? debugPhase !== 'running' : debugPhase !== 'paused')) return;
  debugCommandPending = true;
  updateDebugControls();
  try {
    var request = { session: session.id, action: action };
    if (action === 'frame') request.frame = frame;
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
debugStart.addEventListener('click', () => debugSession ? restartEditorDebug() : startEditorDebug());
debugInputForm.addEventListener('submit', function (event) {
  event.preventDefault();
  editorDebugCommand('input');
});
debugActions.forEach(function (button) {
  button.addEventListener('click', function () { editorDebugCommand(button.dataset.debug); });
});
document.addEventListener('keydown', function (e) {
  if (debugSession && e.ctrlKey && e.shiftKey && !e.altKey && !e.metaKey && e.key === 'F5') {
    e.preventDefault();
    restartEditorDebug();
    return;
  }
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
