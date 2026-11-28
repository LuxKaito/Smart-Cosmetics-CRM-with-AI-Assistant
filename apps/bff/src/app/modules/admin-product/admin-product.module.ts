import { Module } from '@nestjs/common';
import { ClientsModule } from '@nestjs/microservices';
import { TCP_SERVICES, TcpProvider } from '@common/configuration/tcp.config';
import { AdminProductController } from './controllers/admin-product.controller';

@Module({
  imports: [ClientsModule.registerAsync([TcpProvider(TCP_SERVICES.CATALOG_SERVICE)])],
  controllers: [AdminProductController],
})
export class AdminProductModule {}
