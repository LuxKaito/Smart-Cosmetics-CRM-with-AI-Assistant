import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { ClientsModule } from '@nestjs/microservices';
import { TCP_SERVICES, TcpProvider } from '@common/configuration/tcp.config';
import { bffBookingConfig } from './client/bff-booking.config';
import { BookingClient } from './client/booking.client';
import { AppointmentController } from './controllers/appointment.controller';
import { InternalBookingController } from './controllers/internal-booking.controller';
import { StaffBookingController } from './controllers/staff-booking.controller';
import { ChatbotCustomerGuard } from './guards/chatbot-customer.guard';
import { CustomerBookingService } from './services/customer-booking.service';
import { CustomerDirectoryService } from './services/customer-directory.service';
import { ShopInfoService } from './services/shop-info.service';

/**
 * Lịch hẹn tư vấn (dịch vụ booking, TCP): khách `/appointments/*`, nhân viên `/staff/appointments/*`, chatbot gọi thay
 * khách `/internal/booking/*`. User-access để tra điện thoại / hồ sơ khách, catalog để in địa điểm cửa hàng.
 * Module ai import module này để `/ai/appointments` đọc cùng nguồn dữ liệu.
 */
@Module({
  imports: [
    ConfigModule.forFeature(bffBookingConfig),
    ClientsModule.registerAsync([
      TcpProvider(TCP_SERVICES.BOOKING_SERVICE),
      TcpProvider(TCP_SERVICES.USER_ACCESS_SERVICE),
      TcpProvider(TCP_SERVICES.CATALOG_SERVICE),
    ]),
  ],
  controllers: [AppointmentController, StaffBookingController, InternalBookingController],
  providers: [BookingClient, CustomerBookingService, CustomerDirectoryService, ShopInfoService, ChatbotCustomerGuard],
  exports: [CustomerBookingService, ShopInfoService],
})
export class BookingModule {}
