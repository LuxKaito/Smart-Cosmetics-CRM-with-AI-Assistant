import { Logger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { MicroserviceOptions } from '@nestjs/microservices';
import { TCP_SERVICES, tcpServerOptions } from '@common/configuration/tcp.config';
import { AppModule } from './app/app.module';

async function bootstrap() {
  const app = await NestFactory.create(AppModule);
  const config = AppModule.CONFIGURATION;

  // Ứng dụng hybrid: cổng HTTP nội bộ (health check) + cổng TCP nhận lời gọi từ BFF và các dịch vụ khác.
  app.connectMicroservice<MicroserviceOptions>(tcpServerOptions(config.TCP_SERV, TCP_SERVICES.PDF_GENERATOR_SERVICE));

  app.setGlobalPrefix(config.GLOBAL_PREFIX);

  // Đóng trình duyệt in PDF dùng chung khi container dừng (SIGTERM), không để tiến trình Chromium treo.
  app.enableShutdownHooks();
  await app.startAllMicroservices();
  await app.listen(config.APP_CONFIG.PORT);
  Logger.log(`🚀 pdf-generator: http://localhost:${config.APP_CONFIG.PORT}/${config.GLOBAL_PREFIX}`);
}

bootstrap();
