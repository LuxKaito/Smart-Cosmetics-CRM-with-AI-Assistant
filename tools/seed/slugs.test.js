// node --test tools/seed/slugs.test.js
// Cùng các ca mẫu với apps/catalog/src/app/modules/product/utils/catalog-slug.util.spec.ts: hai nơi phải ra cùng slug.
const test = require('node:test');
const assert = require('node:assert/strict');
const { assignCategorySlugs, assignProductSlugs, categorySlugBase, productSlugBase, slugify } = require('./slug-rules');
const { planCategorySlugs, planProductSlugs, suffixedCategories } = require('./slugs');

test('slugify: bỏ dấu (đ → d), chữ thường, ký tự khác a-z0-9 thành một dấu -', () => {
  assert.equal(
    slugify('Son Tint Bóng Nookoi Blooming Moment Water Tint'),
    'son-tint-bong-nookoi-blooming-moment-water-tint',
  );
  assert.equal(slugify('Mặt Nạ Đất Sét'), 'mat-na-dat-set');
  assert.equal(slugify('  Tạo Khối / Highlight  '), 'tao-khoi-highlight');
});

test('slug gốc: sản phẩm chỉ từ tên (tên rỗng thì mã SP); "Chưa phân loại" ghép slug cha', () => {
  assert.equal(productSlugBase('Son Kem Lì', 'SP000001'), 'son-kem-li');
  assert.equal(productSlugBase(' /// ', 'SP000002'), 'sp000002');
  assert.equal(categorySlugBase('Má Hồng', 'trang-diem-mat'), 'ma-hong');
  assert.equal(categorySlugBase('Chưa phân loại', 'ma-hong'), 'ma-hong-chua-phan-loai');
});

test('assignProductSlugs: trùng tên thì -2, -3 theo thứ tự mã SP, không theo thứ tự truyền vào', () => {
  const slugs = assignProductSlugs([
    { code: 'SP000010', name: 'Son Kem' },
    { code: 'SP000002', name: 'Son Kem' },
    { code: 'SP000100', name: 'son kem' },
    { code: 'SP000003', name: 'Phấn Phủ' },
  ]);
  assert.equal(slugs.get('SP000002'), 'son-kem');
  assert.equal(slugs.get('SP000010'), 'son-kem-2');
  assert.equal(slugs.get('SP000100'), 'son-kem-3');
  assert.equal(slugs.get('SP000003'), 'phan-phu');
});

test('assignCategorySlugs: tên khác nhau ra cùng slug thì danh mục đứng sau nhận -2; giữ chỗ theo slug cha mới', () => {
  const slugs = assignCategorySlugs([
    { key: '1', parentKey: null, name: 'Sức Khỏe - Làm Đẹp', level: 1, sortOrder: 0 },
    { key: '2', parentKey: '1', name: 'Trang Điểm', level: 2, sortOrder: 1 },
    { key: '4', parentKey: '2', name: 'Trang Điểm Mắt', level: 3, sortOrder: 5 },
    { key: '3', parentKey: '2', name: 'Trang Điểm Mặt', level: 3, sortOrder: 2 },
    { key: '5', parentKey: '3', name: 'Má Hồng', level: 4, sortOrder: 3 },
    { key: '6', parentKey: '3', name: 'Chưa phân loại', level: 4, sortOrder: 4 },
    { key: '7', parentKey: '4', name: 'Chưa phân loại', level: 4, sortOrder: 6 },
  ]);
  assert.equal(slugs.get('1'), 'suc-khoe-lam-dep');
  assert.equal(slugs.get('2'), 'trang-diem');
  assert.equal(slugs.get('3'), 'trang-diem-mat');
  assert.equal(slugs.get('4'), 'trang-diem-mat-2');
  assert.equal(slugs.get('5'), 'ma-hong');
  assert.equal(slugs.get('6'), 'trang-diem-mat-chua-phan-loai');
  assert.equal(slugs.get('7'), 'trang-diem-mat-2-chua-phan-loai');
});

test('planCategorySlugs / planProductSlugs: chỉ trả dòng cần đổi; chạy lại trên kết quả thì không còn gì', () => {
  const categories = [
    { id: '1', parent_id: null, name: 'Sức Khỏe - Làm Đẹp', level: 1, sort_order: 0, slug: 'suc-khoe-lam-dep' },
    { id: '2', parent_id: '1', name: 'Trang Điểm', level: 2, sort_order: 1, slug: 'suc-khoe-lam-dep-trang-diem' },
    { id: '3', parent_id: '2', name: 'Má Hồng', level: 3, sort_order: 2, slug: 'suc-khoe-lam-dep-trang-diem-ma-hong' },
  ];
  const categoryChanges = planCategorySlugs(categories);
  assert.deepEqual(categoryChanges, [
    { id: '2', from: 'suc-khoe-lam-dep-trang-diem', to: 'trang-diem' },
    { id: '3', from: 'suc-khoe-lam-dep-trang-diem-ma-hong', to: 'ma-hong' },
  ]);
  const migrated = categories.map((row) => ({
    ...row,
    slug: categoryChanges.find((change) => change.id === row.id)?.to ?? row.slug,
  }));
  assert.deepEqual(planCategorySlugs(migrated), []);

  const products = [
    { id: '7', code: 'SP001588', name: 'Son Tint Bóng Nookoi', slug: 'son-tint-bong-nookoi-sp001588' },
    { id: '8', code: 'SP001589', name: 'Son Tint Bóng Nookoi', slug: 'son-tint-bong-nookoi-sp001589' },
  ];
  const productChanges = planProductSlugs(products);
  assert.deepEqual(
    productChanges.map((change) => change.to),
    ['son-tint-bong-nookoi', 'son-tint-bong-nookoi-2'],
  );
  const migratedProducts = products.map((row, index) => ({ ...row, slug: productChanges[index].to }));
  assert.deepEqual(planProductSlugs(migratedProducts), []);
});

test('suffixedCategories: liệt kê danh mục phải nhận hậu tố vì trùng slug sau khi bỏ dấu', () => {
  const rows = [
    { id: '2', parent_id: null, name: 'Trang Điểm', level: 2, sort_order: 0, slug: 'x' },
    { id: '3', parent_id: '2', name: 'Trang Điểm Mặt', level: 3, sort_order: 1, slug: 'y' },
    { id: '4', parent_id: '2', name: 'Trang Điểm Mắt', level: 3, sort_order: 2, slug: 'z' },
    { id: '5', parent_id: '4', name: 'Chưa phân loại', level: 4, sort_order: 3, slug: 'w' },
  ];
  assert.deepEqual(suffixedCategories(rows), [{ name: 'Trang Điểm Mắt', slug: 'trang-diem-mat-2' }]);
});
