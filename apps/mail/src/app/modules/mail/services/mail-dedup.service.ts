import { Cache, CACHE_MANAGER } from '@nestjs/cache-manager';
import { Inject, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

const KEY_PREFIX = 'mail:sent:';
/** Giới hạn số khoá giữ trong bộ nhớ, để một đợt sự kiện lớn không làm phình tiến trình. */
const MAX_LOCAL_KEYS = 5000;

/**
 * Ghi nhớ thư đã gửi để không gửi trùng khi Kafka giao lại thông điệp hoặc bên phát phát lại sự kiện ban đêm.
 * Lưu ở Redis (sống qua lần khởi động lại) và giữ thêm một bản trong bộ nhớ: Redis mất kết nối thì dịch vụ
 * vẫn chống trùng được trong đời tiến trình thay vì gửi lặp.
 */
@Injectable()
export class MailDedupService {
  private readonly logger = new Logger(MailDedupService.name);
  private readonly ttlMs: number;
  /** khoá -> thời điểm hết hạn (ms). */
  private readonly local = new Map<string, number>();

  constructor(
    @Inject(CACHE_MANAGER) private readonly cache: Cache,
    configService: ConfigService,
  ) {
    this.ttlMs = configService.get<number>('MAIL_CONFIG.DEDUP_TTL_MS') as number;
  }

  async wasSent(key: string): Promise<boolean> {
    const expiresAt = this.local.get(key);
    if (expiresAt !== undefined) {
      if (expiresAt > Date.now()) return true;
      this.local.delete(key);
    }
    try {
      return Boolean(await this.cache.get(KEY_PREFIX + key));
    } catch (error) {
      this.logger.warn(`Không đọc được Redis, chỉ chống trùng trong bộ nhớ: ${(error as Error)?.message}`);
      return false;
    }
  }

  async markSent(key: string): Promise<void> {
    if (this.local.size >= MAX_LOCAL_KEYS) {
      // Map giữ thứ tự chèn: bỏ khoá cũ nhất.
      const oldest = this.local.keys().next().value;
      if (oldest !== undefined) this.local.delete(oldest);
    }
    this.local.set(key, Date.now() + this.ttlMs);
    try {
      await this.cache.set(KEY_PREFIX + key, new Date().toISOString(), this.ttlMs);
    } catch (error) {
      this.logger.warn(`Không ghi được Redis, chỉ chống trùng trong bộ nhớ: ${(error as Error)?.message}`);
    }
  }
}
