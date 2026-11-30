import { isVariantLabel, VARIANT_LABELS } from '@common/constants/variant-label.constant';
import { PRODUCT_CODE_PATTERN } from './catalog-slug.util';

/** Dữ liệu sản phẩm sau khi chuẩn hoá. Trường `undefined` nghĩa là payload không gửi, giữ nguyên giá trị đang có. */
export interface NormalizedProductInput {
  name?: string;
  nameEn?: string | null;
  slug?: string;
  sku?: string | null;
  /** Tên thương hiệu; `null` là bỏ thương hiệu. */
  brand?: string | null;
  /** Tên các cấp danh mục được gửi, từ cấp cao xuống, đã bỏ cấp trống. */
  categoryPath?: string[];
  salePrice?: number;
  originalPrice?: number | null;
  stockQuantity?: number;
  /** Đường dẫn ảnh, ảnh đại diện đứng đầu. */
  images?: string[];
  /** true: `images` là cả bộ ảnh mới; false: chỉ đổi ảnh đại diện, giữ các ảnh khác. */
  replaceImages?: boolean;
  skinTypes?: string[];
  volume?: string | null;
  /** Nhãn phân loại ("Dung tích", "Màu sắc / Dung tích"); `null` = tự động (khách thấy "Phân loại"). */
  variantLabel?: string | null;
  origin?: string | null;
  benefits?: string | null;
  shortDescription?: string | null;
  description?: string | null;
  ingredients?: string | null;
  usageInstructions?: string | null;
  isActive?: boolean;
}

export interface NormalizeResult {
  value: NormalizedProductInput;
  /** Mỗi lỗi có dạng "<tên trường>: <lý do>"; rỗng khi hợp lệ. */
  errors: string[];
}

const CODE_PREFIX = 'SP';
const CODE_DIGITS = 6;
const MAX_INT = 2_000_000_000;
const MAX_IMAGES = 20;
const MAX_URL_LENGTH = 1000;
const MAX_CATEGORY_LEVELS = 4;
const MAX_LONG_TEXT = 50_000;

export const formatProductCode = (sequence: number): string =>
  `${CODE_PREFIX}${String(sequence).padStart(CODE_DIGITS, '0')}`;

/** Phần số của mã SP, để đặt sequence chạy tiếp sau mã lớn nhất đang có. */
export const productCodeNumber = (code: string): number | null => {
  const match = /^SP(\d+)$/i.exec(code.trim());
  return match ? Number(match[1]) : null;
};

const isText = (value: unknown): value is string | number => typeof value === 'string' || typeof value === 'number';

/** Trường một dòng: chuẩn hoá Unicode về NFC (để "Trang Điểm" gõ kiểu nào cũng khớp) và gộp khoảng trắng. */
const cleanLine = (value: string | number) => String(value).normalize('NFC').replace(/\s+/g, ' ').trim();
const cleanBlock = (value: string | number) => String(value).normalize('NFC').trim();

const toNumber = (value: unknown): number | null => {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
};

const isImagePath = (value: string) => /^https?:\/\/\S+$/i.test(value) || /^\/[^\s/]\S*$/.test(value);

/**
 * Payload của form quản trị -> dữ liệu đã chuẩn hoá và danh sách lỗi. Dịch vụ tự kiểm tra lại dù BFF đã kiểm,
 * vì thông điệp TCP có thể tới từ nơi khác. Nhận cả các tên trường thay thế mà frontend và backend cũ dùng
 * (`product_name_vn`, `usageInstructions`, `category`, `subcategory`, `categories[]`, `detailDescription`).
 *
 * @param options.partial true khi sửa: chỉ xử lý những trường có trong payload
 */
export const normalizeProductInput = (payload: unknown, options: { partial: boolean }): NormalizeResult => {
  const errors: string[] = [];
  const value: NormalizedProductInput = {};

  if (typeof payload !== 'object' || payload === null || Array.isArray(payload)) {
    return { value, errors: ['payload: phải là một đối tượng JSON'] };
  }
  const input = payload as Record<string, unknown>;
  const first = (...keys: string[]): unknown =>
    keys.map((key) => input[key]).find((item) => item !== undefined && item !== null && item !== '');
  const sent = (...keys: string[]) => keys.some((key) => input[key] !== undefined);

  // --- Tên
  if (sent('name', 'product_name_vn') || !options.partial) {
    const raw = first('name', 'product_name_vn');
    const name = isText(raw) ? cleanLine(raw) : '';
    if (name.length < 2 || name.length > 255) errors.push('name: tên sản phẩm phải dài từ 2 đến 255 ký tự');
    else value.name = name;
  }

  // --- Các trường chữ tuỳ chọn; chuỗi rỗng nghĩa là xoá.
  const optionalText = (
    target: keyof NormalizedProductInput,
    keys: string[],
    maxLength: number,
    clean: (text: string | number) => string,
  ) => {
    if (!sent(...keys)) return;
    const raw = first(...keys);
    if (raw === undefined) {
      (value[target] as string | null) = null;
      return;
    }
    if (!isText(raw)) {
      errors.push(`${keys[0]}: phải là chuỗi`);
      return;
    }
    const text = clean(raw);
    if (text.length > maxLength) errors.push(`${keys[0]}: tối đa ${maxLength} ký tự`);
    else (value[target] as string | null) = text || null;
  };
  optionalText('nameEn', ['product_name_en', 'nameEn'], 255, cleanLine);
  optionalText('sku', ['sku'], 80, cleanLine);
  optionalText('brand', ['brand'], 160, cleanLine);
  optionalText('volume', ['volume'], 120, cleanLine);
  optionalText('origin', ['origin'], 120, cleanLine);
  optionalText('benefits', ['benefits'], MAX_LONG_TEXT, cleanBlock);
  optionalText('shortDescription', ['shortDescription', 'short_description'], MAX_LONG_TEXT, cleanBlock);
  optionalText('description', ['description', 'detailDescription'], MAX_LONG_TEXT, cleanBlock);
  optionalText('ingredients', ['ingredients'], MAX_LONG_TEXT, cleanBlock);
  optionalText('usageInstructions', ['usage_instructions', 'usageInstructions'], MAX_LONG_TEXT, cleanBlock);

  // --- Nhãn phân loại: null / chuỗi rỗng = tự động ("Phân loại"); còn lại phải đúng danh sách (gộp khoảng trắng).
  if (sent('variantLabel', 'variant_label')) {
    const raw = input['variantLabel'] !== undefined ? input['variantLabel'] : input['variant_label'];
    const label = typeof raw === 'string' ? cleanLine(raw).replace(/\s*\/\s*/g, ' / ') : raw;
    if (label === null || label === '') value.variantLabel = null;
    else if (isVariantLabel(label)) value.variantLabel = label;
    else {
      errors.push(
        `variantLabel: phải là một trong ${VARIANT_LABELS.join(', ')} (hoặc hai nhãn khác nhau ghép " / "), hoặc null`,
      );
    }
  }

  // --- Slug tự đặt; để trống thì hệ thống sinh từ tên (xem catalog-slug.util và AdminProductService.resolveSlug).
  const rawSlug = first('slug');
  if (rawSlug !== undefined) {
    const slug = isText(rawSlug) ? String(rawSlug).trim() : '';
    if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug) || slug.length > 300) {
      errors.push('slug: chỉ gồm chữ thường không dấu, số và dấu gạch ngang, tối đa 300 ký tự');
    } else if (PRODUCT_CODE_PATTERN.test(slug)) {
      // /products/sp000123 được đọc là mã SP, nên slug dạng mã sẽ không bao giờ mở được trang của chính nó.
      errors.push('slug: không được có dạng mã sản phẩm (SP + 6 chữ số)');
    } else value.slug = slug;
  }

  // --- Giá và tồn kho
  if (sent('sale_price') || !options.partial) {
    const price = toNumber(input['sale_price']);
    if (price === null || price < 0 || price > MAX_INT) errors.push('sale_price: giá bán phải là số từ 0 trở lên');
    else value.salePrice = Math.round(price);
  }
  if (sent('original_price') || !options.partial) {
    const raw = input['original_price'];
    if (raw === undefined || raw === null || raw === '') value.originalPrice = null;
    else {
      const price = toNumber(raw);
      if (price === null || price < 0 || price > MAX_INT)
        errors.push('original_price: giá gốc phải là số từ 0 trở lên');
      else value.originalPrice = Math.round(price);
    }
  }
  if (sent('stock') || !options.partial) {
    const stock = input['stock'] === undefined ? 0 : toNumber(input['stock']);
    if (stock === null || !Number.isInteger(stock) || stock < 0 || stock > MAX_INT) {
      errors.push('stock: tồn kho phải là số nguyên từ 0 trở lên');
    } else value.stockQuantity = stock;
  }

  // --- Danh mục: category_level_1..4 trước, rồi mảng categories, rồi tên cũ category / subcategory / product_type.
  const categories = Array.isArray(input['categories']) ? (input['categories'] as unknown[]) : [];
  if (categories.length > MAX_CATEGORY_LEVELS) errors.push(`categories: tối đa ${MAX_CATEGORY_LEVELS} cấp danh mục`);
  const legacyNames = [undefined, 'category', 'subcategory', 'product_type'];
  const levels = Array.from({ length: MAX_CATEGORY_LEVELS }, (_unused, index) => {
    const candidates = [
      input[`category_level_${index + 1}`],
      categories[index],
      legacyNames[index] && input[legacyNames[index]],
    ];
    const name = candidates.filter(isText).map(cleanLine).find(Boolean);
    return name ?? '';
  });
  const categoryPath = levels.filter(Boolean);
  if (categoryPath.some((name) => name.length > 160)) errors.push('categories: tên danh mục tối đa 160 ký tự');
  else if (categoryPath.length > 0) value.categoryPath = categoryPath;

  // --- Ảnh
  const rawImages = input['images'];
  const rawPrimary = first('image_url');
  if (rawImages !== undefined && !Array.isArray(rawImages)) errors.push('images: phải là mảng đường dẫn ảnh');
  else if (rawImages !== undefined || rawPrimary !== undefined) {
    const list = [rawPrimary, ...((rawImages as unknown[] | undefined) ?? [])]
      .filter((item) => item !== undefined && item !== null && item !== '')
      .map((item) => (isText(item) ? String(item).trim() : ''));
    const unique = [...new Set(list.filter(Boolean))];
    if (list.some((url) => !url || url.length > MAX_URL_LENGTH || !isImagePath(url))) {
      errors.push('images: đường dẫn ảnh phải bắt đầu bằng http://, https:// hoặc /');
    } else if (unique.length > MAX_IMAGES) errors.push(`images: tối đa ${MAX_IMAGES} ảnh`);
    else {
      value.images = unique;
      value.replaceImages = rawImages !== undefined;
    }
  }

  // --- Loại da: "Da dầu, Da mụn" hoặc mảng.
  if (sent('skin_type', 'skinTypes')) {
    const raw = input['skin_type'] ?? input['skinTypes'];
    const names = (Array.isArray(raw) ? raw : isText(raw) ? String(raw).split(',') : []).filter(isText).map(cleanLine);
    const seen = new Set<string>();
    value.skinTypes = names.filter((name) => {
      const key = name.toLocaleLowerCase('vi');
      if (!name || seen.has(key)) return false;
      seen.add(key);
      return true;
    });
    if (value.skinTypes.some((name) => name.length > 120)) errors.push('skin_type: tên loại da tối đa 120 ký tự');
  }

  // --- Trạng thái
  if (sent('isActive')) {
    const raw = input['isActive'];
    if (raw === true || raw === 'true') value.isActive = true;
    else if (raw === false || raw === 'false') value.isActive = false;
    else errors.push('isActive: phải là true hoặc false');
  } else if (!options.partial) value.isActive = true;

  return { value, errors };
};
