import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { describeError } from '../utils/retry-policy.util';
import { StoreReplayService } from './store-replay.service';

/**
 * Lịch đối chiếu toàn bộ khách hàng sang chatbot: 02:45 giờ Việt Nam mỗi đêm, sau chạy bù đơn (02:15) và chạy bù khách
 * thay đổi gần đây của user-access (02:30). Khai rõ múi giờ vì container chạy theo UTC.
 * Lưu ý: lịch chạy bù đơn của order ('0 15 2 * * *') không khai múi giờ nên trong container chạy lúc 02:15 UTC
 * (09:15 giờ Việt Nam), tức là SAU lần chạy này chứ không trước. Hai việc độc lập: upsertOrder tự tạo dòng khách tối
 * thiểu khi thiếu, và lần chạy bù khách kế tiếp sửa lại tên, điện thoại, email.
 * Tách khỏi StoreReplayService để phần logic kiểm thử được mà không nạp @nestjs/schedule (gói chỉ có bản ESM).
 */
@Injectable()
export class CustomerReplayScheduler {
  private readonly logger = new Logger(CustomerReplayScheduler.name);
  private running = false;

  constructor(private readonly replay: StoreReplayService) {}

  @Cron('0 45 2 * * *', { name: 'ai-bridge-replay-customers', timeZone: 'Asia/Ho_Chi_Minh' })
  async run(): Promise<void> {
    if (this.running) return;
    this.running = true;
    try {
      await this.replay.replayCustomers();
    } catch (error) {
      this.logger.error(`Chạy bù khách hàng ban đêm dừng giữa chừng: ${describeError(error)}`);
    } finally {
      this.running = false;
    }
  }
}
