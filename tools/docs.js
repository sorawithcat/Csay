(function () {
  'use strict';

  document.addEventListener('click', async function (event) {
    var button = event.target.closest('[data-copy-prompt]');
    if (!button) return;
    var code = button.parentElement.querySelector('code');
    try {
      await navigator.clipboard.writeText(code.textContent);
      button.textContent = '已复制';
    } catch {
      var range = document.createRange();
      range.selectNodeContents(code);
      var selection = window.getSelection();
      selection.removeAllRanges();
      selection.addRange(range);
      button.textContent = '已选中，请复制';
    }
  });

  var runningDemos = new Set();
  function cancelRunningDemos() {
    runningDemos.forEach(function (cancel) { cancel(); });
  }
  window.addEventListener('pagehide', cancelRunningDemos);

  function lineNumbers(n) {
    var s = '';
    for (var i = 1; i <= n; i++) s += (i > 1 ? '\n' : '') + i;
    return s;
  }

  function autoGrow(ta) {
    ta.style.height = 'auto';
    var h = ta.scrollHeight;
    ta.style.height = (h + 14) + 'px';
  }

  function setupDemo(demo) {
    if (demo.dataset.ready) return;
    demo.dataset.ready = '1';
    var ta = demo.querySelector('.code');
    var gutter = demo.querySelector('.gutter');
    var hl = demo.querySelector('.hl');
    var run = demo.querySelector('.run');
    var reset = demo.querySelector('.reset');
    var copy = demo.querySelector('.copy');
    var state = demo.querySelector('.runstate');
    var output = demo.querySelector('.output');
    var outputBody = demo.querySelector('.output-body');
    var inputForm = demo.querySelector('.output-input');
    var programInput = inputForm.querySelector('input');
    var activeRun = null;
    var original = ta.value;

    function sync() {
      hl.scrollTop = ta.scrollTop;
      hl.scrollLeft = ta.scrollLeft;
    }

    function paint() {
      hl.innerHTML = CsayHighlight.highlightCsay(ta.value);
      gutter.textContent = lineNumbers(ta.value.split('\n').length);
      autoGrow(ta);
      sync();
    }

    function setState(text) { state.textContent = text || ''; }

    function showOutput(text, bad) {
      output.hidden = false;
      output.className = 'output' + (bad ? ' bad' : '');
      outputBody.textContent = text;
    }

    function postRun(url, body) {
      return fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
        signal: activeRun.controller.signal
      }).then(function (response) {
        return response.json().then(function (data) {
          if (!response.ok) throw new Error(data.error || '运行请求失败。');
          return data;
        });
      });
    }

    function cancelRun() {
      if (!activeRun) return;
      activeRun.controller.abort();
      if (activeRun.session) {
        navigator.sendBeacon('/api/run/command', new Blob([JSON.stringify({ session: activeRun.session, action: 'stop' })],
          { type: 'application/json' }));
      }
      finishRun();
    }

    function finishRun() {
      activeRun = null;
      runningDemos.delete(cancelRun);
      inputForm.hidden = true;
      run.disabled = reset.disabled = false;
    }

    function renderRun(data, stopped) {
      var lines = [];
      for (var diagnostic of data.diags || []) {
        lines.push((diagnostic.severity === 'error' ? '错误' : '提示') + '：第 ' + diagnostic.line + ' 行，第 ' +
          diagnostic.col + ' 列 — ' + diagnostic.message);
      }
      if (data.output) lines.push(data.output);
      if (data.error) lines.push(data.error);
      showOutput(lines.length ? lines.join('\n') : (data.input ? '' : '（程序没有输出）'), !data.ok);
      if (data.input) {
        activeRun.session = data.session;
        activeRun.input = data.input;
        inputForm.hidden = false;
        programInput.value = '';
        programInput.focus();
        setState('程序等待输入');
        return;
      }
      finishRun();
      setState(stopped ? '已停止' : (data.ok ? '完成' : '失败'));
    }

    function failRun(error) {
      cancelRun();
      showOutput('运行失败：' + error.message, true);
      setState('失败');
    }

    function runDemo() {
      if (run.disabled) return;
      var session = activeRun = { controller: new AbortController() };
      runningDemos.add(cancelRun);
      run.disabled = reset.disabled = true;
      setState('编译运行中…');
      showOutput('正在编译并运行这段代码…', false);
      postRun('/api/run-snippet', { code: ta.value })
        .then(function (data) { if (activeRun === session) renderRun(data); })
        .catch(function (error) { if (activeRun === session) failRun(error); });
    }

    function runCommand(action) {
      if (!activeRun || inputForm.hidden) return;
      var session = activeRun;
      inputForm.hidden = true;
      postRun('/api/run/command', {
        session: activeRun.session, action: action, input: activeRun.input, text: programInput.value
      })
        .then(function (data) { if (activeRun === session) renderRun(data, action === 'stop'); })
        .catch(function (error) { if (activeRun === session) failRun(error); });
    }

    inputForm.addEventListener('submit', function (event) {
      event.preventDefault();
      runCommand('input');
    });
    inputForm.querySelector('.eof').addEventListener('click', function () { runCommand('eof'); });
    inputForm.querySelector('.stop').addEventListener('click', function () { runCommand('stop'); });

    function copyDemo() {
      var done = function () {
        var old = copy.textContent;
        copy.textContent = '✓';
        setTimeout(function () { copy.textContent = old; }, 1200);
      };
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(ta.value).then(done, function () {
          ta.select();
          document.execCommand('copy');
          done();
        });
      } else {
        ta.select();
        document.execCommand('copy');
        done();
      }
    }

    ta.addEventListener('input', paint);
    ta.addEventListener('scroll', sync);
    ta.addEventListener('keydown', function (e) {
      if (e.key === 'Tab') {
        e.preventDefault();
        var s = ta.selectionStart;
        var end = ta.selectionEnd;
        ta.value = ta.value.slice(0, s) + '    ' + ta.value.slice(end);
        ta.selectionStart = ta.selectionEnd = s + 4;
        paint();
      } else if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
        e.preventDefault();
        runDemo();
      }
    });

    run.addEventListener('click', runDemo);
    copy.addEventListener('click', copyDemo);
    reset.addEventListener('click', function () {
      ta.value = original;
      paint();
      output.hidden = true;
      outputBody.textContent = '';
      setState('');
    });

    paint();
  }

  function setupDemos(root) {
    var demos = root.querySelectorAll('.demo');
    for (var i = 0; i < demos.length; i++) setupDemo(demos[i]);
  }
  setupDemos(document);

  // 窄屏目录
  var menuBtn = document.getElementById('menu-btn');
  var mask = document.getElementById('side-mask');
  if (menuBtn) {
    menuBtn.addEventListener('click', function () {
      document.body.classList.toggle('side-open');
    });
  }
  if (mask) {
    mask.addEventListener('click', function () {
      document.body.classList.remove('side-open');
    });
  }
  var side = document.getElementById('sidebar');
  if (side) {
    side.addEventListener('click', function (e) {
      var t = e.target;
      while (t && t !== side && t.tagName !== 'A') t = t.parentNode;
      if (t && t.tagName === 'A') document.body.classList.remove('side-open');
    });
  }

  // 滚动时高亮当前小节
  var sections = [];
  var links = [];
  var ticking = false;

  function updateSectionSpy() {
    ticking = false;
    if (!sections.length) return;
    var active = null;
    var top = 100;
    for (var i = 0; i < sections.length; i++) {
      if (sections[i].getBoundingClientRect().top <= top) active = sections[i].id;
    }
    for (var k = 0; k < links.length; k++) {
      links[k].classList.toggle('on', links[k].getAttribute('data-sec') === active);
    }
  }

  function refreshSectionSpy() {
    sections = Array.prototype.slice.call(document.querySelectorAll('.doc-body h2[id]'));
    links = Array.prototype.slice.call(document.querySelectorAll('.side-sec'));
    updateSectionSpy();
  }

  window.addEventListener('scroll', function () {
    if (!ticking) {
      ticking = true;
      requestAnimationFrame(updateSectionSpy);
    }
  }, { passive: true });
  refreshSectionSpy();

  // 目录滚动：加载和切换章节时把当前项放在目录高度的 38.2% 附近
  var sidebar = document.getElementById('sidebar');
  var SIDEBAR_ANCHOR = 0.382;

  function scrollSidebarToItem(active, behavior) {
    if (!sidebar || !active) return;
    var box = sidebar.getBoundingClientRect();
    var rect = active.getBoundingClientRect();
    var target = sidebar.scrollTop + (rect.top - box.top) - box.height * SIDEBAR_ANCHOR + rect.height / 2;
    var max = sidebar.scrollHeight - sidebar.clientHeight;
    target = Math.max(0, Math.min(max, target));
    if (behavior === false) sidebar.scrollTop = target;
    else sidebar.scrollTo({ top: target, behavior: 'smooth' });
  }

  function scrollSidebarToCurrent(behavior) {
    if (!sidebar) return;
    scrollSidebarToItem(sidebar.querySelector('.side-sec.on') || sidebar.querySelector('.side-link.on'), behavior);
  }

  function sidebarSectionLink(id) {
    if (!sidebar) return null;
    var links = sidebar.querySelectorAll('.side-sec');
    for (var i = 0; i < links.length; i++) {
      if (links[i].getAttribute('data-sec') === id) return links[i];
    }
    return null;
  }

  if (sidebar) {
    requestAnimationFrame(function () {
      var hashId = location.hash ? decodeURIComponent(location.hash.slice(1)) : '';
      scrollSidebarToItem(sidebarSectionLink(hashId) || sidebar.querySelector('.side-sec.on') || sidebar.querySelector('.side-link.on'), false);
    });
  }

  // 章节链接不整页刷新：只替换正文和目录
  var docsNavigation = 0;
  var shownDocsPath = location.pathname;
  var docsNavigationRequest;
  function isDocsUrl(url) {
    return url.origin === location.origin && (url.pathname === '/docs' || url.pathname.indexOf('/docs/') === 0);
  }

  function updateChapterSidebar(nextSidebar) {
    var nextActive = nextSidebar.querySelector('.side-link.on');
    var previousActive = sidebar.querySelector('.side-link.on');
    if (nextActive && previousActive && sidebar.dataset.docsRevision === nextSidebar.dataset.docsRevision) {
      var activeHref = nextActive.getAttribute('href');
      var active = Array.from(sidebar.querySelectorAll('.side-link')).find(function (link) {
        return link.getAttribute('href') === activeHref;
      });
      if (active) {
        var previousSections = previousActive.nextElementSibling;
        if (previousSections?.classList.contains('side-sections')) previousSections.remove();
        previousActive.classList.remove('on');
        active.classList.add('on');
        var nextSections = nextActive.nextElementSibling;
        if (nextSections?.classList.contains('side-sections')) active.after(nextSections);
        return;
      }
    }
    var query = sidebar.querySelector('#doc-search')?.value || '';
    sidebar.replaceChildren(...nextSidebar.childNodes);
    sidebar.dataset.docsRevision = nextSidebar.dataset.docsRevision;
    sidebar.querySelector('#doc-search').value = query;
  }

  function navigateDocs(url, push) {
    var target = new URL(url, location.href);
    if (!isDocsUrl(target)) { location.href = target.href; return; }
    var navigation = ++docsNavigation;
    docsNavigationRequest?.abort();
    if (target.pathname === shownDocsPath && target.hash) {
      var id = decodeURIComponent(target.hash.slice(1));
      var same = document.getElementById(id);
      if (same) {
        same.scrollIntoView();
        if (push) history.pushState({}, '', target.pathname + target.search + target.hash);
        requestAnimationFrame(function () {
          updateSectionSpy();
          scrollSidebarToItem(sidebarSectionLink(id) || sidebar.querySelector('.side-sec.on') || sidebar.querySelector('.side-link.on'));
        });
      }
      return;
    }
    if (target.pathname === shownDocsPath && !target.hash) {
      window.scrollTo(0, 0);
      requestAnimationFrame(function () {
        updateSectionSpy();
        scrollSidebarToCurrent();
      });
      return;
    }

    var request = docsNavigationRequest = new AbortController();
    fetch(target.pathname + target.search, { credentials: 'same-origin', signal: request.signal })
      .then(function (r) {
        if (!r.ok) throw new Error('HTTP ' + r.status);
        return r.text();
      })
      .then(function (html) {
        if (navigation !== docsNavigation) return;
        var parsed = new DOMParser().parseFromString(html, 'text/html');
        var nextMain = parsed.querySelector('.doc-main');
        var currentMain = document.querySelector('.doc-main');
        if (!nextMain || !currentMain) throw new Error('页面结构不完整');
        cancelRunningDemos();
        currentMain.replaceChildren(...nextMain.childNodes);
        shownDocsPath = target.pathname;

        var nextSidebar = parsed.querySelector('#sidebar');
        if (nextSidebar && sidebar) updateChapterSidebar(nextSidebar);

        document.title = parsed.title || document.title;
        var nextTitle = parsed.querySelector('.top-title');
        var currentTitle = document.querySelector('.top-title');
        if (nextTitle && currentTitle) currentTitle.textContent = nextTitle.textContent;
        if (push) history.pushState({}, '', target.pathname + target.search + target.hash);
        if (target.hash) {
          var anchor = document.getElementById(decodeURIComponent(target.hash.slice(1)));
          if (anchor) anchor.scrollIntoView();
          else window.scrollTo(0, 0);
        } else {
          window.scrollTo(0, 0);
        }
        setupDemos(currentMain);
        refreshSectionSpy();
        filterSidebar();
        requestAnimationFrame(function () {
          var link = target.hash ? sidebarSectionLink(decodeURIComponent(target.hash.slice(1))) : null;
          if (link) scrollSidebarToItem(link);
          else scrollSidebarToCurrent();
        });
        document.body.classList.remove('side-open');
      })
      .catch(function () { if (navigation === docsNavigation) location.href = target.href; })
      .finally(function () { if (docsNavigationRequest === request) docsNavigationRequest = null; });
  }

  var searchRevision;
  var searchIndex;
  var searchRequest;
  function filterSidebar() {
    var input = document.getElementById('doc-search');
    if (!input) return;
    var q = input.value.trim().toLowerCase();
    var revision = sidebar.dataset.docsRevision;
    if (searchRevision !== revision) {
      searchRevision = revision;
      searchIndex = null;
      searchRequest = null;
    }
    if (q && !searchIndex && !searchRequest) {
      searchRequest = fetch('/docs-assets/search.json')
        .then(function (response) {
          if (!response.ok) throw new Error('HTTP ' + response.status);
          return response.json();
        }).then(function (entries) {
          if (searchRevision !== revision) return;
          searchIndex = new Map(entries);
          filterSidebar();
        }).catch(function () {}).finally(function () {
          if (searchRevision === revision) searchRequest = null;
        });
    }
    var links = document.querySelectorAll('.side-link');
    for (var i = 0; i < links.length; i++) {
      var link = links[i];
      var chapterText = (link.textContent || '').toLowerCase();
      var fullText = searchIndex?.get(link.getAttribute('href'));
      var chapterMatch = !q || chapterText.includes(q) || fullText?.includes(q);
      var sections = link.nextElementSibling;
      var hasSection = sections && sections.className === 'side-sections';
      var anySection = false;
      if (hasSection) {
        var secs = sections.querySelectorAll('.side-sec');
        for (var j = 0; j < secs.length; j++) {
          var sec = secs[j];
          var showSec = !q || chapterMatch || (sec.textContent || '').toLowerCase().indexOf(q) >= 0;
          sec.style.display = showSec ? '' : 'none';
          if (showSec) anySection = true;
        }
        sections.style.display = anySection ? '' : 'none';
      }
      link.style.display = chapterMatch || anySection ? '' : 'none';
    }
  }

  document.addEventListener('input', function (e) {
    if (e.target && e.target.id === 'doc-search') filterSidebar();
  });

  document.addEventListener('click', function (e) {
    var a = e.target;
    while (a && a.tagName !== 'A') a = a.parentNode;
    if (!a || !a.getAttribute) return;
    var href = a.getAttribute('href');
    if (!href || a.target === '_blank') return;
    if (e.button !== 0 || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return;
    var url = new URL(a.href, location.href);
    if (!isDocsUrl(url)) return;
    e.preventDefault();
    navigateDocs(url.href, true);
  });

  window.addEventListener('popstate', function () {
    navigateDocs(location.href, false);
  });
})();
