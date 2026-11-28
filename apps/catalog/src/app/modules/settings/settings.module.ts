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
})
export class SettingsModule {}
