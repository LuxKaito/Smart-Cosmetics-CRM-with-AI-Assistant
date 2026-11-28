import { Module } from '@nestjs/common';
import { OrderClientModule } from '../order/client/order-client.module';
import { AdminPaymentController } from './controllers/admin-payment.controller';

@Module({
  imports: [OrderClientModule],
  controllers: [AdminPaymentController],
})
export class AdminPaymentModule {}
