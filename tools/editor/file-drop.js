var fileDropHighlight = null;
var fileDropQueue = Promise.resolve();

function fileDropDestination(target) {
  var root = TREE_ROOT || WORKSPACE;
  if (!root || !target.closest) return null;
  if (target.closest('#sidebar')) {
    var folder = target.closest('.tree-dir');
    var path = folder ? folder.dataset.path : root;
    return { root: root, path: path, element: folder ? folder.firstElementChild : treeEl };
  }
  var editor = target.closest('.float-panel, #editor, #mainTabStrip');
  return editor ? { root: root, path: root, element: editor } : null;
}

function highlightFileDrop(element) {
  if (fileDropHighlight === element) return;
  if (fileDropHighlight) fileDropHighlight.classList.remove('external-file-drop');
  fileDropHighlight = element;
  if (element) element.classList.add('external-file-drop');
}

function isFileDrop(event) {
  return event.dataTransfer && event.dataTransfer.types.includes('Files');
}

function fileDropContents(transfer) {
  var files = [];
  var folders = 0;
  for (var item of transfer.items) {
    if (item.kind !== 'file') continue;
    if (item.webkitGetAsEntry?.()?.isDirectory) folders++;
    else {
      var file = item.getAsFile();
      if (file) files.push(file);
    }
  }
  return { files: files.length || folders ? files : Array.from(transfer.files), folders: folders };
}

async function importDroppedFiles(contents, destination) {
  var revision = treeRequest;
  var imported = [];
  var failures = [];
  for (var file of contents.files) {
    setStatus('正在导入 ' + file.name + '…');
    try {
      var query = new URLSearchParams({ dir: destination.path, name: file.name });
      var response = await fetch('/api/import-file?' + query, {
        method: 'POST', headers: { 'Content-Type': 'application/octet-stream' }, body: file
      });
      var result = await response.json();
      if (!response.ok) throw new Error(result.error);
      imported.push(result.path);
    } catch (error) {
      failures.push(file.name + ' · ' + error.message);
    }
  }

  if (imported.length && revision === treeRequest && TREE_ROOT === destination.root) {
    await loadTree(destination.root);
    for (var path of imported) {
      if (treeRequest !== revision + 1 || TREE_ROOT !== destination.root) break;
      if (!await openPath(path)) failures.push('无法打开 ' + baseName(path));
    }
  }

  var messages = [];
  if (imported.length) messages.push('已导入 ' + imported.length + ' 个文件');
  if (contents.folders) messages.push('已跳过 ' + contents.folders + ' 个文件夹');
  if (failures.length) messages.push(failures.join('；'));
  setStatus(messages.join('。') || '没有可导入的文件。', failures.length ? 'err' : imported.length ? 'ok' : '');
}

document.addEventListener('dragover', function (event) {
  if (!isFileDrop(event)) return;
  event.preventDefault();
  event.stopPropagation();
  var destination = fileDropDestination(event.target);
  event.dataTransfer.dropEffect = destination ? 'copy' : 'none';
  highlightFileDrop(destination ? destination.element : null);
}, true);

document.addEventListener('dragleave', function (event) {
  if (!event.relatedTarget) highlightFileDrop(null);
}, true);
window.addEventListener('blur', function () { highlightFileDrop(null); });

document.addEventListener('drop', function (event) {
  if (!isFileDrop(event)) return;
  event.preventDefault();
  event.stopPropagation();
  highlightFileDrop(null);
  var destination = fileDropDestination(event.target);
  if (!destination) return;
  var contents = fileDropContents(event.dataTransfer);
  fileDropQueue = fileDropQueue.then(function () {
    return importDroppedFiles(contents, destination);
  }).catch(function (error) { setStatus('导入失败 · ' + error.message, 'err'); });
}, true);
