// Chạy: node --test tools/seed
const test = require('node:test');
const assert = require('node:assert/strict');
const { checkVariants, duplicateKey, imageRows, orderCategories } = require('./catalog-products');

test('duplicateKey: bỏ hoa thường, khoảng trắng, dấu câu; giữ dấu tiếng Việt', () => {
  assert.equal(duplicateKey('EM15(Mã Mới)'), duplicateKey('EM15 (MÃ MỚI)'));
  assert.equal(duplicateKey('1 Miếng (Random)'), duplicateKey('1 Miếng (random)'));
  assert.notEqual(duplicateKey('Mã mới'), duplicateKey('Ma moi'));
});

test('orderCategories: cha trước con (theo cấp), trong cùng cấp theo id; cha không có trong bộ dữ liệu thì báo lỗi', () => {
  const categories = [
    { id: 5, slug: 'son-kem', parent: 'son-moi', level: 3 },
    { id: 2, slug: 'son-moi', parent: 'trang-diem', level: 2 },
    { id: 1, slug: 'trang-diem', parent: null, level: 1 },
    { id: 3, slug: 'cham-soc-da', parent: null, level: 1 },
  ];
  assert.deepEqual(
    orderCategories(categories).map((category) => category.slug),
    ['trang-diem', 'cham-soc-da', 'son-moi', 'son-kem'],
  );
  assert.throws(() => orderCategories([{ id: 1, slug: 'x', parent: 'khong-co', level: 2 }]), /không có danh mục cha/);
});

test('checkVariants: từ chối biến thể trùng tên trong cùng sản phẩm hoặc trỏ tới sản phẩm lạ', () => {
  const codes = new Set(['SP000001', 'SP000002']);
  checkVariants(
    [
      { id: 1, product: 'SP000001', title: '50ml' },
      { id: 2, product: 'SP000002', title: '50ml' },
    ],
    codes,
  );
  assert.throws(
    () =>
      checkVariants(
        [
          { id: 1, product: 'SP000001', title: 'EM15 (Mã Mới)' },
          { id: 2, product: 'SP000001', title: 'em15(mã mới)' },
        ],
        codes,
      ),
    /trùng tên/,
  );
  assert.throws(() => checkVariants([{ id: 3, product: 'SP999999', title: 'x' }], codes), /không có sản phẩm/);
});

test('imageRows: một dòng mỗi ảnh, bỏ link trùng trong cùng sản phẩm, giữ thứ tự và ảnh chính', () => {
  const rows = imageRows([
    {
      code: 'SP000001',
      images: [
        { url: 'https://x/1.png', public_id: null, sort_order: 0, is_primary: true },
        { url: 'https://x/1.png', public_id: null, sort_order: 1, is_primary: false },
        { url: 'https://x/2.png', sort_order: 2, is_primary: false },
      ],
    },
    { code: 'SP000002', images: [] },
  ]);
  assert.deepEqual(rows, [
    { code: 'SP000001', url: 'https://x/1.png', public_id: null, sort_order: 0, is_primary: true },
    { code: 'SP000001', url: 'https://x/2.png', public_id: null, sort_order: 2, is_primary: false },
  ]);
});
