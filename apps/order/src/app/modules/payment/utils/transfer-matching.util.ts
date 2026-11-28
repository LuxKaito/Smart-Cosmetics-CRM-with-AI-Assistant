import { ORDER_STATUS, PAYMENT_METHOD } from '@common/constants/enum/order.enum';
import { BankTransferIssue, BankTransferStatus } from '@common/interfaces/gateway/payment/payment.dto';
import { PAYMENT_RECORD_STATUS } from '../entities/payment.entity';

/**
 * Mã thanh toán (nội dung chuyển khoản, in trên mã QR) là tiền tố LB (LuxBerry) + đúng các chữ số của mã đơn:
 * đơn DH001432 → LB001432. Mã đơn giữ tiền tố DH vì đã đồng bộ với dữ liệu chatbot; mã thanh toán có tiền tố riêng
 * để SePay lọc webhook theo mẫu "LB" (Cấu hình chung → Cấu trúc mã thanh toán) mà không lẫn với dự án khác dùng chung tài khoản.
 */
export const PAYMENT_CODE_PREFIX = 'LB';
const ORDER_CODE_PREFIX = 'DH';

export const toPaymentCode = (orderCode: string): string =>
  PAYMENT_CODE_PREFIX + orderCode.slice(ORDER_CODE_PREFIX.length);
export const toOrderCode = (paymentCode: string): string =>
  ORDER_CODE_PREFIX + paymentCode.slice(PAYMENT_CODE_PREFIX.length);

/**
 * Tiền tố + 6 chữ số trở lên. Trước tiền tố không được là CHỮ CÁI (`XLB001430` không phải mã), nhưng được là chữ số:
 * ngân hàng hay dán liền số tham chiếu vào nội dung (`…123456LB001430`). Sau mã không được dính thêm chữ số, nên
 * `LB0014301` là mã bảy chữ số chứ không phải `LB001430` (sequence mã đơn có thể vượt 999999).
 */
const codeInText = (prefix: string) => new RegExp(`(?<![A-Z])${prefix}(\\d{6,})(?!\\d)`, 'i');
const PAYMENT_CODE_IN_TEXT = codeInText(PAYMENT_CODE_PREFIX);
const ORDER_CODE_IN_TEXT = codeInText(ORDER_CODE_PREFIX);

/**
 * Mã thanh toán của một khoản chuyển (dạng LB…), dùng để tìm bản ghi `payments.transfer_content`.
 * Ưu tiên trường `code` (SePay tự nhận diện theo mẫu mã thanh toán), rồi tới nội dung chuyển khoản: ngân hàng thường
 * chèn thêm số tham chiếu, dấu chấm, tên người chuyển. Tìm mã LB trước (thứ in trên mã QR); không có thì nhận mã đơn DH
 * (khách ghi mã đơn, hoặc quản trị viên gắn tay một khoản vào đơn) rồi đổi sang mã thanh toán.
 */
export const extractPaymentCode = (
  code: string | null | undefined,
  content: string | null | undefined,
): string | null => {
  for (const pattern of [PAYMENT_CODE_IN_TEXT, ORDER_CODE_IN_TEXT]) {
    for (const text of [code, content]) {
      const digits = text ? pattern.exec(text)?.[1] : undefined;
      if (digits) return PAYMENT_CODE_PREFIX + digits;
    }
  }
  return null;
};

/** Loại giao dịch của bản tin SePay; thiếu (hoặc lạ) mà không phải `out` thì coi là tiền vào. */
export const transferTypeOf = (value: string | null | undefined): 'in' | 'out' =>
  String(value ?? '')
    .trim()
    .toLowerCase() === 'out'
    ? 'out'
    : 'in';

/** `transactionDate` của SePay có dạng "2026-11-26 10:15:00", không kèm múi giờ: đó là giờ Việt Nam. */
export const parseSepayDate = (value: string | null | undefined): Date | null => {
  const match = value ? /^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2}:\d{2})$/.exec(value.trim()) : null;
  if (!match) return null;
  const date = new Date(`${match[1]}T${match[2]}+07:00`);
  return Number.isNaN(date.getTime()) ? null : date;
};

export interface IncomingTransfer {
  /** SePay thiếu trường này thì coi là tiền vào (`'in'`), xem `transferTypeOf`. */
  transferType: 'in' | 'out';
  amount: number;
  /** Tiền vào đúng tài khoản nhận của cửa hàng. */
  isReceivingAccount: boolean;
  /** Tìm được mã LB hoặc DH trong bản tin. */
  hasOrderCode: boolean;
}

/** Đơn và thanh toán mà mã DH trỏ tới, đọc SAU KHI đã khoá dòng. */
export interface PayableTarget {
  orderStatus: ORDER_STATUS;
  method: PAYMENT_METHOD;
  paymentStatus: PAYMENT_RECORD_STATUS;
  amount: number;
  paidAmount: number;
}

export interface TransferDecision {
  status: BankTransferStatus;
  issue: BankTransferIssue | null;
  excessAmount: number;
  /** Có khi khoản tiền được cộng vào thanh toán. */
  apply: { paidAmount: number; fullyPaid: boolean } | null;
}

const outcome = (status: BankTransferStatus, issue: BankTransferIssue | null): TransferDecision => ({
  status,
  issue,
  excessAmount: 0,
  apply: null,
});

/**
 * Quyết định ghi nhận một khoản tiền SePay báo về (bảng ở mục 9.2 của tài liệu thiết kế).
 * Đơn chưa bị huỷ mà đã quá hạn (tác vụ hết hạn chưa kịp chạy) vẫn nhận tiền: hàng vẫn đang được giữ cho đơn,
 * nên không có gì phải "mở lại". Đơn đã huỷ thì không bao giờ tự mở lại, vì hàng có thể đã bán cho người khác.
 */
export const decideTransfer = (transfer: IncomingTransfer, target: PayableTarget | null): TransferDecision => {
  if (transfer.transferType !== 'in') return outcome('IGNORED', 'OUTGOING');
  if (!(transfer.amount > 0)) return outcome('IGNORED', 'ZERO_AMOUNT');
  // Tiền vào tài khoản khác mà có mã thanh toán: có thể là tiền của khách (cấu hình tài khoản phụ sai) nên để quản trị
  // viên xem, không bỏ qua lặng lẽ. Không có mã thì đúng là việc của tài khoản khác.
  if (!transfer.isReceivingAccount) return outcome(transfer.hasOrderCode ? 'UNMATCHED' : 'IGNORED', 'OTHER_ACCOUNT');
  if (!transfer.hasOrderCode) return outcome('UNMATCHED', 'NO_ORDER_CODE');
  if (!target) return outcome('UNMATCHED', 'ORDER_NOT_FOUND');

  if (target.orderStatus === ORDER_STATUS.CANCELLED || target.orderStatus === ORDER_STATUS.ABORTED) {
    return outcome(
      'UNMATCHED',
      target.paymentStatus === PAYMENT_RECORD_STATUS.EXPIRED ? 'ORDER_EXPIRED' : 'ORDER_CANCELLED',
    );
  }
  if (target.paymentStatus === PAYMENT_RECORD_STATUS.PAID) return outcome('UNMATCHED', 'ORDER_ALREADY_PAID');
  if (
    target.method !== PAYMENT_METHOD.SEPAY ||
    target.orderStatus !== ORDER_STATUS.PENDING_PAYMENT ||
    target.paymentStatus !== PAYMENT_RECORD_STATUS.PENDING
  ) {
    return outcome('UNMATCHED', 'ORDER_NOT_PAYABLE');
  }

  const paidAmount = target.paidAmount + transfer.amount;
  if (paidAmount < target.amount) {
    return { status: 'MATCHED', issue: 'UNDERPAID', excessAmount: 0, apply: { paidAmount, fullyPaid: false } };
  }
  const excessAmount = paidAmount - target.amount;
  return {
    status: 'MATCHED',
    issue: excessAmount > 0 ? 'OVERPAID' : null,
    excessAmount,
    apply: { paidAmount, fullyPaid: true },
  };
};
