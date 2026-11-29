import { ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { INTERNAL_API_KEY_HEADER } from './proxy.util';
import { buildThrottlers, THROTTLER_NAME, ThrottlerConfiguration } from './throttler.config';

// redis.config kéo theo @keyv/redis, cache-manager (gói ESM Jest không nạp được); ở đây không dùng tới Redis.
jest.mock('./redis.config', () => ({ redisConfig: { KEY: 'REDIS_CONFIG' } }));
jest.mock('@nest-lab/throttler-storage-redis', () => ({ ThrottlerStorageRedisService: class {} }));

const config = (overrides: Partial<ThrottlerConfiguration> = {}): ThrottlerConfiguration =>
  Object.assign(new ThrottlerConfiguration(), { DISABLED: false, INTERNAL_API_KEY: 'khoa-noi-bo-dai', ...overrides });

const context = (headers: Record<string, string>): ExecutionContext =>
  ({
    getHandler: () => () => undefined,
    getClass: () => class {},
    getType: () => 'http',
    switchToHttp: () => ({ getRequest: () => ({ headers }) }),
  }) as unknown as ExecutionContext;

const skipOf = (throttlers: ReturnType<typeof buildThrottlers>, name: THROTTLER_NAME) => {
  const skipIf = throttlers.find((throttler) => throttler.name === name)?.skipIf;
  return (headers: Record<string, string>) => Boolean(skipIf?.(context(headers)));
};

describe('buildThrottlers: yêu cầu nội bộ của Next server', () => {
  it('đúng khoá nội bộ: bỏ qua giới hạn `default` (trang SSR không làm hết lượt của một IP)', () => {
    const skip = skipOf(buildThrottlers(config(), new Reflector()), THROTTLER_NAME.DEFAULT);
    expect(skip({ [INTERNAL_API_KEY_HEADER]: 'khoa-noi-bo-dai' })).toBe(true);
    expect(skip({ [INTERNAL_API_KEY_HEADER]: 'khoa-sai' })).toBe(false);
    expect(skip({})).toBe(false);
  });

  it('BFF chưa đặt INTERNAL_API_KEY: không yêu cầu nào được bỏ qua', () => {
    const skip = skipOf(buildThrottlers(config({ INTERNAL_API_KEY: '' }), new Reflector()), THROTTLER_NAME.DEFAULT);
    expect(skip({ [INTERNAL_API_KEY_HEADER]: '' })).toBe(false);
  });

  it('khoá nội bộ KHÔNG bỏ qua giới hạn `login` của route khai @LoginThrottle()', () => {
    const reflector = { getAllAndOverride: () => 10 } as unknown as Reflector;
    const skip = skipOf(buildThrottlers(config(), reflector), THROTTLER_NAME.LOGIN);
    expect(skip({ [INTERNAL_API_KEY_HEADER]: 'khoa-noi-bo-dai' })).toBe(false);
  });
});
