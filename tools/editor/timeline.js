var timelinePanel = document.getElementById('timelinePanel');
var timelineList = document.getElementById('timelineList');
var timelineState = document.getElementById('timelineState');
var timelineDiff = document.getElementById('timelineDiff');
var timelineDiffLines = document.getElementById('timelineDiffLines');
var timelineTab = null;
var timelinePath = '';
var timelineListRequest = 0;
var timelineSelection = null;
var timelineLimit;

async function timelineRequest(action, query, data) {
  var url = '/api/' + action + (query ? '?' + new URLSearchParams(query) : '');
  var response = await fetch(url, data ? {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data)
  } : { cache: 'no-store' });
  var result = await response.json();
  if (!response.ok) throw new Error(result.error || '时间线操作失败。');
  return result;
}

function selectTimelineFile(t) {
  var path = t?.path || '';
  if (timelineTab === t && timelinePath === path) return;
  timelineTab = t;
  timelinePath = path;
  timelineList.replaceChildren();
  closeTimelineComparison();
  renderTimelinePanel();
}

function timelineButton(label, action, className) {
  var button = document.createElement('button');
  button.type = 'button';
  button.textContent = label;
  if (className) button.className = className;
  button.addEventListener('click', action);
  return button;
}

async function renderTimelinePanel() {
  if (!timelinePanel.classList.contains('show')) return;
  var t = timelineTab;
  var request = ++timelineListRequest;
  if (!t || t.readOnly) {
    timelineList.replaceChildren();
    timelineState.textContent = t ? '此文件没有可恢复的文本版本' : '打开文件后可查看保存记录';
    timelineState.removeAttribute('title');
    return;
  }
  var file = t.path;
  if (!timelineList.childElementCount) timelineState.textContent = '正在读取保存记录…';
  try {
    var result = await timelineRequest('timeline', { file: file });
    if (request !== timelineListRequest || t !== timelineTab || file !== t.path) return;
    var selection = timelineSelection;
    if (selection?.file === file && selection.id) {
      var currentVersion = result.versions.find(function (version) { return version.id === selection.id; });
      if (!currentVersion) closeTimelineComparison();
      else if (selection.version) {
        selection.version.name = currentVersion.name;
        document.getElementById('timelineBefore').textContent = currentVersion.name;
      }
    }
    timelineState.textContent = result.versions.length ? file : '此文件还没有保存记录';
    timelineState.title = file;
    var rows = document.createDocumentFragment();
    result.versions.forEach(function (version) {
      var row = document.createElement('div');
      row.className = 'timeline-record search-fields';
      var open = timelineButton(version.name, function () { selectTimelineVersion(t, file, version); }, 'timeline-record-name');
      open.dataset.version = version.id;
      open.title = version.name + ' · ' + new Date(version.time).toLocaleString();
      open.setAttribute('aria-pressed', String(timelineSelection?.id === version.id));
      row.append(
        open,
        timelineButton('恢复', function () { restoreTimelineVersion(t, file, version); }),
        timelineButton('重命名', function () { editTimelineVersion(file, version, 'rename'); }),
        timelineButton('删除', function () { editTimelineVersion(file, version, 'delete'); })
      );
      rows.appendChild(row);
    });
    timelineList.replaceChildren(rows);
  } catch (error) {
    if (request === timelineListRequest && t === timelineTab && file === t.path) timelineState.textContent = error.message;
  }
}

function refreshSavedTimeline(t) {
  if (t !== timelineTab) return;
  refreshTimelineComparison(t);
  renderTimelinePanel();
}

function updateSelectedTimelineButton() {
  timelineList.querySelectorAll('[data-version]').forEach(function (button) {
    button.setAttribute('aria-pressed', String(button.dataset.version === timelineSelection?.id));
  });
}

function closeTimelineComparison() {
  timelineSelection = null;
  timelineDiff.hidden = true;
  timelineDiffLines.replaceChildren();
  updateSelectedTimelineButton();
}

function returnFromTimelineComparison() {
  var t = timelineSelection?.tab || current();
  closeTimelineComparison();
  if (t && TABS.includes(t)) activate(TABS.indexOf(t));
}

function showTimelineComparison(file, beforeTitle, before, afterTitle, after) {
  document.getElementById('timelineDiffPath').textContent = file;
  document.getElementById('timelineDiffPath').title = file;
  document.getElementById('timelineBefore').textContent = beforeTitle;
  document.getElementById('timelineAfter').textContent = afterTitle;
  timelineDiff.hidden = false;
  renderTimelineDiffLines(timelineDiffLines, before, after);
  timelineDiffLines.scrollTop = 0;
}

function refreshTimelineComparison(t) {
  var selection = timelineSelection;
  if (!selection?.version || selection.tab !== t || selection.file !== t.path) return;
  var text = t.doc.getValue();
  var title = t.dirty ? '当前内容（未保存）' : '当前内容';
  document.getElementById('timelineAfter').textContent = title;
  if (selection.currentText === text) return;
  selection.currentText = text;
  var scroll = timelineDiffLines.scrollTop;
  showTimelineComparison(t.path, selection.version.name, selection.version.content, title, text);
  timelineDiffLines.scrollTop = scroll;
}

async function selectTimelineVersion(t, file, version) {
  if (t !== timelineTab || t.path !== file) return;
  var selection = timelineSelection = { tab: t, file: file, id: version.id };
  updateSelectedTimelineButton();
  document.getElementById('timelineDiffPath').textContent = file;
  document.getElementById('timelineDiffPath').title = file;
  document.getElementById('timelineBefore').textContent = version.name;
  document.getElementById('timelineAfter').textContent = '当前内容';
  timelineDiffLines.textContent = '正在读取版本…';
  timelineDiff.hidden = false;
  try {
    var result = await timelineRequest('timeline', { file: file, id: version.id });
    if (timelineSelection !== selection) return;
    selection.version = result.version;
    refreshTimelineComparison(t);
  } catch (error) {
    if (timelineSelection === selection) timelineDiffLines.textContent = error.message;
  }
}

async function restoreTimelineVersion(t, file, version) {
  var detail = t.dirty ? '\n当前未保存的内容会被替换。' : '';
  if (!await askConfirm('恢复保存记录', '确定恢复「' + version.name + '」？文件内容发生变化时会生成新的保存记录。' + detail)) return;
  if (!TABS.includes(t) || t.path !== file || t.readOnly) return;
  if (!await saveTab(t, { restoreId: version.id })) return;
  if (timelineSelection?.tab === t) returnFromTimelineComparison();
  if (!t.timelineError) setStatus(t.dirty ? '版本已恢复。之后的编辑仍未保存。' : '已恢复并保存', 'ok');
}

async function editTimelineVersion(file, version, action) {
  try {
    var name;
    if (action === 'rename') {
      name = await askText('重命名保存记录', '记录名称', version.name);
      if (name === null || name.trim() === version.name) return;
    } else if (!await askConfirm('删除保存记录', '确定删除「' + version.name + '」？')) return;
    await timelineRequest('timeline', null, { file: file, id: version.id, action: action, name: name });
    if (timelineSelection?.file === file && timelineSelection.id === version.id && action === 'delete') closeTimelineComparison();
    renderTimelinePanel();
    setStatus(action === 'delete' ? '已删除保存记录' : '已重命名保存记录', 'ok');
  } catch (error) {
    setStatus(error.message, 'err');
  }
}

async function loadTimelineLimitSetting() {
  var field = document.getElementById('setTimelineLimit');
  field.disabled = true;
  field.value = '';
  try {
    var result = await timelineRequest('timeline-settings');
    timelineLimit = result.limit;
    field.value = String(timelineLimit);
    field.disabled = false;
  } catch (error) {
    document.getElementById('settingsHint').textContent = '无法读取时间线设置。' + error.message;
  }
}

async function saveTimelineLimitSetting() {
  var field = document.getElementById('setTimelineLimit');
  if (field.disabled) return;
  var limit = field.valueAsNumber;
  if (limit === timelineLimit) return;
  var hint = document.getElementById('settingsHint');
  if (!Number.isSafeInteger(limit) || limit < 1) {
    hint.textContent = '每个文件保留的记录条数须为正整数。';
    showSettingsPage('general');
    field.focus();
    return false;
  }
  if (limit < timelineLimit && !await askConfirm('减少保存记录', '每个文件只保留最近 ' + limit + ' 条记录，超出的旧记录将被删除。确定应用？')) return false;
  try {
    var result = await timelineRequest('timeline-settings', null, { limit: limit, previousLimit: timelineLimit });
    timelineLimit = result.limit;
    renderTimelinePanel();
    return result;
  } catch (error) {
    hint.textContent = error.message;
    return false;
  }
}

document.getElementById('closeTimelineDiff').addEventListener('click', returnFromTimelineComparison);
document.addEventListener('keydown', function (event) {
  if (event.key !== 'Escape' || timelineDiff.hidden || modalResolve || !document.getElementById('settingsModal').classList.contains('hidden')) return;
  if (timelineDiff.contains(event.target) || timelinePanel.contains(event.target)) returnFromTimelineComparison();
});
