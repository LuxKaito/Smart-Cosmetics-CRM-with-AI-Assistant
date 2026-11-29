import { HttpStatus } from '@nestjs/common';
import { ERROR_CODE } from '@common/constants/enum/error-code.enum';
import {
  FLASH_SALE_DEFAULT_PER_ORDER_LIMIT,
  FLASH_SALE_ITEMS_MAX,
  FLASH_SALE_MAX_DURATION_MS,
  FLASH_SALE_QUOTA_MAX,
  FlashSaleItemPayloadDto,
} from '@common/interfaces/gateway/flash-sale/flash-sale.dto';
import { FlashSaleStatus } from '@common/interfaces/gateway/product/product.dto';
import { rpcError } from '@common/utils/rpc.util';
import { isSellableVariant, sortVariants } from '../../product/utils/product-variant.util';

const VARIANT_ID_PATTERN = /^\d{1,19}$/;

/** Phần của một đợt đủ để suy ra trạng thái. */
export interface FlashSaleWindow {
  isActive: boolean;
  startsAt: Date;
  endsAt: Date;
}

/**
 * Trạng thái suy ra theo giờ máy chủ (quy tắc 1). Đợt đã dừng luôn là STOPPED, kể cả khi đã quá giờ kết thúc,
 * để trang quản trị phân biệt được đợt dừng sớm và đợt chạy hết giờ.
 */
export const flashSaleStatus = (sale: FlashSaleWindow, now: Date): FlashSaleStatus => {
  if (!sale.isActive) return 'STOPPED';
  if (now.getTime() < sale.startsAt.getTime()) return 'UPCOMING';
  if (now.getTime() >= sale.endsAt.getTime()) return 'ENDED';
  return 'ACTIVE';
};

/**
 * Khung giờ quản trị gửi -> hai mốc thời gian. Lỗi FLASH_SALE_INVALID_WINDOW khi: không đọc được, bắt đầu không trước
 * kết thúc, dài quá 7 ngày, hoặc đã kết thúc (một đợt đã qua giờ thì không có ích gì).
 */
export const parseWindow = (startsAtRaw: unknown, endsAtRaw: unknown, now: Date): { startsAt: Date; endsAt: Date } => {
  const startsAt = new Date(typeof startsAtRaw === 'string' ? startsAtRaw : NaN);
  const endsAt = new Date(typeof endsAtRaw === 'string' ? endsAtRaw : NaN);
  const invalid = (reason: string) =>
    rpcError(ERROR_CODE.FLASH_SALE_INVALID_WINDOW, HttpStatus.BAD_REQUEST, {
      reason,
      maxDays: FLASH_SALE_MAX_DURATION_MS / (24 * 60 * 60 * 1000),
    });

  if (Number.isNaN(startsAt.getTime()) || Number.isNaN(endsAt.getTime())) throw invalid('INVALID_DATE');
  if (startsAt.getTime() >= endsAt.getTime()) throw invalid('STARTS_AFTER_ENDS');
  if (endsAt.getTime() - startsAt.getTime() > FLASH_SALE_MAX_DURATION_MS) throw invalid('TOO_LONG');
  if (endsAt.getTime() <= now.getTime()) throw invalid('ALREADY_ENDED');
  return { startsAt, endsAt };
};

/** Một dòng quản trị gửi đã chuẩn hoá: mã viết hoa, giới hạn mỗi đơn đã điền mặc định, thứ tự theo vị trí. */
export interface FlashSaleItemInput {
  productCode: string;
  /** Biến thể được gắn suất; bỏ trống = biến thể mặc định (FlashSaleService điền lại id thật trước khi ghi). */
  variantId?: string;
  flashPrice: number;
  quota: number;
  perOrderLimit: number;
  sortOrder: number;
}

const isIntIn = (value: unknown, min: number, max: number): value is number =>
  typeof value === 'number' && Number.isInteger(value) && value >= min && value <= max;

/**
 * Kiểm phần không cần database của các dòng (quy tắc 2): có 1–100 dòng, không trùng sản phẩm, giá flash > 0,
 * quota 1–10.000, giới hạn mỗi đơn 1–quota (bỏ trống: 2, hoặc bằng quota khi quota nhỏ hơn 2).
 * BFF đã kiểm bằng class-validator; kiểm lại ở đây vì catalog không tin dữ liệu qua TCP.
 */
export const normalizeItems = (items: FlashSaleItemPayloadDto[] | undefined | null): FlashSaleItemInput[] => {
  if (!Array.isArray(items) || items.length === 0 || items.length > FLASH_SALE_ITEMS_MAX) {
    throw rpcError(ERROR_CODE.VALIDATION_ERROR, HttpStatus.BAD_REQUEST, {
      field: 'items',
      reason: `Cần từ 1 tới ${FLASH_SALE_ITEMS_MAX} sản phẩm.`,
    });
  }

  const seen = new Set<string>();
  return items.map((item, index) => {
    const productCode = typeof item?.product_code === 'string' ? item.product_code.trim().toUpperCase() : '';
    if (!productCode) {
      throw rpcError(ERROR_CODE.VALIDATION_ERROR, HttpStatus.BAD_REQUEST, { field: `items[${index}].product_code` });
    }
    if (seen.has(productCode)) {
      throw rpcError(ERROR_CODE.VALIDATION_ERROR, HttpStatus.BAD_REQUEST, {
        field: `items[${index}].product_code`,
        reason: 'Một sản phẩm chỉ được có một dòng trong đợt.',
        productCode,
      });
    }
    seen.add(productCode);

    const rawVariantId = item.variantId ?? item.variant_id;
    const variantId =
      rawVariantId === undefined || rawVariantId === null || rawVariantId === ''
        ? undefined
        : String(rawVariantId).trim();
    if (variantId !== undefined && !VARIANT_ID_PATTERN.test(variantId)) {
      throw rpcError(ERROR_CODE.VALIDATION_ERROR, HttpStatus.BAD_REQUEST, {
        field: `items[${index}].variantId`,
        productCode,
      });
    }

    if (!isIntIn(item.flash_price, 1, Number.MAX_SAFE_INTEGER)) {
      throw rpcError(ERROR_CODE.FLASH_SALE_PRICE_INVALID, HttpStatus.BAD_REQUEST, { productCode, regularPrice: null });
    }
    if (!isIntIn(item.quota, 1, FLASH_SALE_QUOTA_MAX)) {
      throw rpcError(ERROR_CODE.VALIDATION_ERROR, HttpStatus.BAD_REQUEST, {
        field: `items[${index}].quota`,
        productCode,
        min: 1,
        max: FLASH_SALE_QUOTA_MAX,
      });
    }
    const perOrderLimit =
      item.per_order_limit === undefined || item.per_order_limit === null
        ? Math.min(FLASH_SALE_DEFAULT_PER_ORDER_LIMIT, item.quota)
        : item.per_order_limit;
    if (!isIntIn(perOrderLimit, 1, item.quota)) {
      throw rpcError(ERROR_CODE.VALIDATION_ERROR, HttpStatus.BAD_REQUEST, {
        field: `items[${index}].per_order_limit`,
        productCode,
        min: 1,
        max: item.quota,
      });
    }

    return {
      productCode,
      ...(variantId ? { variantId } : {}),
      flashPrice: item.flash_price,
      quota: item.quota,
      perOrderLimit,
      sortOrder: index,
    };
  });
};

/** Phần của biến thể cần để kiểm một dòng flash sale. */
export interface FlashSaleVariantRef {
  id: string;
  title: string;
  salePrice: number;
  /** Số còn bán được của biến thể. */
  stockQuantity: number;
  /** "Đang bán"; false = hàng tặng, tester (không gắn suất được). Thiếu = đang bán. */
  isSellable?: boolean;
}

/** Phần của sản phẩm cần để kiểm một dòng flash sale. */
export interface FlashSaleProductRef {
  id: string;
  code: string;
  salePrice: number;
  isActive: boolean;
  /** Số còn bán được (đã trừ phần đang giữ cho đơn). */
  stockQuantity: number;
  /** Các biến thể; thiếu hoặc rỗng (dữ liệu cũ) thì kiểm theo giá, tồn kho cấp sản phẩm. */
  variants?: FlashSaleVariantRef[];
}

/**
 * Biến thể được gắn suất của một dòng: `variantId` gửi lên, bỏ trống thì biến thể mặc định (id nhỏ nhất). null khi sản
 * phẩm không có biến thể. VARIANT_INVALID khi `variantId` không thuộc sản phẩm.
 */
export const resolveFlashVariant = (
  item: Pick<FlashSaleItemInput, 'productCode' | 'variantId'>,
  product: FlashSaleProductRef,
): FlashSaleVariantRef | null => {
  const variants = sortVariants(product.variants);
  if (variants.length === 0) return null;
  if (!item.variantId) return variants[0];
  const found = variants.find((variant) => String(variant.id) === String(item.variantId));
  if (!found) {
    throw rpcError(ERROR_CODE.VARIANT_INVALID, HttpStatus.BAD_REQUEST, {
      productCode: item.productCode,
      variantId: item.variantId,
    });
  }
  return found;
};

/**
 * Sản phẩm phải có và đang bán; giá flash phải thấp hơn giá bán thường HIỆN TẠI (quy tắc 2, 8).
 * @param priceChecked các mã cần kiểm giá. Khi sửa đợt, dòng giữ nguyên giá flash thì không kiểm lại: quản trị hạ giá
 *   thường giữa đợt không được làm hỏng việc sửa tên hay giờ kết thúc (dòng đó tự về giá thường theo quy tắc 8).
 */
export const checkProducts = (
  items: FlashSaleItemInput[],
  products: Map<string, FlashSaleProductRef>,
  priceChecked: (item: FlashSaleItemInput) => boolean = () => true,
  stock: { checked: (item: FlashSaleItemInput) => boolean; soldOf: (item: FlashSaleItemInput) => number } = {
    checked: () => true,
    soldOf: () => 0,
  },
): void => {
  for (const item of items) {
    const product = products.get(item.productCode);
    if (!product) {
      throw rpcError(ERROR_CODE.PRODUCT_NOT_FOUND, HttpStatus.NOT_FOUND, { productCode: item.productCode });
    }
    if (!product.isActive) {
      throw rpcError(ERROR_CODE.PRODUCT_INACTIVE, HttpStatus.BAD_REQUEST, { productCode: item.productCode });
    }
    // Giá và tồn kho của ĐÚNG biến thể được gắn suất (sản phẩm không có biến thể: của sản phẩm).
    const variant = resolveFlashVariant(item, product);
    const variantDetails = variant ? { variantId: String(variant.id) } : {};
    // Biến thể không bán thì không mua được, nên không gắn suất mới vào nó. Dòng cũ không đổi suất, đổi biến thể thì
    // không kiểm lại (quản trị vừa tắt "Đang bán" không làm hỏng việc sửa tên đợt; dòng đó tự hết suất ở API công khai).
    if (variant && stock.checked(item) && !isSellableVariant(variant)) {
      throw rpcError(ERROR_CODE.VARIANT_INVALID, HttpStatus.BAD_REQUEST, {
        productCode: item.productCode,
        ...variantDetails,
        reason: 'Phân loại này đang để "Không bán".',
      });
    }
    const regularPrice = variant ? variant.salePrice : product.salePrice;
    const inStock = Math.max(variant ? variant.stockQuantity : product.stockQuantity, 0);
    if (priceChecked(item) && item.flashPrice >= regularPrice) {
      throw rpcError(ERROR_CODE.FLASH_SALE_PRICE_INVALID, HttpStatus.BAD_REQUEST, {
        productCode: item.productCode,
        ...variantDetails,
        regularPrice,
      });
    }
    // Suất còn lại phải có hàng thật để bán: hết hàng thì không đưa vào đợt, suất không vượt tồn kho.
    const remaining = item.quota - stock.soldOf(item);
    if (stock.checked(item) && remaining > inStock) {
      throw rpcError(ERROR_CODE.FLASH_SALE_QUOTA_EXCEEDS_STOCK, HttpStatus.BAD_REQUEST, {
        productCode: item.productCode,
        ...variantDetails,
        stock: inStock,
        remaining,
      });
    }
  }
};

/** Dòng đang có của đợt, đủ để quyết định sửa thế nào. */
export interface ExistingFlashItem {
  id: string;
  productId: string;
  productCode: string;
  /** Biến thể đang được gắn suất (dòng cũ đã quy về biến thể mặc định); null khi sản phẩm không có biến thể. */
  variantId?: string | null;
  flashPrice: number;
  quota: number;
  sold: number;
}

export interface FlashSaleItemPlan {
  insert: FlashSaleItemInput[];
  update: { id: string; input: FlashSaleItemInput }[];
  delete: ExistingFlashItem[];
}

/**
 * Sửa đợt (quy tắc 7) theo SẢN PHẨM: dòng đã có được cập nhật tại chỗ (giữ khoá chính và `sold`, vì bản ghi giữ hàng
 * trỏ tới khoá chính này để trả suất), dòng mới được thêm, dòng bị bỏ được xoá. FLASH_SALE_LOCKED khi:
 * - đợt đã kết thúc hoặc đã dừng;
 * - bỏ một dòng đã bán suất;
 * - hạ quota xuống dưới số đã bán;
 * - đổi giá flash khi đợt đang chạy (dừng rồi tạo đợt mới).
 */
export const planItemChanges = (
  status: FlashSaleStatus,
  existing: ExistingFlashItem[],
  next: FlashSaleItemInput[],
): FlashSaleItemPlan => {
  if (status === 'ENDED' || status === 'STOPPED') {
    throw rpcError(ERROR_CODE.FLASH_SALE_LOCKED, HttpStatus.CONFLICT, { reason: 'SALE_CLOSED', status });
  }

  const byCode = new Map(existing.map((item) => [item.productCode, item]));
  const nextCodes = new Set(next.map((item) => item.productCode));
  const plan: FlashSaleItemPlan = { insert: [], update: [], delete: [] };

  for (const item of existing) {
    if (nextCodes.has(item.productCode)) continue;
    if (item.sold > 0) {
      throw rpcError(ERROR_CODE.FLASH_SALE_LOCKED, HttpStatus.CONFLICT, {
        reason: 'ITEM_HAS_SALES',
        productCode: item.productCode,
        sold: item.sold,
      });
    }
    plan.delete.push(item);
  }

  for (const input of next) {
    const current = byCode.get(input.productCode);
    if (!current) {
      plan.insert.push(input);
      continue;
    }
    if (input.quota < current.sold) {
      throw rpcError(ERROR_CODE.FLASH_SALE_LOCKED, HttpStatus.CONFLICT, {
        reason: 'QUOTA_BELOW_SOLD',
        productCode: input.productCode,
        sold: current.sold,
      });
    }
    // Đổi biến thể được gắn suất như đổi sang một món hàng khác: chỉ khi đợt chưa chạy và chưa bán suất nào.
    const currentVariant = current.variantId ?? null;
    const nextVariant = input.variantId ?? null;
    if (currentVariant !== null && nextVariant !== null && currentVariant !== nextVariant) {
      if (status === 'ACTIVE' || current.sold > 0) {
        throw rpcError(ERROR_CODE.FLASH_SALE_LOCKED, HttpStatus.CONFLICT, {
          reason: 'VARIANT_LOCKED',
          productCode: input.productCode,
          variantId: currentVariant,
        });
      }
    }
    if (status === 'ACTIVE' && input.flashPrice !== current.flashPrice) {
      throw rpcError(ERROR_CODE.FLASH_SALE_LOCKED, HttpStatus.CONFLICT, {
        reason: 'PRICE_LOCKED',
        productCode: input.productCode,
        flashPrice: current.flashPrice,
      });
    }
    plan.update.push({ id: current.id, input });
  }

  return plan;
};

const VN_OFFSET_MS = 7 * 60 * 60 * 1000;

/** Tiền tố mã đợt theo ngày tạo (giờ Việt Nam): FS-20261129-. */
export const flashSaleCodePrefix = (now: Date): string =>
  `FS-${new Date(now.getTime() + VN_OFFSET_MS).toISOString().slice(0, 10).replace(/-/g, '')}-`;

/** Mã kế tiếp sau các mã đã có cùng tiền tố: FS-20261129-01, -02… */
export const nextFlashSaleCode = (prefix: string, existingCodes: string[]): string => {
  const max = existingCodes.reduce((highest, code) => {
    const sequence = Number(code.slice(prefix.length));
    return code.startsWith(prefix) && Number.isInteger(sequence) ? Math.max(highest, sequence) : highest;
  }, 0);
  return `${prefix}${String(max + 1).padStart(2, '0')}`;
};
