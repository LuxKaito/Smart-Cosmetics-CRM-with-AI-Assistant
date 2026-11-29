import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { ClientsModule } from '@nestjs/microservices';
import { redisConfig, RedisProvider } from '@common/configuration/redis.config';
import { TCP_SERVICES, TcpProvider } from '@common/configuration/tcp.config';
import { MailEventsController } from './controllers/mail-events.controller';
import { MailDedupService } from './services/mail-dedup.service';
import { MailEventsService } from './services/mail-events.service';
import { MailRetryScheduler } from './services/mail-retry.scheduler';
import { MailRetryStore } from './services/mail-retry.store';
import { MailSenderService } from './services/mail-sender.service';
import { MailTemplateService } from './services/mail-template.service';
import { RedisMailRetryStore } from './services/redis-mail-retry.store';
import { ShopSettingsClient } from './services/shop-settings.client';

@Module({
  imports: [
    // RedisProvider: bộ đệm Redis dùng chung (biến REDIS_*), ở đây chỉ để nhớ các thư đã gửi.
    RedisProvider,
    // redisConfig: địa chỉ Redis cho hàng đợi gửi lại thư (RedisMailRetryStore, kết nối riêng).
    ConfigModule.forFeature(redisConfig),
    // catalog: nguồn cài đặt cửa hàng (người gửi, chân thư, link bản đồ).
    ClientsModule.registerAsync([TcpProvider(TCP_SERVICES.CATALOG_SERVICE)]),
  ],
  controllers: [MailEventsController],
  providers: [
    MailEventsService,
    MailSenderService,
    MailTemplateService,
    MailDedupService,
    ShopSettingsClient,
    // Thư gửi hỏng sau các lần thử ngay được lưu ở Redis và gửi lại với khoảng chờ tăng dần.
    { provide: MailRetryStore, useClass: RedisMailRetryStore },
    MailRetryScheduler,
  ],
})
export class MailModule {}
