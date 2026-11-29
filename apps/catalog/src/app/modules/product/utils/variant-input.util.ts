import { HttpStatus } from '@nestjs/common';
import { ERROR_CODE } from '@common/constants/enum/error-code.enum';
import { PRODUCT_VARIANTS_MAX } from '@common/interfaces/gateway/admin-product/admin-product.dto';
import { rpcError } from '@common/utils/rpc.util';

/** Một biến thể của form quản trị sau khi chuẩn hoá. Thiếu `variantId` = tạo mới. */
export interface NormalizedVariantInput {
  variantId: string | undefined;
  title: string;
  sku: string | null;
  salePrice: number;
  originalPrice: number | null;
  stockQuantity: number;
  /**
   * Tồn kho lúc quản trị mở form; undefined khi không gửi. Bằng stockQuantity = ô tồn kho không sửa: không đụng tồn kho.
   */
  expectedStockQuantity?: number;
  /** "Đang bán" (mặc định true). false: hàng tặng, tester, mã chưa giá; được để giá 0đ. */
  isSellable: boolean;
  imageUrl: string | null;
}

export interface VariantPlan {
  create: NormalizedVariantInput[];
  update: { id: string; input: NormalizedVariantInput }[];
  /** Khoá các biến thể đang có không còn trong danh sách. */
  remove: string[];
}

const VARIANT_ID_PATTERN = /^\d{1,19}$/;
const MAX_INT = 2_000_000_000;
const MAX_URL_LENGTH = 1000;

const cleanLine = (value: unknown): string =>
  typeof value === 'string' || typeof value === 'number'
    ? String(value).normalize('NFC').replace(/\s+/g, ' ').trim()
    : '';

const toInt = (value: unknown): number | null => {
  const parsed = typeof value === 'string' && value.trim() !== '' ? Number(value) : value;
  return typeof parsed === 'number' && Number.isInteger(parsed) ? parsed : null;
};

/**
 * `variants[]` của form quản trị -> danh sách đã chuẩn hoá và lỗi dạng "<trường>: <lý do>" (cùng kiểu với
 * normalizeProductInput). `undefined` khi payload không gửi trường này (giữ nguyên biến thể đang có). Mảng rỗng không
 * lỗi ở đây: `planVariantChanges` báo VARIANT_REQUIRED.
 *
 * Quy tắc: tên 1–255 ký tự, không trùng (bỏ qua hoa thường và khoảng trắng thừa: cùng quy tắc với chỉ mục
 * `lower(btrim(title))` của database, vì tên đã gộp khoảng trắng trước khi lưu); giá bán là số nguyên > 0 (dòng không
 * bán — `isSellable` false — được 0); giá gốc null hoặc lớn hơn giá bán; tồn kho là số nguyên >= 0; `variantId` là
 * chuỗi số, không trùng.
 */
export const normalizeVariantInputs = (
  raw: unknown,
): { value: NormalizedVariantInput[] | undefined; errors: string[] } => {
  if (raw === undefined) return { value: undefined, errors: [] };
  if (!Array.isArray(raw)) return { value: undefined, errors: ['variants: phải là mảng biến thể'] };
  if (raw.length > PRODUCT_VARIANTS_MAX) {
    return { value: undefined, errors: [`variants: tối đa ${PRODUCT_VARIANTS_MAX} biến thể`] };
  }

  const errors: string[] = [];
  const ids = new Set<string>();
  const titles = new Set<string>();
  const value = raw.map((entry, index): NormalizedVariantInput => {
    const field = (name: string) => `variants[${index}].${name}`;
    const input = (typeof entry === 'object' && entry !== null ? entry : {}) as Record<string, unknown>;

    const rawId = input['variantId'] ?? input['variant_id'];
    let variantId: string | undefined;
    if (rawId !== undefined && rawId !== null && rawId !== '') {
      const id = String(rawId).trim();
      if (!VARIANT_ID_PATTERN.test(id)) errors.push(`${field('variantId')}: phải là chuỗi số`);
      else if (ids.has(id)) errors.push(`${field('variantId')}: trùng với biến thể khác trong danh sách`);
      else ids.add(id);
      variantId = id;
    }

    const title = cleanLine(input['title'] ?? input['variant_title']);
    if (!title || title.length > 255) errors.push(`${field('title')}: tên biến thể phải dài từ 1 đến 255 ký tự`);
    else if (titles.has(title.toLocaleLowerCase('vi'))) errors.push(`${field('title')}: trùng tên với biến thể khác`);
    else titles.add(title.toLocaleLowerCase('vi'));

    const sku = cleanLine(input['sku']);
    if (sku.length > 80) errors.push(`${field('sku')}: tối đa 80 ký tự`);

    const rawSellable = input['isSellable'] ?? input['is_sellable'];
    if (rawSellable !== undefined && rawSellable !== null && typeof rawSellable !== 'boolean') {
      errors.push(`${field('isSellable')}: phải là true hoặc false`);
    }
    const isSellable = rawSellable !== false;

    const salePrice = toInt(input['salePrice'] ?? input['sale_price']);
    if (salePrice === null || salePrice < (isSellable ? 1 : 0) || salePrice > MAX_INT) {
      errors.push(
        isSellable
          ? `${field('salePrice')}: giá bán phải là số nguyên lớn hơn 0`
          : `${field('salePrice')}: giá bán phải là số nguyên từ 0 trở lên`,
      );
    }

    const rawOriginal = input['originalPrice'] ?? input['original_price'];
    let originalPrice: number | null = null;
    if (rawOriginal !== undefined && rawOriginal !== null && rawOriginal !== '') {
      originalPrice = toInt(rawOriginal);
      if (originalPrice === null || originalPrice > MAX_INT || (salePrice !== null && originalPrice <= salePrice)) {
        errors.push(`${field('originalPrice')}: giá gốc phải để trống hoặc lớn hơn giá bán`);
      }
    }

    const stockQuantity = toInt(input['stockQuantity'] ?? input['stock_quantity'] ?? input['stock']);
    if (stockQuantity === null || stockQuantity < 0 || stockQuantity > MAX_INT) {
      errors.push(`${field('stockQuantity')}: tồn kho phải là số nguyên từ 0 trở lên`);
    }

    const rawExpected = input['expectedStockQuantity'] ?? input['expected_stock_quantity'];
    let expectedStockQuantity: number | undefined;
    if (rawExpected !== undefined && rawExpected !== null && rawExpected !== '') {
      const expected = toInt(rawExpected);
      if (expected === null || expected < 0) {
        errors.push(`${field('expectedStockQuantity')}: phải là số nguyên từ 0 trở lên`);
      } else if (variantId === undefined) {
        errors.push(`${field('expectedStockQuantity')}: chỉ gửi kèm biến thể đang có (có variantId)`);
      } else expectedStockQuantity = expected;
    }

    const imageUrl = cleanLine(input['imageUrl'] ?? input['image_url']);
    if (imageUrl && (imageUrl.length > MAX_URL_LENGTH || !/^(https?:\/\/\S+|\/[^\s/]\S*)$/i.test(imageUrl))) {
      errors.push(`${field('imageUrl')}: đường dẫn ảnh phải bắt đầu bằng http://, https:// hoặc /`);
    }

    return {
      variantId,
      title,
      sku: sku || null,
      salePrice: salePrice ?? 0,
      originalPrice,
      stockQuantity: stockQuantity ?? 0,
      ...(expectedStockQuantity !== undefined ? { expectedStockQuantity } : {}),
      isSellable,
      imageUrl: imageUrl || null,
    };
  });

  return { value: errors.length > 0 ? undefined : value, errors };
};

/**
 * Danh sách gửi lên so với biến thể đang có: có id = sửa, thiếu id = tạo mới, biến thể đang có không còn trong danh
 * sách = xoá (bên gọi kiểm VARIANT_IN_USE trước khi xoá). Phải còn ít nhất một biến thể (400 VARIANT_REQUIRED); id không
 * thuộc sản phẩm thì 400 VARIANT_INVALID.
 */
export const planVariantChanges = (existingIds: readonly string[], inputs: NormalizedVariantInput[]): VariantPlan => {
  if (inputs.length === 0) {
    throw rpcError(ERROR_CODE.VARIANT_REQUIRED, HttpStatus.BAD_REQUEST, {
      reason: 'Sản phẩm phải có ít nhất một biến thể.',
    });
  }
  const known = new Set(existingIds.map(String));
  const plan: VariantPlan = { create: [], update: [], remove: [] };
  for (const input of inputs) {
    if (input.variantId === undefined) {
      plan.create.push(input);
      continue;
    }
    if (!known.has(input.variantId)) {
      throw rpcError(ERROR_CODE.VARIANT_INVALID, HttpStatus.BAD_REQUEST, { variantId: input.variantId });
    }
    plan.update.push({ id: input.variantId, input });
  }
  const kept = new Set(plan.update.map((item) => item.id));
  plan.remove = existingIds.map(String).filter((id) => !kept.has(id));
  return plan;
};
