import { Module } from '@nestjs/common';
import { ProductModule } from '../product/product.module';
import { AdminFlashSaleController } from './controllers/admin-flash-sale.controller';
import { FlashSaleController } from './controllers/flash-sale.controller';
import { FlashSaleCoreModule } from './flash-sale-core.module';
import { FlashSaleService } from './services/flash-sale.service';

/** API flash sale: đợt hiện tại cho trang chủ và quản trị đợt. Bảng và bộ nhớ đệm ở FlashSaleCoreModule. */
@Module({
  imports: [FlashSaleCoreModule, ProductModule],
  controllers: [FlashSaleController, AdminFlashSaleController],
  providers: [FlashSaleService],
})
export class FlashSaleModule {}
