import { INestApplicationContext, Logger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { MicroserviceOptions, Transport } from '@nestjs/microservices';
import { hostname } from 'os';
import { KAFKA_TOPIC } from '@common/constants/enum/kafka.enum';
import { AppModule } from './app/app.module';
import { ensureTopics, TopicSpec } from './app/kafka/ensure-topics';
import { retryPartitionsOf } from './app/kafka/bridge-kafka.service';
import { AppointmentOutboxPoller } from './app/modules/sync/services/appointment-outbox.poller';
import { SYNC_TOPICS } from './app/modules/sync/services/chatbot-sync.service';
import { DeadLetterReplayService } from './app/modules/sync/services/dead-letter-replay.service';
import { KgRefreshService } from './app/modules/sync/services/kg-refresh.service';
import { RetryConsumerService } from './app/modules/sync/services/retry-consumer.service';
import { StoreReplayService } from './app/modules/sync/services/store-replay.service';

/**
 * Các chủ đề ai-bridge cần: chủ đề SyncEventsController nghe, hàng thử lại (một phân vùng mỗi mức chờ), hàng chết, và
 * chủ đề thư lịch hẹn mà AppointmentOutboxPoller phát (producer không tự tạo chủ đề nên phải có sẵn).
 */
const bridgeTopics = (): TopicSpec[] => [
  ...SYNC_TOPICS,
  {
    topic: KAFKA_TOPIC.AI_BRIDGE_RETRY,
    numPartitions: retryPartitionsOf(AppModule.CONFIGURATION.BRIDGE_CONFIG.RETRY_DELAYS_MS),
  },
  KAFKA_TOPIC.AI_BRIDGE_DEAD,
  KAFKA_TOPIC.APPOINTMENT_NOTIFICATION,
];

async function bootstrap() {
  const app = await NestFactory.create(AppModule);
  const config = AppModule.CONFIGURATION;
  const clientId = `ai-bridge-${hostname()}`;

  await ensureTopics(config.KAFKA_CONFIG.BROKERS, clientId, bridgeTopics());

  // Ứng dụng hybrid: cổng HTTP nội bộ (health check) + consumer Kafka nhận sự kiện cần ghi sang chatbot.
  app.connectMicroservice<MicroserviceOptions>({
    transport: Transport.KAFKA,
    options: {
      // Nest mặc định nối thêm "-server" vào clientId và groupId; để rỗng cho nhóm đúng tên trong KAFKA_GROUP.
      postfixId: '',
      client: { clientId, brokers: config.KAFKA_CONFIG.BROKERS },
      consumer: {
        groupId: config.BRIDGE_CONFIG.KAFKA_GROUP_ID,
        // kafkajs mặc định 30 giây. Hàm xử lý giữ một sự kiện tối đa INLINE_RETRY_BUDGET_MS (15 giây) rồi chuyển nó
        // sang ai-bridge.retry; 60 giây để dư cho một lần ghi đơn hàng nhiều câu lệnh chạy chậm.
        sessionTimeout: 60000,
        heartbeatInterval: 5000,
      },
      subscribe: { fromBeginning: config.BRIDGE_CONFIG.FROM_BEGINNING },
    },
  });

  app.setGlobalPrefix(config.GLOBAL_PREFIX);
  app.enableShutdownHooks();

  await app.startAllMicroservices();
  // Consumer hàng thử lại (kafkajs, nhóm riêng), việc gửi cập nhật đồ thị định kỳ và việc đọc outbox thư lịch hẹn
  // chỉ chạy ở chế độ dịch vụ.
  await app.get(RetryConsumerService).start();
  app.get(KgRefreshService).start();
  app.get(AppointmentOutboxPoller).start();
  await app.listen(config.APP_CONFIG.PORT);
  Logger.log(`🚀 ai-bridge: http://localhost:${config.APP_CONFIG.PORT}/${config.GLOBAL_PREFIX}`);
}

/**
 * Lệnh chạy một lần: `node main.js <lệnh>` (target Nx replay-customers, resync-products, replay-dead).
 * Chỉ dựng ngữ cảnh ứng dụng: không mở cổng HTTP, không tham gia nhóm consumer `ai-bridge` hay `ai-bridge-retry`,
 * nên chạy được song song với dịch vụ đang chạy mà không làm nhóm của nó chia lại phân vùng.
 */
const TASKS: Record<string, (app: INestApplicationContext) => Promise<unknown>> = {
  'replay-customers': (app) => app.get(StoreReplayService).replayCustomers(),
  'resync-products': (app) => app.get(StoreReplayService).resyncProducts(),
  'replay-dead': async (app) => {
    await ensureTopics(AppModule.CONFIGURATION.KAFKA_CONFIG.BROKERS, `ai-bridge-task-${hostname()}`, bridgeTopics());
    return app.get(DeadLetterReplayService).replay();
  },
};

async function runTask(name: string) {
  const task = TASKS[name];
  if (!task) {
    Logger.error(`Lệnh không có: ${name}. Các lệnh: ${Object.keys(TASKS).join(', ')}`);
    process.exit(2);
  }
  const app = await NestFactory.createApplicationContext(AppModule, { logger: ['error', 'warn', 'log'] });
  let code = 0;
  try {
    const result = await task(app);
    Logger.log(`${name} xong: ${JSON.stringify(result)}`, 'Task');
  } catch (error) {
    Logger.error(`${name} thất bại: ${(error as Error).message}`, (error as Error).stack, 'Task');
    code = 1;
  } finally {
    await app.close();
  }
  process.exit(code);
}

const taskName = process.argv[2];
if (taskName) {
  runTask(taskName);
} else {
  bootstrap();
}
