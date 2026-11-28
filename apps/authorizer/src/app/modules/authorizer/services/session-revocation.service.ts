import { CACHE_MANAGER } from '@nestjs/cache-manager';
import { Inject, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Cache } from 'cache-manager';
import { randomUUID } from 'crypto';
import { notBeforeKey, revokedSessionKey, userGenerationKey } from '@common/guards/utils/auth-cache.util';

/** Redis không trả lời trong chừng này mili giây thì bỏ qua, không để yêu cầu của người dùng treo theo. */
const REDIS_TIMEOUT_MS = 1500;

/**
 * Các dấu thu hồi trong Redis. Access token của Keycloak là JWT tự chứa: sau khi đăng xuất hay đổi mật khẩu, chữ ký của nó
 * vẫn hợp lệ cho tới lúc hết hạn. Các dấu dưới đây làm token đó mất hiệu lực ngay:
 * - phiên đã đăng xuất (theo claim `sid`);
 * - mốc "không trước thời điểm" của người dùng (đổi mật khẩu);
 * - "thế hệ đệm" của người dùng: đổi giá trị để Guard của BFF bỏ mọi kết quả xác thực đã lưu đệm của người đó.
 */
@Injectable()
export class SessionRevocationService {
  private readonly logger = new Logger(SessionRevocationService.name);
  private readonly ttl: number;

  constructor(
    @Inject(CACHE_MANAGER) private readonly cache: Cache,
    configService: ConfigService,
  ) {
    this.ttl = configService.getOrThrow<number>('AUTH_CONFIG.REVOCATION_TTL');
  }

  private async guarded<T>(action: string, work: () => Promise<T>, fallback: T): Promise<T> {
    let timer: NodeJS.Timeout | undefined;
    try {
      const timeout = new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error('quá thời gian chờ')), REDIS_TIMEOUT_MS);
      });
      return await Promise.race([work(), timeout]);
    } catch (error) {
      this.logger.error(`Redis lỗi khi ${action}: ${(error as Error).message}`);
      return fallback;
    } finally {
      clearTimeout(timer);
    }
  }

  /** Buộc Guard xác thực lại mọi token của người dùng ở yêu cầu kế tiếp. */
  async bumpGeneration(keycloakUserId: string): Promise<void> {
    await this.guarded(
      'đổi thế hệ đệm',
      () => this.cache.set(userGenerationKey(keycloakUserId), randomUUID(), this.ttl),
      undefined,
    );
  }

  async revokeSession(sessionId: string): Promise<void> {
    await this.guarded('thu hồi phiên', () => this.cache.set(revokedSessionKey(sessionId), true, this.ttl), undefined);
  }

  async revokeSessions(sessionIds: string[]): Promise<void> {
    if (!sessionIds.length) return;
    await this.guarded(
      'thu hồi các phiên',
      () =>
        this.cache.mset(
          sessionIds.map((sessionId) => ({ key: revokedSessionKey(sessionId), value: true, ttl: this.ttl })),
        ),
      undefined,
    );
  }

  /** Từ giờ, access token của người dùng phát trước thời điểm này bị từ chối. */
  async revokeTokensIssuedBefore(keycloakUserId: string, epochSeconds = Math.floor(Date.now() / 1000)): Promise<void> {
    await this.guarded(
      'đặt mốc thu hồi',
      () => this.cache.set(notBeforeKey(keycloakUserId), epochSeconds, this.ttl),
      undefined,
    );
  }

  /**
   * Token (đã qua kiểm chữ ký) có bị thu hồi không. Redis lỗi thì coi là chưa bị thu hồi: chấp nhận một khoảng hở tối đa
   * bằng thời gian sống của access token thay vì chặn toàn bộ người dùng khi Redis gặp sự cố.
   */
  async isRevoked(token: { sub: string; sid?: string; iat: number }): Promise<boolean> {
    const keys = [notBeforeKey(token.sub), ...(token.sid ? [revokedSessionKey(token.sid)] : [])];
    const [notBefore, sessionRevoked] = await this.guarded(
      'đọc dấu thu hồi',
      () => this.cache.mget<number | boolean>(keys),
      [],
    );
    if (sessionRevoked) return true;
    return typeof notBefore === 'number' && token.iat < notBefore;
  }
}
