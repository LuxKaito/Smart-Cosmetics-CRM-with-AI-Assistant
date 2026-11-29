import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { FlashSaleItem } from './entities/flash-sale-item.entity';
import { FlashSale } from './entities/flash-sale.entity';
import { FlashSaleRepository } from './repositories/flash-sale.repository';
import { FlashSaleCacheService } from './services/flash-sale-cache.service';

/**
 * Bảng và bộ nhớ đệm flash sale, KHÔNG import ProductModule: module sản phẩm (gắn giá flash) và module tồn kho (trừ suất)
 * cần phần này, còn API flash sale (FlashSaleModule) lại cần module sản phẩm. Tách ra để không có vòng import.
 */
@Module({
  imports: [TypeOrmModule.forFeature([FlashSale, FlashSaleItem])],
  providers: [FlashSaleRepository, FlashSaleCacheService],
  exports: [FlashSaleRepository, FlashSaleCacheService, TypeOrmModule],
})
export class FlashSaleCoreModule {}
