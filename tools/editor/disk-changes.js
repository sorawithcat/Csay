var diskChanges = document.getElementById('diskChanges');

function collectEditorDiskFiles() {
  var watched = new Map();
  function watch(file, stamp) {
    var key = editorPathKey(file);
    var item = watched.get(key);
    if (!item) {
      item = { file: file, diskStamp: stamp, inputs: [] };
      watched.set(key, item);
    } else if (item.diskStamp !== stamp) {
      // 同一文件可能有多个检查版本，要求服务端返回当前版本供各自比较。
      item.diskStamp = undefined;
    }
    return item;
  }
  for (var t of TABS) {
    if (t.diskStamp !== undefined && !t.pendingSave && !t.diskReading && !t.diskReloading) {
      watch(t.path, t.diskStamp).open = { tab: t, file: t.path, diskStamp: t.diskStamp };
    }
    if (t.preview || t.problems?.state === 'pending') continue;
    for (var [file, stamp] of t.diskInputs || []) {
      watch(file, stamp).inputs.push({ tab: t, stamp: stamp, revision: t.checkRevision });
    }
  }
  return Array.from(watched.values());
}

function diskWatchIsCurrent(watch) {
  var t = watch.tab;
  return TABS.includes(t) && t.path === watch.file && t.diskStamp === watch.diskStamp && !t.pendingSave && !t.diskReloading;
}

function showDiskChange(t, stamp, change) {
  t.diskStamp = stamp;
  if (t.diskChange === change) return;
  t.diskChange = change;
  renderDiskChanges();
}

async function checkEditorDiskFile(watch, stamp) {
  var t = watch.tab;
  if (stamp === null) {
    showDiskChange(t, null, 'missing');
    return;
  }
  t.diskReading = true;
  try {
    var data = await readEditorFile(watch.file);
    if (!diskWatchIsCurrent(watch)) return;
    var sameText = !t.readOnly && data.preview === t.preview && !data.truncated &&
      data.content === t.savedContent && data.textFormat?.encoding === t.textFormat?.encoding &&
      data.textFormat?.bom === t.textFormat?.bom;
    showDiskChange(t, data.diskStamp ?? stamp, sameText ? null : 'changed');
  } catch (error) {
    if (error.status === 404 && diskWatchIsCurrent(watch)) showDiskChange(t, null, 'missing');
  } finally {
    t.diskReading = false;
  }
}

function checkEditorDiskChanges(watched, changes) {
  if (!changes?.length) return;
  var byPath = new Map(watched.map(function (watch) { return [watch.file, watch]; }));
  var recheck = new Set();
  for (var change of changes) {
    var item = byPath.get(change.file);
    if (!item) continue;
    var watch = item.open;
    if (watch && watch.diskStamp !== change.diskStamp && diskWatchIsCurrent(watch) && !watch.tab.diskReading) {
      checkEditorDiskFile(watch, change.diskStamp);
    }
    for (var input of item.inputs) {
      if (input.stamp !== change.diskStamp && input.revision === input.tab.checkRevision) recheck.add(input.tab);
    }
  }
  for (var tab of recheck) if (TABS.includes(tab)) scheduleCheck(tab);
}

async function reloadChangedEditorFile(t) {
  if (t.diskReloading) return;
  var file = t.path;
  var text = t.doc.getValue();
  t.diskReloading = true;
  renderDiskChanges();
  try {
    if (t.dirty && !await askConfirm('重新加载文件', '从磁盘重新加载「' + t.name + '」会替换编辑区中未保存的内容。确定继续？')) return;
    if (!TABS.includes(t) || t.path !== file || t.doc.getValue() !== text) return;
    var loaded = await reloadEditorTab(t, true);
    setStatus(loaded ? '已重新加载「' + t.name + '」' : '文件在加载期间状态有变化，请重试。', loaded ? 'ok' : 'err');
  } catch (error) {
    if (!TABS.includes(t) || t.path !== file) return;
    if (error.status === 404) showDiskChange(t, null, 'missing');
    setStatus(error.message, 'err');
  } finally {
    t.diskReloading = false;
    renderDiskChanges();
  }
}

function renderDiskChanges() {
  var changed = TABS.filter(function (t) { return !!t.diskChange; });
  diskChanges.hidden = !changed.length;
  var rows = document.createDocumentFragment();
  changed.forEach(function (t) {
    var row = document.createElement('div');
    row.className = 'disk-change';
    var message = document.createElement('span');
    message.title = t.path;
    var state = t.diskChange === 'missing' ? '在磁盘上已移动或删除' : '在磁盘上已修改';
    message.textContent = '「' + relPath(t.path) + '」' + state + (t.dirty ? '，编辑区有未保存的修改。' : '。');
    row.appendChild(message);
    if (t.diskChange === 'changed') {
      var reload = document.createElement('button');
      reload.type = 'button';
      reload.textContent = '重新加载';
      reload.disabled = !!t.diskReloading;
      reload.addEventListener('click', function () { reloadChangedEditorFile(t); });
      row.appendChild(reload);
    }
    rows.appendChild(row);
  });
  diskChanges.replaceChildren(rows);
}
