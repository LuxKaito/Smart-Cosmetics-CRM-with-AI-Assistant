import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { ScheduleModule } from '@nestjs/schedule';
import { SyncModule } from './modules/sync/sync.module';
import { CONFIGURATION, ConfigurationType } from '../configuration';

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true, load: [() => CONFIGURATION] }),
    // Chạy bù khách hàng ban đêm (StoreReplayService).
    ScheduleModule.forRoot(),
    SyncModule,
  ],
})
export class AppModule {
  static CONFIGURATION: ConfigurationType = CONFIGURATION;
}
