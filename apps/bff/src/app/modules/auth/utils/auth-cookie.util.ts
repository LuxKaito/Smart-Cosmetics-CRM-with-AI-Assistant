import { CookieOptions } from 'express';
import { CookieNames } from '@common/constants/common.constant';
import { TokenPair } from '@common/interfaces/tcp/authorizer';

/** Phần của `Response` (Express) mà các hàm dưới đây cần. */
export interface CookieWriter {
  cookie(name: string, value: string, options: CookieOptions): unknown;
  clearCookie(name: string, options: CookieOptions): unknown;
}

/**
 * Thời hạn của cookie đánh dấu "ghi nhớ đăng nhập": bằng thời hạn tối đa của một phiên Keycloak (ssoSessionMaxLifespan
 * 30 ngày trong realm). Sau đó refresh token cũng hết hạn nên dấu này không cần sống lâu hơn.
 */
export const REMEMBER_MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000;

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
 * Đặt cookie access_token và refresh_token.
 * - `remember` (Ghi nhớ đăng nhập): thời hạn cookie lấy đúng thời hạn Keycloak trả về (cookie không sống lâu hơn token),
 *   tắt trình duyệt mở lại vẫn còn đăng nhập; kèm cookie `auth_remember` để lần làm mới phiên sau giữ đúng lựa chọn.
 * - Không ghi nhớ: cookie phiên (không `maxAge`), trình duyệt xoá khi đóng — hợp với máy dùng chung.
 */
export const setAuthCookies = (response: CookieWriter, tokens: TokenPair, secure: boolean, remember = true): void => {
  const base = baseCookieOptions(secure);
  const lifetime = (seconds: number): CookieOptions => (remember ? { maxAge: seconds * 1000 } : {});
  response.cookie(CookieNames.ACCESS_TOKEN, tokens.accessToken, { ...base, ...lifetime(tokens.expiresIn) });
  response.cookie(CookieNames.REFRESH_TOKEN, tokens.refreshToken, { ...base, ...lifetime(tokens.refreshExpiresIn) });
  if (remember) response.cookie(CookieNames.AUTH_REMEMBER, '1', { ...base, maxAge: REMEMBER_MAX_AGE_MS });
  else response.clearCookie(CookieNames.AUTH_REMEMBER, base);
};

/** Phiên hiện tại có được người dùng chọn "Ghi nhớ đăng nhập" không (đọc từ cookie của yêu cầu). */
export const isRememberedSession = (cookies: Record<string, string | undefined> | undefined): boolean =>
  cookies?.[CookieNames.AUTH_REMEMBER] === '1';

/**
 * `state` gửi sang Keycloak khi đăng nhập Google mang theo lựa chọn ghi nhớ ở hậu tố `.1` / `.0` (Keycloak trả nguyên
 * `state`, callback so khớp cả chuỗi với cookie nên hậu tố không làm yếu phép chống giả mạo).
 */
export const googleState = (random: string, remember: boolean): string => `${random}.${remember ? 1 : 0}`;

/** Đọc lại lựa chọn ghi nhớ từ `state` đã khớp; state không có hậu tố (phiên cũ) coi là ghi nhớ như trước. */
export const rememberFromGoogleState = (state: string): boolean => !state.endsWith('.0');

/** Xoá cookie xác thực; `includeCart` xoá luôn cookie giỏ tạm (khi đăng xuất). Thuộc tính phải trùng lúc đặt thì trình duyệt mới xoá. */
export const clearAuthCookies = (response: CookieWriter, secure: boolean, includeCart = false): void => {
  const base = baseCookieOptions(secure);
  response.clearCookie(CookieNames.ACCESS_TOKEN, base);
  response.clearCookie(CookieNames.REFRESH_TOKEN, base);
  response.clearCookie(CookieNames.AUTH_REMEMBER, base);
  if (includeCart) response.clearCookie(CookieNames.CART_TOKEN, base);
};

/** Trang frontend mở sau khi đăng nhập bằng chuyển hướng: quản trị viên và nhân viên vào khung quản trị chung, khách về trang chủ. */
export const landingPath = (role: 'admin' | 'staff' | 'customer'): string =>
  role === 'admin' || role === 'staff' ? '/admin' : '/';
