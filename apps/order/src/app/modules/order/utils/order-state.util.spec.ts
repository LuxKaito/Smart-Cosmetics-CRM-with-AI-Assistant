import { ORDER_STATUS, PAYMENT_METHOD, PAYMENT_STATUS } from '@common/constants/enum/order.enum';
import { PAYMENT_RECORD_STATUS } from '../../payment/entities/payment.entity';
import {
  checkCustomerCancel,
  checkMarkRefunded,
  checkPaymentCancel,
  checkTransition,
  formatOrderCode,
  formatShippingAddress,
  paymentAfterCancel,
  paymentStatusAfterDelivery,
  refundHistoryReason,
  statusGroupOf,
  VISIBLE_ORDER_STATUSES,
} from './order-state.util';

const S = ORDER_STATUS;

describe('checkTransition (máy trạng thái đơn hàng, Hình 6.5)', () => {
  it.each([
    [S.PENDING_PAYMENT, S.PENDING_CONFIRMATION, 'SYSTEM'],
    [S.PENDING_PAYMENT, S.CANCELLED, 'SYSTEM'],
    [S.PENDING_PAYMENT, S.CANCELLED, 'CUSTOMER'],
    [S.PENDING_CONFIRMATION, S.CONFIRMED, 'STAFF'],
    [S.PENDING_CONFIRMATION, S.CANCELLED, 'STAFF'],
    [S.PENDING_CONFIRMATION, S.CANCELLED, 'CUSTOMER'],
    [S.CONFIRMED, S.SHIPPING, 'STAFF'],
    [S.CONFIRMED, S.CANCELLED, 'STAFF'],
    [S.SHIPPING, S.DELIVERED, 'STAFF'],
    [S.SHIPPING, S.CANCELLED, 'STAFF'],
  ] as const)('%s -> %s bởi %s: được phép', (from, to, actor) => {
    expect(checkTransition(from, to, actor)).toBeNull();
  });

  it.each([
    // Nhân viên không xác nhận được đơn chưa thanh toán (lỗi của backend cũ).
    [S.PENDING_PAYMENT, S.CONFIRMED, 'STAFF'],
    // Chỉ đi tiến, không nhảy cóc, không đi lùi.
    [S.PENDING_CONFIRMATION, S.SHIPPING, 'STAFF'],
    [S.PENDING_CONFIRMATION, S.DELIVERED, 'STAFF'],
    [S.CONFIRMED, S.DELIVERED, 'STAFF'],
    [S.SHIPPING, S.CONFIRMED, 'STAFF'],
    [S.CONFIRMED, S.PENDING_CONFIRMATION, 'STAFF'],
    // Khách không huỷ được đơn đã xác nhận hoặc đang giao (lỗi của backend cũ).
    [S.CONFIRMED, S.CANCELLED, 'CUSTOMER'],
    [S.SHIPPING, S.CANCELLED, 'CUSTOMER'],
    // Khách và nhân viên không tự chuyển đơn sang "chờ xác nhận"; chỉ hệ thống làm khi tiền về.
    [S.PENDING_PAYMENT, S.PENDING_CONFIRMATION, 'CUSTOMER'],
    [S.PENDING_PAYMENT, S.PENDING_CONFIRMATION, 'STAFF'],
    [S.PENDING_CONFIRMATION, S.CONFIRMED, 'CUSTOMER'],
    [S.PENDING_CONFIRMATION, S.CONFIRMED, 'SYSTEM'],
    [S.CONFIRMED, S.CONFIRMED, 'STAFF'],
  ] as const)('%s -> %s bởi %s: INVALID_ORDER_STATUS_TRANSITION', (from, to, actor) => {
    expect(checkTransition(from, to, actor)).toBe('INVALID_ORDER_STATUS_TRANSITION');
  });

  it.each([S.DELIVERED, S.CANCELLED, S.RETURNED])('đơn %s đã khoá: ORDER_STATUS_LOCKED với mọi thay đổi', (from) => {
    expect(checkTransition(from, S.CANCELLED, 'STAFF')).toBe('ORDER_STATUS_LOCKED');
    expect(checkTransition(from, S.SHIPPING, 'STAFF')).toBe('ORDER_STATUS_LOCKED');
  });

  it.each([S.INITIALIZING, S.ABORTED])('đơn nội bộ %s không đổi trạng thái qua API', (from) => {
    expect(checkTransition(from, S.CANCELLED, 'STAFF')).toBe('INVALID_ORDER_STATUS_TRANSITION');
    expect(checkTransition(from, S.CONFIRMED, 'STAFF')).toBe('INVALID_ORDER_STATUS_TRANSITION');
  });
});

describe('checkCustomerCancel', () => {
  it('được huỷ khi đang chờ thanh toán hoặc chờ xác nhận và chưa thanh toán', () => {
    expect(checkCustomerCancel({ orderStatus: S.PENDING_PAYMENT, paymentStatus: PAYMENT_STATUS.PENDING })).toBeNull();
    expect(
      checkCustomerCancel({ orderStatus: S.PENDING_CONFIRMATION, paymentStatus: PAYMENT_STATUS.UNPAID }),
    ).toBeNull();
  });

  it('đơn đã thanh toán: khách không tự huỷ được', () => {
    expect(checkCustomerCancel({ orderStatus: S.PENDING_CONFIRMATION, paymentStatus: PAYMENT_STATUS.PAID })).toBe(
      'ORDER_CANNOT_BE_CANCELLED',
    );
  });

  it.each([S.CONFIRMED, S.SHIPPING, S.DELIVERED, S.CANCELLED, S.RETURNED, S.INITIALIZING, S.ABORTED])(
    'đơn %s: ORDER_CANNOT_BE_CANCELLED',
    (orderStatus) => {
      expect(checkCustomerCancel({ orderStatus, paymentStatus: PAYMENT_STATUS.UNPAID })).toBe(
        'ORDER_CANNOT_BE_CANCELLED',
      );
    },
  );
});

describe('paymentAfterCancel', () => {
  it('đơn chưa nhận tiền: thanh toán thành CANCELLED, không cần hoàn tiền', () => {
    expect(paymentAfterCancel({ paymentStatus: PAYMENT_STATUS.UNPAID, paidAmount: 0 }, 'CANCELLED')).toEqual({
      paymentStatus: PAYMENT_STATUS.CANCELLED,
      paymentRecordStatus: PAYMENT_RECORD_STATUS.CANCELLED,
      paymentFailureReason: null,
      refundRequired: false,
    });
  });

  it('đơn đã thanh toán bị huỷ: giữ PAID và gắn cờ hoàn tiền tay', () => {
    expect(paymentAfterCancel({ paymentStatus: PAYMENT_STATUS.PAID, paidAmount: 300_000 }, 'CANCELLED')).toEqual({
      paymentStatus: PAYMENT_STATUS.PAID,
      paymentRecordStatus: PAYMENT_RECORD_STATUS.PAID,
      paymentFailureReason: null,
      refundRequired: true,
    });
  });

  it('hết hạn thanh toán: FAILED kèm lý do, bản ghi thanh toán EXPIRED', () => {
    expect(paymentAfterCancel({ paymentStatus: PAYMENT_STATUS.PENDING, paidAmount: 0 }, 'EXPIRED')).toEqual({
      paymentStatus: PAYMENT_STATUS.FAILED,
      paymentRecordStatus: PAYMENT_RECORD_STATUS.EXPIRED,
      paymentFailureReason: 'PAYMENT_EXPIRED',
      refundRequired: false,
    });
  });

  it('đã chuyển một phần rồi đơn bị huỷ hoặc hết hạn: phải hoàn phần đã nhận', () => {
    expect(
      paymentAfterCancel({ paymentStatus: PAYMENT_STATUS.PENDING, paidAmount: 50_000 }, 'EXPIRED').refundRequired,
    ).toBe(true);
    expect(
      paymentAfterCancel({ paymentStatus: PAYMENT_STATUS.PENDING, paidAmount: 50_000 }, 'CANCELLED').refundRequired,
    ).toBe(true);
  });
});

describe('paymentStatusAfterDelivery', () => {
  it('đơn COD giao xong thì đã thanh toán', () => {
    expect(paymentStatusAfterDelivery(PAYMENT_METHOD.COD, PAYMENT_STATUS.UNPAID)).toBe(PAYMENT_STATUS.PAID);
  });

  it('đơn chuyển khoản giữ nguyên trạng thái thanh toán', () => {
    expect(paymentStatusAfterDelivery(PAYMENT_METHOD.SEPAY, PAYMENT_STATUS.PAID)).toBe(PAYMENT_STATUS.PAID);
  });
});

describe('statusGroupOf', () => {
  it('gom trạng thái theo nhóm của trang nhân viên', () => {
    expect(statusGroupOf(S.PENDING_PAYMENT)).toBe('pending');
    expect(statusGroupOf(S.PENDING_CONFIRMATION)).toBe('pending');
    expect(statusGroupOf(S.CONFIRMED)).toBe('processing');
    expect(statusGroupOf(S.SHIPPING)).toBe('shipping');
    expect(statusGroupOf(S.DELIVERED)).toBe('completed');
    expect(statusGroupOf(S.CANCELLED)).toBe('cancelled');
    expect(statusGroupOf(S.RETURNED)).toBe('returned');
  });

  it('trạng thái nội bộ của saga không thuộc nhóm nào và không nằm trong danh sách hiển thị', () => {
    expect(statusGroupOf(S.INITIALIZING)).toBeNull();
    expect(statusGroupOf(S.ABORTED)).toBeNull();
    expect(VISIBLE_ORDER_STATUSES).not.toContain(S.INITIALIZING);
    expect(VISIBLE_ORDER_STATUSES).not.toContain(S.ABORTED);
    expect(VISIBLE_ORDER_STATUSES).toHaveLength(7);
  });
});

describe('formatOrderCode', () => {
  it('DH + 6 chữ số', () => {
    expect(formatOrderCode(1430)).toBe('DH001430');
    expect(formatOrderCode('7')).toBe('DH000007');
  });

  it('vượt 6 chữ số thì dài thêm, không cắt', () => {
    expect(formatOrderCode(1_234_567)).toBe('DH1234567');
  });
});

describe('formatShippingAddress', () => {
  it('gộp thành một dòng, bỏ phần trống', () => {
    expect(
      formatShippingAddress({
        shipAddressLine: '12 Lê Lợi',
        shipWard: 'Bến Nghé',
        shipDistrict: 'Quận 1',
        shipProvince: 'TP. Hồ Chí Minh',
      }),
    ).toBe('12 Lê Lợi, Bến Nghé, Quận 1, TP. Hồ Chí Minh');
    expect(
      formatShippingAddress({ shipAddressLine: 'Nhận tại cửa hàng', shipWard: '', shipDistrict: '', shipProvince: '' }),
    ).toBe('Nhận tại cửa hàng');
  });
});

describe('checkMarkRefunded ("Đã hoàn tiền" của nhân viên)', () => {
  it('đơn đang cần hoàn: được ghi', () => {
    expect(checkMarkRefunded({ refundRequired: true, refundedAt: null })).toBeNull();
    // Hoàn phần thừa trước, đơn bị huỷ sau nên lại cần hoàn phần còn lại: ghi tiếp được.
    expect(checkMarkRefunded({ refundRequired: true, refundedAt: new Date() })).toBeNull();
  });

  it('gọi lặp khi đã hoàn: ORDER_ALREADY_REFUNDED', () => {
    expect(checkMarkRefunded({ refundRequired: false, refundedAt: new Date() })).toBe('ORDER_ALREADY_REFUNDED');
  });

  it('đơn không cần hoàn: ORDER_REFUND_NOT_REQUIRED', () => {
    expect(checkMarkRefunded({ refundRequired: false, refundedAt: null })).toBe('ORDER_REFUND_NOT_REQUIRED');
  });

  it('đơn có khoản thừa chưa hoàn (ghi nhận trước khi chuyển thừa bật cờ) vẫn ghi được', () => {
    expect(checkMarkRefunded({ refundRequired: false, refundedAt: null }, true)).toBeNull();
  });

  it('lịch sử ghi lý do kèm mã tham chiếu', () => {
    expect(refundHistoryReason('FT26333123')).toBe('Đã hoàn tiền: FT26333123');
  });
});

describe('checkPaymentCancel ("Huỷ thanh toán" ở trang QR)', () => {
  const sepay = { orderStatus: S.PENDING_PAYMENT, paymentMethod: PAYMENT_METHOD.SEPAY };
  const pending = { status: PAYMENT_RECORD_STATUS.PENDING, paidAmount: 0 };

  it('đơn SePay đang chờ, chưa nhận đồng nào: huỷ được', () => {
    expect(checkPaymentCancel(sepay, pending)).toBeNull();
  });

  it('đã nhận một phần hoặc đủ tiền: không huỷ ở đường này', () => {
    expect(checkPaymentCancel(sepay, { ...pending, paidAmount: 50_000 })).toBe('PAYMENT_CANNOT_BE_CANCELLED');
    expect(
      checkPaymentCancel(
        { ...sepay, orderStatus: S.PENDING_CONFIRMATION },
        { status: PAYMENT_RECORD_STATUS.PAID, paidAmount: 250_000 },
      ),
    ).toBe('PAYMENT_CANNOT_BE_CANCELLED');
  });

  it('đơn COD hoặc không có bản ghi thanh toán: không huỷ ở đường này', () => {
    expect(checkPaymentCancel({ ...sepay, paymentMethod: PAYMENT_METHOD.COD }, pending)).toBe(
      'PAYMENT_CANNOT_BE_CANCELLED',
    );
    expect(checkPaymentCancel(sepay, null)).toBe('PAYMENT_CANNOT_BE_CANCELLED');
  });

  it('đơn đã huỷ (bấm lại, hết hạn vừa huỷ): coi như xong, không lỗi', () => {
    expect(
      checkPaymentCancel(
        { ...sepay, orderStatus: S.CANCELLED },
        { ...pending, status: PAYMENT_RECORD_STATUS.CANCELLED },
      ),
    ).toBe('ALREADY_CANCELLED');
  });
});
