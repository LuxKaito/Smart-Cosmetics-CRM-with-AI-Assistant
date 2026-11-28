import { MiddlewareConsumer, Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { APP_GUARD, APP_INTERCEPTOR } from '@nestjs/core';
import { GuardsModule } from '@common/guards/guards.module';
import { PermissionGuard } from '@common/guards/permission.guard';
import { UserGuard } from '@common/guards/user.guard';
import { ExceptionInterceptor } from '@common/interceptors/exception.interceptor';
import { LoggerMiddleware } from '@common/middlewares/logger.middleware';
import { AppController } from './app.controller';
import { AppService } from './app.service';
import { AUTH_MODULES } from './modules/auth.modules';
import { CATALOG_MODULES } from './modules/catalog.modules';
import { ORDER_MODULES } from './modules/order.modules';
import { PLATFORM_MODULES } from './modules/platform.modules';
import { ProductModule } from './modules/product/product.module';
import { CONFIGURATION, ConfigurationType } from '../configuration';

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true, load: [() => CONFIGURATION] }),
    GuardsModule,
    ProductModule,
    ...AUTH_MODULES,
    ...CATALOG_MODULES,
    ...ORDER_MODULES,
    ...PLATFORM_MODULES,
  ],
  controllers: [AppController],
  providers: [
    AppService,
    { provide: APP_INTERCEPTOR, useClass: ExceptionInterceptor },
    // Thứ tự có ý nghĩa: xác thực trước, kiểm quyền sau.
    { provide: APP_GUARD, useClass: UserGuard },
    { provide: APP_GUARD, useClass: PermissionGuard },
  ],
})
export class AppModule {
  static CONFIGURATION: ConfigurationType = CONFIGURATION;

  configure(consumer: MiddlewareConsumer) {
    consumer.apply(LoggerMiddleware).forRoutes('/');
  }
}
