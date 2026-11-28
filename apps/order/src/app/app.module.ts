import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { ScheduleModule } from '@nestjs/schedule';
import { TypeOrmProvider } from '@common/configuration/type-orm.config';
import { KAFKA_CLIENT } from '@common/constants/enum/kafka.enum';
import { KafkaModule } from '@common/kafka/kafka.module';
import { AppController } from './app.controller';
import { AppService } from './app.service';
import { CartModule } from './modules/cart/cart.module';
import { CheckoutModule } from './modules/checkout/checkout.module';
import { IntegrationModule } from './modules/integration/integration.module';
import { OrderModule } from './modules/order/order.module';
import { PaymentModule } from './modules/payment/payment.module';
import { SagaModule } from './modules/saga/saga.module';
import { StatisticsModule } from './modules/statistics/statistics.module';
import { VoucherModule } from './modules/voucher/voucher.module';
import { CONFIGURATION, ConfigurationType } from '../configuration';

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true, load: [() => CONFIGURATION] }),
    TypeOrmProvider,
    // Tác vụ định kỳ: khôi phục saga dang dở, huỷ đơn quá hạn thanh toán, phát lại sự kiện.
    ScheduleModule.forRoot(),
    KafkaModule.register(KAFKA_CLIENT.ORDER),
    IntegrationModule,
    SagaModule,
    CartModule,
    VoucherModule,
    CheckoutModule,
    OrderModule,
    PaymentModule,
    StatisticsModule,
  ],
  controllers: [AppController],
  providers: [AppService],
})
export class AppModule {
  static CONFIGURATION: ConfigurationType = CONFIGURATION;
}
