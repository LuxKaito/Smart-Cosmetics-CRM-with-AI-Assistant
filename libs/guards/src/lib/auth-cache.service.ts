import { CACHE_MANAGER } from '@nestjs/cache-manager';
import { Inject, Injectable, Logger } from '@nestjs/common';
import type { ConfigType } from '@nestjs/config';
import type { Cache } from 'cache-manager';
import { redisConfig } from '@common/configuration/redis.config';
import { AuthorizedUser } from '@common/interfaces/common/authorized-user.interface';
import {
  AuthCacheEntry,
  cacheTtlMs,
  isCacheEntryFresh,
  tokenCacheKey,
  unverifiedClaims,
  userGenerationKey,
} from './utils/auth-cache.util';
import { toAuthorizedUser } from './utils/authorized-user.util';

/** Redis không trả lời trong chừng này mili giây thì coi như trượt đệm và hỏi thẳng authorizer. */
const REDIS_TIMEOUT_MS = 500;

export interface AuthCacheLookup {
  /** Người dùng nếu mục đệm còn dùng được. */
  user: AuthorizedUser | null;
  /** Thế hệ đệm của người dùng lúc đọc; ghi kèm khi lưu mục mới. */
  generation: string | null;
}

/**
 * Bộ đệm kết quả xác thực token của Guard, đặt trong Redis để nhiều bản BFF dùng chung.
 * Mọi lỗi Redis đều bị nuốt ở đây: bộ đệm chỉ để tăng tốc, không được làm hỏng việc xác thực.
 */
@Injectable()
export class AuthCacheService {
  private readonly logger = new Logger(AuthCacheService.name);

  constructor(
    @Inject(CACHE_MANAGER) private readonly cache: Cache,
    @Inject(redisConfig.KEY) private readonly config: ConfigType<typeof redisConfig>,
  ) {}

  private async guarded<T>(action: string, work: () => Promise<T>, fallback: T): Promise<T> {
    let timer: NodeJS.Timeout | undefined;
    try {
      const timeout = new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error('quá thời gian chờ')), REDIS_TIMEOUT_MS);
      });
      return await Promise.race([work(), timeout]);
    } catch (error) {
      this.logger.warn(`Redis lỗi khi ${action}: ${(error as Error).message}`);
      return fallback;
    } finally {
      clearTimeout(timer);
    }
  }

  /** Đọc mục đệm của token và thế hệ đệm của chủ token trong một lượt. */
  async lookup(token: string): Promise<AuthCacheLookup> {
    const subject = unverifiedClaims(token).sub;
    const keys = subject ? [tokenCacheKey(token), userGenerationKey(subject)] : [tokenCacheKey(token)];
    const [entry, generation] = await this.guarded(
      'đọc đệm xác thực',
      () => this.cache.mget<AuthCacheEntry | string>(keys),
      [],
    );

    const currentGeneration = typeof generation === 'string' ? generation : null;
    const cached = entry && typeof entry === 'object' ? entry : null;
    return {
      user: isCacheEntryFresh(cached, currentGeneration) ? toAuthorizedUser(cached.user) : null,
      generation: currentGeneration,
    };
  }

  /**
   * Lưu kết quả xác thực. Thời hạn không vượt quá cấu hình và không vượt quá thời gian sống còn lại của token.
   * @param generation thế hệ đệm đọc được TRƯỚC khi hỏi authorizer; nếu trong lúc hỏi người dùng bị thu hồi thì thế hệ
   *   đã đổi và mục vừa lưu tự mất hiệu lực ở lần đọc sau
   */
  async store(
    token: string,
    user: AuthorizedUser,
    expiresAtSeconds: number | undefined,
    generation: string | null,
  ): Promise<void> {
    const ttl = cacheTtlMs(expiresAtSeconds, this.config.TTL);
    if (ttl <= 0) return;
    const entry: AuthCacheEntry = { user, generation };
    await this.guarded('ghi đệm xác thực', () => this.cache.set(tokenCacheKey(token), entry, ttl), undefined);
  }

  async forget(token: string): Promise<void> {
    await this.guarded('xoá đệm xác thực', () => this.cache.del(tokenCacheKey(token)), false);
  }
}
