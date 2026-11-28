import { ORDER_STATUS, PAYMENT_METHOD } from '@common/constants/enum/order.enum';
import {
  BANK_TRANSFER_ISSUE_LABELS,
  BankTransferResponseDto,
  PaymentInfoResponseDto,
} from '@common/interfaces/gateway/payment/payment.dto';
import { Order } from '../../order/entities/order.entity';
import { BankTransfer } from '../entities/bank-transfer.entity';
import { Payment, PAYMENT_RECORD_STATUS } from '../entities/payment.entity';
import { ReceivingAccount } from '../services/sepay.service';

const iso = (date: Date | null | undefined): string | null => (date ? date.toISOString() : null);

/** Khoản chuyển cho trang đối soát; `transfer.payment.order` phải được nạp kèm nếu đã gắn. */
export const toBankTransferDto = (transfer: BankTransfer): BankTransferResponseDto => ({
  _id: transfer.id,
  sepayId: transfer.sepayId,
  gateway: transfer.gateway,
  accountNumber: transfer.accountNumber,
  content: transfer.content,
  code: transfer.code,
  transferType: transfer.transferType,
  transferAmount: transfer.transferAmount,
  referenceCode: transfer.referenceCode,
  transactionDate: iso(transfer.transactionDate),
  status: transfer.status,
  issue: transfer.issue,
  issueLabel: transfer.issue ? BANK_TRANSFER_ISSUE_LABELS[transfer.issue] : null,
  excessAmount: transfer.excessAmount,
  orderCode: transfer.payment?.order?.orderCode ?? null,
  resolvedBy: transfer.resolvedBy,
  resolvedNote: transfer.resolvedNote,
  resolvedAt: iso(transfer.resolvedAt),
  createdAt: transfer.createdAt.toISOString(),
});

/**
 * Thông tin chuyển khoản cho trang thanh toán. Ảnh QR được dựng lại cho đúng số còn thiếu mỗi lần đọc
 * (khách chuyển thiếu rồi bù), và chỉ có khi đơn còn đang chờ tiền.
 */
export const toPaymentInfoDto = (
  order: Order,
  payment: Payment,
  account: ReceivingAccount,
  buildQr: (amount: number, content: string) => string | null,
): PaymentInfoResponseDto => {
  const remainingAmount = Math.max(payment.amount - payment.paidAmount, 0);
  const awaiting =
    order.orderStatus === ORDER_STATUS.PENDING_PAYMENT &&
    payment.status === PAYMENT_RECORD_STATUS.PENDING &&
    payment.method === PAYMENT_METHOD.SEPAY;
  return {
    orderCode: order.orderCode,
    amount: payment.amount,
    paidAmount: payment.paidAmount,
    remainingAmount,
    method: payment.method,
    status: order.paymentStatus,
    orderStatus: order.orderStatus,
    qrUrl: awaiting && remainingAmount > 0 ? buildQr(remainingAmount, payment.transferContent) : null,
    bankCode: account.bankCode,
    bankName: account.bankName,
    accountNumber: account.accountNumber,
    accountName: account.accountName,
    transferContent: payment.transferContent,
    dueAt: iso(payment.dueAt),
    paidAt: iso(payment.paidAt ?? order.paidAt),
  };
};
