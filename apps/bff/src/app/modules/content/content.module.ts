import { Module } from '@nestjs/common';
import { ClientsModule } from '@nestjs/microservices';
import { TCP_SERVICES, TcpProvider } from '@common/configuration/tcp.config';
import { AdminContentController } from './controllers/admin-content.controller';
import { ContentController } from './controllers/content.controller';

@Module({
  imports: [ClientsModule.registerAsync([TcpProvider(TCP_SERVICES.CATALOG_SERVICE)])],
  controllers: [ContentController, AdminContentController],
})
export class ContentModule {}
