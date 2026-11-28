import { Module } from '@nestjs/common';
import { OrderClientModule } from '../order/client/order-client.module';
import { CartController } from './controllers/cart.controller';

@Module({
  imports: [OrderClientModule],
  controllers: [CartController],
})
export class CartModule {}
