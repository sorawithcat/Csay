// 正式版更新入口与启动检查。
(function () {
  var cacheKey = 'csay.editor.release';
  var checkInterval = 24 * 60 * 60 * 1000;
  var notice = document.getElementById('editorReleaseNotice');
  var version = document.getElementById('editorReleaseVersion');
  var status = document.getElementById('editorReleaseStatus');
  var notes = document.getElementById('editorReleaseNotes');
  var actions = document.getElementById('editorReleaseActions');
  var check = document.getElementById('checkEditorRelease');
  var install = document.getElementById('installEditorRelease');
  var backupOption = document.getElementById('editorReleaseBackupOption');
  var backup = document.getElementById('editorReleaseBackup');
  var release = null;
  var updating = false;

  async function requestUpdate(query, body) {
    var response = await fetch('/api/editor-update' + query, body ? {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body)
    } : undefined);
    var data = await response.json();
    if (!response.ok) throw new Error(data.error || '更新请求失败。');
    return data;
  }

  function renderRelease(latest) {
    release = latest;
    status.textContent = latest ? '可更新到 ' + latest.version : '当前已是最新版本。';
    notes.hidden = notice.hidden = install.hidden = backupOption.hidden = !latest;
    if (latest) {
      notes.href = latest.notes;
      notice.textContent = '可更新到 ' + latest.version;
    }
  }

  async function checkForUpdate() {
    if (check.disabled || updating) return;
    check.disabled = install.disabled = true;
    status.textContent = '正在检查更新…';
    try {
      var data = await requestUpdate('?check');
      renderRelease(data.latest);
      try {
        localStorage.setItem(cacheKey, JSON.stringify({ version: data.version, latest: data.latest, checked: Date.now() }));
      } catch (error) {}
    } catch (error) {
      status.textContent = '检查更新失败：' + error.message;
    } finally {
      check.disabled = install.disabled = false;
    }
  }

  async function updateCsay() {
    if (!release || updating) return;
    closeSettingsDialog();
    if (editorUpdateBlocked() || editorRun) {
      setStatus('请先完成当前操作，再安装更新。');
      return;
    }
    var target = release.version;
    var keepBackup = backup.checked;
    updating = true;
    check.disabled = install.disabled = true;
    try {
      if (hasUnsavedChanges()) {
        releaseUpdateSession = captureEditorSession();
        var result = await closeTabsInOrder(TABS.slice(), '安装 Csay ' + target);
        if (result !== 'closed' || hasUnsavedChanges()) {
          restoreSession(releaseUpdateSession);
          releaseUpdateSession = null;
          return;
        }
      }
      setStatus('正在下载并安装 Csay ' + target + '…');
      status.textContent = '正在下载并安装…';
      await requestUpdate('', { version: target, backup: keepBackup });
      renderRelease(null);
      setStatus('Csay ' + target + ' 已安装，正在重新打开编辑器…', 'ok');
      status.textContent = '已安装，正在重新打开编辑器…';
    } catch (error) {
      if (releaseUpdateSession) {
        restoreSession(releaseUpdateSession);
        releaseUpdateSession = null;
      }
      status.textContent = '更新失败：' + error.message;
      setStatus(status.textContent, 'err');
    } finally {
      updating = false;
      check.disabled = install.disabled = false;
    }
  }

  check.addEventListener('click', checkForUpdate);
  install.addEventListener('click', updateCsay);
  notice.addEventListener('click', function () {
    openSettings();
    showSettingsPage('general');
  });

  requestUpdate('').then(function (info) {
    version.textContent = 'Csay ' + info.version;
    actions.hidden = document.getElementById('editorReleaseCheckOption').hidden = !info.supported;
    if (!info.supported) {
      status.textContent = '在线更新适用于 Windows 安装版。';
      return;
    }
    var previous;
    try { previous = JSON.parse(localStorage.getItem(cacheKey)); } catch (error) {}
    if (previous?.version === info.version && Date.now() - previous.checked < checkInterval) {
      renderRelease(previous.latest);
    } else {
      status.textContent = '可手动检查新版本。';
      if (SETTINGS.checkUpdates) void checkForUpdate();
    }
  }).catch(function (error) { status.textContent = '无法读取当前版本：' + error.message; });
})();
