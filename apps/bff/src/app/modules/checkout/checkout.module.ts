import { Module } from '@nestjs/common';
import { OrderClientModule } from '../order/client/order-client.module';
import { CheckoutController } from './controllers/checkout.controller';

@Module({
  imports: [OrderClientModule],
  controllers: [CheckoutController],
})
export class CheckoutModule {}
