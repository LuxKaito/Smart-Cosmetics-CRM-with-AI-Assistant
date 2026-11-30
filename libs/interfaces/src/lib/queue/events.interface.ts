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

/** password-reset-requested */
export interface PasswordResetRequestedEvent {
  email: string;
  name: string;
  /** `{FRONTEND_URL}/reset-password?token=…`; mã gốc chỉ nằm ở đây, database chỉ giữ băm SHA-256. */
  resetUrl: string;
  /** Hạn của liên kết, chuỗi ISO. */
  expiresAt: string;
}

/** customer-updated */
export interface CustomerUpdatedEvent {
  customerCode: string;
  email: string;
  name: string;
  phone: string | null;
}

/** product-upserted */
export interface ProductUpsertedEvent {
  code: string;
  /**
   * Slug trang sản phẩm của cửa hàng (`/products/{slug}`); ai-bridge dựng product_url của chatbot từ đây. Trường mới nên
   * bên phát cũ có thể không gửi (khi đó dùng mã SP, frontend chuyển hướng mã sang slug).
   */
  slug?: string;
  name: string;
  nameEn: string | null;
  brand: string | null;
  origin: string | null;
  /** Danh mục cấp 2. */
  categoryGroup: string | null;
  /** Danh mục sâu nhất. */
  category: string | null;
  /**
   * Tên các cấp danh mục từ cấp 1 tới cấp sâu nhất (tối đa 4) của cây danh mục cửa hàng. Chatbot lưu nguyên vào
   * category_level_1..4; trường mới nên bên phát cũ có thể không gửi.
   */
  categoryLevels?: string[];
  skinType: string | null;
  salePrice: number;
  originalPrice: number | null;
  stockQuantity: number;
  soldCount: number;
  isActive: boolean;
  imageUrl: string | null;
  /**
   * Chữ mô tả của sản phẩm (chatbot trả lời khách và dựng vector từ đây). Trường mới nên bên phát cũ có thể không gửi;
   * thiếu hoặc null thì chatbot giữ nguyên giá trị đang có. `shortDescription` ứng với cột `highlights` của chatbot.
   */
  description?: string | null;
  usageInstructions?: string | null;
  benefits?: string | null;
  shortDescription?: string | null;
  /**
   * Các biến thể (đơn vị bán) theo id tăng dần, giá và tồn kho của riêng từng biến thể; biến thể đầu là mặc định (giá cấp
   * sản phẩm). Trường mới nên bên phát cũ có thể không gửi: khi đó chatbot giữ nguyên dữ liệu biến thể đang có.
   */
  variants?: ProductEventVariant[];
}

export interface ProductEventVariant {
  variantId: string;
  title: string;
  sku: string | null;
  salePrice: number;
  /** null khi không cao hơn giá bán. */
  originalPrice: number | null;
  stockQuantity: number;
  /** Còn bán được: còn hàng và có giá. */
  available: boolean;
}

export interface OrderEventItem {
  productCode: string;
  /** Biến thể đã đặt; thiếu hoặc null với đơn cũ. */
  variantId?: string | null;
  variantTitle?: string | null;
  /** Nhãn phân loại lúc đặt ("Dung tích"); thiếu hoặc null (đơn cũ) = "Phân loại". */
  variantLabel?: string | null;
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
  /**
   * Đơn đã huỷ sau khi khách đã trả tiền (một phần hoặc đủ): cửa hàng phải hoàn tiền. ai-bridge ghi sang cột
   * `orders.refund_required` của chatbot để trợ lý trả lời đúng tình trạng hoàn tiền.
   */
  refundRequired: boolean;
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
  /**
   * Biên nhận chuyển khoản, có ở order-paid khi paymentMethod = SEPAY: mã thanh toán (LB…) và mã tham chiếu ngân hàng
   * của các khoản đã ghi vào đơn (khách có thể chuyển nhiều lần).
   */
  paymentReceipt?: { transferContent: string; bankReferences: string[] } | null;
  /** ISO; lần ghi gần nhất vào dòng đơn. */
  updatedAt?: string;
  /**
   * ISO; lần gần nhất nhân viên ghi nhận "Đã hoàn tiền" (ghi cùng `updatedAt`). Sự kiện order-status-changed phát khi ghi
   * nhận hoàn tiền mang trạng thái đơn KHÔNG đổi: `refundedAt` bằng `updatedAt` nghĩa là việc ghi cuối cùng là hoàn tiền,
   * mail dựa vào đó để không gửi lại thư trạng thái (đã huỷ, đã giao...) đã gửi trước đó.
   */
  refundedAt?: string | null;
}

/**
 * appointment-notification: một thư lịch hẹn tư vấn (đặt / đổi / huỷ / nhắc). Dịch vụ booking ghi `notification_outbox`
 * cùng transaction với lịch hẹn rồi tự phát sự kiện này (nguồn duy nhất: outbox cũ của chatbot đã gỡ ở Task B4);
 * dịch vụ `mail` gửi thư.
 */
export interface AppointmentNotificationEvent {
  /** Khoá của dòng outbox: dùng chống gửi trùng (xem `outboxSource`). */
  outboxId: number;
  /** `reminder`: thư nhắc lịch trước giờ hẹn (cron của dịch vụ booking). */
  kind: 'confirmed' | 'rescheduled' | 'cancelled' | 'reminder';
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
  /** Ai huỷ lịch: khách tự huỷ hay nhân viên huỷ; null khi kind khác cancelled. */
  cancelledBy: 'customer' | 'staff' | null;
  /**
   * Lịch được đặt từ đâu; `staff`: nhân viên đặt hộ (thư xác nhận nói rõ cửa hàng đặt theo yêu cầu của khách).
   * Tuỳ chọn: dòng outbox ghi trước khi có trường này không có, mail gửi thư như cũ.
   */
  source?: 'web' | 'chatbot' | 'staff';
  /** Tên phòng tư vấn lúc ghi thư (dòng "Phòng: …"); thiếu hoặc null thì thư không có dòng này. */
  roomName?: string | null;
  /**
   * Outbox đã phát sự kiện: luôn là `booking` (`notification_outbox` của dịch vụ booking). Mail chống trùng theo khoá
   * `appointment-notification:booking:<outboxId>` (namespace riêng, không trùng khoá của outbox chatbot cũ đã gỡ).
   */
  outboxSource?: 'booking';
}
