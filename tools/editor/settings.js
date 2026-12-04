// Csay 编辑器：界面设置保存在浏览器本地。
var SETTINGS_KEY = 'csay.editor.settings';
var SETTINGS = {
  autoFormat: false, restoreTabs: true, permanentDeleteByDefault: false, autoSuggest: true, tabCompletion: true, autoClose: true, hover: true,
  lineNumbers: true, lineWrapping: false, fontSize: 14, tabSize: 4,
  formatBrace: 'same', formatBlankLines: false, sidebarPosition: 'left', panelPosition: 'bottom', tabOverflow: 'wrap'
};
var SETTINGS_SWITCHES = {
  autoFormat: 'setAutoFormat',
  restoreTabs: 'setRestoreTabs',
  permanentDeleteByDefault: 'setPermanentDelete',
  autoSuggest: 'setAutoSuggest',
  tabCompletion: 'setTabCompletion',
  autoClose: 'setAutoClose',
  hover: 'setHover',
  lineNumbers: 'setLineNumbers',
  lineWrapping: 'setLineWrapping',
  formatBlankLines: 'setFormatBlankLines'
};
var SETTINGS_TRAILS = {
  general: [{ label: '设置', page: 'general' }, { label: '常规' }],
  editing: [{ label: '设置', page: 'general' }, { label: '编辑' }],
  completion: [{ label: '设置', page: 'general' }, { label: '编辑', page: 'editing' }, { label: '自动补全' }],
  appearance: [{ label: '设置', page: 'general' }, { label: '外观' }]
};
var currentSettingsPage = 'general';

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
  });
}

function applySettings() {
  document.body.dataset.tabOverflow = SETTINGS.tabOverflow;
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

function renderSettingsBreadcrumb(page) {
  var trail = SETTINGS_TRAILS[page] || SETTINGS_TRAILS.general;
  var nav = document.getElementById('settingsBreadcrumb');
  nav.textContent = '';
  for (var i = 0; i < trail.length; i++) {
    if (i > 0) {
      var sep = document.createElement('span');
      sep.className = 'sep';
      sep.textContent = '/';
      nav.appendChild(sep);
    }
    var item = trail[i];
    if (item.page) {
      var button = document.createElement('button');
      button.type = 'button';
      button.textContent = item.label;
      button.setAttribute('data-settings-page', item.page);
      nav.appendChild(button);
    } else {
      var current = document.createElement('span');
      current.className = 'current';
      current.textContent = item.label;
      nav.appendChild(current);
    }
  }
}

function showSettingsPage(page) {
  if (!SETTINGS_TRAILS[page]) page = 'general';
  currentSettingsPage = page;
  var pages = document.querySelectorAll('[data-settings-panel]');
  for (var i = 0; i < pages.length; i++) {
    pages[i].classList.toggle('active', pages[i].getAttribute('data-settings-panel') === page);
  }
  var items = document.querySelectorAll('.settings-nav-item');
  for (var n = 0; n < items.length; n++) {
    items[n].classList.toggle('active', items[n].getAttribute('data-settings-page') === page);
  }
  renderSettingsBreadcrumb(page);
  var body = document.querySelector('.settings-body');
  if (body) body.scrollTop = 0;
}

function openSettings() {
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
  var breadcrumb = document.getElementById('settingsBreadcrumb');
  breadcrumb.addEventListener('click', function (event) {
    var item = event.target.closest('[data-settings-page]');
    if (item) showSettingsPage(item.getAttribute('data-settings-page'));
  });
  var links = document.querySelectorAll('[data-settings-goto]');
  for (var i = 0; i < links.length; i++) {
    links[i].addEventListener('click', function () {
      showSettingsPage(this.getAttribute('data-settings-goto'));
    });
    links[i].addEventListener('keydown', function (event) {
      if (event.key === 'Enter' || event.key === ' ') {
        event.preventDefault();
        showSettingsPage(this.getAttribute('data-settings-goto'));
      }
    });
  }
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
