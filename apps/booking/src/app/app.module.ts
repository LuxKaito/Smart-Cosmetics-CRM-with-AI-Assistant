import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { ScheduleModule } from '@nestjs/schedule';
import { TypeOrmProvider } from '@common/configuration/type-orm.config';
import { KAFKA_CLIENT } from '@common/constants/enum/kafka.enum';
import { KafkaModule } from '@common/kafka/kafka.module';
import { AppController } from './app.controller';
import { AppointmentModule } from './modules/appointment/appointment.module';
import { IntegrationModule } from './modules/integration/integration.module';
import { CONFIGURATION, ConfigurationType } from '../configuration';

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true, load: [() => CONFIGURATION] }),
    TypeOrmProvider,
    // Tác vụ định kỳ: nhắc lịch hẹn mỗi 15 phút (giờ Việt Nam).
    ScheduleModule.forRoot(),
    // Relay outbox phát `appointment-notification`.
    KafkaModule.register(KAFKA_CLIENT.BOOKING),
    IntegrationModule,
    AppointmentModule,
  ],
  controllers: [AppController],
})
export class AppModule {
  static CONFIGURATION: ConfigurationType = CONFIGURATION;
}
