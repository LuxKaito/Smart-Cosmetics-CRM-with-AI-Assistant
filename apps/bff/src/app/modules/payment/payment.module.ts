import { Module } from '@nestjs/common';
import { OrderClientModule } from '../order/client/order-client.module';
import { PaymentController } from './controllers/payment.controller';

@Module({
  imports: [OrderClientModule],
  controllers: [PaymentController],
})
export class PaymentModule {}
