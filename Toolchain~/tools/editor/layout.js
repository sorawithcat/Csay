// Csay 编辑器：侧栏/面板分隔条。尺寸保存在浏览器本地。
var LAYOUT_KEY = 'csay.editor.layout';
var layout = { sidebar: 250, panel: 170, toolOrder: {} };
try {
  var savedLayout = JSON.parse(localStorage.getItem(LAYOUT_KEY) || '{}');
  if (savedLayout.sidebar >= 160) layout.sidebar = savedLayout.sidebar;
  if (savedLayout.panel >= 80) layout.panel = savedLayout.panel;
  if (savedLayout.toolOrder && typeof savedLayout.toolOrder === 'object') layout.toolOrder = savedLayout.toolOrder;
} catch (e) {}

function applyLayout() {
  document.getElementById('sidebar').style.width = layout.sidebar + 'px';
  document.getElementById('panel').style.height = layout.panel + 'px';
}
function persistLayout() {
  try { localStorage.setItem(LAYOUT_KEY, JSON.stringify(layout)); } catch (e) {}
  mainEditor.refresh();
  if (panelEditor && !panelCmhost.hidden) panelEditor.refresh();
}
function beginDrag(onMove, onEnd) {
  function move(e) {
    if (e.buttons & 1) onMove(e);
    else up();
  }
  function up(e) {
    if (e && e.type === 'mouseup' && e.button !== 0) return;
    document.removeEventListener('mousemove', move);
    document.removeEventListener('mouseup', up);
    window.removeEventListener('blur', up);
    document.body.style.cursor = '';
    if (onEnd) onEnd(e);
  }
  document.addEventListener('mousemove', move);
  document.addEventListener('mouseup', up);
  window.addEventListener('blur', up);
}
applyLayout();

var tabStrips = [tabsEl, panelTabsEl].map(function (list) {
  var strip = list.parentElement;
  return {
    list: list, strip: strip, button: strip.querySelector('.tab-overflow'),
    dock: list === tabsEl ? 'main' : 'panel', open: false
  };
});
var dragTabStrip = null;

function tabListWraps(list) {
  return document.body.dataset.tabOverflow === 'wrap' || list.parentElement.classList.contains('expanded');
}

function stripOverflows(entry) {
  var available = entry.strip.clientWidth;
  if (!available) return false;
  var used = 0;
  for (var tab of entry.list.children) {
    if (tab.hidden) continue;
    var width = tab.getBoundingClientRect().width;
    if (width + 1 >= entry.list.clientWidth) {
      var label = tab.firstElementChild;
      width = Math.max(width, tab.scrollWidth, width + label.scrollWidth - label.clientWidth);
    }
    used += Math.min(available, width);
    if (used > available + 0.5) return true;
  }
  return false;
}

function refreshTabOverflow() {
  tabStrips.forEach(function (entry) {
    var overflow = stripOverflows(entry);
    var expanded = overflow && (dragTabStrip ? dragTabStrip === entry.dock : entry.open);
    var wasExpanded = entry.strip.classList.contains('expanded');
    if (expanded && !wasExpanded) {
      // 标签列表脱离文档流后继续保留收起状态的占位高度。
      entry.scroll = [entry.list.scrollLeft, entry.list.scrollTop];
      entry.strip.style.setProperty('--tab-collapsed-height', entry.strip.offsetHeight + 'px');
    }
    if (expanded) {
      var rect = entry.strip.getBoundingClientRect();
      var opensUp = entry.dock === 'panel' && !document.getElementById('editor').classList.contains('panel-top');
      var space = opensUp ? rect.bottom : window.innerHeight - rect.top;
      entry.strip.style.setProperty('--tab-overlay-height', Math.max(32, space - 6) + 'px');
    }
    entry.strip.classList.toggle('expanded', expanded);
    entry.button.hidden = !overflow;
    entry.button.setAttribute('aria-expanded', String(expanded));
    entry.button.setAttribute('aria-label', (expanded ? '收起' : '展开') + (entry.dock === 'main' ? '文件标签' : '面板标签'));
    if (entry.dock === 'panel') document.getElementById('panel').classList.toggle('tabs-expanded', expanded);
    if (wasExpanded && !expanded) entry.list.scrollTo(entry.scroll[0], entry.scroll[1]);
  });
}

function setDragTabStrip(dock) {
  if (dock === dragTabStrip) return;
  dragTabStrip = dock;
  refreshTabOverflow();
}

function collapseTabStrips() {
  if (!tabStrips.some(function (entry) { return entry.open; })) return;
  tabStrips.forEach(function (entry) { entry.open = false; });
  refreshTabOverflow();
}

function revealTab(list, tab) {
  if (!tab || tab.hidden) return;
  var viewport = list.getBoundingClientRect();
  var rect = tab.getBoundingClientRect();
  if (tabListWraps(list)) {
    if (rect.top < viewport.top) list.scrollTop += rect.top - viewport.top;
    else if (rect.bottom > viewport.top + list.clientHeight) list.scrollTop += rect.bottom - viewport.top - list.clientHeight;
  } else {
    if (rect.left < viewport.left) list.scrollLeft += rect.left - viewport.left;
    else if (rect.right > viewport.left + list.clientWidth) list.scrollLeft += rect.right - viewport.left - list.clientWidth;
  }
}

var tabStripObserver = new ResizeObserver(refreshTabOverflow);
tabStrips.forEach(function (entry) {
  tabStripObserver.observe(entry.strip);
  entry.list.querySelectorAll('.panel-tab').forEach(function (tab) { tabStripObserver.observe(tab); });
  entry.button.addEventListener('click', function () {
    var open = !entry.open;
    tabStrips.forEach(function (other) { other.open = other === entry && open; });
    refreshTabOverflow();
    revealTab(entry.list, entry.list.querySelector('.on, .file-shown > .active, #tabs > .active'));
  });
  entry.strip.addEventListener('wheel', function (e) {
    if (e.ctrlKey || tabListWraps(entry.list) || entry.list.scrollWidth <= entry.list.clientWidth) return;
    var delta = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY;
    if (!delta) return;
    if (e.deltaMode === WheelEvent.DOM_DELTA_LINE) delta *= 24;
    if (e.deltaMode === WheelEvent.DOM_DELTA_PAGE) delta *= entry.list.clientWidth;
    entry.list.scrollLeft += delta;
    e.preventDefault();
  }, { passive: false });
});
window.addEventListener('resize', refreshTabOverflow);

document.getElementById('vsplit').addEventListener('mousedown', function (e) {
  if (e.button !== 0) return;
  e.preventDefault();
  var startX = e.clientX;
  var startWidth = layout.sidebar;
  var direction = SETTINGS.sidebarPosition === 'right' ? -1 : 1;
  document.body.style.cursor = 'col-resize';
  beginDrag(function (ev) {
    layout.sidebar = Math.max(160, Math.min(640, startWidth + direction * (ev.clientX - startX)));
    applyLayout();
  }, persistLayout);
});

document.getElementById('hsplit').addEventListener('mousedown', function (e) {
  if (e.button !== 0) return;
  e.preventDefault();
  var startY = e.clientY;
  var startHeight = layout.panel;
  var direction = SETTINGS.panelPosition === 'top' ? 1 : -1;
  document.body.style.cursor = 'row-resize';
  beginDrag(function (ev) {
    layout.panel = Math.max(80, Math.min(window.innerHeight - 180, startHeight + direction * (ev.clientY - startY)));
    applyLayout();
  }, persistLayout);
});
