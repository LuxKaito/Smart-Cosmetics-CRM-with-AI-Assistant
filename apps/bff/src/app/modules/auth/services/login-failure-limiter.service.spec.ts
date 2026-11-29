import type { ConfigType } from '@nestjs/config';
import type { ThrottlerStorage } from '@nestjs/throttler';
import { authConfig } from '../auth.config';
import { LoginFailureLimiter, loginFailureKey } from './login-failure-limiter.service';

/** Redis giả trong bộ nhớ, đủ các lệnh limiter dùng (GET, PTTL, DEL, EVAL của đoạn INCR + PEXPIRE). */
const memoryRedis = () => {
  const values = new Map<string, { count: number; expiresAt: number }>();
  let now = 0;
  const live = (key: string) => {
    const entry = values.get(key);
    if (entry && entry.expiresAt <= now) values.delete(key);
    return values.get(key);
  };
  const redis = {
    get: jest.fn(async (key: string) => (live(key) ? String(live(key)?.count) : null)),
    pttl: jest.fn(async (key: string) => (live(key) ? (live(key) as { expiresAt: number }).expiresAt - now : -2)),
    del: jest.fn(async (key: string) => (values.delete(key) ? 1 : 0)),
    eval: jest.fn(async (_script: string, _keys: number, key: string, ttl: string) => {
      const entry = live(key);
      if (entry) entry.count += 1;
      else values.set(key, { count: 1, expiresAt: now + Number(ttl) });
      return live(key)?.count;
    }),
  };
  return { redis, advance: (ms: number) => (now += ms) };
};

const config = (overrides: Partial<ConfigType<typeof authConfig>> = {}) =>
  ({
    THROTTLE_DISABLED: false,
    LOGIN_FAILURE_LIMIT: 3,
    LOGIN_FAILURE_WINDOW_MS: 900_000,
    ...overrides,
  }) as ConfigType<typeof authConfig>;

const setup = (overrides: Partial<ConfigType<typeof authConfig>> = {}) => {
  const memory = memoryRedis();
  const limiter = new LoginFailureLimiter({ redis: memory.redis } as unknown as ThrottlerStorage, config(overrides));
  return { limiter, ...memory };
};

describe('LoginFailureLimiter (đăng nhập sai theo tài khoản)', () => {
  it('khoá theo email đã chuẩn hoá, băm (không lưu email thô trong Redis)', () => {
    expect(loginFailureKey(' Lan@Example.TEST ')).toBe(loginFailureKey('lan@example.test'));
    expect(loginFailureKey('lan@example.test')).not.toContain('lan');
    expect(loginFailureKey('lan@example.test')).toMatch(/^login-failure:[0-9a-f]{64}$/);
  });

  it('dưới giới hạn thì cho đăng nhập; đủ N lần sai thì chặn kèm số giây chờ', async () => {
    const { limiter, advance } = setup();
    for (let i = 0; i < 3; i += 1) {
      expect(await limiter.check('lan@example.test')).toEqual({ allowed: true });
      await limiter.recordFailure('lan@example.test');
    }
    advance(60_000);
    expect(await limiter.check('LAN@example.test')).toEqual({ allowed: false, retryAfterSeconds: 840 });
  });

  it('tài khoản khác không bị ảnh hưởng (người lạ chỉ khoá được bộ đếm của email họ gõ sai)', async () => {
    const { limiter } = setup();
    for (let i = 0; i < 3; i += 1) await limiter.recordFailure('lan@example.test');
    expect(await limiter.check('mai@example.test')).toEqual({ allowed: true });
  });

  it('hết cửa sổ thì đăng nhập lại được; đăng nhập đúng thì xoá bộ đếm', async () => {
    const { limiter, advance } = setup();
    for (let i = 0; i < 3; i += 1) await limiter.recordFailure('lan@example.test');
    advance(900_000);
    expect(await limiter.check('lan@example.test')).toEqual({ allowed: true });

    await limiter.recordFailure('lan@example.test');
    await limiter.recordFailure('lan@example.test');
    await limiter.reset('lan@example.test');
    await limiter.recordFailure('lan@example.test');
    expect(await limiter.check('lan@example.test')).toEqual({ allowed: true });
  });

  it('THROTTLE_DISABLED thì không đếm, không chặn', async () => {
    const { limiter, redis } = setup({ THROTTLE_DISABLED: true });
    await limiter.recordFailure('lan@example.test');
    expect(await limiter.check('lan@example.test')).toEqual({ allowed: true });
    expect(redis.eval).not.toHaveBeenCalled();
  });

  it('Redis lỗi thì cho đi tiếp (Keycloak vẫn còn lớp chống dò mật khẩu của nó)', async () => {
    const { limiter, redis } = setup();
    redis.get.mockRejectedValueOnce(new Error('ECONNREFUSED'));
    redis.eval.mockRejectedValueOnce(new Error('ECONNREFUSED'));
    expect(await limiter.check('lan@example.test')).toEqual({ allowed: true });
    await expect(limiter.recordFailure('lan@example.test')).resolves.toBeUndefined();
  });
});
