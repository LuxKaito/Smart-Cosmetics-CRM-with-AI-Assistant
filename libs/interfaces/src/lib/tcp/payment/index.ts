import {
  BankTransferIssue,
  BankTransferStatus,
  PaymentInfoResponseDto,
  ResolveAction,
  ResolveUnmatchedTransferResponseDto,
  SepayWebhookDto,
  UnmatchedTransferListResponseDto,
  UnmatchedTransferQueryDto,
} from '../../gateway/payment/payment.dto';

// Hợp đồng TCP giữa BFF và order cho thanh toán SePay và đối soát.

/** payment.get_by_order: chỉ chủ đơn xem được. */
export interface PaymentGetByOrderTcpRequest {
  customerCode: string;
  orderCode: string;
}
export type PaymentGetByOrderTcpResponse = PaymentInfoResponseDto;

/**
 * payment.sepay_transfer_received: BFF gửi sau khi đã kiểm chữ ký. `transfer` là các trường đã kiểm dạng,
 * `raw` là nguyên bản tin để lưu đối soát.
 */
export interface SepayTransferReceivedTcpRequest {
  transfer: SepayWebhookDto;
  raw: Record<string, unknown>;
}

export interface SepayTransferReceivedTcpResponse {
  /** true khi `sepay_id` đã được ghi nhận từ trước (SePay gửi lại): không làm gì thêm. */
  duplicate: boolean;
  status: BankTransferStatus | null;
  issue: BankTransferIssue | null;
  orderCode: string | null;
}

export type UnmatchedTransferListTcpRequest = UnmatchedTransferQueryDto;
export type UnmatchedTransferListTcpResponse = UnmatchedTransferListResponseDto;

export interface ResolveUnmatchedTransferTcpRequest {
  /** Khoá chính của bank_transfers. */
  id: string;
  action: ResolveAction;
  orderCode?: string;
  note?: string;
  /** users.id của quản trị viên thao tác. */
  adminId: string;
}
export type ResolveUnmatchedTransferTcpResponse = ResolveUnmatchedTransferResponseDto;

/**
 * payment.cancel_by_customer: khách huỷ thanh toán chuyển khoản ở trang QR, tức là huỷ đơn SePay chưa nhận đồng nào.
 * Trả thông tin thanh toán sau khi huỷ; đơn đã huỷ trước đó thì trả như vậy luôn (gọi lặp không lỗi).
 */
export type PaymentCancelByCustomerTcpRequest = PaymentGetByOrderTcpRequest;
export type PaymentCancelByCustomerTcpResponse = PaymentInfoResponseDto;
