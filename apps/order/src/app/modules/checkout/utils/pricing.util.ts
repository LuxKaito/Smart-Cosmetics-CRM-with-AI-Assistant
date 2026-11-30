import { ShopSettingsDto } from '@common/interfaces/gateway/settings/settings.dto';
import { ProductSnapshotTcpResponse } from '@common/interfaces/tcp/contracts/catalog.contract';
import { removeDiacritics } from '@common/utils/string.util';

/**
 * Phí giao hàng, ngưỡng miễn phí, danh sách tỉnh nội thành và số ngày giao dự kiến lấy từ cài đặt cửa hàng (catalog,
 * trang Cài đặt của admin), mục 6.5 của thiết kế. Miễn phí khi tiền hàng (sau giảm giá sản phẩm, trước voucher) đạt
 * `freeShippingThreshold`.
 */
export type ShippingRules = ShopSettingsDto['shipping'];

/** Giữ giá trị `inner_hcm` của hợp đồng (CheckoutShippingDto.zone); vùng nội thành thật do `innerProvinces` quyết định. */
export type ShippingZone = 'inner_hcm' | 'nationwide';

/** Một dòng giỏ đã ghép với giá hiện tại lấy từ catalog. */
export interface PricingLineInput {
  productCode: string;
  /** Biến thể của dòng; null khi sản phẩm không có biến thể (dữ liệu cũ). Thiếu = null. */
  variantId?: string | null;
  variantTitle?: string | null;
  /** Nhãn phân loại của sản phẩm ("Dung tích"); null = "Phân loại". Thiếu = null. */
  variantLabel?: string | null;
  name: string;
  image: string | null;
  quantity: number;
  /** Giá bán THƯỜNG hiện tại của biến thể (kể cả khi dòng hưởng giá flash). */
  salePrice: number;
  originalPrice: number | null;
  /** Giá lúc bỏ vào giỏ. */
  priceSnapshot: number;
  /** Có khi dòng hưởng giá flash (xem `effectiveUnitPrice`); đi kèm `flashPrice`. */
  flashSaleItemId?: string;
  flashPrice?: number;
}

export interface PricedLine {
  productId: string;
  variantId: string | null;
  variantTitle: string | null;
  variantLabel: string | null;
  name: string;
  image: string | null;
  quantity: number;
  unitPrice: number;
  originalUnitPrice: number;
  lineTotal: number;
  lineOriginalTotal: number;
  lineDiscount: number;
  priceSnapshot: number;
  priceChanged: boolean;
  /** Dòng hưởng giá flash: saga đặt hàng gửi khoá này sang catalog để trừ suất lúc giữ hàng. */
  flashSaleItemId?: string;
}

/** Giá một dòng được hưởng theo ảnh chụp sản phẩm của catalog (quy tắc 3, 4, 8 của kế hoạch flash sale). */
export interface EffectiveUnitPrice {
  /** Đơn giá tính tiền: giá flash khi dòng hưởng flash, ngược lại giá bán thường. */
  unitPrice: number;
  /** Khoá dòng flash khi dòng hưởng giá flash; null khi tính giá thường. */
  flashSaleItemId: string | null;
  /**
   * Số lượng vượt giới hạn mỗi đơn của dòng flash (vẫn còn suất): tóm tắt thanh toán và đặt hàng báo lỗi
   * FLASH_SALE_LIMIT_EXCEEDED; giỏ hàng chỉ hiện giá thường để khách còn sửa được số lượng.
   */
  limitExceeded: boolean;
  /** Giới hạn mỗi đơn của dòng flash đang chạy; null khi sản phẩm không có flash. */
  perOrderLimit: number | null;
}

/**
 * MỘT hàm quyết định giá cho giỏ hàng, tóm tắt thanh toán và tạo đơn, để ba nơi không bao giờ lệch nhau.
 * Không ném lỗi (giỏ hàng phải xem được kể cả khi vượt giới hạn); bên tính tiền tự báo lỗi khi `limitExceeded`.
 *
 * - Không có flash, hoặc catalog đã báo flash nhưng đồng hồ ở đây đã qua `endsAt`: giá thường.
 * - Hết suất: giá thường, không xét giới hạn (dòng không còn là flash).
 * - Số lượng > giới hạn mỗi đơn: `limitExceeded`, giá thường.
 * - Còn suất ít hơn số lượng: giá thường (không chia nửa flash nửa thường).
 * - Giá flash không thấp hơn giá thường (catalog đã lọc, kiểm lại cho chắc): giá thường.
 */
export const effectiveUnitPrice = (
  product: Pick<ProductSnapshotTcpResponse, 'salePrice' | 'flashSale'>,
  quantity: number,
  now: Date = new Date(),
): EffectiveUnitPrice => {
  const regular: EffectiveUnitPrice = {
    unitPrice: product.salePrice,
    flashSaleItemId: null,
    limitExceeded: false,
    perOrderLimit: null,
  };
  const flash = product.flashSale;
  if (!flash) return regular;

  const endsAt = new Date(flash.endsAt).getTime();
  if (!Number.isFinite(endsAt) || endsAt <= now.getTime()) return regular;
  if (!(flash.flashPrice > 0 && flash.flashPrice < product.salePrice)) return regular;
  if (flash.remaining <= 0) return regular;

  const withLimit = { ...regular, perOrderLimit: flash.perOrderLimit };
  if (quantity > flash.perOrderLimit) return { ...withLimit, limitExceeded: true };
  if (flash.remaining < quantity) return withLimit;
  return { ...withLimit, unitPrice: flash.flashPrice, flashSaleItemId: flash.itemId };
};

export interface PricedCart {
  items: PricedLine[];
  /** Tạm tính: tổng giá gốc. */
  subtotal: number;
  /** Giảm giá sản phẩm: chênh lệch giá gốc và giá bán. */
  itemDiscount: number;
  /** Tiền hàng = tạm tính − giảm giá sản phẩm. */
  merchandiseTotal: number;
}

export interface ShippingQuote {
  method: string;
  deliveryLabel: string;
  zone: ShippingZone;
  fee: number;
  feeBeforeDiscount: number;
  freeShippingApplied: boolean;
  freeShippingThreshold: number;
  estimatedDeliveryMinDays: number;
  estimatedDeliveryMaxDays: number;
  estimatedDeliveryDate: string;
  estimatedDeliveryText: string;
  estimatedDeliveryWindow: { from: string; to: string };
}

export const priceLines = (lines: PricingLineInput[]): PricedCart => {
  const items = lines.map((line): PricedLine => {
    // Giá gốc trong dữ liệu có thể trống hoặc thấp hơn giá bán; khi đó coi như không giảm giá.
    const originalUnitPrice = Math.max(line.salePrice, line.originalPrice ?? line.salePrice);
    // Dòng flash: đơn giá là giá flash, phần chênh với giá gốc (hoặc giá thường) tính vào giảm giá sản phẩm. Voucher
    // vẫn tính trên tiền hàng sau giảm như mọi dòng khác (quy tắc 9).
    const isFlash = !!line.flashSaleItemId && typeof line.flashPrice === 'number';
    const unitPrice = isFlash ? (line.flashPrice as number) : line.salePrice;
    const lineTotal = unitPrice * line.quantity;
    const lineOriginalTotal = originalUnitPrice * line.quantity;
    return {
      productId: line.productCode,
      variantId: line.variantId ?? null,
      variantTitle: line.variantTitle ?? null,
      variantLabel: line.variantLabel ?? null,
      name: line.name,
      image: line.image,
      quantity: line.quantity,
      unitPrice,
      originalUnitPrice,
      lineTotal,
      lineOriginalTotal,
      lineDiscount: lineOriginalTotal - lineTotal,
      priceSnapshot: line.priceSnapshot,
      // So với giá THƯỜNG: giá trong giỏ được chụp theo giá thường, nên dòng flash không bị báo "giá đã đổi".
      priceChanged: line.priceSnapshot !== line.salePrice,
      ...(isFlash ? { flashSaleItemId: line.flashSaleItemId } : {}),
    };
  });

  const subtotal = items.reduce((sum, item) => sum + item.lineOriginalTotal, 0);
  const itemDiscount = items.reduce((sum, item) => sum + item.lineDiscount, 0);
  return { items, subtotal, itemDiscount, merchandiseTotal: subtotal - itemDiscount };
};

/** Chuỗi đã bỏ dấu, viết thường, mọi ký tự khác chữ và số coi như khoảng trắng, tách thành từ. */
const provinceWords = (text: string): string[] => {
  const normalized = removeDiacritics(text)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
  return normalized ? normalized.split(' ') : [];
};

/**
 * Tỉnh của địa chỉ giao có thuộc vùng nội thành không, theo `shipping.innerProvinces` của cài đặt (luật ghi ở mô tả
 * của ShippingSettingsDto.innerProvinces). Khách gõ tên tỉnh nhiều cách ("TP. HCM", "Sài Gòn"…), nên so trên chuỗi đã
 * bỏ dấu, viết thường:
 * - mục nhiều từ ("Hồ Chí Minh"): tên tỉnh đã bỏ hết khoảng trắng CHỨA mục đã bỏ khoảng trắng ("hochiminh");
 * - mục một từ ("SG"): phải trùng nguyên một từ của tên tỉnh, để "Sóc Trăng" hay tên khác không bị nhận nhầm.
 */
export const isInnerProvince = (province: string | null | undefined, innerProvinces: readonly string[]): boolean => {
  if (!province) return false;
  const words = provinceWords(province);
  if (words.length === 0) return false;
  const joined = words.join('');
  return (innerProvinces ?? []).some((entry) => {
    const entryWords = provinceWords(entry ?? '');
    if (entryWords.length === 0) return false;
    return entryWords.length > 1 ? joined.includes(entryWords.join('')) : words.includes(entryWords[0]);
  });
};

const VN_OFFSET_MS = 7 * 60 * 60 * 1000;

/** Ngày (yyyy-mm-dd) theo giờ Việt Nam sau `days` ngày. Việt Nam không đổi giờ mùa nên cộng thẳng 7 tiếng. */
const vnDateAfter = (now: Date, days: number): string =>
  new Date(now.getTime() + VN_OFFSET_MS + days * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);

const shortDate = (isoDate: string): string => `${isoDate.slice(8, 10)}/${isoDate.slice(5, 7)}`;

/**
 * @param rules phần giao hàng của cài đặt cửa hàng đọc lúc tính tiền: phí, ngưỡng miễn phí, tỉnh nội thành, số ngày giao
 */
export const calculateShipping = (
  province: string | null | undefined,
  merchandiseTotal: number,
  rules: ShippingRules,
  now: Date,
): ShippingQuote => {
  const inner = isInnerProvince(province, rules.innerProvinces);
  const days = inner ? rules.innerDays : rules.nationwideDays;
  // Cài đặt đã kiểm min ≤ max khi lưu; vẫn sắp lại để một dòng dữ liệu lệch không in "từ 05/12 đến 03/12".
  const minDays = Math.min(days.min, days.max);
  const maxDays = Math.max(days.min, days.max);
  const feeBeforeDiscount = inner ? rules.innerHcmFee : rules.nationwideFee;
  const freeShippingApplied = merchandiseTotal >= rules.freeShippingThreshold;
  const from = vnDateAfter(now, minDays);
  const to = vnDateAfter(now, maxDays);

  return {
    method: 'standard',
    // Không ghi tên thành phố: vùng nội thành là danh sách tỉnh admin chọn trong Cài đặt.
    deliveryLabel: inner ? 'Giao hàng nội thành' : 'Giao hàng toàn quốc',
    zone: inner ? 'inner_hcm' : 'nationwide',
    fee: freeShippingApplied ? 0 : feeBeforeDiscount,
    feeBeforeDiscount,
    freeShippingApplied,
    freeShippingThreshold: rules.freeShippingThreshold,
    estimatedDeliveryMinDays: minDays,
    estimatedDeliveryMaxDays: maxDays,
    estimatedDeliveryDate: to,
    estimatedDeliveryText: `Dự kiến giao từ ${shortDate(from)} đến ${shortDate(to)}`,
    estimatedDeliveryWindow: { from, to },
  };
};

/** Tổng thanh toán = tiền hàng + phí giao hàng − giảm giá voucher, không nhỏ hơn 0. */
export const calculateTotal = (merchandiseTotal: number, shippingFee: number, voucherDiscount: number): number =>
  Math.max(0, merchandiseTotal + shippingFee - voucherDiscount);
