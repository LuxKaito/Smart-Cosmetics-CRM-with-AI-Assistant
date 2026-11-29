import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { ClientsModule } from '@nestjs/microservices';
import { TCP_SERVICES, TcpProvider } from '@common/configuration/tcp.config';
import { GuardsModule } from '@common/guards/guards.module';
import { authConfig } from './auth.config';
import { AuthController } from './controllers/auth.controller';
import { ForgotPasswordLimiter } from './services/forgot-password-limiter.service';
import { LoginFailureLimiter } from './services/login-failure-limiter.service';

@Module({
  imports: [
    ConfigModule.forFeature(authConfig),
    // AuthCacheService: xoá kết quả xác thực đã lưu đệm của token khi đăng xuất.
    GuardsModule,
    ClientsModule.registerAsync([
      TcpProvider(TCP_SERVICES.AUTHORIZER_SERVICE),
      TcpProvider(TCP_SERVICES.USER_ACCESS_SERVICE),
      // Chỉ để gộp giỏ tạm sau khi đăng nhập; order chưa chạy thì việc gộp bị bỏ qua.
      TcpProvider(TCP_SERVICES.ORDER_SERVICE),
    ]),
  ],
  controllers: [AuthController],
  // ThrottlerStorage (Redis) đến từ ThrottlerModule toàn cục mà GuardsModule đăng ký.
  providers: [ForgotPasswordLimiter, LoginFailureLimiter],
})
export class AuthModule {}
