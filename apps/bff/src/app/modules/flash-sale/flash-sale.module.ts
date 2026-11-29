import { Module } from '@nestjs/common';
import { ClientsModule } from '@nestjs/microservices';
import { TCP_SERVICES, TcpProvider } from '@common/configuration/tcp.config';
import { FlashSaleController } from './controllers/flash-sale.controller';

@Module({
  imports: [ClientsModule.registerAsync([TcpProvider(TCP_SERVICES.CATALOG_SERVICE)])],
  controllers: [FlashSaleController],
})
export class FlashSaleModule {}
