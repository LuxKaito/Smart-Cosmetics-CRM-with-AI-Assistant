import { Injectable, Logger, OnApplicationBootstrap, OnModuleDestroy } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { KAFKA_TOPIC } from '@common/constants/enum/kafka.enum';
import { KafkaService } from '@common/kafka/kafka.service';
import { OutboxBatch, OutboxRow, OutboxStore } from '../repositories/appointment.store';
import { notificationEventOf } from '../utils/notification.util';

/** Số dòng outbox tối đa của một lượt. */
export const OUTBOX_BATCH_SIZE = 20;

/**
 * Kết quả một lượt (để log và kiểm thử):
 * - done: đã phát và đánh `published` cho `published` dòng (0 khi không có gì chờ);
 * - kafka-error: Kafka không xác nhận, cả lô đã rollback, dòng lỗi được tăng attempts;
 * - db-error: không đọc / ghi được notification_outbox;
 * - busy: lượt trước chưa xong; stopped: dịch vụ đang dừng.
 */
export type OutboxTickResult =
  | { kind: 'done'; published: number }
  | { kind: 'kafka-error'; outboxId: string; error: string }
  | { kind: 'db-error'; error: string }
  | { kind: 'busy' }
  | { kind: 'stopped' };

const describeError = (error: unknown): string => {
  const { message, code } = (error ?? {}) as { message?: string; code?: string };
  return [code, message].filter(Boolean).join(' ') || String(error);
};

/**
 * Relay của transactional outbox, chạy trong chính dịch vụ booking (cùng cách với AppointmentOutboxPoller của ai-bridge):
 * mỗi `BOOKING_OUTBOX_INTERVAL_MS` (5 giây) một lượt, mỗi lượt là MỘT transaction trên booking_db:
 *   SELECT … WHERE status = 'pending' ORDER BY id LIMIT 20 FOR UPDATE SKIP LOCKED
 *   → với từng dòng: phát Kafka `appointment-notification` và CHỜ broker xác nhận → status = 'published'
 *   → COMMIT.
 * Kafka không xác nhận: rollback cả lô, rồi (transaction riêng) tăng attempts, ghi last_error; lượt sau thử lại. Các dòng
 * trước dòng lỗi đã lên Kafka cũng quay về `pending` và được phát lại: không sao, vì mail chống gửi trùng theo khoá
 * `appointment-notification:booking:<outboxId>`.
 * Cờ `running`: hai lượt không bao giờ chạy chồng (một lượt có thể lâu hơn chu kỳ khi Kafka chậm). SKIP LOCKED: chạy hai
 * bản booking thì mỗi bản lấy các dòng khác nhau.
 */
@Injectable()
export class OutboxRelayService implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly logger = new Logger(OutboxRelayService.name);
  private readonly intervalMs: number;
  private timer: NodeJS.Timeout | null = null;
  private running: Promise<OutboxTickResult> | null = null;
  private stopped = false;

  constructor(
    private readonly store: OutboxStore,
    private readonly kafka: KafkaService,
    configService: ConfigService,
  ) {
    this.intervalMs = configService.get<number>('BOOKING_CONFIG.OUTBOX_INTERVAL_MS') ?? 5_000;
  }

  onApplicationBootstrap(): void {
    if (this.timer || this.stopped) return;
    this.timer = setInterval(() => void this.tick(), this.intervalMs);
    this.timer.unref();
  }

  /** Dừng hẹn giờ và chờ lượt đang chạy kết thúc (commit hoặc rollback) trước khi đóng kết nối database. */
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
      batch = await this.store.claimPending(OUTBOX_BATCH_SIZE);
    } catch (error) {
      return this.dbError('Không đọc được notification_outbox', error);
    }

    let published = 0;
    try {
      for (const row of batch.rows) {
        // Khoá theo mã lịch hẹn: các thư của cùng một lịch nằm cùng phân vùng, mail nhận đúng thứ tự.
        const acked = await this.kafka.emit(
          KAFKA_TOPIC.APPOINTMENT_NOTIFICATION,
          notificationEventOf(row),
          row.appointmentCode,
        );
        if (!acked) return await this.kafkaError(batch, row);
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

  private async kafkaError(batch: OutboxBatch, row: OutboxRow): Promise<OutboxTickResult> {
    // KafkaService đã ghi log lỗi gốc; ở đây chỉ biết broker không xác nhận.
    const reason = 'Kafka không xác nhận thông điệp (xem log KafkaService)';
    await batch.rollback();
    try {
      await this.store.recordFailure(row.id, reason);
    } catch (recordError) {
      this.logger.warn(`Không ghi được lỗi cho dòng outbox ${row.id}: ${describeError(recordError)}`);
    }
    this.logger.warn(`Không phát được thư lịch hẹn (outbox ${row.id}, ${row.appointmentCode}), thử lại lượt sau`);
    return { kind: 'kafka-error', outboxId: row.id, error: reason };
  }

  private dbError(message: string, error: unknown): OutboxTickResult {
    const reason = describeError(error);
    this.logger.warn(`${message}: ${reason}`);
    return { kind: 'db-error', error: reason };
  }
}
