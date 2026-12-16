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

  const typeTestNames = ['整数', '长整数', '短整数', '字节', '有符号字节', '无符号短整数', '无符号整数',
    '无符号长整数', '浮点数', '长小数', '十进制', '真假', '文本', '字符', '空'];
  const containerNames = ['列表', '表', '字典', '集合', '队列', '栈'];
  function followsTypeTest(text, end = text.length) {
    let i = end;
    while (i && /\s/.test(text[i - 1])) i--;
    if (i === end || text[i - 1] !== '是' || i < 2) return false;
    return /[\s)）\]］】]/.test(text[i - 2]);
  }
  const logicWords = { '且': '两边都为真时为真', '或': '至少一边为真时为真' };
  const beforeOperand = new Set([...typeTestNames.filter(word => word !== '空'),
    '类', '结构', '接口', '委托', '枚举', '返回', '若', '否则若', '等待', '新', '无', '抛出', '情况', '引']);
  const wordPart = new RegExp(namePart, 'u');
  function followsOperand(text, end = text.length) {
    while (end && /[ \t　]/.test(text[end - 1])) end--;
    if (!end) return false;
    if (/[)）\]］】"”＂'’＇０-９\uDC00-\uDFFF]/.test(text[end - 1])) return true;
    let start = end;
    while (start && wordPart.test(text[start - 1])) start--;
    const word = text.slice(start, end);
    return !!word && !beforeOperand.has(word);
  }
  const rules = { nameStart, namePart, identifier, codeAliases, digit, halfwidthNumber, typeTestNames, containerNames, followsTypeTest,
    logicWords, followsOperand };
  if (typeof module === 'object' && module.exports) module.exports = rules;
  else globalThis.CsayLexical = rules;
})();
