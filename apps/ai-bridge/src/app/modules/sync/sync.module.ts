import { Module } from '@nestjs/common';
import { ClientsModule } from '@nestjs/microservices';
import { TCP_SERVICES, TcpProvider } from '@common/configuration/tcp.config';
import { BridgeKafkaService } from '../../kafka/bridge-kafka.service';
import { SyncEventsController } from './controllers/sync-events.controller';
import { ChatbotRepository } from './repositories/chatbot.repository';
import { AppointmentOutboxPoller } from './services/appointment-outbox.poller';
import { ChatbotSyncService } from './services/chatbot-sync.service';
import { CustomerReplayScheduler } from './services/customer-replay.scheduler';
import { DeadLetterReplayService } from './services/dead-letter-replay.service';
import { EventDeliveryService } from './services/event-delivery.service';
import { KgRefreshService } from './services/kg-refresh.service';
import { LoyaltyTiersGateway } from './services/loyalty-tiers.gateway';
import { RetryConsumerService } from './services/retry-consumer.service';
import { RetryProcessorService } from './services/retry-processor.service';
import { StoreGateway } from './services/store.gateway';
import { StoreReplayService } from './services/store-replay.service';

@Module({
  imports: [
    // Nguồn gốc dữ liệu: user-access (khách), catalog (sản phẩm, hạng thành viên trong cài đặt), authorizer (token dịch vụ
    // để gọi chatbot).
    ClientsModule.registerAsync([
      TcpProvider(TCP_SERVICES.USER_ACCESS_SERVICE),
      TcpProvider(TCP_SERVICES.CATALOG_SERVICE),
      TcpProvider(TCP_SERVICES.AUTHORIZER_SERVICE),
    ]),
  ],
  controllers: [SyncEventsController],
  providers: [
    BridgeKafkaService,
    ChatbotRepository,
    ChatbotSyncService,
    EventDeliveryService,
    RetryProcessorService,
    RetryConsumerService,
    KgRefreshService,
    StoreGateway,
    LoyaltyTiersGateway,
    StoreReplayService,
    CustomerReplayScheduler,
    DeadLetterReplayService,
    // TODO(B4): gỡ AppointmentOutboxPoller (và quyền đọc notification_outbox của chatbot) khi Task B4 xong. Tới lúc đó
    // chatbot vẫn tự ghi lịch hẹn và outbox thư của nó; gỡ sớm thì thư của các lịch đặt qua chatbot không được gửi.
    AppointmentOutboxPoller,
  ],
  exports: [
    RetryConsumerService,
    KgRefreshService,
    StoreReplayService,
    DeadLetterReplayService,
    AppointmentOutboxPoller,
  ],
})
export class SyncModule {}
