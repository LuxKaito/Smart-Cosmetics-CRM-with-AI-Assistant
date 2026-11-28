import { Module } from '@nestjs/common';
import { ClientsModule } from '@nestjs/microservices';
import { TCP_SERVICES, TcpProvider } from '@common/configuration/tcp.config';
import { StaffCustomerController } from './controllers/staff-customer.controller';

@Module({
  imports: [
    ClientsModule.registerAsync([
      TcpProvider(TCP_SERVICES.USER_ACCESS_SERVICE),
      // Lịch sử đơn của khách (GET /staff/customers/:id/orders).
      TcpProvider(TCP_SERVICES.ORDER_SERVICE),
    ]),
  ],
  controllers: [StaffCustomerController],
})
export class StaffCustomerModule {}
