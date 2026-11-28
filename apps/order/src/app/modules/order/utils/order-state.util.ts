import { ORDER_STATUS, PAYMENT_METHOD, PAYMENT_STATUS } from '@common/constants/enum/order.enum';
import { PAYMENT_RECORD_STATUS } from '../../payment/entities/payment.entity';

/** Ai đổi trạng thái: khách hàng, nhân viên, hoặc hệ thống (webhook SePay, tác vụ hết hạn). */
export type OrderActor = 'CUSTOMER' | 'STAFF' | 'SYSTEM';

export type TransitionError = 'ORDER_STATUS_LOCKED' | 'INVALID_ORDER_STATUS_TRANSITION';

const S = ORDER_STATUS;

/**
 * Máy trạng thái đơn hàng, đúng Hình 6.5 của tài liệu thiết kế: từ trạng thái nào, ai được chuyển sang trạng thái nào.
 * Đơn chỉ đi tiến. Hai trạng thái nội bộ INITIALIZING và ABORTED do saga đặt hàng tự quản, không có ở đây.
 */
const TRANSITIONS: Partial<Record<ORDER_STATUS, Partial<Record<ORDER_STATUS, OrderActor[]>>>> = {
  [S.PENDING_PAYMENT]: {
    [S.PENDING_CONFIRMATION]: ['SYSTEM'],
    [S.CANCELLED]: ['SYSTEM', 'CUSTOMER'],
  },
  [S.PENDING_CONFIRMATION]: {
    [S.CONFIRMED]: ['STAFF'],
    [S.CANCELLED]: ['STAFF', 'CUSTOMER'],
  },
  [S.CONFIRMED]: {
    [S.SHIPPING]: ['STAFF'],
    [S.CANCELLED]: ['STAFF'],
  },
  [S.SHIPPING]: {
    [S.DELIVERED]: ['STAFF'],
    [S.CANCELLED]: ['STAFF'],
  },
};

/** Trạng thái kết thúc: đơn không còn thay đổi được nữa. */
const LOCKED_STATUSES: ORDER_STATUS[] = [S.DELIVERED, S.CANCELLED, S.RETURNED];

/** Trạng thái mà khách và nhân viên nhìn thấy; mọi API liệt kê và thống kê chỉ lấy các trạng thái này. */
export const VISIBLE_ORDER_STATUSES: ORDER_STATUS[] = [
  S.PENDING_PAYMENT,
  S.PENDING_CONFIRMATION,
  S.CONFIRMED,
  S.SHIPPING,
  S.DELIVERED,
  S.CANCELLED,
  S.RETURNED,
];

/** null nếu được phép chuyển; ngược lại là mã lỗi. */
export const checkTransition = (from: ORDER_STATUS, to: ORDER_STATUS, actor: OrderActor): TransitionError | null => {
  if (LOCKED_STATUSES.includes(from)) return 'ORDER_STATUS_LOCKED';
  return TRANSITIONS[from]?.[to]?.includes(actor) ? null : 'INVALID_ORDER_STATUS_TRANSITION';
};

/**
 * Khách chỉ tự huỷ được đơn đang chờ thanh toán hoặc chờ xác nhận và chưa thanh toán (mục 6.6).
 * Backend cũ cho huỷ cả đơn đang giao; thiết kế mới chặn lại.
 */
export const checkCustomerCancel = (order: {
  orderStatus: ORDER_STATUS;
  paymentStatus: PAYMENT_STATUS;
}): 'ORDER_CANNOT_BE_CANCELLED' | null => {
  if (checkTransition(order.orderStatus, S.CANCELLED, 'CUSTOMER')) return 'ORDER_CANNOT_BE_CANCELLED';
  return order.paymentStatus === PAYMENT_STATUS.PAID ? 'ORDER_CANNOT_BE_CANCELLED' : null;
};

export type CancelCause = 'CANCELLED' | 'EXPIRED';

/** Lý do thanh toán thất bại khi quá hạn chuyển khoản; trang "Thanh toán thất bại" của frontend đọc trường này. */
export const PAYMENT_EXPIRED_REASON = 'PAYMENT_EXPIRED';

/** Trạng thái thanh toán của đơn và của bản ghi thanh toán sau khi đơn bị huỷ. */
export const paymentAfterCancel = (
  order: { paymentStatus: PAYMENT_STATUS; paidAmount: number },
  cause: CancelCause,
): {
  paymentStatus: PAYMENT_STATUS;
  paymentRecordStatus: PAYMENT_RECORD_STATUS;
  paymentFailureReason: string | null;
  refundRequired: boolean;
} => {
  // Đã nhận đủ tiền: giữ nguyên "đã thanh toán" để không mất dấu khoản tiền, và gắn cờ hoàn tiền tay.
  if (order.paymentStatus === PAYMENT_STATUS.PAID) {
    return {
      paymentStatus: PAYMENT_STATUS.PAID,
      paymentRecordStatus: PAYMENT_RECORD_STATUS.PAID,
      paymentFailureReason: null,
      refundRequired: true,
    };
  }

  const expired = cause === 'EXPIRED';
  return {
    paymentStatus: expired ? PAYMENT_STATUS.FAILED : PAYMENT_STATUS.CANCELLED,
    paymentRecordStatus: expired ? PAYMENT_RECORD_STATUS.EXPIRED : PAYMENT_RECORD_STATUS.CANCELLED,
    paymentFailureReason: expired ? PAYMENT_EXPIRED_REASON : null,
    // Khách đã chuyển một phần rồi đơn bị huỷ: phần đã nhận phải hoàn tay.
    refundRequired: order.paidAmount > 0,
  };
};

/** Đơn COD thu tiền lúc giao, nên "đã giao" kéo theo "đã thanh toán". */
export const paymentStatusAfterDelivery = (method: PAYMENT_METHOD, current: PAYMENT_STATUS): PAYMENT_STATUS =>
  method === PAYMENT_METHOD.COD ? PAYMENT_STATUS.PAID : current;

export type OrderStatusGroup = 'pending' | 'processing' | 'shipping' | 'completed' | 'cancelled' | 'returned';

const STATUS_GROUPS: Partial<Record<ORDER_STATUS, OrderStatusGroup>> = {
  [S.PENDING_PAYMENT]: 'pending',
  [S.PENDING_CONFIRMATION]: 'pending',
  [S.CONFIRMED]: 'processing',
  [S.SHIPPING]: 'shipping',
  [S.DELIVERED]: 'completed',
  [S.CANCELLED]: 'cancelled',
  [S.RETURNED]: 'returned',
};

/** Nhóm trạng thái trên trang nhân viên; null với trạng thái nội bộ của saga. */
export const statusGroupOf = (status: ORDER_STATUS): OrderStatusGroup | null => STATUS_GROUPS[status] ?? null;

/** Tên tiếng Việt của trạng thái, dùng cho biểu đồ thống kê. */
export const ORDER_STATUS_LABELS: Partial<Record<ORDER_STATUS, string>> = {
  [S.PENDING_PAYMENT]: 'Chờ thanh toán',
  [S.PENDING_CONFIRMATION]: 'Chờ xác nhận',
  [S.CONFIRMED]: 'Đang xử lý',
  [S.SHIPPING]: 'Đang giao',
  [S.DELIVERED]: 'Hoàn thành',
  [S.CANCELLED]: 'Đã hủy',
  [S.RETURNED]: 'Đã trả hàng',
};

/** Mã đơn: DH + 6 chữ số (mục 4.6). Số lấy từ sequence của PostgreSQL. */
export const formatOrderCode = (sequenceValue: number | string): string =>
  `DH${String(sequenceValue).padStart(6, '0')}`;

/** Địa chỉ giao hàng gộp thành một dòng (cho sự kiện Kafka và hoá đơn). */
export const formatShippingAddress = (order: {
  shipAddressLine: string;
  shipWard: string;
  shipDistrict: string;
  shipProvince: string;
}): string =>
  [order.shipAddressLine, order.shipWard, order.shipDistrict, order.shipProvince]
    .map((part) => part?.trim())
    .filter(Boolean)
    .join(', ');
