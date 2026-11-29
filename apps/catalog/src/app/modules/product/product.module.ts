import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { FlashSaleCoreModule } from '../flash-sale/flash-sale-core.module';
import { SettingsModule } from '../settings/settings.module';
import { AdminProductController } from './controllers/admin-product.controller';
import { ProductController } from './controllers/product.controller';
import { Brand } from './entities/brand.entity';
import { Category } from './entities/category.entity';
import { ProductImage } from './entities/product-image.entity';
import { ProductVariant } from './entities/product-variant.entity';
import { Product } from './entities/product.entity';
import { SkinType } from './entities/skin-type.entity';
import { CategoryRepository } from './repositories/category.repository';
import { LookupRepository } from './repositories/lookup.repository';
import { ProductRepository } from './repositories/product.repository';
import { AdminProductService } from './services/admin-product.service';
import { CategoryService } from './services/category.service';
import { ProductCodeService } from './services/product-code.service';
import { ProductEventService } from './services/product-event.service';
import { ProductService } from './services/product.service';

@Module({
  imports: [
    TypeOrmModule.forFeature([Category, Brand, SkinType, Product, ProductImage, ProductVariant]),
    // Ngưỡng "sắp hết hàng", "bán chạy" đọc từ cài đặt (inventory.*).
    SettingsModule,
    // Giá flash gắn vào API công khai và ảnh chụp gửi order (bộ nhớ đệm các dòng flash đang chạy).
    FlashSaleCoreModule,
  ],
  controllers: [ProductController, AdminProductController],
  providers: [
    ProductService,
    AdminProductService,
    CategoryService,
    ProductCodeService,
    ProductEventService,
    ProductRepository,
    CategoryRepository,
    LookupRepository,
  ],
  // Module tồn kho và đánh giá phát product-upserted sau khi đổi số tồn, số đã bán, điểm đánh giá.
  // Module flash sale dựng ProductResponse cho các sản phẩm của đợt (ProductRepository, CategoryService).
  exports: [ProductEventService, ProductRepository, CategoryService, TypeOrmModule],
})
export class ProductModule {}
