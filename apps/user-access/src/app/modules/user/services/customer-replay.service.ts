import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { InjectRepository } from '@nestjs/typeorm';
import { IsNull, MoreThanOrEqual, Not, Repository } from 'typeorm';
import { User } from '../entities/user.entity';
import { UserService } from './user.service';

/** Phát lại cho các bản ghi đổi trong 25 giờ gần nhất: dư một giờ so với chu kỳ chạy để không sót bản ghi ở ranh giới. */
const REPLAY_WINDOW_MS = 25 * 60 * 60 * 1000;

/**
 * Bù cho sự kiện bị mất (mục 4.6 của thiết kế): sự kiện được phát ngay sau khi ghi dữ liệu, lần phát đó lỗi thì mất.
 * Mỗi đêm dịch vụ phát lại `customer-updated` cho những khách hàng thay đổi gần đây; bên nhận (ai-bridge) ghi theo kiểu
 * "có thì cập nhật" nên phát lại không gây sai. Không phát lại toàn bộ lịch sử, và không phát lại `user-registered`
 * (sẽ làm gửi lại thư xác thực).
 */
@Injectable()
export class CustomerReplayService {
  private readonly logger = new Logger(CustomerReplayService.name);

  constructor(
    @InjectRepository(User) private readonly repository: Repository<User>,
    private readonly userService: UserService,
  ) {}

  @Cron('0 30 2 * * *', { name: 'replay-customer-updated', timeZone: 'Asia/Ho_Chi_Minh' })
  async replayRecentChanges(now = new Date()): Promise<number> {
    const customers = await this.repository.find({
      where: { customerCode: Not(IsNull()), updatedAt: MoreThanOrEqual(new Date(now.getTime() - REPLAY_WINDOW_MS)) },
      order: { updatedAt: 'ASC' },
    });
    for (const customer of customers) await this.userService.emitCustomerUpdated(customer);
    this.logger.log(`Đã phát lại customer-updated cho ${customers.length} khách hàng thay đổi gần đây.`);
    return customers.length;
  }
}
