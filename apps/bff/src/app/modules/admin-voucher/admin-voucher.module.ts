import { Module } from '@nestjs/common';
import { OrderClientModule } from '../order/client/order-client.module';
import { AdminVoucherController } from './controllers/admin-voucher.controller';

@Module({
  imports: [OrderClientModule],
  controllers: [AdminVoucherController],
})
export class AdminVoucherModule {}
