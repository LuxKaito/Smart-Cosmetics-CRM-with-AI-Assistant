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

const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;
/** Có phần giờ nhưng không có múi giờ: `2026-12-01T10:30`, `2026-12-01T10:30:15.250`. */
const LOCAL_DATE_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,3})?)?$/;

/**
 * Mốc hiệu lực của voucher từ chuỗi quản trị viên gửi. Ngày hiệu lực là ngày theo giờ Việt Nam, tính cả hai đầu:
 * - `yyyy-mm-dd`: bắt đầu lúc 00:00:00.000 +07:00, kết thúc lúc 23:59:59.999 +07:00 của ngày đó;
 * - ISO đầy đủ có múi giờ (`Z`, `+07:00`): giữ nguyên thời điểm;
 * - ISO có giờ mà thiếu múi giờ: hiểu là giờ Việt Nam (`new Date()` sẽ đọc theo múi giờ của máy chủ).
 * Trả null khi không đọc được hoặc ngày không có thật (2026-02-30).
 */
export const voucherDateBound = (value: string, bound: 'start' | 'end'): Date | null => {
  const trimmed = typeof value === 'string' ? value.trim() : '';
  let iso = trimmed;
  if (DATE_ONLY.test(trimmed)) {
    // Date.parse nhận 2026-02-30 thành 02/03: so lại phần ngày để loại.
    if (new Date(`${trimmed}T00:00:00.000Z`).toISOString().slice(0, 10) !== trimmed) return null;
    iso = `${trimmed}T${bound === 'start' ? '00:00:00.000' : '23:59:59.999'}+07:00`;
  } else if (LOCAL_DATE_TIME.test(trimmed)) {
    iso = `${trimmed}+07:00`;
  }
  const date = new Date(iso);
  return iso && !Number.isNaN(date.getTime()) ? date : null;
};

/** Các cột quản trị viên được sửa. `usedCount` không bao giờ nằm ở đây: chỉ đơn hàng mới đổi số lượt dùng. */
export interface VoucherPatch {
  code?: string;
  name?: string;
  description?: string | null;
  discountType?: VoucherDiscountType;
  discountValue?: number;
  minOrderValue?: number;
  maxDiscount?: number | null;
  startDate?: Date;
  endDate?: Date;
  usageLimit?: number;
  perUserLimit?: number;
  isActive?: boolean;
}

/** Dữ liệu sửa voucher mà bên gọi gửi (UpdateVoucherDto; null chỉ hợp lệ ở maxDiscount, description). */
export interface VoucherChanges {
  code?: string | null;
  name?: string | null;
  description?: string | null;
  discountType?: VoucherDiscountType | null;
  discountValue?: number | null;
  minOrderValue?: number | null;
  maxDiscount?: number | null;
  startDate?: string | null;
  endDate?: string | null;
  usageLimit?: number | null;
  perUserLimit?: number | null;
  isActive?: boolean | null;
}

const NON_NULLABLE = [
  'code',
  'name',
  'discountType',
  'discountValue',
  'minOrderValue',
  'startDate',
  'endDate',
  'usageLimit',
  'perUserLimit',
  'isActive',
] as const;

/**
 * Đổi dữ liệu sửa thành các cột sẽ ghi: chỉ trường được gửi (khác undefined), theo danh sách cho phép. BFF đã từ chối
 * null ở trường không nhận null; ở đây kiểm lại cho bên gọi TCP khác. Trả `invalid` = tên trường sai.
 */
export const voucherPatchOf = (changes: VoucherChanges): { patch: VoucherPatch } | { invalid: string } => {
  const input = changes ?? {};
  const nullField = NON_NULLABLE.find((field) => input[field] === null);
  if (nullField) return { invalid: nullField };

  const patch: VoucherPatch = {};
  if (input.code != null) patch.code = input.code.trim().toUpperCase();
  if (input.name != null) patch.name = input.name.trim();
  if (input.description !== undefined) patch.description = input.description?.trim() || null;
  if (input.discountType != null) patch.discountType = input.discountType;
  if (input.discountValue != null) patch.discountValue = input.discountValue;
  if (input.minOrderValue != null) patch.minOrderValue = input.minOrderValue;
  // 0 cũng là "không có trần", như khi tạo.
  if (input.maxDiscount !== undefined) patch.maxDiscount = input.maxDiscount || null;
  for (const [field, bound] of [
    ['startDate', 'start'],
    ['endDate', 'end'],
  ] as const) {
    const raw = input[field];
    if (raw == null) continue;
    const date = voucherDateBound(raw, bound);
    if (!date) return { invalid: field };
    patch[field] = date;
  }
  if (input.usageLimit != null) patch.usageLimit = input.usageLimit;
  if (input.perUserLimit != null) patch.perUserLimit = input.perUserLimit;
  if (input.isActive != null) patch.isActive = input.isActive;
  return { patch };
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
