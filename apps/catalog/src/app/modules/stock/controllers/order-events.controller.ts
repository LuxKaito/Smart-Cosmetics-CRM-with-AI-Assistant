import { Controller, Logger } from '@nestjs/common';
import { EventPattern, KafkaRetriableException, Payload, Transport } from '@nestjs/microservices';
import { KAFKA_TOPIC } from '@common/constants/enum/kafka.enum';
import { StockService } from '../services/stock.service';
import { parseOrderStatusEvent, stockActionFor } from '../utils/order-event.util';

/**
 * Nghe `order-status-changed` (nhóm consumer `catalog`, mục 4.6 của tài liệu thiết kế): đơn ĐÃ GIAO thì chốt phần
 * giữ hàng thành đã bán, đơn bị HUỶ thì trả hàng về kho.
 *
 * Xử lý lặp lại được: chốt và trả chỉ tác động lên bản ghi đang RESERVED, nên Kafka giao lại cùng một sự kiện (hoặc
 * order vừa gọi TCP vừa phát sự kiện) cũng không làm sai số tồn. Controller riêng, không gắn TcpLoggingInterceptor
 * vì interceptor đó đọc khuôn `{ data, processId }` của lời gọi TCP.
 */
@Controller()
export class OrderEventsController {
  private readonly logger = new Logger(OrderEventsController.name);

  constructor(private readonly stockService: StockService) {}

  // Khai rõ Transport.KAFKA để handler này không bị gắn vào server TCP của ứng dụng hybrid.
  @EventPattern(KAFKA_TOPIC.ORDER_STATUS_CHANGED, Transport.KAFKA)
  async onOrderStatusChanged(@Payload() payload: unknown): Promise<void> {
    const event = parseOrderStatusEvent(payload);
    if (!event) {
      this.logger.warn(`Bỏ qua sự kiện ${KAFKA_TOPIC.ORDER_STATUS_CHANGED} không đọc được.`);
      return;
    }

    const action = stockActionFor(event.status);
    if (!action) return;

    try {
      const result =
        action === 'COMMIT'
          ? await this.stockService.commit({ orderCode: event.orderCode })
          : await this.stockService.release({ orderCode: event.orderCode });
      this.logger.log(
        `Đơn ${event.orderCode} -> ${event.status}: ${action === 'COMMIT' ? 'chốt' : 'trả'} ${result.affected} dòng giữ hàng.`,
      );
    } catch (error) {
      // Lỗi ở đây là lỗi tạm thời (database, kết nối): báo cho Kafka giao lại sự kiện thay vì đánh dấu đã xử lý,
      // nếu không hàng của đơn sẽ bị giữ mãi.
      const reason = (error as Error)?.message ?? String(error);
      this.logger.error(`Chưa xử lý được đơn ${event.orderCode} (${event.status}), sẽ nhận lại: ${reason}`);
      throw new KafkaRetriableException(reason);
    }
  }
}
