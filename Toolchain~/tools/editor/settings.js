// Csay 编辑器：界面设置保存在浏览器本地。
var SETTINGS_KEY = 'csay.editor.settings';
var SETTINGS = {
  autoFormat: false, restoreTabs: true, checkUpdates: true, permanentDeleteByDefault: false, autoSuggest: true, signatureHelp: true, tabCompletion: true, autoClose: true, hover: true,
  expandBracesOnEnter: true, convertCornerBraces: true,
  lineNumbers: true, lineWrapping: false, rainbowBrackets: true, rainbowQuotes: true, braceGuides: true, symbolHighlights: true, fontSize: 14, tabSize: 4,
  formatBrace: 'same', formatBlankLines: false, formatPreservePunctuation: false, sidebarPosition: 'left', panelPosition: 'bottom', tabOverflow: 'wrap'
};
var SETTINGS_SWITCHES = {
  autoFormat: 'setAutoFormat',
  restoreTabs: 'setRestoreTabs',
  checkUpdates: 'setCheckUpdates',
  permanentDeleteByDefault: 'setPermanentDelete',
  autoSuggest: 'setAutoSuggest',
  signatureHelp: 'setSignatureHelp',
  tabCompletion: 'setTabCompletion',
  autoClose: 'setAutoClose',
  expandBracesOnEnter: 'setExpandBracesOnEnter',
  convertCornerBraces: 'setConvertCornerBraces',
  hover: 'setHover',
  lineNumbers: 'setLineNumbers',
  lineWrapping: 'setLineWrapping',
  rainbowBrackets: 'setRainbowBrackets',
  rainbowQuotes: 'setRainbowQuotes',
  braceGuides: 'setBraceGuides',
  symbolHighlights: 'setSymbolHighlights',
  formatBlankLines: 'setFormatBlankLines',
  formatPreservePunctuation: 'setFormatPreservePunctuation'
};
var currentSettingsPage = 'general';
var externalEditorSettings;
var externalEditorLoad;
var useCurrentExternalEditor = false;

function loadSettings() {
  try {
    var saved = JSON.parse(localStorage.getItem(SETTINGS_KEY) || '{}');
    Object.keys(SETTINGS_SWITCHES).forEach(function (key) {
      if (typeof saved[key] === 'boolean') SETTINGS[key] = saved[key];
    });
    if ([13, 14, 15, 16].indexOf(Number(saved.fontSize)) >= 0) SETTINGS.fontSize = Number(saved.fontSize);
    if ([2, 4].indexOf(Number(saved.tabSize)) >= 0) SETTINGS.tabSize = Number(saved.tabSize);
    if (saved.formatBrace === 'same' || saved.formatBrace === 'next') SETTINGS.formatBrace = saved.formatBrace;
    if (saved.sidebarPosition === 'right') SETTINGS.sidebarPosition = 'right';
    if (saved.panelPosition === 'top') SETTINGS.panelPosition = 'top';
    if (saved.tabOverflow === 'scroll' || saved.tabOverflow === 'wrap') SETTINGS.tabOverflow = saved.tabOverflow;
  } catch (e) {}
}

function applyEditorSettings(editor) {
  editor.operation(function () {
    editor.setOption('tabSize', SETTINGS.tabSize);
    editor.setOption('indentUnit', SETTINGS.tabSize);
    editor.setOption('lineNumbers', SETTINGS.lineNumbers);
    editor.setOption('lineWrapping', SETTINGS.lineWrapping);
    var box = editor.getWrapperElement();
    box.style.fontSize = SETTINGS.fontSize + 'px';
    box.style.lineHeight = (SETTINGS.fontSize + 6) + 'px';
    editor.refresh();
    scheduleSymbolHighlights(editor);
  });
}

function applySettings() {
  document.body.dataset.tabOverflow = SETTINGS.tabOverflow;
  document.body.classList.toggle('rainbow-brackets', SETTINGS.rainbowBrackets);
  document.body.classList.toggle('rainbow-quotes', SETTINGS.rainbowQuotes);
  document.getElementById('body').classList.toggle('sidebar-right', SETTINGS.sidebarPosition === 'right');
  document.getElementById('editor').classList.toggle('panel-top', SETTINGS.panelPosition === 'top');
  refreshTabOverflow();
  revealTab(tabsEl, tabsEl.querySelector('.active'));
  revealTab(panelTabsEl, panelTabsEl.querySelector('.on, .file-shown > .active'));
  applyEditorSettings(mainEditor);
  if (panelEditor) applyEditorSettings(panelEditor);
  TABS.forEach(function (tab) {
    if (tab.floatEditor) applyEditorSettings(tab.floatEditor);
  });
}

function insertEditorIndent(editor) {
  if (editor.getOption('readOnly')) return CodeMirror.Pass;
  if (editor.somethingSelected()) editor.execCommand('indentMore');
  else editor.replaceSelection(' '.repeat(editor.getOption('indentUnit')), 'end');
}

function saveSettings() {
  try { localStorage.setItem(SETTINGS_KEY, JSON.stringify(SETTINGS)); } catch (e) {}
  applySettings();
}

function showSettingsPage(page) {
  currentSettingsPage = page;
  document.querySelectorAll('[data-settings-panel]').forEach(function (panel) { panel.hidden = panel.dataset.settingsPanel !== page; });
  document.querySelectorAll('.settings-nav-item').forEach(function (item) {
    if (item.dataset.settingsPage === page) {
      item.setAttribute('aria-current', 'page');
      document.getElementById('settingsPageTitle').textContent = item.textContent;
    } else item.removeAttribute('aria-current');
  });
  document.querySelector('.settings-body').scrollTop = 0;
  if (page === 'external') loadExternalEditorSettings();
}

function loadExternalEditorSettings() {
  if (externalEditorSettings || externalEditorLoad) return;
  scanExternalEditors();
  var status = document.getElementById('externalEditorInstallation');
  externalEditorLoad = fetch('/api/external-editors').then(async function (response) {
    var data = await response.json();
    if (!response.ok) throw new Error(data.error);
    externalEditorSettings = data;
    document.getElementById('externalEditorCopyCodex').disabled = !data.codexConfig;
    status.textContent = data.root || '使用默认安装目录';
    var completion = document.getElementById('externalEditorCompletion');
    var diagnostics = document.getElementById('externalEditorDiagnostics');
    completion.checked = data.completion;
    diagnostics.checked = data.diagnostics;
    completion.disabled = diagnostics.disabled = false;
    document.getElementById('externalEditorUseCurrent').disabled = data.root === data.currentRoot;
    for (var [id, key] of [
      ['externalEditorVscode', 'vscode'],
      ['externalEditorVisualStudio', 'visualstudio'],
      ['externalEditorVisualStudioLegacy', 'visualstudio-legacy']
    ]) {
      var link = document.getElementById(id);
      var url = data.extensions[key];
      link.hidden = !url;
      if (url) link.href = url;
      var copy = link.previousElementSibling;
      copy.querySelector('.extension-unavailable')?.remove();
      if (!url) {
        var statusText = document.createElement('p');
        statusText.className = 'extension-unavailable';
        statusText.textContent = '当前安装未包含扩展文件。';
        copy.appendChild(statusText);
      }
    }
  }).catch(function (error) { status.textContent = '读取设置失败：' + error.message; })
    .finally(function () { externalEditorLoad = null; });
}

async function scanExternalEditors() {
  var refresh = document.getElementById('externalEditorDetect');
  if (refresh.disabled) return;
  var list = document.getElementById('externalEditorDetected');
  var status = document.getElementById('externalEditorDetectStatus');
  refresh.disabled = true;
  list.replaceChildren();
  status.textContent = '正在检测…';
  try {
    var response = await fetch('/api/external-editors/detect');
    var result = await response.json();
    if (!response.ok) throw new Error(result.error);
    status.textContent = result.editors.length ? '' : '没有检测到可自动接入的编辑器。';
    for (const editor of result.editors) {
      var row = document.createElement('div');
      row.className = 'settings-row';
      var copy = document.createElement('div');
      copy.className = 'settings-copy';
      var name = document.createElement('span');
      name.className = 'settings-label';
      name.textContent = editor.name;
      const detail = document.createElement('p');
      detail.setAttribute('role', 'status');
      showExternalEditorStatus(editor, detail);
      copy.append(name, detail);
      const install = document.createElement('button');
      install.type = 'button';
      updateExternalEditorButton(editor, install);
      install.addEventListener('click', () => connectExternalEditor(editor, detail, install));
      row.append(copy, install);
      list.appendChild(row);
    }
  } catch (error) {
    status.textContent = '检测失败：' + error.message;
  } finally { refresh.disabled = false; }
}

function showExternalEditorStatus(editor, detail, message) {
  const extension = editor.extension || { state: 'unknown' };
  const version = extension.version ? ' ' + extension.version : '';
  const labels = {
    installed: '已安装 Csay 扩展' + version,
    legacy: '已安装旧版 Csay 扩展' + version,
    missing: '未安装 Csay 扩展',
    unknown: '暂时无法确认扩展安装状态',
    installing: '正在安装 Csay 扩展…'
  };
  const lines = [editor.version, labels[extension.state], message];
  if (!editor.available) lines.push('当前安装未包含扩展文件。');
  if (editor.id === 'cursor') lines.push('Agents 窗口没有高亮时，按 Ctrl+Shift+N 打开编辑器窗口。');
  detail.textContent = lines.filter(Boolean).join('\n');
  detail.title = extension.error || '';
}

function updateExternalEditorButton(editor, button) {
  const state = editor.extension?.state;
  button.textContent = state === 'missing' ? '安装' : state === 'legacy' ? '更新'
    : state === 'installing' ? '正在安装' : '安装或更新';
  button.disabled = !editor.available || state === 'installing';
}

async function connectExternalEditor(editor, detail, install) {
  var refresh = document.getElementById('externalEditorDetect');
  var buttons = Array.from(document.querySelectorAll('#externalEditorDetected button:not(:disabled)'));
  buttons.forEach(item => { item.disabled = true; });
  refresh.disabled = true;
  showExternalEditorStatus(editor, detail, '正在安装…');
  try {
    var response = await fetch('/api/external-editors/install', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: editor.id })
    });
    var result = await response.json();
    if (!response.ok) throw new Error(result.error);
    if (externalEditorSettings) {
      externalEditorSettings.root = externalEditorSettings.currentRoot;
      useCurrentExternalEditor = false;
      document.getElementById('externalEditorUseCurrent').disabled = true;
      document.getElementById('externalEditorInstallation').textContent = externalEditorSettings.root;
    }
    if (result.extension) editor.extension = result.extension;
    showExternalEditorStatus(editor, detail, result.launched
      ? '已打开 Visual Studio 安装器。完成后点击重新检测。'
      : '重新加载编辑器后打开 .csay 文件。');
  } catch (error) {
    showExternalEditorStatus(editor, detail, '安装失败：' + error.message);
  } finally {
    buttons.forEach(item => { item.disabled = false; });
    updateExternalEditorButton(editor, install);
    refresh.disabled = false;
  }
}

async function saveExternalEditorSettings() {
  if (!externalEditorSettings) return true;
  var completion = document.getElementById('externalEditorCompletion').checked;
  var diagnostics = document.getElementById('externalEditorDiagnostics').checked;
  if (!useCurrentExternalEditor && completion === externalEditorSettings.completion && diagnostics === externalEditorSettings.diagnostics) return true;
  try {
    var response = await fetch('/api/external-editors', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ useCurrent: useCurrentExternalEditor, completion: completion, diagnostics: diagnostics })
    });
    var result = await response.json();
    if (!response.ok) throw new Error(result.error);
    return true;
  } catch (error) {
    document.getElementById('settingsHint').textContent = '外部编辑器设置保存失败：' + error.message;
    return false;
  }
}

function openSettings() {
  externalEditorSettings = null;
  useCurrentExternalEditor = false;
  Object.keys(SETTINGS_SWITCHES).forEach(function (key) {
    document.getElementById(SETTINGS_SWITCHES[key]).checked = SETTINGS[key];
  });
  document.getElementById('setFontSize').value = String(SETTINGS.fontSize);
  document.getElementById('setTabSize').value = String(SETTINGS.tabSize);
  document.getElementById('setFormatBrace').value = SETTINGS.formatBrace;
  document.getElementById('setSidebarPosition').value = SETTINGS.sidebarPosition;
  document.getElementById('setPanelPosition').value = SETTINGS.panelPosition;
  document.getElementById('setTabOverflow').value = SETTINGS.tabOverflow;
  document.getElementById('settingsHint').textContent = '设置保存在本机';
  showSettingsPage(currentSettingsPage);
  document.getElementById('settingsModal').classList.remove('hidden');
  loadTimelineLimitSetting();
}

function closeSettingsDialog() {
  if (document.getElementById('settingsSave').disabled) return;
  document.getElementById('settingsModal').classList.add('hidden');
}

async function saveSettingsDialog() {
  var button = document.getElementById('settingsSave');
  var warning;
  button.disabled = true;
  try {
    var timelineSetting = await saveTimelineLimitSetting();
    if (timelineSetting === false) return;
    if (!await saveExternalEditorSettings()) return;
    warning = timelineSetting?.warning;
  } finally {
    button.disabled = false;
  }
  Object.keys(SETTINGS_SWITCHES).forEach(function (key) {
    SETTINGS[key] = document.getElementById(SETTINGS_SWITCHES[key]).checked;
  });
  SETTINGS.fontSize = Number(document.getElementById('setFontSize').value);
  SETTINGS.tabSize = Number(document.getElementById('setTabSize').value);
  SETTINGS.formatBrace = document.getElementById('setFormatBrace').value === 'next' ? 'next' : 'same';
  SETTINGS.sidebarPosition = document.getElementById('setSidebarPosition').value === 'right' ? 'right' : 'left';
  SETTINGS.panelPosition = document.getElementById('setPanelPosition').value === 'top' ? 'top' : 'bottom';
  var tabOverflow = document.getElementById('setTabOverflow').value;
  if (tabOverflow !== SETTINGS.tabOverflow) {
    collapseTabStrips();
    SETTINGS.tabOverflow = tabOverflow;
  }
  saveSettings();
  closeSettingsDialog();
  setStatus(warning || '设置已保存', warning ? 'err' : 'ok');
}

function bindSettingsUi() {
  var nav = document.querySelector('.settings-nav');
  nav.addEventListener('click', function (event) {
    var item = event.target.closest('[data-settings-page]');
    if (item) showSettingsPage(item.getAttribute('data-settings-page'));
  });
  document.getElementById('externalEditorUseCurrent').addEventListener('click', function () {
    if (!externalEditorSettings) return;
    useCurrentExternalEditor = true;
    this.disabled = true;
    document.getElementById('externalEditorInstallation').textContent = externalEditorSettings.currentRoot;
  });
  document.getElementById('externalEditorDetect').addEventListener('click', scanExternalEditors);
  document.getElementById('externalEditorCopyCodex').addEventListener('click', async function () {
    var status = document.getElementById('externalEditorCodexStatus');
    try {
      await navigator.clipboard.writeText(externalEditorSettings.codexConfig);
      status.textContent = '已复制。合并到 ~/.codex/config.toml 后重启 Codex。';
    } catch (error) {
      status.textContent = '无法复制配置，可在接入文档中查看。';
    }
  });
  document.getElementById('settingsClose').addEventListener('click', closeSettingsDialog);
  document.getElementById('settingsX').addEventListener('click', closeSettingsDialog);
  document.getElementById('settingsSave').addEventListener('click', saveSettingsDialog);
  document.addEventListener('keydown', function (event) {
    var modal = document.getElementById('settingsModal');
    if (event.key === 'Escape' && !modal.classList.contains('hidden')) closeSettingsDialog();
  });
}

loadSettings();
applySettings();
bindSettingsUi();
