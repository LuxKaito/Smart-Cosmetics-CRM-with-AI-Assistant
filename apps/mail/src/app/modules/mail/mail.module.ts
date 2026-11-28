import { Module } from '@nestjs/common';
import { ClientsModule } from '@nestjs/microservices';
import { RedisProvider } from '@common/configuration/redis.config';
import { TCP_SERVICES, TcpProvider } from '@common/configuration/tcp.config';
import { MailEventsController } from './controllers/mail-events.controller';
import { MailDedupService } from './services/mail-dedup.service';
import { MailEventsService } from './services/mail-events.service';
import { MailSenderService } from './services/mail-sender.service';
import { MailTemplateService } from './services/mail-template.service';
import { ShopSettingsClient } from './services/shop-settings.client';

@Module({
  imports: [
    // RedisProvider: bộ đệm Redis dùng chung (biến REDIS_*), ở đây chỉ để nhớ các thư đã gửi.
    RedisProvider,
    // catalog: nguồn cài đặt cửa hàng (người gửi, chân thư, link bản đồ).
    ClientsModule.registerAsync([TcpProvider(TCP_SERVICES.CATALOG_SERVICE)]),
  ],
  controllers: [MailEventsController],
  providers: [MailEventsService, MailSenderService, MailTemplateService, MailDedupService, ShopSettingsClient],
})
export class MailModule {}
