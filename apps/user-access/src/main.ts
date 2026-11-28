import { Logger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { MicroserviceOptions } from '@nestjs/microservices';
import { GRPC_SERVICES, grpcServerOptions } from '@common/configuration/grpc.config';
import { TCP_SERVICES, tcpServerOptions } from '@common/configuration/tcp.config';
import { AppModule } from './app/app.module';

async function bootstrap() {
  const app = await NestFactory.create(AppModule);
  const config = AppModule.CONFIGURATION;

  // Ứng dụng hybrid: cổng HTTP nội bộ (health check) + cổng TCP nhận lời gọi từ BFF và các dịch vụ khác.
  app.connectMicroservice<MicroserviceOptions>(tcpServerOptions(config.TCP_SERV, TCP_SERVICES.USER_ACCESS_SERVICE));
  // Cổng gRPC: authorizer gọi getByKeycloakId khi xác minh token.
  app.connectMicroservice<MicroserviceOptions>(grpcServerOptions(config.GRPC_SERV, GRPC_SERVICES.USER_ACCESS_SERVICE));

  app.setGlobalPrefix(config.GLOBAL_PREFIX);
  app.enableShutdownHooks();

  await app.startAllMicroservices();
  await app.listen(config.APP_CONFIG.PORT);
  Logger.log(`🚀 user-access: http://localhost:${config.APP_CONFIG.PORT}/${config.GLOBAL_PREFIX}`);
}

bootstrap();
