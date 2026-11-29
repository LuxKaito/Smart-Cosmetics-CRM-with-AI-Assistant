import { IsBoolean, IsNotEmpty, IsNumber, IsString, Min } from 'class-validator';
import { KAFKA_GROUP } from '@common/constants/enum/kafka.enum';

/** Cấu hình gửi thư qua SMTP (`MAIL_*`). Mặc định trỏ vào hộp thư thử Mailpit ở localhost:1025. */
export class MailConfiguration {
  @IsString()
  @IsNotEmpty()
  HOST: string;

  @IsNumber()
  PORT: number;

  /** true: nối TLS ngay từ đầu (cổng 465). Cổng khác thì nodemailer tự nâng lên STARTTLS nếu máy chủ hỗ trợ. */
  @IsBoolean()
  SECURE: boolean;

  /** Để trống cả hai khi máy chủ SMTP không yêu cầu đăng nhập (Mailpit). */
  @IsString()
  USER: string;

  @IsString()
  PASS: string;

  /**
   * Tên người gửi khi CHƯA đọc được cài đặt cửa hàng. Bình thường tên người gửi là `shop.name` trong trang Cài đặt
   * (catalog), nên đổi tên cửa hàng ở đó chứ không ở đây.
   */
  @IsString()
  @IsNotEmpty()
  SENDER_NAME: string;

  /** Địa chỉ người gửi: phải là tài khoản SMTP (Gmail từ chối gửi thay địa chỉ khác). Reply-To là `shop.email`. */
  @IsString()
  @IsNotEmpty()
  SENDER_EMAIL: string;

  /** Địa chỉ frontend, dùng cho các liên kết trong thư khi chưa đọc được `shop.websiteUrl` từ cài đặt. */
  @IsString()
  @IsNotEmpty()
  FRONTEND_URL: string;

  /** Số lần gửi tối đa cho một thư (tính cả lần đầu) trước khi ghi log và bỏ qua. */
  @IsNumber()
  @Min(1)
  MAX_ATTEMPTS: number;

  /** Khoảng nghỉ trước lần gửi lại đầu tiên (ms); lần sau nghỉ gấp đôi. */
  @IsNumber()
  @Min(0)
  RETRY_DELAY_MS: number;

  /**
   * Hàng đợi gửi lại bền (Redis, sau khi hết MAX_ATTEMPTS lần thử ngay): tổng số lần gửi tối đa của một thư, tính cả lần
   * đầu. Hết số lần thì thư chuyển sang danh sách "không gửi được" và có một dòng log lỗi `mail_retry_dead`.
   */
  @IsNumber()
  @Min(1)
  RETRY_QUEUE_MAX_ATTEMPTS: number;

  /** Khoảng chờ trước lần gửi lại đầu tiên của hàng đợi bền (ms); lần sau gấp đôi, không quá RETRY_QUEUE_MAX_DELAY_MS. */
  @IsNumber()
  @Min(1000)
  RETRY_QUEUE_BASE_DELAY_MS: number;

  @IsNumber()
  @Min(1000)
  RETRY_QUEUE_MAX_DELAY_MS: number;

  /** Chu kỳ quét hàng đợi gửi lại (ms). */
  @IsNumber()
  @Min(1000)
  RETRY_QUEUE_POLL_MS: number;

  /** Thời gian nhớ một thư đã gửi để không gửi trùng (ms). Phải dài hơn chu kỳ phát lại sự kiện của bên phát (mỗi đêm). */
  @IsNumber()
  @Min(1000)
  DEDUP_TTL_MS: number;

  /** Thời hạn chờ catalog trả cài đặt cửa hàng qua TCP (ms); quá hạn thì dùng bản đọc gần nhất. */
  @IsNumber()
  @Min(100)
  SETTINGS_TIMEOUT_MS: number;

  /** Nhóm consumer Kafka của dịch vụ. */
  @IsString()
  @IsNotEmpty()
  KAFKA_GROUP_ID: string;

  constructor() {
    this.HOST = process.env['MAIL_HOST'] || 'localhost';
    this.PORT = Number(process.env['MAIL_PORT']) || 1025;
    this.SECURE = process.env['MAIL_SECURE'] === undefined ? this.PORT === 465 : process.env['MAIL_SECURE'] === 'true';
    this.USER = process.env['MAIL_USER'] || '';
    this.PASS = process.env['MAIL_PASS'] || '';
    this.SENDER_NAME = process.env['MAIL_SENDER_NAME'] || 'Cửa hàng';
    this.SENDER_EMAIL = process.env['MAIL_SENDER_EMAIL'] || 'no-reply@localhost';
    this.FRONTEND_URL = process.env['FRONTEND_URL'] || 'http://localhost:3000';
    this.MAX_ATTEMPTS = Number(process.env['MAIL_MAX_ATTEMPTS']) || 3;
    this.RETRY_DELAY_MS = Number(process.env['MAIL_RETRY_DELAY_MS']) || 1000;
    const seconds = (key: string, fallback: number) => (Number(process.env[key]) || fallback) * 1000;
    this.RETRY_QUEUE_MAX_ATTEMPTS = Number(process.env['MAIL_RETRY_MAX_ATTEMPTS']) || 8;
    this.RETRY_QUEUE_BASE_DELAY_MS = seconds('MAIL_RETRY_BASE_DELAY_SECONDS', 60);
    this.RETRY_QUEUE_MAX_DELAY_MS = seconds('MAIL_RETRY_MAX_DELAY_SECONDS', 60 * 60);
    this.RETRY_QUEUE_POLL_MS = seconds('MAIL_RETRY_POLL_SECONDS', 30);
    this.DEDUP_TTL_MS = (Number(process.env['MAIL_DEDUP_TTL_HOURS']) || 168) * 60 * 60 * 1000;
    this.SETTINGS_TIMEOUT_MS = Number(process.env['MAIL_SETTINGS_TIMEOUT_MS']) || 3000;
    this.KAFKA_GROUP_ID = process.env['MAIL_KAFKA_GROUP_ID'] || KAFKA_GROUP.MAIL;
  }
}
