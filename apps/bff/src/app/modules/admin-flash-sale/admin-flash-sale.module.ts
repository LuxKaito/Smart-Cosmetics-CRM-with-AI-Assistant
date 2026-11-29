import { Module } from '@nestjs/common';
import { ClientsModule } from '@nestjs/microservices';
import { TCP_SERVICES, TcpProvider } from '@common/configuration/tcp.config';
import { AdminFlashSaleController } from './controllers/admin-flash-sale.controller';

@Module({
  imports: [ClientsModule.registerAsync([TcpProvider(TCP_SERVICES.CATALOG_SERVICE)])],
  controllers: [AdminFlashSaleController],
})
export class AdminFlashSaleModule {}
