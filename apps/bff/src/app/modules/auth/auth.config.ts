import { registerAs } from '@nestjs/config';

/** Cấu hình riêng của module auth trong BFF (nạp bằng ConfigModule.forFeature, không nằm trong Configuration chung). */
export const authConfig = registerAs('BFF_AUTH_CONFIG', () => {
  const trim = (url: string) => url.replace(/\/+$/, '');
  return {
    /** Bật khi BFF chạy sau HTTPS: trình duyệt chỉ gửi cookie xác thực qua kết nối mã hoá. */
    COOKIE_SECURE: process.env['COOKIE_SECURE'] === 'true',
    /** Nơi chuyển hướng về sau khi đăng nhập Google. */
    FRONTEND_URL: trim(process.env['FRONTEND_URL'] || 'http://localhost:3000'),
    /** Địa chỉ công khai của BFF, dùng để dựng redirect_uri gửi cho Keycloak (phải khớp redirectUris của client). */
    BFF_PUBLIC_URL: trim(process.env['BFF_PUBLIC_URL'] || 'http://localhost:3300'),
    GLOBAL_PREFIX: (process.env['GLOBAL_PREFIX'] || 'api/v1').replace(/^\/+|\/+$/g, ''),
    /** Chờ dịch vụ order gộp giỏ tối đa chừng này mili giây; quá thì đăng nhập vẫn thành công. */
    CART_MERGE_TIMEOUT_MS: Number(process.env['CART_MERGE_TIMEOUT_MS']) || 3000,
  };
});
