// Markdown 标签使用文档页的渲染器，源码视图仍使用原来的文本编辑区。
function isMarkdownTab(t) {
  return !!(t && t.preview === 'text' && /\.md$/i.test(t.path));
}

function markdownModeKey(t) {
  return 'csay.editor.markdownMode:' + editorPathKey(t.path);
}

function readMarkdownMode(t, placement) {
  try {
    var mode = localStorage.getItem(markdownModeKey(t));
    if (mode === 'source' || mode === 'preview') return mode;
  } catch (error) {}
  return placement && placement.markdownMode === 'source' ? 'source' : 'preview';
}

function focusEditorView(editor) {
  var image = editor.state.imageView;
  var view = editor.state.markdownView;
  if (image && !image.root.hidden) image.root.focus({ preventScroll: true });
  else if (view && !view.article.hidden) view.article.focus({ preventScroll: true });
  else editor.focus();
}

function setMarkdownMode(editor, t, mode, fragment) {
  var view = editor.state.markdownView;
  if (fragment) {
    t.markdownSync = null;
    if (view) view.alignment = null;
  } else if (view && view.tab === t && mode !== t.markdownMode) {
    t.markdownSync = captureMarkdownPosition(editor, t, view);
  }
  t.markdownMode = mode;
  if (fragment) t.markdownFragment = fragment;
  showMarkdownView(editor, t);
}

function markdownScrollInfo(editor, view, preview) {
  if (!preview) return editor.getScrollInfo();
  var article = view.article;
  return { top: article.scrollTop, height: article.scrollHeight, clientHeight: article.clientHeight };
}

function captureMarkdownPosition(editor, t, view) {
  var preview = !view.article.hidden;
  if (preview && view.rendered !== t) return t.markdownSync;
  var info = markdownScrollInfo(editor, view, preview);
  var previous = view.alignment;
  if (previous && previous.tab === t && previous.preview === preview && Math.abs(info.top - previous.top) < 1) {
    return previous.position;
  }
  if (info.top < 1) return { edge: 'top' };
  if (info.height - info.clientHeight - info.top < 1) return { edge: 'bottom' };

  if (!preview) {
    var line = editor.lineAtHeight(info.top, 'local');
    var start = editor.heightAtLine(line, 'local');
    var end = editor.heightAtLine(line + 1, 'local');
    return { line: line + Math.max(0, Math.min(0.999, (info.top - start) / Math.max(1, end - start))) };
  }

  var viewTop = view.article.getBoundingClientRect().top;
  for (var block of view.article.querySelectorAll('[data-md-start]')) {
    var rect = block.getBoundingClientRect();
    if (rect.bottom <= viewTop) continue;
    var first = Number(block.dataset.mdStart);
    var fraction = Math.max(0, (viewTop - rect.top) / rect.height);
    return { line: first + (Number(block.dataset.mdEnd) - first) * fraction };
  }
  return { edge: 'bottom' };
}

function restoreMarkdownAlignment(editor, t, view, preview) {
  var position = t.markdownSync;
  if (!position) return false;
  t.markdownSync = null;
  var info = markdownScrollInfo(editor, view, preview);
  var top = position.edge === 'bottom' ? info.height : 0;
  if (!position.edge && preview) {
    top = info.height;
    var viewTop = view.article.getBoundingClientRect().top;
    for (var block of view.article.querySelectorAll('[data-md-start]')) {
      var end = Number(block.dataset.mdEnd);
      if (position.line >= end) continue;
      var start = Number(block.dataset.mdStart);
      var rect = block.getBoundingClientRect();
      var fraction = Math.max(0, (position.line - start) / (end - start));
      top = info.top + rect.top - viewTop + rect.height * fraction;
      break;
    }
  } else if (!position.edge) {
    var line = Math.min(editor.lastLine(), Math.floor(position.line));
    var lineTop = editor.heightAtLine(line, 'local');
    var lineHeight = editor.heightAtLine(line + 1, 'local') - lineTop;
    top = lineTop + lineHeight * Math.min(1, position.line - line);
  }
  if (preview) view.article.scrollTop = top;
  else editor.scrollTo(null, top);
  view.alignment = { tab: t, preview: preview, top: markdownScrollInfo(editor, view, preview).top, position: position };
  return true;
}

function rememberMarkdownPreviewScroll(editor) {
  var view = editor.state.markdownView;
  if (view && view.tab && view.rendered === view.tab && !view.article.hidden) {
    view.tab.markdownPreviewTop = view.article.scrollTop;
  }
}

function markdownRender(t, text) {
  if (t.markdownRender && t.markdownRender.path === t.path && t.markdownRender.text === text) {
    return t.markdownRender.promise;
  }
  var cached = { path: t.path, text: text };
  cached.promise = fetch('/api/markdown-preview', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ file: cached.path, text: cached.text })
  }).then(async function (response) {
    var data = await response.json();
    if (!response.ok) throw new Error(data.error || '无法渲染 Markdown。');
    return data.html;
  }).catch(function (error) {
    if (t.markdownRender === cached) t.markdownRender = null;
    throw error;
  });
  t.markdownRender = cached;
  return cached.promise;
}

function scrollMarkdownTo(article, hash) {
  if (!hash || hash === '#') return;
  var id;
  try { id = decodeURIComponent(hash.slice(1)); } catch (e) { return; }
  var heading = article.querySelector('[id="' + CSS.escape(id) + '"]');
  if (heading) article.scrollTop += heading.getBoundingClientRect().top - article.getBoundingClientRect().top - 12;
}

function bindMarkdownView(editor) {
  var wrapper = editor.getWrapperElement();
  var toolbar = document.createElement('div');
  toolbar.className = 'markdown-toolbar';
  toolbar.setAttribute('role', 'group');
  toolbar.setAttribute('aria-label', 'Markdown 显示模式');
  var article = document.createElement('article');
  article.className = 'markdown-preview';
  article.tabIndex = 0;
  article.setAttribute('aria-label', 'Markdown 预览');
  var view = { toolbar: toolbar, article: article, buttons: {}, revision: 0 };

  [['source', '源码'], ['preview', '预览']].forEach(function (option) {
    var button = document.createElement('button');
    button.type = 'button';
    button.textContent = option[1];
    button.addEventListener('click', function () {
      var t = view.tab;
      t.markdownPreference = option[0];
      try { localStorage.setItem(markdownModeKey(t), t.markdownPreference); } catch (error) {}
      setMarkdownMode(editor, t, t.markdownPreference);
      focusEditorView(editor);
      saveSession();
    });
    toolbar.appendChild(button);
    view.buttons[option[0]] = button;
  });
  function focusTab() {
    if (view.tab && editor.state.csayTab === view.tab && current() !== view.tab) {
      activate(TABS.indexOf(view.tab), false);
    }
  }
  toolbar.addEventListener('focusin', focusTab);
  article.addEventListener('focusin', focusTab);
  for (var element of [toolbar, article]) {
    element.addEventListener('keydown', function (event) {
      if (!event.ctrlKey || event.key.toLowerCase() !== 's') return;
      event.preventDefault();
      if (event.shiftKey) saveChangedTabs();
      else if (view.tab.floating) saveTab(view.tab);
      else doSave(false);
    });
  }
  article.addEventListener('click', async function (event) {
    var link = event.target.closest('a[href]');
    if (!link) return;
    var href = link.getAttribute('href');
    event.preventDefault();
    if (href.startsWith('#')) {
      view.alignment = null;
      scrollMarkdownTo(article, href);
      return;
    }
    if (/^(https?:\/\/|mailto:)/i.test(href)) {
      window.open(href, '_blank', 'noopener,noreferrer');
      return;
    }
    var url = new URL(href, location.origin);
    if (url.origin !== location.origin || url.pathname !== '/') return;
    var folder = url.searchParams.get('workspace');
    if (folder) { loadTree(folder); return; }
    var file = url.searchParams.get('file');
    if (!file || !await openPath(file)) return;
    var target = TABS.find(function (tab) { return editorPathKey(tab.path) === editorPathKey(file); });
    if (isMarkdownTab(target) && url.hash) {
      var targetEditor = target.floatEditor || (target.dock === 'panel' ? panelEditor : mainEditor);
      setMarkdownMode(targetEditor, target, 'preview', url.hash);
      focusEditorView(targetEditor);
    }
  });

  wrapper.parentElement.insertBefore(toolbar, wrapper);
  wrapper.parentElement.appendChild(article);
  editor.state.markdownView = view;
  return view;
}

function showMarkdownView(editor, t) {
  var markdown = isMarkdownTab(t);
  var view = editor.state.markdownView;
  if (!view && !markdown) return;
  if (!view) view = bindMarkdownView(editor);
  var wrapper = editor.getWrapperElement();
  var preview = markdown && t.markdownMode === 'preview';
  var wasPreview = !view.article.hidden && !!view.tab;
  var previousTab = view.tab;
  rememberMarkdownPreviewScroll(editor);
  if (previousTab !== t) view.alignment = null;
  view.tab = markdown ? t : null;
  view.toolbar.hidden = !markdown;
  view.article.hidden = !preview;
  wrapper.hidden = preview;
  wrapper.parentElement.classList.toggle('markdown-file', markdown);
  view.buttons.source.setAttribute('aria-pressed', String(!preview));
  view.buttons.preview.setAttribute('aria-pressed', String(preview));
  var revision = ++view.revision;
  if (!preview) {
    if (wasPreview) editor.refresh();
    if (markdown) restoreMarkdownAlignment(editor, t, view, false);
    return;
  }
  function restorePreviewScroll() {
    if (t.markdownFragment) {
      scrollMarkdownTo(view.article, t.markdownFragment);
      t.markdownFragment = '';
      return;
    }
    if (restoreMarkdownAlignment(editor, t, view, true)) return;
    view.article.scrollTop = t.markdownPreviewTop || 0;
  }
  var text = t.truncated ? t.savedContent : t.doc.getValue();
  if (view.rendered === t && view.renderedPath === t.path && view.renderedText === text) {
    restorePreviewScroll();
    return;
  }
  view.rendered = null;
  view.article.textContent = '正在渲染 Markdown…';
  markdownRender(t, text).then(function (html) {
    if (revision !== view.revision) return;
    view.article.innerHTML = html || '<p>此文档为空。</p>';
    view.rendered = t;
    view.renderedPath = t.path;
    view.renderedText = text;
    restorePreviewScroll();
  }).catch(function (error) {
    if (revision === view.revision) view.article.textContent = error.message;
  });
}
