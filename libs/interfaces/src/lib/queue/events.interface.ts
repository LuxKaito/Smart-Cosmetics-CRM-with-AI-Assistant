import { ORDER_STATUS, PAYMENT_METHOD, PAYMENT_STATUS } from '@common/constants/enum/order.enum';

// Nội dung các sự kiện Kafka (xem KAFKA_TOPIC). Bên phát và bên nghe cùng dùng các kiểu này.

/** user-registered */
export interface UserRegisteredEvent {
  userId: string;
  /** null với tài khoản quản trị, nhân viên. */
  customerCode: string | null;
  email: string;
  name: string;
  phone: string | null;
  /** Liên kết xác thực email; null khi tài khoản đã được xác thực sẵn (Google, do quản trị tạo). */
  verifyUrl: string | null;
}

/** email-verification-requested */
export interface EmailVerificationRequestedEvent {
  email: string;
  name: string;
  verifyUrl: string;
}

/** customer-updated */
export interface CustomerUpdatedEvent {
  customerCode: string;
  email: string;
  name: string;
  phone: string | null;
  /**
   * Chỉ có (và luôn là true) ở lần phát ngay sau khi khách vừa bấm liên kết xác thực email thành công.
   * Các lần phát khác (sửa hồ sơ, quản trị sửa, phát lại ban đêm) không mang trường này, kể cả khi email đã xác thực
   * từ trước: ai-bridge dùng tín hiệu này để lấy email làm email nhận thông báo lịch hẹn của chatbot, nên tài khoản mẫu
   * (đã xác thực sẵn, có thể mang email của người thật) không bao giờ nhận được nó.
   */
  emailVerified?: true;
}

/** product-upserted */
export interface ProductUpsertedEvent {
  code: string;
  name: string;
  nameEn: string | null;
  brand: string | null;
  origin: string | null;
  /** Danh mục cấp 2. */
  categoryGroup: string | null;
  /** Danh mục sâu nhất. */
  category: string | null;
  skinType: string | null;
  salePrice: number;
  originalPrice: number | null;
  stockQuantity: number;
  soldCount: number;
  isActive: boolean;
  imageUrl: string | null;
}

export interface OrderEventItem {
  productCode: string;
  name: string;
  quantity: number;
  unitPrice: number;
  lineTotal: number;
}

/** order-created, order-paid, order-confirmed, order-status-changed dùng chung một dạng. */
export interface OrderEvent {
  orderCode: string;
  customerCode: string;
  customerName: string;
  customerEmail: string | null;
  status: ORDER_STATUS;
  paymentMethod: PAYMENT_METHOD;
  paymentStatus: PAYMENT_STATUS;
  items: OrderEventItem[];
  subtotal: number;
  /** Tổng giảm giá (sản phẩm + voucher). */
  discount: number;
  shippingFee: number;
  totalAmount: number;
  voucherCode: string | null;
  /** Địa chỉ giao hàng gộp thành một dòng. */
  shippingAddress: string;
  /** ISO. */
  createdAt: string;
  /** Có ở order-confirmed. */
  invoiceFileUrl?: string | null;
  /** Lý do huỷ, có ở order-status-changed khi status = CANCELLED. */
  reason?: string | null;
  /** Thông tin chuyển khoản, có ở order-created khi paymentMethod = SEPAY. */
  payment?: { qrUrl: string; transferContent: string; amount: number; dueAt: string } | null;
}

/**
 * appointment-notification: một thư lịch hẹn tư vấn (đặt / đổi / huỷ). Chatbot ghi `notification_outbox` cùng
 * transaction với lịch hẹn; ai-bridge đọc outbox rồi phát sự kiện này; dịch vụ `mail` gửi thư.
 */
export interface AppointmentNotificationEvent {
  /** Khoá của dòng outbox: dùng chống gửi trùng (`appointment-notification:<outboxId>`). */
  outboxId: number;
  kind: 'confirmed' | 'rescheduled' | 'cancelled';
  /** Mã lịch hẹn, dạng LH-YYYYMMDD-NNN. */
  appointmentId: string;
  customerCode: string;
  customerName: string;
  /** Email tài khoản cửa hàng của khách. */
  email: string;
  serviceName: string;
  /** ISO 8601 có múi giờ. */
  startsAt: string;
  endsAt: string;
  /** Chỉ có khi kind = rescheduled. */
  previousStartsAt: string | null;
  previousEndsAt: string | null;
  note: string | null;
  /** Chỉ có khi kind = cancelled. */
  cancelReason: string | null;
}
