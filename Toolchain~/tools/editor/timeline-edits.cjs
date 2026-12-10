(function () {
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

  if (typeof module === 'object' && module.exports) module.exports = timelineEdits;
  else globalThis.CsayTimelineEdits = timelineEdits;
})();
