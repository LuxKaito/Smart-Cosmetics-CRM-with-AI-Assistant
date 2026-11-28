import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { ScheduleModule } from '@nestjs/schedule';
import { TypeOrmProvider } from '@common/configuration/type-orm.config';
import { KAFKA_CLIENT } from '@common/constants/enum/kafka.enum';
import { KafkaModule } from '@common/kafka/kafka.module';
import { UserModule } from './modules/user/user.module';
import { CONFIGURATION, ConfigurationType } from '../configuration';

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true, load: [() => CONFIGURATION] }),
    TypeOrmProvider,
    // Tác vụ phát lại sự kiện hằng đêm (CustomerReplayService).
    ScheduleModule.forRoot(),
    KafkaModule.register(KAFKA_CLIENT.USER_ACCESS),
    UserModule,
  ],
})
export class AppModule {
  static CONFIGURATION: ConfigurationType = CONFIGURATION;
}
