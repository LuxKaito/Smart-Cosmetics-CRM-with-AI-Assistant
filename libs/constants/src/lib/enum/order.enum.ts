/**
 * Trạng thái đơn hàng. INITIALIZING và ABORTED là trạng thái nội bộ của saga đặt hàng, không trả ra API.
 * RETURNED chỉ có ở đơn lịch sử nhập từ dữ liệu chatbot ("Đã trả hàng"); hệ thống chưa có luồng trả hàng.
 */
export enum ORDER_STATUS {
  INITIALIZING = 'INITIALIZING',
  ABORTED = 'ABORTED',
  PENDING_PAYMENT = 'PENDING_PAYMENT',
  PENDING_CONFIRMATION = 'PENDING_CONFIRMATION',
  CONFIRMED = 'CONFIRMED',
  SHIPPING = 'SHIPPING',
  DELIVERED = 'DELIVERED',
  CANCELLED = 'CANCELLED',
  RETURNED = 'RETURNED',
}

/**
 * Phương thức thanh toán. Khi đặt hàng chỉ nhận CHECKOUT_PAYMENT_METHODS (COD, SEPAY).
 * Các giá trị còn lại chỉ có ở đơn lịch sử nhập từ dữ liệu chatbot, giữ lại để không mất thông tin.
 */
export enum PAYMENT_METHOD {
  COD = 'COD',
  SEPAY = 'SEPAY',
  CASH = 'CASH',
  BANK_TRANSFER = 'BANK_TRANSFER',
  MOMO = 'MOMO',
  ZALOPAY = 'ZALOPAY',
  CARD = 'CARD',
}

export const CHECKOUT_PAYMENT_METHODS = [PAYMENT_METHOD.COD, PAYMENT_METHOD.SEPAY] as const;

/** Tên tiếng Việt, cũng là giá trị cột `payment_method` trong database của chatbot. */
export const PAYMENT_METHOD_LABELS: Record<PAYMENT_METHOD, string> = {
  [PAYMENT_METHOD.COD]: 'COD',
  [PAYMENT_METHOD.SEPAY]: 'Chuyển khoản',
  [PAYMENT_METHOD.CASH]: 'Tiền mặt',
  [PAYMENT_METHOD.BANK_TRANSFER]: 'Chuyển khoản',
  [PAYMENT_METHOD.MOMO]: 'Ví MoMo',
  [PAYMENT_METHOD.ZALOPAY]: 'ZaloPay',
  [PAYMENT_METHOD.CARD]: 'Thẻ tín dụng',
};

/** Trạng thái thanh toán của đơn, là thứ frontend đọc. */
export enum PAYMENT_STATUS {
  UNPAID = 'UNPAID',
  PENDING = 'PENDING',
  PAID = 'PAID',
  FAILED = 'FAILED',
  CANCELLED = 'CANCELLED',
}
