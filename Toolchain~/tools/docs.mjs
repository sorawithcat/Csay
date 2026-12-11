// Csay 文档页：把 docs/手册/ 下的 Markdown 渲染成带分类、编号和可编辑示例的文档。
// 只处理本站用到的 Markdown 子集，不引第三方依赖。

import { watch } from 'node:fs'
import { readFile, readdir, stat } from 'node:fs/promises'
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import csayHighlight from './editor/csay-highlight.cjs'

const { highlightCsay } = csayHighlight

const ROOT = fileURLToPath(new URL('..', import.meta.url))
const DOCS_DIR = join(ROOT, 'docs', '手册')
const EXAMPLES_DIR = join(ROOT, 'examples')
const CONTENTS_PATH = join(DOCS_DIR, '00-导读.md')
const REFERENCE_FILES = ['语言规范.md', 'EBNF与词法-v1.md', '未来计划.md']

export function docFenceInfo(line) {
  if (!line.startsWith('```')) return null
  const [language = '', ...title] = line.slice(3).trim().split(/\s+/)
  return { language: language.toLowerCase(), title: title.join(' ') }
}

const escapeHtml = (s) =>
  String(s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')

/** 标题转页面内锚点；中文直接保留，空格和标点折叠成 -。 */
function slugify(title) {
  return String(title)
    .replace(/<[^>]+>/g, '')
    .replace(/^\d+(?:\.\d+)*[.、]?\s*/, '')
    .replace(/[`*_]/g, '')
    .replace(/[^\p{L}\p{N}]+/gu, '-')
    .replace(/^-+|-+$/g, '')
    .toLowerCase() || 'section'
}

/** 行内语法：`代码`、**加粗**、[链接](地址) */
function inline(text, resolveHref) {
  const codes = []
  let s = String(text).replace(/`([^`]+)`/g, (_, code) => {
    codes.push(code)
    return '\u0000' + (codes.length - 1) + '\u0000'
  })
  s = escapeHtml(s)
  s = s.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
  s = s.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (_, label, href) => {
    const target = resolveHref ? resolveHref(href) : href
    return '<a href="' + target + '">' + label + '</a>'
  })
  s = s.replace(/\u0000(\d+)\u0000/g, (_, i) => {
    const code = codes[Number(i)]
    const escaped = escapeHtml(code)
    const highlighted = code.includes('{') && /["“＂]/.test(code) ? highlightCsay(code, true) : escaped
    const style = highlighted !== escaped ? ' class="cm-s-csay"' : ''
    return '<code' + style + '>' + highlighted + '</code>'
  })
  return s
}

function gutterNumbers(count) {
  const out = []
  for (let i = 1; i <= count; i++) out.push(String(i))
  return out.join('\n')
}

/** 可编辑演示：工具栏 + 行号 + 语法高亮层 + 文本框 */
function demoBlock(code, title, number) {
  const body = code.replace(/\n+$/, '')
  const lineCount = Math.max(1, body.split('\n').length)
  const label = title || '示例 ' + number
  return (
    '<div class="demo">' +
    '<div class="demo-head">' +
    '<span class="demo-title">' + escapeHtml(label) + '</span>' +
    '<span class="demo-badge">可编辑</span>' +
    '<span class="runstate"></span>' +
    '<div class="demo-tools">' +
    '<button class="tool copy" type="button" title="复制代码">⧉</button>' +
    '<button class="tool reset" type="button" title="重置代码">↺</button>' +
    '<button class="tool run" type="button" title="运行代码">▶ 运行</button>' +
    '</div></div>' +
    '<div class="editor">' +
    '<div class="gutter" aria-hidden="true">' + gutterNumbers(lineCount) + '</div>' +
    '<div class="codewrap">' +
    '<pre class="hl cm-s-csay" aria-hidden="true"></pre>' +
    '<textarea class="code" spellcheck="false" autocapitalize="off" autocomplete="off" wrap="off" rows="' + lineCount + '">' +
    escapeHtml(body) +
    '</textarea>' +
    '</div>' +
    '</div>' +
    '<div class="output" hidden><div class="output-head">输出</div><pre class="output-body"></pre>' +
    '<form class="output-input" hidden><input type="text" aria-label="程序输入" placeholder="程序输入" autocomplete="off">' +
    '<button type="submit" class="tool">发送</button><button type="button" class="tool eof">结束输入</button>' +
    '<button type="button" class="tool stop">停止</button></form></div>' +
    '</div>'
  )
}

function staticBlock(code, lang) {
  const body = code.replace(/\n+$/, '')
  const language = lang ? ' lang-' + escapeHtml(lang) : ''
  const style = lang === 'csay' ? ' cm-s-csay' : ''
  return '<pre class="code-static' + language + style + '"><code>' +
    (style ? highlightCsay(body) : escapeHtml(body)) + '</code></pre>'
}

function splitRow(row) {
  const text = row.trim().replace(/^\|/, '').replace(/\|$/, '')
  const cells = []
  let cur = ''
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]
    if (ch === '\\' && text[i + 1] === '|') {
      cur += '|'
      i++
    } else if (ch === '|') {
      cells.push(cur.trim())
      cur = ''
    } else {
      cur += ch
    }
  }
  cells.push(cur.trim())
  return cells
}

function sourceRange(start, end) {
  return ' data-md-start="' + start + '" data-md-end="' + end + '"'
}

function tableBlock(rows, resolveHref, firstLine) {
  const cells = rows.map(splitRow)
  let head = ''
  let body = cells
  let offset = 0
  const rowAttributes = (index) => firstLine === undefined ? '' : sourceRange(firstLine + index, firstLine + index + 1)
  if (cells.length >= 2 && cells[1].every((c) => /^:?-{2,}:?$/.test(c))) {
    head = '<thead><tr' + rowAttributes(0) + '>' + cells[0].map((c) => '<th>' + inline(c, resolveHref) + '</th>').join('') + '</tr></thead>'
    body = cells.slice(2)
    offset = 2
  }
  const bodyHtml = body.map((row, index) => '<tr' + rowAttributes(index + offset) + '>' +
    row.map((c) => '<td>' + inline(c, resolveHref) + '</td>').join('') + '</tr>').join('')
  return '<div class="table-wrap"><table>' + head + '<tbody>' + bodyHtml + '</tbody></table></div>'
}

function startsBlock(line, preview) {
  const heading = preview ? /^#{1,6}\s/ : /^#{2,4}\s/
  return /^```/.test(line) || heading.test(line) || (preview && /^\s*<!--/.test(line)) || /^\|/.test(line) ||
    /^>\s?/.test(line) || /^---+\s*$/.test(line) || /^(\s*)([-*]|\d+\.)\s+/.test(line)
}

/**
 * 简易 Markdown → HTML。
 * 标题自动编号（章.节），并收集侧栏用的二级标题。
 */
function renderMarkdown(source, chapterNo, resolveHref, numberHeadings = true, preview = false) {
  const lines = source.split(/\r\n?|\n/)
  const out = []
  const sections = []
  let demoNo = 0
  let h2No = 0
  let h3No = 0
  let i = 0
  const usedIds = new Map()
  const range = (start, end) => preview ? sourceRange(start, end) : ''

  const anchor = (id) => '<a class="anchor" href="#' + id + '" aria-label="本节链接">#</a>'
  const headingId = (title) => {
    const base = slugify(title)
    const n = (usedIds.get(base) ?? 0) + 1
    usedIds.set(base, n)
    return n === 1 ? base : base + '-' + n
  }

  while (i < lines.length) {
    const start = i
    const line = lines[i]
    if (!line.trim()) { i++; continue }

    if (preview && /^\s*<!--/.test(line)) {
      while (i < lines.length && !lines[i++].includes('-->')) {}
      continue
    }

    const fence = docFenceInfo(line)
    if (fence) {
      const { language: lang, title } = fence
      const code = []
      i++
      while (i < lines.length && !/^```/.test(lines[i])) {
        code.push(lines[i])
        i++
      }
      const codeEnd = i
      if (i < lines.length) i++
      const text = code.join('\n')
      if (preview) {
        const block = staticBlock(text, lang === 'csay-unity' || lang === 'csay-static' ? 'csay' : lang)
        out.push(block.replace(/^<pre/, '<pre' + range(start + 1, Math.max(start + 2, codeEnd))))
      } else if (lang === 'csay') {
        demoNo++
        out.push(demoBlock(text, title, demoNo))
      } else if (lang === 'csay-unity') {
        out.push('<div class="unity-note">Unity 专用示例：用 <code>--unity</code> 生成 C# 脚本，不能在浏览器编辑器里直接运行。</div>')
        out.push(staticBlock(text, 'csay'))
      } else if (lang === 'csay-static') {
        out.push(staticBlock(text, 'csay'))
      } else if (lang === 'prompt') {
        out.push('<div class="doc-prompt"><button class="tool" type="button" data-copy-prompt>复制提示词</button>' +
          staticBlock(text, 'prompt') + '</div>')
      } else {
        out.push(staticBlock(text, lang))
      }
      continue
    }

    const heading = line.match(preview ? /^(#{1,6})\s+(.*)$/ : /^(#{2,4})\s+(.*)$/)
    if (heading) {
      const level = heading[1].length
      const title = heading[2]
      const id = headingId(title)
      if (level === 2) {
        h2No++
        h3No = 0
        const num = numberHeadings ? chapterNo + '.' + h2No : ''
        sections.push({ id, num, title })
        out.push('<h2 id="' + id + '"' + range(start, start + 1) + '>' + (num ? '<span class="h-no">' + num + '</span>' : '') +
          inline(title, resolveHref) + anchor(id) + '</h2>')
      } else if (level === 3) {
        h3No++
        const num = numberHeadings ? chapterNo + '.' + (h2No || 1) + '.' + h3No : ''
        out.push('<h3 id="' + id + '"' + range(start, start + 1) + '>' + (num ? '<span class="h-no">' + num + '</span>' : '') +
          inline(title, resolveHref) + anchor(id) + '</h3>')
      } else {
        out.push('<h' + level + ' id="' + id + '"' + range(start, start + 1) + '>' + inline(title, resolveHref) + anchor(id) + '</h' + level + '>')
      }
      i++
      continue
    }

    if (/^\|/.test(line)) {
      const rows = []
      while (i < lines.length && /^\|/.test(lines[i])) {
        rows.push(lines[i])
        i++
      }
      out.push(tableBlock(rows, resolveHref, preview ? start : undefined))
      continue
    }

    if (/^>\s?/.test(line)) {
      const quote = []
      while (i < lines.length && /^>\s?/.test(lines[i])) {
        quote.push(lines[i].replace(/^>\s?/, ''))
        i++
      }
      out.push('<div class="note"' + range(start, i) + '>' + inline(quote.join(' '), resolveHref) + '</div>')
      continue
    }

    if (/^---+\s*$/.test(line)) {
      out.push('<hr' + range(start, start + 1) + '>')
      i++
      continue
    }

    const listMatch = line.match(/^(\s*)([-*]|\d+\.)\s+(.*)$/)
    if (listMatch) {
      const ordered = /\d/.test(listMatch[2])
      const items = []
      while (i < lines.length) {
        const m = lines[i].match(/^(\s*)([-*]|\d+\.)\s+(.*)$/)
        if (!m) break
        items.push(m[3])
        i++
      }
      const tag = ordered ? 'ol' : 'ul'
      out.push('<' + tag + ' class="doc-list">' +
        items.map((item, index) => '<li' + range(start + index, start + index + 1) + '>' + inline(item, resolveHref) + '</li>').join('') +
        '</' + tag + '>')
      continue
    }

    const para = []
    while (i < lines.length && lines[i].trim() && !startsBlock(lines[i], preview)) {
      para.push(lines[i].trim())
      i++
    }
    out.push('<p' + range(start, i) + '>' + inline(para.join(preview ? ' ' : ''), resolveHref) + '</p>')
  }

  return { html: out.join('\n'), sections }
}

export function renderMarkdownPreview(source, file) {
  const resolveHref = (escaped) => {
    // inline() 已转义行内内容，先还原链接地址，再按 HTML 属性重新转义。
    const href = escaped.replace(/&(amp|lt|gt|quot);/g, (_, key) => ({ amp: '&', lt: '<', gt: '>', quot: '"' })[key])
    if (href.startsWith('#')) return escapeHtml(href)
    if (/^(https?:\/\/|mailto:)/i.test(href)) return escapeHtml(href)
    if (/^[a-z][\w+.-]*:/i.test(href) || href.startsWith('//')) return '#'

    const hashAt = href.indexOf('#')
    const fragment = hashAt < 0 ? '' : href.slice(hashAt)
    const encodedPath = hashAt < 0 ? href : href.slice(0, hashAt)
    let path
    try { path = decodeURIComponent(encodedPath) } catch { return '#' }
    const query = new URLSearchParams({ [/[\\/]$/.test(path) ? 'workspace' : 'file']: resolve(dirname(file), path) })
    return escapeHtml('/?' + query + fragment)
  }
  return renderMarkdown(source, '', resolveHref, false, true).html
}

function parseDoc(raw, path, groupFallback, kind) {
  const groupMatch = raw.match(/^<!--\s*(?:分类|分组)[:：]\s*(.*?)\s*-->/m)
  const titleMatch = raw.match(/^#\s+(.+)$/m)
  const body = raw
    .replace(/^<!--\s*(?:分类|分组)[:：].*?-->\s*/, '')
    .replace(/^#\s+.*$/m, '')
    .replace(/^\s*\n/, '')
  const file = path.split(/[\\/]/).pop()
  const id = kind === 'tutorial' ? file.replace(/^\d+(?:\.\d+)?[-_]/, '') : file
  return {
    id: path === CONTENTS_PATH ? '目录' : id.replace(/\.md$/, ''),
    file,
    path,
    title: (titleMatch ? titleMatch[1] : file).trim(),
    group: (groupMatch ? groupMatch[1] : groupFallback).trim(),
    kind,
    body,
  }
}

function orderChapters(docs) {
  const contents = docs.find((doc) => doc.path === CONTENTS_PATH)
  const ordered = new Map()
  if (contents) {
    const byPath = new Map(docs.map((doc) => [doc.path, doc]))
    let group = contents.body.match(/^##\s+(.+)$/m)?.[1].trim() ?? contents.group
    ordered.set(contents.path, { ...contents, group })
    for (const line of contents.body.split(/\r?\n/)) {
      const heading = line.match(/^##\s+(.+)$/)
      if (heading) group = heading[1].trim()
      const link = line.match(/^-\s+\[[^\]]+\]\(([^#)\s]+\.md)\)/)
      if (!link) continue
      let path
      try { path = resolve(DOCS_DIR, decodeURIComponent(link[1])) }
      catch { continue }
      const chapter = byPath.get(path)
      if (chapter && !ordered.has(path)) ordered.set(path, { ...chapter, group })
    }
  }

  const categories = ['概述', '语言', '类型', '标准库', '工具', '参考', '示例', '更新日志']
  const rank = (doc) => {
    const index = categories.indexOf(doc.group)
    return index < 0 ? categories.length : index
  }
  const unlisted = docs.filter((doc) => !ordered.has(doc.path))
  unlisted.sort((a, b) => rank(a) - rank(b) || a.file.localeCompare(b.file, 'zh'))
  return [...ordered.values(), ...unlisted]
}

let docsSnapshot
let lastDocsScan = 0
let docsChanged = true
let docsWatcher
let docsScan
function loadChapters() {
  if (docsScan) return docsScan
  const now = Date.now()
  if (docsSnapshot && !docsChanged && now - lastDocsScan < (docsWatcher ? 30_000 : 1000)) return docsSnapshot
  if (!docsWatcher) {
    try {
      docsWatcher = watch(join(ROOT, 'docs'), { recursive: true, persistent: false }, () => { docsChanged = true })
      docsWatcher.on('error', () => {
        docsWatcher.close()
        docsWatcher = undefined
        docsChanged = true
      })
    } catch {
      // 文件系统不支持通知时，沿用定时复查。
    }
  }
  docsChanged = false
  docsScan = scanChapters(now).catch((error) => {
    docsChanged = true
    throw error
  }).finally(() => { docsScan = undefined })
  return docsScan
}

async function scanChapters(now) {
  let paths
  try {
    paths = (await readdir(DOCS_DIR, { recursive: true, withFileTypes: true }))
      .filter((entry) => entry.isFile() && entry.name.endsWith('.md'))
      .map((entry) => join(entry.parentPath, entry.name))
  } catch (error) {
    if (error.code !== 'ENOENT') throw error
    paths = []
  }
  const files = paths.map((path) => ({ path, group: '其他', kind: path === CONTENTS_PATH ? 'reference' : 'tutorial' }))
  for (const file of REFERENCE_FILES) {
    files.push({ path: join(ROOT, 'docs', file), group: '参考', kind: 'reference' })
  }
  const docs = []
  for (let offset = 0; offset < files.length; offset += 16) {
    const batch = await Promise.all(files.slice(offset, offset + 16).map(async ({ path, group, kind }) => {
      try {
        const metadata = await stat(path)
        if (!metadata.isFile()) return
        const sourceStamp = `${metadata.mtimeMs}:${metadata.ctimeMs}:${metadata.size}`
        const previous = docsSnapshot?.byPath.get(path)
        if (previous?.sourceStamp === sourceStamp) return previous
        return { ...parseDoc(await readFile(path, 'utf8'), path, group, kind), sourceStamp }
      } catch (error) {
        if (error.code !== 'ENOENT') throw error
      }
    }))
    for (const doc of batch) if (doc) docs.push(doc)
  }
  const stamp = JSON.stringify(docs.map(({ path, sourceStamp }) => [path, sourceStamp]))
  if (docsSnapshot?.stamp !== stamp) {
    const chapters = orderChapters(docs)
    let tutorialNumber = 0
    for (const chapter of chapters) {
      chapter.number = chapter.kind === 'tutorial' ? String(++tutorialNumber) : ''
      chapter.rendered = undefined
      chapter.page = undefined
    }
    docsSnapshot = { stamp, revision: now, chapters, byPath: new Map(docs.map((doc) => [doc.path, doc])) }
  }
  lastDocsScan = now
  return docsSnapshot
}

function renderChapter(chapter, byPath) {
  const directory = dirname(chapter.path)
  const resolveHref = (href) => {
    if (/^(https?:|mailto:|#|\/)/.test(href)) return href
    const [rawPath, hash] = href.split('#')
    let path
    try { path = resolve(directory, decodeURIComponent(rawPath)) }
    catch { return href }
    const target = byPath.get(path)
    if (target) return chapterHref(target) + (hash ? '#' + hash : '')
    const example = relative(EXAMPLES_DIR, path)
    if (!isAbsolute(example) && !example.startsWith('..' + sep) && /\.(?:csay|cs|csayproj|json|log)$/i.test(example)) {
      return '/?' + new URLSearchParams({ file: path })
    }
    return href
  }
  return renderMarkdown(chapter.body, chapter.number, resolveHref, chapter.kind === 'tutorial')
}

export async function docsSearchIndex() {
  const snapshot = await loadChapters()
  return snapshot.searchIndex ??= JSON.stringify(snapshot.chapters.map((chapter) =>
    [chapterHref(chapter), (chapter.title + ' ' + chapter.body).toLowerCase()]))
}

function chapterHref(chapter) {
  return '/docs/' + encodeURIComponent(chapter.id)
}

function sectionLink(section) {
  return '<a class="side-sec" data-sec="' + section.id + '" href="#' + section.id + '">' +
    (section.num ? '<span class="sec-no">' + section.num + '</span>' : '') + escapeHtml(section.title) + '</a>'
}

export async function renderDocsPage(chapterId) {
  const { chapters, byPath, revision } = await loadChapters()
  if (!chapters.length) {
    return '<!doctype html><meta charset="utf-8"><title>Csay 文档</title>' +
      '<body style="font-family:sans-serif;padding:40px"><h1>文档还没有内容</h1>' +
      '<p>请在 <code>docs/手册/</code> 下添加 Markdown 文件。</p></body>'
  }

  let index = 0
  if (chapterId) {
    index = chapters.findIndex((c) => c.id === chapterId)
    if (index < 0) return null
  }
  const chapter = chapters[index]
  if (chapter.page) return chapter.page
  const rendered = chapter.rendered ??= renderChapter(chapter, byPath)
  const prev = index > 0 ? chapters[index - 1] : null
  const next = index < chapters.length - 1 ? chapters[index + 1] : null
  const docLabel = (c) => c.number ? c.number + '. ' + c.title : c.title

  const side = chapters.map((c, i) => {
    let html = '<a class="side-link' + (i === index ? ' on' : '') + '" href="' + chapterHref(c) + '">' +
      (c.number ? '<span class="side-no">' + c.number + '.</span>' : '') + escapeHtml(c.title) + '</a>'
    if (i === index && c.path !== CONTENTS_PATH && rendered.sections.length) {
      html += '<div class="side-sections">' + rendered.sections.map(sectionLink).join('') + '</div>'
    }
    return html
  }).reduce((acc, html, i) => {
    const prevGroup = i > 0 ? chapters[i - 1].group : null
    if (chapters[i].group !== prevGroup) {
      acc += '<div class="side-group">' + escapeHtml(chapters[i].group) + '</div>'
    }
    return acc + html
  }, '')

  const pager = '<nav class="pager">' +
    (prev
      ? '<a class="prev" href="' + chapterHref(prev) + '"><span class="dir">← 上一页</span>' +
        escapeHtml(docLabel(prev)) + '</a>'
      : '<span class="empty"></span>') +
    (next
      ? '<a class="next" href="' + chapterHref(next) + '"><span class="dir">下一页 →</span>' +
        escapeHtml(docLabel(next)) + '</a>'
      : '<span class="empty"></span>') +
    '</nav>'

  return chapter.page = '<!doctype html>\n<html lang="zh-CN">\n<head>\n<meta charset="utf-8">\n' +
    '<meta name="viewport" content="width=device-width, initial-scale=1">\n' +
    '<title>' + escapeHtml(docLabel(chapter)) + ' - Csay 文档</title>\n' +
    '<link rel="stylesheet" href="/docs-assets/docs.css">\n</head>\n<body>\n' +
    '<header class="topbar">' +
    '<button class="menu-btn" id="menu-btn" type="button" aria-label="打开目录">☰</button>' +
    '<a class="brand" href="/docs">Csay<span>文档</span></a>' +
    '<div class="top-title">' + escapeHtml(docLabel(chapter)) + '</div>' +
    '<nav class="topnav"><a href="/" target="_blank" rel="noopener">编辑器</a></nav>' +
    '</header>' +
    '<div class="layout">' +
    '<aside class="sidebar" id="sidebar" data-docs-revision="' + revision + '"><div class="side-title">文档目录</div>' +
    '<div class="side-search"><input id="doc-search" type="search" placeholder="搜索页面或小节…" autocomplete="off"></div>' + side + '</aside>' +
    '<div class="side-mask" id="side-mask"></div>' +
    '<main class="doc-main">' +
    '<div class="doc-crumb">Csay 文档 <span>/</span> ' + escapeHtml(chapter.group) + '</div>' +
    '<h1>' + (chapter.number ? '<span class="h1-no">' + chapter.number + '.</span>' : '') + escapeHtml(chapter.title) + '</h1>' +
    '<div class="doc-body">' + rendered.html + '</div>' +
    pager +
    '</main>' +
    '</div>' +
    '<script src="/editor/lexical-rules.cjs"></script>\n' +
    '<script src="/editor/csay-highlight.cjs"></script>\n' +
    '<script src="/docs-assets/docs.js"></script>\n' +
    '</body>\n</html>'
}
