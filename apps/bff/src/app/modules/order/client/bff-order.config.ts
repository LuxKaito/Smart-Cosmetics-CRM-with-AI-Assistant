import { registerAs } from '@nestjs/config';

const positiveInt = (value: string | undefined, fallback: number): number => {
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : fallback;
};

/** Cấu hình riêng của các module BFF thuộc nhóm order (giỏ hàng, đơn hàng, thanh toán, thống kê). */
export const bffOrderConfig = registerAs('bffOrder', () => ({
  /**
   * Thời hạn chờ dịch vụ order trả lời (mili giây). Phải dài hơn thời hạn order chờ catalog cộng thời gian hoàn tác.
   * Biến `BFF_ORDER_TIMEOUT_MS`, mặc định 20 giây.
   */
  timeoutMs: positiveInt(process.env['BFF_ORDER_TIMEOUT_MS'], 20_000),
  /**
   * Thời hạn riêng cho việc xác nhận đơn: order còn phải chờ pdf-generator dựng hoá đơn rồi media lưu tệp.
   * Biến `BFF_ORDER_CONFIRM_TIMEOUT_MS`, mặc định 60 giây.
   */
  confirmTimeoutMs: positiveInt(process.env['BFF_ORDER_CONFIRM_TIMEOUT_MS'], 60_000),
  /** Thời hạn chờ catalog, user-access khi gộp số liệu thống kê. Biến `BFF_STATS_TIMEOUT_MS`, mặc định 5 giây. */
  statsTimeoutMs: positiveInt(process.env['BFF_STATS_TIMEOUT_MS'], 5_000),
  /** Cookie chỉ gửi qua HTTPS; bật ở môi trường thật. Biến `COOKIE_SECURE`. */
  cookieSecure: process.env['COOKIE_SECURE'] === 'true',
  /** Số ngày giữ cookie giỏ tạm; nên bằng `GUEST_CART_TTL_DAYS` của order. */
  guestCartTtlDays: positiveInt(process.env['GUEST_CART_TTL_DAYS'], 30),
  /** Khoá ký webhook SePay; để trống thì mọi webhook đều bị từ chối. Biến `SEPAY_WEBHOOK_KEY`. */
  sepayWebhookKey: (process.env['SEPAY_WEBHOOK_KEY'] ?? '').trim(),
  /** Độ lệch thời gian tối đa của webhook SePay (giây). Biến `SEPAY_WEBHOOK_TOLERANCE_SECONDS`, mặc định 300. */
  sepayToleranceSeconds: positiveInt(process.env['SEPAY_WEBHOOK_TOLERANCE_SECONDS'], 300),
}));

export type BffOrderConfig = ReturnType<typeof bffOrderConfig>;
