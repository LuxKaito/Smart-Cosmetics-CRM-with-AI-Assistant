import { ShopSettingsDto } from '@common/interfaces/gateway/settings/settings.dto';
import { removeDiacritics } from '@common/utils/string.util';

/**
 * Phí giao hàng và ngưỡng miễn phí lấy từ cài đặt cửa hàng (catalog, trang Cài đặt của admin), mục 6.5 của thiết kế.
 * Miễn phí khi tiền hàng (sau giảm giá sản phẩm, trước voucher) đạt `freeShippingThreshold`.
 */
export type ShippingRules = ShopSettingsDto['shipping'];

/** Số ngày giao dự kiến theo vùng; chưa đưa lên trang Cài đặt nên vẫn là hằng. */
export const DELIVERY_DAYS = {
  INNER_HCM: [1, 2] as const,
  NATIONWIDE: [3, 5] as const,
} as const;

export type ShippingZone = 'inner_hcm' | 'nationwide';

/** Một dòng giỏ đã ghép với giá hiện tại lấy từ catalog. */
export interface PricingLineInput {
  productCode: string;
  name: string;
  image: string | null;
  quantity: number;
  /** Giá bán hiện tại. */
  salePrice: number;
  originalPrice: number | null;
  /** Giá lúc bỏ vào giỏ. */
  priceSnapshot: number;
}

export interface PricedLine {
  productId: string;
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
}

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
    const lineTotal = line.salePrice * line.quantity;
    const lineOriginalTotal = originalUnitPrice * line.quantity;
    return {
      productId: line.productCode,
      name: line.name,
      image: line.image,
      quantity: line.quantity,
      unitPrice: line.salePrice,
      originalUnitPrice,
      lineTotal,
      lineOriginalTotal,
      lineDiscount: lineOriginalTotal - lineTotal,
      priceSnapshot: line.priceSnapshot,
      priceChanged: line.priceSnapshot !== line.salePrice,
    };
  });

  const subtotal = items.reduce((sum, item) => sum + item.lineOriginalTotal, 0);
  const itemDiscount = items.reduce((sum, item) => sum + item.lineDiscount, 0);
  return { items, subtotal, itemDiscount, merchandiseTotal: subtotal - itemDiscount };
};

/** Khách gõ tên tỉnh theo nhiều cách ("TP. HCM", "Sài Gòn"...), nên so trên chuỗi đã bỏ dấu. */
export const isHcmProvince = (province?: string | null): boolean => {
  if (!province) return false;
  const words = removeDiacritics(province)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
    .split(' ');
  const joined = words.join('');
  if (joined.includes('hochiminh') || joined.includes('saigon')) return true;
  // Các cách viết tắt chỉ tính khi đứng thành một từ riêng, để "Sóc Trăng" hay tên khác không bị nhận nhầm.
  return words.some((word) => word === 'hcm' || word === 'tphcm' || word === 'sg');
};

const VN_OFFSET_MS = 7 * 60 * 60 * 1000;

/** Ngày (yyyy-mm-dd) theo giờ Việt Nam sau `days` ngày. Việt Nam không đổi giờ mùa nên cộng thẳng 7 tiếng. */
const vnDateAfter = (now: Date, days: number): string =>
  new Date(now.getTime() + VN_OFFSET_MS + days * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);

const shortDate = (isoDate: string): string => `${isoDate.slice(8, 10)}/${isoDate.slice(5, 7)}`;

/** @param rules phí giao hàng của cài đặt cửa hàng đọc lúc tính tiền */
export const calculateShipping = (
  province: string | null | undefined,
  merchandiseTotal: number,
  rules: ShippingRules,
  now: Date,
): ShippingQuote => {
  const inner = isHcmProvince(province);
  const [minDays, maxDays] = inner ? DELIVERY_DAYS.INNER_HCM : DELIVERY_DAYS.NATIONWIDE;
  const feeBeforeDiscount = inner ? rules.innerHcmFee : rules.nationwideFee;
  const freeShippingApplied = merchandiseTotal >= rules.freeShippingThreshold;
  const from = vnDateAfter(now, minDays);
  const to = vnDateAfter(now, maxDays);

  return {
    method: 'standard',
    deliveryLabel: inner ? 'Giao hàng nội thành TP. Hồ Chí Minh' : 'Giao hàng toàn quốc',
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
