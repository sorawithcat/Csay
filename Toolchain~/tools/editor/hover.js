// Csay 编辑器：代码悬浮
// 原文和等长的字面量遮罩会交替用于补全与悬浮。
var sourceScanCache = [];

function sourceScans(text) {
  var index = sourceScanCache.findIndex(function (entry) { return entry.text === text; });
  var entry = index < 0 ? { text: text } : sourceScanCache.splice(index, 1)[0];
  sourceScanCache.unshift(entry);
  if (sourceScanCache.length > 2) sourceScanCache.pop();
  return entry;
}

function normalizeDoc(lines) {
  var text = lines.join('\n');
  text = text.replace(/<\/?(?:summary|remarks|example|returns|param|para)(?:\s[^>]*)?>/g, '');
  text = text.replace(/\n{3,}/g, '\n\n').trim();
  return text;
}

function docBefore(text, index) {
  var lines = [];
  var pos = index;
  while (pos > 0) {
    var end = pos - 1;
    var start = text.lastIndexOf('\n', end - 1) + 1;
    var line = text.slice(start, end);
    var m = /^\s*[/／]{3}(?:\s?)(.*)$/.exec(line);
    if (!m) break;
    lines.unshift(m[1]);
    pos = start;
  }
  return lines.length ? normalizeDoc(lines) : '';
}

function scanEnums(text) {
  var cache = sourceScans(text);
  if (cache.enums) return cache.enums;
  var out = Object.create(null);
  text = cache.masked || text;
  var re = /(?:^|\n)[ \t]*(?:(?:公开|私有|保护|内部)\s+)*枚举\s+([A-Za-z_\p{Script=Han}][\w\p{Script=Han}]*)\s*\{([^}]*)\}/gu;
  var m;
  while ((m = re.exec(text)) !== null) {
    var items = [];
    var parts = m[2].split(/[,，\n]/);
    for (var i = 0; i < parts.length; i++) {
      var item = parts[i].replace(/\/\/.*$/, '').trim();
      if (/^[A-Za-z_\p{Script=Han}][\w\p{Script=Han}]*$/u.test(item)) items.push(item);
    }
    out[m[1]] = items;
  }
  return cache.enums = out;
}

function recordCallable(table, key, entry) {
  var first = table[key];
  if (!first) table[key] = entry;
  else (first.overloads ||= [{ ...first }]).push(entry);
}

function visibleMethod(method, own, staticOnly) {
  if (!method) return;
  function visible(entry) {
    return (own || !entry.private) && (staticOnly === undefined || !!entry.static === staticOnly);
  }
  if (!method.overloads) return visible(method) ? method : undefined;
  var group = method.overloads.filter(visible);
  if (group.length) return { ...group[0], overloads: group };
}

function scanTypes(text) {
  var cache = sourceScans(text);
  if (cache.types) return cache.types;
  var types = Object.create(null);
  var source = text;
  cache.typeRanges = [];
  text = cache.masked || text;
  var re = /(?<![\w\p{Script=Han}])(类|结构|接口)\s+([A-Za-z_\p{Script=Han}][\w\p{Script=Han}]*)(?:\s*<([^>]*)>)?/gu;
  var m;
  while ((m = re.exec(text))) {
    var name = m[2];
    var open = text.indexOf('{', re.lastIndex);
    if (open < 0) break;
    var close = editorBlockEnds(cache, text).get(open) ?? text.length;
    cache.typeRanges.push({ name: name, open: open, close: close });
    var typeParams = m[3] ? m[3].split(',').map(function (p) { return p.trim().split(':')[0].trim(); }) : [];
    var header = text.slice(re.lastIndex, open).trim();
    var members = [];
    members._kind = m[1];
    members._bases = header.startsWith(':') ? splitGenericArgs(header.slice(1).replace(/\s+/g, '')) : [];
    members._methods = Object.create(null);
    members._fields = Object.create(null);
    members._static = Object.create(null);
    members._private = Object.create(null);
    members._docs = Object.create(null);
    // 同一行可有多个声明。只在类型顶层切分，跳过方法体、属性体和初始化块。
    var blocks = editorBlockEnds(cache, text);
    var lineStartAbs = open + 1;
    var parens = 0;
    for (var ci = lineStartAbs; ci <= close; ci++) {
      var ch = text[ci];
      if (ci < close) {
        if (ch === '(') parens++;
        else if (ch === ')' && parens) parens--;
        if (ch !== ';' && ch !== '{' && (ch !== '\n' || parens)) continue;
        parens = 0;
      }
      var lineText = text.slice(lineStartAbs, ci < close ? ci + 1 : ci);
      if (ci > lineStartAbs) {
        var mm = /^\s*((?:(?:公开|私有|保护|内部|静态|虚拟|覆盖|抽象|只读|常|密封|异步)\s+)*)(?:([A-Za-z_\p{Script=Han}][\w\p{Script=Han}<>,\[\]:?]*)\s+)?([A-Za-z_\p{Script=Han}][\w\p{Script=Han}]*)\s*([（(]|;|=|\{|$)/u.exec(lineText);
        if (mm && (mm[2] || mm[4] === '(' || mm[4] === '（')) {
          var key = mm[3];
          if (!Object.hasOwn(members._static, key)) members.push(key);
          members._static[key] = /静态/.test(mm[1]);
          members._private[key] = /私有/.test(mm[1]);
          members._docs[key] = source[lineStartAbs - 1] === '\n' ? docBefore(source, lineStartAbs) : '';
          if (mm[4] === '(' || mm[4] === '（') {
            var openParen = mm[0].length - 1;
            var closeParen = lineText.search(/[)）]/);
            var ret = mm[2] || '无';
            if (mm[1].includes('异步')) ret = ret === '无' ? '任务' : '任务<' + ret + '>';
            recordCallable(members._methods, key, {
              private: members._private[key], static: members._static[key],
              params: closeParen > openParen ? source.slice(lineStartAbs + openParen + 1, lineStartAbs + closeParen).trim() : '',
              ret: ret,
              doc: members._docs[key]
            });
          } else {
            members._fields[key] = mm[2];
          }
        }
      }
      if (ch === '{') ci = blocks.get(ci) ?? close;
      lineStartAbs = ci + 1;
    }
    members._typeParams = typeParams;
    members._doc = docBefore(source, text.lastIndexOf('\n', m.index) + 1);
    types[name] = members;
    re.lastIndex = close + 1;
  }
  return cache.types = types;
}

function enclosingClassName(text, pos) {
  scanTypes(text);
  for (var range of sourceScans(text).typeRanges) {
    if (pos <= range.open) break;
    if (pos <= range.close) return range.name;
  }
  return null;
}

function localMethod(text, name, pos) {
  var owner = enclosingClassName(text, pos);
  return owner && classMembers(text, scanTypes(text), owner)._methods[name];
}

function baseClassName(text, cls) {
  var types = scanTypes(text);
  var base = types[cls]?._bases[0];
  return base && types[cls]._kind === '类' && types[baseTypeName(base)]?._kind !== '接口' ? base : null;
}

function detectReceiverType(text, receiver, pos, scoped) {
  if (!receiver) return null;
  if ((receiver === '自' || receiver === '基') && pos !== undefined) {
    var cls = enclosingClassName(text, pos);
    if (cls) return receiver === '基' ? baseClassName(text, cls) : cls;
  }
  if (pos !== undefined) {
    scoped ||= scanVariables(text, pos);
    if (Object.hasOwn(scoped, receiver)) return scoped[receiver];
  }
  var types = scanTypes(text);
  if (types[receiver]) return receiver;
  var owner = pos !== undefined && enclosingClassName(text, pos);
  if (owner && types[owner]) {
    var field = classMembers(text, types, owner)._fields[receiver];
    if (field) return field;
  }
  if (/^["“＂]/.test(receiver)) return '文本';
  if (/^-?\d+$/.test(receiver)) return '整数';
  if (/^-?\d+\.\d+$/.test(receiver)) return '长小数';
  if (receiver === '真' || receiver === '假') return '真假';
  if (sourceScans(text).unity && typeof UNITY_ENUM_MEMBERS !== 'undefined' && UNITY_ENUM_MEMBERS[receiver]) return receiver;
  return null;
}

function classMembers(text, types, name) {
  var root = types[name];
  if (root && !root._bases.length) return root;
  if (root?._merged) return root._merged;
  var members = [];
  var visited = new Set(), active = new Set();
  members._methods = Object.create(null);
  members._fields = Object.create(null);
  members._static = Object.create(null);
  members._private = Object.create(null);
  members._docs = Object.create(null);
  function add(ref, hidden) {
    var n = baseTypeName(ref);
    if (!types[n] || active.has(n) || visited.has(ref)) return;
    visited.add(ref);
    var own = types[n];
    var inherited = hidden;
    var args = genericArgsOf(ref);
    function concrete(t) { return args.length ? substituteTypeParams(t, own._typeParams, args) : t; }
    for (var i = 0; i < own.length; i++) {
      var member = own[i];
      var exists = Object.hasOwn(members._static, member);
      var method = own._methods?.[member];
      if (exists && !(own._kind === '接口' && method && members._methods[member])) continue;
      if (method) {
        method = visibleMethod(method, n === name);
        if (!method) continue;
        for (var entry of method.overloads || [method]) {
          var params = concrete(entry.params);
          if (own._kind === '接口' && (hidden || own._bases.length)) {
            var key = member + '(' + splitParamsText(params).map(p => p.split('=')[0].trim()
              .replace(/\s+[\w\p{Script=Han}]+$/u, '').replace(/\s+/g, '')).join(',') + ')';
            if (hidden?.has(key)) continue;
            if (own._bases.length) {
              if (inherited === hidden) inherited = new Set(hidden);
              inherited.add(key);
            }
          }
          recordCallable(members._methods, member, { ...entry, params: params, ret: concrete(entry.ret) });
        }
        if (exists) continue;
      } else if (n !== name && own._private[member]) continue;
      members.push(member);
      if (own._fields[member]) members._fields[member] = concrete(own._fields[member]);
      if (own._docs && own._docs[member] && !members._docs[member]) members._docs[member] = own._docs[member];
      members._static[member] = !!own._static[member];
      if (own._private && own._private[member]) members._private[member] = true;
    }
    active.add(n);
    if (own._kind === '接口') {
      for (var base of own._bases) add(concrete(base), inherited);
    } else {
      var parent = baseClassName(text, n);
      if (parent) add(concrete(parent));
    }
    active.delete(n);
  }
  add(name);
  members._typeParams = types[name] ? types[name]._typeParams : [];
  members._doc = types[name] ? types[name]._doc : '';
  if (root) root._merged = members;
  return members;
}

function receiverInfoForType(text, typeName) {
  var unity = sourceScans(text).unity;
  var base = baseTypeName(typeName);
  if (base === '任务' || Object.hasOwn(TYPE_MEMBERS, base)) return { typeName: typeName, base: base, members: null };
  if (unity && typeof UNITY_TYPE_MEMBERS !== 'undefined' && UNITY_TYPE_MEMBERS[base]) {
    return { typeName: typeName, base: base, members: null, unity: true };
  }
  if (unity && typeof UNITY_ENUM_MEMBERS !== 'undefined' && UNITY_ENUM_MEMBERS[base]) {
    return { typeName: typeName, base: base, members: null, unityEnum: true };
  }
  if (unity && typeof UNITY_STRUCT_MEMBERS !== 'undefined' && UNITY_STRUCT_MEMBERS[base]) {
    var fields = UNITY_STRUCT_MEMBERS[base];
    var members = [];
    members._fields = Object.create(null);
    members._methods = Object.create(null);
    members._static = Object.create(null);
    for (var i = 0; i < fields.length; i++) {
      members.push(fields[i].name);
      if (fields[i].method) members._methods[fields[i].name] = { ret: fields[i].type, params: fields[i].params || '' };
      else members._fields[fields[i].name] = fields[i].type;
    }
    return { typeName: typeName, base: base, members: members, typeParams: [], staticOnly: false };
  }
  var types = scanTypes(text);
  if (!types[base]) return null;
  return { typeName: typeName, base: base, members: classMembers(text, types, base), typeParams: types[base]._typeParams || [], staticOnly: false };
}

function receiverInfo(text, receiver, pos, scoped) {
  if (!receiver) return null;
  if (scoped === undefined && pos !== undefined) scoped = scanVariables(text, pos);
  var typeName = detectReceiverType(text, receiver, pos, scoped);
  if (!typeName) return null;
  var info = receiverInfoForType(text, typeName);
  if (info) info.staticOnly = receiver === typeName && !Object.hasOwn(scoped || {}, receiver);
  return info;
}

// 从点号向前拆出成员、调用和下标。用等长遮罩配对，参数里的括号和引号不改变层级。
function receiverAt(text, end, pos, scoped) {
  var scan = sourceScans(text);
  var masked = scan.masked || text;
  var start = 0;
  // 声明扫描会遮住整段插值。光标在插值内时，只还原本行表达式，仍然忽略其中的字面量。
  if (masked[end] === ' ' && text[end] !== ' ') {
    start = text.lastIndexOf('\n', end - 1) + 1;
    var stop = text.indexOf('\n', end);
    masked = analyzeEditorLine(text.slice(start, stop < 0 ? text.length : stop), CsayHighlight.startState(), true).mask;
  }
  var parts = [];
  function trim() { while (end > start && /\s/.test(text[end - 1])) end--; }
  function skip(open, close) {
    var depth = 1;
    end--;
    while (end > start) {
      var ch = masked[--end - start];
      if (ch === close) depth++;
      if (ch === open && --depth === 0) return true;
    }
    return false;
  }
  trim();
  if (text[end - 1] === '?') end--;
  while (end > start) {
    trim();
    while (text[end - 1] === ']') {
      if (!skip('[', ']')) return null;
      parts.push({ index: true });
      trim();
    }
    var call = text[end - 1] === ')';
    var close = end - 1;
    if (call && !skip('(', ')')) return null;
    var open = end;
    if (call && !/[\w\p{Script=Han}>]/u.test(text[end - 1] || '') && /^\s*等待\s+/u.test(text.slice(end + 1, close))) {
      parts.push({ await: true });
      end = close;
      continue;
    }
    trim();
    var generic = '';
    if (call && text[end - 1] === '>') {
      var typeEnd = end;
      if (!skip('<', '>')) return null;
      generic = text.slice(end, typeEnd);
      trim();
    }
    var name = csayReceiverBefore(text.slice(text.lastIndexOf('\n', end - 1) + 1, end));
    if (!name) return null;
    end -= name.length;
    while (end && /[ \t]/.test(text[end - 1])) end--;
    // 从首个实参恢复组合任务的结果类型。显式声明的同名方法仍按声明处理。
    if (call && text[end - 1] !== '.' && /^(限时等待|全部完成|任一完成)$/.test(name) &&
        !localMethod(text, name, pos) && !scanFunctions(text)[name] && !scoped?.[name]) {
      var first = open + 1;
      while (first < close && /\s/.test(text[first])) first++;
      var literal = name !== '限时等待' && text[first] === '[';
      if (literal) first++;
      var depth = 0;
      for (end = first; end < close; end++) {
        var ch = masked[end - start];
        if (ch === ',' && !depth) break;
        if (ch === '(' || ch === '[' || ch === '{' || ch === '<') depth++;
        if (ch === ')' || ch === ']' || ch === '}' || ch === '>') {
          if (!depth) break;
          depth--;
        }
      }
      if (end === first) return null;
      if (name !== '限时等待') {
        parts.push({ join: name });
        if (!literal) parts.push({ index: true });
      }
      continue;
    }
    if (text[end - 1] !== '.') break;
    parts.push({ name: name, call: call, output: generic && genericArgsOf(generic)[0] });
    end--;
    if (text[end - 1] === '?') end--;
  }
  if (!name) return null;
  var info;
  if (!call) info = receiverInfo(text, name, pos, scoped);
  else {
    var ret = /(?:^|[^\w\p{Script=Han}])新$/u.test(text.slice(Math.max(0, end - 2), end)) ? name + generic :
      (localMethod(text, name, pos) || scanFunctions(text)[name] || unityFunctionHint(scan.unity, name))?.ret ||
      (Object.hasOwn(BUILTIN_RESULT_TYPES, name) && BUILTIN_RESULT_TYPES[name]);
    if (ret) info = receiverInfoForType(text, ret);
  }
  while (parts.length && info) {
    var part = parts.pop();
    var args = genericArgsOf(info.typeName);
    var type = null;
    if (part.join && info.base === '任务') {
      type = part.join === '任一完成' ? '任务<' + info.typeName + '>' :
        args[0] && args[0] !== '无' ? '任务<' + args[0] + '[]>' : '任务';
    } else if (part.await) {
      if (info.base === '任务') type = args[0];
    } else if (part.index) {
      if (info.typeName.endsWith('[]')) type = info.typeName.slice(0, -2);
      else if (['列表', '队列', '栈', '集合'].includes(info.base)) type = args[0];
      else if (info.base === '表') type = args[1];
      else if (info.base === '文本') type = '文本';
    } else if (info.members) {
      if (part.call) {
        var method = visibleMethod(info.members._methods[part.name], enclosingClassName(text, pos) === info.base, !!info.staticOnly);
        type = method?.ret;
      } else {
        if (!!info.members._static?.[part.name] !== !!info.staticOnly) return null;
        if (info.members._private?.[part.name] && enclosingClassName(text, pos) !== info.base) return null;
        type = info.members._fields[part.name];
      }
      type = substituteTypeParams(type, info.typeParams, args);
    } else if (info.unity) {
      var entry = UNITY_TYPE_MEMBERS[info.base]?.find(item => item.name === part.name && (item.kind === 'method') === part.call);
      type = entry?.ret || entry?.type;
    } else {
      var builtins = TYPE_MEMBERS[info.base];
      var member = (part.call ? builtins?.methods : builtins?.fields)?.find(item => item.name === part.name);
      type = concreteGenericType(member?.ret || member?.type, args, part.output);
    }
    info = type ? receiverInfoForType(text, type) : null;
  }
  return info;
}

// 声明和类型范围均按源码顺序排列，类方法仅在所在类型或通过接收者可见。
function scanFunctions(text) {
  var cache = sourceScans(text);
  if (cache.functions) return cache.functions;
  var out = Object.create(null);
  scanTypes(text);
  var ranges = cache.typeRanges, next = 0;
  scanFunctionDecls(text).forEach(function (decl) {
    while (next < ranges.length && ranges[next].close < decl.start) next++;
    if (next < ranges.length && ranges[next].open < decl.start) return;
    recordCallable(out, decl.name, { ret: decl.ret, params: decl.paramsText.trim(), doc: docBefore(text, decl.start) });
  });
  return cache.functions = out;
}

// 找到光标所在的调用实参，返回被调函数、实参序号和参数表。
function callArgAt(text, offset) {
  var masked = sourceScans(text).masked || text;
  var opens = [];
  var brackets = /[()]/g, m;
  while ((m = brackets.exec(masked)) && m.index < offset) {
    if (m[0] === '(') opens.push(m.index);
    else opens.pop();
  }
  if (!opens.length) return null;
  var decls = scanFunctionDecls(text);
  for (var oi = opens.length - 1; oi >= 0; oi--) {
    var open = opens[oi];
    var j = open - 1;
    while (j >= 0 && /\s/.test(text.charAt(j))) j--;
    var name = csayNameBefore.exec(text.slice(text.lastIndexOf('\n', j) + 1, j + 1))?.[0];
    if (!name) continue;
    j -= name.length;
    var isDecl = false;
    for (var di = 0; di < decls.length; di++) {
      if (offset >= decls[di].openParen && offset <= decls[di].closeParen) { isDecl = true; break; }
    }
    if (isDecl) return null;
    var dot = j;
    while (dot >= 0 && /\s/.test(text.charAt(dot))) dot--;
    var receiverEnd = text.charAt(dot) === '.' ? dot : -1;
    var index = 0, start = open + 1;
    var depth = 0;
    for (var k = open + 1; k < offset; k++) {
      var c = masked.charAt(k);
      if (c === '(' || c === '[' || c === '{') depth++;
      else if (c === ')' || c === ']' || c === '}') depth--;
      else if (c === ',' && depth === 0) { index++; start = k + 1; }
    }
    var field = /^\s*([\w\p{Script=Han}]+)\s*[:：]/u.exec(masked.slice(start, offset));
    return { name: name, receiverEnd: receiverEnd, index: index, field: field?.[1], open: open };
  }
  return null;
}

function parseParamAt(paramsText, index, field) {
  var pieces = splitParamsText(paramsText);
  if (field) index = pieces.findIndex(function (part) { return csayNameBefore.exec(part.split('=')[0].trim())?.[0] === field; });
  if (index < 0 || index >= pieces.length) return null;
  var pm = /^(?:(引用|输出)\s+)?(.+?)\s+([A-Za-z_\p{Script=Han}][\w\p{Script=Han}]*)(?:\s*=[\s\S]*)?$/u.exec(pieces[index].trim());
  if (!pm) return { type: pieces[index].trim(), name: '', mode: '' };
  return { type: pm[2].trim(), name: pm[3], mode: pm[1] || '' };
}

function argumentInfoAt(text, offset) {
  var call = callArgAt(text, offset);
  if (call === null) return null;
  var sig = null;
  var label = '函数';
  var owner = '';
  if (call.receiverEnd < 0) {
    sig = localMethod(text, call.name, offset);
    if (sig) {
      label = '方法';
      owner = enclosingClassName(text, offset);
    } else sig = scanFunctions(text)[call.name] || unityFunctionHint(sourceScans(text).unity, call.name);
  } else {
    var info = receiverAt(text, call.receiverEnd, offset);
    if (info && info.members && info.members._methods && info.members._methods[call.name]) {
      var method = visibleMethod(info.members._methods[call.name], enclosingClassName(text, offset) === info.base, !!info.staticOnly);
      if (!method) return null;
      sig = { ...method, params: substituteTypeParams(method.params, info.typeParams, genericArgsOf(info.typeName)) };
      label = '方法';
      owner = info.typeName;
    } else if (info?.unity) {
      sig = UNITY_TYPE_MEMBERS[info.base].find(function (item) { return item.kind === 'method' && item.name === call.name; }) || null;
      label = '方法';
      owner = info.base;
    } else if (info && TYPE_MEMBERS[info.base]) {
      var tm = TYPE_MEMBERS[info.base];
      for (var i = 0; i < tm.methods.length; i++) {
        if (tm.methods[i].name === call.name) {
          sig = tm.methods[i];
          label = '方法';
          owner = info.base;
          break;
        }
      }
    }
  }
  if (sig === null) return null;
  var p = parseParamAt(sig.params, call.index, call.field);
  if (p === null) return null;
  var title = p.name ? '参数「' + p.name + '」' : '第 ' + (call.index + 1) + ' 个参数';
  var detail = label + ' ' + call.name + '(' + sig.params + ')';
  if (sig.doc) detail += '\n' + sig.doc;
  return {
    name: title,
    signature: ' : ' + p.type,
    kind: 'parameter', argument: true,
    desc: detail,
    meta: '第 ' + (call.index + 1) + ' 个参数' + (owner ? ' · ' + owner : '') + ' · ' + label
  };
}

function parameterAt(text, word, pos) {
  var decls = scanFunctionDecls(text);
  var best = null;
  for (var i = 0; i < decls.length; i++) {
    var d = decls[i];
    if (pos < d.start) continue;
    var inSig = pos >= d.openParen && pos <= d.closeParen;
    var inBody = d.bodyOpen >= 0 && pos > d.bodyOpen && (d.bodyClose < 0 || pos < d.bodyClose);
    if (!inSig && !inBody) continue;
    var pieces = splitParamsText(d.paramsText);
    for (var j = 0; j < pieces.length; j++) {
      var pm = /^(?:(引用|输出)\s+)?(.+?)\s+([A-Za-z_\p{Script=Han}][\w\p{Script=Han}]*)(?:\s*=[\s\S]*)?$/u.exec(pieces[j].trim());
      if (!pm || pm[3] !== word) continue;
      if (best === null || d.start > best.start) {
        best = {
          name: pm[3], type: pm[2].trim(), mode: pm[1] || '',
          func: d.name, start: d.start,
          kind: enclosingClassName(text, pos) ? '方法' : '函数'
        };
      }
    }
  }
  return best;
}

function codeWordAt(editor, pos) {
  var line = editor.getLine(pos.line);
  var ch = Math.min(pos.ch, line.length);
  var name = csayIdentifierAt(line, ch);
  if (name) return { ...name, line: line };
  var numRe = /[-－]?[0-9０-９]+(?:[.．][0-9０-９]+)?/g;
  var nm;
  while ((nm = numRe.exec(line)) !== null) {
    if (ch >= nm.index && ch <= nm.index + nm[0].length) {
      return { word: CsayLexical.halfwidthNumber(nm[0]).replace('－', '-'), start: nm.index, end: nm.index + nm[0].length, line: line };
    }
  }
  return null;
}

function allSourceText(editor) {
  var doc = editor.getDoc();
  var context = editor.state.csayTab?.sourceContext;
  var cached = editor.state.csaySourceText;
  var checked = editor.state.csayTab?.checkedVariables;
  if (cached?.doc !== doc || cached.context !== context || !doc.isClean(cached.generation)) {
    var text = editor.getValue();
    for (var file of context?.files || []) text += '\n' + file.text;
    if (context?.unityAliasSource) text += '\n' + context.unityAliasSource;
    cached = editor.state.csaySourceText = editorSourceView(text, cached?.doc === doc ? cached : null);
    cached.doc = doc;
    cached.context = context;
    cached.generation = doc.changeGeneration();
  }
  var scan = sourceScans(cached.text);
  scan.masked = cached.masked;
  scan.unity = !!editor.state.csayTab?.unitySource;
  scan.checkedVariables = checked && doc.isClean(checked.generation) ? checked.values : undefined;
  scan.globalTypes = context?.globalTypes;
  return cached.text;
}

function editorSourceContext({ files, unityAliasSource, version }, previous) {
  files = files.map(function (file) { return typeof file === 'number' ? previous.files[file] : file; });
  var hidden = new Set();
  var globals = [];
  var globalTypes = Object.create(null);
  for (var file of files) {
    Object.assign(globalTypes, file.globalTypes);
    for (var name of file.private) hidden.add(name);
    globals.push(...file.globals);
  }
  return { files, hidden, globals, globalTypes, unityAliasSource, version };
}

function codeHoverItem(editor, pos) {
  var found = codeWordAt(editor, pos);
  if (!found) return null;
  var word = found.word;
  var text = allSourceText(editor);
  var types = scanTypes(text);
  var before = found.line.slice(0, found.start);
  var dot = /[.．]\s*$/.test(before);

  if (dot) {
    var recv = before.replace(/\s+$/, '').slice(0, -1);
    var receiver = csayReceiverBefore(recv);
    var enums = scanEnums(text);
    if (receiver && enums[receiver]?.includes(word)) {
      return { name: word, kind: 'field', typeName: receiver, meta: '枚举成员' };
    }
    var offset = editor.indexFromPos(pos);
    var info = receiverAt(text, offset - pos.ch + before.trimEnd().length - 1, offset);
    if (!info) return null;
    if (info.unity && typeof UNITY_TYPE_MEMBERS !== 'undefined') {
      var um = UNITY_TYPE_MEMBERS[info.base] || [];
      for (var ui = 0; ui < um.length; ui++) {
        if (um[ui].name === word) {
          return { name: word, signature: '(' + um[ui].params + ') : ' + um[ui].ret, kind: 'method', desc: '', meta: '方法' };
        }
      }
      return null;
    }
    if (info.unityEnum && typeof UNITY_ENUM_MEMBERS !== 'undefined') {
      if ((UNITY_ENUM_MEMBERS[info.base] || []).indexOf(word) >= 0) {
        return { name: word, kind: 'field', typeName: info.base, meta: '枚举成员' };
      }
      return null;
    }
    if (info.members) {
      var resolveType = type => substituteTypeParams(type, info.typeParams, genericArgsOf(info.typeName));
      if (info.members._methods && info.members._methods[word]) {
        var mm = visibleMethod(info.members._methods[word], enclosingClassName(text, offset) === info.base, !!info.staticOnly);
        if (!mm) return null;
        return { name: word, signature: '(' + resolveType(mm.params) + ') : ' + resolveType(mm.ret), kind: 'method', desc: mm.doc || '', meta: '方法' };
      }
      if (info.members._fields && info.members._fields[word]) {
        return { name: word, kind: 'field', typeName: resolveType(info.members._fields[word]), desc: (info.members._docs && info.members._docs[word]) || '', meta: '字段' };
      }
      return null;
    }
    var tm = TYPE_MEMBERS[info.base];
    if (!tm) return null;
    var genericArgs = genericArgsOf(info.typeName);
    var i;
    for (i = 0; i < tm.fields.length; i++) {
      if (tm.fields[i].name === word) {
        var ft = concreteGenericType(tm.fields[i].type, genericArgs);
        return { name: word, kind: 'field', typeName: ft, desc: tm.fields[i].desc || '字段' };
      }
    }
    for (i = 0; i < tm.methods.length; i++) {
      if (tm.methods[i].name === word) {
        var tail = text.slice(offset - pos.ch + found.end, offset - pos.ch + found.line.length).trimStart();
        var output = tail.startsWith('<') ? genericArgsOf(tail)[0] : undefined;
        var ret = concreteGenericType(tm.methods[i].ret, genericArgs, output);
        return { name: word, signature: '(' + tm.methods[i].params + ') : ' + ret, kind: 'method', desc: tm.methods[i].desc || '方法' };
      }
    }
    return null;
  }

  var arg = argumentInfoAt(text, editor.indexFromPos(pos));
  if (arg) return arg;
  if (/^-?\d+(?:\.\d+)?$/.test(word)) {
    return { name: word, kind: 'literal', typeName: word.indexOf('.') >= 0 ? '长小数' : '整数', desc: '字面量' };
  }
  if (/^\s*引\s*$/.test(found.line.slice(0, found.start))) {
    return { name: word, kind: 'import', desc: '引入的同目录文件' };
  }
  var param = parameterAt(text, word, editor.indexFromPos(pos));
  if (param) {
    return {
      name: word,
      signature: ' : ' + param.type,
      kind: 'parameter',
      desc: param.kind + ' ' + param.func + ' 的参数' + (param.mode ? '（' + param.mode + '）' : ''),
      meta: '参数'
    };
  }
  if (types[word]) return { name: word, kind: 'type', desc: types[word]._doc || '自定义类型', meta: '成员 ' + types[word].length + ' 个' };
  var owner = enclosingClassName(text, editor.indexFromPos(pos));
  if (owner) {
    var own = classMembers(text, types, owner);
    if (own._methods && own._methods[word]) {
      var om = own._methods[word];
      return { name: word, signature: '(' + om.params + ') : ' + om.ret, kind: 'method', desc: om.doc || '', meta: '方法 · ' + owner };
    }
    if (own._fields && own._fields[word]) {
      return { name: word, kind: 'field', typeName: own._fields[word], desc: (own._docs && own._docs[word]) || '', meta: '字段 · ' + owner };
    }
  }
  if (HINT_TYPE_NAMES.indexOf(word) >= 0) return { name: word, kind: 'type', desc: '内建类型' };
  if (HINT_DETAIL[word] !== undefined) {
    return { name: word, signature: '(' + HINT_DETAIL[word] + ')', kind: 'builtin', desc: HINT_DESC[word] || '内建函数', meta: '内建函数' };
  }
  var funcs = scanFunctions(text);
  if (funcs[word]) return { name: word, signature: '(' + funcs[word].params + ') : ' + funcs[word].ret, kind: 'function', desc: funcs[word].doc || '', meta: '函数' };
  var unityFunction = unityFunctionHint(sourceScans(text).unity, word);
  if (unityFunction) return { name: word, signature: '(' + unityFunction.params + ') : ' + unityFunction.ret, kind: 'unity-function', desc: 'Unity 全局函数', meta: 'Unity 函数' };
  var vt = detectReceiverType(text, word, editor.indexFromPos(pos));
  if (vt) return { name: word, kind: 'variable', typeName: vt, desc: '', meta: '变量' };
  if (sourceScans(text).unity) {
    if (typeof UNITY_DELEGATES !== 'undefined' && Object.hasOwn(UNITY_DELEGATES, word))
      return { name: word, kind: 'type', signature: UNITY_DELEGATES[word], meta: 'Unity 委托' };
    if (typeof UNITY_ENUM_MEMBERS !== 'undefined' && Object.hasOwn(UNITY_ENUM_MEMBERS, word))
      return { name: word, kind: 'type', meta: 'Unity 枚举', desc: UNITY_ENUM_MEMBERS[word].join('、') };
    if (typeof UNITY_TYPE_MEMBERS !== 'undefined' && Object.hasOwn(UNITY_TYPE_MEMBERS, word))
      return { name: word, kind: 'type', meta: 'Unity 类', desc: '成员 ' + UNITY_TYPE_MEMBERS[word].length + ' 个' };
  }
  if (HINT_WORDS.indexOf(word) >= 0) return { name: word, kind: 'word', desc: '', meta: '关键字' };
  return null;
}

function hideCallSignature(editor) {
  var state = editor.state.csaySignature;
  if (!state) return;
  editor.state.csaySignature = null;
  clearTimeout(state.timer);
  state.request?.abort();
  state.tip?.remove();
}

function renderCallSignature(editor, state) {
  var help = state.help;
  var sig = help.signatures[state.index];
  var tip = state.tip;
  if (!tip) {
    tip = state.tip = document.createElement('div');
    tip.className = 'hint-tip csay-signature-help';
    tip.setAttribute('role', 'status');
    document.body.appendChild(tip);
  }
  tip.textContent = '';
  var selected = sig.parameters[sig.activeParameter];
  var start = selected ? sig.label.indexOf(selected.label, sig.label.indexOf('(') + 1) : -1;
  if (start >= 0) {
    var strong = document.createElement('strong');
    strong.textContent = selected.label;
    tip.append(sig.label.slice(0, start), strong, sig.label.slice(start + selected.label.length));
  } else tip.textContent = sig.label;
  if (sig.documentation) {
    var doc = document.createElement('div');
    doc.className = 'hint-tip-desc';
    doc.textContent = sig.documentation;
    tip.appendChild(doc);
  }
  if (help.signatures.length > 1) {
    var counter = document.createElement('small');
    counter.textContent = (state.index + 1) + ' / ' + help.signatures.length + '　Ctrl+Shift+Space 切换重载';
    tip.appendChild(counter);
  }
  tip.style.display = 'block';
  var rect = editor.cursorCoords(null, 'window');
  var left = Math.min(rect.left, window.innerWidth - tip.offsetWidth - 8);
  var top = rect.top - tip.offsetHeight - 6;
  if (top < 8) top = rect.bottom + 6;
  tip.style.left = Math.max(8, left) + 'px';
  tip.style.top = Math.max(8, Math.min(top, window.innerHeight - tip.offsetHeight - 8)) + 'px';
}

async function showCallSignature(editor, manual) {
  var tab = editor.state.csayTab;
  if (!tab || tab.preview || editor.getMode().name !== 'csay' || editor.state.csayComposition ||
      editor.somethingSelected() || (!manual && !SETTINGS.signatureHelp)) return;
  var previous = editor.state.csaySignature;
  if (manual && previous?.tip && previous.revision === tab.checkRevision && csayHintLocationIsCurrent(editor, previous.location)) {
    previous.index = (previous.index + 1) % previous.help.signatures.length;
    renderCallSignature(editor, previous);
    return;
  }
  hideCallSignature(editor);
  var location = csayHintLocation(editor);
  var state = editor.state.csaySignature = { location, revision: tab.checkRevision, request: new AbortController() };
  var cursor = location.cursor;
  var path = tab.path;
  try {
    var response = await requestEditorSource(tab, location.doc.getValue(), state.request.signal,
      '/api/signature-help', { line: cursor.line, character: cursor.ch });
    if (editor.state.csaySignature !== state) return;
    if (!response.help || !editor.hasFocus() || tab.path !== path || editor.state.csayTab !== tab || tab.checkRevision !== state.revision ||
        !csayHintLocationIsCurrent(editor, location) || editor.state.completionActive?.widget) {
      hideCallSignature(editor);
      return;
    }
    hideHintTip();
    state.help = response.help;
    state.index = state.help.activeSignature;
    renderCallSignature(editor, state);
  } catch (error) {
    if (editor.state.csaySignature !== state) return;
    hideCallSignature(editor);
    if (manual) setStatus(error.message, 'err');
    else console.warn('参数提示加载失败', error);
  }
}

function queueCallSignature(editor, input) {
  var continuing = !!editor.state.csaySignature && !/[;；{}｛｝\n]/.test(input);
  hideCallSignature(editor);
  if (!SETTINGS.signatureHelp || !input || (!continuing && !/[(（,，、:：]$/.test(input)) ||
      editor.getMode().name !== 'csay' || editor.state.csayComposition) return;
  var state = editor.state.csaySignature = { location: csayHintLocation(editor) };
  state.timer = setTimeout(function () {
    if (editor.state.csaySignature !== state) return;
    if (editor.hasFocus() && !editor.state.completionActive?.widget && csayHintLocationIsCurrent(editor, state.location)) showCallSignature(editor, false);
    else hideCallSignature(editor);
  }, 65);
}

var codeHover = null;
function cancelCodeHover() {
  if (!codeHover) return;
  clearTimeout(codeHover.timer);
  codeHover.request?.abort();
  codeHover = null;
}

async function resolveCallHover(state, item, position, callee) {
  if (codeHover !== state) return;
  var { tab, doc, generation, revision } = state;
  if (tab.checkRevision !== revision || !doc.isClean(generation)) return;
  state.request = new AbortController();
  try {
    var { help } = await requestEditorSource(tab, doc.getValue(), state.request.signal, '/api/signature-help', position);
    if (codeHover !== state || tab.checkRevision !== revision || !doc.isClean(generation)) return;
    var sig = help?.signatures[help.activeSignature];
    if (sig) {
      var label = !callee && sig.parameters[sig.activeParameter]?.label;
      item = label ? { name: label, desc: sig.label, meta: sig.documentation }
        : { name: sig.label, desc: sig.documentation, meta: help.signatures.length > 1 ? help.signatures.length + ' 个重载' : '' };
    }
  } catch (error) {
    if (codeHover !== state || tab.checkRevision !== revision || !doc.isClean(generation)) return;
    console.warn('调用信息加载失败', error);
  }
  if (item) renderCodeHover(item, state);
}

function showCodeHover(editor, event) {
  if (editor.state.csaySignature?.tip) return;
  if (typeof SETTINGS !== 'undefined' && !SETTINGS.hover) { hideHintTip(); return; }
  if (document.querySelector('.CodeMirror-hints')) { hideHintTip(); return; }
  var pos = editor.coordsChar({ left: event.clientX, top: event.clientY });
  var found = codeWordAt(editor, pos);
  if (!found || !editor.state.csayTab) { hideHintTip(); return; }
  var tab = editor.state.csayTab, doc = editor.getDoc();
  var key = pos.line + ':' + found.start;
  if (codeHover?.doc === doc && codeHover.key === key && codeHover.revision === tab.checkRevision &&
      doc.isClean(codeHover.generation)) return;
  hideHintTip();
  var item = codeHoverItem(editor, pos);
  var open = /^[ \t]*[(（]/.exec(found.line.slice(found.end));
  if (!item && !open) return;
  var state = codeHover = { tab, doc, generation: doc.changeGeneration(), revision: tab.checkRevision,
    key, clientX: event.clientX, clientY: event.clientY };
  if (open || item.argument) {
    // 鼠标停在调用处才解析重载，快速划过不发请求。
    var position = { line: pos.line, character: open ? found.end + open[0].length : found.start };
    state.timer = setTimeout(function () { resolveCallHover(state, item, position, !!open); }, 120);
    return;
  }
  renderCodeHover(item, state);
}

function renderCodeHover(item, event) {
  var tip = ensureHintTip();
  tip.textContent = '';
  hintTipLine(item.name + (item.signature || ''), 'hint-tip-title');
  if (item.desc) {
    var descLines = String(item.desc).split('\n');
    for (var di = 0; di < descLines.length; di++) hintTipLine(descLines[di], 'hint-tip-desc');
  }
  if (item.typeName) hintTipLine('类型：' + item.typeName, 'hint-tip-meta');
  if (item.meta) hintTipLine(item.meta, 'hint-tip-meta');
  tip.style.display = 'block';
  var left = event.clientX + 14;
  var top = event.clientY + 16;
  if (left + tip.offsetWidth > window.innerWidth - 8) left = window.innerWidth - tip.offsetWidth - 8;
  if (left < 8) left = 8;
  if (top + tip.offsetHeight > window.innerHeight - 8) top = event.clientY - tip.offsetHeight - 10;
  if (top < 8) top = 8;
  tip.style.left = left + 'px';
  tip.style.top = top + 'px';
}

function bindEditorAssist(editor) {
  var wrapper = editor.getWrapperElement();
  bindCsayEditing(editor);
  editor.on('focus', scheduleSymbolHighlights);
  editor.on('cursorActivity', scheduleSymbolHighlights);
  editor.on('swapDoc', function () { clearSymbolHighlights(editor); scheduleSymbolHighlights(editor); });
  editor.on('viewportChange', paintSymbolHighlights);
  editor.addKeyMap({ 'Shift-Ctrl-Space': function (cm) { cm.closeHint(); showCallSignature(cm, true); } });
  editor.on('cursorActivity', function () {
    var state = editor.state.csaySignature;
    if (state && !csayHintLocationIsCurrent(editor, state.location)) hideCallSignature(editor);
  });
  function clearEditorHover() {
    if (codeHover?.tab === editor.state.csayTab || codeHover?.doc === editor.getDoc()) hideHintTip();
  }
  editor.on('changes', clearEditorHover);
  editor.on('swapDoc', function () { hideHintTip(); hideCallSignature(editor); });
  editor.on('blur', hideCallSignature);
  bindBraceGuides(editor);
  editor.on('gutterClick', function (_, line, gutter, event) {
    if (event.button !== 0 || gutter !== 'CodeMirror-linenumbers') return;
    var end = line < editor.lastLine() ? CodeMirror.Pos(line + 1, 0) : CodeMirror.Pos(line, editor.getLine(line).length);
    editor.setSelection(CodeMirror.Pos(line, 0), end);
    editor.focus();
  });
  editor.on('scroll', function () {
    hideCallSignature(editor);
    hideHintTip();
    hideProblemHover();
  });
  wrapper.addEventListener('mousemove', function (event) {
    if (!showProblemHover(editor, event) && !editor.state.csayTab?.preview && SETTINGS.hover) {
      showCodeHover(editor, event);
    } else {
      hideHintTip();
    }
  });
  wrapper.addEventListener('mouseleave', function () {
    hideHintTip();
    queueHideProblemHover();
  });
}
