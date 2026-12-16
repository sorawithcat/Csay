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
var projectForm, projectRequest = 0;
async function readProjectSettings(path, entry) {
  var root = TREE_ROOT;
  var url = '/api/project?dir=' + encodeURIComponent(root);
  if (typeof path === 'string') url += '&path=' + encodeURIComponent(path);
  if (entry) url += '&entry=' + encodeURIComponent(entry);
  try {
    var data = await (await fetch(url)).json();
    if (TREE_ROOT !== root || currentUnityProject()) return null;
    if (data.error) throw new Error(data.error);
    if (typeof path === 'string' && !data.exists) throw new Error('项目文件不存在：' + path);
    return data;
  } catch (e) { setStatus('读取项目失败：' + e.message, 'err'); return null; }
}
async function saveProject(info, project) {
  try {
    var response = await fetch('/api/project', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ dir: info.dir, path: info.path, source: info.source, project: project })
    });
    var data = await response.json();
    if (!data.ok) throw new Error(data.error || '项目保存失败');
    if (under(info.path, TREE_ROOT)) await loadTree(TREE_ROOT);
    setStatus('项目已保存：' + relPath(info.path), 'ok');
    return true;
  } catch (e) {
    if (projectForm === info) document.getElementById('projError').textContent = e.message;
    setStatus(e.message, 'err');
    return false;
  }
}
function chooseProjectEntry() {
  var info = projectForm;
  return nativePick('source', info.dir).then(function (p) {
    if (!p || info !== projectForm) return;
    document.getElementById('projEntry').value = relPath(p, info.dir);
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
async function editProject(path) {
  if (!TREE_ROOT) { setStatus('先打开一个文件夹', 'err'); return; }
  var request = ++projectRequest;
  projectForm = null;
  unityNamespaceForm = null;
  var unity = currentUnityProject();
  var close = document.getElementById('projCancel');
  document.getElementById('projTitle').textContent = unity ? 'Unity 项目 · ' + unity.name : '项目设置';
  document.getElementById('projUnity').hidden = !unity;
  document.getElementById('projUnityAliases').hidden = !unity;
  document.getElementById('projStandalone').hidden = !!unity;
  document.getElementById('projSave').disabled = !!unity;
  close.textContent = unity ? '关闭' : '取消';
  if (unity) {
    document.getElementById('projUnityRoot').textContent = unity.root;
    projectModal.classList.remove('hidden');
    close.focus();
    return loadNamespaceSetting(unity);
  }
  var info = await readProjectSettings(path);
  if (!info || request !== projectRequest) return false;
  projectForm = info;
  var base = info.project;
  document.getElementById('projTitle').textContent = '项目设置 · ' + relPath(info.path);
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
  return true;
}
function closeProjectDialog() {
  projectRequest++;
  projectForm = null;
  unityNamespaceForm = null;
  projectModal.classList.add('hidden');
  cm.focus();
}
var unityNamespaceForm;
async function loadNamespaceSetting(project) {
  var toggle = document.getElementById('projNamespaces');
  var error = document.getElementById('projUnityError');
  var state = unityNamespaceForm = { project: project, file: project.assets + '/Csay中文别名.json' };
  toggle.checked = false;
  toggle.disabled = true;
  error.textContent = '';
  try {
    var data = await readEditorFile(state.file).catch(function (e) {
      if (e.status !== 404) throw e;
    });
    if (state !== unityNamespaceForm) return;
    if (data && (data.truncated || data.preview !== 'text')) throw new Error('无法读取完整配置。');
    var config = data ? JSON.parse(data.content) : { 类型: [] };
    if (!Array.isArray(config?.类型) || (config.保留命名空间 !== undefined && typeof config.保留命名空间 !== 'boolean'))
      throw new Error('请在中文别名中检查「类型」列表和「保留命名空间」开关。');
    state.data = data;
    state.config = config;
    toggle.checked = config.保留命名空间 === true;
    toggle.disabled = false;
    document.getElementById('projSave').disabled = false;
  } catch (e) {
    if (state === unityNamespaceForm) error.textContent = '读取 Csay中文别名.json 失败，' + e.message;
  }
}
// 只改已解析配置的顶层开关。重新序列化整个文件会改变用户的排版和大整数。
function namespaceSettingText(text, enabled) {
  var depth = 0, valueAt = -1;
  for (var match of text.matchAll(/"(?:\\.|[^"\\])*"|[{}\[\]]/g)) {
    var token = match[0];
    if (token === '{' || token === '[') depth++;
    else if (token === '}' || token === ']') depth--;
    else if (depth === 1 && JSON.parse(token) === '保留命名空间') {
      var end = match.index + token.length;
      var colon = /^\s*:\s*/.exec(text.slice(end));
      if (colon) {
        if (valueAt !== -1) throw new Error('配置中有多个「保留命名空间」，请先合并。');
        valueAt = end + colon[0].length;
      }
    }
  }
  if (valueAt !== -1) return text.slice(0, valueAt) + text.slice(valueAt).replace(/^(true|false)/, String(enabled));
  return text.replace(/^(\s*\{)(\s*)/, '$1$2"保留命名空间": ' + enabled + ',$2');
}
async function saveNamespaceSetting(project) {
  var state = unityNamespaceForm;
  var toggle = document.getElementById('projNamespaces');
  if (!state || state.project.root !== project.root || toggle.disabled) return;
  if (toggle.checked === (state.config.保留命名空间 === true)) { closeProjectDialog(); return; }
  var save = document.getElementById('projSave');
  var error = document.getElementById('projUnityError');
  var opened = TABS.find(function (t) { return editorPathKey(t.path) === editorPathKey(state.file); });
  if (opened && (opened.dirty || opened.pendingSave)) {
    error.textContent = '请先保存或放弃 Csay中文别名.json 中的更改，再打开项目设置。';
    return;
  }
  save.disabled = toggle.disabled = true;
  try {
    var request = state.data ? {
      file: state.file, textFormat: state.data.textFormat, baseContent: state.data.content,
      content: namespaceSettingText(state.data.content, toggle.checked)
    } : { dir: project.root, preserveNamespaces: toggle.checked };
    var response = await fetch(state.data ? '/api/save' : '/api/unity-aliases', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(request)
    });
    var result = await response.json();
    if (!response.ok || result.error) throw new Error(result.error || '配置保存失败。');
    if (!state.data && !result.created) throw new Error('磁盘上已创建配置，请重新打开项目设置。');
    if (state === unityNamespaceForm) closeProjectDialog();
    if (opened && TABS.includes(opened)) await reloadEditorTab(opened, false);
    refreshUnityAliasTabs(state.file);
    if (result.created && currentUnityProject()?.root === project.root) await loadTree(TREE_ROOT);
    if (result.timelineError) setStatus(result.timelineError, 'err');
  } catch (e) {
    if (state !== unityNamespaceForm) { setStatus(e.message, 'err'); return; }
    error.textContent = e.message;
    save.disabled = toggle.disabled = false;
  }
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
    scheduleCheck(tab);
  });
}
function saveProjectForm() {
  var unity = currentUnityProject();
  if (unity) return saveNamespaceSetting(unity);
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
  var info = projectForm;
  if (!info) return;
  var first = info.project.targets[0];
  if (first && targets.length) {
    if (targets[0].entry === first.entry) targets[0].entry = entry;
    if (targets[0].output === first.output) targets[0].output = output;
  }
  return saveProject(info, { name: name, entry: entry, output: output, version: version || '0.2.0', exclude: exclude, resources: resources, dependencies: dependencies, beforeBuild: beforeBuild, afterBuild: afterBuild, targets: targets }).then(function (ok) {
    if (ok && projectForm === info) closeProjectDialog();
    return ok;
  });
}
async function setProjectEntry(path) {
  var info = await readProjectSettings(null, path);
  if (!info) return;
  info.project.entry = relPath(path, info.dir);
  if (info.project.targets.length) info.project.targets[0].entry = info.project.entry;
  return saveProject(info, info.project);
}
async function packageProject(path) {
  if (currentUnityProject()) return;
  var info = await readProjectSettings(path);
  if (!info) return;
  if (!info.exists || !info.project.entry) {
    setStatus('先配置项目入口，再打包', 'err');
    editProject(path);
    return;
  }
  setStatus('正在保存并打包…');
  tab('o');
  showOutput('正在编译并打包…', true);
  return saveAll().then(function (ok) {
    if (!ok) { setStatus('保存失败，已停止打包', 'err'); return; }
    return fetch('/api/package', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ dir: info.dir, path: info.path, source: info.source, project: info.project })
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
  return askText('重命名', '新名称：', node.name).then(function (name) {
    if (!name || name === node.name) return;
    var openFiles = TABS.filter(function (t) { return !t.preview; }).map(function (t) {
      return { path: t.path, text: t.dirty ? t.doc.getValue() : undefined };
    });
    var snapshots = new Map(openFiles.map(function (item) { return [editorPathKey(item.path), item]; }));
    return fetch('/api/rename', {
      method: 'POST', headers: {'Content-Type':'application/json'},
      body: JSON.stringify({ path: node.path, name: name, workspace: TREE_ROOT, openFiles: openFiles })
    })
      .then(function (r) { return r.json(); })
      .then(function (d) {
        if (d.error) { setStatus(d.error, 'err'); return; }
        var needsReview = false;
        var changes = d.changes || [];
        changes.forEach(function (change) {
          var t = TABS.find(function (tab) { return editorPathKey(tab.path) === editorPathKey(change.file); });
          if (!t) return;
          var saved = change.before.replace(/^\uFEFF/, '');
          var currentText = t.doc.getValue();
          var snapshot = snapshots.get(editorPathKey(t.path));
          var expected = snapshot?.text ?? saved.replace(/\r\n?/g, '\n');
          if (!snapshot || t.pendingSave || currentText !== expected || t.savedContent !== saved) { needsReview = true; return; }
          t.savedContent = change.after.replace(/^\uFEFF/, '');
          if (change.edits.length) {
            // 把多处引路径合成一次撤销，只替换第一处到最后一处之间的文本。
            var bom = Number(currentText.startsWith('\uFEFF'));
            var start = change.edits[0].start + bom, end = start, next = '';
            for (var edit of change.edits) {
              next += currentText.slice(end, edit.start + bom) + edit.quoted;
              end = edit.end + bom;
            }
            t.doc.replaceRange(next, t.doc.posFromIndex(start), t.doc.posFromIndex(end), 'renameImports');
          }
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
        recheckDependencies(node.path, null, true);
        recheckDependencies(d.path, null, true);
        moveDebugBreakpoints(node.path, d.path);
        if (current()) FILE = current().path;
        renderTabs(); updateTitle();
        if (timelineTab) selectTimelineFile(timelineTab);
        SELECTED = null;
        return loadTree(TREE_ROOT).then(function () {
          var updated = d.updated ?? changes.filter(function (change) { return change.before !== change.after; }).length;
          var message = updated ? '已重命名并更新 ' + updated + ' 个文件的引用路径' : '已重命名';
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
