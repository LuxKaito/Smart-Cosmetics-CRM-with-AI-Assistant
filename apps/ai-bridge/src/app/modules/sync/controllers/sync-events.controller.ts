import { Controller } from '@nestjs/common';
import { Ctx, EventPattern, KafkaContext, Payload } from '@nestjs/microservices';
import { KAFKA_TOPIC } from '@common/constants/enum/kafka.enum';
import { EventDeliveryService } from '../services/event-delivery.service';

/**
 * Các sự kiện Kafka mà ai-bridge nghe (mục 4.6 và 6.13 của tài liệu thiết kế).
 * Ngoài order-created và order-status-changed nêu trong thiết kế, dịch vụ nghe thêm order-paid và order-confirmed:
 * chúng mang cùng dạng OrderEvent, và nhờ vậy trạng thái "Chờ xác nhận", "Đã xác nhận" tới được chatbot
 * kể cả khi bên phát chỉ phát một trong hai sự kiện cho lần đổi trạng thái đó.
 * Nội dung nhận dạng `unknown`: sự kiện có thể không đọc được (JSON hỏng); EventDeliveryService kiểm tra rồi mới ghi.
 */
@Controller()
export class SyncEventsController {
  constructor(private readonly delivery: EventDeliveryService) {}

  @EventPattern(KAFKA_TOPIC.USER_REGISTERED)
  onUserRegistered(@Payload() event: unknown, @Ctx() context: KafkaContext): Promise<void> {
    return this.deliver(KAFKA_TOPIC.USER_REGISTERED, event, context);
  }

  @EventPattern(KAFKA_TOPIC.CUSTOMER_UPDATED)
  onCustomerUpdated(@Payload() event: unknown, @Ctx() context: KafkaContext): Promise<void> {
    return this.deliver(KAFKA_TOPIC.CUSTOMER_UPDATED, event, context);
  }

  @EventPattern(KAFKA_TOPIC.PRODUCT_UPSERTED)
  onProductUpserted(@Payload() event: unknown, @Ctx() context: KafkaContext): Promise<void> {
    return this.deliver(KAFKA_TOPIC.PRODUCT_UPSERTED, event, context);
  }

  @EventPattern(KAFKA_TOPIC.ORDER_CREATED)
  onOrderCreated(@Payload() event: unknown, @Ctx() context: KafkaContext): Promise<void> {
    return this.deliver(KAFKA_TOPIC.ORDER_CREATED, event, context);
  }

  @EventPattern(KAFKA_TOPIC.ORDER_PAID)
  onOrderPaid(@Payload() event: unknown, @Ctx() context: KafkaContext): Promise<void> {
    return this.deliver(KAFKA_TOPIC.ORDER_PAID, event, context);
  }

  @EventPattern(KAFKA_TOPIC.ORDER_CONFIRMED)
  onOrderConfirmed(@Payload() event: unknown, @Ctx() context: KafkaContext): Promise<void> {
    return this.deliver(KAFKA_TOPIC.ORDER_CONFIRMED, event, context);
  }

  @EventPattern(KAFKA_TOPIC.ORDER_STATUS_CHANGED)
  onOrderStatusChanged(@Payload() event: unknown, @Ctx() context: KafkaContext): Promise<void> {
    return this.deliver(KAFKA_TOPIC.ORDER_STATUS_CHANGED, event, context);
  }

  private deliver(topic: KAFKA_TOPIC, event: unknown, context: KafkaContext): Promise<void> {
    const key = context.getMessage()?.key;
    return this.delivery.deliver(topic, event, key === null || key === undefined ? null : key.toString(), {
      heartbeat: context.getHeartbeat(),
    });
  }
}
