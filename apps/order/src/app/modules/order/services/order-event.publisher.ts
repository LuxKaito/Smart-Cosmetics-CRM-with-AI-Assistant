import { Injectable, Logger } from '@nestjs/common';
import { KAFKA_TOPIC } from '@common/constants/enum/kafka.enum';
import { OrderEvent } from '@common/interfaces/queue/events.interface';
import { KafkaService } from '@common/kafka/kafka.service';
import { Order } from '../entities/order.entity';
import { toOrderEvent } from '../mappers/order.mapper';

/**
 * Phát sự kiện đơn hàng lên Kafka. Chỉ gọi SAU KHI transaction ghi dữ liệu đã commit (mục 4.6 của thiết kế).
 * Không chờ kết quả: Kafka chậm hay hỏng không được làm chậm hoặc làm hỏng thao tác của khách và nhân viên;
 * lỗi phát đã được KafkaService ghi log và tác vụ phát lại ban đêm bù.
 */
@Injectable()
export class OrderEventPublisher {
  private readonly logger = new Logger(OrderEventPublisher.name);

  constructor(private readonly kafkaService: KafkaService) {}

  /** @param order đơn đã nạp kèm dòng hàng */
  publish(
    topic: KAFKA_TOPIC,
    order: Order,
    extras: Pick<OrderEvent, 'invoiceFileUrl' | 'reason' | 'payment' | 'paymentReceipt'> = {},
  ): void {
    // Khoá phân vùng là mã đơn: các sự kiện của cùng một đơn giữ đúng thứ tự.
    void this.kafkaService
      .emit<OrderEvent>(topic, toOrderEvent(order, extras), order.orderCode)
      .then((sent) => {
        if (sent) this.logger.log(`Đã phát ${topic} cho đơn ${order.orderCode} (${order.orderStatus})`);
      })
      .catch((error: unknown) =>
        this.logger.error(`Phát ${topic} cho đơn ${order.orderCode} lỗi: ${(error as Error).message}`),
      );
  }
}
