import { Logger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { MicroserviceOptions, Transport } from '@nestjs/microservices';
import { hostname } from 'os';
import { KAFKA_TOPIC } from '@common/constants/enum/kafka.enum';
import { AppModule } from './app/app.module';
import { ensureTopics } from './app/kafka/ensure-topics';

/** Các chủ đề mà MailEventsController nghe. */
const MAIL_TOPICS = [
  KAFKA_TOPIC.USER_REGISTERED,
  KAFKA_TOPIC.EMAIL_VERIFICATION_REQUESTED,
  KAFKA_TOPIC.PASSWORD_RESET_REQUESTED,
  KAFKA_TOPIC.ORDER_CREATED,
  KAFKA_TOPIC.ORDER_PAID,
  KAFKA_TOPIC.ORDER_CONFIRMED,
  KAFKA_TOPIC.ORDER_STATUS_CHANGED,
  KAFKA_TOPIC.APPOINTMENT_NOTIFICATION,
];

async function bootstrap() {
  const app = await NestFactory.create(AppModule);
  const config = AppModule.CONFIGURATION;
  const clientId = `mail-${hostname()}`;

  await ensureTopics(config.KAFKA_CONFIG.BROKERS, clientId, MAIL_TOPICS);

  // Ứng dụng hybrid: cổng HTTP nội bộ (health check) + consumer Kafka nhận sự kiện cần gửi thư.
  app.connectMicroservice<MicroserviceOptions>({
    transport: Transport.KAFKA,
    options: {
      // Nest mặc định nối thêm "-server" vào clientId và groupId; để rỗng cho nhóm đúng tên trong KAFKA_GROUP.
      postfixId: '',
      client: { clientId, brokers: config.KAFKA_CONFIG.BROKERS },
      consumer: {
        groupId: config.MAIL_CONFIG.KAFKA_GROUP_ID,
        // Một thư có thể mất gần 30 giây (ba lần thử, mỗi lần chờ SMTP vài giây); phiên phải dài hơn thế,
        // nếu không broker coi consumer đã chết và giao lại thông điệp.
        sessionTimeout: 60000,
        heartbeatInterval: 5000,
      },
      // Nhóm mới bắt đầu từ sự kiện mới: không gửi thư cho sự kiện cũ nằm sẵn trong chủ đề.
      subscribe: { fromBeginning: false },
    },
  });

  app.setGlobalPrefix(config.GLOBAL_PREFIX);

  await app.startAllMicroservices();
  await app.listen(config.APP_CONFIG.PORT);
  Logger.log(`🚀 mail: http://localhost:${config.APP_CONFIG.PORT}/${config.GLOBAL_PREFIX}`);
}

bootstrap();
