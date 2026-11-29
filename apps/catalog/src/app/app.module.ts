import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { TypeOrmProvider } from '@common/configuration/type-orm.config';
import { KAFKA_CLIENT } from '@common/constants/enum/kafka.enum';
import { KafkaModule } from '@common/kafka/kafka.module';
import { ContentModule } from './modules/content/content.module';
import { FlashSaleModule } from './modules/flash-sale/flash-sale.module';
import { ProductModule } from './modules/product/product.module';
import { ReviewModule } from './modules/review/review.module';
import { SettingsModule } from './modules/settings/settings.module';
import { StockModule } from './modules/stock/stock.module';
import { CONFIGURATION, ConfigurationType } from '../configuration';

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true, load: [() => CONFIGURATION] }),
    TypeOrmProvider,
    // Client Kafka chỉ để phát sự kiện; phần nghe sự kiện được nối trong main.ts.
    KafkaModule.register(KAFKA_CLIENT.CATALOG),
    ProductModule,
    StockModule,
    ReviewModule,
    ContentModule,
    SettingsModule,
    FlashSaleModule,
  ],
})
export class AppModule {
  static CONFIGURATION: ConfigurationType = CONFIGURATION;
}
