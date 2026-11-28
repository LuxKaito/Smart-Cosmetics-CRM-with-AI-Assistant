import { Logger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { MicroserviceOptions } from '@nestjs/microservices';
import { TCP_SERVICES, tcpServerOptions } from '@common/configuration/tcp.config';
import { AppModule } from './app/app.module';

async function bootstrap() {
  const app = await NestFactory.create(AppModule);
  const config = AppModule.CONFIGURATION;

  // Ứng dụng hybrid: cổng HTTP nội bộ (health check) + cổng TCP nhận lời gọi từ BFF.
  app.connectMicroservice<MicroserviceOptions>(tcpServerOptions(config.TCP_SERV, TCP_SERVICES.BOOKING_SERVICE));

  app.setGlobalPrefix(config.GLOBAL_PREFIX);
  // Relay outbox chờ lượt đang chạy commit / rollback trước khi đóng kết nối database (onModuleDestroy).
  app.enableShutdownHooks();

  await app.startAllMicroservices();
  await app.listen(config.APP_CONFIG.PORT);
  Logger.log(`🚀 booking: http://localhost:${config.APP_CONFIG.PORT}/${config.GLOBAL_PREFIX}`);
}

bootstrap();
