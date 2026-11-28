import { ConfigService } from '@nestjs/config';
import { TypeOrmModule } from '@nestjs/typeorm';
import { IsBoolean, IsNotEmpty, IsNumber, IsString } from 'class-validator';
import { SnakeNamingStrategy } from '@common/utils/snake-naming.strategy';

/**
 * Cấu hình PostgreSQL của MỘT dịch vụ. Mỗi dịch vụ có database và tài khoản riêng, nên biến môi trường
 * mang tiền tố của dịch vụ: `new TypeOrmConfiguration('CATALOG_DB')` đọc `CATALOG_DB_HOST`, `CATALOG_DB_PORT`,
 * `CATALOG_DB_USERNAME`, `CATALOG_DB_PASSWORD`, `CATALOG_DB_NAME`.
 */
export class TypeOrmConfiguration {
  @IsString()
  @IsNotEmpty()
  HOST: string;

  @IsNumber()
  PORT: number;

  @IsString()
  @IsNotEmpty()
  USERNAME: string;

  @IsString()
  @IsNotEmpty()
  PASSWORD: string;

  @IsString()
  @IsNotEmpty()
  DATABASE: string;

  /**
   * Tự tạo và sửa bảng theo entity. Tài liệu NestJS cảnh báo không bật ở môi trường thật vì có thể mất dữ liệu,
   * nên mặc định chỉ bật khi biến `NODE_ENV` được khai rõ là `development`; đặt `<PREFIX>_SYNCHRONIZE=true|false` để ép.
   */
  @IsBoolean()
  SYNCHRONIZE: boolean;

  constructor(prefix: string) {
    const env = (key: string) => process.env[`${prefix}_${key}`];
    // Chỉ bật khi NODE_ENV được khai rõ là development; thiếu biến thì coi như môi trường thật.
    const isDev = process.env['NODE_ENV'] === 'development';

    this.HOST = env('HOST') || 'localhost';
    this.PORT = Number(env('PORT')) || 5432;
    this.USERNAME = env('USERNAME') || '';
    this.PASSWORD = env('PASSWORD') || '';
    this.DATABASE = env('NAME') || '';
    this.SYNCHRONIZE = env('SYNCHRONIZE') === undefined ? isDev : env('SYNCHRONIZE') === 'true';
  }
}

/** Kết nối TypeORM của dịch vụ đang chạy; đọc khoá `TYPEORM_CONFIG` trong lớp Configuration của dịch vụ đó. */
export const TypeOrmProvider = TypeOrmModule.forRootAsync({
  inject: [ConfigService],
  useFactory: (configService: ConfigService) => ({
    type: 'postgres' as const,
    host: configService.get<string>('TYPEORM_CONFIG.HOST'),
    port: configService.get<number>('TYPEORM_CONFIG.PORT'),
    username: configService.get<string>('TYPEORM_CONFIG.USERNAME'),
    password: configService.get<string>('TYPEORM_CONFIG.PASSWORD'),
    database: configService.get<string>('TYPEORM_CONFIG.DATABASE'),
    synchronize: configService.get<boolean>('TYPEORM_CONFIG.SYNCHRONIZE'),
    autoLoadEntities: true,
    namingStrategy: new SnakeNamingStrategy(),
  }),
});
