import { Inject, Injectable, Logger } from '@nestjs/common';
import type { ConfigType } from '@nestjs/config';
import { InjectThrottlerStorage, ThrottlerStorage } from '@nestjs/throttler';
import { createHash } from 'crypto';
import { authConfig } from '../auth.config';

/** Các lệnh Redis mà limiter dùng; `ThrottlerStorageRedisService.redis` (ioredis) có đủ. */
interface LoginFailureRedis {
  get(key: string): Promise<string | null>;
  pttl(key: string): Promise<number>;
  del(key: string): Promise<number>;
  eval(script: string, numKeys: number, ...args: string[]): Promise<unknown>;
}

/**
 * Tăng bộ đếm và đặt hạn ở lần sai đầu tiên của cửa sổ, trong MỘT lệnh (hai BFF chạy song song vẫn đếm đúng).
 * Là đoạn Lua cố định gửi bằng lệnh EVAL của Redis (như ThrottlerStorageRedisService), không chạy mã JavaScript nào và
 * không ghép dữ liệu người dùng vào mã: khoá và thời hạn đi qua KEYS / ARGV.
 */
const RECORD_FAILURE_SCRIPT = `
local count = redis.call('INCR', KEYS[1])
if count == 1 then redis.call('PEXPIRE', KEYS[1], ARGV[1]) end
return count`;

/** Khoá Redis theo email đã chuẩn hoá và băm: không lưu email thô, mọi cách viết hoa / khoảng trắng chung một bộ đếm. */
export const loginFailureKey = (email: string): string =>
  `login-failure:${createHash('sha256')
    .update(
      String(email ?? '')
        .trim()
        .toLowerCase(),
    )
    .digest('hex')}`;

export type LoginGate = { allowed: true } | { allowed: false; retryAfterSeconds: number };

/**
 * Giới hạn số lần đăng nhập SAI của mỗi tài khoản (email), không phân biệt IP: mặc định 10 lần / 15 phút. Đủ số lần
 * thì BFF trả 429 với câu chung và không gọi Keycloak nữa tới hết cửa sổ, nên người lạ dò mật khẩu không đẩy được bộ
 * đếm chống dò của Keycloak (failureFactor của realm, cao hơn) tới mức khoá tài khoản thật. Email không có tài khoản cũng
 * được đếm y như vậy (Keycloak trả cùng INVALID_CREDENTIALS), nên phản hồi không lộ email nào đã đăng ký.
 * Dùng chung kết nối Redis của ThrottlerModule; Redis lỗi thì cho đi tiếp như AppThrottlerGuard.
 */
@Injectable()
export class LoginFailureLimiter {
  private readonly logger = new Logger(LoginFailureLimiter.name);
  private readonly redis: LoginFailureRedis | null;

  constructor(
    @InjectThrottlerStorage() storage: ThrottlerStorage,
    @Inject(authConfig.KEY) private readonly config: ConfigType<typeof authConfig>,
  ) {
    this.redis = (storage as unknown as { redis?: LoginFailureRedis }).redis ?? null;
    if (!this.redis) this.logger.warn('Kho đếm của ThrottlerModule không phải Redis: không giới hạn đăng nhập sai.');
  }

  private get enabled(): boolean {
    return !this.config.THROTTLE_DISABLED && this.redis !== null;
  }

  async check(email: string): Promise<LoginGate> {
    if (!this.enabled) return { allowed: true };
    const key = loginFailureKey(email);
    try {
      const failures = Number((await this.redis?.get(key)) ?? 0);
      if (failures < this.config.LOGIN_FAILURE_LIMIT) return { allowed: true };
      const ttl = Number(await this.redis?.pttl(key));
      return { allowed: false, retryAfterSeconds: Math.max(1, Math.ceil((ttl > 0 ? ttl : 1000) / 1000)) };
    } catch (error) {
      this.logger.error('Không đọc được bộ đếm đăng nhập sai, tạm cho đi tiếp: ' + (error as Error).message);
      return { allowed: true };
    }
  }

  /** Gọi khi authorizer trả INVALID_CREDENTIALS (sai mật khẩu hoặc không có tài khoản). */
  async recordFailure(email: string): Promise<void> {
    if (!this.enabled) return;
    try {
      const count = Number(
        await this.redis?.eval(
          RECORD_FAILURE_SCRIPT,
          1,
          loginFailureKey(email),
          String(this.config.LOGIN_FAILURE_WINDOW_MS),
        ),
      );
      if (count === this.config.LOGIN_FAILURE_LIMIT) {
        this.logger.warn(
          `Một tài khoản bị tạm chặn đăng nhập sau ${count} lần sai trong ${this.config.LOGIN_FAILURE_WINDOW_MS / 1000} giây.`,
        );
      }
    } catch (error) {
      this.logger.error('Không ghi được bộ đếm đăng nhập sai: ' + (error as Error).message);
    }
  }

  /** Đăng nhập đúng: bắt đầu lại từ 0. */
  async reset(email: string): Promise<void> {
    if (!this.enabled) return;
    try {
      await this.redis?.del(loginFailureKey(email));
    } catch (error) {
      this.logger.error('Không xoá được bộ đếm đăng nhập sai: ' + (error as Error).message);
    }
  }
}
