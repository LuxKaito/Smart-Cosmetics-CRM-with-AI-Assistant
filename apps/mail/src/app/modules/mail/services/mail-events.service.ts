import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { KAFKA_TOPIC } from '@common/constants/enum/kafka.enum';
import { MailDedupService } from './mail-dedup.service';
import { MailRetryEntry, MailRetryStore } from './mail-retry.store';
import { MailSenderService } from './mail-sender.service';
import { MailTemplateService } from './mail-template.service';
import { ShopSettingsClient } from './shop-settings.client';
import { MAIL_BUILDERS } from '../utils/mail-builders';
import { dedupKey, MailContext, MailContextFallback, MailMessage, mailContextOf } from '../utils/mail-content.util';
import { retry } from '../utils/retry.util';

/** `retry_scheduled`: gửi hỏng sau các lần thử trong tiến trình, thư đã vào hàng đợi bền để gửi lại sau. */
export type MailOutcome = 'sent' | 'duplicate' | 'skipped' | 'failed' | 'retry_scheduled';

/** Kết quả một lần gửi; `key` là khoá chống trùng (chưa tính được thì là tên chủ đề), `error` khi `failed`. */
export interface DeliveryResult {
  outcome: Exclude<MailOutcome, 'retry_scheduled'>;
  key: string;
  error?: string;
}

/** Lỗi kết nối của Node (AggregateError) có message rỗng; khi đó mã lỗi (ECONNREFUSED, ETIMEDOUT...) mới là thứ cần đọc. */
export const describeError = (error: unknown): string => {
  const { message, code } = (error ?? {}) as { message?: string; code?: string };
  return [code, message].filter(Boolean).join(' ') || String(error);
};

/** Che bớt địa chỉ email trong log: "ng***@example.com". */
const maskEmail = (email: string): string => email.replace(/^(.{0,2})[^@]*(@.*)$/, '$1***$2');

type Builder<T> = (event: T, context: MailContext) => MailMessage | null;

@Injectable()
export class MailEventsService {
  private readonly logger = new Logger(MailEventsService.name);
  private readonly maxAttempts: number;
  private readonly retryDelayMs: number;
  /** Khoảng chờ trước lần gửi lại đầu tiên của hàng đợi bền. */
  private readonly queueBaseDelayMs: number;
  /** Tên người gửi, địa chỉ website khi chưa đọc được cài đặt cửa hàng. */
  private readonly fallback: MailContextFallback;
  /** Khoá đang được gửi, để hai thông điệp trùng tới sát nhau không cùng lọt qua bước kiểm tra. */
  private readonly inFlight = new Set<string>();

  constructor(
    private readonly sender: MailSenderService,
    private readonly templates: MailTemplateService,
    private readonly dedup: MailDedupService,
    private readonly shopSettings: ShopSettingsClient,
    configService: ConfigService,
    private readonly retryQueue: MailRetryStore,
  ) {
    this.maxAttempts = configService.get<number>('MAIL_CONFIG.MAX_ATTEMPTS') as number;
    this.retryDelayMs = configService.get<number>('MAIL_CONFIG.RETRY_DELAY_MS') as number;
    this.queueBaseDelayMs = configService.get<number>('MAIL_CONFIG.RETRY_QUEUE_BASE_DELAY_MS') as number;
    this.fallback = {
      shopName: configService.get<string>('MAIL_CONFIG.SENDER_NAME') as string,
      frontendUrl: configService.get<string>('MAIL_CONFIG.FRONTEND_URL') as string,
    };
  }

  /**
   * Xử lý một sự kiện Kafka: gửi ngay (có thử lại trong tiến trình); vẫn hỏng thì lưu sự kiện vào hàng đợi bền trong
   * Redis để MailRetryScheduler gửi lại với khoảng chờ tăng dần. Offset Kafka vẫn được commit như cũ, nên thư không còn
   * phụ thuộc vào việc bên phát có phát lại hay không (booking không phát lại).
   * KHÔNG BAO GIỜ ném lỗi: lỗi ném ra từ hàm xử lý khiến Kafka giao lại mãi cùng một thông điệp và chặn cả phân vùng.
   */
  async handle<T extends object>(topic: KAFKA_TOPIC, payload: T, build: Builder<T>): Promise<MailOutcome> {
    const result = await this.deliver(topic, payload, build);
    if (result.outcome !== 'failed') return result.outcome;

    const entry: MailRetryEntry = {
      id: result.key,
      topic,
      payload,
      attempts: 1,
      lastError: result.error ?? 'không rõ',
      firstFailedAt: new Date(Date.now()).toISOString(),
    };
    try {
      const added = await this.retryQueue.enqueue(entry, Date.now() + this.queueBaseDelayMs);
      this.logger.warn(
        added
          ? `${result.key}: đã xếp vào hàng đợi gửi lại (lần sau sau ${this.queueBaseDelayMs / 1000} giây)`
          : `${result.key}: thư đã có trong hàng đợi gửi lại, giữ lịch cũ`,
      );
      return 'retry_scheduled';
    } catch (error) {
      // Lỗ hổng còn lại: SMTP và Redis cùng hỏng một lúc thì thư này mất (chỉ còn dòng log này để gửi bù bằng tay).
      this.logger.error(`mail_lost ${result.key}: không lưu được vào hàng đợi gửi lại: ${describeError(error)}`);
      return 'failed';
    }
  }

  /** Một lần gửi lại từ hàng đợi bền: dựng lại thư từ sự kiện đã lưu, đi qua đúng bước chống trùng như lần đầu. */
  async redeliver(entry: MailRetryEntry): Promise<DeliveryResult> {
    const build = MAIL_BUILDERS[entry.topic] as Builder<object> | undefined;
    if (!build) {
      this.logger.warn(`${entry.id}: chủ đề ${entry.topic} không còn được xử lý, bỏ khỏi hàng đợi`);
      return { outcome: 'skipped', key: entry.id };
    }
    return this.deliver(entry.topic, entry.payload, build);
  }

  /** Đọc cài đặt cửa hàng (có cache), dựng thư, bỏ qua nếu đã gửi, gửi có thử lại. Không ném lỗi. */
  private async deliver<T extends object>(topic: KAFKA_TOPIC, payload: T, build: Builder<T>): Promise<DeliveryResult> {
    let key = topic as string;
    try {
      if (!payload || typeof payload !== 'object') {
        this.logger.warn(`${topic}: nội dung sự kiện không phải đối tượng, bỏ qua`);
        return { outcome: 'skipped', key };
      }
      // Đọc trước khi dựng thư: tên cửa hàng có trong tiêu đề thư lịch hẹn. Hàm này không ném lỗi.
      const context = mailContextOf(await this.shopSettings.get(), this.fallback);
      const mail = build(payload, context);
      key = dedupKey(topic, payload);
      if (!mail) {
        this.logger.log(`${key}: không cần gửi thư (không có người nhận hoặc trạng thái không có thư)`);
        return { outcome: 'skipped', key };
      }
      if (this.inFlight.has(key) || (await this.dedup.wasSent(key))) {
        this.logger.log(`${key}: thư đã gửi trước đó, bỏ qua`);
        return { outcome: 'duplicate', key };
      }

      this.inFlight.add(key);
      try {
        const html = this.templates.render(mail, context);
        const outgoing = {
          to: mail.to,
          subject: mail.subject,
          html,
          fromName: context.shopName,
          replyTo: context.shopEmail,
          inlineImages: this.templates.inlineImagesOf(html),
        };
        const messageId = await retry(() => this.sender.send(outgoing), {
          attempts: this.maxAttempts,
          delayMs: this.retryDelayMs,
          onFailure: (error, attempt) =>
            this.logger.warn(`${key}: gửi lần ${attempt}/${this.maxAttempts} thất bại: ${describeError(error)}`),
        });
        await this.dedup.markSent(key);
        this.logger.log(`${key}: đã gửi "${mail.subject}" tới ${maskEmail(mail.to)} (${messageId})`);
        return { outcome: 'sent', key };
      } finally {
        this.inFlight.delete(key);
      }
    } catch (error) {
      this.logger.error(`${key}: không gửi được thư sau ${this.maxAttempts} lần thử: ${describeError(error)}`);
      return { outcome: 'failed', key, error: describeError(error) };
    }
  }
}
