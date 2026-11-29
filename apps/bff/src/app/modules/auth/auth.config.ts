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
    /** Tắt mọi giới hạn tần suất (cùng biến với ThrottlerConfiguration). */
    THROTTLE_DISABLED: process.env['THROTTLE_DISABLED'] === 'true',
    /** Quên mật khẩu: mỗi IP tối đa chừng này yêu cầu trong cửa sổ bên dưới; quá thì vẫn trả câu chung, không gửi thư. */
    FORGOT_PASSWORD_IP_LIMIT: Number(process.env['FORGOT_PASSWORD_IP_LIMIT']) || 10,
    FORGOT_PASSWORD_IP_TTL_MS: (Number(process.env['FORGOT_PASSWORD_IP_TTL_SECONDS']) || 15 * 60) * 1000,
    /**
     * Đăng nhập sai theo tài khoản (email): đủ chừng này lần sai trong cửa sổ bên dưới thì 429 tới hết cửa sổ.
     * Phải nhỏ hơn failureFactor của realm Keycloak để Keycloak không bao giờ tự khoá tài khoản vì người lạ.
     */
    LOGIN_FAILURE_LIMIT: Number(process.env['LOGIN_FAILURE_LIMIT']) || 10,
    LOGIN_FAILURE_WINDOW_MS: (Number(process.env['LOGIN_FAILURE_WINDOW_SECONDS']) || 15 * 60) * 1000,
    /** Đặt lại mật khẩu đi qua user-access → authorizer → Keycloak (vài lời gọi Admin API): chờ lâu hơn mặc định 15 giây. */
    RESET_PASSWORD_TIMEOUT_MS: Number(process.env['RESET_PASSWORD_TIMEOUT_MS']) || 30_000,
  };
});
