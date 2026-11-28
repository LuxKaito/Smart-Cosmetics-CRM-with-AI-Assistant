import { VoucherDisabledReason, VoucherDiscountType } from '@common/interfaces/gateway/voucher/voucher.dto';

/** Phần của một voucher mà quy tắc tính cần tới; entity Voucher thoả kiểu này. */
export interface VoucherRule {
  discountType: VoucherDiscountType;
  discountValue: number;
  minOrderValue: number;
  maxDiscount: number | null;
  startDate: Date;
  endDate: Date;
  /** 0 = không giới hạn. */
  usageLimit: number;
  usedCount: number;
  /** Số lần mỗi khách được dùng; 0 = không giới hạn. */
  perUserLimit: number;
  isActive: boolean;
}

export type VoucherUnavailableReason = Extract<
  VoucherDisabledReason,
  'INACTIVE' | 'NOT_STARTED' | 'EXPIRED' | 'OUT_OF_USES'
>;

export interface VoucherEvaluation {
  eligible: boolean;
  disabledReason: VoucherDisabledReason | null;
  missingAmount: number;
  discountAmount: number;
}

/** Vì sao voucher chưa dùng được, xét riêng voucher (chưa xét giỏ hàng và khách); null khi đang chạy. */
export const getVoucherUnavailableReason = (voucher: VoucherRule, now: Date): VoucherUnavailableReason | null => {
  if (!voucher.isActive) return 'INACTIVE';
  if (now < voucher.startDate) return 'NOT_STARTED';
  if (now > voucher.endDate) return 'EXPIRED';
  if (voucher.usageLimit > 0 && voucher.usedCount >= voucher.usageLimit) return 'OUT_OF_USES';
  return null;
};

/**
 * Số tiền được giảm trên tiền hàng. Loại phần trăm: làm tròn xuống, có trần `maxDiscount`.
 * Loại số tiền cố định: không vượt tiền hàng.
 */
export const calculateVoucherDiscount = (voucher: VoucherRule, merchandiseTotal: number): number => {
  if (merchandiseTotal <= 0) return 0;
  if (voucher.discountType === 'fixed') return Math.min(voucher.discountValue, merchandiseTotal);

  const raw = Math.floor((merchandiseTotal * voucher.discountValue) / 100);
  const capped = voucher.maxDiscount && voucher.maxDiscount > 0 ? Math.min(raw, voucher.maxDiscount) : raw;
  return Math.min(capped, merchandiseTotal);
};

export const evaluateVoucher = (
  voucher: VoucherRule,
  input: { merchandiseTotal: number; now: Date; usedByCustomer: number },
): VoucherEvaluation => {
  const blocked = (disabledReason: VoucherDisabledReason, missingAmount = 0): VoucherEvaluation => ({
    eligible: false,
    disabledReason,
    missingAmount,
    discountAmount: 0,
  });

  const unavailable = getVoucherUnavailableReason(voucher, input.now);
  if (unavailable) return blocked(unavailable);
  if (voucher.perUserLimit > 0 && input.usedByCustomer >= voucher.perUserLimit) return blocked('USER_LIMIT_REACHED');
  if (input.merchandiseTotal < voucher.minOrderValue) {
    return blocked('MIN_ORDER_NOT_MET', voucher.minOrderValue - input.merchandiseTotal);
  }

  return {
    eligible: true,
    disabledReason: null,
    missingAmount: 0,
    discountAmount: calculateVoucherDiscount(voucher, input.merchandiseTotal),
  };
};

/** Kiểm tra định nghĩa voucher khi quản trị viên tạo hoặc sửa; trả mã lỗi hoặc null. */
export const validateVoucherDefinition = (definition: {
  discountType: VoucherDiscountType;
  discountValue: number;
  startDate: Date;
  endDate: Date;
}): 'INVALID_VOUCHER_DISCOUNT' | 'INVALID_VOUCHER_DATE_RANGE' | null => {
  if (definition.discountValue <= 0) return 'INVALID_VOUCHER_DISCOUNT';
  if (definition.discountType === 'percent' && definition.discountValue > 100) return 'INVALID_VOUCHER_DISCOUNT';
  if (definition.endDate < definition.startDate) return 'INVALID_VOUCHER_DATE_RANGE';
  return null;
};
