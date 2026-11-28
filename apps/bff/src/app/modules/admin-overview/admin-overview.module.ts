import { Module } from '@nestjs/common';
import { ClientsModule } from '@nestjs/microservices';
import { TCP_SERVICES, TcpProvider } from '@common/configuration/tcp.config';
import { OrderClientModule } from '../order/client/order-client.module';
import { AdminOverviewController } from './controllers/admin-overview.controller';
import { OverviewSourcesService } from './services/overview-sources.service';

@Module({
  imports: [
    OrderClientModule,
    ClientsModule.registerAsync([
      TcpProvider(TCP_SERVICES.CATALOG_SERVICE),
      TcpProvider(TCP_SERVICES.USER_ACCESS_SERVICE),
    ]),
  ],
  controllers: [AdminOverviewController],
  providers: [OverviewSourcesService],
  exports: [OverviewSourcesService],
})
export class AdminOverviewModule {}
