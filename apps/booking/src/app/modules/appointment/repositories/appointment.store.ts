import { Appointment } from '../entities/appointment.entity';
import { OutboxKind, OutboxPayload } from '../entities/notification-outbox.entity';

/** Dữ liệu một lịch mới (id, created_at, updated_at do database điền). */
export type NewAppointment = Omit<Appointment, 'id' | 'createdAt' | 'updatedAt'>;

/** Mã lịch vừa sinh đã có người dùng (ghi ngoài service): thử số kế tiếp. */
export class AppointmentCodeTakenError extends Error {
  constructor(readonly code: string) {
    super(`Mã lịch ${code} đã tồn tại`);
  }
}

/**
 * Các lệnh chạy BÊN TRONG một transaction của booking_db. Thứ tự khoá cố định để không bao giờ chờ chéo:
 * khoá khách (lockCustomer) → khoá dòng lịch (lockByCode) → khoá ngày (lockDay).
 */
export interface AppointmentTx {
  /** `pg_advisory_xact_lock(hashtext('booking:' || ngày))`: mọi lệnh ghi lịch của một ngày chạy lần lượt. */
  lockDay(date: string): Promise<void>;
  /** Khoá theo khách: hai lần đặt cùng lúc của một khách (khác ngày) không cùng lọt giới hạn maxActivePerCustomer. */
  lockCustomer(customerCode: string): Promise<void>;
  /** Lịch `confirmed` chồng lên `[from, to)`. */
  findBusy(from: Date, to: Date): Promise<Appointment[]>;
  /** Lịch `confirmed` của khách đúng dịch vụ, đúng giờ (gọi lặp lại lệnh đặt). */
  findSameBooking(customerCode: string, serviceCode: string, startsAt: Date): Promise<Appointment | null>;
  /** Số lịch `confirmed` bắt đầu sau `now` của khách. */
  countActive(customerCode: string, now: Date): Promise<number>;
  /** Một lịch `confirmed` khác của khách chồng giờ với `[startsAt, endsAt)`; `excludeId`: bỏ qua lịch đang đổi giờ. */
  findCustomerOverlap(
    customerCode: string,
    startsAt: Date,
    endsAt: Date,
    excludeId?: string,
  ): Promise<Appointment | null>;
  /** Số NNN lớn nhất đã cấp trong ngày (mọi tiền tố, cả lịch đã huỷ); 0 khi chưa có. */
  maxCodeNumber(date: string): Promise<number>;
  /** Thêm lịch; trùng mã thì ném AppointmentCodeTakenError (transaction vẫn dùng tiếp được). */
  insert(data: NewAppointment): Promise<Appointment>;
  /** SELECT … FOR UPDATE theo mã; có `customerCode` thì chỉ lịch của khách đó. */
  lockByCode(code: string, customerCode?: string): Promise<Appointment | null>;
  save(appointment: Appointment): Promise<Appointment>;
  /** Ghi một dòng `notification_outbox` `pending`. */
  enqueueNotification(kind: OutboxKind, appointmentCode: string, payload: OutboxPayload): Promise<void>;
  /** Lịch cần nhắc (xem isReminderDue), khoá FOR UPDATE SKIP LOCKED, giờ hẹn sớm nhất trước. */
  lockReminderCandidates(now: Date, limit: number): Promise<Appointment[]>;
}

/** Truy cập bảng appointments. Bộ test dùng bản giả trong bộ nhớ; bản thật là AppointmentRepository (TypeORM). */
export abstract class AppointmentStore {
  /** Chạy `work` trong một transaction: commit khi xong, rollback khi ném lỗi. */
  abstract transaction<T>(work: (tx: AppointmentTx) => Promise<T>): Promise<T>;
  /** Như AppointmentTx.findBusy, ngoài transaction (xem giờ trống). */
  abstract findBusy(from: Date, to: Date): Promise<Appointment[]>;
  /** Lịch của một khách, giờ hẹn mới nhất trước. */
  abstract listByCustomer(customerCode: string, limit: number): Promise<Appointment[]>;
  abstract findByCode(code: string, customerCode?: string): Promise<Appointment | null>;
  /** Mọi lịch (mọi trạng thái) bắt đầu trong `[from, to)`, theo giờ bắt đầu, ghế, mã. */
  abstract listStartingBetween(from: Date, to: Date): Promise<Appointment[]>;
}

/** Một dòng outbox đang chờ phát. */
export interface OutboxRow {
  id: string;
  appointmentCode: string;
  kind: OutboxKind;
  payload: OutboxPayload;
}

/** Một lô outbox đã khoá (FOR UPDATE SKIP LOCKED) trong một transaction đang mở. */
export interface OutboxBatch {
  rows: OutboxRow[];
  /** Đánh `published` cho một dòng (sau khi Kafka xác nhận), trong cùng transaction. */
  markPublished(row: OutboxRow): Promise<void>;
  commit(): Promise<void>;
  /** Không bao giờ ném lỗi. */
  rollback(): Promise<void>;
}

export abstract class OutboxStore {
  abstract claimPending(limit: number): Promise<OutboxBatch>;
  /** Tăng `attempts`, ghi `last_error` (transaction riêng, sau khi lô đã rollback). */
  abstract recordFailure(id: string, error: string): Promise<void>;
}
