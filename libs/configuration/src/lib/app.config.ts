import { IsArray, IsNumber, IsString } from 'class-validator';

export class AppConfiguration {
  @IsNumber()
  PORT: number;

  /** Các nguồn (origin) được phép gọi kèm cookie. Chỉ BFF dùng tới. */
  @IsArray()
  @IsString({ each: true })
  CORS_ORIGINS: string[];

  /**
   * @param portEnv tên biến môi trường chứa cổng HTTP của dịch vụ (BFF: `PORT`, order: `ORDER_PORT`...)
   * @param defaultPort cổng dùng khi biến môi trường không có
   */
  constructor(portEnv = 'PORT', defaultPort = 3300) {
    this.PORT = Number(process.env[portEnv]) || defaultPort;
    this.CORS_ORIGINS = (process.env['CORS_ORIGINS'] || 'http://localhost:3000')
      .split(',')
      .map((origin) => origin.trim())
      .filter(Boolean);
  }
}
