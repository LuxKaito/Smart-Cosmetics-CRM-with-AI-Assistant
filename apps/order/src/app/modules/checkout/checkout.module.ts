import { Module } from '@nestjs/common';
import { CartModule } from '../cart/cart.module';
import { VoucherModule } from '../voucher/voucher.module';
import { CheckoutController } from './controllers/checkout.controller';
import { CheckoutService } from './services/checkout.service';

@Module({
  imports: [CartModule, VoucherModule],
  controllers: [CheckoutController],
  providers: [CheckoutService],
  exports: [CheckoutService],
})
export class CheckoutModule {}
