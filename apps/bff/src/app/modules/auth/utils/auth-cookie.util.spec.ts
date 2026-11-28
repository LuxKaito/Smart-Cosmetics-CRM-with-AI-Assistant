import { clearAuthCookies, landingPath, setAuthCookies } from './auth-cookie.util';

const writer = () => {
  const calls: Array<[string, string, string | undefined, Record<string, unknown>]> = [];
  return {
    calls,
    cookie: (name: string, value: string, options: Record<string, unknown>) =>
      calls.push(['set', name, value, options]),
    clearCookie: (name: string, options: Record<string, unknown>) => calls.push(['clear', name, undefined, options]),
  };
};

const tokens = { accessToken: 'a.b.c', refreshToken: 'r.s.t', expiresIn: 900, refreshExpiresIn: 604800 };

describe('setAuthCookies', () => {
  it('đặt hai cookie httpOnly, sameSite=lax, path=/ với thời hạn bằng thời hạn của token', () => {
    const response = writer();
    setAuthCookies(response, tokens, false);
    expect(response.calls).toEqual([
      ['set', 'access_token', 'a.b.c', { httpOnly: true, sameSite: 'lax', secure: false, path: '/', maxAge: 900_000 }],
      [
        'set',
        'refresh_token',
        'r.s.t',
        { httpOnly: true, sameSite: 'lax', secure: false, path: '/', maxAge: 604_800_000 },
      ],
    ]);
  });

  it('bật secure khi COOKIE_SECURE = true', () => {
    const response = writer();
    setAuthCookies(response, tokens, true);
    expect(response.calls.every(([, , , options]) => options['secure'] === true)).toBe(true);
  });
});

describe('clearAuthCookies', () => {
  it('xoá access_token và refresh_token với cùng thuộc tính lúc đặt', () => {
    const response = writer();
    clearAuthCookies(response, false);
    expect(response.calls).toEqual([
      ['clear', 'access_token', undefined, { httpOnly: true, sameSite: 'lax', secure: false, path: '/' }],
      ['clear', 'refresh_token', undefined, { httpOnly: true, sameSite: 'lax', secure: false, path: '/' }],
    ]);
  });

  it('đăng xuất thì xoá cả cookie giỏ tạm', () => {
    const response = writer();
    clearAuthCookies(response, false, true);
    expect(response.calls.map(([, name]) => name)).toEqual(['access_token', 'refresh_token', 'cart_token']);
  });
});

describe('landingPath', () => {
  it('quản trị viên vào /admin/overview, nhân viên vào /staff, khách về trang chủ', () => {
    expect(landingPath('admin')).toBe('/admin/overview');
    expect(landingPath('staff')).toBe('/staff');
    expect(landingPath('customer')).toBe('/');
  });
});
