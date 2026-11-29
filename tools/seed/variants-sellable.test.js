// Chạy: node --test tools/seed
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {
  duplicateGroups,
  duplicateKey,
  isPlaceholderVariant,
  PRICE_SOURCE_ORDER_SQL,
  RESYNC_PRICES_SQL,
} = require('./variants-sellable');

test('isPlaceholderVariant: tên hàng tặng / tester / mã chưa giá (không dấu, không phân biệt hoa thường) hoặc giá < 1.000đ', () => {
  for (const title of [
    '1 Túi (HÀNG TẶNG KHÔNG BÁN)',
    'Tester 80ml ( KHÔNG BÁN )',
    '75ml TST ( MÃ KHÔNG BÁN )',
    '650mL ( MẪU MỚI ) CHƯA GIÁ',
    '10ml (chưa giá)',
    '30ml - Hàng Tặng Không Bán',
    'Aroma Flower (QÙA TẶNG KHÔNG BÁN) / 10ml',
    '50ml (khong ban)',
  ]) {
    assert.equal(isPlaceholderVariant(title, 100000), true, title);
  }
  assert.equal(isPlaceholderVariant('2ml', 1), true);
  assert.equal(isPlaceholderVariant('Chiết 10ml', 0), true);
  assert.equal(isPlaceholderVariant('15ml', 999), true);
  assert.equal(isPlaceholderVariant('15ml', null), true);
  // Không nhầm với tên bình thường.
  assert.equal(isPlaceholderVariant('15ml', 1000), false);
  assert.equal(isPlaceholderVariant('Testament Red / 6g', 189000), false);
  assert.equal(isPlaceholderVariant('TSTYLE 50ml', 189000), false);
  assert.equal(isPlaceholderVariant('Hàng tặng kèm hộp quà', 189000), true);
});

test('duplicateKey: bỏ hoa thường, khoảng trắng, dấu câu; giữ dấu tiếng Việt', () => {
  assert.equal(duplicateKey('EM15(Mã Mới)'), duplicateKey('EM15 (MÃ MỚI)'));
  assert.equal(duplicateKey('EM09 (Mã Mới )'), duplicateKey('EM09 (MÃ MỚI)'));
  assert.equal(duplicateKey('1 Miếng (Random)'), duplicateKey('1 Miếng (random)'));
  assert.notEqual(duplicateKey('Mã mới'), duplicateKey('Ma moi'));
});

test('duplicateGroups: chỉ trong cùng sản phẩm; giữ id nhỏ nhất (so số, không so chuỗi)', () => {
  const groups = duplicateGroups([
    { id: '13844', product_id: '1611', title: 'EM06 (MÃ MỚI)' },
    { id: '13820', product_id: '1611', title: 'EM06 (Mã Mới)' },
    { id: '9', product_id: '1611', title: 'EM07' },
    { id: '10', product_id: '1158', title: 'EM07' },
    { id: '12750', product_id: '1158', title: '1 Miếng (random)' },
    { id: '12749', product_id: '1158', title: '1 Miếng (Random)' },
  ]);
  assert.deepEqual(
    groups.map((group) => [group.productId, group.keep.id, group.merge.map((variant) => variant.id)]),
    [
      ['1611', '13820', ['13844']],
      ['1158', '12749', ['12750']],
    ],
  );
});

test('RESYNC_PRICES_SQL: cùng quy tắc nguồn giá với catalog (bán được và còn hàng trước, rồi bán được, rồi id)', () => {
  const source = fs.readFileSync(
    path.join(__dirname, '..', '..', 'apps/catalog/src/app/modules/product/utils/price-source.sql.ts'),
    'utf8',
  );
  const catalogOrder = /export const PRICE_SOURCE_ORDER_SQL = `([^`]+)`/.exec(source)?.[1];
  assert.equal(PRICE_SOURCE_ORDER_SQL, catalogOrder);
  assert.equal(
    PRICE_SOURCE_ORDER_SQL,
    '(is_sellable AND coalesce(sale_price, 0) > 0) DESC, (stock_quantity > 0) DESC, id',
  );
  assert.ok(RESYNC_PRICES_SQL.includes(`ORDER BY product_id, ${PRICE_SOURCE_ORDER_SQL}`));
});
