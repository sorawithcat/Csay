// 展示 Unity 工程本地记录的脚本生成和编译结果。
var unityFeedbackProject = null;
var unityFeedbackTimer = null;
var unityFeedbackView = document.getElementById('unityState');
var unityDiagnostics = document.getElementById('unityDiagnostics');
var unityFeedbackRendered = '';
var unityCompilerMessages = {
  CS0029: '赋值或返回值的类型不匹配。', CS0030: '这两种类型无法转换。',
  CS0103: '当前作用域找不到此名称。', CS0117: '此类型没有对应的静态成员。',
  CS0120: '需要通过对象实例访问此成员。', CS0122: '此类型或成员的访问权限不允许当前调用。',
  CS0131: '赋值左边必须是可以写入的位置。', CS0161: '此方法有分支未返回值。',
  CS0246: '找不到此类型或命名空间，请核对名称和程序集引用。',
  CS0266: '此类型需要显式转换。', CS0305: '此类型的泛型参数个数不匹配。',
  CS1061: '此对象没有对应成员，请核对对象类型和中文别名。',
  CS1501: '没有与当前参数个数匹配的重载。', CS1503: '传入的参数类型与方法要求不一致。',
  CS1593: '委托的参数个数与回调不一致。', CS7036: '缺少一个必填参数。',
  CS1739: '方法中找不到这个命名参数，请核对 C# 参数名。',
  CS0108: '此成员隐藏了基类里的同名成员。', CS0618: '此接口已弃用。',
  CS0169: '此字段尚未使用。', CS0414: '此字段已赋值，当前没有用到。'
};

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
      var isSource = typeof diagnostic.file === 'string' && /(?:\.csay|csay中文别名\.json)$/i.test(diagnostic.file);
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
      var compilerCode = label === 'Unity 编译' && /\bCS\d{4}\b/.exec(diagnostic.message)?.[0];
      detail.textContent = label === 'Unity 编译'
        ? (unityCompilerMessages[compilerCode] || (diagnostic.severity === 'error' ? 'Unity 编译遇到错误。' : 'Unity 编译发出警告。'))
        : diagnostic.message;
      row.append(location, detail);
      unityDiagnostics.appendChild(row);
      if (label === 'Unity 编译') {
        var raw = document.createElement('details');
        raw.className = 'unity-compiler-detail';
        var summary = document.createElement('summary');
        summary.textContent = compilerCode ? '原始诊断 · ' + compilerCode : '原始诊断';
        var original = document.createElement('pre');
        original.textContent = diagnostic.original || diagnostic.message;
        raw.append(summary, original);
        unityDiagnostics.appendChild(raw);
      }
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
