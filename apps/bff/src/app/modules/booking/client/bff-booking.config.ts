import { registerAs } from '@nestjs/config';

const positiveInt = (value: string | undefined, fallback: number): number => {
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : fallback;
};

/** Cấu hình riêng của các module BFF gọi dịch vụ booking (lịch hẹn tư vấn). */
export const bffBookingConfig = registerAs('bffBooking', () => ({
  /**
   * Thời hạn chờ dịch vụ booking trả lời (mili giây). Booking có thể phải chờ catalog (đọc cài đặt) rồi mới ghi lịch
   * dưới khoá ngày. Biến `BFF_BOOKING_TIMEOUT_MS`, mặc định 15 giây.
   */
  timeoutMs: positiveInt(process.env['BFF_BOOKING_TIMEOUT_MS'], 15_000),
  /**
   * Khoá HS256 dùng chung với chatbot (`CHATBOT_JWT_SECRET`, cùng giá trị authorizer dùng để ký token chatbot).
   * BFF chỉ dùng để XÁC MINH token khách mà chatbot chuyển tiếp ở `/internal/booking/*`; để trống thì mọi yêu cầu
   * nội bộ đều bị từ chối (401).
   */
  chatbotJwtSecret: process.env['CHATBOT_JWT_SECRET'] ?? '',
  /** `iss` bắt buộc của token chatbot; để trống thì không kiểm (authorizer cũng không gắn claim này khi trống). */
  chatbotJwtIssuer: (process.env['CHATBOT_JWT_ISSUER'] ?? '').trim(),
  /** `aud` bắt buộc của token chatbot; để trống thì không kiểm. */
  chatbotJwtAudience: (process.env['CHATBOT_JWT_AUDIENCE'] ?? '').trim(),
}));

export type BffBookingConfig = ReturnType<typeof bffBookingConfig>;
