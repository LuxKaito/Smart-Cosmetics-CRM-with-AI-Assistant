// Chạy: node --test tools/seed
const test = require('node:test');
const assert = require('node:assert/strict');
const { chooseImage, planBackfill, chunk } = require('./order-image-backfill');

const lookup = {
  variantImages: new Map([
    ['10383', 'https://cdn.example/v-10383.png'],
    ['10384', null],
  ]),
  primaryImages: new Map([
    ['SP000005', 'https://cdn.example/sp5-primary.png'],
    ['SP000009', 'https://cdn.example/sp9-primary.png'],
  ]),
};

test('chooseImage: biến thể có ảnh → ảnh biến thể', () => {
  assert.equal(
    chooseImage({ product_code: 'SP000005', variant_id: '10383', image_snapshot: null }, lookup),
    'https://cdn.example/v-10383.png',
  );
});

test('chooseImage: biến thể không có ảnh → ảnh đại diện của sản phẩm', () => {
  assert.equal(
    chooseImage({ product_code: 'SP000005', variant_id: '10384', image_snapshot: '' }, lookup),
    'https://cdn.example/sp5-primary.png',
  );
  // Biến thể đã bị xoá khỏi catalog cũng rơi về ảnh đại diện.
  assert.equal(
    chooseImage({ product_code: 'SP000005', variant_id: '99999', image_snapshot: null }, lookup),
    'https://cdn.example/sp5-primary.png',
  );
});

test('chooseImage: dòng không có variant_id → ảnh đại diện', () => {
  assert.equal(
    chooseImage({ product_code: 'SP000009', variant_id: null, image_snapshot: null }, lookup),
    'https://cdn.example/sp9-primary.png',
  );
});

test('chooseImage: sản phẩm không có ảnh → null', () => {
  assert.equal(chooseImage({ product_code: 'SP000404', variant_id: null, image_snapshot: null }, lookup), null);
});

test('chooseImage: dòng đã có ảnh → bỏ qua (null), không ghi đè', () => {
  assert.equal(
    chooseImage(
      { product_code: 'SP000005', variant_id: '10383', image_snapshot: 'https://cdn.example/old.png' },
      lookup,
    ),
    null,
  );
  // Chuỗi chỉ có khoảng trắng coi như rỗng.
  assert.equal(
    chooseImage({ product_code: 'SP000009', variant_id: null, image_snapshot: '  ' }, lookup),
    'https://cdn.example/sp9-primary.png',
  );
});

test('planBackfill: danh sách cập nhật và các số đếm', () => {
  const lines = [
    { id: '1', product_code: 'SP000005', variant_id: '10383', image_snapshot: null },
    { id: '2', product_code: 'SP000005', variant_id: '10384', image_snapshot: null },
    { id: '3', product_code: 'SP000009', variant_id: null, image_snapshot: '' },
    { id: '4', product_code: 'SP000404', variant_id: null, image_snapshot: null },
    { id: '5', product_code: 'SP000005', variant_id: null, image_snapshot: 'https://cdn.example/kept.png' },
  ];
  const plan = planBackfill(lines, lookup);
  assert.deepEqual(plan.updates, [
    { id: '1', url: 'https://cdn.example/v-10383.png' },
    { id: '2', url: 'https://cdn.example/sp5-primary.png' },
    { id: '3', url: 'https://cdn.example/sp9-primary.png' },
  ]);
  assert.deepEqual(plan.counts, {
    emptyLines: 4,
    withoutVariant: 2,
    fromVariant: 1,
    fromPrimary: 2,
    notFound: 1,
    notFoundProducts: ['SP000404'],
  });
});

test('planBackfill: chạy lại sau khi đã bù thì không đổi gì thêm', () => {
  const lines = [
    { id: '1', product_code: 'SP000005', variant_id: '10383', image_snapshot: 'https://cdn.example/v-10383.png' },
  ];
  assert.deepEqual(planBackfill(lines, lookup).updates, []);
});

test('chunk: chia lô', () => {
  assert.deepEqual(chunk([1, 2, 3, 4, 5], 2), [[1, 2], [3, 4], [5]]);
  assert.deepEqual(chunk([], 2), []);
});
