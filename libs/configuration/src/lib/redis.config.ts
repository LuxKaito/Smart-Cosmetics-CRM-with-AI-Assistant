import { createKeyv } from '@keyv/redis';
import { CacheModule } from '@nestjs/cache-manager';
import { Logger } from '@nestjs/common';
import { ConfigModule, ConfigType, registerAs } from '@nestjs/config';
import { IsNotEmpty, IsNumber, IsString } from 'class-validator';

/** Tiền tố của mọi khoá mà các dịch vụ ghi vào Redis qua cache-manager: `cosmetics::<khoá>`. */
export const REDIS_NAMESPACE = 'cosmetics';

export class RedisConfiguration {
  @IsString()
  @IsNotEmpty()
  HOST: string;

  @IsNumber()
  PORT: number;

  /** Để trống khi Redis không đặt mật khẩu. */
  @IsString()
  PASSWORD: string;

  /** Thời hạn mặc định của một mục trong bộ đệm, tính bằng mili giây. */
  @IsNumber()
  TTL: number;

  constructor() {
    this.HOST = process.env['REDIS_HOST'] || 'localhost';
    this.PORT = Number(process.env['REDIS_PORT']) || 6379;
    this.PASSWORD = process.env['REDIS_PASSWORD'] || '';
    this.TTL = (Number(process.env['REDIS_TTL_SECONDS']) || 300) * 1000;
  }

  /** Mật khẩu phải được mã hoá vì có thể chứa ký tự đặc biệt của URL. */
  static url(config: Pick<RedisConfiguration, 'HOST' | 'PORT' | 'PASSWORD'>): string {
    const auth = config.PASSWORD ? `:${encodeURIComponent(config.PASSWORD)}@` : '';
    return `redis://${auth}${config.HOST}:${config.PORT}`;
  }
}

/** Dùng cho module không sở hữu lớp Configuration của ứng dụng (ví dụ libs/guards chạy trong BFF). */
export const redisConfig = registerAs('REDIS_CONFIG', () => new RedisConfiguration());

/**
 * Bộ đệm Redis (cache-manager + Keyv). Mọi dịch vụ dùng chung provider này nên cùng một khoá logic
 * luôn ra cùng một khoá Redis, dù bên ghi và bên đọc là hai tiến trình khác nhau.
 */
export const RedisProvider = CacheModule.registerAsync({
  imports: [ConfigModule.forFeature(redisConfig)],
  inject: [redisConfig.KEY],
  useFactory: (config: ConfigType<typeof redisConfig>) => {
    const logger = new Logger('Redis');
    // throwOnConnectError: false để ứng dụng vẫn khởi động khi Redis chưa sẵn sàng; bên dùng tự xử lý khi đọc trượt.
    const store = createKeyv(RedisConfiguration.url(config), {
      namespace: REDIS_NAMESPACE,
      throwOnConnectError: false,
    });
    // Keyv phát sự kiện 'error'; không có người nghe thì Node coi là lỗi không được xử lý và dừng tiến trình.
    store.on('error', (error: Error) => logger.error('Lỗi Redis: ' + (error?.message ?? String(error))));
    return { stores: [store], ttl: config.TTL };
  },
});
