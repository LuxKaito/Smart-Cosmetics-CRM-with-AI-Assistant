import { KAFKA_TOPIC } from '@common/constants/enum/kafka.enum';

/** Một thư gửi hỏng đang chờ gửi lại: giữ nguyên sự kiện gốc để dựng lại thư (cài đặt cửa hàng mới nhất). */
export interface MailRetryEntry {
  /** Khoá chống gửi trùng của thư (`dedupKey`): một thư chỉ có một bản ghi trong hàng đợi. */
  id: string;
  topic: KAFKA_TOPIC;
  payload: object;
  /** Số lần gửi đã hỏng tính cả lần đầu (lần đầu gồm các lần thử ngay trong tiến trình). */
  attempts: number;
  lastError: string;
  firstFailedAt: string;
}

/**
 * Hàng đợi bền của thư gửi hỏng (bản Redis: RedisMailRetryStore). Lớp trừu tượng làm token DI, để bộ test dùng bản
 * trong bộ nhớ mà không nạp gói Redis.
 */
export abstract class MailRetryStore {
  /** Thêm thư nếu CHƯA có trong hàng đợi (Kafka giao lại khi thư đang chờ thì giữ bản cũ). @returns false khi đã có */
  abstract enqueue(entry: MailRetryEntry, dueAt: number): Promise<boolean>;

  /** Ghi lại bản ghi (số lần thử, lỗi) và hẹn lần gửi sau. */
  abstract reschedule(entry: MailRetryEntry, dueAt: number): Promise<void>;

  /**
   * Lấy tối đa `limit` thư đã tới hạn và DỜI HẠN của chúng sang `now + leaseMs` trong cùng một lệnh: hai lượt chạy
   * (hai bản mail) không lấy trùng một thư; tiến trình chết giữa chừng thì thư tự tới hạn lại sau `leaseMs`.
   */
  abstract claimDue(now: number, leaseMs: number, limit: number): Promise<MailRetryEntry[]>;

  /** Gửi được (hoặc không cần gửi nữa): xoá khỏi hàng đợi. */
  abstract complete(id: string): Promise<void>;

  /** Hết số lần thử: chuyển sang danh sách thư không gửi được để người vận hành xem lại. */
  abstract markDead(entry: MailRetryEntry): Promise<void>;
}
