import { Injectable, Logger, OnModuleDestroy } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { KAFKA_TOPIC } from '@common/constants/enum/kafka.enum';
import { AppointmentNotificationEvent } from '@common/interfaces/queue/events.interface';
import { BridgeKafkaService } from '../../../kafka/bridge-kafka.service';
import {
  ChatbotRepository,
  isUndefinedTable,
  OutboxBatch,
  OutboxNotificationRow,
} from '../repositories/chatbot.repository';
import { describeError } from '../utils/retry-policy.util';

/** Số dòng outbox tối đa của một lượt. */
export const OUTBOX_BATCH_SIZE = 20;

/**
 * Kết quả một lượt (để log và kiểm thử):
 * - done: đã phát và đánh dấu `published` cho `published` dòng (0 khi không có gì chờ);
 * - kafka-error: Kafka không nhận, cả lô đã rollback, dòng lỗi được tăng attempts;
 * - db-error: không đọc / ghi được database chatbot;
 * - missing-table: bảng notification_outbox chưa có (migration của chatbot chưa chạy);
 * - busy: lượt trước chưa xong; stopped: dịch vụ đang dừng.
 */
export type OutboxTickResult =
  | { kind: 'done'; published: number }
  | { kind: 'kafka-error'; outboxId: number; error: string }
  | { kind: 'db-error'; error: string }
  | { kind: 'missing-table' }
  | { kind: 'busy' }
  | { kind: 'stopped' };

/** Nội dung sự kiện appointment-notification của một dòng outbox: payload của chatbot cộng khoá chống gửi trùng. */
export const notificationEventOf = (row: OutboxNotificationRow): AppointmentNotificationEvent =>
  ({
    appointmentId: row.appointment_id,
    kind: row.kind,
    ...row.payload,
    outboxId: row.id,
  }) as AppointmentNotificationEvent;

/**
 * Đọc `notification_outbox` của chatbot (transactional outbox) và phát Kafka `appointment-notification` cho dịch vụ mail.
 * Mỗi lượt là MỘT transaction trên database chatbot:
 *   SELECT ... WHERE status = 'pending' ORDER BY id LIMIT 20 FOR UPDATE SKIP LOCKED
 *   → với từng dòng: phát và chờ broker xác nhận → status = 'published', appointments.email_status = 'queued'
 *   → COMMIT.
 * Kafka lỗi: rollback cả lô, rồi (transaction riêng) tăng attempts, ghi last_error cho dòng lỗi; lượt sau thử lại.
 * Các dòng trong lô đã được Kafka xác nhận trước dòng lỗi cũng quay về `pending` và sẽ được phát lại: không sao, vì
 * mail chống gửi trùng theo outboxId (`appointment-notification:<outboxId>`).
 * Chỉ chạy ở chế độ dịch vụ (main.ts gọi start()), không chạy khi chạy lệnh một lần.
 *
 * TODO(B4): lịch hẹn đã chuyển về dịch vụ booking (outbox riêng trong booking_db, khoá `appointment-notification:booking:…`).
 * Gỡ poller này khi Task B4 xong (chatbot gọi BFF /internal/booking/* và bỏ bảng appointments / notification_outbox của
 * nó). Trước đó chatbot vẫn tự ghi lịch và outbox: gỡ sớm thì thư của lịch đặt qua chatbot bị mất.
 */
@Injectable()
export class AppointmentOutboxPoller implements OnModuleDestroy {
  private readonly logger = new Logger(AppointmentOutboxPoller.name);
  private readonly intervalMs: number;
  private timer: NodeJS.Timeout | null = null;
  /** Lượt đang chạy: hai lượt không bao giờ chạy chồng nhau (một lượt có thể lâu hơn chu kỳ khi Kafka chậm). */
  private running: Promise<OutboxTickResult> | null = null;
  private stopped = false;
  /** Đã cảnh báo bảng chưa có: chỉ ghi một lần cho tới khi bảng xuất hiện. */
  private warnedMissingTable = false;

  constructor(
    private readonly repository: ChatbotRepository,
    private readonly kafka: BridgeKafkaService,
    configService: ConfigService,
  ) {
    this.intervalMs = configService.get<number>('BRIDGE_CONFIG.OUTBOX_INTERVAL_MS') ?? 5000;
  }

  start(): void {
    if (this.timer || this.stopped) return;
    this.timer = setInterval(() => void this.tick(), this.intervalMs);
    this.timer.unref();
  }

  /** Dừng hẹn giờ và chờ lượt đang chạy kết thúc (commit hoặc rollback) trước khi pool kết nối bị đóng. */
  async onModuleDestroy(): Promise<void> {
    this.stopped = true;
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    if (this.running) await this.running;
  }

  /** Một lượt. KHÔNG BAO GIỜ ném lỗi (chạy từ setInterval). */
  tick(): Promise<OutboxTickResult> {
    if (this.stopped) return Promise.resolve({ kind: 'stopped' });
    if (this.running) return Promise.resolve({ kind: 'busy' });
    this.running = this.runOnce().finally(() => {
      this.running = null;
    });
    return this.running;
  }

  private async runOnce(): Promise<OutboxTickResult> {
    let batch: OutboxBatch;
    try {
      batch = await this.repository.claimPendingNotifications(OUTBOX_BATCH_SIZE);
    } catch (error) {
      if (isUndefinedTable(error)) {
        if (!this.warnedMissingTable) {
          this.logger.warn(
            'Chưa có bảng notification_outbox bên chatbot (migration chưa chạy): bỏ qua, thử lại lượt sau',
          );
          this.warnedMissingTable = true;
        }
        return { kind: 'missing-table' };
      }
      return this.dbError('Không đọc được notification_outbox', error);
    }
    if (this.warnedMissingTable) {
      this.logger.log('Đã có bảng notification_outbox: bắt đầu phát thư lịch hẹn');
      this.warnedMissingTable = false;
    }

    let published = 0;
    try {
      for (const row of batch.rows) {
        try {
          const event = notificationEventOf(row);
          // Khoá theo mã lịch hẹn: các thư của cùng một lịch nằm cùng phân vùng, mail nhận đúng thứ tự.
          await this.kafka.publish(KAFKA_TOPIC.APPOINTMENT_NOTIFICATION, [
            { key: row.appointment_id, value: JSON.stringify(event) },
          ]);
        } catch (error) {
          return await this.kafkaError(batch, row, error);
        }
        await batch.markPublished(row);
        published += 1;
      }
      await batch.commit();
    } catch (error) {
      await batch.rollback();
      return this.dbError('Không ghi được trạng thái notification_outbox, cả lô sẽ được phát lại', error);
    }
    if (published > 0)
      this.logger.log(`Đã phát ${published} thư lịch hẹn sang ${KAFKA_TOPIC.APPOINTMENT_NOTIFICATION}`);
    return { kind: 'done', published };
  }

  private async kafkaError(batch: OutboxBatch, row: OutboxNotificationRow, error: unknown): Promise<OutboxTickResult> {
    const reason = describeError(error);
    await batch.rollback();
    try {
      await this.repository.recordNotificationFailure(row.id, reason);
    } catch (recordError) {
      this.logger.warn(`Không ghi được lỗi cho dòng outbox ${row.id}: ${describeError(recordError)}`);
    }
    this.logger.warn(
      `Không phát được thư lịch hẹn (outbox ${row.id}, ${row.appointment_id}), thử lại lượt sau: ${reason}`,
    );
    return { kind: 'kafka-error', outboxId: row.id, error: reason };
  }

  private dbError(message: string, error: unknown): OutboxTickResult {
    const reason = describeError(error);
    this.logger.warn(`${message}: ${reason}`);
    return { kind: 'db-error', error: reason };
  }
}
