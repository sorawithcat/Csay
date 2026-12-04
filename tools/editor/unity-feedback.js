// 展示 Unity 工程本地记录的脚本生成和编译结果。
var unityFeedbackProject = null;
var unityFeedbackTimer = null;
var unityFeedbackView = document.getElementById('unityState');
var unityDiagnostics = document.getElementById('unityDiagnostics');
var unityFeedbackRendered = '';

function updateUnityFeedbackProject(project) {
  var root = project ? project.root : null;
  if (root === unityFeedbackProject) return;
  unityFeedbackProject = root;
  unityFeedbackRendered = '';
  clearTimeout(unityFeedbackTimer);
  toolTabs.u.available = !!project;
  unityDiagnostics.textContent = '';
  unityFeedbackView.textContent = project ? '正在读取 Unity 反馈…' : '当前文件夹不是 Unity 工程。';
  renderTabs();
  if (root) pollUnityFeedback(root);
}

function renderUnityFeedback(data) {
  var active = current();
  var file = active && active.path;
  var signature = JSON.stringify([data, file]);
  if (signature === unityFeedbackRendered) return;
  unityFeedbackRendered = signature;
  unityDiagnostics.textContent = '';
  var statuses = [];
  for (var [label, report] of [['Csay 源码', data.generation], ['Unity 编译', data.compilation]]) {
    if (!report) continue;
    var status = label + ' · ' + report.message;
    if (file && Array.isArray(report.files) && report.files.some(function (path) { return editorPathKey(path) === editorPathKey(file); })) {
      status += ' · 含当前文件';
    }
    if (Number.isFinite(report.time)) status += ' · ' + new Date(report.time).toLocaleTimeString();
    statuses.push(status);
    var diagnostics = Array.isArray(report.diagnostics) ? report.diagnostics : [];
    diagnostics.forEach(function (diagnostic) {
      var isSource = typeof diagnostic.file === 'string' && /\.csay$/i.test(diagnostic.file);
      var row = document.createElement(isSource ? 'button' : 'div');
      row.className = 'search-result';
      if (isSource) {
        row.type = 'button';
        row.addEventListener('click', function () { openLocation(diagnostic.file, diagnostic.line || 1, diagnostic.column || 1); });
      }
      var location = document.createElement('small');
      var detail = document.createElement('span');
      location.textContent = (diagnostic.severity === 'error' ? '错误' : '警告') + ' · '
        + relPath(diagnostic.file || '') + (diagnostic.line ? ':' + diagnostic.line : '');
      detail.textContent = diagnostic.message;
      row.append(location, detail);
      unityDiagnostics.appendChild(row);
    });
  }
  unityFeedbackView.textContent = statuses.join('\n') || '等待 Unity 生成或编译脚本。';
}

async function pollUnityFeedback(root) {
  try {
    if (!document.hidden) {
      var response = await fetch('/api/unity-feedback?dir=' + encodeURIComponent(root));
      var data = await response.json();
      if (!response.ok) throw new Error(data.error);
      if (unityFeedbackProject === root) renderUnityFeedback(data);
    }
  } catch (error) {
    if (unityFeedbackProject === root) {
      unityFeedbackRendered = '';
      unityFeedbackView.textContent = error.message;
    }
  }
  if (unityFeedbackProject === root) unityFeedbackTimer = setTimeout(function () { pollUnityFeedback(root); }, 1800);
}
