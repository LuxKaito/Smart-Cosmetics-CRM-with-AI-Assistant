import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { InjectRepository } from '@nestjs/typeorm';
import { In, MoreThan, MoreThanOrEqual, Repository } from 'typeorm';
import { KAFKA_TOPIC } from '@common/constants/enum/kafka.enum';
import { OrderSyncPageTcpRequest, OrderSyncPageTcpResponse } from '@common/interfaces/tcp/contracts/order.contract';
import { Order } from '../entities/order.entity';
import { toOrderEvent } from '../mappers/order.mapper';
import { VISIBLE_ORDER_STATUSES } from '../utils/order-state.util';
import { OrderEventPublisher } from './order-event.publisher';

/** Cửa sổ 25 giờ: dư một giờ so với chu kỳ chạy để không sót bản ghi ở ranh giới. */
const REPLAY_WINDOW_MS = 25 * 60 * 60 * 1000;

const SYNC_PAGE_DEFAULT = 200;
const SYNC_PAGE_MAX = 500;
const NUMERIC_ID = /^\d{1,19}$/;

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

  /**
   * Một trang đơn ở đúng dạng sự kiện đơn hàng (cùng bộ dựng toOrderEvent với lúc phát), kèm dòng hàng, để ai-bridge
   * ghi lại toàn bộ đơn sang chatbot mà không phát lại Kafka (lệnh resync-orders). Chỉ các trạng thái khách và nhân viên
   * nhìn thấy; phân trang theo khoá orders.id.
   */
  async getSyncPage(request: OrderSyncPageTcpRequest): Promise<OrderSyncPageTcpResponse> {
    const limit =
      Number.isInteger(request?.limit) && (request.limit as number) > 0
        ? Math.min(request.limit as number, SYNC_PAGE_MAX)
        : SYNC_PAGE_DEFAULT;
    const afterId = request?.afterId && NUMERIC_ID.test(String(request.afterId)) ? String(request.afterId) : null;

    // Hai bước như catalog: lấy khoá của trang trước, rồi mới nạp đơn kèm dòng hàng (LIMIT trên câu JOIN sẽ cắt dòng hàng).
    const ids = await this.repository.find({
      select: { id: true },
      where: { orderStatus: In(VISIBLE_ORDER_STATUSES), ...(afterId ? { id: MoreThan(afterId) } : {}) },
      order: { id: 'ASC' },
      take: limit,
    });
    if (ids.length === 0) return { items: [], nextAfterId: null };

    const orders = await this.repository.find({
      where: { id: In(ids.map((row) => row.id)) },
      relations: { items: true },
      order: { id: 'ASC', items: { id: 'ASC' } },
    });
    return {
      items: orders.map((order) => toOrderEvent(order)),
      nextAfterId: ids.length === limit ? String(ids[ids.length - 1].id) : null,
    };
  }
}
