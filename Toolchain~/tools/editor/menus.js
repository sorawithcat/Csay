// Csay 编辑器：menus.js
function menuItem(label, action, danger, key) { return { label: label, action: action, danger: danger, key: key || '' }; }
function menuSep() { return { sep: true }; }
function hideMenu() { ctxmenu.classList.add('hidden'); }
function showMenu(x, y, items) {
  ctxmenu.innerHTML = '';
  for (var i = 0; i < items.length; i++) {
    (function (item) {
      if (item.sep) {
        var sep = document.createElement('div');
        sep.className = 'sep';
        ctxmenu.appendChild(sep);
      } else {
        var b = document.createElement('button');
        var label = document.createElement('span');
        label.textContent = item.label;
        b.appendChild(label);
        if (item.key) {
          var key = document.createElement('span');
          key.className = 'key';
          key.textContent = item.key;
          b.appendChild(key);
        }
        if (item.danger) b.classList.add('danger');
        b.addEventListener('click', function () { hideMenu(); item.action(); });
        ctxmenu.appendChild(b);
      }
    })(items[i]);
  }
  ctxmenu.classList.remove('hidden');
  var r = ctxmenu.getBoundingClientRect();
  ctxmenu.style.left = Math.max(4, Math.min(x, window.innerWidth - r.width - 8)) + 'px';
  ctxmenu.style.top = Math.max(4, Math.min(y, window.innerHeight - r.height - 8)) + 'px';
  ctxmenu.tabIndex = -1;
  ctxmenu.focus({ preventScroll: true });
}
ctxmenu.addEventListener('keydown', function (e) {
  var buttons = Array.prototype.slice.call(ctxmenu.querySelectorAll('button'));
  if (!buttons.length) return;
  var at = buttons.indexOf(document.activeElement);
  if (e.key === 'ArrowDown') { e.preventDefault(); buttons[(at + 1 + buttons.length) % buttons.length].focus(); }
  else if (e.key === 'ArrowUp') { e.preventDefault(); buttons[(at - 1 + buttons.length) % buttons.length].focus(); }
  else if (e.key === 'Enter' && at >= 0) { e.preventDefault(); buttons[at].click(); }
  else if (e.key === 'Escape') { e.preventDefault(); hideMenu(); cm.focus(); }
});
function nodeMenu(node) {
  var items = [];
  var projectFile = /\.csayproj$/i.test(node.name);
  var sourceFile = !node.dir && /\.csay$/i.test(node.name);
  var unity = currentUnityProject();
  if (node.dir) {
    items.push(menuItem('新建文件', function () { newFile(node.path); }));
    items.push(menuItem('新建文件夹', function () { newFolder(node.path); }));
    items.push(menuItem('打开此文件夹', function () { loadTree(node.path); }));
  } else if (projectFile) {
    items.push(menuItem('编辑项目设置', function () { editProject(node.path); }));
    if (!unity) items.push(menuItem('打包项目', function () { packageProject(node.path); }));
  } else {
    items.push(menuItem('打开', function () { openPath(node.path); }));
    if (sourceFile && !unity) {
      items.push(menuItem('运行', function () { openPath(node.path).then(doRun); }, false, 'Ctrl+Enter'));
      items.push(menuItem('设为项目入口', function () { setProjectEntry(node.path); }));
    }
  }
  items.push(menuSep());
  if (!node.dir) items.push(menuItem('新建同级文件', function () {
    newFile(parentPath(node.path), sourceFile ? undefined : '新文件.txt');
  }));
  items.push(menuItem('重命名', function () { renameNode(node); }));
  items.push(menuItem('删除', function () { deleteNode(node); }, true));
  items.push(menuSep());
  items.push(menuItem('复制路径', function () { copyPath(node); }));
  items.push(menuItem('在资源管理器中显示', function () { revealNode(node); }));
  return items;
}
function blankMenu() {
  var items = [
    menuItem('新建文件', function () { newFile(TREE_ROOT); }),
    menuItem('新建文件夹', function () { newFolder(TREE_ROOT); }),
    menuItem('打开文件', openFileDialog),
    menuItem('打开文件夹', openFolder),
    menuSep(),
    menuItem('项目设置', editProject)
  ];
  if (!currentUnityProject()) items.push(menuItem('打包项目', packageProject));
  items.push(menuSep(), menuItem('刷新', function () { if (TREE_ROOT) loadTree(TREE_ROOT); }));
  return items;
}
function tabMenu(t) {
  var items = [
    menuItem(t.pinned ? '取消固定' : '固定标签', function () {
      t.pinned = !t.pinned;
      renderTabs();
      revealDockItem(t);
      saveSession();
    }),
    menuItem('关闭', function () { closeTab(TABS.indexOf(t)); }),
    menuItem('关闭其他', function () { closeOtherTabs(t); }),
    menuSep(),
    menuItem('复制路径', function () { copyPath({ path: t.path }); })
  ];
  if (listRecoverableEditorDrafts(t).length) items.push(menuItem('未保存的草稿', function () { openEditorDrafts(t); }));
  return items;
}

function askText(title, label, value) {
  if (modalResolve) return Promise.resolve(null);
  return new Promise(function (resolve) {
    modalResolve = resolve;
    modalInputMode = true;
    modalTitle.textContent = title;
    modalMsg.textContent = label || '';
    modalInput.value = value || '';
    modalInput.style.display = 'block';
    modal.classList.remove('hidden');
    setTimeout(function () { modalInput.focus(); modalInput.select(); }, 0);
  });
}
function askConfirm(title, message) {
  if (modalResolve) return Promise.resolve(false);
  return new Promise(function (resolve) {
    modalResolve = resolve;
    modalInputMode = false;
    modalTitle.textContent = title;
    modalMsg.textContent = message || '';
    modalInput.style.display = 'none';
    modal.classList.remove('hidden');
    setTimeout(function () { modalOk.focus(); }, 0);
  });
}
var modalOk = document.getElementById('modalOk');
var modalDiscard = document.getElementById('modalDiscard');
var modalSaveAll = document.getElementById('modalSaveAll');
var modalDiscardAll = document.getElementById('modalDiscardAll');
var modalDeleteOptions = document.getElementById('modalDeleteOptions');
var modalPermanentDelete = document.getElementById('modalPermanentDelete');
function askCloseTabs(title, message, remaining) {
  if (modalResolve) return Promise.resolve(false);
  var answer = askConfirm(title, message);
  modalOk.textContent = '保存并关闭';
  modalDiscard.hidden = false;
  modalSaveAll.hidden = modalDiscardAll.hidden = remaining < 2;
  return answer;
}
function updateDeleteButton() {
  modalOk.textContent = modalPermanentDelete.checked ? '彻底删除' : '移到回收站';
}
function askDelete(message) {
  if (modalResolve) return Promise.resolve(false);
  var answer = askConfirm('删除', message);
  modalPermanentDelete.checked = SETTINGS.permanentDeleteByDefault;
  modalDeleteOptions.hidden = false;
  updateDeleteButton();
  return answer;
}
function finishModal(choice) {
  var resolve = modalResolve;
  modalResolve = null;
  modal.classList.add('hidden');
  modalDiscard.hidden = true;
  modalSaveAll.hidden = modalDiscardAll.hidden = true;
  modalDeleteOptions.hidden = true;
  modalOk.textContent = '确定';
  if (!resolve) return;
  if (!choice) { resolve(modalInputMode ? null : false); return; }
  resolve(modalInputMode ? modalInput.value : choice);
}
document.getElementById('modalCancel').addEventListener('click', function () { finishModal(false); });
modalDiscard.addEventListener('click', function () { finishModal('discard'); });
modalSaveAll.addEventListener('click', function () { finishModal('saveAll'); });
modalDiscardAll.addEventListener('click', function () { finishModal('discardAll'); });
modalPermanentDelete.addEventListener('change', updateDeleteButton);
modalOk.addEventListener('click', function () {
  if (!modalDeleteOptions.hidden) finishModal({ permanent: modalPermanentDelete.checked });
  else finishModal(modalDiscard.hidden ? true : 'save');
});
modalInput.addEventListener('keydown', function (e) {
  if (e.key === 'Enter') { e.preventDefault(); finishModal(true); }
  if (e.key === 'Escape') { e.preventDefault(); finishModal(false); }
});
modal.addEventListener('keydown', function (e) {
  if (e.key === 'Escape') { e.preventDefault(); finishModal(false); }
  if (e.key !== 'Tab') return;
  var controls = Array.from(modal.querySelectorAll('input, button')).filter(function (control) {
    return !control.disabled && control.getClientRects().length > 0;
  });
  if (!controls.length) return;
  var boundary = e.shiftKey ? controls[0] : controls[controls.length - 1];
  if (document.activeElement === boundary) {
    e.preventDefault();
    (e.shiftKey ? controls[controls.length - 1] : controls[0]).focus();
  }
});
