import { Logger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { MicroserviceOptions } from '@nestjs/microservices';
import { TCP_SERVICES, tcpServerOptions } from '@common/configuration/tcp.config';
import { AppModule } from './app/app.module';
import { kafkaConsumerOptions, startKafkaConsumer } from './app/kafka/kafka-consumer';

async function bootstrap() {
  const app = await NestFactory.create(AppModule);
  const config = AppModule.CONFIGURATION;

  // Ứng dụng hybrid (docs.nestjs.com/faq/hybrid-application): cổng HTTP nội bộ (health check), cổng TCP nhận lời gọi
  // từ BFF và các dịch vụ khác, và một consumer Kafka nghe sự kiện đơn hàng.
  const tcpServer = app.connectMicroservice<MicroserviceOptions>(
    tcpServerOptions(config.TCP_SERV, TCP_SERVICES.CATALOG_SERVICE),
  );
  const kafkaConsumer = app.connectMicroservice<MicroserviceOptions>(kafkaConsumerOptions(config.KAFKA_CONFIG.BROKERS));

  app.setGlobalPrefix(config.GLOBAL_PREFIX);

  // Không dùng app.startAllMicroservices(): lệnh đó chờ MỌI microservice, nên Kafka chưa sẵn sàng sẽ chặn luôn cổng TCP.
  // Mở TCP và HTTP trước; consumer Kafka tự kết nối ở chế độ nền và thử lại cho tới khi được.
  await tcpServer.listen();
  await app.listen(config.APP_CONFIG.PORT);
  Logger.log(`🚀 catalog: http://localhost:${config.APP_CONFIG.PORT}/${config.GLOBAL_PREFIX}`);

  void startKafkaConsumer(kafkaConsumer, config.KAFKA_CONFIG.BROKERS);
}

bootstrap();
