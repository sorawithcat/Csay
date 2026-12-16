// 诊断服务和网页共用同一份变量范围算法。位置按 LF、UTF-16 计，-1 表示顶层变量。
(function () {
  'use strict';
  const pageSize = 64;

  function shifted(row, offset) {
    return offset ? [row[0] + offset, row[1] < 0 ? -1 : row[1] + offset, row[2], row[3]] : row;
  }

  function appendPages(pages, rows, base) {
    // 均分新页，避免反复在分页边界增删一项产生大量单行页。
    const count = Math.ceil(rows.length / pageSize);
    let start = 0;
    for (let i = 1; i <= count; i++) {
      const end = Math.floor(rows.length * i / count);
      const items = count === 1 ? rows : rows.slice(start, end);
      let last = -1;
      for (const row of items) last = row[1] < 0 ? Infinity : Math.max(last, row[1]);
      pages.push({ base: base + start, items, offset: 0, last });
      start = end;
    }
  }

  // 跨页复制只在首尾查页，两个版本的偏移合并后每一行最多调整一次。
  function copyRange(pages, pageIndex, start, end, shift, target, at) {
    while (start < end) {
      const { base, items, offset } = pages[pageIndex++];
      const limit = Math.min(end, base + items.length);
      while (start < limit) target[at++] = shifted(items[start++ - base], offset + shift);
    }
  }

  class VariableRows {
    constructor(rows) {
      this.pages = [];
      this.length = rows.length;
      appendPages(this.pages, rows, 0);
    }

    pageAt(index) {
      let lo = 0, hi = this.pages.length;
      while (lo < hi) {
        const mid = (lo + hi) >>> 1;
        const page = this.pages[mid];
        if (page.base + page.items.length <= index) lo = mid + 1;
        else hi = mid;
      }
      return lo;
    }

    at(index) {
      const page = this.pages[this.pageAt(index)];
      return shifted(page.items[index - page.base], page.offset);
    }

    lowerBound(position) {
      let lo = 0, hi = this.pages.length;
      while (lo < hi) {
        const mid = (lo + hi) >>> 1;
        const page = this.pages[mid];
        if (page.items[page.items.length - 1][0] + page.offset < position) lo = mid + 1;
        else hi = mid;
      }
      const page = this.pages[lo];
      if (!page) return this.length;
      lo = 0;
      hi = page.items.length;
      while (lo < hi) {
        const mid = (lo + hi) >>> 1;
        if (page.items[mid][0] + page.offset < position) lo = mid + 1;
        else hi = mid;
      }
      return page.base + lo;
    }

    updated(edit) {
      if (!edit) return this;
      if (!this.length) return new VariableRows(edit.rows);
      const { start, remove, rows, offset } = edit;
      const end = start + remove;
      const change = rows.length - remove;
      let first = Math.min(this.pageAt(start), this.pages.length - 1);
      let after = Math.min(this.pageAt(end) + 1, this.pages.length);
      if ((this.pages[after]?.base ?? this.length) - this.pages[first].base + change < pageSize / 2) {
        if (first) first--;
        else if (after < this.pages.length) after++;
      }
      const base = this.pages[first].base;
      const limit = this.pages[after]?.base ?? this.length;
      const middle = new Array(limit - base + change);
      copyRange(this.pages, first, base, start, 0, middle, 0);
      for (let i = 0; i < rows.length; i++) middle[start - base + i] = rows[i];
      copyRange(this.pages, this.pageAt(end), end, limit, offset, middle, start - base + rows.length);
      const next = new VariableRows([]);
      next.length = this.length + change;
      next.pages = this.pages.slice(0, first);
      appendPages(next.pages, middle, base);
      // 后续页仅调整两个偏移。新表不引用旧表，旧的行数据可以独立释放。
      for (let i = after; i < this.pages.length; i++) {
        const page = this.pages[i];
        next.pages.push(change || offset
          ? { base: page.base + change, items: page.items, offset: page.offset + offset, last: page.last }
          : page);
      }
      return next;
    }

    visible(cursor, visit) {
      for (const { items, offset, last } of this.pages) {
        if (items[0][0] + offset > cursor) break;
        if (last + offset < cursor) continue;
        for (const row of items) {
          const start = row[0] + offset;
          if (start > cursor) return;
          const end = row[1] < 0 ? -1 : row[1] + offset;
          if (end < 0 || end >= cursor) visit(start, end, row[2], row[3]);
        }
      }
    }

    toArray() {
      const rows = new Array(this.length);
      copyRange(this.pages, 0, 0, this.length, 0, rows, 0);
      return rows;
    }
  }

  if (typeof module === 'object' && module.exports) module.exports = VariableRows;
  else globalThis.CsayVariableRows = VariableRows;
})();
