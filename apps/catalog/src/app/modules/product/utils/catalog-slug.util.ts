import { slugify } from '@common/utils/string.util';

// Quy tắc slug của sản phẩm và danh mục (kế hoạch docs/superpowers/plans/2026-11-29-url-san-pham-danh-muc.md).
// Dữ liệu nạp sẵn và lệnh chuyển slug (tools/seed/slug-rules.js) dùng đúng quy tắc này; sửa một bên thì sửa cả bên kia,
// hai bộ test (catalog-slug.util.spec.ts và tools/seed/slugs.test.js) có cùng các ca mẫu.

/** Cột `products.slug` dài 300; chừa chỗ cho hậu tố -2, -3… khi trùng. */
export const MAX_PRODUCT_SLUG_LENGTH = 280;
/** Cột `categories.slug` dài 255. */
export const MAX_CATEGORY_SLUG_LENGTH = 240;

/** Cấp 4 giữ chỗ khi nạp dữ liệu (sản phẩm chưa có loại cụ thể). Tên này lặp lại dưới nhiều danh mục cấp 3. */
export const PLACEHOLDER_CATEGORY_NAME = 'Chưa phân loại';

export const isPlaceholderCategory = (name: string): boolean =>
  name.trim().toLocaleLowerCase('vi') === PLACEHOLDER_CATEGORY_NAME.toLocaleLowerCase('vi');

const cut = (slug: string, max: number) => slug.slice(0, max).replace(/-+$/, '');

/** Slug gốc của sản phẩm: chỉ từ tên (không ghép thương hiệu, không ghép mã SP). Tên toàn ký tự đặc biệt thì dùng mã. */
export const productSlugBase = (name: string, code: string): string =>
  cut(slugify(name), MAX_PRODUCT_SLUG_LENGTH) || code.toLowerCase();

/**
 * Slug gốc của danh mục: từ tên. Riêng cấp 4 "Chưa phân loại" lặp lại dưới nhiều cha nên ghép slug cha phía trước
 * (`ma-hong-chua-phan-loai`).
 */
export const categorySlugBase = (name: string, parentSlug: string | null): string => {
  const own = slugify(name) || 'danh-muc';
  return cut(isPlaceholderCategory(name) && parentSlug ? `${parentSlug}-${own}` : own, MAX_CATEGORY_SLUG_LENGTH);
};

/**
 * Slug chưa ai dùng: `base`, rồi `base-2`, `base-3`… Tên danh mục không trùng nhưng có thể trùng slug sau khi bỏ dấu
 * ("Trang Điểm Mặt" và "Trang Điểm Mắt"), sản phẩm khác tên cũng vậy.
 */
export const firstFreeSlug = async (base: string, taken: (slug: string) => Promise<boolean>): Promise<string> => {
  let slug = base;
  for (let n = 2; await taken(slug); n += 1) slug = `${base}-${n}`;
  return slug;
};

/** Slug `current` có phải là `base` hoặc `base-<số>` không: tên đổi mà slug gốc không đổi thì giữ nguyên slug đang có. */
export const slugMatchesBase = (current: string, base: string): boolean =>
  current === base || new RegExp(`^${base.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}-\\d+$`).test(current);

/** Mã SP (SP000001), để phân biệt với slug ở `GET /products/:idOrSlug`. */
export const PRODUCT_CODE_PATTERN = /^SP\d{6}$/i;
