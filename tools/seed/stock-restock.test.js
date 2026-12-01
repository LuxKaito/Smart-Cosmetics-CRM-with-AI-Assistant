// Chạy: node --test tools/seed
const test = require('node:test');
const assert = require('node:assert/strict');
const { targetStock, popularityRanks, summarize } = require('./stock-restock');

const ids = Array.from({ length: 5000 }, (_, index) => String(10000 + index));

test('khoảng 4% hết hàng, 8% sắp hết, còn lại đủ hàng và không quá 150', () => {
  const stocks = ids.map((id) => targetStock(id, 0.5, 10));
  const counts = summarize(stocks, 10);
  assert.ok(counts.out / counts.total > 0.03 && counts.out / counts.total < 0.05, `hết ${counts.out}`);
  assert.ok(counts.low / counts.total > 0.065 && counts.low / counts.total < 0.095, `sắp hết ${counts.low}`);
  assert.ok(stocks.every((value) => value >= 0 && value <= 150));
  assert.ok(stocks.filter((value) => value > 10).every((value) => value >= 20));
});

test('phân loại đang đủ hàng giữ nguyên số tồn (trừ khi rơi vào nhóm hết / sắp hết)', () => {
  const kept = ids.filter((id) => targetStock(id, 0.5, 10, 999) === 999).length;
  assert.ok(kept / ids.length > 0.85, `giữ ${kept}`);
  assert.ok(ids.every((id) => [0, 999].includes(targetStock(id, 0.5, 10, 999)) || targetStock(id, 0.5, 10, 999) <= 10));
});

test('cố định theo id; sản phẩm bán chạy được nhiều hàng hơn', () => {
  assert.equal(targetStock('12345', 0.3, 10), targetStock('12345', 0.3, 10));
  const average = (popularity) => {
    const ok = ids.map((id) => targetStock(id, popularity, 10)).filter((value) => value > 10);
    return ok.reduce((sum, value) => sum + value, 0) / ok.length;
  };
  assert.ok(average(1) > average(0) + 30);
});

test('hạng theo số đã bán: thấp nhất 0, cao nhất 1, cùng số bán cùng hạng', () => {
  const ranks = popularityRanks([
    { id: 1, sold_count: 5 },
    { id: 2, sold_count: 500 },
    { id: 3, sold_count: 50 },
    { id: 4, sold_count: 500 },
  ]);
  assert.equal(ranks.get('1'), 0);
  assert.equal(ranks.get('2'), 1);
  assert.equal(ranks.get('4'), 1);
  assert.equal(ranks.get('3'), 0.5);
});
