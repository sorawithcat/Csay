// Csay 编辑器：状态与编辑器实例
var cmhost = document.getElementById('cmhost');
var tabsEl = document.getElementById('tabs');
var panelCmhost = document.getElementById('panelCmhost');
var panelTabsEl = document.getElementById('panelTabs');
var treeEl = document.getElementById('tree');
var folderTitle = document.getElementById('folderTitle');
var statusEl = document.getElementById('status');
var welcome = document.getElementById('welcome');
var modal = document.getElementById('modal');
var modalTitle = document.getElementById('modalTitle');
var modalMsg = document.getElementById('modalMsg');
var modalInput = document.getElementById('modalInput');
var projectModal = document.getElementById('projectModal');
var ctxmenu = document.getElementById('ctxmenu');

var TABS = [];
var ACTIVE = -1;
var FILE = '';
var WORKSPACE = '';
var TREE_ROOT = '';
var TREE = null;
var SELECTED = null;
var FILTER = '';
var PROJECT = null;
var PROJECT_PATH = '';
var PROJECT_EXISTS = false;
var LAST_PROJECT_ERROR = '';
var SESSION_KEY = 'csay.editor.session.v1';
var modalResolve = null;
var modalInputMode = false;
var loading = false;

var csayQuotePairs = CsayHighlight.quotePairs;
var csayCodeAliases = CsayLexical.codeAliases;
var csayNameBefore = new RegExp(CsayLexical.identifier + '$', 'u');
var csayNames = new RegExp(CsayLexical.identifier, 'gu');

function csayIdentifierAt(line, column) {
  csayNames.lastIndex = 0;
  var match;
  while ((match = csayNames.exec(line)) && match.index <= column) {
    if (column <= csayNames.lastIndex) return { word: match[0], start: match.index, end: csayNames.lastIndex };
  }
  return null;
}

function csayReceiverBefore(text) {
  var source = text.trimEnd();
  var literal = /(?:["“＂](?:\\.|[^"”＂\\])*["”＂]|[-－]?[0-9０-９]+(?:[.．][0-9０-９]+)?)$/u.exec(source);
  var name = csayNameBefore.exec(source);
  if (name && (!literal || name.index <= literal.index)) return name[0];
  return literal ? CsayLexical.halfwidthNumber(literal[0]).replace(/^－/, '-') : '';
}

CodeMirror.defineMode('csay', function () {
  var bracketClosers = { '(': ')', '[': ']', '{': '}' };
  var bracketColorCount = 5;

  function unwindInterpolationBrackets(state, depth) {
    var opening = null;
    while (state.bracket && state.bracket.interpolationDepth > depth) {
      if (state.bracket.interpolation) opening = state.bracket;
      state.bracket = state.bracket.parent;
    }
    return opening;
  }

  function bracketStyle(state, stream, type) {
    var interpolation = type === 'interpolation';
    if (type && !interpolation) return type;
    var ch = stream.string[stream.start];
    var normalized = csayCodeAliases[ch] || ch;
    var closer = bracketClosers[normalized];
    var opening;
    if (closer) {
      // CodeMirror 会缓存行状态。栈节点保留原值，后续扫描只移动栈顶。
      var parent = state.bracket;
      opening = state.bracket = {
        parent: parent,
        closer: closer,
        color: parent ? (parent.color + 1) % bracketColorCount : 0,
        interpolation: interpolation,
        interpolationDepth: state.interpolations.length,
        guideIndent: closer === '}' && !interpolation && !state.interpolations.length ? stream.indentation() : null,
        column: stream.start
      };
    } else if (interpolation) {
      opening = unwindInterpolationBrackets(state, state.interpolations.length);
    } else if (state.bracket?.closer === normalized && !state.bracket.interpolation) {
      opening = state.bracket;
      state.bracket = opening.parent;
    }
    if (!opening) return type;
    return (interpolation ? 'interpolation ' : '') + 'rainbow-bracket-' + opening.color;
  }

  return {
    startState: function () {
      var state = CsayHighlight.startState();
      state.bracket = null;
      return state;
    },
    blankLine: function (state) {
      unwindInterpolationBrackets(state, 0);
      CsayHighlight.startLine(state);
    },
    token: function (stream, state) {
      if (stream.sol()) unwindInterpolationBrackets(state, 0);
      var start = stream.pos;
      var token = CsayHighlight.readToken(stream.string, start, state);
      stream.pos = token.end;
      if (token.quoteColor !== undefined) return 'string rainbow-quote-' + token.quoteColor;
      return token.end === start + 1 ? bracketStyle(state, stream, token.type) : token.type;
    }
  };
});

function createDockEditor(host) {
  var editor = CodeMirror(host, {
    value: '',
    mode: 'csay',
    indentWithTabs: false,
    theme: 'csay'
  });
  editor.state.csayTab = null;
  return editor;
}

var mainEditor = createDockEditor(cmhost);
var panelEditor = null;
var cm = mainEditor;

// 类型提示使用等长的代码副本，保留光标偏移和字面内容。
function editorAnalysisText(text, maskLiterals) {
  var punctuation = new RegExp('[' + Object.keys(csayCodeAliases).join('') + ']', 'g');
  if (!maskLiterals && text.search(punctuation) < 0 && !/[０-９]/.test(text)) return text;
  var state = CsayHighlight.startState();
  return text.split('\n').map(function (line) {
    var pieces = [];
    for (var start = 0; start < line.length;) {
      var { end, type } = CsayHighlight.readToken(line, start, state);
      var value = line.slice(start, end);
      var literal = type === 'string' || type === 'interpolation' || (maskLiterals && state.interpolations.length > 0);
      if (type === 'comment' || literal) {
        pieces.push(maskLiterals ? value.replace(/[^\t ]/g, ' ') : value);
      } else {
        pieces.push(type === 'number' ? CsayLexical.halfwidthNumber(value) : value.replace(punctuation, function (ch) { return csayCodeAliases[ch]; }));
      }
      start = end;
    }
    return pieces.join('');
  }).join('\n');
}
