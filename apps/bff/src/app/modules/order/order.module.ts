import { Module } from '@nestjs/common';
import { OrderClientModule } from './client/order-client.module';
import { OrderController } from './controllers/order.controller';

@Module({
  imports: [OrderClientModule],
  controllers: [OrderController],
})
export class OrderModule {}
