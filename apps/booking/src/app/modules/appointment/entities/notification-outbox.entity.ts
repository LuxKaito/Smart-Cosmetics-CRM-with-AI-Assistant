import { Check, Column, CreateDateColumn, Entity, Index, PrimaryGeneratedColumn } from 'typeorm';
import { AppointmentNotificationEvent } from '@common/interfaces/queue/events.interface';

export type OutboxKind = AppointmentNotificationEvent['kind'];
export type OutboxStatus = 'pending' | 'published';

/** Nội dung một dòng outbox: sự kiện `appointment-notification` trừ phần relay điền lúc phát. */
export type OutboxPayload = Omit<AppointmentNotificationEvent, 'outboxId' | 'outboxSource'>;

/**
 * Transactional outbox của thư lịch hẹn: đặt / đổi / huỷ / nhắc ghi một dòng `pending` trong CÙNG transaction với lịch
 * hẹn, nên lịch đã ghi thì chắc chắn có thư và lịch không ghi được thì không có thư. Relay (OutboxRelayService) phát
 * Kafka `appointment-notification`, chờ broker xác nhận rồi mới đánh `published`.
 * Khách không có email thì KHÔNG ghi dòng nào (Python ghi dòng `skipped`).
 */
@Entity({ name: 'notification_outbox' })
@Index('ix_notification_outbox_pending', ['id'], { where: `"status" = 'pending'` })
@Check(`"status" IN ('pending', 'published')`)
@Check(`"kind" IN ('confirmed', 'rescheduled', 'cancelled', 'reminder')`)
export class NotificationOutbox {
  /** `bigint` nên TypeORM trả chuỗi; sự kiện gửi đi dạng số (`outboxId`). */
  @PrimaryGeneratedColumn('identity', { type: 'bigint' })
  id: string;

  @Column({ type: 'varchar', length: 20 })
  @Index()
  appointmentCode: string;

  @Column({ type: 'varchar', length: 16 })
  kind: OutboxKind;

  @Column({ type: 'jsonb' })
  payload: OutboxPayload;

  @Column({ type: 'varchar', length: 16, default: 'pending' })
  status: OutboxStatus;

  /** Số lần phát lỗi. */
  @Column({ type: 'int', default: 0 })
  attempts: number;

  @Column({ type: 'text', nullable: true })
  lastError: string | null;

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt: Date;

  @Column({ type: 'timestamptz', nullable: true })
  publishedAt: Date | null;
}
