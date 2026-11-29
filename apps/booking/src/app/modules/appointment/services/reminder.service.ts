import { Injectable, Logger } from '@nestjs/common';
import { Clock } from '../../../common/clock';
import { SettingsGateway } from '../../integration/services/settings.gateway';
import { AppointmentStore } from '../repositories/appointment.store';
import { isReminderDue, REMINDER_BATCH_SIZE } from '../utils/reminder.util';
import { AppointmentWriter } from './appointment-writer.service';

/**
 * Thư nhắc lịch: ReminderScheduler gọi mỗi 15 phút (giờ Việt Nam). Mỗi lần chọn các lịch đến hạn nhắc (luật ở
 * isReminderDue: `confirmed`, chưa nhắc, bắt đầu trong 24 giờ tới, đặt / đổi giờ lần cuối trước giờ hẹn hơn 24 giờ), ghi
 * `reminder_sent_at` và dòng outbox `reminder` trong CÙNG transaction. Relay outbox phát thư như các thư khác.
 * Cờ `running` chặn hai lượt chạy chồng; FOR UPDATE SKIP LOCKED chặn hai bản booking nhắc trùng một lịch.
 * Tên phòng (dòng "Phòng: …" của thư) đọc từ Cài đặt; chưa đọc được thì thư nhắc vẫn đi, chỉ thiếu dòng đó.
 */
@Injectable()
export class ReminderService {
  private readonly logger = new Logger(ReminderService.name);
  private running = false;

  constructor(
    private readonly store: AppointmentStore,
    private readonly writer: AppointmentWriter,
    private readonly clock: Clock,
    private readonly settings: SettingsGateway,
  ) {}

  async sendDueReminders(): Promise<number> {
    if (this.running) return 0;
    this.running = true;
    try {
      let total = 0;
      // Lặp tới khi hết lịch đến hạn (mỗi lượt tối đa REMINDER_BATCH_SIZE lịch).
      for (;;) {
        const count = await this.runBatch(this.clock.now());
        total += count;
        if (count < REMINDER_BATCH_SIZE) break;
      }
      if (total > 0) this.logger.log(`Đã xếp ${total} thư nhắc lịch hẹn vào outbox`);
      return total;
    } catch (error) {
      this.logger.error(`Nhắc lịch hẹn lỗi, thử lại ở lượt 15 phút sau: ${(error as Error)?.message ?? error}`);
      return 0;
    } finally {
      this.running = false;
    }
  }

  /** Một lô trong một transaction; trả số lịch đã nhắc. */
  async runBatch(now: Date): Promise<number> {
    const rooms = (await this.settings.getOrNull())?.rooms ?? null;
    return this.store.transaction(async (tx) => {
      const candidates = await tx.lockReminderCandidates(now, REMINDER_BATCH_SIZE);
      let count = 0;
      for (const appointment of candidates) {
        // Câu SQL đã lọc; kiểm lại bằng hàm thuần để luật chỉ có một nơi quyết định.
        if (!isReminderDue(appointment, now)) continue;
        appointment.reminderSentAt = now;
        const saved = await tx.save(appointment);
        await this.writer.enqueue(tx, 'reminder', saved, { rooms });
        count += 1;
      }
      return count;
    });
  }
}
