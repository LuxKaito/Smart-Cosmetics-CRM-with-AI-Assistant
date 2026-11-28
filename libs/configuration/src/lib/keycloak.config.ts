import { IsNotEmpty, IsString } from 'class-validator';

/**
 * Cấu hình Keycloak của dịch vụ authorizer.
 * - `HOST`: địa chỉ dịch vụ dùng để GỌI Keycloak (token, JWKS, Admin API); trong container là http://keycloak:8080.
 * - `PUBLIC_URL`: địa chỉ trình duyệt thấy. Token luôn mang `iss = ${PUBLIC_URL}/realms/${REALM}` (compose đặt
 *   KC_HOSTNAME), nên việc kiểm issuer phải dựa vào biến này chứ không phải `HOST`.
 */
export class KeycloakConfiguration {
  @IsString()
  @IsNotEmpty()
  HOST: string;

  @IsString()
  @IsNotEmpty()
  PUBLIC_URL: string;

  @IsString()
  @IsNotEmpty()
  REALM: string;

  @IsString()
  @IsNotEmpty()
  CLIENT_ID: string;

  @IsString()
  @IsNotEmpty()
  CLIENT_SECRET: string;

  /** Giá trị `iss` mà mọi token hợp lệ phải mang: `${PUBLIC_URL}/realms/${REALM}`. */
  @IsString()
  @IsNotEmpty()
  ISSUER: string;

  /** Khoá OAuth của Google; để trống thì đăng nhập Google không được bật. */
  @IsString()
  GOOGLE_CLIENT_ID: string;

  @IsString()
  GOOGLE_CLIENT_SECRET: string;

  constructor() {
    const trim = (url: string) => url.replace(/\/+$/, '');
    this.HOST = trim(process.env['KEYCLOAK_HOST'] || 'http://localhost:8180');
    this.PUBLIC_URL = trim(process.env['KEYCLOAK_PUBLIC_URL'] || this.HOST);
    this.REALM = process.env['KEYCLOAK_REALM'] || 'smart-cosmetics';
    this.ISSUER = `${this.PUBLIC_URL}/realms/${this.REALM}`;
    this.CLIENT_ID = process.env['KEYCLOAK_CLIENT_ID'] || 'cosmetics-bff';
    this.CLIENT_SECRET = process.env['KEYCLOAK_CLIENT_SECRET'] || '';
    this.GOOGLE_CLIENT_ID = process.env['GOOGLE_CLIENT_ID'] || '';
    this.GOOGLE_CLIENT_SECRET = process.env['GOOGLE_CLIENT_SECRET'] || '';
  }
}
