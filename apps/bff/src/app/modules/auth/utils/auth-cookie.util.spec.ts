import {
  clearAuthCookies,
  googleState,
  isRememberedSession,
  landingPath,
  REMEMBER_MAX_AGE_MS,
  rememberFromGoogleState,
  setAuthCookies,
} from './auth-cookie.util';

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
const base = { httpOnly: true, sameSite: 'lax', secure: false, path: '/' };

describe('setAuthCookies', () => {
  it('ghi nhớ: hai cookie có thời hạn bằng thời hạn token, kèm cookie đánh dấu ghi nhớ 30 ngày', () => {
    const response = writer();
    setAuthCookies(response, tokens, false, true);
    expect(response.calls).toEqual([
      ['set', 'access_token', 'a.b.c', { ...base, maxAge: 900_000 }],
      ['set', 'refresh_token', 'r.s.t', { ...base, maxAge: 604_800_000 }],
      ['set', 'auth_remember', '1', { ...base, maxAge: REMEMBER_MAX_AGE_MS }],
    ]);
    expect(REMEMBER_MAX_AGE_MS).toBe(30 * 24 * 60 * 60 * 1000);
  });

  it('không ghi nhớ: cookie phiên (không maxAge) để tắt trình duyệt là hết, và bỏ cookie đánh dấu', () => {
    const response = writer();
    setAuthCookies(response, tokens, false, false);
    expect(response.calls).toEqual([
      ['set', 'access_token', 'a.b.c', base],
      ['set', 'refresh_token', 'r.s.t', base],
      ['clear', 'auth_remember', undefined, base],
    ]);
  });

  it('mặc định là ghi nhớ (giữ cách cũ cho các lời gọi không nói gì)', () => {
    const response = writer();
    setAuthCookies(response, tokens, false);
    expect(response.calls.map(([action, name]) => `${action}:${name}`)).toContain('set:auth_remember');
  });

  it('bật secure khi COOKIE_SECURE = true', () => {
    const response = writer();
    setAuthCookies(response, tokens, true, true);
    expect(response.calls.every(([, , , options]) => options['secure'] === true)).toBe(true);
  });
});

describe('isRememberedSession', () => {
  it('chỉ đúng khi cookie đánh dấu là "1"', () => {
    expect(isRememberedSession({ auth_remember: '1' })).toBe(true);
    expect(isRememberedSession({ auth_remember: '0' })).toBe(false);
    expect(isRememberedSession({})).toBe(false);
    expect(isRememberedSession(undefined)).toBe(false);
  });
});

describe('googleState / rememberFromGoogleState', () => {
  it('gắn lựa chọn ghi nhớ vào cuối state rồi đọc lại được', () => {
    expect(rememberFromGoogleState(googleState('abc', true))).toBe(true);
    expect(rememberFromGoogleState(googleState('abc', false))).toBe(false);
    expect(googleState('abc', false)).toBe('abc.0');
  });

  it('state cũ không có hậu tố thì coi là ghi nhớ', () => {
    expect(rememberFromGoogleState('abc')).toBe(true);
  });
});

describe('clearAuthCookies', () => {
  it('xoá access_token, refresh_token và cookie đánh dấu với cùng thuộc tính lúc đặt', () => {
    const response = writer();
    clearAuthCookies(response, false);
    expect(response.calls).toEqual([
      ['clear', 'access_token', undefined, base],
      ['clear', 'refresh_token', undefined, base],
      ['clear', 'auth_remember', undefined, base],
    ]);
  });

  it('đăng xuất thì xoá cả cookie giỏ tạm', () => {
    const response = writer();
    clearAuthCookies(response, false, true);
    expect(response.calls.map(([, name]) => name)).toEqual([
      'access_token',
      'refresh_token',
      'auth_remember',
      'cart_token',
    ]);
  });
});

describe('landingPath', () => {
  it('quản trị viên và nhân viên vào khung /admin chung, khách về trang chủ', () => {
    expect(landingPath('admin')).toBe('/admin');
    expect(landingPath('staff')).toBe('/admin');
    expect(landingPath('customer')).toBe('/');
  });
});
