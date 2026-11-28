import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { CartModule } from '../cart/cart.module';
import { CheckoutModule } from '../checkout/checkout.module';
import { PaymentCoreModule } from '../payment/payment-core.module';
import { VoucherModule } from '../voucher/voucher.module';
import { OrderController } from './controllers/order.controller';
import { StaffOrderController } from './controllers/staff-order.controller';
import { OrderItem } from './entities/order-item.entity';
import { OrderStatusHistory } from './entities/order-status-history.entity';
import { Order } from './entities/order.entity';
import { OrderRepository } from './repositories/order.repository';
import { OrderCancelSaga } from './sagas/order-cancel.saga';
import { OrderConfirmSaga } from './sagas/order-confirm.saga';
import { OrderPlaceSaga } from './sagas/order-place.saga';
import { OrderCancelService } from './services/order-cancel.service';
import { OrderCodeService } from './services/order-code.service';
import { OrderEventPublisher } from './services/order-event.publisher';
import { OrderEventReplayService } from './services/order-event-replay.service';
import { OrderService } from './services/order.service';
import { StaffOrderService } from './services/staff-order.service';

@Module({
  imports: [
    TypeOrmModule.forFeature([Order, OrderItem, OrderStatusHistory]),
    CartModule,
    VoucherModule,
    CheckoutModule,
    PaymentCoreModule,
  ],
  controllers: [OrderController, StaffOrderController],
  providers: [
    OrderRepository,
    OrderCodeService,
    OrderEventPublisher,
    OrderPlaceSaga,
    OrderCancelSaga,
    OrderConfirmSaga,
    OrderCancelService,
    OrderService,
    StaffOrderService,
    OrderEventReplayService,
  ],
  exports: [OrderRepository, OrderCancelService, OrderEventPublisher, PaymentCoreModule],
})
export class OrderModule {}
