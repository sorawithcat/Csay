// Csay 编辑器：tree.js
function parentPath(p) { return String(p || "").replace(/[\\/][^\\/]*$/, ""); }
var indexedTree = null;
var treeNodes = new Map();
var treeRows = new Map();
var treeMatches = null;
var duplicateTreeProjects = false;
var selectedTreeRow = null;

function indexTree(nodes) {
  var projects = 0;
  for (var node of nodes) {
    treeNodes.set(node.path, node);
    if (node.name === '项目.csayproj') projects++;
    if (node.dir) projects += indexTree(node.children);
  }
  return projects;
}

function filterTree(nodes, query, matches) {
  var found = false;
  for (var node of nodes) {
    var childMatches = node.dir && filterTree(node.children, query, matches);
    if (childMatches || node.name.toLowerCase().includes(query)) {
      matches.add(node);
      found = true;
    }
  }
  return found;
}

function populateTreeDirectory(row, node, depth) {
  if (row.childElementCount > 1) return;
  var children = document.createElement('div');
  for (var child of node.children) appendTreeNode(child, children, depth + 1);
  row.appendChild(children);
}

function appendTreeNode(node, box, depth) {
  if (treeMatches && !treeMatches.has(node)) return;
  var row = document.createElement(node.dir ? 'details' : 'div');
  row.dataset.path = node.path;
  treeRows.set(node.path, row);
  if (node.dir) {
    row.className = 'tree-dir';
    var summary = document.createElement('summary');
    summary.textContent = node.name;
    row.appendChild(summary);
    row.open = depth < 2 || !!treeMatches;
    if (row.open) populateTreeDirectory(row, node, depth);
    else row.addEventListener('toggle', function () {
      if (row.open && row.isConnected) populateTreeDirectory(row, node, depth);
    });
  } else {
    var canOpen = /\.csay$/i.test(node.name) || /\.csayproj$/i.test(node.name);
    row.className = 'tree-file' + (canOpen ? '' : ' other-file');
    row.textContent = node.name === '项目.csayproj' && duplicateTreeProjects
      ? node.name + '  ·  ' + (relPath(parentPath(node.path)) || '根目录')
      : node.name;
    row.title = relPath(node.path);
  }
  box.appendChild(row);
}

function renderTree() {
  treeEl.textContent = '';
  treeRows.clear();
  selectedTreeRow = null;
  if (indexedTree !== TREE) {
    indexedTree = TREE;
    treeNodes.clear();
    duplicateTreeProjects = !!TREE && indexTree(TREE.entries) > 1;
  }
  if (!TREE) return;
  treeMatches = FILTER ? new Set() : null;
  if (treeMatches) filterTree(TREE.entries, FILTER.toLowerCase(), treeMatches);
  var fragment = document.createDocumentFragment();
  for (var node of TREE.entries) appendTreeNode(node, fragment, 0);
  treeEl.appendChild(fragment);
  if (!treeEl.children.length) {
    var empty = document.createElement('div');
    empty.className = 'tree-empty';
    empty.textContent = FILTER ? '没有匹配的文件或文件夹' : '这个文件夹里还没有可显示的内容';
    treeEl.appendChild(empty);
  }
  selectNode(SELECTED);
}
function selectNode(node) {
  SELECTED = node;
  var row = node && treeRows.get(node.path);
  if (row === selectedTreeRow) return;
  selectedTreeRow?.classList.remove('selected');
  selectedTreeRow = row;
  selectedTreeRow?.classList.add('selected');
}

function selectTreePath(path) {
  if (!path) return;
  var separator = TREE_ROOT.startsWith('/') ? '/' : '\\';
  var node = treeNodes.get(path) || treeNodes.get(path.replace(/[\\/]/g, separator));
  if (!node || (treeMatches && !treeMatches.has(node))) return;
  var parents = [];
  for (var parent = node.path; parent.includes(separator); ) {
    parent = parent.slice(0, parent.lastIndexOf(separator));
    var entry = treeNodes.get(parent);
    if (!entry) break;
    parents.push(entry);
  }
  parents.reverse().forEach(function (folder, depth) {
    var row = treeRows.get(folder.path);
    row.open = true;
    populateTreeDirectory(row, folder, depth);
  });
  selectNode(node);
  treeRows.get(node.path).scrollIntoView({ block: 'nearest' });
}

treeEl.addEventListener('click', function (e) {
  var target = e.target.closest('.tree-file, .tree-dir > summary');
  if (!target) return;
  var row = target.dataset.path ? target : target.parentElement;
  var node = treeNodes.get(row.dataset.path);
  selectNode(node);
  if (!node.dir) {
    e.stopPropagation();
    openPath(node.path);
  }
});

treeEl.addEventListener('contextmenu', function (e) {
  e.preventDefault();
  e.stopPropagation();
  var row = e.target.closest('[data-path]');
  var node = row ? treeNodes.get(row.dataset.path) : null;
  selectNode(node);
  showMenu(e.clientX, e.clientY, node ? nodeMenu(node) : blankMenu());
});

var treeRequest = 0;
var treeAbort = null;
function loadTree(dir, picked) {
  var request = ++treeRequest;
  treeAbort?.abort();
  var controller = treeAbort = new AbortController();
  return fetch('/api/tree?dir=' + encodeURIComponent(dir) + (picked ? '&picked=1' : ''), { signal: controller.signal })
    .then(async function (r) {
      var d = await r.json();
      if (request !== treeRequest) return;
      if (d.error) {
        setStatus(d.error, 'err');
        if (r.status === 404) return { error: d.error, missing: request };
        return;
      }
      TREE = d;
      TREE_ROOT = d.dir;
      WORKSPACE = d.dir;
      folderTitle.textContent = d.dir;
      SELECTED = null;
      renderTree();
      selectTreePath(FILE);
      renderProject();
      connectEditorEvents();
      saveSession();
      setStatus('已打开 ' + d.name);
    })
    .catch(function (e) {
      if (request === treeRequest) setStatus('打开文件夹失败：' + e, 'err');
    })
    .finally(function () { if (treeAbort === controller) treeAbort = null; });
}

function relPath(p, dir) {
  var root = String(dir || TREE_ROOT || WORKSPACE || '').replace(/\\/g, '/').replace(/\/$/, '');
  var full = String(p || '').replace(/\\/g, '/');
  if (full === root) return '';
  return full.indexOf(root + '/') === 0 ? full.slice(root.length + 1) : full;
}
