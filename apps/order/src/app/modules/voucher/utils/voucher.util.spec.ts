import {
  calculateVoucherDiscount,
  evaluateVoucher,
  getVoucherUnavailableReason,
  validateVoucherDefinition,
  VoucherRule,
} from './voucher.util';

const now = new Date('2026-11-26T03:00:00.000Z');

const voucher = (overrides: Partial<VoucherRule> = {}): VoucherRule => ({
  discountType: 'percent',
  discountValue: 10,
  minOrderValue: 200_000,
  maxDiscount: 50_000,
  startDate: new Date('2026-11-01T00:00:00.000Z'),
  endDate: new Date('2026-11-30T16:59:59.000Z'),
  usageLimit: 100,
  usedCount: 0,
  perUserLimit: 1,
  isActive: true,
  ...overrides,
});

describe('getVoucherUnavailableReason', () => {
  it('voucher đang chạy thì không có lý do', () => {
    expect(getVoucherUnavailableReason(voucher(), now)).toBeNull();
  });

  it('đã ngừng kích hoạt', () => {
    expect(getVoucherUnavailableReason(voucher({ isActive: false }), now)).toBe('INACTIVE');
  });

  it('chưa tới ngày bắt đầu', () => {
    expect(getVoucherUnavailableReason(voucher({ startDate: new Date('2026-12-01T00:00:00.000Z') }), now)).toBe(
      'NOT_STARTED',
    );
  });

  it('đã qua ngày kết thúc; đúng thời điểm kết thúc vẫn còn hiệu lực', () => {
    expect(getVoucherUnavailableReason(voucher({ endDate: new Date('2026-11-25T00:00:00.000Z') }), now)).toBe(
      'EXPIRED',
    );
    expect(getVoucherUnavailableReason(voucher({ endDate: now }), now)).toBeNull();
  });

  it('hết lượt dùng; usageLimit = 0 là không giới hạn', () => {
    expect(getVoucherUnavailableReason(voucher({ usageLimit: 5, usedCount: 5 }), now)).toBe('OUT_OF_USES');
    expect(getVoucherUnavailableReason(voucher({ usageLimit: 0, usedCount: 9_999 }), now)).toBeNull();
  });
});

describe('calculateVoucherDiscount', () => {
  it('loại phần trăm làm tròn xuống', () => {
    expect(calculateVoucherDiscount(voucher({ discountValue: 15, maxDiscount: null }), 333_333)).toBe(49_999);
  });

  it('loại phần trăm không vượt mức giảm tối đa', () => {
    expect(calculateVoucherDiscount(voucher({ discountValue: 50, maxDiscount: 50_000 }), 400_000)).toBe(50_000);
  });

  it('maxDiscount null hoặc 0 nghĩa là không có trần', () => {
    expect(calculateVoucherDiscount(voucher({ discountValue: 50, maxDiscount: null }), 400_000)).toBe(200_000);
    expect(calculateVoucherDiscount(voucher({ discountValue: 50, maxDiscount: 0 }), 400_000)).toBe(200_000);
  });

  it('loại số tiền cố định không vượt tiền hàng', () => {
    const fixed = voucher({ discountType: 'fixed', discountValue: 100_000, maxDiscount: null });

    expect(calculateVoucherDiscount(fixed, 250_000)).toBe(100_000);
    expect(calculateVoucherDiscount(fixed, 60_000)).toBe(60_000);
  });

  it('tiền hàng bằng 0 thì không giảm', () => {
    expect(calculateVoucherDiscount(voucher(), 0)).toBe(0);
  });
});

describe('evaluateVoucher', () => {
  it('đủ điều kiện: trả số tiền giảm', () => {
    expect(evaluateVoucher(voucher(), { merchandiseTotal: 300_000, now, usedByCustomer: 0 })).toEqual({
      eligible: true,
      disabledReason: null,
      missingAmount: 0,
      discountAmount: 30_000,
    });
  });

  it('chưa đạt giá trị tối thiểu: cho biết còn thiếu bao nhiêu', () => {
    expect(evaluateVoucher(voucher(), { merchandiseTotal: 150_000, now, usedByCustomer: 0 })).toEqual({
      eligible: false,
      disabledReason: 'MIN_ORDER_NOT_MET',
      missingAmount: 50_000,
      discountAmount: 0,
    });
  });

  it('khách đã dùng hết lượt của mình; perUserLimit = 0 là không giới hạn', () => {
    expect(evaluateVoucher(voucher(), { merchandiseTotal: 300_000, now, usedByCustomer: 1 })).toMatchObject({
      eligible: false,
      disabledReason: 'USER_LIMIT_REACHED',
    });
    expect(
      evaluateVoucher(voucher({ perUserLimit: 0 }), { merchandiseTotal: 300_000, now, usedByCustomer: 7 }).eligible,
    ).toBe(true);
  });

  it('voucher hết hạn thì lý do hết hạn được ưu tiên hơn lý do thiếu tiền', () => {
    const expired = voucher({ endDate: new Date('2026-11-01T00:00:00.000Z') });

    expect(evaluateVoucher(expired, { merchandiseTotal: 0, now, usedByCustomer: 0 })).toMatchObject({
      eligible: false,
      disabledReason: 'EXPIRED',
      discountAmount: 0,
    });
  });
});

describe('validateVoucherDefinition', () => {
  const base = {
    discountType: 'percent' as const,
    discountValue: 10,
    startDate: new Date('2026-11-01'),
    endDate: new Date('2026-11-30'),
  };

  it('hợp lệ', () => {
    expect(validateVoucherDefinition(base)).toBeNull();
    expect(validateVoucherDefinition({ ...base, discountType: 'fixed', discountValue: 500_000 })).toBeNull();
  });

  it('loại phần trăm không quá 100 và phải lớn hơn 0', () => {
    expect(validateVoucherDefinition({ ...base, discountValue: 101 })).toBe('INVALID_VOUCHER_DISCOUNT');
    expect(validateVoucherDefinition({ ...base, discountValue: 0 })).toBe('INVALID_VOUCHER_DISCOUNT');
  });

  it('ngày kết thúc không trước ngày bắt đầu', () => {
    expect(validateVoucherDefinition({ ...base, endDate: new Date('2026-10-31') })).toBe('INVALID_VOUCHER_DATE_RANGE');
    expect(validateVoucherDefinition({ ...base, endDate: base.startDate })).toBeNull();
  });
});
