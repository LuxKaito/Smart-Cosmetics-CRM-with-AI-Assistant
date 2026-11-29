import { Module } from '@nestjs/common';
import { ClientsModule } from '@nestjs/microservices';
import { TypeOrmModule } from '@nestjs/typeorm';
import { TCP_SERVICES, TcpProvider } from '@common/configuration/tcp.config';
import { SecureTcpLoggingInterceptor } from '@common/guards/secure-tcp-logging.interceptor';
import { Permission } from '../role/entities/permission.entity';
import { Role } from '../role/entities/role.entity';
import { RoleService } from '../role/services/role.service';
import { UserGrpcController } from './controllers/user-grpc.controller';
import { UserController } from './controllers/user.controller';
import { EmailVerificationToken } from './entities/email-verification-token.entity';
import { FavoriteProduct } from './entities/favorite-product.entity';
import { PasswordResetToken } from './entities/password-reset-token.entity';
import { ShippingAddress } from './entities/shipping-address.entity';
import { User } from './entities/user.entity';
import { UserRepository } from './repositories/user.repository';
import { AddressService } from './services/address.service';
import { AdminUserService } from './services/admin-user.service';
import { AuthorizerClientService } from './services/authorizer-client.service';
import { CustomerReplayService } from './services/customer-replay.service';
import { CustomerService } from './services/customer.service';
import { FavoriteService } from './services/favorite.service';
import { PasswordResetService } from './services/password-reset.service';
import { RegistrationService } from './services/registration.service';
import { UserService } from './services/user.service';

@Module({
  imports: [
    TypeOrmModule.forFeature([
      User,
      Role,
      Permission,
      ShippingAddress,
      FavoriteProduct,
      EmailVerificationToken,
      PasswordResetToken,
    ]),
    // user-access gọi authorizer qua TCP để tạo, khoá, cập nhật, xoá tài khoản ở Keycloak (mục 4.3 của thiết kế).
    ClientsModule.registerAsync([TcpProvider(TCP_SERVICES.AUTHORIZER_SERVICE)]),
  ],
  controllers: [UserController, UserGrpcController],
  providers: [
    RoleService,
    UserRepository,
    UserService,
    RegistrationService,
    PasswordResetService,
    AddressService,
    FavoriteService,
    AdminUserService,
    CustomerService,
    CustomerReplayService,
    AuthorizerClientService,
    SecureTcpLoggingInterceptor,
  ],
})
export class UserModule {}
