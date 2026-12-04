// 限制 Myers 搜索的工作量，避免大段重写阻塞编辑器。
function timelineEdits(before, after) {
  if (!before.length) return after.map(function () { return '+'; });
  if (!after.length) return before.map(function () { return '-'; });
  var maxDistance = Math.min(before.length + after.length, 256);
  var offset = maxDistance + 1;
  var frontier = new Int32Array(2 * offset + 1).fill(-1);
  var trace = [];
  var remainingMatches = 4000000;
  frontier[offset + 1] = 0;
  for (var distance = 0; distance <= maxDistance; distance++) {
    for (var diagonal = -distance; diagonal <= distance; diagonal += 2) {
      var index = offset + diagonal;
      var down = diagonal === -distance || (diagonal !== distance && frontier[index - 1] < frontier[index + 1]);
      var x = down ? frontier[index + 1] : frontier[index - 1] + 1;
      var y = x - diagonal;
      while (x < before.length && y < after.length && before[x] === after[y]) {
        x++;
        y++;
        remainingMatches--;
        if (!remainingMatches) break;
      }
      frontier[index] = x;
      if (x === before.length && y === after.length) return backtrackTimelineEdits(trace, offset, x, y);
      if (!remainingMatches) break;
    }
    if (!remainingMatches) break;
    trace.push(frontier.slice());
  }
  return before.map(function () { return '-'; }).concat(after.map(function () { return '+'; }));
}

function backtrackTimelineEdits(trace, offset, x, y) {
  var edits = [];
  for (var distance = trace.length; distance > 0; distance--) {
    var frontier = trace[distance - 1];
    var diagonal = x - y;
    var index = offset + diagonal;
    var down = diagonal === -distance || (diagonal !== distance && frontier[index - 1] < frontier[index + 1]);
    var previousDiagonal = diagonal + (down ? 1 : -1);
    var previousX = frontier[offset + previousDiagonal];
    var previousY = previousX - previousDiagonal;
    while (x > previousX && y > previousY) { edits.push('='); x--; y--; }
    edits.push(down ? '+' : '-');
    x = previousX;
    y = previousY;
  }
  while (x > 0 && y > 0) { edits.push('='); x--; y--; }
  return edits.reverse();
}

function timelineDiffRows(beforeText, afterText) {
  var before = beforeText ? beforeText.split(/\r\n?|\n/) : [];
  var after = afterText ? afterText.split(/\r\n?|\n/) : [];
  var start = 0;
  var beforeEnd = before.length;
  var afterEnd = after.length;
  while (start < Math.min(beforeEnd, afterEnd) && before[start] === after[start]) start++;
  if (start === beforeEnd && start === afterEnd) return [];
  while (beforeEnd > start && afterEnd > start && before[beforeEnd - 1] === after[afterEnd - 1]) {
    beforeEnd--;
    afterEnd--;
  }
  var edits = timelineEdits(before.slice(start, beforeEnd), after.slice(start, afterEnd));
  var rows = [];
  var left = start;
  var right = start;
  function context(oldIndex, newIndex, count) {
    var head = Math.min(count, 3);
    var tail = count > 8 ? 3 : count - head;
    for (var index = 0; index < head; index++) rows.push({ left: oldIndex + index, right: newIndex + index });
    if (count > head + tail) rows.push({ gap: count - head - tail });
    for (var index = count - tail; index < count; index++) rows.push({ left: oldIndex + index, right: newIndex + index });
  }
  context(0, 0, start);
  for (var index = 0; index < edits.length;) {
    var end = index;
    if (edits[index] === '=') {
      while (end < edits.length && edits[end] === '=') end++;
      var count = end - index;
      context(left, right, count);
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
        rows.push({ left: oldIndex, right: newIndex, changed: changed });
      }
      left += removed;
      right += added;
    }
    index = end;
  }
  context(beforeEnd, afterEnd, before.length - beforeEnd);
  return rows.map(function (row) {
    if (row.left != null) row.before = before[row.left];
    if (row.right != null) row.after = after[row.right];
    return row;
  });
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
  if (!rows.length) {
    container.textContent = '两边内容相同';
    return;
  }
  var nextRow = 0;
  var more = document.createElement('button');
  more.type = 'button';
  more.className = 'timeline-diff-more';
  more.textContent = '显示更多';
  more.addEventListener('click', appendRows);
  function appendRows() {
    var batch = document.createDocumentFragment();
    var end = Math.min(nextRow + 400, rows.length);
    for (; nextRow < end; nextRow++) {
      var data = rows[nextRow];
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
    more.remove();
    container.appendChild(batch);
    if (nextRow < rows.length) container.appendChild(more);
  }
  appendRows();
}
