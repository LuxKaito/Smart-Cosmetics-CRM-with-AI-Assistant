// Chạy: node --test tools/seed
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {
  VARIANT_LABELS,
  VARIANT_LABEL_MAX_LENGTH,
  deriveVariantLabel,
  isVariantLabel,
  isVolume,
  isWeight,
  normalizeOptionName,
} = require('./variant-label');
const { labelForProduct, sourceHints } = require('./variant-labels');

const derive = (titles, extra = {}) => deriveVariantLabel({ titles, ...extra });

test('danh sách nhãn và độ dài tối đa trùng với libs/constants/src/lib/variant-label.constant.ts', () => {
  const file = path.join(__dirname, '..', '..', 'libs', 'constants', 'src', 'lib', 'variant-label.constant.ts');
  const source = fs.readFileSync(file, 'utf8');
  const list = /VARIANT_LABELS\s*=\s*\[([^\]]*)\]/.exec(source);
  assert.ok(list, 'không tìm thấy VARIANT_LABELS');
  assert.deepEqual(
    [...list[1].matchAll(/'([^']+)'/g)].map((match) => match[1]),
    VARIANT_LABELS,
  );
  const max = /VARIANT_LABEL_MAX_LENGTH\s*=\s*(\d+)/.exec(source);
  assert.equal(Number(max?.[1]), VARIANT_LABEL_MAX_LENGTH);
});

test('isVolume / isWeight: số đo, không nhầm chữ tiếng Việt bắt đầu bằng g / l', () => {
  for (const value of ['50ml', '150 ML', '1.5L', '1,5 lít', '300ml + Cotton Pad', 'Wild Violet 100ml', '10mL']) {
    assert.equal(isVolume(value), true, value);
  }
  for (const value of ['7.5g', '100 g', '1kg', '2.2G', '350gr', '20 gram']) assert.equal(isWeight(value), true, value);
  for (const value of ['1 Lọ', '2 Lốc', '1 Gói', '02 Gạch', '1 Gương', 'Gold Pearl', '01 Light Beige', 'A0883']) {
    assert.equal(isVolume(value), false, value);
    assert.equal(isWeight(value), false, value);
  }
  assert.equal(isWeight('2g'), true);
  assert.equal(isVolume('A150ml'), false);
});

test('normalizeOptionName: gộp cách viết của nguồn; tên không đáng tin trả null', () => {
  assert.equal(normalizeOptionName('Dung Tích'), 'Dung tích');
  assert.equal(normalizeOptionName('Thể Tích'), 'Dung tích');
  assert.equal(normalizeOptionName('Trọng Lượng'), 'Khối lượng');
  assert.equal(normalizeOptionName('Khối lượng'), 'Khối lượng');
  assert.equal(normalizeOptionName('Mùi Hương'), 'Mùi hương');
  assert.equal(normalizeOptionName('Màu sắc'), 'Màu sắc');
  for (const name of ['Tiêu đề', 'Kích thước', 'Công Dụng', 'Số lượng', 'Thành phần', '', null]) {
    assert.equal(normalizeOptionName(name), null, String(name));
  }
});

test('isVariantLabel: một nhãn của danh sách hoặc hai nhãn khác nhau ghép " / "', () => {
  for (const label of VARIANT_LABELS) assert.equal(isVariantLabel(label), true, label);
  assert.equal(isVariantLabel('Màu sắc / Dung tích'), true);
  assert.equal(isVariantLabel('Màu sắc / Màu sắc'), false);
  assert.equal(isVariantLabel('Màu sắc / Dung tích / Khối lượng'), false);
  assert.equal(isVariantLabel('Màu'), false);
  assert.equal(isVariantLabel('màu sắc'), false);
  assert.equal(isVariantLabel(''), false);
  assert.equal(isVariantLabel(null), false);
});

test('deriveVariantLabel: chỉ có biến thể giữ chỗ -> null', () => {
  assert.equal(derive(['Default Title']), null);
  assert.equal(derive(['Mặc định']), null);
  assert.equal(derive([]), null);
  assert.equal(derive(['Kem Chống Nắng X'], { productName: 'Kem chống nắng  X' }), null);
});

test('deriveVariantLabel: dung tích, khối lượng theo giá trị (tên "Tiêu đề" / "Kích thước" không đáng tin)', () => {
  assert.equal(derive(['500ml'], { optionNames: ['Tiêu đề'], types: ['Sữa tắm dưỡng da'] }), 'Dung tích');
  assert.equal(derive(['15ml'], { types: ['Chống nắng'] }), 'Dung tích');
  assert.equal(derive(['20g', '100g'], { optionNames: ['Tiêu đề'], types: ['Sữa Rửa Mặt'] }), 'Khối lượng');
  assert.equal(derive(['50ml', '150ml'], { optionNames: ['Kích thước'] }), 'Dung tích');
  // Lẫn ml và g: theo số đông.
  assert.equal(derive(['50ml', '100ml', '30g']), 'Dung tích');
  assert.equal(derive(['50ml', '30g', '60g']), 'Khối lượng');
  // Nguồn ghi "Dung Tích" mà giá trị là g: theo giá trị.
  assert.equal(derive(['2g'], { optionNames: ['Dung Tích'], types: ['Son dưỡng'] }), 'Khối lượng');
  // Tên đáng tin, giá trị không phải số đo.
  assert.equal(derive(['Mini', 'Fullsize'], { optionNames: ['Dung Tích'] }), 'Dung tích');
});

test('deriveVariantLabel: đồ trang điểm có màu -> "Màu sắc"; quy cách đóng gói vẫn là "Phân loại"', () => {
  assert.equal(derive(['Brick Red (Đỏ Gạch)', 'Berry Rose'], { types: ['Son dưỡng'] }), 'Màu sắc');
  assert.equal(derive(['Berry Rose', 'Rosy Coral'], { optionNames: ['Tiêu đề'], types: ['Son dưỡng'] }), 'Màu sắc');
  assert.equal(derive(['06 Dearll', '18C Seashell'], { optionNames: ['Màu sắc'], types: ['Kem Nền'] }), 'Màu sắc');
  assert.equal(derive(['BR01', 'BR02'], { types: ['Kẻ Chân Mày'] }), 'Màu sắc');
  assert.equal(derive(['01 Light Beige'], { types: ['Kem Lót'] }), 'Màu sắc');
  assert.equal(derive(['1 Hộp', '2 Cây'], { types: ['Son Môi ( Lỳ )'] }), 'Phân loại');
  assert.equal(derive(['Combo 2 Thỏi'], { types: ['Son Thỏi'] }), 'Phân loại');
  // Giá trị "Màu …" ở loại bất kỳ.
  assert.equal(derive(['Màu Hồng', 'Màu Tím'], { types: ['Dụng Cụ Trang Điểm'] }), 'Màu sắc');
});

test('deriveVariantLabel: nguồn đặt "Màu sắc" cho thứ không phải màu thì không tin', () => {
  assert.equal(
    derive(['Vitalizing', 'Lifting', 'Relaxing'], { optionNames: ['Màu sắc'], types: ['Mặt Nạ'] }),
    'Phân loại',
  );
  assert.equal(derive(['Swagger', 'Deep Sea'], { optionNames: ['Màu sắc'], types: ['Khử Mùi Cơ Thể'] }), 'Mùi hương');
  assert.equal(
    derive(['Trắng', 'Xanh Dương', 'Đỏ'], { optionNames: ['Màu sắc'], types: ['Chăm Sóc Răng Miệng'] }),
    'Màu sắc',
  );
});

test('deriveVariantLabel: loại có mùi -> "Mùi hương"; còn lại "Phân loại"', () => {
  assert.equal(derive(['Sweet Memory', 'Happy Vibes'], { types: ['Xịt Thơm Cơ Thể'] }), 'Mùi hương');
  assert.equal(derive(['Santal', 'Amber'], { types: ['Nước Hoa'] }), 'Mùi hương');
  assert.equal(derive(['100ml'], { types: ['Nước Hoa'] }), 'Dung tích');
  assert.equal(derive(['Hương Đào', 'Hương Trà Xanh'], { types: ['Gel/Nước Rửa Tay'] }), 'Mùi hương');
  assert.equal(derive(['1 Miếng'], { types: ['Mặt Nạ'] }), 'Phân loại');
  assert.equal(derive(['Vitalizing'], { types: ['Mặt Nạ'] }), 'Phân loại');
  assert.equal(derive(['A0883'], { types: ['Dụng Cụ Trang Điểm'] }), 'Phân loại');
  assert.equal(derive(['100 miếng'], { optionNames: ['Kích thước'] }), 'Phân loại');
});

test('deriveVariantLabel: hai lựa chọn', () => {
  const highlight = ['SH01 Treasure Pond / 6g', 'SH02 Drinking Galaxy / 6g', 'SH03 Cloud Soft / 6g'];
  // Cột "6g" giống nhau ở mọi biến thể: không phải thứ khách chọn.
  assert.equal(
    derive(highlight, { optionNames: ['Tiêu đề', 'Kích thước'], types: ['Tạo Khối - Highlight'] }),
    'Màu sắc',
  );
  const lip = ['01 Roxy Red / 2g', '02 Preppy Pink / 2g', '04 Billion Brown / 7g'];
  assert.equal(derive(lip, { optionNames: ['Tiêu đề', 'Kích thước'], types: ['Son dưỡng'] }), 'Màu sắc / Khối lượng');
  assert.equal(derive(['Đỏ / 50ml', 'Hồng / 100ml'], { types: ['Son Kem Bóng'] }), 'Màu sắc / Dung tích');
  assert.equal(derive(['15ml / Amber', '50ml / Sapphire'], { types: ['Nước Hoa'] }), 'Dung tích / Mùi hương');
  // Một biến thể hai lựa chọn: cả hai cột đều giữ.
  assert.equal(derive(['S04 / 2g'], { types: ['Son Môi ( Lỳ )'] }), 'Màu sắc / Khối lượng');
  // Cột "Tiêu đề" toàn giá trị giữ chỗ bị bỏ.
  assert.equal(
    derive(['Default Title / 50ml', 'Default Title / 100ml'], { optionNames: ['Tiêu đề', 'Dung tích'] }),
    'Dung tích',
  );
  // Hai cột cùng nhãn: một nhãn.
  assert.equal(derive(['Vitalizing / 1 Miếng', 'Lifting / 1 Hộp'], { types: ['Mặt Nạ'] }), 'Phân loại');
  // Số lựa chọn của nguồn không khớp số phần của tên: cả tên là một lựa chọn, bỏ tên lựa chọn.
  assert.equal(derive(['1 Hộp / 2 Bông Mút'], { optionNames: ['Tiêu đề'] }), 'Phân loại');
});

test('sourceHints / labelForProduct: chỉ dùng JSON nguồn khi tên biến thể còn trùng database', () => {
  const source = {
    type: 'Son dưỡng',
    options: [{ name: 'Tiêu đề' }],
    variants: [{ title: 'Brick Red (Đỏ Gạch)' }, { title: 'Berry Rose' }],
  };
  assert.deepEqual(sourceHints(source, ['brick red (đỏ gạch)']), {
    type: 'Son dưỡng',
    optionNames: ['Tiêu đề'],
    matched: true,
  });
  assert.equal(sourceHints(source, ['50ml']).matched, false);
  assert.equal(sourceHints(null, ['50ml']).matched, false);

  assert.deepEqual(labelForProduct({ name: 'Son X', categoryName: null, titles: ['Brick Red (Đỏ Gạch)'], source }), {
    label: 'Màu sắc',
    from: 'cache',
  });
  // Không có nguồn: dùng tên danh mục.
  assert.deepEqual(labelForProduct({ name: 'Son Y', categoryName: 'Son Dưỡng', titles: ['Cherry'], source: null }), {
    label: 'Màu sắc',
    from: 'db',
  });
  assert.deepEqual(
    labelForProduct({ name: 'Mặt nạ', categoryName: 'Mặt Nạ Giấy', titles: ['1 Miếng'], source: null }),
    {
      label: 'Phân loại',
      from: 'db',
    },
  );
});
