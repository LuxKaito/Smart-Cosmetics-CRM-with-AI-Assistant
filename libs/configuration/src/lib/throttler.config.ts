import { ThrottlerStorageRedisService } from '@nest-lab/throttler-storage-redis';
import { ExecutionContext, Module } from '@nestjs/common';
import { ConfigModule, ConfigType, registerAs } from '@nestjs/config';
import { Reflector } from '@nestjs/core';
import { ThrottlerModule, ThrottlerOptions } from '@nestjs/throttler';
import { IsBoolean, IsNumber, IsString } from 'class-validator';
import { hasInternalApiKey } from './proxy.util';
import { redisConfig } from './redis.config';

/** Tên các cấu hình giới hạn tần suất. `default` áp dụng cho mọi route; hai cái còn lại chỉ áp dụng ở route khai báo rõ. */
export enum THROTTLER_NAME {
  DEFAULT = 'default',
  /** Đăng nhập và các API dễ bị dò mật khẩu hay gửi thư hàng loạt. */
  LOGIN = 'login',
  /** Nhóm `/ai/*`: mỗi lời gọi tốn tiền mô hình ngôn ngữ. */
  AI = 'ai',
}

/** Khoá metadata mà `@Throttle()` của @nestjs/throttler ghi lên route (giá trị của hằng THROTTLER_LIMIT trong gói). */
const THROTTLER_LIMIT_METADATA = 'THROTTLER:LIMIT';

export class ThrottlerConfiguration {
  /** `THROTTLE_DISABLED=true` tắt hẳn việc giới hạn (chạy thử tải, kiểm thử tự động). */
  @IsBoolean()
  DISABLED: boolean;

  /** Cửa sổ thời gian tính bằng mili giây và số yêu cầu tối đa của mỗi địa chỉ IP trong cửa sổ đó. */
  @IsNumber()
  TTL: number;

  @IsNumber()
  LIMIT: number;

  @IsNumber()
  LOGIN_TTL: number;

  @IsNumber()
  LOGIN_LIMIT: number;

  @IsNumber()
  AI_TTL: number;

  @IsNumber()
  AI_LIMIT: number;

  /**
   * Khoá bí mật dùng chung với Next server (header x-internal-api-key). Lời gọi mang đúng khoá không bị tính vào giới hạn
   * `default`: mọi trang SSR đi từ một IP (container frontend) nên nếu tính thì vài người mở trang là hết lượt của nhau.
   * Để trống (mặc định) thì không lời gọi nào được miễn. Giới hạn `login`, `ai` vẫn áp dụng.
   */
  @IsString()
  INTERNAL_API_KEY: string;

  constructor() {
    const seconds = (key: string, fallback: number) => (Number(process.env[key]) || fallback) * 1000;
    const count = (key: string, fallback: number) => Number(process.env[key]) || fallback;

    this.DISABLED = process.env['THROTTLE_DISABLED'] === 'true';
    this.TTL = seconds('THROTTLE_TTL_SECONDS', 60);
    this.LIMIT = count('THROTTLE_LIMIT', 600);
    this.LOGIN_TTL = seconds('THROTTLE_LOGIN_TTL_SECONDS', 60);
    this.LOGIN_LIMIT = count('THROTTLE_LOGIN_LIMIT', 10);
    this.AI_TTL = seconds('THROTTLE_AI_TTL_SECONDS', 60);
    this.AI_LIMIT = count('THROTTLE_AI_LIMIT', 20);
    this.INTERNAL_API_KEY = (process.env['INTERNAL_API_KEY'] || '').trim();
  }
}

export const throttlerConfig = registerAs('THROTTLER_CONFIG', () => new ThrottlerConfiguration());

/**
 * Danh sách throttler. Theo mã của ThrottlerGuard, MỌI throttler có tên đều chạy trên MỌI route; vì vậy `login` và `ai`
 * có `skipIf` bỏ qua những route không gắn `@Throttle({ login: ... })` hay `@Throttle({ ai: ... })`.
 */
/** Lời gọi từ Next server (mang đúng INTERNAL_API_KEY). Chỉ HTTP mới có header. */
const isInternalRequest = (context: ExecutionContext, key: string): boolean =>
  context.getType() === 'http' &&
  hasInternalApiKey(
    context.switchToHttp().getRequest<{ headers?: Record<string, string | string[] | undefined> }>().headers,
    key,
  );

export const buildThrottlers = (config: ThrottlerConfiguration, reflector = new Reflector()): ThrottlerOptions[] => {
  const notDeclared = (name: THROTTLER_NAME) => (context: ExecutionContext) =>
    config.DISABLED ||
    reflector.getAllAndOverride(THROTTLER_LIMIT_METADATA + name, [context.getHandler(), context.getClass()]) ===
      undefined;

  return [
    {
      name: THROTTLER_NAME.DEFAULT,
      ttl: config.TTL,
      limit: config.LIMIT,
      skipIf: (context) => config.DISABLED || isInternalRequest(context, config.INTERNAL_API_KEY),
    },
    {
      name: THROTTLER_NAME.LOGIN,
      ttl: config.LOGIN_TTL,
      limit: config.LOGIN_LIMIT,
      skipIf: notDeclared(THROTTLER_NAME.LOGIN),
    },
    { name: THROTTLER_NAME.AI, ttl: config.AI_TTL, limit: config.AI_LIMIT, skipIf: notDeclared(THROTTLER_NAME.AI) },
  ];
};

/** Kho đếm trong Redis, là provider để Nest đóng kết nối khi ứng dụng dừng. */
@Module({
  imports: [ConfigModule.forFeature(redisConfig)],
  providers: [
    {
      provide: ThrottlerStorageRedisService,
      inject: [redisConfig.KEY],
      useFactory: (redis: ConfigType<typeof redisConfig>) =>
        new ThrottlerStorageRedisService({
          host: redis.HOST,
          port: redis.PORT,
          password: redis.PASSWORD || undefined,
          // Redis mất kết nối thì lệnh lỗi ngay thay vì xếp hàng chờ, để guard cho yêu cầu đi tiếp chứ không treo.
          enableOfflineQueue: false,
          maxRetriesPerRequest: 1,
        }),
    },
  ],
  exports: [ThrottlerStorageRedisService],
})
export class ThrottlerStorageModule {}

/** Giới hạn tần suất với bộ đếm đặt trong Redis, nên nhiều bản BFF chạy song song vẫn đếm chung. */
export const ThrottlerProvider = ThrottlerModule.forRootAsync({
  imports: [ConfigModule.forFeature(throttlerConfig), ThrottlerStorageModule],
  inject: [throttlerConfig.KEY, ThrottlerStorageRedisService],
  useFactory: (config: ConfigType<typeof throttlerConfig>, storage: ThrottlerStorageRedisService) => ({
    throttlers: buildThrottlers(config),
    storage,
  }),
});
