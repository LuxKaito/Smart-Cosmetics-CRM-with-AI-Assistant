import { Inject, Injectable, Logger } from '@nestjs/common';
import type { ConfigType } from '@nestjs/config';
import { InjectThrottlerStorage, normalizeIp, ThrottlerStorage } from '@nestjs/throttler';
import { authConfig } from '../auth.config';

/** Tên throttler ghi vào khoá Redis, tách bộ đếm này khỏi `default`, `login`, `ai`. */
const THROTTLER_NAME = 'forgot-password';

/**
 * Giới hạn số yêu cầu "Quên mật khẩu" của mỗi địa chỉ IP, dùng chung kho đếm Redis của ThrottlerModule.
 * Không dùng `@Throttle()` vì guard trả 429: route này phải luôn trả cùng một câu, vượt giới hạn chỉ được ghi log.
 * Giới hạn theo từng email (3 thư/giờ, cách nhau 60 giây) do user-access đếm trên bảng `password_reset_tokens`.
 */
@Injectable()
export class ForgotPasswordLimiter {
  private readonly logger = new Logger(ForgotPasswordLimiter.name);

  constructor(
    @InjectThrottlerStorage() private readonly storage: ThrottlerStorage,
    @Inject(authConfig.KEY) private readonly config: ConfigType<typeof authConfig>,
  ) {}

  /** true: được xử lý tiếp. Redis lỗi thì cho đi tiếp như AppThrottlerGuard (user-access vẫn giới hạn theo email). */
  async allow(ip: string | undefined): Promise<boolean> {
    if (this.config.THROTTLE_DISABLED) return true;
    const ttl = this.config.FORGOT_PASSWORD_IP_TTL_MS;
    const limit = this.config.FORGOT_PASSWORD_IP_LIMIT;
    try {
      const tracker = normalizeIp(ip || 'unknown');
      // blockDuration = ttl: bị chặn thì chặn tới hết cửa sổ (kho Redis không nhận thời hạn chặn bằng 0).
      const record = await this.storage.increment(`${THROTTLER_NAME}:${tracker}`, ttl, limit, ttl, THROTTLER_NAME);
      if (!record.isBlocked) return true;
      this.logger.warn(
        `Vượt giới hạn quên mật khẩu theo IP (${limit} lần / ${ttl / 1000} giây), bỏ qua yêu cầu và vẫn trả câu chung.`,
      );
      return false;
    } catch (error) {
      this.logger.error('Không ghi được bộ đếm quên mật khẩu, tạm cho yêu cầu đi tiếp: ' + (error as Error).message);
      return true;
    }
  }
}
