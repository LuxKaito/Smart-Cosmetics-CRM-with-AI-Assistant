import { Module } from '@nestjs/common';
import { ClientsModule } from '@nestjs/microservices';
import { TCP_SERVICES, TcpProvider } from '@common/configuration/tcp.config';
import { AdminSettingsController } from './controllers/admin-settings.controller';
import { ShopController } from './controllers/shop.controller';

/** Cài đặt cửa hàng (nguồn: bảng shop_settings của catalog): `GET /shop` công khai, `GET/PUT /admin/settings`. */
@Module({
  // booking: hỏi lịch còn giữ phòng trước khi admin bớt phòng tư vấn.
  imports: [
    ClientsModule.registerAsync([TcpProvider(TCP_SERVICES.CATALOG_SERVICE), TcpProvider(TCP_SERVICES.BOOKING_SERVICE)]),
  ],
  controllers: [ShopController, AdminSettingsController],
})
export class SettingsModule {}
