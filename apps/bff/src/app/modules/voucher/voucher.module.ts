import { Module } from '@nestjs/common';
import { OrderClientModule } from '../order/client/order-client.module';
import { VoucherController } from './controllers/voucher.controller';

@Module({
  imports: [OrderClientModule],
  controllers: [VoucherController],
})
export class VoucherModule {}
