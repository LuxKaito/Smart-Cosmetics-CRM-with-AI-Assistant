import { Module } from '@nestjs/common';
import { OrderClientModule } from '../order/client/order-client.module';
import { StaffOrderController } from './controllers/staff-order.controller';

@Module({
  imports: [OrderClientModule],
  controllers: [StaffOrderController],
})
export class StaffOrderModule {}
