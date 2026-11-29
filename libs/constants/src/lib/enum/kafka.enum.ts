/** Chủ đề Kafka. Bảng ai phát, ai nghe ở mục 4.6 của tài liệu thiết kế. */
export enum KAFKA_TOPIC {
  USER_REGISTERED = 'user-registered',
  EMAIL_VERIFICATION_REQUESTED = 'email-verification-requested',
  /** Khách bấm "Quên mật khẩu": user-access phát kèm liên kết đặt lại (token gốc chỉ nằm trong liên kết); mail gửi thư. */
  PASSWORD_RESET_REQUESTED = 'password-reset-requested',
  CUSTOMER_UPDATED = 'customer-updated',
  PRODUCT_UPSERTED = 'product-upserted',
  ORDER_CREATED = 'order-created',
  ORDER_PAID = 'order-paid',
  ORDER_CONFIRMED = 'order-confirmed',
  ORDER_STATUS_CHANGED = 'order-status-changed',
  /**
   * Thư lịch hẹn tư vấn (đặt / đổi / huỷ / nhắc): dịch vụ booking ghi `notification_outbox` cùng transaction với lịch hẹn
   * và tự phát sự kiện này (trước đây: outbox của chatbot, ai-bridge phát); dịch vụ `mail` gửi thư. Một sự kiện = một thư.
   */
  APPOINTMENT_NOTIFICATION = 'appointment-notification',
  /**
   * Nội bộ của ai-bridge: sự kiện ghi sang chatbot lỗi tạm thời, chờ ghi lại theo khoảng tăng dần.
   * Nội dung là phong bì (sự kiện gốc + số lần thử + lỗi cuối); chỉ ai-bridge đọc.
   */
  AI_BRIDGE_RETRY = 'ai-bridge.retry',
  /** Nội bộ của ai-bridge: sự kiện không ghi được (lỗi dữ liệu, hoặc thử lại quá 24 giờ); phát lại bằng `nx run ai-bridge:replay-dead`. */
  AI_BRIDGE_DEAD = 'ai-bridge.dead',
}

/** Nhóm consumer: mỗi dịch vụ nghe một nhóm riêng nên mỗi dịch vụ đều nhận đủ mọi sự kiện. */
export enum KAFKA_GROUP {
  MAIL = 'mail',
  AI_BRIDGE = 'ai-bridge',
  /** Consumer riêng của ai-bridge đọc `ai-bridge.retry` (không dùng chung nhóm với consumer chính). */
  AI_BRIDGE_RETRY = 'ai-bridge-retry',
  /** Lệnh `replay-dead`: nhóm riêng nên offset đã phát lại được ghi nhớ, mỗi sự kiện chết chỉ phát lại một lần. */
  AI_BRIDGE_DEAD_REPLAY = 'ai-bridge-dead-replay',
  CATALOG = 'catalog',
}

/** Token inject của client Kafka trong từng dịch vụ phát sự kiện. */
export enum KAFKA_CLIENT {
  ORDER = 'order',
  USER_ACCESS = 'user-access',
  CATALOG = 'catalog',
  /** Dịch vụ booking: relay của `notification_outbox` phát `appointment-notification`. */
  BOOKING = 'booking',
}
