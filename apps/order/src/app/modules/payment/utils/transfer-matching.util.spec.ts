import { ORDER_STATUS, PAYMENT_METHOD } from '@common/constants/enum/order.enum';
import { PAYMENT_RECORD_STATUS } from '../entities/payment.entity';
import {
  decideTransfer,
  extractPaymentCode,
  PayableTarget,
  parseSepayDate,
  toOrderCode,
  toPaymentCode,
  transferTypeOf,
} from './transfer-matching.util';

const target = (overrides: Partial<PayableTarget> = {}): PayableTarget => ({
  orderStatus: ORDER_STATUS.PENDING_PAYMENT,
  method: PAYMENT_METHOD.SEPAY,
  paymentStatus: PAYMENT_RECORD_STATUS.PENDING,
  amount: 250_000,
  paidAmount: 0,
  ...overrides,
});

const incoming = { transferType: 'in' as const, amount: 250_000, isReceivingAccount: true, hasOrderCode: true };

describe('mã thanh toán LB và mã đơn DH', () => {
  it('mã thanh toán là LB + đúng các chữ số của mã đơn, và đổi ngược lại được', () => {
    expect(toPaymentCode('DH001432')).toBe('LB001432');
    expect(toOrderCode('LB001432')).toBe('DH001432');
  });
});

describe('extractPaymentCode', () => {
  it('lấy mã LB trong nội dung, không phân biệt hoa thường, kể cả khi ngân hàng chèn thêm ký tự', () => {
    expect(extractPaymentCode(null, 'LB001430 thanh toan don hang')).toBe('LB001430');
    expect(extractPaymentCode(null, 'MBVCB.1234.lb001430.CT tu 0123')).toBe('LB001430');
    expect(extractPaymentCode(null, 'NGUYEN VAN A chuyen tien LB001431')).toBe('LB001431');
  });

  it('ưu tiên mã thanh toán SePay đã nhận diện (trường code)', () => {
    expect(extractPaymentCode('LB001500', 'LB001430')).toBe('LB001500');
  });

  it('nhận cả mã đơn DH (quản trị viên gắn tay, hoặc khách ghi mã đơn) và đổi sang mã thanh toán', () => {
    expect(extractPaymentCode('DH001430', null)).toBe('LB001430');
    expect(extractPaymentCode(null, 'chuyen khoan don DH001430')).toBe('LB001430');
  });

  it('có cả LB và DH thì lấy LB: mã thanh toán là thứ in trên mã QR', () => {
    expect(extractPaymentCode(null, 'DH001499 LB001430')).toBe('LB001430');
  });

  it('không có mã, mã thiếu chữ số, hoặc có chữ cái dính liền phía trước thì trả null', () => {
    expect(extractPaymentCode(null, 'chuyen tien mua hang')).toBeNull();
    expect(extractPaymentCode(null, 'LB0014')).toBeNull();
    expect(extractPaymentCode(null, 'XLB001430')).toBeNull();
    expect(extractPaymentCode(null, 'xlb001430 thanh toan')).toBeNull();
    expect(extractPaymentCode(null, 'ADH001430')).toBeNull();
    expect(extractPaymentCode(null, null)).toBeNull();
  });

  it('ngân hàng dán liền số tham chiếu vào trước mã: vẫn nhận', () => {
    expect(extractPaymentCode(null, '123456LB001430')).toBe('LB001430');
    expect(extractPaymentCode(null, 'MBVCB.98765432LB001430.CT')).toBe('LB001430');
    expect(extractPaymentCode(null, '0912345678DH001430')).toBe('LB001430');
  });

  it('sau mã không được dính thêm chữ số: lấy trọn các chữ số (mã đơn có thể vượt 6 chữ số)', () => {
    expect(extractPaymentCode(null, 'LB0014301')).toBe('LB0014301');
    expect(extractPaymentCode(null, 'LB001430 FT26333')).toBe('LB001430');
  });
});

describe('transferTypeOf', () => {
  it('thiếu hoặc lạ thì coi là tiền vào; chỉ `out` là tiền ra', () => {
    expect(transferTypeOf(undefined)).toBe('in');
    expect(transferTypeOf(null)).toBe('in');
    expect(transferTypeOf('')).toBe('in');
    expect(transferTypeOf('in')).toBe('in');
    expect(transferTypeOf(' OUT ')).toBe('out');
  });
});

describe('parseSepayDate', () => {
  it('ngày giờ SePay không kèm múi giờ là giờ Việt Nam', () => {
    expect(parseSepayDate('2026-11-26 10:15:00')?.toISOString()).toBe('2026-11-26T03:15:00.000Z');
  });

  it('chuỗi sai hoặc trống trả null', () => {
    expect(parseSepayDate('hôm qua')).toBeNull();
    expect(parseSepayDate(undefined)).toBeNull();
  });
});

describe('decideTransfer (mục 9.2 của thiết kế)', () => {
  it('tiền ra: bỏ qua', () => {
    expect(decideTransfer({ ...incoming, transferType: 'out' }, target())).toMatchObject({
      status: 'IGNORED',
      issue: 'OUTGOING',
      apply: null,
    });
  });

  it('tiền vào tài khoản khác mà có mã: chưa khớp (OTHER_ACCOUNT) để quản trị viên xem, không ghi vào đơn', () => {
    expect(decideTransfer({ ...incoming, isReceivingAccount: false }, target())).toEqual({
      status: 'UNMATCHED',
      issue: 'OTHER_ACCOUNT',
      excessAmount: 0,
      apply: null,
    });
  });

  it('tiền vào tài khoản khác, không có mã: bỏ qua (OTHER_ACCOUNT)', () => {
    expect(decideTransfer({ ...incoming, isReceivingAccount: false, hasOrderCode: false }, null)).toMatchObject({
      status: 'IGNORED',
      issue: 'OTHER_ACCOUNT',
    });
  });

  it('không có mã đơn, hoặc mã không khớp đơn nào: chưa khớp', () => {
    expect(decideTransfer({ ...incoming, hasOrderCode: false }, null)).toMatchObject({
      status: 'UNMATCHED',
      issue: 'NO_ORDER_CODE',
    });
    expect(decideTransfer(incoming, null)).toMatchObject({ status: 'UNMATCHED', issue: 'ORDER_NOT_FOUND' });
  });

  it('đủ tiền: khớp gọn, đơn được thanh toán', () => {
    expect(decideTransfer(incoming, target())).toEqual({
      status: 'MATCHED',
      issue: null,
      excessAmount: 0,
      apply: { paidAmount: 250_000, fullyPaid: true },
    });
  });

  it('chuyển thiếu: cộng dồn, đơn vẫn chờ', () => {
    expect(decideTransfer({ ...incoming, amount: 100_000 }, target())).toEqual({
      status: 'MATCHED',
      issue: 'UNDERPAID',
      excessAmount: 0,
      apply: { paidAmount: 100_000, fullyPaid: false },
    });
  });

  it('chuyển bù phần còn thiếu: đủ tiền', () => {
    expect(decideTransfer({ ...incoming, amount: 150_000 }, target({ paidAmount: 100_000 }))).toMatchObject({
      status: 'MATCHED',
      issue: null,
      apply: { paidAmount: 250_000, fullyPaid: true },
    });
  });

  it('chuyển thừa: thanh toán thành công và ghi phần thừa để hoàn tay', () => {
    expect(decideTransfer({ ...incoming, amount: 300_000 }, target({ paidAmount: 0 }))).toEqual({
      status: 'MATCHED',
      issue: 'OVERPAID',
      excessAmount: 50_000,
      apply: { paidAmount: 300_000, fullyPaid: true },
    });
  });

  it('tiền về sau khi đơn hết hạn hoặc đã huỷ: không mở lại đơn', () => {
    const expired = target({ orderStatus: ORDER_STATUS.CANCELLED, paymentStatus: PAYMENT_RECORD_STATUS.EXPIRED });
    const cancelled = target({ orderStatus: ORDER_STATUS.CANCELLED, paymentStatus: PAYMENT_RECORD_STATUS.CANCELLED });
    expect(decideTransfer(incoming, expired)).toMatchObject({
      status: 'UNMATCHED',
      issue: 'ORDER_EXPIRED',
      apply: null,
    });
    expect(decideTransfer(incoming, cancelled)).toMatchObject({
      status: 'UNMATCHED',
      issue: 'ORDER_CANCELLED',
      apply: null,
    });
  });

  it('đơn đã trả đủ trước đó: chưa khớp để hoàn tay', () => {
    const paid = target({
      orderStatus: ORDER_STATUS.PENDING_CONFIRMATION,
      paymentStatus: PAYMENT_RECORD_STATUS.PAID,
      paidAmount: 250_000,
    });
    expect(decideTransfer(incoming, paid)).toMatchObject({
      status: 'UNMATCHED',
      issue: 'ORDER_ALREADY_PAID',
      apply: null,
    });
  });

  it('đơn COD hoặc đơn không còn chờ chuyển khoản: chưa khớp', () => {
    expect(
      decideTransfer(incoming, target({ method: PAYMENT_METHOD.COD, orderStatus: ORDER_STATUS.PENDING_CONFIRMATION })),
    ).toMatchObject({
      status: 'UNMATCHED',
      issue: 'ORDER_NOT_PAYABLE',
    });
    expect(decideTransfer(incoming, target({ orderStatus: ORDER_STATUS.INITIALIZING }))).toMatchObject({
      status: 'UNMATCHED',
      issue: 'ORDER_NOT_PAYABLE',
    });
  });

  it('số tiền 0: bỏ qua với lý do ZERO_AMOUNT, kể cả khi vào tài khoản khác', () => {
    expect(decideTransfer({ ...incoming, amount: 0 }, target())).toMatchObject({
      status: 'IGNORED',
      issue: 'ZERO_AMOUNT',
      apply: null,
    });
    expect(decideTransfer({ ...incoming, amount: 0, isReceivingAccount: false }, target())).toMatchObject({
      status: 'IGNORED',
      issue: 'ZERO_AMOUNT',
    });
  });
});
