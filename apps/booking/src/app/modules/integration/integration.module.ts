import { Global, Module } from '@nestjs/common';
import { ClientsModule } from '@nestjs/microservices';
import { TCP_SERVICES, TcpProvider } from '@common/configuration/tcp.config';
import { SettingsGateway } from './services/settings.gateway';

/** Client TCP tới các dịch vụ mà booking gọi: chỉ catalog (cài đặt cửa hàng, nhóm `booking`). */
@Global()
@Module({
  imports: [ClientsModule.registerAsync([TcpProvider(TCP_SERVICES.CATALOG_SERVICE)])],
  providers: [SettingsGateway],
  exports: [SettingsGateway],
})
export class IntegrationModule {}
