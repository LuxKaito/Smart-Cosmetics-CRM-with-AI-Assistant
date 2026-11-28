import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { InjectRepository } from '@nestjs/typeorm';
import { In, MoreThanOrEqual, Repository } from 'typeorm';
import { KAFKA_TOPIC } from '@common/constants/enum/kafka.enum';
import { Order } from '../entities/order.entity';
import { VISIBLE_ORDER_STATUSES } from '../utils/order-state.util';
import { OrderEventPublisher } from './order-event.publisher';

/** Cửa sổ 25 giờ: dư một giờ so với chu kỳ chạy để không sót bản ghi ở ranh giới. */
const REPLAY_WINDOW_MS = 25 * 60 * 60 * 1000;

/**
 * Bù cho sự kiện bị mất (mục 4.6 của thiết kế): sự kiện được phát ngay sau khi commit, lần phát đó lỗi thì mất.
 * Mỗi đêm phát lại cho những đơn thay đổi gần đây, KHÔNG phát lại toàn bộ lịch sử (đơn nạp từ dữ liệu chatbot có
 * updated_at bằng ngày đặt nên không bao giờ rơi vào cửa sổ):
 * - `order-created` cho đơn tạo trong cửa sổ (ai-bridge ghi đơn sang chatbot; mail chống gửi trùng theo mã đơn);
 * - `order-status-changed` với trạng thái hiện tại cho đơn đổi trong cửa sổ (bên nhận ghi kiểu "có thì cập nhật",
 *   catalog chốt kho dựa trên trạng thái bản ghi giữ hàng, nên phát lại không gây sai).
 */
@Injectable()
export class OrderEventReplayService {
  private readonly logger = new Logger(OrderEventReplayService.name);

  constructor(
    @InjectRepository(Order) private readonly repository: Repository<Order>,
    private readonly eventPublisher: OrderEventPublisher,
  ) {}

  @Cron('0 15 2 * * *', { name: 'replay-order-events', timeZone: 'Asia/Ho_Chi_Minh' })
  async replayRecentChanges(now = new Date()): Promise<{ created: number; changed: number }> {
    const since = new Date(now.getTime() - REPLAY_WINDOW_MS);
    const orders = await this.repository.find({
      where: { orderStatus: In(VISIBLE_ORDER_STATUSES), updatedAt: MoreThanOrEqual(since) },
      relations: { items: true },
      order: { updatedAt: 'ASC', items: { id: 'ASC' } },
    });

    let created = 0;
    for (const order of orders) {
      if (order.createdAt >= since) {
        this.eventPublisher.publish(KAFKA_TOPIC.ORDER_CREATED, order);
        created += 1;
      }
      this.eventPublisher.publish(KAFKA_TOPIC.ORDER_STATUS_CHANGED, order, { reason: order.cancelReason });
    }
    this.logger.log(`Đã phát lại sự kiện cho ${orders.length} đơn thay đổi gần đây (${created} đơn mới).`);
    return { created, changed: orders.length };
  }
}
