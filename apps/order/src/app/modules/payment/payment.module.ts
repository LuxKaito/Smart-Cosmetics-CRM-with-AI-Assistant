import { Module } from '@nestjs/common';
import { OrderModule } from '../order/order.module';
import { PaymentController } from './controllers/payment.controller';
import { PaymentCoreModule } from './payment-core.module';
import { PaymentExpiryService } from './services/payment-expiry.service';
import { PaymentService } from './services/payment.service';

/** Thanh toán SePay: thông tin chuyển khoản, ghi nhận webhook, đối soát, huỷ đơn quá hạn. */
@Module({
  imports: [PaymentCoreModule, OrderModule],
  controllers: [PaymentController],
  providers: [PaymentService, PaymentExpiryService],
})
export class PaymentModule {}
