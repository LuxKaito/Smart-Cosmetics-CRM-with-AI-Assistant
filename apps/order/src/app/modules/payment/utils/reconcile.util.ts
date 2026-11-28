import { ORDER_STATUS } from '@common/constants/enum/order.enum';
import {
  BANK_TRANSFER_ISSUE_LABELS,
  BankTransferIssue,
  BankTransferStatus,
  OVERPAID_REFUND_AT_ORDER_LABEL,
  REFUNDED_AT_ORDER_LABEL,
  ResolveAction,
  UNDERPAID_AWAITING_LABEL,
  UNDERPAID_ORDER_CANCELLED_LABEL,
} from '@common/interfaces/gateway/payment/payment.dto';

/** Phần của một khoản chuyển mà trang đối soát cần để quyết định nhãn và thao tác; `order` là đơn đã gắn (nếu có). */
export interface ReconcileTransfer {
  status: BankTransferStatus;
  issue: BankTransferIssue | null;
  /** Có giá trị khi khoản đã được xử lý tay, kể cả khoản vẫn MATCHED mà phần thiếu/thừa đã hoàn cùng đơn. */
  resolvedAt: Date | null;
  order: { orderStatus: ORDER_STATUS; refundRequired: boolean } | null;
}

export type ResolveCheckError = 'BANK_TRANSFER_ALREADY_RESOLVED' | 'INVALID_TRANSFER_ACTION';

/** Khoản đã khớp mà còn lệch tiền: không có thao tác trên khoản, việc còn lại (nếu có) nằm ở đơn. */
const isMatchedWithIssue = (transfer: Pick<ReconcileTransfer, 'status' | 'issue'>): boolean =>
  transfer.status === 'MATCHED' && (transfer.issue === 'UNDERPAID' || transfer.issue === 'OVERPAID');

/**
 * Thao tác hợp lệ trên một khoản chuyển. Chỉ khoản CHƯA KHỚP mới có thao tác (gắn vào đơn, đã hoàn tiền, bỏ qua).
 * Khoản đã ghi tiền vào đơn (MATCHED) thì không: tiền thừa hoặc phần đã nhận của đơn đã huỷ được hoàn bằng nút
 * "Đã hoàn tiền" ở chi tiết đơn, khoản tiền vẫn MATCHED; khoản chuyển thiếu của đơn còn chờ thì chỉ chờ khách chuyển nốt.
 */
export const transferActionsOf = (transfer: Pick<ReconcileTransfer, 'status'>): ResolveAction[] =>
  transfer.status === 'UNMATCHED' ? ['MATCH', 'REFUNDED', 'IGNORE'] : [];

/**
 * Khoản này được hoàn bằng nút "Đã hoàn tiền" ở chi tiết đơn đã gắn: khoản thừa chưa hoàn, hoặc khoản thiếu của đơn
 * đã huỷ đang chờ hoàn.
 */
export const refundAtOrderOf = (transfer: ReconcileTransfer): boolean => {
  if (transfer.status !== 'MATCHED' || transfer.resolvedAt) return false;
  if (transfer.issue === 'OVERPAID') return true;
  return transfer.issue === 'UNDERPAID' && transfer.order?.refundRequired === true;
};

/** Nhãn lý do cho trang đối soát; khoản thiếu và khoản thừa suy ra từ trạng thái đơn lúc đọc. */
export const reconcileLabelOf = (transfer: ReconcileTransfer): string | null => {
  if (!transfer.issue) return null;
  if (transfer.status === 'MATCHED' && transfer.issue === 'OVERPAID')
    return transfer.resolvedAt ? REFUNDED_AT_ORDER_LABEL : OVERPAID_REFUND_AT_ORDER_LABEL;
  if (transfer.status === 'MATCHED' && transfer.issue === 'UNDERPAID') {
    if (transfer.resolvedAt) return REFUNDED_AT_ORDER_LABEL;
    const orderStatus = transfer.order?.orderStatus;
    if (orderStatus === ORDER_STATUS.CANCELLED || orderStatus === ORDER_STATUS.ABORTED)
      return transfer.order?.refundRequired ? UNDERPAID_ORDER_CANCELLED_LABEL : REFUNDED_AT_ORDER_LABEL;
    if (orderStatus === ORDER_STATUS.PENDING_PAYMENT) return UNDERPAID_AWAITING_LABEL;
  }
  return BANK_TRANSFER_ISSUE_LABELS[transfer.issue];
};

/**
 * Kiểm một thao tác đối soát SAU KHI đã khoá dòng khoản chuyển.
 * - Khoản đã khớp mà lệch tiền (thiếu / thừa): không bỏ qua, không đánh dấu hoàn, không gắn lại được (409
 *   INVALID_TRANSFER_ACTION): tiền đã vào đơn, hoàn bằng nút "Đã hoàn tiền" ở đơn.
 * - Khoản đã khớp gọn, đã xử lý, đã bỏ qua: 409 BANK_TRANSFER_ALREADY_RESOLVED.
 */
export const checkResolveAction = (
  transfer: Pick<ReconcileTransfer, 'status' | 'issue'>,
  action: ResolveAction,
): ResolveCheckError | null => {
  if (transferActionsOf(transfer).includes(action)) return null;
  return isMatchedWithIssue(transfer) ? 'INVALID_TRANSFER_ACTION' : 'BANK_TRANSFER_ALREADY_RESOLVED';
};
