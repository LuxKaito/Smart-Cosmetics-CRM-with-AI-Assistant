import { CookieOptions } from 'express';
import { CookieNames } from '@common/constants/common.constant';
import { TokenPair } from '@common/interfaces/tcp/authorizer';

/** Phần của `Response` (Express) mà các hàm dưới đây cần. */
export interface CookieWriter {
  cookie(name: string, value: string, options: CookieOptions): unknown;
  clearCookie(name: string, options: CookieOptions): unknown;
}

/**
 * Thuộc tính chung của cookie xác thực (hợp đồng với frontend): `httpOnly` để JavaScript không đọc được,
 * `sameSite=lax` để cookie không đi kèm yêu cầu POST từ trang khác, `secure` theo COOKIE_SECURE (bật khi chạy HTTPS).
 */
export const baseCookieOptions = (secure: boolean): CookieOptions => ({
  httpOnly: true,
  sameSite: 'lax',
  secure,
  path: '/',
});

/**
 * Đặt cookie access_token và refresh_token. Thời hạn cookie lấy đúng từ thời hạn Keycloak trả về, nên cookie không
 * sống lâu hơn token bên trong nó.
 */
export const setAuthCookies = (response: CookieWriter, tokens: TokenPair, secure: boolean): void => {
  const base = baseCookieOptions(secure);
  response.cookie(CookieNames.ACCESS_TOKEN, tokens.accessToken, { ...base, maxAge: tokens.expiresIn * 1000 });
  response.cookie(CookieNames.REFRESH_TOKEN, tokens.refreshToken, { ...base, maxAge: tokens.refreshExpiresIn * 1000 });
};

/** Xoá cookie xác thực; `includeCart` xoá luôn cookie giỏ tạm (khi đăng xuất). Thuộc tính phải trùng lúc đặt thì trình duyệt mới xoá. */
export const clearAuthCookies = (response: CookieWriter, secure: boolean, includeCart = false): void => {
  const base = baseCookieOptions(secure);
  response.clearCookie(CookieNames.ACCESS_TOKEN, base);
  response.clearCookie(CookieNames.REFRESH_TOKEN, base);
  if (includeCart) response.clearCookie(CookieNames.CART_TOKEN, base);
};

/** Trang frontend mở sau khi đăng nhập bằng chuyển hướng: quản trị viên và nhân viên vào khu của mình, khách về trang chủ. */
export const landingPath = (role: 'admin' | 'staff' | 'customer'): string =>
  role === 'admin' ? '/admin/overview' : role === 'staff' ? '/staff' : '/';
