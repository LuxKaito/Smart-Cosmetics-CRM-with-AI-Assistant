import { Module } from '@nestjs/common';
import { RedisProvider } from '@common/configuration/redis.config';
import { MailEventsController } from './controllers/mail-events.controller';
import { MailDedupService } from './services/mail-dedup.service';
import { MailEventsService } from './services/mail-events.service';
import { MailSenderService } from './services/mail-sender.service';
import { MailTemplateService } from './services/mail-template.service';

@Module({
  // RedisProvider: bộ đệm Redis dùng chung (biến REDIS_*), ở đây chỉ để nhớ các thư đã gửi.
  imports: [RedisProvider],
  controllers: [MailEventsController],
  providers: [MailEventsService, MailSenderService, MailTemplateService, MailDedupService],
})
export class MailModule {}
