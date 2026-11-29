/**
 * Quy tắc slug của sản phẩm và danh mục, dùng chung cho dữ liệu nạp sẵn (catalog-products.js) và lệnh chuyển slug của
 * dữ liệu đang có (slugs.js). Kế hoạch: docs/superpowers/plans/2026-11-29-url-san-pham-danh-muc.md.
 *
 * Dịch vụ catalog (TypeScript) dùng đúng quy tắc này ở apps/catalog/src/app/modules/product/utils/catalog-slug.util.ts
 * khi quản trị thêm / đổi tên sản phẩm hay tạo danh mục; sửa một bên thì sửa cả bên kia. Hai bộ test có cùng các ca mẫu.
 */

/** Giống `slugify` của libs/utils (string.util.ts): bỏ dấu (đ → d), chữ thường, ký tự khác a-z0-9 thành `-`. */
const slugify = (text) =>
  String(text)
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');

/** Cột products.slug dài 300, categories.slug dài 255; chừa chỗ cho hậu tố -2, -3… khi trùng. */
const MAX_PRODUCT_SLUG_LENGTH = 280;
const MAX_CATEGORY_SLUG_LENGTH = 240;

/** Cấp 4 giữ chỗ khi nạp dữ liệu; tên này lặp lại dưới nhiều danh mục cấp 3. */
const PLACEHOLDER_CATEGORY_NAME = 'Chưa phân loại';

const isPlaceholderCategory = (name) =>
  String(name).trim().toLocaleLowerCase('vi') === PLACEHOLDER_CATEGORY_NAME.toLocaleLowerCase('vi');

const cut = (slug, max) => slug.slice(0, max).replace(/-+$/, '');

/** Slug gốc của sản phẩm: chỉ từ tên. Tên toàn ký tự đặc biệt thì dùng mã SP. */
const productSlugBase = (name, code) => cut(slugify(name), MAX_PRODUCT_SLUG_LENGTH) || String(code).toLowerCase();

/** Slug gốc của danh mục: từ tên; cấp 4 "Chưa phân loại" ghép slug cha phía trước (`ma-hong-chua-phan-loai`). */
const categorySlugBase = (name, parentSlug) => {
  const own = slugify(name) || 'danh-muc';
  return cut(isPlaceholderCategory(name) && parentSlug ? `${parentSlug}-${own}` : own, MAX_CATEGORY_SLUG_LENGTH);
};

/** `base`, rồi `base-2`, `base-3`… cho tới slug chưa có trong `used`; ghi slug được chọn vào `used`. */
const takeFreeSlug = (base, used) => {
  let slug = base;
  for (let n = 2; used.has(slug); n += 1) slug = `${base}-${n}`;
  used.add(slug);
  return slug;
};

/** Thứ tự số của mã SP (SP000010 trước SP000100, SP1234567 sau SP999999). */
const codeNumber = (code) => {
  const match = /^SP(\d+)$/i.exec(String(code).trim());
  return match ? Number(match[1]) : Number.MAX_SAFE_INTEGER;
};

/**
 * Slug của mọi sản phẩm: `slugify(tên)`, trùng thì `-2`, `-3`… theo thứ tự mã SP (mã nhỏ giữ slug gốc).
 * @param products [{ code, name }]
 * @returns Map mã SP -> slug
 */
const assignProductSlugs = (products) => {
  const used = new Set();
  const sorted = [...products].sort(
    (a, b) => codeNumber(a.code) - codeNumber(b.code) || String(a.code).localeCompare(String(b.code)),
  );
  return new Map(
    sorted.map((product) => [product.code, takeFreeSlug(productSlugBase(product.name, product.code), used)]),
  );
};

const compareIds = (a, b) => {
  if (a === undefined || b === undefined || a === null || b === null) return 0;
  const [x, y] = [BigInt(a), BigInt(b)];
  return x < y ? -1 : x > y ? 1 : 0;
};

/**
 * Slug của mọi danh mục: `slugify(tên)` (tên danh mục không trùng), riêng "Chưa phân loại" là `{slug cha}-chua-phan-loai`.
 * Tên khác nhau vẫn có thể ra cùng slug sau khi bỏ dấu ("Trang Điểm Mặt" / "Trang Điểm Mắt"): danh mục đứng sau nhận
 * `-2`, `-3`… Thứ tự: cấp nông trước (cha có slug trước con), rồi `sortOrder`, rồi khoá chính.
 *
 * @param categories [{ key, parentKey, name, level, sortOrder, id? }]
 * @returns Map key -> slug
 */
const assignCategorySlugs = (categories) => {
  const used = new Set();
  const slugs = new Map();
  const sorted = [...categories].sort(
    (a, b) => a.level - b.level || (a.sortOrder ?? 0) - (b.sortOrder ?? 0) || compareIds(a.id, b.id),
  );
  for (const category of sorted) {
    const parentSlug =
      category.parentKey === null || category.parentKey === undefined ? null : slugs.get(category.parentKey);
    slugs.set(category.key, takeFreeSlug(categorySlugBase(category.name, parentSlug ?? null), used));
  }
  return slugs;
};

module.exports = {
  assignCategorySlugs,
  assignProductSlugs,
  categorySlugBase,
  isPlaceholderCategory,
  productSlugBase,
  slugify,
  MAX_CATEGORY_SLUG_LENGTH,
  MAX_PRODUCT_SLUG_LENGTH,
  PLACEHOLDER_CATEGORY_NAME,
};
