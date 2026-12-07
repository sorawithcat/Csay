function* timelineDiffRows(beforeText, afterText) {
  if (beforeText === afterText) return;
  var before = beforeText ? beforeText.split(/\r\n?|\n/) : [];
  var after = afterText ? afterText.split(/\r\n?|\n/) : [];
  var start = 0;
  var beforeEnd = before.length;
  var afterEnd = after.length;
  while (start < Math.min(beforeEnd, afterEnd) && before[start] === after[start]) start++;
  if (start === beforeEnd && start === afterEnd) return;
  while (beforeEnd > start && afterEnd > start && before[beforeEnd - 1] === after[afterEnd - 1]) {
    beforeEnd--;
    afterEnd--;
  }
  var edits = CsayTimelineEdits(before.slice(start, beforeEnd), after.slice(start, afterEnd));
  var left = start;
  var right = start;
  function* context(oldIndex, newIndex, count) {
    var head = Math.min(count, 3);
    var tail = count > 8 ? 3 : count - head;
    for (var index = 0; index < head; index++) yield row(oldIndex + index, newIndex + index);
    if (count > head + tail) yield { gap: count - head - tail };
    for (var index = count - tail; index < count; index++) yield row(oldIndex + index, newIndex + index);
  }
  function row(oldIndex, newIndex, changed) {
    return { left: oldIndex, right: newIndex, before: before[oldIndex], after: after[newIndex], changed: changed };
  }
  yield* context(0, 0, start);
  for (var index = 0; index < edits.length;) {
    var end = index;
    if (edits[index] === '=') {
      while (end < edits.length && edits[end] === '=') end++;
      var count = end - index;
      yield* context(left, right, count);
      left += count;
      right += count;
    } else {
      var removed = 0;
      var added = 0;
      while (end < edits.length && edits[end] !== '=') {
        if (edits[end++] === '-') removed++;
        else added++;
      }
      for (var pair = 0; pair < Math.max(removed, added); pair++) {
        var oldIndex = pair < removed ? left + pair : null;
        var newIndex = pair < added ? right + pair : null;
        var changed = oldIndex == null || newIndex == null || before[oldIndex] !== after[newIndex];
        yield row(oldIndex, newIndex, changed);
      }
      left += removed;
      right += added;
    }
    index = end;
  }
  yield* context(beforeEnd, afterEnd, before.length - beforeEnd);
}

function timelineDiffCell(index, text, type, changedPart) {
  var cell = document.createElement('div');
  cell.className = 'timeline-diff-cell' + (index == null ? ' blank' : type ? ' ' + type : '');
  var gutter = document.createElement('span');
  gutter.className = 'timeline-diff-gutter';
  if (index != null) gutter.textContent = String(index + 1);
  cell.appendChild(gutter);
  var code = document.createElement('code');
  code.dataset.operator = type === 'removed' ? '−' : type === 'added' ? '+' : '';
  if (index != null) {
    if (changedPart && changedPart[1]) {
      var mark = document.createElement('mark');
      mark.textContent = changedPart[1];
      code.append(changedPart[0], mark, changedPart[2]);
    } else code.textContent = text;
  }
  cell.appendChild(code);
  return cell;
}

function timelineChangedParts(before, after) {
  var left = Array.from(before);
  var right = Array.from(after);
  var start = 0;
  var leftEnd = left.length;
  var rightEnd = right.length;
  while (start < Math.min(leftEnd, rightEnd) && left[start] === right[start]) start++;
  while (leftEnd > start && rightEnd > start && left[leftEnd - 1] === right[rightEnd - 1]) {
    leftEnd--;
    rightEnd--;
  }
  var prefix = left.slice(0, start).join('');
  var suffix = left.slice(leftEnd).join('');
  return [[prefix, left.slice(start, leftEnd).join(''), suffix], [prefix, right.slice(start, rightEnd).join(''), suffix]];
}

function renderTimelineDiffLines(container, before, after) {
  container.replaceChildren();
  var rows = timelineDiffRows(before, after);
  var next = rows.next();
  if (next.done) {
    container.textContent = '两边内容相同';
    return;
  }
  var pageSize = 64;
  var more = document.createElement('button');
  more.type = 'button';
  more.className = 'timeline-diff-more';
  more.textContent = '显示更多';
  more.addEventListener('click', appendRows);
  function appendRows() {
    var batch = document.createDocumentFragment();
    for (var rendered = 0; rendered < pageSize && !next.done; rendered++, next = rows.next()) {
      var data = next.value;
      var row = document.createElement('div');
      if (data.gap) {
        row.className = 'timeline-diff-gap';
        row.textContent = '⋯ ' + data.gap + ' 行未修改';
      } else {
        row.className = 'timeline-diff-row';
        var parts = data.changed && data.left != null && data.right != null ? timelineChangedParts(data.before, data.after) : [];
        row.append(
          timelineDiffCell(data.left, data.before, data.changed && data.left != null ? 'removed' : '', parts[0]),
          timelineDiffCell(data.right, data.after, data.changed && data.right != null ? 'added' : '', parts[1])
        );
      }
      batch.appendChild(row);
    }
    pageSize = 200;
    more.remove();
    container.appendChild(batch);
    if (!next.done) container.appendChild(more);
  }
  appendRows();
}
