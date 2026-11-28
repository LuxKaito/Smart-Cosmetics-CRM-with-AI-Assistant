import { Logger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { MicroserviceOptions } from '@nestjs/microservices';
import { GRPC_SERVICES, grpcServerOptions } from '@common/configuration/grpc.config';
import { TCP_SERVICES, tcpServerOptions } from '@common/configuration/tcp.config';
import { AppModule } from './app/app.module';

async function bootstrap() {
  const app = await NestFactory.create(AppModule);
  const config = AppModule.CONFIGURATION;

  // Ứng dụng hybrid: cổng HTTP nội bộ (health check) + cổng TCP nhận lời gọi nghiệp vụ từ BFF và user-access.
  app.connectMicroservice<MicroserviceOptions>(tcpServerOptions(config.TCP_SERV, TCP_SERVICES.AUTHORIZER_SERVICE));
  // Cổng gRPC: Guard của BFF gọi verifyUserToken ở mỗi yêu cầu cần đăng nhập.
  app.connectMicroservice<MicroserviceOptions>(grpcServerOptions(config.GRPC_SERV, GRPC_SERVICES.AUTHORIZER_SERVICE));

  app.setGlobalPrefix(config.GLOBAL_PREFIX);
  app.enableShutdownHooks();

  await app.startAllMicroservices();
  await app.listen(config.APP_CONFIG.PORT);
  Logger.log(`🚀 authorizer: http://localhost:${config.APP_CONFIG.PORT}/${config.GLOBAL_PREFIX}`);
}

bootstrap();
