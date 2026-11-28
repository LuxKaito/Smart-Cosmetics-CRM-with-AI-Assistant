import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { ClientsModule } from '@nestjs/microservices';
import { TCP_SERVICES, TcpProvider } from '@common/configuration/tcp.config';
import { bffOrderConfig } from './bff-order.config';
import { OrderClient } from './order.client';

/** Client tới dịch vụ order và cấu hình đi kèm; mọi module BFF của nhóm order import module này. */
@Module({
  imports: [
    ConfigModule.forFeature(bffOrderConfig),
    ClientsModule.registerAsync([TcpProvider(TCP_SERVICES.ORDER_SERVICE)]),
  ],
  providers: [OrderClient],
  exports: [OrderClient, ConfigModule],
})
export class OrderClientModule {}
