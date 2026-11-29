import { IsInt, Min } from 'class-validator';

const positiveInt = (value: string | undefined, fallback: number): number => {
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : fallback;
};

/**
 * Các thông số vận hành riêng của dịch vụ booking. Biến nào thiếu thì dùng giá trị mặc định.
 * Quy tắc nghiệp vụ (giờ nhận lịch, số phòng tư vấn, đặt trước bao lâu, dịch vụ tư vấn) KHÔNG ở đây: đọc từ trang Cài
 * đặt của admin (`booking.*` trong cài đặt cửa hàng của catalog).
 */
export class BookingConfiguration {
  /** Thời hạn chờ catalog trả cài đặt cửa hàng qua TCP (mili giây). Biến `BOOKING_REMOTE_TIMEOUT_MS`. */
  @IsInt()
  @Min(1)
  REMOTE_TIMEOUT_MS: number;

  /** Chu kỳ relay đọc `notification_outbox` và phát Kafka (mili giây). Biến `BOOKING_OUTBOX_INTERVAL_MS`. */
  @IsInt()
  @Min(500)
  OUTBOX_INTERVAL_MS: number;

  constructor() {
    this.REMOTE_TIMEOUT_MS = positiveInt(process.env['BOOKING_REMOTE_TIMEOUT_MS'], 5_000);
    this.OUTBOX_INTERVAL_MS = Math.max(500, positiveInt(process.env['BOOKING_OUTBOX_INTERVAL_MS'], 5_000));
  }
}
