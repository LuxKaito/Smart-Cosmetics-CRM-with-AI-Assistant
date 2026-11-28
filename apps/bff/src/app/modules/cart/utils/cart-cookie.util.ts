import { randomBytes } from 'node:crypto';
import type { CookieOptions, Request, Response } from 'express';
import { CookieNames } from '@common/constants/common.constant';
import { AuthorizedUser } from '@common/interfaces/common/authorized-user.interface';
import { CartOwnerTcp } from '@common/interfaces/tcp/cart';

/** Cookie cart_token: 32 byte ngẫu nhiên viết dạng hex. */
const CART_TOKEN_PATTERN = /^[a-f0-9]{64}$/;
const DAY_MS = 24 * 60 * 60 * 1000;

export interface CartCookieSettings {
  cookieSecure: boolean;
  guestCartTtlDays: number;
}

const cookieOptions = (settings: CartCookieSettings): CookieOptions => ({
  // httpOnly: mã JavaScript của trang không đọc được, nên lỗi XSS không lấy được giỏ của khách.
  httpOnly: true,
  sameSite: 'lax',
  secure: settings.cookieSecure,
  path: '/',
});

/** Giá trị cookie cart_token của request nếu đúng dạng; cookie sai dạng coi như không có. */
export const readCartToken = (request: Request): string | null => {
  const value = (request.cookies as Record<string, unknown> | undefined)?.[CookieNames.CART_TOKEN];
  return typeof value === 'string' && CART_TOKEN_PATTERN.test(value) ? value : null;
};

export const clearCartToken = (response: Response, settings: CartCookieSettings): void => {
  response.clearCookie(CookieNames.CART_TOKEN, cookieOptions(settings));
};

/**
 * Chủ giỏ của request. Khách đã đăng nhập: mã khách hàng. Còn lại (khách vãng lai, tài khoản nội bộ): cookie cart_token.
 * @param createIfMissing true ở các thao tác ghi: chưa có cookie thì sinh và đặt cookie mới.
 * @returns owner = null khi chưa có cookie và không được phép tạo (chỉ xem giỏ: trả giỏ rỗng, không cần cookie)
 */
export const resolveCartOwner = (
  request: Request,
  response: Response,
  user: AuthorizedUser | null,
  settings: CartCookieSettings,
  createIfMissing: boolean,
): { owner: CartOwnerTcp | null; created: boolean } => {
  if (user?.customerCode) return { owner: { customerCode: user.customerCode }, created: false };

  const existing = readCartToken(request);
  if (existing) return { owner: { cartToken: existing }, created: false };
  if (!createIfMissing) return { owner: null, created: false };

  const token = randomBytes(32).toString('hex');
  response.cookie(CookieNames.CART_TOKEN, token, {
    ...cookieOptions(settings),
    maxAge: settings.guestCartTtlDays * DAY_MS,
  });
  return { owner: { cartToken: token }, created: true };
};
