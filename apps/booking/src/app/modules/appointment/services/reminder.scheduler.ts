import { Injectable } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { VN_TIME_ZONE } from '../../../common/vn-time.util';
import { ReminderService } from './reminder.service';

/**
 * Hẹn giờ của thư nhắc lịch: giây 0 của các phút 0, 15, 30, 45, theo giờ Việt Nam (`@nestjs/schedule`). Tách khỏi
 * ReminderService để bộ test gọi thẳng nghiệp vụ mà không cần nạp @nestjs/schedule (gói ESM).
 */
@Injectable()
export class ReminderScheduler {
  constructor(private readonly reminders: ReminderService) {}

  @Cron('0 */15 * * * *', { name: 'booking-reminders', timeZone: VN_TIME_ZONE })
  async run(): Promise<void> {
    await this.reminders.sendDueReminders();
  }
}
