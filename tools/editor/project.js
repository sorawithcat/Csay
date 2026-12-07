// Csay 编辑器：project.js
function currentUnityProject() { return TREE && TREE.unityProject; }
function renderProject() {
  var unity = currentUnityProject();
  updateUnityFeedbackProject(unity);
  document.getElementById('btnRun').hidden = !!unity;
  document.getElementById('btnDebug').hidden = !!unity;
  document.getElementById('btnPackage').hidden = !!unity;
  document.getElementById('hint').textContent = 'Ctrl+S 保存' + (unity ? '' : ' · Ctrl+Enter 运行')
    + ' · F12 定义 · Shift+F12 引用 · Ctrl+N 新建';
}
function loadProject() {
  if (!TREE_ROOT) return Promise.resolve(null);
  PROJECT = null;
  PROJECT_EXISTS = false;
  renderProject();
  if (currentUnityProject()) return Promise.resolve(null);
  var dir = TREE_ROOT;
  return fetch('/api/project?dir=' + encodeURIComponent(dir))
    .then(function (r) { return r.json(); })
    .then(function (d) {
      if (TREE_ROOT !== dir || currentUnityProject()) return null;
      if (d.error) { setStatus(d.error, 'err'); return null; }
      PROJECT = d.project;
      PROJECT_PATH = d.path;
      PROJECT_EXISTS = !!d.exists;
      renderProject();
      return d;
    })
    .catch(function (e) { setStatus('读取项目失败：' + e, 'err'); return null; });
}
function saveProject(project) {
  return fetch('/api/project', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ dir: TREE_ROOT, path: PROJECT_PATH, project: project })
  })
    .then(function (r) { return r.json(); })
    .then(function (d) {
      if (!d.ok) {
        LAST_PROJECT_ERROR = d.error || '项目保存失败';
        setStatus(LAST_PROJECT_ERROR, 'err');
        return false;
      }
      PROJECT = d.project;
      PROJECT_PATH = d.path;
      PROJECT_EXISTS = true;
      renderProject();
      loadTree(TREE_ROOT);
      setStatus('项目已保存：' + baseName(d.path), 'ok');
      return true;
    })
    .catch(function (e) { LAST_PROJECT_ERROR = '项目保存失败：' + e; setStatus(LAST_PROJECT_ERROR, 'err'); return false; });
}
function chooseProjectEntry() {
  nativePick('source', TREE_ROOT).then(function (p) {
    if (!p) return;
    document.getElementById('projEntry').value = relPath(p);
    document.getElementById('projError').textContent = '';
  });
}
function targetsText(targets) {
  return (targets || []).map(function (t) {
    var prefix = t.name && t.name !== t.output ? t.name + '|' : '';
    return prefix + t.entry + '=' + t.output;
  }).join('\n');
}
function parseTargets(text) {
  var out = [];
  text.split(/[\n\r]+/).forEach(function (raw) {
    var line = raw.trim();
    if (!line) return;
    var at = line.indexOf('=');
    if (at <= 0 || at === line.length - 1) throw new Error('多目标每行应为 入口=输出：' + line);
    var left = line.slice(0, at).trim();
    var output = line.slice(at + 1).trim();
    var name = '';
    var pipe = left.lastIndexOf('|');
    if (pipe >= 0) { name = left.slice(0, pipe).trim(); left = left.slice(pipe + 1).trim(); }
    if (!left || !output) throw new Error('多目标每行应为 入口=输出：' + line);
    out.push({ name: name, entry: left, output: output });
  });
  return out;
}
function editProject() {
  if (!TREE_ROOT) { setStatus('先打开一个文件夹', 'err'); return; }
  var unity = currentUnityProject();
  var close = document.getElementById('projCancel');
  document.getElementById('projTitle').textContent = unity ? 'Unity 项目 · ' + unity.name : '项目设置';
  document.getElementById('projUnity').hidden = !unity;
  document.getElementById('projUnityAliases').hidden = !unity;
  document.getElementById('projStandalone').hidden = !!unity;
  document.getElementById('projSave').hidden = !!unity;
  close.textContent = unity ? '关闭' : '取消';
  if (unity) {
    document.getElementById('projUnityRoot').textContent = unity.root;
    projectModal.classList.remove('hidden');
    close.focus();
    return;
  }
  var base = PROJECT_EXISTS && PROJECT
    ? PROJECT
    : { name: baseName(TREE_ROOT) || 'Csay 项目', entry: '', output: baseName(TREE_ROOT) || '程序', version: '0.2.0', exclude: [], resources: [], dependencies: [], beforeBuild: '', afterBuild: '', targets: [] };
  document.getElementById('projName').value = base.name;
  document.getElementById('projEntry').value = base.entry;
  document.getElementById('projOutput').value = base.output;
  document.getElementById('projVersion').value = base.version;
  document.getElementById('projExclude').value = (base.exclude || []).join(', ');
  document.getElementById('projResources').value = (base.resources || []).join(', ');
  document.getElementById('projDependencies').value = (base.dependencies || []).join(', ');
  document.getElementById('projBeforeBuild').value = base.beforeBuild || '';
  document.getElementById('projAfterBuild').value = base.afterBuild || '';
  document.getElementById('projTargets').value = targetsText(base.targets);
  document.getElementById('projError').textContent = '';
  projectModal.classList.remove('hidden');
  document.getElementById('projName').focus();
}
function closeProjectDialog() {
  projectModal.classList.add('hidden');
  cm.focus();
}
async function openUnityAliases() {
  var project = currentUnityProject();
  if (!project) return;
  try {
    var response = await fetch('/api/unity-aliases', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ dir: project.root })
    });
    var data = await response.json();
    if (!response.ok) throw new Error(data.error);
    closeProjectDialog();
    if (data.created) await loadTree(TREE_ROOT);
    await openPath(data.file);
  } catch (error) {
    closeProjectDialog();
    setStatus('无法打开 Unity 中文别名：' + error.message, 'err');
  }
}

function refreshUnityAliasTabs(path) {
  if (baseName(path).toLowerCase() !== 'csay中文别名.json') return;
  TABS.forEach(function (tab) {
    if (!tab.unityProject || tab.preview || editorPathKey(parentPath(path)) !== editorPathKey(tab.unityProject.assets)) return;
    refreshWorkspaceSources(tab);
    scheduleCheck(tab);
  });
}
function saveProjectForm() {
  if (currentUnityProject()) return;
  var name = document.getElementById('projName').value.trim();
  var entry = document.getElementById('projEntry').value.trim();
  var output = document.getElementById('projOutput').value.trim();
  var version = document.getElementById('projVersion').value.trim();
  var exclude = document.getElementById('projExclude').value.split(/[,，\n]/).map(function (x) { return x.trim(); }).filter(Boolean);
  var resources = document.getElementById('projResources').value.split(/[,，\n]/).map(function (x) { return x.trim(); }).filter(Boolean);
  var dependencies = document.getElementById('projDependencies').value.split(/[,，\n]/).map(function (x) { return x.trim(); }).filter(Boolean);
  var beforeBuild = document.getElementById('projBeforeBuild').value.trim();
  var afterBuild = document.getElementById('projAfterBuild').value.trim();
  var error = document.getElementById('projError');
  if (!name || !entry || !output) { error.textContent = '名称、入口和输出文件名不能为空。'; return; }
  error.textContent = '';
  var targets;
  try {
    targets = parseTargets(document.getElementById('projTargets').value);
  } catch (e) {
    error.textContent = String(e.message || e);
    return;
  }
  saveProject({ name: name, entry: entry, output: output, version: version || '0.2.0', exclude: exclude, resources: resources, dependencies: dependencies, beforeBuild: beforeBuild, afterBuild: afterBuild, targets: targets }).then(function (ok) {
    if (ok) closeProjectDialog();
    else if (LAST_PROJECT_ERROR) error.textContent = LAST_PROJECT_ERROR;
  });
}
function setProjectEntry(path) {
  if (!PROJECT) { editProject(); return; }
  var targets = (PROJECT.targets || []).map(function (t) { return { name: t.name, entry: t.entry, output: t.output }; });
  if (targets.length) targets[0].entry = relPath(path);
  var p = { name: PROJECT.name, entry: relPath(path), output: PROJECT.output, version: PROJECT.version, exclude: PROJECT.exclude || [], resources: PROJECT.resources || [], dependencies: PROJECT.dependencies || [], beforeBuild: PROJECT.beforeBuild || '', afterBuild: PROJECT.afterBuild || '', targets: targets };
  saveProject(p);
}
function packageProject() {
  if (currentUnityProject()) return;
  if (!PROJECT || !PROJECT_EXISTS || !PROJECT.entry) {
    setStatus('先配置项目入口，再打包', 'err');
    editProject();
    return;
  }
  setStatus('正在保存并打包…');
  tab('o');
  showOutput('正在编译并打包…', true);
  saveAll().then(function (ok) {
    if (!ok) { setStatus('保存失败，已停止打包', 'err'); return; }
    return fetch('/api/package', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ dir: TREE_ROOT, project: PROJECT })
    }).then(function (r) { return r.json(); }).then(function (d) {
      if (!d.ok) {
        showOutput('<span class="errline">' + esc(d.error || '打包失败') + '</span>', false);
        setStatus('打包失败', 'err');
        return;
      }
      showOutput(esc(d.output) + '\n\n目标文件：' + esc(d.zip), true);
      setStatus('打包完成：' + baseName(d.zip), 'ok');
    });
  }).catch(function (e) {
    showOutput('<span class="errline">打包失败：' + esc(e) + '</span>', false);
    setStatus('打包失败', 'err');
  });
}

function nativePick(kind, dir) {
  return fetch('/api/pick', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ kind: kind, dir: dir || TREE_ROOT || WORKSPACE })
  })
    .then(function (r) { return r.json(); })
    .then(function (d) {
      if (d.ok) return d.path;
      if (d.error && d.error !== '已取消') setStatus(d.error, 'err');
      return null;
    })
    .catch(function (e) { setStatus('选择失败：' + e, 'err'); return null; });
}
function openFolder() {
  return nativePick('folder').then(function (path) {
    if (path) return loadTree(path, true);
  });
}
function openFileDialog() {
  nativePick('file').then(function (p) { if (p) openPath(p); });
}
function newFile(dir, suggestedName) {
  dir = dir || targetDir();
  return askText('新建文件', '将新文件建在 ' + dir, suggestedName || '新程序.csay').then(function (name) {
    if (!name) return;
    return fetch('/api/new', {
      method: 'POST', headers: {'Content-Type':'application/json'},
      body: JSON.stringify({ dir: dir, name: name, kind: 'file', exactName: !!suggestedName })
    })
      .then(function (r) { return r.json(); })
      .then(function (d) {
        if (d.error) { setStatus(d.error, 'err'); return; }
        loadTree(TREE_ROOT);
        openPath(d.path);
      });
  }).catch(function (error) { setStatus('新建文件失败：' + error.message, 'err'); });
}
function newFolder(dir) {
  dir = dir || targetDir();
  return askText('新建文件夹', '在 ' + dir + ' 中新建文件夹：', '新文件夹').then(function (name) {
    if (!name) return;
    return fetch('/api/new', { method: 'POST', headers: {'Content-Type':'application/json'}, body: JSON.stringify({ dir: dir, name: name, kind: 'dir' }) })
      .then(function (r) { return r.json(); })
      .then(function (d) {
        if (d.error) { setStatus(d.error, 'err'); return; }
        return loadTree(TREE_ROOT);
      });
  }).catch(function (e) { setStatus('新建文件夹失败：' + e, 'err'); });
}
function deleteNode(node) {
  var target = node || SELECTED;
  if (!target && current()) target = { path: current().path, dir: false, name: current().name };
  if (!target) { setStatus('先选择文件或文件夹', 'err'); return; }
  var message = '确定删除「' + target.name + '」？\n' + target.path;
  if (target.dir) message += '\n文件夹会连同内容一起删除。';
  if (TABS.some(function (t) { return t.dirty && under(t.path, target.path); })) message += '\n其中有未保存的改动。';
  askDelete(message).then(function (choice) {
    if (!choice) return;
    return fetch('/api/delete', {
      method: 'POST', headers: {'Content-Type':'application/json'},
      body: JSON.stringify({ path: target.path, root: TREE_ROOT, permanent: choice.permanent })
    })
      .then(function (r) { return r.json(); })
      .then(function (d) {
        if (d.error && !d.deleted) { setStatus(d.error, 'err'); return; }
        removeTabsUnder(target.path);
        SELECTED = null;
        loadTree(TREE_ROOT).then(function () {
          setStatus(d.error || (choice.permanent ? '已彻底删除' : '已移到回收站'), d.error ? 'err' : 'ok');
        });
      });
  }).catch(function (error) { setStatus('删除失败：' + error.message, 'err'); });
}
function removeTabsUnder(path) {
  var active = current();
  TABS = TABS.filter(function (t) {
    if (!under(t.path, path)) return true;
    if (t.dirty) saveEditorDraft(t);
    if (t.floating) removeFloat(t);
    return false;
  });
  recheckDependencies(path, null, true);
  var idx = TABS.indexOf(active);
  if (idx < 0) idx = TABS.findIndex(function (t) { return !t.floating; });
  if (idx < 0) clearEditor();
  else activate(idx);
}
function renameNode(node) {
  if (!node) return;
  askText('重命名', '新名称：', node.name).then(function (name) {
    if (!name || name === node.name) return;
    var openFiles = TABS.map(function (t) { return { path: t.path, text: t.doc.getValue() }; });
    fetch('/api/rename', {
      method: 'POST', headers: {'Content-Type':'application/json'},
      body: JSON.stringify({ path: node.path, name: name, workspace: TREE_ROOT, openFiles: openFiles })
    })
      .then(function (r) { return r.json(); })
      .then(function (d) {
        if (d.error) { setStatus(d.error, 'err'); return; }
        var needsReview = false;
        var changes = d.changes || [];
        changes.forEach(function (change) {
          var t = TABS.find(function (tab) { return tab.path === change.file; });
          if (!t) return;
          var currentText = t.doc.getValue();
          if (change.buffer === undefined || currentText !== change.buffer ||
              t.savedContent !== change.before.replace(/^\uFEFF/, '')) { needsReview = true; return; }
          t.savedContent = change.after.replace(/^\uFEFF/, '');
          if (change.buffer !== change.nextBuffer) replaceTabText(t, change.nextBuffer);
          syncTabDirty(t);
        });
        for (var t of TABS) {
          if (!under(t.path, node.path)) continue;
          var oldExt = /\.[^.]+$/.exec(t.name)?.[0].toLowerCase();
          t.path = d.path + t.path.slice(node.path.length);
          t.name = baseName(t.path);
          var nextExt = /\.[^.]+$/.exec(t.name)?.[0].toLowerCase();
          if (t.floatPanel) t.floatPanel.querySelector('.float-title').textContent = t.path;
          if (t.dirty) recordEditorDraft(t);
          if ((oldExt !== nextExt || t.readOnly) && !t.dirty) reloadTabFile(t.path);
          else refreshTabFileView(t);
          scheduleCheck(t);
        }
        moveDebugBreakpoints(node.path, d.path);
        if (current()) FILE = current().path;
        renderTabs(); updateTitle();
        if (timelineTab) selectTimelineFile(timelineTab);
        SELECTED = null;
        loadTree(TREE_ROOT).then(function () {
          var updated = changes.filter(function (change) { return change.before !== change.after; }).length;
          var message = updated ? '已重命名并更新 ' + updated + ' 个文件的引路径' : '已重命名';
          if (d.timelineError) setStatus(d.timelineError, 'err');
          else setStatus(needsReview ? message + '。刚编辑过的标签请核对引路径。' : message, needsReview ? '' : 'ok');
        });
      }).catch(function (e) { setStatus('重命名失败：' + e, 'err'); });
  });
}
function copyPath(node) {
  var text = node ? node.path : (current() ? current().path : '');
  if (!text) return;
  if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(text);
  setStatus('已复制路径', 'ok');
}
function revealNode(node) {
  var target = node || (current() ? { path: current().path } : null);
  if (!target) return;
  fetch('/api/reveal', { method: 'POST', headers: {'Content-Type':'application/json'}, body: JSON.stringify({ path: target.path }) });
}
