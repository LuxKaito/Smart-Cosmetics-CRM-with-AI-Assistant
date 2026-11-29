// Chạy: node --test tools/seed
const test = require('node:test');
const assert = require('node:assert/strict');
const { assignCodes, buildCategoryTree, importedStats } = require('./catalog-products');

const row = (level3, level4) => ({
  category_level_1: 'Sức Khỏe - Làm Đẹp',
  category_level_2: 'Trang Điểm',
  category_level_3: level3,
  category_level_4: level4,
});

test('assignCodes: bỏ dòng thiếu tên, bỏ trùng theo tên đã chuẩn hoá, đánh số theo thứ tự', () => {
  const products = assignCodes([
    { product_name_vn: '  Son  Kem ' },
    { product_name_vn: null },
    { product_name_vn: 'Son Kem' },
    { product_name_vn: 'Phấn Mắt' },
  ]);

  assert.deepEqual(
    products.map((product) => [product.code, product.product_name_vn]),
    [
      ['SP000001', 'Son Kem'],
      ['SP000002', 'Phấn Mắt'],
    ],
  );
});

test('buildCategoryTree: hai danh mục chỉ khác dấu vẫn là hai danh mục, slug khác nhau', () => {
  const { categories, leafKeys } = buildCategoryTree([
    row('Trang Điểm Mặt', 'Phấn Phủ'),
    row('Trang Điểm Mắt', 'Phấn Mắt'),
  ]);

  const level3 = categories.filter((category) => category.level === 3);
  assert.deepEqual(
    level3.map((category) => category.name),
    ['Trang Điểm Mặt', 'Trang Điểm Mắt'],
  );
  assert.equal(new Set(categories.map((category) => category.slug)).size, categories.length);

  const leaf = (index) => categories.find((category) => category.key === leafKeys[index]);
  assert.equal(leaf(0).name, 'Phấn Phủ');
  assert.equal(leaf(1).name, 'Phấn Mắt');
  assert.equal(categories.find((category) => category.key === leaf(1).parentKey).name, 'Trang Điểm Mắt');
});

test('buildCategoryTree: cùng tên ở hai nhánh là hai danh mục; sản phẩm thiếu cấp dưới gắn vào cấp sâu nhất có tên', () => {
  const { categories, leafKeys } = buildCategoryTree([
    row('Trang Điểm Mặt', 'Chưa phân loại'),
    row('Trang Điểm Môi', 'Chưa phân loại'),
    row('Trang Điểm Môi', null),
  ]);

  assert.equal(categories.filter((category) => category.name === 'Chưa phân loại').length, 2);
  assert.notEqual(leafKeys[0], leafKeys[1]);
  assert.equal(categories.find((category) => category.key === leafKeys[2]).name, 'Trang Điểm Môi');
});

test('importedStats: số đã bán, điểm và số lượt đánh giá có từ trước; điểm sai hoặc không có lượt thì bỏ', () => {
  assert.deepEqual(importedStats({ sold_count: '324,219', rating: 4.8, review_count: 29164 }), [324219, 4.8, 29164]);
  assert.deepEqual(importedStats({ sold_count: null, rating: 4.5, review_count: 0 }), [0, 0, 0]);
  assert.deepEqual(importedStats({ sold_count: 12, rating: 7, review_count: 3 }), [12, 0, 0]);
  assert.deepEqual(importedStats({ sold_count: -5, rating: null, review_count: null }), [0, 0, 0]);
});
