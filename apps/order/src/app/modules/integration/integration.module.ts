import { Global, Module } from '@nestjs/common';
import { ClientsModule } from '@nestjs/microservices';
import { TCP_SERVICES, TcpProvider } from '@common/configuration/tcp.config';
import { CatalogGateway } from './services/catalog.gateway';
import { InvoiceGateway } from './services/invoice.gateway';
import { SettingsGateway } from './services/settings.gateway';

/**
 * Client TCP tới các dịch vụ mà order gọi: catalog (giá, tồn kho, cài đặt cửa hàng), pdf-generator và media (hoá đơn).
 */
@Global()
@Module({
  imports: [
    ClientsModule.registerAsync([
      TcpProvider(TCP_SERVICES.CATALOG_SERVICE),
      TcpProvider(TCP_SERVICES.PDF_GENERATOR_SERVICE),
      TcpProvider(TCP_SERVICES.MEDIA_SERVICE),
    ]),
  ],
  providers: [CatalogGateway, InvoiceGateway, SettingsGateway],
  exports: [CatalogGateway, InvoiceGateway, SettingsGateway],
})
export class IntegrationModule {}
