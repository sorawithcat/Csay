// Csay 编辑器：补全菜单
var editorHintWords = new Set(HINT_WORDS);
var createEditorNameMatcher;
var createEditorListMatcher;
var EditorMemberRankCache;
var editorHanCandidates;
var editorDottedNameAt;
var editorPinyinPrefix;
var editorHintAssets = document.currentScript?.dataset;
import(editorHintAssets?.pinyin || '/editor/pinyin.js').then(function (module) {
  editorPinyinPrefix = module.pinyinPrefix;
}).catch(function (error) { console.error('拼音补全加载失败', error); });
import(editorHintAssets?.nameMatch || '/editor/name-match.js').then(function (module) {
  createEditorNameMatcher = module.createNameMatcher;
  createEditorListMatcher = module.createListMatcher;
  EditorMemberRankCache = module.MemberRankCache;
  editorHanCandidates = module.hanCandidates;
  editorDottedNameAt = module.dottedNameAt;
}).catch(function () {});

function baseTypeName(t) {
  if (!t) return '';
  if (t.slice(-2) === '[]') return '数组';
  if (t.indexOf('<') >= 0) return t.slice(0, t.indexOf('<'));
  return t;
}

function concreteType(t, generic) {
  if (!t || !generic) return t;
  return String(t).replace(/元素/g, generic);
}

function splitGenericArgs(text) {
  var out = [], depth = 0, start = 0;
  for (var i = 0; i < text.length; i++) {
    var ch = text.charAt(i);
    if (ch === '<') depth++;
    else if (ch === '>') depth--;
    else if (ch === ',' && depth === 0) {
      out.push(text.slice(start, i).trim());
      start = i + 1;
    }
  }
  out.push(text.slice(start).trim());
  return out;
}

function genericArgsOf(typeName) {
  var start = String(typeName || '').indexOf('<');
  if (start < 0) return [];
  var depth = 0, end = -1;
  for (var i = start; i < typeName.length; i++) {
    var ch = typeName.charAt(i);
    if (ch === '<') depth++;
    else if (ch === '>' && --depth === 0) { end = i; break; }
  }
  if (end < 0) return [];
  return splitGenericArgs(typeName.slice(start + 1, end)).filter(Boolean);
}

function substituteTypeParams(text, params, args) {
  if (!text || !params || params.length === 0) return text;
  var map = Object.create(null);
  for (var i = 0; i < params.length; i++) if (args[i]) map[params[i]] = args[i];
  return String(text).replace(/[A-Za-z_\p{Script=Han}][\w\p{Script=Han}]*/gu, function (word) {
    return map[word] || word;
  });
}

function addHint(out, seen, word, kind, params, ret, desc, type) {
  if (!word || seen[word]) return;
  seen[word] = true;
  out.push({ word, kind, params, ret, desc, type });
}

function addCallableHint(out, seen, word, kind, entry, substitute) {
  if (!entry) return;
  var count = entry.overloads?.length;
  var desc = count > 1 ? count + ' 个重载' : entry.doc;
  addHint(out, seen, word, kind, substitute ? substitute(entry.params) : entry.params,
    substitute ? substitute(entry.ret) : entry.ret, desc);
}

function callableHint({ word, kind }) {
  return kind === 'method' || kind === 'function' || (kind === 'word' && HINT_DETAIL[word] !== undefined);
}

function makeHint({ word, kind, params, ret, desc, type }, match, isCall) {
  var detail = kind === 'method' ? HINT_METHOD_DETAIL[word] : HINT_DETAIL[word];
  if (params === undefined) params = detail;
  var signature = '';
  if (isCall) signature = '(' + (params || '') + ')';
  if (ret) signature += ' : ' + ret;
  var label = word + signature;
  var text = isCall ? word + '()' : word;
  var description = desc || HINT_DESC[word] || '';
  return {
    match: match,
    text: text,
    name: word,
    label: label,
    signature: signature,
    detail: description || (type ? '类型 ' + type : ''),
    desc: description,
    typeName: type || '',
    kind: kind || 'word',
    className: 'hint-' + (kind || 'word'),
    call: isCall,
    render: renderHint,
    hint: completeCall
  };
}

function addTypeHints(out, seen, typeName) {
  var base = baseTypeName(typeName);
  var meta = TYPE_MEMBERS[base];
  if (!meta) return false;
  var args = genericArgsOf(typeName);
  var i;
  for (i = 0; i < meta.fields.length; i++) {
    var f = meta.fields[i];
    var ft = concreteGenericType(f.type, args);
    addHint(out, seen, f.name, 'field', '', ft, f.desc, ft);
  }
  for (i = 0; i < meta.methods.length; i++) {
    var m = meta.methods[i];
    var ret = concreteGenericType(m.ret, args);
    addHint(out, seen, m.name, 'method', m.params, ret, m.desc, typeName);
  }
  return true;
}

function addUnityTypeHints(out, seen, typeName) {
  if (typeof UNITY_TYPE_MEMBERS === 'undefined') return false;
  var list = UNITY_TYPE_MEMBERS[typeName];
  if (!list) return false;
  for (var i = 0; i < list.length; i++) {
    var m = list[i];
    addHint(out, seen, m.name, 'method', m.params, m.ret, '', typeName);
  }
  return true;
}

function addUnityStructTypeHints(out, seen) {
  if (typeof UNITY_STRUCT_NAMES === 'undefined') return;
  for (var i = 0; i < UNITY_STRUCT_NAMES.length; i++) addHint(out, seen, UNITY_STRUCT_NAMES[i], 'type');
}

function completeCall(editor, data, item) {
  hideHintTip();
  var from = item.from || data.from;
  var to = item.to || data.to;
  var existing = item.call && /^[ \t]*[（(]/.exec(editor.getLine(to.line).slice(to.ch));
  var suffix = item.kind === 'word' && Object.hasOwn(CsayLexical.logicWords, item.name) &&
    !/^\s/.test(editor.getLine(to.line).slice(to.ch)) ? ' ' : '';
  editor.replaceRange(existing ? item.name : item.text + suffix, from, to, 'complete');
  if (item.call) {
    editor.setCursor({ line: from.line, ch: from.ch + item.name.length + (existing ? existing[0].length : 1) });
    queueCallSignature(editor, '(');
  }
}

function renderHint(li, data, item) {
  li.textContent = '';
  var name = document.createElement('span');
  name.className = 'hint-name';
  name.textContent = item.text.replace(/\(\)$/, '');
  li.appendChild(name);
  if (item.signature) {
    var sig = document.createElement('span');
    sig.className = 'hint-sig';
    sig.textContent = item.signature;
    li.appendChild(sig);
  }
  if (item.detail) {
    var detail = document.createElement('span');
    detail.className = 'hint-desc';
    detail.textContent = item.detail;
    li.appendChild(detail);
  }
  li.addEventListener('mouseenter', function () { showHintTip(li, item); });
  li.addEventListener('mouseleave', hideHintTip);
}

var hintTipEl = null;
function ensureHintTip() {
  if (hintTipEl === null) {
    hintTipEl = document.createElement('div');
    hintTipEl.className = 'hint-tip';
    document.body.appendChild(hintTipEl);
  }
  return hintTipEl;
}

function hideHintTip() {
  cancelCodeHover();
  if (hintTipEl !== null) hintTipEl.style.display = 'none';
}

function hintTipLine(text, className) {
  var el = document.createElement('div');
  el.className = className;
  el.textContent = text;
  hintTipEl.appendChild(el);
}

function showHintTip(li, item) {
  cancelCodeHover();
  var tip = ensureHintTip();
  tip.textContent = '';
  hintTipLine(item.name + (item.signature || ''), 'hint-tip-title');
  if (item.desc) {
    var descLines = String(item.desc).split('\n');
    for (var di = 0; di < descLines.length; di++) hintTipLine(descLines[di], 'hint-tip-desc');
  }
  if (item.kind === 'field' && item.typeName) hintTipLine('类型：' + item.typeName, 'hint-tip-meta');
  if (!item.desc && item.kind === 'method') hintTipLine('方法', 'hint-tip-meta');
  if (!item.desc && item.kind === 'word') {
    if (HINT_TYPE_NAMES.indexOf(item.name) >= 0) hintTipLine('类型', 'hint-tip-meta');
    else if (HINT_DETAIL[item.name] !== undefined) hintTipLine('内建函数', 'hint-tip-meta');
    else hintTipLine('关键字', 'hint-tip-meta');
  }
  tip.style.display = 'block';
  var rect = li.getBoundingClientRect();
  var left = rect.left;
  if (left + tip.offsetWidth > window.innerWidth - 8) left = window.innerWidth - tip.offsetWidth - 8;
  if (left < 8) left = 8;
  var top = rect.top - tip.offsetHeight - 6;
  if (top < 8) top = rect.bottom + 6;
  tip.style.left = left + 'px';
  tip.style.top = top + 'px';
}

document.addEventListener('mousedown', hideHintTip, true);
document.addEventListener('keydown', hideHintTip, true);
window.addEventListener('scroll', hideHintTip, true);
window.addEventListener('resize', hideHintTip);

// 轻量类型感知：扫源文件里的 类/结构/接口 声明和局部变量声明。
// 只求给编辑器一个有用的候选集，不替代编译器的语义检查。

function addFunctionParams(out, decls, cursor) {
  for (var i = 0; i < decls.length; i++) {
    var d = decls[i];
    if (!(cursor > d.bodyOpen && cursor <= d.bodyClose)) continue;
    var pieces = splitParamsText(d.paramsText);
    for (var j = 0; j < pieces.length; j++) {
      var pm = /^(?:(引用|输出)\s+)?(.+?)\s+([A-Za-z_\p{Script=Han}][\w\p{Script=Han}]*)(?:\s*=[\s\S]*)?$/u.exec(pieces[j].trim());
      if (!pm || editorHintWords.has(pm[3])) continue;
      out[pm[3]] = pm[2].trim();
    }
  }
}

// 尚未收到此版本的诊断时，只扫描光标可见的声明。跳过其他函数和已经结束的块。
function pendingVariables(text, cursor, scan, out, capture) {
  var masked = scan.masked || editorSourceView(text).masked;
  var declarations = scanFunctionDecls(text, scan);
  var ends = editorBlockEnds(scan, masked);
  var re = /\{|([A-Za-z_\p{Script=Han}][\w\p{Script=Han}]*(?:<[^;=(){}]+>)?(?:\[\])*\??)[ \t]+([A-Za-z_\p{Script=Han}][\w\p{Script=Han}]*)[ \t]*(?=[=;,)\n]|$)/gu;
  var next = 0;
  while (re.lastIndex < cursor) {
    var m = re.exec(masked);
    if (!m || m.index >= cursor) break;
    while (next < declarations.length && declarations[next].closeParen < m.index) next++;
    var fn = declarations[next];
    if (fn && m.index >= fn.start && m.index <= fn.closeParen) {
      re.lastIndex = fn.bodyClose < cursor ? fn.bodyClose + 1 : fn.bodyOpen;
      next++;
      continue;
    }
    if (m[0] === '{') {
      if (capture && m.index === capture.open) capture.outer = Object.assign(Object.create(null), out);
      var close = ends.get(m.index);
      if (close < cursor) re.lastIndex = close + 1;
      continue;
    }
    var type = m[1], name = m[2];
    if (/^(若|否则|选择|情况|循环|遍历|在|只要|返回|等待|异步|打印|新|使用|捕获|区域|命名空间)$/.test(type) || editorHintWords.has(name)) continue;
    if (TYPE_MEMBERS[type] === TYPE_MEMBERS['异常'] && /捕获\s*\(\s*$/u.test(masked.slice(0, m.index))) {
      var catchOpen = masked.indexOf('{', re.lastIndex);
      if (catchOpen >= 0 && ends.get(catchOpen) < cursor) continue;
    } else if (CsayLexical.followsTypeTest(masked, m.index)) {
      var open = masked.indexOf('{', re.lastIndex);
      if (open < 0 || open >= cursor || ends.get(open) < cursor || !/^\)\s*$/.test(masked.slice(re.lastIndex, open))) continue;
    } else if (type === '是') continue;
    out[name] = type;
  }
  addFunctionParams(out, declarations, cursor);
}

function loopElementType(text, scan, loop, vars, localOnly) {
  if (loop.type && loop.type !== '条目') return loop.type;
  if (loop.range) return '整数';
  var masked = scan.masked || text;
  var end = loop.end;
  while (end > loop.from && /\s/.test(masked[end - 1])) end--;
  if (end === loop.from && /^\$?["“＂]/.test(text.slice(loop.from, loop.end))) return '文本';
  var source = vars[masked.slice(loop.from, end)];
  if (source) {
    if (source === '文本') return '文本';
    if (source.endsWith('[]')) return source.slice(0, -2);
    if (['列表', '集合', '队列', '栈'].includes(baseTypeName(source))) return genericArgsOf(source)[0] || '';
  }
  // 调用和成员链可能需要当前块以外的声明。
  if (localOnly) return;
  if (masked[loop.from] === '[' && masked[end - 1] === ']') {
    var parts = splitParamsText(masked.slice(loop.from + 1, end - 1));
    var offset = loop.from + 1, element;
    for (var part of parts) {
      offset += part.length;
      var value = text.slice(offset - part.length, offset).trim();
      var current = detectReceiverType(text, value, loop.from, vars) || receiverAt(text, offset, loop.from, vars)?.typeName;
      if (!current || element && current !== element) return '';
      element = current;
      offset++;
    }
    return element || '';
  }
  var info = receiverAt(text, end, loop.from, vars);
  if (info?.base === '文本') return '文本';
  if (info?.base === '数组') return info.typeName.slice(0, -2);
  if (info && ['列表', '集合', '队列', '栈'].includes(info.base)) return genericArgsOf(info.typeName)[0] || '';
  return loop.type || '';
}

function pendingLoops(text, cursor, scan, vars, localOnly) {
  for (var [start, loop] of editorLoopHeaders(scan)) {
    if (start > cursor) break;
    if (cursor > loop.stop) continue;
    var type = loopElementType(text, scan, loop, vars, localOnly);
    if (type === undefined) return false;
    vars[loop.name] = type;
  }
  return true;
}

function scanVariables(text, cursor, capture) {
  var scan = sourceScans(text);
  var out = Object.assign(Object.create(null), scan.globalTypes);
  if (!scan.checkedVariables) {
    pendingVariables(text, cursor, scan, out, capture);
    pendingLoops(text, cursor, scan, out);
    return out;
  }
  scan.checkedVariables.visible(cursor, function (start, end, name, type) {
    if (cursor === end && !/[\w\p{Script=Han}]$/u.test(text.slice(Math.max(0, cursor - 2), cursor))) return;
    if (!type || type === '条目') {
      var loop = editorLoopHeaders(scan).get(start);
      if (loop?.name === name) type = loopElementType(text, scan, loop, out);
    }
    out[name] = type;
  });
  return out;
}

function completionPosition(editor, allowCallHead) {
  var cur = editor.getCursor();
  var token = editor.getTokenAt(cur);
  if (token && /comment|string/.test(token.type || '')) return null;
  var line = editor.getLine(cur.line);
  var beforeCursor = line.slice(0, cur.ch);
  var callHead = allowCallHead && /[（(]$/.test(beforeCursor);
  var namePrefix = callHead ? beforeCursor.slice(0, -1).trimEnd() : beforeCursor;
  var word = /[\w\p{Script=Han}]+$/u.exec(namePrefix)?.[0] || '';
  if (callHead && !word) return null;
  var suffix = callHead ? '' : /^[\w\p{Script=Han}]+/u.exec(line.slice(cur.ch))?.[0] || '';
  var start = namePrefix.length - word.length;
  var dot = start > 0 && /[.．]/.test(line.charAt(start - 1));
  var before = line.slice(0, start);
  if (/(?:^|[^\w\p{Script=Han}])引\s*$/u.test(before)) return null;
  var afterNew = /(?:^|[^\w\p{Script=Han}])新\s*$/u.test(before);
  return { cur: cur, line: line, start: start, end: namePrefix.length + suffix.length,
    word: word, dot: dot, afterNew: afterNew, afterTest: CsayLexical.followsTypeTest(before), callHead: callHead };
}

function addVariableHints(pool, seen, vars, ownerMembers) {
  for (var v in vars) {
    if (Object.hasOwn(vars, v)) {
      var fieldType = ownerMembers && ownerMembers._fields ? ownerMembers._fields[v] : '';
      addHint(pool, seen, v, fieldType ? 'field' : 'variable', '', fieldType || vars[v], '', fieldType || '');
    }
  }
  // 类内补全：把当前类及基类里尚未出现在局部变量中的字段和方法也列出来。
  if (ownerMembers) {
    for (var of = 0; of < ownerMembers.length; of++) {
      var fieldName = ownerMembers[of];
      var fieldType = ownerMembers._fields[fieldName];
      if (fieldType && !seen[fieldName]) {
        addHint(pool, seen, fieldName, 'field', '', fieldType, ownerMembers._docs[fieldName] || '', fieldType);
      }
    }
  }
}

// 参数表、依赖、外围源码都未变时，仅在当前块重新推导局部变量。
// 花括号必须配对，注释或原始字符串吞掉块末尾、出现嵌套声明时回到全文件扫描。
function refreshBodyHints(body, raw, offset, size, cursor) {
  var end = raw.length - body.suffix.length;
  if (offset <= body.open || offset + size > end || !raw.startsWith(body.prefix) || !raw.endsWith(body.suffix)) return;
  var view = editorSourceView(raw.slice(body.open, end + 1));
  var scan = { masked: view.masked, text: view.text };
  if (editorBlockEnds(scan, view.masked).get(0) !== view.masked.length - 1 ||
      /(?:类|结构|接口|枚举)\s/.test(view.masked) || scanFunctionDecls(view.text, scan).length) return;
  var vars = Object.assign(Object.create(null), body.outer);
  pendingVariables(view.text, cursor - body.open, scan, vars);
  Object.assign(vars, body.params);
  if (!pendingLoops(view.text, cursor - body.open, scan, vars, true)) return;
  var pool = body.globals.slice();
  addVariableHints(pool, Object.create(body.seen), vars, body.members);
  return pool;
}

function csayHint(editor, position) {
  var context = position || completionPosition(editor);
  if (!context) return null;
  var { cur, line, start, end, word, dot, afterNew, callHead } = context;
  var tab = editor.state.csayTab;
  var sourceContext = tab?.sourceContext;
  var cursorOffset = editor.indexFromPos(cur);
  // 实参或赋值表达式中连续输入同一个名称时，可见的声明不变。只保留最近一次候选来源。
  var previous = editor.state.csayHintCache;
  var doc = editor.getDoc();
  var checked = tab?.checkedVariables && doc.isClean(tab.checkedVariables.generation);
  var offset = cursorOffset - (cur.ch - start);
  var size = end - start;
  var unity = !!tab?.unitySource && typeof UNITY_FUNCTIONS !== 'undefined';
  var sameContext = !checked && previous?.doc === doc && previous.sourceContext === sourceContext && previous.unity === unity;
  // 已解析接收者时，成员名之外的源码完全相同才复用。当前版本的语义结果仍优先。
  var memberQuery = dot && !checked && !callHead && !/[.．]/u.test(line.charAt(end));
  var split = editorDottedNameAt?.(line, callHead ? end : cur.ch);
  var canScanBody = !checked && !dot && !split && !callHead && !afterNew && !context.afterTest && word;
  var canReuse = memberQuery || canScanBody &&
    /[(（,，=＝][ \t]*$/.test(line.slice(0, start)) && /^[ \t]*(?:[,，;；)）]|$)/.test(line.slice(end));
  if (sameContext && (memberQuery ? previous.member : canScanBody && !previous.member) &&
      (previous.body || previous.prefix.length === offset)) {
    var current = editor.getValue();
    if (canReuse && previous.prefix.length === offset && current.length === offset + size + previous.suffix.length &&
        current.startsWith(previous.prefix) && current.endsWith(previous.suffix)) {
      if (previous.member && previous.candidates.length >= 64 && !previous.ordered) {
        previous.ordered = previous.candidates.slice().sort(compareHintKinds);
        previous.byName = new Map(previous.candidates.map(item => [item.word, item]));
      }
      if (previous.ordered && EditorMemberRankCache && editorPinyinPrefix && size === word.length && word.length <= 64) {
        // 菜单选择和替换区间属于本次输入。只缓存已排好序、带签名的候选。
        var ranks = previous.ranks ??= new EditorMemberRankCache();
        var key = (afterNew ? 'new:' : 'member:') + word;
        var list = ranks.get(key);
        if (!list) {
          var entries = rankCsayHints(previous.ordered, context, start, end, word, false, true, previous.byName);
          list = csayHintItems(entries, false);
          ranks.set(key, list);
        }
        return csayHintMenu(list.map(item => ({ ...item })), cur, start, end);
      }
      return filterCsayHints(previous.ordered || previous.candidates, context, start, end, word, false, !!previous.ordered);
    }
    var refreshed = previous.body && refreshBodyHints(previous.body, current, offset, size, cursorOffset);
    if (refreshed) {
      previous.candidates = refreshed;
      previous.prefix = current.slice(0, offset);
      previous.suffix = current.slice(offset + size);
      return filterCsayHints(refreshed, context, start, end, word, false);
    }
  }
  // 当前版本的语义结果优先，保留上一轮未检查的候选以便继续输入同一名称。
  if (!checked) editor.state.csayHintCache = null;
  var text = allSourceText(editor);
  var hidden = sourceContext?.hidden;
  var types = scanTypes(text);
  var ownerName = enclosingClassName(text, cursorOffset);
  var ownerMembers = ownerName && types[ownerName] ? classMembers(text, types, ownerName) : null;
  var typeNames = Object.keys(types);
  var enums = scanEnums(text);
  var enumNames = Object.keys(enums);
  var funcs;
  var vars;
  var joined = false;
  if (split) {
    var prefix = line.slice(0, split.start);
    var continuingAccess = /[.．]$/.test(prefix) || /^[ \t]*[?？][.．]/.test(line.slice(split.end));
    var declaration = /(?:^|[^\w\p{Script=Han}])(?:引|新)\s*$/u.test(prefix);
    if (!continuingAccess && !declaration) {
      funcs = scanFunctions(text);
      vars = scanVariables(text, cursorOffset);
      var root = split.parts[0];
      var knownRoot = Object.hasOwn(vars, root) || Object.hasOwn(funcs, root) || Object.hasOwn(types, root) ||
        Object.hasOwn(enums, root) || ownerMembers?.includes(root) || sourceContext?.globals.includes(root) ||
        HINT_WORDS.includes(root) || receiverInfo(text, root, cursorOffset, vars);
      if (!knownRoot) {
        joined = true;
        word = split.parts.join('');
        start = split.start;
        end = split.end;
        dot = false;
      }
    }
  }
  var optional = dot && start > 1 && /[?？]/.test(line.charAt(start - 2));
  var pool = [];
  var seen = Object.create(null);

  if (dot) {
    var recvEnd = optional ? start - 2 : start - 1;
    var receiver = csayReceiverBefore(line.slice(0, recvEnd));
    if (enums[receiver]) {
      for (var ei = 0; ei < enums[receiver].length; ei++) addHint(pool, seen, enums[receiver][ei], 'field', '', receiver);
    }
    if (unity && typeof UNITY_ENUM_MEMBERS !== 'undefined' && UNITY_ENUM_MEMBERS[receiver]) {
      for (var ui = 0; ui < UNITY_ENUM_MEMBERS[receiver].length; ui++) {
        addHint(pool, seen, UNITY_ENUM_MEMBERS[receiver][ui], 'field', '', receiver);
      }
    }
    var info = receiverAt(text, cursorOffset - (cur.ch - recvEnd), cursorOffset, vars);
    if (info) {
      var genericArgs = genericArgsOf(info.typeName);
      var generic = genericArgs.length === 1 ? genericArgs[0] : '';
      var substitute = function (text) {
        return concreteType(substituteTypeParams(text, info.typeParams, genericArgs), generic);
      };
      addTypeHints(pool, seen, info.typeName);
      if (info.unity) addUnityTypeHints(pool, seen, info.base);
      if (info.unityEnum && typeof UNITY_ENUM_MEMBERS !== 'undefined') {
        for (var ue = 0; ue < UNITY_ENUM_MEMBERS[info.base].length; ue++) {
          addHint(pool, seen, UNITY_ENUM_MEMBERS[info.base][ue], 'field', '', info.base);
        }
      }
      if (info.members) {
        for (var t = 0; t < info.members.length; t++) {
          var member = info.members[t];
          var memberStatic = !!(info.members._static && info.members._static[member]);
          var memberPrivate = !!(info.members._private && info.members._private[member]);
          var typeBase = info.typeName.replace(/<.*$/, '');
          var method = info.members._methods?.[member];
          if (method) {
            addCallableHint(pool, seen, member, 'method', visibleMethod(method, typeBase === ownerName, !!info.staticOnly), substitute);
          } else {
            if (memberPrivate && typeBase !== ownerName) continue;
            if (!!info.staticOnly !== memberStatic) continue;
            var fieldType = info.members._fields && info.members._fields[member];
            addHint(pool, seen, member, 'field', '', substitute(fieldType), '', substitute(fieldType));
          }
        }
      }
    }
  } else if (context.afterTest) {
    for (var testName of CsayLexical.typeTestNames.concat(CsayLexical.containerNames)) addHint(pool, seen, testName, testName === '空' ? 'word' : 'type');
    for (var candidate of typeNames.concat(enumNames)) {
      if (hidden?.has(candidate) || types[candidate]?._typeParams?.length) continue;
      addHint(pool, seen, candidate, 'type', '', '', types[candidate]?._doc);
    }
    if (unity && typeof UNITY_TYPE_MEMBERS !== 'undefined') {
      for (var unityType of Object.keys(UNITY_TYPE_MEMBERS)) addHint(pool, seen, unityType, 'type');
    }
    if (unity && typeof UNITY_ENUM_MEMBERS !== 'undefined') {
      for (var unityEnum of Object.keys(UNITY_ENUM_MEMBERS)) addHint(pool, seen, unityEnum, 'type');
    }
  } else if (afterNew) {
    // 新 后面只可能是类型。
    for (var bt = 0; bt < HINT_TYPE_NAMES.length; bt++) addHint(pool, seen, HINT_TYPE_NAMES[bt], 'type');
    if (unity && typeof UNITY_TYPE_MEMBERS !== 'undefined') {
      for (var ut in UNITY_TYPE_MEMBERS) {
        if (UNITY_TYPE_MEMBERS.hasOwnProperty(ut)) addHint(pool, seen, ut, 'type');
      }
    }
    if (unity) addUnityStructTypeHints(pool, seen);
    for (var tn = 0; tn < typeNames.length; tn++) {
      if (hidden?.has(typeNames[tn])) continue;
      addHint(pool, seen, typeNames[tn], 'type', '', '', types[typeNames[tn]]._doc);
    }
  } else {
    if (ownerMembers) {
      for (var om = 0; om < ownerMembers.length; om++) {
        var methodName = ownerMembers[om];
        var method = ownerMembers._methods && ownerMembers._methods[methodName];
        addCallableHint(pool, seen, methodName, 'method', method);
      }
    }
    funcs ||= scanFunctions(text);
    for (var fn in funcs) {
      if (Object.hasOwn(funcs, fn) && !hidden?.has(fn)) addCallableHint(pool, seen, fn, 'function', funcs[fn]);
    }
    if (unity) {
      for (var uf = 0; uf < UNITY_FUNCTIONS.length; uf++) {
        var unityFunc = UNITY_FUNCTIONS[uf];
        addHint(pool, seen, unityFunc.name, 'function', unityFunc.params, unityFunc.ret);
      }
    }
    for (var un = 0; un < typeNames.length; un++) {
      if (hidden?.has(typeNames[un])) continue;
      addHint(pool, seen, typeNames[un], 'type', '', '', types[typeNames[un]]._doc);
    }
    if (unity && typeof UNITY_TYPE_MEMBERS !== 'undefined') {
      for (var utn in UNITY_TYPE_MEMBERS) {
        if (UNITY_TYPE_MEMBERS.hasOwnProperty(utn)) addHint(pool, seen, utn, 'type');
      }
    }
    if (unity && typeof UNITY_ENUM_MEMBERS !== 'undefined') {
      for (var uen in UNITY_ENUM_MEMBERS) {
        if (UNITY_ENUM_MEMBERS.hasOwnProperty(uen)) addHint(pool, seen, uen, 'type');
      }
    }
    if (unity && typeof UNITY_DELEGATES !== 'undefined') {
      for (var eventType of Object.keys(UNITY_DELEGATES))
        addHint(pool, seen, eventType, 'type', '', '', '委托 ' + eventType + UNITY_DELEGATES[eventType]);
    }
    if (unity) addUnityStructTypeHints(pool, seen);
    for (var en = 0; en < enumNames.length; en++) {
      if (hidden?.has(enumNames[en])) continue;
      addHint(pool, seen, enumNames[en], 'type');
    }
    for (var name of sourceContext?.globals || []) addHint(pool, seen, name, 'variable');
    for (var k = 0; k < HINT_WORDS.length; k++) {
      if (HINT_TYPE_NAMES.indexOf(HINT_WORDS[k]) >= 0) addHint(pool, seen, HINT_WORDS[k], 'type');
      else if (HINT_DETAIL[HINT_WORDS[k]] !== undefined) addHint(pool, seen, HINT_WORDS[k], 'function', undefined, BUILTIN_RESULT_TYPES[HINT_WORDS[k]]);
      else addHint(pool, seen, HINT_WORDS[k], 'word');
    }
    if (canScanBody) {
      var decls = scanFunctionDecls(text);
      var index = decls.findIndex(function (fn) { return fn.bodyOpen < offset && offset + size <= fn.bodyClose; });
      var activeFunction = decls[index];
      if (activeFunction && !vars && text[activeFunction.bodyOpen] === '{' && text[activeFunction.bodyClose] === '}' &&
          !(decls[index + 1]?.start < activeFunction.bodyClose) &&
          !/(?:类|结构|接口|枚举)\s/.test(sourceScans(text).masked.slice(activeFunction.bodyOpen, activeFunction.bodyClose))) {
        var body = { open: activeFunction.bodyOpen, seen, members: ownerMembers, globals: pool.slice(), params: Object.create(null) };
        addFunctionParams(body.params, decls, cursorOffset);
        seen = Object.create(seen);
      }
    }
    vars ||= scanVariables(text, cursorOffset, body);
    addVariableHints(pool, seen, vars, ownerMembers);
  }

  if (activeFunction || memberQuery && !joined && pool.length) {
    var raw = editor.getValue();
    if (body?.outer && activeFunction.bodyClose < raw.length) {
      body.prefix = raw.slice(0, body.open + 1);
      body.suffix = raw.slice(activeFunction.bodyClose);
    } else body = null;
    editor.state.csayHintCache = { doc, sourceContext, unity, candidates: pool, body, member: memberQuery,
      prefix: raw.slice(0, offset), suffix: raw.slice(offset + size) };
  }
  return filterCsayHints(pool, context, start, end, word, joined);
}

var compareHintNames = new Intl.Collator('zh').compare;
var hintKindRank = { type: 0, function: 1, method: 2, field: 3, variable: 4, word: 5 };

function compareHintKinds(a, b) {
  return (hintKindRank[a.kind || 'word'] ?? 9) - (hintKindRank[b.kind || 'word'] ?? 9) ||
    a.word.length - b.word.length || compareHintNames(a.word, b.word);
}

function filterCsayHints(candidates, context, start, end, word, joined, ordered) {
  var entries = rankCsayHints(candidates, context, start, end, word, joined, ordered);
  return csayHintMenu(csayHintItems(entries, joined), context.cur, start, end);
}

function rankCsayHints(candidates, context, start, end, word, joined, ordered, byName) {
  var { line, afterNew, callHead } = context;
  if (!joined && editorHanCandidates) candidates = editorHanCandidates(word, candidates, 'word');
  var matcher = joined ? function (name) { return name === word; } :
    createEditorNameMatcher?.(word, editorPinyinPrefix) ||
    function (name) { return name.startsWith(word) ? { kind: 'prefix', score: 0 } : null; };
  var currentName = line.slice(start, end);
  var hasCall = /^[ \t]*[（(]/.test(line.slice(end));
  var hasExact = false;
  if (byName) {
    var exact = byName.get(currentName);
    hasExact = !!exact && (!hasCall || afterNew || callableHint(exact));
  } else if (!joined) {
    for (var exact of candidates) {
      if (exact.word !== currentName || !matcher(currentName)) continue;
      if (callHead) return [];
      if (!hasCall || afterNew || callableHint(exact)) { hasExact = true; break; }
    }
    if (hasExact && word && word.length < currentName.length) return [];
  }
  var pool = [];
  if (word && !joined && !context.dot && !callHead && !context.afterTest && /^[qh且或]/i.test(word) &&
      CsayLexical.followsOperand(line, start)) {
    for (var [logic, desc] of Object.entries(CsayLexical.logicWords)) {
      var logicalMatch = matcher(logic);
      if (logicalMatch && logic !== currentName) {
        pool.push({ candidate: { word: logic, kind: 'word', desc }, call: false, match: logicalMatch, score: logicalMatch.score });
      }
    }
  }
  var prefix = hasExact && word.toLowerCase();
  var matchAt = ordered && !joined && createEditorListMatcher && candidates.length >= 64
    ? createEditorListMatcher(word, candidates, 'word', editorPinyinPrefix) : matcher;
  var buckets = ordered ? [] : null;
  for (var i = 0; i < candidates.length; i++) {
    var candidate = candidates[i];
    if (prefix && !candidate.word.startsWith(word) && !candidate.word.toLowerCase().startsWith(prefix)) continue;
    var match = matchAt(candidate.word, i);
    if (!match || (hasExact && match.kind !== 'prefix')) continue;
    var call = callableHint(candidate);
    if (!call && (callHead || joined && hasCall)) continue;
    if (!joined && candidate.word === currentName && (!call || hasCall)) continue;
    var score = joined ? 0 : match.score + (hasCall && !afterNew && !call ? 5 : 0);
    var bucket = buckets ? (buckets[score] ??= []) : pool;
    if (bucket.length < 200 || !ordered) bucket.push({ candidate, call, match, score });
    if (ordered && !word && !hasCall && bucket.length === 200) break;
  }
  if (buckets) {
    for (var group of buckets) {
      if (!group) continue;
      for (var entry of group) {
        pool.push(entry);
        if (pool.length === 200) return pool;
      }
    }
  } else pool.sort(function (a, b) {
    return a.score - b.score || compareHintKinds(a.candidate, b.candidate);
  });
  return pool.length > 200 ? pool.slice(0, 200) : pool;
}

function csayHintItems(entries, joined) {
  return entries.map(function (entry) {
    var item = makeHint(entry.candidate, entry.match, entry.call);
    item.matchScore = entry.score;
    item.matchKind = joined ? 'typo' : entry.match.kind;
    var note = joined ? '合并名称' : item.matchKind === 'pinyin' ? entry.match.filterText :
      item.matchKind === 'typo' ? '拼写建议' : item.matchKind === 'homophone' ? '同音建议' : '';
    if (note) item.detail = item.detail ? note + ' · ' + item.detail : note;
    return item;
  });
}

function csayHintMenu(list, cur, start, end) {
  if (!list.length) return null;
  return {
    list: list,
    from: CodeMirror.Pos(cur.line, start),
    to: CodeMirror.Pos(cur.line, end)
  };
}

CodeMirror.registerHelper('hint', 'csay', csayHint);

function showCsayHint(editor, initialHints) {
  if (editor.state.csayComposition || editor.getOption('readOnly') || editor.getMode().name !== 'csay' || !modal.classList.contains('hidden')) return;
  var hints = initialHints || csayHint(editor);
  if (!hints) { editor.closeHint(); return; }
  var previous = editor.state.completionActive;
  var selected = previous?.data?.csayMoved && previous.widget ? previous.data.list[previous.widget.selectedHint] : null;
  var selection = selected ? hints.list.findIndex(function (item) { return item.name === selected.name; }) : -1;
  hints.selectedHint = Math.max(0, selection);
  hints.csayMoved = selection >= 0;
  editor.state.csayHintShown = csayHintLocation(editor);
  function widget(cm) {
    var active = cm.state.completionActive;
    return active && active.widget ? active.widget : null;
  }
  try {
    editor.showHint({
      hint: function () { return hints; },
      completeSingle: false,
      closeOnUnfocus: true,
      updateOnCursorActivity: false,
      extraKeys: {
        // Tab 直接接受第一项；方向键显式导航后，回车或 Tab 接受当前项。
        // 未导航时回车只关闭菜单，把回车交还给编辑器插入换行。
        Tab: function (cm, data) {
          var w = widget(cm);
          if (!w) return CodeMirror.Pass;
          data.csayMoved = true;
          w.pick();
        },
        Enter: function (cm, data) {
          if (!data.csayMoved) {
            if (cm.state.completionActive) cm.state.completionActive.close();
            return CodeMirror.Pass;
          }
          var w = widget(cm);
          if (w) w.pick();
        },
        Up: function (cm, data) {
          var w = widget(cm);
          if (!w) return;
          data.csayMoved = true;
          w.changeActive(w.selectedHint - 1);
        },
        Down: function (cm, data) {
          var w = widget(cm);
          if (!w) return;
          data.csayMoved = true;
          w.changeActive(w.selectedHint + 1);
        }
      }
    });
  } catch (e) {}
}

function completeEditorTab(editor) {
  if (editor.state.csayComposition) return CodeMirror.Pass;
  if (!SETTINGS.tabCompletion || editor.getOption('readOnly') || editor.getMode().name !== 'csay' ||
      editor.somethingSelected() || editor.listSelections().length > 1) return insertEditorIndent(editor);
  var position = completionPosition(editor);
  if (!position || (!position.dot && !position.afterNew && !position.afterTest && !/^[A-Za-z_\p{Script=Han}]/u.test(position.word))) return insertEditorIndent(editor);
  var hints = csayHint(editor, position);
  if (!hints) return insertEditorIndent(editor);
  cancelCsayHintRefresh(editor);
  var first = hints.list[0];
  var uniquePrefix = first.matchKind === 'prefix' && hints.list.slice(1).every(function (item) { return item.matchKind !== 'prefix'; });
  if (hints.list.length === 1 || first.name === position.word || uniquePrefix) completeCall(editor, hints, first);
  else showCsayHint(editor, hints);
}

function csayHintLocation(editor) {
  var doc = editor.getDoc();
  return { doc: doc, generation: doc.changeGeneration(), cursor: editor.getCursor() };
}

function csayHintLocationIsCurrent(editor, location) {
  return location && editor.getDoc() === location.doc && location.doc.isClean(location.generation) &&
    CodeMirror.cmpPos(editor.getCursor(), location.cursor) === 0 && !editor.somethingSelected();
}

function cancelCsayHintRefresh(editor) {
  if (editor.state.csayHintFrame) cancelAnimationFrame(editor.state.csayHintFrame);
  editor.state.csayHintFrame = 0;
  editor.state.csayHintInput = null;
}

function queueCsayHint(editor) {
  if (editor.state.csayComposition || editor.getMode().name !== 'csay' || editor.getOption('readOnly') ||
      (!SETTINGS.autoSuggest && !editor.state.completionActive?.widget)) return;
  editor.state.csayHintInput = csayHintLocation(editor);
  if (editor.state.csayHintFrame) return;
  // 多次输入落在同一帧时，只渲染最新的光标位置和文本。
  editor.state.csayHintFrame = requestAnimationFrame(function () {
    editor.state.csayHintFrame = 0;
    if (!editor.hasFocus() || !csayHintLocationIsCurrent(editor, editor.state.csayHintInput)) return;
    var position = completionPosition(editor, true);
    var relevant = position && (position.dot || position.afterNew || position.afterTest || /^[A-Za-z_\p{Script=Han}]/u.test(position.word));
    var hints = relevant ? csayHint(editor, position) : null;
    if (hints) showCsayHint(editor, hints);
    else editor.closeHint();
  });
}

function unityFunctionHint(enabled, name) {
  if (!enabled || typeof UNITY_FUNCTIONS === 'undefined') return null;
  return UNITY_FUNCTIONS.find(function (item) { return item.name === name; }) || null;
}

var unityHintsScript;
function loadUnityHints() {
  if (unityHintsScript) return;
  var script = document.createElement('script');
  script.src = editorHintAssets?.unityHints || '/editor/unity-hints.js';
  script.onload = function () {
    for (var tab of TABS) if (tab.unitySource) refreshCsayHintSources(tab.doc.getEditor());
  };
  script.onerror = function () { script.remove(); unityHintsScript = null; };
  unityHintsScript = script;
  document.head.appendChild(script);
}

function refreshCsayHintSources(editor) {
  if (editor?.hasFocus() && csayHintLocationIsCurrent(editor, editor.state.csayHintInput)) queueCsayHint(editor);
}

function handleCsayHintCursor(editor) {
  var location = editor.state.csayHintInput || editor.state.csayHintShown;
  if (!location) return;
  var doc = editor.getDoc();
  if (doc !== location.doc || (doc.isClean(location.generation) && !csayHintLocationIsCurrent(editor, location))) {
    cancelCsayHintRefresh(editor);
    editor.closeHint();
  }
}
