import { slugify } from '@common/utils/string.util';
import {
  categorySlugBase,
  firstFreeSlug,
  isPlaceholderCategory,
  PRODUCT_CODE_PATTERN,
  productSlugBase,
  slugMatchesBase,
} from './catalog-slug.util';

// Cùng các ca mẫu với tools/seed/slugs.test.js (quy tắc của dữ liệu nạp sẵn và lệnh chuyển slug): hai nơi phải khớp.
describe('quy tắc slug của catalog', () => {
  it('slugify: bỏ dấu (đ → d), chữ thường, ký tự khác a-z0-9 thành một dấu -', () => {
    expect(slugify('Son Tint Bóng Nookoi Blooming Moment Water Tint')).toBe(
      'son-tint-bong-nookoi-blooming-moment-water-tint',
    );
    expect(slugify('Mặt Nạ Đất Sét')).toBe('mat-na-dat-set');
    expect(slugify('  Tạo Khối / Highlight  ')).toBe('tao-khoi-highlight');
  });

  it('slug gốc: sản phẩm chỉ từ tên (tên rỗng thì mã SP); "Chưa phân loại" ghép slug cha', () => {
    expect(productSlugBase('Son Kem Lì', 'SP000001')).toBe('son-kem-li');
    expect(productSlugBase(' /// ', 'SP000002')).toBe('sp000002');
    expect(categorySlugBase('Má Hồng', 'trang-diem-mat')).toBe('ma-hong');
    expect(categorySlugBase('Chưa phân loại', 'ma-hong')).toBe('ma-hong-chua-phan-loai');
    expect(categorySlugBase('Chưa phân loại', null)).toBe('chua-phan-loai');
    expect(isPlaceholderCategory(' chưa phân loại ')).toBe(true);
  });

  it('cắt slug quá dài mà không để dấu - ở cuối', () => {
    const slug = productSlugBase(`${'a'.repeat(279)} b`, 'SP000003');
    expect(slug).toBe('a'.repeat(279));
  });

  it('firstFreeSlug: thêm -2, -3… cho tới slug chưa ai dùng', async () => {
    const used = new Set(['son-kem', 'son-kem-2']);
    await expect(firstFreeSlug('son-kem', async (slug) => used.has(slug))).resolves.toBe('son-kem-3');
    await expect(firstFreeSlug('phan-phu', async (slug) => used.has(slug))).resolves.toBe('phan-phu');
  });

  it('slugMatchesBase: slug đang có là base hoặc base-<số>', () => {
    expect(slugMatchesBase('son-kem', 'son-kem')).toBe(true);
    expect(slugMatchesBase('son-kem-3', 'son-kem')).toBe(true);
    expect(slugMatchesBase('son-kem-li', 'son-kem')).toBe(false);
    expect(slugMatchesBase('son-kem-sp000001', 'son-kem')).toBe(false);
  });

  it('mã SP: SP + 6 chữ số, không phân biệt hoa thường', () => {
    expect(PRODUCT_CODE_PATTERN.test('SP001588')).toBe(true);
    expect(PRODUCT_CODE_PATTERN.test('sp001588')).toBe(true);
    expect(PRODUCT_CODE_PATTERN.test('son-sp001588')).toBe(false);
    expect(PRODUCT_CODE_PATTERN.test('SP12345')).toBe(false);
  });
});
