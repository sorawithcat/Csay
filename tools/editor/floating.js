// Csay 编辑器：文件和底部面板的浮动窗口。
var dockPreview = document.getElementById('dockPreview');

function raiseFloat(panel) {
  var front = document.querySelector('.float-panel.front');
  if (front === panel) return;
  if (front) front.classList.remove('front');
  panel.classList.add('front');
}

function moveFloatPanel(panel, left, top) {
  panel.style.left = Math.max(0, Math.min(window.innerWidth - 80, left)) + 'px';
  panel.style.top = Math.max(0, Math.min(window.innerHeight - 30, top)) + 'px';
}

function fitFloatPanel(panel) {
  var rect = panel.getBoundingClientRect();
  panel.style.left = Math.max(0, Math.min(window.innerWidth - rect.width, rect.left)) + 'px';
  panel.style.top = Math.max(0, Math.min(window.innerHeight - rect.height, rect.top)) + 'px';
}

function inDockBounds(e, rect) {
  return e.clientX >= rect.left && e.clientX < rect.right
    && e.clientY >= rect.top && e.clientY < rect.bottom;
}

function dockBaseBounds(dock) {
  if (dock === 'main') return tabsEl.parentElement.getBoundingClientRect();
  if (!toolPanel.hidden) return panelTabsEl.parentElement.getBoundingClientRect();
  var editorRect = document.getElementById('editor').getBoundingClientRect();
  var height = Math.min(34, editorRect.height);
  var top = SETTINGS.panelPosition === 'top' ? editorRect.top : editorRect.bottom - height;
  return new DOMRect(editorRect.left, top, editorRect.width, height);
}

function dockBounds(dock, list) {
  if (dock === 'panel' && toolPanel.hidden) return dockBaseBounds(dock);
  var rect = list.getBoundingClientRect();
  return new DOMRect(rect.left, rect.top, list.clientWidth, list.clientHeight);
}

function updateDragTabStrip(e, docks) {
  var dock = docks.find(function (candidate) { return inDockBounds(e, dockBaseBounds(candidate)); });
  if (dock) setDragTabStrip(dock);
}

function dockPlacement(e, docks, item) {
  for (var dock of docks) {
    var bar = dock === 'main' ? tabsEl : panelTabsEl;
    var bounds = dockBounds(dock, bar);
    if (!inDockBounds(e, bounds)) continue;
    var wrap = tabListWraps(bar);
    var before = null;
    var widths = [];
    for (var tab of bar.children) {
      if (tab.hidden || tab.dockItem === item) continue;
      var rect = tab.getBoundingClientRect();
      var below = wrap && rect.top > e.clientY;
      var onRow = !wrap || (e.clientY >= rect.top && e.clientY < rect.bottom);
      var pinned = !!(tab.dockItem && tab.dockItem.pinned);
      if ((item.pinned && !pinned) || (pinned === !!item.pinned && (below || (onRow && e.clientX < rect.left + rect.width / 2)))) {
        before = tab.dockItem;
        break;
      }
      widths.push(rect.width);
    }
    var rowHeight = parseFloat(getComputedStyle(bar).getPropertyValue('--tab-row-height'));
    var width = Math.min(item.dockWidth, bounds.width);
    var x = 0;
    var y = 0;
    widths.push(width);
    widths.forEach(function (tabWidth) {
      if (wrap && x > 0 && x + tabWidth > bounds.width + 0.5) {
        x = 0;
        y += rowHeight;
      }
      x += tabWidth;
    });
    var height = Math.min(rowHeight, bounds.height);
    var left = bounds.left + x - width - bar.scrollLeft;
    var top = bounds.top + y - bar.scrollTop;
    return { dock: dock, before: before, width: width, height: height,
      left: Math.max(bounds.left, Math.min(left, bounds.right - width)),
      top: Math.max(bounds.top, Math.min(top, bounds.bottom - height)) };
  }
  return null;
}

function showDockPreview(placement) {
  dockPreview.hidden = !placement;
  if (!placement) return;
  dockPreview.style.left = placement.left + 'px';
  dockPreview.style.top = placement.top + 'px';
  dockPreview.style.width = placement.width + 'px';
  dockPreview.style.height = placement.height + 'px';
}

function revealDockItem(item) {
  var bar = item.button || item.dock === 'panel' ? panelTabsEl : tabsEl;
  var tab = Array.from(bar.children).find(function (element) { return element.dockItem === item; });
  revealTab(bar, tab);
}

function dockItems(dock, includeFloating) {
  var files = TABS.filter(function (t) { return t.dock === dock && (includeFloating || !t.floating); });
  var tools = dock === 'panel' ? Object.values(toolTabs).filter(function (item) {
    return includeFloating || (!item.panel && item.available);
  }) : [];
  return tools.concat(files).sort(function (a, b) { return Number(!!b.pinned) - Number(!!a.pinned) || a.dockOrder - b.dockOrder; });
}

function placeDockItem(item, placement) {
  if (!placement) return;
  if (!item.button) item.dock = placement.dock;
  var items = dockItems(placement.dock, true).filter(function (candidate) { return candidate !== item; });
  var index = items.indexOf(placement.before);
  items.splice(index < 0 ? items.length : index, 0, item);
  items.forEach(function (entry, order) {
    entry.dockOrder = order;
    if (entry.button) layout.toolOrder[entry.key] = order;
  });
  if (placement.dock === 'panel') persistLayout();
}

function bindFloatTabDrag(handle, item, detach, controls) {
  var dragged = false;
  handle.addEventListener('click', function (e) {
    if (dragged && e.detail) e.stopImmediatePropagation();
  }, true);
  handle.addEventListener('mousedown', function (ev) {
    if (ev.button !== 0) return;
    dragged = false;
    if (controls?.contains(ev.target)) return;
    var startX = ev.clientX;
    var startY = ev.clientY;
    var rect = handle.getBoundingClientRect();
    var grabX = startX - rect.left;
    var grabY = startY - rect.top;
    var sourceDock = item.button ? 'panel' : item.dock;
    var docks = item.button ? ['panel'] : ['main', 'panel'];
    var sourceBar = sourceDock === 'main' ? tabsEl : panelTabsEl;
    var floating;
    var pointer;
    function updatePreview() {
      if (pointer && dragged) showDockPreview(dockPlacement(pointer, floating ? docks : [sourceDock], item));
    }
    sourceBar.addEventListener('scroll', updatePreview);
    beginDrag(function (e) {
      pointer = e;
      if (!floating) {
        if (!dragged) {
          if (Math.hypot(e.clientX - startX, e.clientY - startY) < 10) return;
          dragged = true;
          item.dockWidth = rect.width;
          document.body.style.cursor = 'move';
          setDragTabStrip(sourceDock);
        }
        updateDragTabStrip(e, docks);
        var placement = dockPlacement(e, [sourceDock], item);
        if (placement) { showDockPreview(placement); return; }
        floating = detach();
        if (!floating) return;
        var panelRect = floating.element.getBoundingClientRect();
        var title = floating.title;
        grabX = Math.min(grabX, title.getBoundingClientRect().right - panelRect.left);
        grabY = Math.min(grabY, title.parentElement.offsetHeight - 1);
      }
      floating.move(e, grabX, grabY);
    }, function (e) {
      sourceBar.removeEventListener('scroll', updatePreview);
      if (floating) { floating.end(e); return; }
      showDockPreview(null);
      var placement = dragged && e && e.type === 'mouseup' && dockPlacement(e, [sourceDock], item);
      if (dragged) setDragTabStrip(null);
      if (!placement) return;
      placeDockItem(item, placement);
      renderTabs();
      revealDockItem(item);
      saveSession();
    });
  });
}

function removeFloat(t) {
  if (t.floatEditor) {
    rememberMarkdownPreviewScroll(t.floatEditor);
    t.floatEditor.swapDoc(new CodeMirror.Doc('', 'csay'));
    t.floatEditor = null;
  }
  if (t.floatPanel && t.floatPanel.parentNode) t.floatPanel.parentNode.removeChild(t.floatPanel);
  t.floatPanel = null;
  t.floating = false;
}

function dockFloat(t, placement) {
  if (!t.floating) return;
  removeFloat(t);
  placeDockItem(t, placement);
  var idx = TABS.indexOf(t);
  if (idx >= 0) activate(idx);
}

function createFloatPanel(item, onDock, onClose) {
  var panel = document.createElement('div');
  panel.className = 'float-panel';

  var head = document.createElement('div');
  head.className = 'float-head';
  var title = document.createElement('span');
  title.className = 'float-title';
  head.appendChild(title);
  var dock = document.createElement('button');
  dock.textContent = '停靠';
  dock.title = '放回标签栏';
  dock.addEventListener('click', function () { onDock(); });
  head.appendChild(dock);
  if (onClose) {
    var close = document.createElement('button');
    close.textContent = '×';
    close.title = '关闭';
    close.addEventListener('click', onClose);
    head.appendChild(close);
  }

  var body = document.createElement('div');
  body.className = 'float-body';
  panel.appendChild(head);
  panel.appendChild(body);
  document.body.appendChild(panel);
  raiseFloat(panel);
  panel.addEventListener('mousedown', function () { raiseFloat(panel); });
  panel.addEventListener('focusin', function () { raiseFloat(panel); });

  var docks = item.button ? ['panel'] : ['main', 'panel'];
  var dragging = false;
  function move(e, grabX, grabY) {
    if (!dragging && !dragTabStrip) setDragTabStrip(item.button ? 'panel' : item.dock);
    dragging = true;
    updateDragTabStrip(e, docks);
    showDockPreview(dockPlacement(e, docks, item));
    moveFloatPanel(panel, e.clientX - grabX, e.clientY - grabY);
  }
  function end(e) {
    if (!dragging) return;
    dragging = false;
    showDockPreview(null);
    var placement = e && e.type === 'mouseup' && dockPlacement(e, docks, item);
    setDragTabStrip(null);
    if (placement) onDock(placement);
    else fitFloatPanel(panel);
  }

  head.addEventListener('mousedown', function (ev) {
    if (ev.button !== 0 || ev.target.closest('button')) return;
    ev.preventDefault();
    var rect = panel.getBoundingClientRect();
    var grabX = ev.clientX - rect.left;
    var grabY = ev.clientY - rect.top;
    document.body.style.cursor = 'move';
    beginDrag(function (e) {
      if (!dragging && Math.hypot(e.clientX - ev.clientX, e.clientY - ev.clientY) < 4) return;
      move(e, grabX, grabY);
    }, end);
  });
  return { element: panel, title: title, body: body, move: move, end: end };
}

function createFloatEditor(t) {
  var panel = createFloatPanel(t, function (placement) { dockFloat(t, placement); }, function () {
    var idx = TABS.indexOf(t);
    if (idx >= 0) closeTab(idx);
  });
  panel.title.textContent = t.path;
  var editor = CodeMirror(panel.body, {
    value: t.doc,
    mode: t.preview ? 'text/plain' : 'csay',
    readOnly: t.readOnly,
    indentWithTabs: false,
    theme: 'csay'
  });
  editor.setSize('100%', '100%');
  applyEditorSettings(editor);
  t.floatPanel = panel.element;
  t.floatEditor = editor;
  editor.state.csayTab = t;
  showMarkdownView(editor, t);
  showImageView(editor, t);
  if (!t.preview) bindDebugEditor(editor, function () { return t; });
  bindEditorAssist(editor);
  editor.on('focus', function () {
    selectProblemTab(t);
    selectTimelineFile(t);
    if (!t.problems) scheduleCheck(t);
  });
  editor.getWrapperElement().addEventListener('contextmenu', function (event) {
    var pos = editor.coordsChar({ left: event.clientX, top: event.clientY }, 'window');
    var items = problemContextItems(t, pos);
    if (!items.length) return;
    event.preventDefault();
    event.stopPropagation();
    hideProblemHover();
    showMenu(event.clientX, event.clientY, items);
  }, true);

  editor.setOption('extraKeys', {
    'Ctrl-S': function () { if (t.readOnly) setStatus('当前标签为只读预览。'); else saveTab(t); },
    'Shift-Ctrl-S': saveChangedTabs,
    'F2': renameSymbol,
    'Ctrl-Enter': function () { setStatus('浮动面板中请停靠后再运行', 'err'); },
    'Ctrl-Space': function (editor) { showCsayHint(editor); },
    'Ctrl-.': fixProblemAtCursor,
    'F9': function () { toggleDebugBreakpoint(t, editor.getCursor().line); },
    'Tab': completeEditorTab,
    'Shift-Tab': 'indentLess'
  });

  focusEditorView(editor);
  return panel;
}

function floatTab(t) {
  var idx = TABS.indexOf(t);
  if (idx < 0 || t.floating) return null;
  t.floating = true;
  if (idx === ACTIVE) {
    var next = -1;
    for (var i = 0; i < TABS.length; i++) {
      if (i !== idx && !TABS[i].floating) { next = i; break; }
    }
    if (next >= 0) activate(next);
    else { ACTIVE = -1; FILE = ''; clearEditor(); }
  }
  renderTabs();
  return createFloatEditor(t);
}

var toolPanel = document.getElementById('panel');
var toolSplitter = document.getElementById('hsplit');
var toolTabs = {};
var activeToolTab = 'p';
panelTabsEl.querySelectorAll('.panel-tab').forEach(function (button, order) {
  var key = button.id.slice(4);
  var item = toolTabs[key] = {
    key: key,
    dockOrder: Number.isSafeInteger(layout.toolOrder[key]) ? layout.toolOrder[key] : order,
    available: key !== 'u',
    button: button,
    label: button.firstElementChild,
    content: document.getElementById(button.dataset.panel),
    panel: null
  };
  button.dockItem = item;
  button.addEventListener('click', function (event) {
    if (event.target.closest('.problem-counts')) return;
    collapseTabStrips();
    tab(key);
  });
  bindFloatTabDrag(button, item, function () { return floatToolTab(key); }, button.querySelector('.problem-counts'));
});

function renderToolTabs() {
  var panelFile = panelEditor && panelEditor.state.csayTab;
  var dockedTool = Object.keys(toolTabs).find(function (key) { return toolTabs[key].available && !toolTabs[key].panel; });
  if (activeToolTab && !toolTabs[activeToolTab].available) activeToolTab = null;
  if (!activeToolTab && !panelFile) activeToolTab = dockedTool || null;
  Object.keys(toolTabs).forEach(function (key) {
    var item = toolTabs[key];
    var floating = !!item.panel;
    var selected = !floating && key === activeToolTab;
    item.button.hidden = floating || !item.available;
    item.button.classList.toggle('on', selected);
    item.content.classList.toggle('show', floating || selected);
  });
  toolPanel.hidden = !dockedTool && !panelFile;
  toolSplitter.hidden = toolPanel.hidden;
  var wasHidden = panelCmhost.hidden;
  panelCmhost.hidden = !!activeToolTab || !panelFile;
  panelTabsEl.classList.toggle('file-shown', !panelCmhost.hidden);
  if (wasHidden && !panelCmhost.hidden) panelEditor.refresh();
  refreshTabOverflow();
}

function tab(which) {
  var item = toolTabs[which];
  if (item.panel) {
    raiseFloat(item.panel);
    if (which === 'a') renderTimelinePanel();
    return;
  }
  if (!item.available) return;
  activeToolTab = which;
  renderToolTabs();
  revealTab(panelTabsEl, item.button);
  if (which === 'a') renderTimelinePanel();
}

function floatToolTab(which) {
  var item = toolTabs[which];
  var panel = createFloatPanel(item, function (placement) {
    item.button.appendChild(item.label);
    toolPanel.appendChild(item.content);
    item.panel = null;
    panel.element.remove();
    placeDockItem(item, placement);
    activeToolTab = which;
    renderTabs();
    if (which === 'a') renderTimelinePanel();
    saveSession();
    (item.button.querySelector('.problem-tab-open') || item.button).focus();
  });
  panel.title.appendChild(item.label);
  panel.body.classList.add('tool-pane');
  panel.body.appendChild(item.content);
  item.panel = panel.element;
  if (activeToolTab === which) {
    activeToolTab = panelEditor && panelEditor.state.csayTab ? null
      : Object.keys(toolTabs).find(function (key) { return toolTabs[key].available && !toolTabs[key].panel; });
  }
  renderToolTabs();
  if (which === 'a') renderTimelinePanel();
  return panel;
}
