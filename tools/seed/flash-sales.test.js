// Chạy: node --test tools/seed
const test = require('node:test');
const assert = require('node:assert/strict');
const { flashPriceFor, pickProducts, quotaFor, toFlashItem, windowFor } = require('./flash-sales');

const row = (code, overrides = {}) => ({
  id: String(Number(code.replace(/\D/g, ''))),
  code,
  name: code,
  sale_price: 159_000,
  stock_quantity: 10,
  rating_avg: '4.80',
  review_count: 10,
  sold_count: 100,
  is_active: true,
  category: 'Chăm Sóc Da Mặt',
  variants_same_price: true,
  ...overrides,
});

test('flashPriceFor: khoảng 70% giá thường, làm tròn tới nghìn, luôn thấp hơn hẳn giá thường', () => {
  assert.equal(flashPriceFor(159_000), 111_000);
  assert.equal(flashPriceFor(100_000), 70_000);
  assert.equal(flashPriceFor(2_500), 2_000);
  for (const regular of [1_500, 12_345, 99_999, 3_788_000]) {
    const price = flashPriceFor(regular);
    assert.ok(price > 0 && price < regular && price % 1000 === 0, `${regular} -> ${price}`);
  }
});

test('flashPriceFor: giá quá thấp (làm tròn ra 0 hoặc không thấp hơn) hoặc không hợp lệ thì null', () => {
  assert.equal(flashPriceFor(1_000), null);
  assert.equal(flashPriceFor(500), null);
  assert.equal(flashPriceFor(0), null);
  assert.equal(flashPriceFor('abc'), null);
});

test('quotaFor: 30–200, bước 10, cố định theo mã', () => {
  for (let index = 1; index <= 300; index += 1) {
    const quota = quotaFor(`SP${String(index).padStart(6, '0')}`);
    assert.ok(quota >= 30 && quota <= 200 && quota % 10 === 0, `${index} -> ${quota}`);
  }
  assert.equal(quotaFor('SP000123'), quotaFor('SP000123'));
  assert.notEqual(quotaFor('SP000001'), quotaFor('SP000002'));
});

test('windowFor: từ đầu giờ hiện tại tới +3 ngày; chạy lại trong cùng giờ ra cùng khung', () => {
  const { startsAt, endsAt } = windowFor(new Date('2026-11-29T08:42:17.123Z'));
  assert.equal(startsAt.toISOString(), '2026-11-29T08:00:00.000Z');
  assert.equal(endsAt.toISOString(), '2026-12-02T08:00:00.000Z');
  assert.equal(windowFor(new Date('2026-11-29T08:05:00.000Z')).startsAt.getTime(), startsAt.getTime());
});

test('pickProducts: chỉ sản phẩm đang bán, còn hàng, đúng nhóm danh mục, mọi biến thể cùng giá', () => {
  const picked = pickProducts([
    row('SP000001'),
    row('SP000002', { stock_quantity: 0 }),
    row('SP000003', { is_active: false }),
    row('SP000004', { variants_same_price: false }),
    row('SP000005', { category: 'Nước Hoa' }),
    row('SP000006', { sale_price: 1_000 }),
    // Nhận cả chuỗi dạng tách dấu.
    row('SP000007', { category: 'Trang Điểm'.normalize('NFD') }),
  ]);

  assert.deepEqual(
    picked.map((item) => item.code),
    ['SP000001', 'SP000007'],
  );
});

test('pickProducts: điểm đánh giá cao trước, hai nhóm xen kẽ, tối đa 12', () => {
  const rows = [];
  for (let index = 1; index <= 10; index += 1) {
    rows.push(row(`SP1000${String(index).padStart(2, '0')}`, { rating_avg: (4 + index / 10).toFixed(2) }));
    rows.push(
      row(`SP2000${String(index).padStart(2, '0')}`, {
        category: 'Trang Điểm',
        rating_avg: (4 + index / 10).toFixed(2),
      }),
    );
  }

  const picked = pickProducts(rows);

  assert.equal(picked.length, 12);
  assert.deepEqual(
    picked.slice(0, 4).map((item) => item.code),
    ['SP100010', 'SP200010', 'SP100009', 'SP200009'],
  );
});

test('pickProducts: một nhóm hết thì lấy tiếp nhóm còn lại', () => {
  const rows = [row('SP000001'), ...[2, 3, 4].map((index) => row(`SP00000${index}`, { category: 'Trang Điểm' }))];

  assert.equal(pickProducts(rows).length, 4);
});

test('toFlashItem: giá flash, suất cố định nhưng không vượt tồn kho, tối đa 2 mỗi đơn, thứ tự theo vị trí', () => {
  const item = toFlashItem(row('SP000123'), 3);

  assert.deepEqual(item, {
    productId: '123',
    productCode: 'SP000123',
    flashPrice: 111_000,
    quota: Math.min(quotaFor('SP000123'), 10),
    perOrderLimit: 2,
    sortOrder: 3,
  });
  assert.ok(item.flashPrice < 159_000);
});
