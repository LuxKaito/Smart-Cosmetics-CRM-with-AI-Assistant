// Chạy: node --test tools/seed
const test = require('node:test');
const assert = require('node:assert/strict');
const { reconcileVariantStock } = require('./variants-backfill');

test('reconcileVariantStock: thiếu thì trừ biến thể mặc định trước, rồi các biến thể sau, không dưới 0', () => {
  // SP002062: tồn kho sản phẩm 2 (20 đang giữ), biến thể 22 -> 2.
  assert.deepEqual(reconcileVariantStock([20, 2], 2), [0, 2]);
  assert.deepEqual(reconcileVariantStock([5, 10, 3], 9), [0, 6, 3]);
  assert.deepEqual(reconcileVariantStock([22], 21), [21]);
});

test('reconcileVariantStock: thừa thì cộng vào biến thể mặc định; đã khớp thì giữ nguyên', () => {
  assert.deepEqual(reconcileVariantStock([1, 4], 8), [4, 4]);
  assert.deepEqual(reconcileVariantStock([4, 68], 72), [4, 68]);
});

test('reconcileVariantStock: số âm trong dữ liệu coi là 0; không có biến thể thì không làm gì', () => {
  assert.deepEqual(reconcileVariantStock([-2, 5], 5), [0, 5]);
  assert.deepEqual(reconcileVariantStock([], 5), []);
});
