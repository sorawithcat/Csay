// 编译器、编辑器和手册高亮共用的源码字符规则。
(function () {
  const nameStart = '[A-Za-z_\\p{Script=Han}]';
  const namePart = '[A-Za-z_0-9\\p{Script=Han}]';
  const identifier = nameStart + namePart + '*';
  const codeAliases = {
    '（': '(', '）': ')', '｛': '{', '｝': '}', '「': '{', '」': '}',
    '【': '[', '】': ']', '［': '[', '］': ']', '，': ',', '、': ',',
    '；': ';', '。': ';', '：': ':', '＝': '=', '＋': '+', '－': '-',
    '＊': '*', '／': '/', '＜': '<', '＞': '>', '《': '<', '》': '>',
    '！': '!', '％': '%', '＆': '&', '｜': '|', '？': '?', '．': '.', '×': '*', '÷': '/'
  };
  const digit = /[0-9０-９]/;
  function halfwidthNumber(value) {
    return value.replace(/[０-９．]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) - 0xfee0));
  }

  const rules = { nameStart, namePart, identifier, codeAliases, digit, halfwidthNumber };
  if (typeof module === 'object' && module.exports) module.exports = rules;
  else globalThis.CsayLexical = rules;
})();
