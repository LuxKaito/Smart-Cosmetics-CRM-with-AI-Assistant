import { Check, Column, Entity, Index } from 'typeorm';
import {
  AppointmentCancelledBy,
  AppointmentSource,
  BookingAppointmentStatus,
} from '@common/interfaces/gateway/booking/booking.dto';
import { BaseEntity } from '@common/utils/base.entity';

/** Trạng thái đồng bộ Google Calendar. Task B2 chưa nối Google Calendar nên mọi lịch là `skipped`. */
export type CalendarStatus = 'pending' | 'synced' | 'failed' | 'skipped';

/** Tên chỉ mục duy nhất của mã lịch: bắt lỗi trùng mã (23505) theo tên này để thử số kế tiếp. */
export const APPOINTMENT_CODE_UNIQUE = 'uq_appointments_code';

/**
 * Lịch hẹn tư vấn tại cửa hàng (thiết kế ở Đợt 1 của kế hoạch tổng 29/11).
 * - Tên, thời lượng, câu dặn chuẩn bị của dịch vụ và thông tin khách là ẢNH CHỤP lúc đặt: admin đổi dịch vụ hay khách
 *   đổi tên về sau không làm đổi lịch đã đặt.
 * - Mỗi lịch `confirmed` giữ một GHẾ (`seat` 1…consultants) suốt `[starts_at, ends_at)`; hai lịch cùng ghế không chồng
 *   giờ. Python dùng ràng buộc EXCLUDE để giữ luật này; ở đây mọi lệnh ghi lịch của một ngày chạy lần lượt dưới khoá
 *   advisory của ngày đó (xem AppointmentStore) rồi mới dò ghế, nên không cần phần mở rộng btree_gist.
 */
@Entity({ name: 'appointments' })
@Index(APPOINTMENT_CODE_UNIQUE, ['code'], { unique: true })
@Index(['startsAt'])
@Index(['customerCode', 'status'])
@Check(`"status" IN ('confirmed', 'cancelled', 'completed', 'no_show')`)
@Check(`"seat" >= 1`)
@Check(`"ends_at" > "starts_at"`)
export class Appointment extends BaseEntity {
  /** `LH-YYYYMMDD-NNN` theo ngày hẹn (giờ Việt Nam); lịch chép từ chatbot giữ mã cũ (`LB-…` hoặc `LH-…`). */
  @Column({ type: 'varchar', length: 20 })
  code: string;

  /** Mã khách hàng (KH0001) bên user-access. */
  @Column({ type: 'varchar', length: 16 })
  customerCode: string;

  @Column({ type: 'varchar', length: 255 })
  customerName: string;

  /** Người nhận thư lịch hẹn; null thì không có thư. */
  @Column({ type: 'varchar', length: 255, nullable: true })
  customerEmail: string | null;

  @Column({ type: 'varchar', length: 32, nullable: true })
  customerPhone: string | null;

  /** `booking.services[].code` của cài đặt cửa hàng. */
  @Column({ type: 'varchar', length: 40 })
  serviceCode: string;

  @Column({ type: 'varchar', length: 120 })
  serviceName: string;

  @Column({ type: 'int' })
  durationMinutes: number;

  /** Câu dặn chuẩn bị của dịch vụ lúc đặt. */
  @Column({ type: 'jsonb', default: () => `'[]'::jsonb` })
  servicePrepare: string[];

  /** Ghế (phòng tư vấn) 1…consultants mà lịch giữ suốt thời lượng; tên phòng là `booking.rooms[seat - 1]`. */
  @Column({ type: 'smallint' })
  seat: number;

  @Column({ type: 'timestamptz' })
  startsAt: Date;

  @Column({ type: 'timestamptz' })
  endsAt: Date;

  @Column({ type: 'varchar', length: 16, default: 'confirmed' })
  status: BookingAppointmentStatus;

  @Column({ type: 'varchar', length: 500, nullable: true })
  note: string | null;

  @Column({ type: 'varchar', length: 300, nullable: true })
  cancelReason: string | null;

  @Column({ type: 'varchar', length: 16, nullable: true })
  cancelledBy: AppointmentCancelledBy | null;

  @Column({ type: 'timestamptz', nullable: true })
  cancelledAt: Date | null;

  /** Lịch được đặt từ đâu: web, chatbot (BFF gọi thay khách) hoặc nhân viên. */
  @Column({ type: 'varchar', length: 16 })
  source: AppointmentSource;

  @Column({ type: 'varchar', length: 255, nullable: true })
  googleEventId: string | null;

  @Column({ type: 'varchar', length: 16, default: 'skipped' })
  calendarStatus: CalendarStatus;

  /** Đã ghi thư nhắc vào outbox lúc nào; đổi giờ thì đặt lại null để nhắc theo giờ mới. */
  @Column({ type: 'timestamptz', nullable: true })
  reminderSentAt: Date | null;

  /**
   * Lần đặt hoặc đổi giờ gần nhất. Cột này không có trong danh sách cột của kế hoạch, thêm vào cho luật nhắc lịch
   * ("đặt / đổi giờ lần cuối trước giờ hẹn hơn 24 giờ"); không dùng `updated_at` vì mọi lần ghi khác (chốt kết quả,
   * ghi `reminder_sent_at`) cũng đổi cột đó.
   */
  @Column({ type: 'timestamptz' })
  scheduledAt: Date;
}
