import { Injectable, OnModuleInit } from '@nestjs/common';
import { KAFKA_TOPIC } from '@common/constants/enum/kafka.enum';
import { SagaOrchestrator } from '@common/saga-orchestration/saga-orchestrator';
import { SagaRecoveryService } from '../../saga/services/saga-recovery.service';
import { Order } from '../entities/order.entity';
import { OrderRepository } from '../repositories/order.repository';
import { CancelRequest, OrderCancelSaga } from '../sagas/order-cancel.saga';
import { OrderEventPublisher } from './order-event.publisher';

/** Huỷ đơn bằng saga ORDER_CANCEL; dùng chung cho khách tự huỷ, nhân viên từ chối hoặc huỷ, và hết hạn thanh toán. */
@Injectable()
export class OrderCancelService implements OnModuleInit {
  constructor(
    private readonly orchestrator: SagaOrchestrator,
    private readonly saga: OrderCancelSaga,
    private readonly sagaRecovery: SagaRecoveryService,
    private readonly orderRepository: OrderRepository,
    private readonly eventPublisher: OrderEventPublisher,
  ) {}

  onModuleInit(): void {
    this.sagaRecovery.register(this.saga.definition());
  }

  /**
   * @returns đơn sau khi huỷ. Đơn đã huỷ ngay khi bước 1 commit; nếu catalog chưa trả lời, việc trả tồn kho
   *   được tác vụ khôi phục gọi lại, người dùng không phải chờ.
   * @throws lỗi nghiệp vụ của bước 1 (không tìm thấy đơn, không huỷ được ở trạng thái hiện tại)
   */
  async cancel(request: CancelRequest, processId?: string): Promise<Order> {
    const result = await this.orchestrator.execute(this.saga.definition(request), {
      processId,
      orderCode: request.orderCode,
    });

    const order = (await this.orderRepository.findById(result.context.orderId as string)) as Order;
    // Phát sau khi transaction của bước 1 đã commit. Catalog không dựa vào sự kiện này để trả kho (đã có bước 2).
    this.eventPublisher.publish(KAFKA_TOPIC.ORDER_STATUS_CHANGED, order, { reason: request.reason });
    return order;
  }
}
