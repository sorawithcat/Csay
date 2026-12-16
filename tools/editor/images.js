function defaultImageTransform() {
  return { angle: 0, flipX: false, flipY: false, fit: true };
}

function imageSize(view) {
  var rotated = view.tab.imageTransform.angle % 180 !== 0;
  return rotated
    ? { width: view.image.naturalHeight, height: view.image.naturalWidth }
    : { width: view.image.naturalWidth, height: view.image.naturalHeight };
}

function layoutEditorImage(view) {
  if (!view.tab || !view.image.naturalWidth || view.frame.hidden) return;
  var transform = view.tab.imageTransform;
  var size = imageSize(view);
  var scale = transform.fit
    ? Math.min(1, Math.max(1, view.stage.clientWidth - 32) / size.width,
      Math.max(1, view.stage.clientHeight - 32) / size.height)
    : 1;
  view.frame.style.width = size.width * scale + 'px';
  view.frame.style.height = size.height * scale + 'px';
  view.image.style.width = view.image.naturalWidth * scale + 'px';
  view.image.style.height = view.image.naturalHeight * scale + 'px';
  view.image.style.transform = 'translate(-50%, -50%) rotate(' + transform.angle + 'deg) scale(' +
    (transform.flipX ? -1 : 1) + ', ' + (transform.flipY ? -1 : 1) + ')';
  view.zoom.textContent = Math.round(scale * 100) + '%';
  view.zoom.setAttribute('aria-pressed', String(transform.fit));
  view.zoom.title = transform.fit ? '显示原始大小' : '适应窗口';
  view.zoom.setAttribute('aria-label', view.zoom.title);
}

function exportEditorImage(t) {
  var editor = t.floatEditor || (t.dock === 'panel' ? panelEditor : mainEditor);
  var view = editor.state.imageView;
  if (!view || view.tab !== t || view.frame.hidden) return false;
  var transform = t.imageTransform;
  var size = imageSize(view);
  var canvas = document.createElement('canvas');
  canvas.width = size.width;
  canvas.height = size.height;
  try {
    var context = canvas.getContext('2d');
    context.translate(size.width / 2, size.height / 2);
    context.rotate(transform.angle * Math.PI / 180);
    context.scale(transform.flipX ? -1 : 1, transform.flipY ? -1 : 1);
    context.drawImage(view.image, -view.image.naturalWidth / 2, -view.image.naturalHeight / 2);
    canvas.toBlob(function (blob) {
      if (!blob) { setStatus('无法生成 PNG 副本。', 'err'); return; }
      var url = URL.createObjectURL(blob);
      var link = document.createElement('a');
      link.href = url;
      link.download = baseName(t.path).replace(/\.[^.]+$/, '') + '-编辑.png';
      link.click();
      setTimeout(function () { URL.revokeObjectURL(url); }, 30000);
    }, 'image/png');
    return true;
  } catch (error) {
    setStatus('无法生成 PNG 副本：' + error.message, 'err');
    return false;
  }
}

function bindEditorImageView(editor) {
  var root = document.createElement('div');
  root.className = 'image-view';
  root.tabIndex = 0;
  root.setAttribute('aria-label', '图片预览');
  var toolbar = document.createElement('div');
  toolbar.className = 'image-toolbar';
  toolbar.setAttribute('role', 'group');
  toolbar.setAttribute('aria-label', '图片工具');
  var stage = document.createElement('div');
  stage.className = 'image-stage';
  var surface = document.createElement('div');
  surface.className = 'image-surface';
  var frame = document.createElement('div');
  frame.className = 'image-frame';
  frame.hidden = true;
  var image = document.createElement('img');
  image.draggable = false;
  var message = document.createElement('span');
  message.className = 'image-message';
  frame.appendChild(image);
  surface.append(frame, message);
  stage.appendChild(surface);
  root.append(toolbar, stage);
  editor.getWrapperElement().parentElement.appendChild(root);
  var view = { root: root, stage: stage, frame: frame, image: image, message: message, buttons: [] };
  editor.state.imageView = view;

  function addButton(label, action) {
    var button = document.createElement('button');
    button.type = 'button';
    button.textContent = label;
    button.addEventListener('click', function () {
      action(view.tab.imageTransform);
      layoutEditorImage(view);
    });
    toolbar.appendChild(button);
    view.buttons.push(button);
    return button;
  }
  view.zoom = addButton('100%', function (transform) { transform.fit = !transform.fit; });
  addButton('左转', function (transform) { transform.angle = (transform.angle + 270) % 360; });
  addButton('右转', function (transform) { transform.angle = (transform.angle + 90) % 360; });
  addButton('水平翻转', function (transform) {
    if (transform.angle % 180) transform.flipY = !transform.flipY;
    else transform.flipX = !transform.flipX;
  });
  addButton('垂直翻转', function (transform) {
    if (transform.angle % 180) transform.flipX = !transform.flipX;
    else transform.flipY = !transform.flipY;
  });
  addButton('重置', function () { view.tab.imageTransform = defaultImageTransform(); });
  addButton('另存 PNG', function () { exportEditorImage(view.tab); });

  image.addEventListener('load', function () {
    if (view.tab && image.naturalWidth) setEditorImageState(view, '');
  });
  image.addEventListener('error', function () {
    if (view.tab) setEditorImageState(view, '此图片不可打开。');
  });
  new ResizeObserver(function () { layoutEditorImage(view); }).observe(stage);
  root.addEventListener('focusin', function () {
    if (view.tab && editor.state.csayTab === view.tab && current() !== view.tab) {
      activate(TABS.indexOf(view.tab), false);
    }
  });
  root.addEventListener('keydown', function (event) {
    if (event.ctrlKey && event.key.toLowerCase() === 's') {
      event.preventDefault();
      if (event.shiftKey) saveChangedTabs();
      else exportEditorImage(view.tab);
    }
  });
  return view;
}

function setEditorImageState(view, message) {
  view.frame.hidden = !!message;
  view.message.hidden = !message;
  view.message.textContent = message;
  view.buttons.forEach(function (button) { button.disabled = !!message; });
  layoutEditorImage(view);
}

function showImageView(editor, t) {
  var imageTab = t && t.preview === 'image' ? t : null;
  var view = editor.state.imageView;
  if (!view && !imageTab) return;
  if (!view) view = bindEditorImageView(editor);
  var wrapper = editor.getWrapperElement();
  wrapper.classList.toggle('image-source-hidden', !!imageTab);
  wrapper.parentElement.classList.toggle('image-file', !!imageTab);
  view.root.hidden = !imageTab;
  if (view.tab === imageTab && view.path === imageTab?.path && view.stamp === imageTab?.imageStamp) return;
  view.tab = imageTab;
  view.path = imageTab?.path;
  view.stamp = imageTab?.imageStamp;
  if (!imageTab) {
    view.image.removeAttribute('src');
    return;
  }
  imageTab.imageTransform ||= defaultImageTransform();
  setEditorImageState(view, '正在加载图片…');
  view.stage.scrollTo(0, 0);
  view.image.alt = imageTab.name;
  view.image.src = '/api/image?' + new URLSearchParams({ file: imageTab.path, v: view.stamp || '' });
}
