// Csay 编辑器：补全菜单
var createEditorNameMatcher;
var editorDottedNameAt;
var editorHintAssets = document.currentScript?.dataset;
import(editorHintAssets?.nameMatch || '/editor/name-match.js').then(function (module) {
  createEditorNameMatcher = module.createNameMatcher;
  editorDottedNameAt = module.dottedNameAt;
}).catch(function () {});

function baseTypeName(t) {
  if (!t) return '';
  if (t.indexOf('<') >= 0) return t.slice(0, t.indexOf('<'));
  if (t.slice(-2) === '[]') return '数组';
  return t;
}

function concreteType(t, generic) {
  if (!t || !generic) return t;
  return String(t).replace(/元素/g, generic);
}

function concreteGenericType(t, base, args) {
  if (!t || !args || args.length === 0) return t;
  var out = String(t).replace(/元素/g, args[0] || '元素');
  if (base === '表') {
    if (args[0] && out === '键') out = args[0];
    if (args[1] && out === '值') out = args[1];
  }
  if (base === '条目') {
    if (args[0]) out = out.replace(/键类型/g, args[0]);
    if (args[1]) out = out.replace(/值类型/g, args[1]);
  }
  return out;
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
  var map = {};
  for (var i = 0; i < params.length; i++) if (args[i]) map[params[i]] = args[i];
  return String(text).replace(/[A-Za-z_][A-Za-z0-9_]*/g, function (word) {
    return map[word] || word;
  });
}

function addHint(out, seen, word, kind, params, ret, desc, type) {
  if (!word || seen[word]) return;
  seen[word] = true;
  var detail = kind === 'method' ? HINT_METHOD_DETAIL[word] : HINT_DETAIL[word];
  if (params === undefined) params = detail;
  var isCall = kind === 'method' || kind === 'function' || (kind === 'word' && detail !== undefined);
  var signature = '';
  if (isCall) signature = '(' + (params || '') + ')';
  if (ret) signature += ' : ' + ret;
  var label = word + signature;
  var text = isCall ? word + '()' : word;
  var description = desc || HINT_DESC[word] || '';
  out.push({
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
  });
}

function addTypeHints(out, seen, typeName) {
  var base = baseTypeName(typeName);
  var meta = TYPE_MEMBERS[base];
  if (!meta) return false;
  var args = genericArgsOf(typeName);
  var i;
  for (i = 0; i < meta.fields.length; i++) {
    var f = meta.fields[i];
    var ft = concreteGenericType(f.type, base, args);
    addHint(out, seen, f.name, 'field', '', ft, f.desc, ft);
  }
  for (i = 0; i < meta.methods.length; i++) {
    var m = meta.methods[i];
    var ret = concreteGenericType(m.ret, base, args);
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
  editor.replaceRange(existing ? item.name : item.text, from, to, 'complete');
  if (item.call) {
    editor.setCursor({ line: from.line, ch: from.ch + item.name.length + (existing ? existing[0].length : 1) });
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
  if (hintTipEl !== null) hintTipEl.style.display = 'none';
}

function hintTipLine(text, className) {
  var el = document.createElement('div');
  el.className = className;
  el.textContent = text;
  hintTipEl.appendChild(el);
}

function showHintTip(li, item) {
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
      if (!pm || HINT_WORDS.indexOf(pm[3]) >= 0) continue;
      out[pm[3]] = pm[2].trim();
    }
  }
}

function scanVariableScopes(text) {
  var cache = sourceScans(text);
  if (cache.variableScopes) return cache.variableScopes;
  var masked = editorAnalysisText(text, true);
  var decls = scanFunctionDecls(masked);
  var variables = [];
  var scopes = [];
  var braces = /[{}]/g;
  var brace = braces.exec(masked);
  var re = /([A-Za-z_\p{Script=Han}][\w\p{Script=Han}]*(?:<[^;=(){}]+>)?(?:\[\])*\??)[ \t]+([A-Za-z_\p{Script=Han}][\w\p{Script=Han}]*)[ \t]*(?=[=;,)\n]|$)/gu;
  var parameterIndex = 0;
  var m;
  while (true) {
    m = re.exec(masked);
    // 每个候选只需关联最内层作用域。继续扫描结尾可补齐各作用域的闭合位置。
    while (brace && (!m || brace.index < m.index)) {
      if (brace[0] === '{') {
        scopes.push({ end: masked.length });
      } else if (scopes.length > 0) {
        scopes.pop().end = brace.index;
      }
      brace = braces.exec(masked);
    }
    if (!m) break;
    var type = m[1], name = m[2];
    if (/^(若|否则|选择|情况|循环|遍历|只要|返回|打印|新|使用|捕获|区域|命名空间)$/.test(type)) continue;
    if (HINT_WORDS.indexOf(name) >= 0) continue;
    while (parameterIndex < decls.length && decls[parameterIndex].closeParen <= m.index) parameterIndex++;
    var parameter = decls[parameterIndex];
    if (parameter && parameter.openParen < m.index) continue;
    variables.push({ name: name, type: type, start: m.index, scope: scopes[scopes.length - 1] });
  }
  return cache.variableScopes = { variables: variables, declarations: decls };
}

function scanVariables(text, cursor) {
  var out = {};
  var { variables, declarations } = scanVariableScopes(text);
  for (var i = 0; i < variables.length; i++) {
    var variable = variables[i];
    if (variable.start >= cursor) break;
    if (!variable.scope || cursor <= variable.scope.end) out[variable.name] = variable.type;
  }
  addFunctionParams(out, declarations, cursor);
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
    word: word, dot: dot, afterNew: afterNew, callHead: callHead };
}

function csayHint(editor, position) {
  var context = position || completionPosition(editor);
  if (!context) return null;
  var { cur, line, start, end, word, dot, afterNew, callHead } = context;
  var text = allSourceText(editor);
  var sourceContext = editor.state.csayTab?.sourceContext;
  var hidden = sourceContext?.hidden;
  var types = scanTypes(text);
  var ownerName = enclosingClassName(text, editor.indexFromPos(cur));
  var ownerMembers = ownerName && types[ownerName] ? classMembers(text, types, ownerName) : null;
  var typeNames = Object.keys(types);
  var enums = scanEnums(text);
  var enumNames = Object.keys(enums);
  var funcs;
  var vars;
  var joined = false;
  var split = editorDottedNameAt?.(line, callHead ? end : cur.ch);
  if (split) {
    var prefix = line.slice(0, split.start);
    var continuingAccess = /[.．]$/.test(prefix) || /^[ \t]*[?？][.．]/.test(line.slice(split.end));
    var declaration = /(?:^|[^\w\p{Script=Han}])(?:引|新)\s*$/u.test(prefix);
    if (!continuingAccess && !declaration) {
      funcs = scanFunctions(text);
      vars = scanVariables(text, editor.indexFromPos(cur));
      var root = split.parts[0];
      var knownRoot = Object.hasOwn(vars, root) || Object.hasOwn(funcs, root) || Object.hasOwn(types, root) ||
        Object.hasOwn(enums, root) || ownerMembers?.includes(root) || sourceContext?.globals.includes(root) ||
        HINT_WORDS.includes(root) || receiverInfo(text, root, editor.indexFromPos(cur), vars);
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
    if (typeof UNITY_ENUM_MEMBERS !== 'undefined' && UNITY_ENUM_MEMBERS[receiver]) {
      for (var ui = 0; ui < UNITY_ENUM_MEMBERS[receiver].length; ui++) {
        addHint(pool, seen, UNITY_ENUM_MEMBERS[receiver][ui], 'field', '', receiver);
      }
    }
    var info = receiverInfo(text, receiver, editor.indexFromPos(cur), vars);
    if (!info && !receiver && /[)）]/.test(line.charAt(recvEnd - 1))) {
      var absEnd = editor.indexFromPos(cur) - (cur.ch - recvEnd);
      var resultType = callResultTypeAt(text, absEnd);
      if (resultType) info = receiverInfoForType(text, resultType);
    }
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
          if (memberPrivate && typeBase !== ownerName) continue;
          if (info.staticOnly && !memberStatic) continue;
          if (!info.staticOnly && memberStatic) continue;
          var method = info.members._methods && info.members._methods[member];
          if (method) {
            addHint(pool, seen, member, 'method', substitute(method.params), substitute(method.ret));
          } else {
            var fieldType = info.members._fields && info.members._fields[member];
            addHint(pool, seen, member, 'field', '', substitute(fieldType), '', substitute(fieldType));
          }
        }
      }
    }
  } else if (afterNew) {
    // 新 后面只可能是类型。
    for (var bt = 0; bt < HINT_TYPE_NAMES.length; bt++) addHint(pool, seen, HINT_TYPE_NAMES[bt], 'type');
    if (typeof UNITY_TYPE_MEMBERS !== 'undefined') {
      for (var ut in UNITY_TYPE_MEMBERS) {
        if (UNITY_TYPE_MEMBERS.hasOwnProperty(ut)) addHint(pool, seen, ut, 'type');
      }
    }
    addUnityStructTypeHints(pool, seen);
    for (var tn = 0; tn < typeNames.length; tn++) {
      if (hidden?.has(typeNames[tn])) continue;
      addHint(pool, seen, typeNames[tn], 'type', '', '', types[typeNames[tn]]._doc);
    }
  } else {
    if (ownerMembers) {
      for (var om = 0; om < ownerMembers.length; om++) {
        var methodName = ownerMembers[om];
        var method = ownerMembers._methods && ownerMembers._methods[methodName];
        if (method) addHint(pool, seen, methodName, 'method', method.params, method.ret, method.doc);
      }
    }
    funcs ||= scanFunctions(text);
    for (var fn in funcs) {
      if (funcs.hasOwnProperty(fn) && !hidden?.has(fn)) addHint(pool, seen, fn, 'function', funcs[fn].params, funcs[fn].ret, funcs[fn].doc);
    }
    if (typeof UNITY_FUNCTIONS !== 'undefined') {
      for (var uf = 0; uf < UNITY_FUNCTIONS.length; uf++) {
        var unityFunc = UNITY_FUNCTIONS[uf];
        addHint(pool, seen, unityFunc.name, 'function', unityFunc.params, unityFunc.ret);
      }
    }
    for (var un = 0; un < typeNames.length; un++) {
      if (hidden?.has(typeNames[un])) continue;
      addHint(pool, seen, typeNames[un], 'type', '', '', types[typeNames[un]]._doc);
    }
    if (typeof UNITY_TYPE_MEMBERS !== 'undefined') {
      for (var utn in UNITY_TYPE_MEMBERS) {
        if (UNITY_TYPE_MEMBERS.hasOwnProperty(utn)) addHint(pool, seen, utn, 'type');
      }
    }
    if (typeof UNITY_ENUM_MEMBERS !== 'undefined') {
      for (var uen in UNITY_ENUM_MEMBERS) {
        if (UNITY_ENUM_MEMBERS.hasOwnProperty(uen)) addHint(pool, seen, uen, 'type');
      }
    }
    addUnityStructTypeHints(pool, seen);
    for (var en = 0; en < enumNames.length; en++) {
      if (hidden?.has(enumNames[en])) continue;
      addHint(pool, seen, enumNames[en], 'type');
    }
    for (var name of sourceContext?.globals || []) addHint(pool, seen, name, 'variable');
    for (var k = 0; k < HINT_WORDS.length; k++) {
      if (HINT_TYPE_NAMES.indexOf(HINT_WORDS[k]) >= 0) addHint(pool, seen, HINT_WORDS[k], 'type');
      else if (HINT_DETAIL[HINT_WORDS[k]] !== undefined) addHint(pool, seen, HINT_WORDS[k], 'function');
      else addHint(pool, seen, HINT_WORDS[k], 'word');
    }
    vars ||= scanVariables(text, editor.indexFromPos(cur));
    for (var v in vars) {
      if (vars.hasOwnProperty(v)) {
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

  var list = [];
  var currentName = line.slice(start, end);
  var hasCall = /^[ \t]*[（(]/.test(line.slice(end));
  if (callHead && !joined && pool.some(function (item) { return item.name === currentName; })) return null;
  var hasExact = pool.some(function (item) { return item.name === currentName && (!hasCall || item.call || afterNew); });
  if (!joined && hasExact && word && word.length < currentName.length) return null;
  var matchCandidate = createEditorNameMatcher?.(word);
  for (var i = 0; i < pool.length; i++) {
    var item = pool[i];
    if (callHead && !item.call) continue;
    if (joined) {
      if (item.name !== word || (hasCall && !item.call)) continue;
      item.matchScore = 0;
      item.matchKind = 'typo';
      item.detail = item.detail ? '合并名称 · ' + item.detail : '合并名称';
      list.push(item);
      continue;
    }
    if (item.name === currentName && (!item.call || hasCall)) continue;
    var match = matchCandidate ? matchCandidate(item.name)
      : item.name.startsWith(word) ? { kind: 'prefix', score: 0 } : null;
    if (!match || (hasExact && match.kind !== 'prefix')) continue;
    item.matchScore = match.score + (hasCall && !afterNew && !item.call ? 5 : 0);
    item.matchKind = match.kind;
    if (match.kind === 'typo') item.detail = item.detail ? '拼写建议 · ' + item.detail : '拼写建议';
    if (match.kind === 'homophone') item.detail = item.detail ? '同音建议 · ' + item.detail : '同音建议';
    list.push(item);
  }
  var rank = { type: 0, function: 1, method: 2, field: 3, variable: 4, word: 5 };
  list.sort(function (a, b) {
    var ra = rank[a.kind] === undefined ? 9 : rank[a.kind];
    var rb = rank[b.kind] === undefined ? 9 : rank[b.kind];
    return a.matchScore - b.matchScore || ra - rb || a.name.length - b.name.length || a.name.localeCompare(b.name, 'zh');
  });
  if (!list.length) return null;
  return {
    list: list.slice(0, 200),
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
  if (!position || (!position.dot && !position.afterNew && !/^[A-Za-z_\p{Script=Han}]/u.test(position.word))) return insertEditorIndent(editor);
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
    var relevant = position && (position.dot || position.afterNew || /^[A-Za-z_\p{Script=Han}]/u.test(position.word));
    var hints = relevant ? csayHint(editor, position) : null;
    if (hints) showCsayHint(editor, hints);
    else editor.closeHint();
  });
}

var unityHintsScript;
function loadUnityHints() {
  if (unityHintsScript) return;
  var script = document.createElement('script');
  script.src = editorHintAssets?.unityHints || '/editor/unity-hints.js';
  script.onload = function () { refreshCsayHintSources(cm); };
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
