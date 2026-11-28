import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { OutboxKind, OutboxPayload } from '../entities/notification-outbox.entity';
import { OutboxBatch, OutboxRow, OutboxStore } from './appointment.store';

/** Giới hạn độ dài lỗi ghi vào notification_outbox.last_error. */
const LAST_ERROR_MAX = 1000;

/**
 * Bảng notification_outbox trên booking_db. Một lô = MỘT transaction mở bằng QueryRunner:
 *   SELECT … WHERE status = 'pending' ORDER BY id LIMIT n FOR UPDATE SKIP LOCKED
 *   → markPublished từng dòng → COMMIT (hoặc ROLLBACK cả lô).
 */
@Injectable()
export class OutboxRepository extends OutboxStore {
  constructor(@InjectDataSource() private readonly dataSource: DataSource) {
    super();
  }

  async claimPending(limit: number): Promise<OutboxBatch> {
    const queryRunner = this.dataSource.createQueryRunner();
    let open = true;
    const finish = async (action: 'commit' | 'rollback'): Promise<void> => {
      if (!open) return;
      open = false;
      try {
        if (action === 'commit') await queryRunner.commitTransaction();
        else await queryRunner.rollbackTransaction();
      } finally {
        await queryRunner.release();
      }
    };
    try {
      await queryRunner.connect();
      await queryRunner.startTransaction();
      const rows: { id: string; appointment_code: string; kind: OutboxKind; payload: OutboxPayload }[] =
        await queryRunner.query(
          `SELECT id, appointment_code, kind, payload FROM notification_outbox
           WHERE status = 'pending' ORDER BY id LIMIT $1 FOR UPDATE SKIP LOCKED`,
          [limit],
        );
      return {
        rows: rows.map((row): OutboxRow => ({
          id: String(row.id),
          appointmentCode: row.appointment_code,
          kind: row.kind,
          payload: row.payload,
        })),
        markPublished: async (row) => {
          await queryRunner.query(
            `UPDATE notification_outbox SET status = 'published', published_at = now() WHERE id = $1`,
            [row.id],
          );
        },
        commit: () => finish('commit'),
        rollback: () => finish('rollback').catch(() => undefined),
      };
    } catch (error) {
      await finish('rollback').catch(() => undefined);
      throw error;
    }
  }

  async recordFailure(id: string, error: string): Promise<void> {
    await this.dataSource.query(
      `UPDATE notification_outbox SET attempts = attempts + 1, last_error = $2 WHERE id = $1 AND status = 'pending'`,
      [id, error.slice(0, LAST_ERROR_MAX)],
    );
  }
}
