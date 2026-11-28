import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { APP_GUARD } from '@nestjs/core';
import { ClientsModule } from '@nestjs/microservices';
import { GRPC_SERVICES, GrpcProvider } from '@common/configuration/grpc.config';
import { redisConfig, RedisProvider } from '@common/configuration/redis.config';
import { ThrottlerProvider } from '@common/configuration/throttler.config';
import { AppThrottlerGuard } from './app-throttler.guard';
import { AuthCacheService } from './auth-cache.service';
import { AuthenticatorService } from './authenticator.service';
import { PermissionGuard } from './permission.guard';
import { UserGuard } from './user.guard';

/**
 * Cung cấp UserGuard và PermissionGuard cùng mọi thứ chúng cần: client gRPC tới authorizer, bộ đệm Redis, và giới hạn
 * tần suất (ThrottlerModule với bộ đếm trong Redis). BFF chỉ import module này một lần ở AppModule.
 *
 * Module tự nạp cấu hình của mình (`ConfigModule.forFeature`) từ biến môi trường REDIS_*, GRPC_*, THROTTLE_*, nên
 * ứng dụng dùng nó không phải khai gì thêm trong lớp Configuration.
 *
 * Giới hạn tần suất được đăng ký làm APP_GUARD ngay tại đây, áp dụng cho mọi route của ứng dụng:
 * - `default`: mọi route;
 * - `login`, `ai`: chỉ route gắn `@LoginThrottle()` / `@AiThrottle()` (throttle.decorator.ts) hoặc `@Throttle({ login|ai: ... })`.
 */
@Module({
  imports: [
    ConfigModule.forFeature(redisConfig),
    RedisProvider,
    ThrottlerProvider,
    ClientsModule.registerAsync([GrpcProvider(GRPC_SERVICES.AUTHORIZER_SERVICE)]),
  ],
  providers: [
    AuthCacheService,
    AuthenticatorService,
    UserGuard,
    PermissionGuard,
    { provide: APP_GUARD, useClass: AppThrottlerGuard },
  ],
  exports: [UserGuard, PermissionGuard, AuthenticatorService, AuthCacheService],
})
export class GuardsModule {}
