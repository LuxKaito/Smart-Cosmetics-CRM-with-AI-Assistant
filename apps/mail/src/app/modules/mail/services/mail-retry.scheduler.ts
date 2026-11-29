import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { describeError, MailEventsService } from './mail-events.service';
import { MailRetryEntry, MailRetryStore } from './mail-retry.store';
import { isLinkExpired, redactSecretLinks, retryDelayMs } from '../utils/mail-retry.util';

/** Mỗi lượt lấy tối đa chừng này thư, để một đợt SMTP hỏng lâu không dồn cả hàng đợi vào một lượt. */
const BATCH_SIZE = 20;
/** Thư đã lấy ra mà tiến trình chết giữa chừng thì tới hạn lại sau chừng này (đủ dài cho ba lần thử SMTP). */
const LEASE_MS = 5 * 60 * 1000;

/**
 * Gửi lại thư trong hàng đợi bền theo chu kỳ MAIL_RETRY_POLL_SECONDS. Lần gửi thứ n hỏng thì hẹn sau
 * `base × 2^(n-1)` (trần MAIL_RETRY_MAX_DELAY_SECONDS); tới MAIL_RETRY_MAX_ATTEMPTS lần thì chuyển sang danh sách thư
 * không gửi được (`cosmetics:mail:retry:dead` trong Redis) và ghi một dòng log lỗi `mail_retry_dead` để cảnh báo.
 * Chống gửi trùng vẫn là MailDedupService: thư đã gửi được (kể cả nhờ Kafka giao lại) thì lượt gửi lại chỉ xoá bản ghi.
 * Dự án chưa có thư viện metrics: số đếm nằm ở `stats` và được ghi kèm các dòng log.
 */
@Injectable()
export class MailRetryScheduler implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(MailRetryScheduler.name);
  private readonly maxAttempts: number;
  private readonly baseDelayMs: number;
  private readonly maxDelayMs: number;
  private readonly pollMs: number;
  private timer: NodeJS.Timeout | null = null;
  private running: Promise<void> | null = null;
  readonly stats = { retried: 0, recovered: 0, rescheduled: 0, dead: 0, expired: 0 };

  constructor(
    private readonly mailEvents: MailEventsService,
    private readonly store: MailRetryStore,
    configService: ConfigService,
  ) {
    this.maxAttempts = configService.get<number>('MAIL_CONFIG.RETRY_QUEUE_MAX_ATTEMPTS') as number;
    this.baseDelayMs = configService.get<number>('MAIL_CONFIG.RETRY_QUEUE_BASE_DELAY_MS') as number;
    this.maxDelayMs = configService.get<number>('MAIL_CONFIG.RETRY_QUEUE_MAX_DELAY_MS') as number;
    this.pollMs = configService.get<number>('MAIL_CONFIG.RETRY_QUEUE_POLL_MS') as number;
  }

  onModuleInit(): void {
    this.timer = setInterval(() => void this.runOnce(), this.pollMs);
    // Không giữ tiến trình sống chỉ vì bộ hẹn giờ này.
    this.timer.unref();
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  /** Một lượt gửi lại. Lượt trước chưa xong thì lời gọi này chờ chung lượt đó, không chạy song song. */
  runOnce(): Promise<void> {
    if (!this.running) this.running = this.process().finally(() => (this.running = null));
    return this.running;
  }

  private async process(): Promise<void> {
    let due: MailRetryEntry[];
    try {
      due = await this.store.claimDue(Date.now(), LEASE_MS, BATCH_SIZE);
    } catch (error) {
      this.logger.warn(`Không đọc được hàng đợi gửi lại thư: ${describeError(error)}`);
      return;
    }
    for (const entry of due) await this.retryOne(entry);
  }

  private async retryOne(entry: MailRetryEntry): Promise<void> {
    if (isLinkExpired(entry.payload, Date.now())) {
      // Liên kết (đặt lại mật khẩu) đã hết hạn: không gửi nữa, ghi vào danh sách thư không gửi được (đã bỏ liên kết).
      try {
        await this.store.markDead(redactSecretLinks({ ...entry, lastError: `liên kết hết hạn; ${entry.lastError}` }));
        this.stats.expired += 1;
        this.logger.error(
          `mail_retry_expired topic=${entry.topic} key=${entry.id} attempts=${entry.attempts} ` +
            `firstFailedAt=${entry.firstFailedAt} ${JSON.stringify(this.stats)}`,
        );
      } catch (error) {
        this.logger.warn(`${entry.id}: không cập nhật được hàng đợi gửi lại: ${describeError(error)}`);
      }
      return;
    }
    this.stats.retried += 1;
    const result = await this.mailEvents.redeliver(entry);
    try {
      if (result.outcome !== 'failed') {
        await this.store.complete(entry.id);
        if (result.outcome === 'sent') this.stats.recovered += 1;
        this.logger.log(
          `${entry.id}: gửi lại lần ${entry.attempts + 1}: ${result.outcome} ${JSON.stringify(this.stats)}`,
        );
        return;
      }

      const failed: MailRetryEntry = {
        ...entry,
        attempts: entry.attempts + 1,
        lastError: result.error ?? entry.lastError,
      };
      if (failed.attempts >= this.maxAttempts) {
        await this.store.markDead(redactSecretLinks(failed));
        this.stats.dead += 1;
        this.logger.error(
          `mail_retry_dead topic=${entry.topic} key=${entry.id} attempts=${failed.attempts} ` +
            `firstFailedAt=${entry.firstFailedAt} lastError="${failed.lastError}" ${JSON.stringify(this.stats)}`,
        );
        return;
      }
      const delay = retryDelayMs(failed.attempts, this.baseDelayMs, this.maxDelayMs);
      await this.store.reschedule(failed, Date.now() + delay);
      this.stats.rescheduled += 1;
      this.logger.warn(
        `${entry.id}: gửi lại lần ${failed.attempts} hỏng, thử lại sau ${Math.round(delay / 1000)} giây`,
      );
    } catch (error) {
      // Bản ghi vẫn nằm trong hàng đợi với hạn thuê LEASE_MS nên sẽ được lấy lại; chống trùng ngăn gửi hai lần.
      this.logger.warn(`${entry.id}: không cập nhật được hàng đợi gửi lại: ${describeError(error)}`);
    }
  }
}
