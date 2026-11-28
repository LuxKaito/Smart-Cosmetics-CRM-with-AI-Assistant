import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { TypeOrmModule } from '@nestjs/typeorm';
import { SettingsController } from './controllers/settings.controller';
import { ShopSettings } from './entities/shop-settings.entity';
import { SettingsService } from './services/settings.service';
import { catalogSettingsConfig } from './settings.config';

@Module({
  imports: [TypeOrmModule.forFeature([ShopSettings]), ConfigModule.forFeature(catalogSettingsConfig)],
  controllers: [SettingsController],
  providers: [SettingsService],
  // Module sản phẩm đọc ngưỡng tồn kho ("sắp hết hàng", "bán chạy") từ cài đặt.
  exports: [SettingsService],
})
export class SettingsModule {}
