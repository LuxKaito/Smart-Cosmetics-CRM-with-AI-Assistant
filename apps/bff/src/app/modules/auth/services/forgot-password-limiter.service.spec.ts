import { Module } from '@nestjs/common';
import type { ConfigType } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import { getStorageToken, ThrottlerModule, type ThrottlerStorage } from '@nestjs/throttler';
import { authConfig } from '../auth.config';
import { ForgotPasswordLimiter } from './forgot-password-limiter.service';

/** Kho đếm giả có cùng hành vi với kho Redis: đếm trong cửa sổ, quá giới hạn thì chặn tới hết thời hạn chặn. */
const memoryStorage = () => {
  const hits = new Map<string, number>();
  const increment = jest.fn(async (key: string, _ttl: number, limit: number) => {
    const total = (hits.get(key) ?? 0) + 1;
    hits.set(key, total);
    return { totalHits: total, timeToExpire: 1, isBlocked: total > limit, timeToBlockExpire: 0 };
  });
  return { increment };
};

const config = (overrides: Partial<ConfigType<typeof authConfig>> = {}) =>
  ({
    THROTTLE_DISABLED: false,
    FORGOT_PASSWORD_IP_LIMIT: 2,
    FORGOT_PASSWORD_IP_TTL_MS: 900_000,
    ...overrides,
  }) as ConfigType<typeof authConfig>;

describe('ForgotPasswordLimiter (giới hạn quên mật khẩu theo IP)', () => {
  it('mỗi IP một bộ đếm riêng; vượt giới hạn thì trả false (route vẫn trả câu chung)', async () => {
    const storage = memoryStorage();
    const limiter = new ForgotPasswordLimiter(storage as unknown as ThrottlerStorage, config());

    expect(await limiter.allow('10.0.0.1')).toBe(true);
    expect(await limiter.allow('10.0.0.1')).toBe(true);
    expect(await limiter.allow('10.0.0.1')).toBe(false);
    expect(await limiter.allow('10.0.0.2')).toBe(true);
    // blockDuration bằng cửa sổ (kho Redis không nhận thời hạn chặn bằng 0), tên throttler riêng.
    expect(storage.increment).toHaveBeenCalledWith('forgot-password:10.0.0.1', 900_000, 2, 900_000, 'forgot-password');
  });

  it('THROTTLE_DISABLED thì không đếm', async () => {
    const storage = memoryStorage();
    const limiter = new ForgotPasswordLimiter(
      storage as unknown as ThrottlerStorage,
      config({ THROTTLE_DISABLED: true }),
    );
    expect(await limiter.allow('10.0.0.1')).toBe(true);
    expect(storage.increment).not.toHaveBeenCalled();
  });

  it('Redis lỗi thì cho đi tiếp (user-access vẫn giới hạn theo email)', async () => {
    const storage = { increment: jest.fn(async () => Promise.reject(new Error('ECONNREFUSED'))) };
    const limiter = new ForgotPasswordLimiter(storage as unknown as ThrottlerStorage, config());
    expect(await limiter.allow('10.0.0.1')).toBe(true);
  });
});

describe('ForgotPasswordLimiter: DI', () => {
  it('nhận ThrottlerStorage từ ThrottlerModule toàn cục đăng ký ở module khác (như GuardsModule của BFF)', async () => {
    const storage = memoryStorage();
    @Module({ imports: [ThrottlerModule.forRoot({ throttlers: [{ ttl: 60_000, limit: 10 }], storage })] })
    class GuardsLikeModule {}
    @Module({ providers: [ForgotPasswordLimiter, { provide: authConfig.KEY, useValue: config() }] })
    class AuthLikeModule {}

    const moduleRef = await Test.createTestingModule({ imports: [GuardsLikeModule, AuthLikeModule] }).compile();
    const limiter = moduleRef.get(ForgotPasswordLimiter);
    expect(moduleRef.get(getStorageToken())).toBe(storage);
    expect(await limiter.allow('10.0.0.9')).toBe(true);
    expect(storage.increment).toHaveBeenCalled();
  });
});
