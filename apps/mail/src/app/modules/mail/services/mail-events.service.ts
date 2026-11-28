import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { KAFKA_TOPIC } from '@common/constants/enum/kafka.enum';
import { MailDedupService } from './mail-dedup.service';
import { MailSenderService } from './mail-sender.service';
import { MailTemplateService } from './mail-template.service';
import { dedupKey, MailMessage } from '../utils/mail-content.util';
import { retry } from '../utils/retry.util';

export type MailOutcome = 'sent' | 'duplicate' | 'skipped' | 'failed';

/** Lỗi kết nối của Node (AggregateError) có message rỗng; khi đó mã lỗi (ECONNREFUSED, ETIMEDOUT...) mới là thứ cần đọc. */
const describeError = (error: unknown): string => {
  const { message, code } = (error ?? {}) as { message?: string; code?: string };
  return [code, message].filter(Boolean).join(' ') || String(error);
};

/** Che bớt địa chỉ email trong log: "ng***@example.com". */
const maskEmail = (email: string): string => email.replace(/^(.{0,2})[^@]*(@.*)$/, '$1***$2');

@Injectable()
export class MailEventsService {
  private readonly logger = new Logger(MailEventsService.name);
  private readonly maxAttempts: number;
  private readonly retryDelayMs: number;
  /** Khoá đang được gửi, để hai thông điệp trùng tới sát nhau không cùng lọt qua bước kiểm tra. */
  private readonly inFlight = new Set<string>();

  constructor(
    private readonly sender: MailSenderService,
    private readonly templates: MailTemplateService,
    private readonly dedup: MailDedupService,
    configService: ConfigService,
  ) {
    this.maxAttempts = configService.get<number>('MAIL_CONFIG.MAX_ATTEMPTS') as number;
    this.retryDelayMs = configService.get<number>('MAIL_CONFIG.RETRY_DELAY_MS') as number;
  }

  /**
   * Xử lý một sự kiện: dựng thư, bỏ qua nếu đã gửi, gửi có thử lại.
   * KHÔNG BAO GIỜ ném lỗi: lỗi ném ra từ hàm xử lý khiến Kafka giao lại mãi cùng một thông điệp và chặn cả phân vùng.
   * Thư gửi hỏng sau khi hết số lần thử được ghi log; tác vụ phát lại ban đêm của bên phát là cơ hội gửi bù.
   */
  async handle<T extends object>(
    topic: KAFKA_TOPIC,
    payload: T,
    build: (event: T) => MailMessage | null,
  ): Promise<MailOutcome> {
    let key = topic as string;
    try {
      if (!payload || typeof payload !== 'object') {
        this.logger.warn(`${topic}: nội dung sự kiện không phải đối tượng, bỏ qua`);
        return 'skipped';
      }
      const mail = build(payload);
      key = dedupKey(topic, payload);
      if (!mail) {
        this.logger.log(`${key}: không cần gửi thư (không có người nhận hoặc trạng thái không có thư)`);
        return 'skipped';
      }
      if (this.inFlight.has(key) || (await this.dedup.wasSent(key))) {
        this.logger.log(`${key}: thư đã gửi trước đó, bỏ qua`);
        return 'duplicate';
      }

      this.inFlight.add(key);
      try {
        const html = this.templates.render(mail);
        const messageId = await retry(() => this.sender.send({ to: mail.to, subject: mail.subject, html }), {
          attempts: this.maxAttempts,
          delayMs: this.retryDelayMs,
          onFailure: (error, attempt) =>
            this.logger.warn(`${key}: gửi lần ${attempt}/${this.maxAttempts} thất bại: ${describeError(error)}`),
        });
        await this.dedup.markSent(key);
        this.logger.log(`${key}: đã gửi "${mail.subject}" tới ${maskEmail(mail.to)} (${messageId})`);
        return 'sent';
      } finally {
        this.inFlight.delete(key);
      }
    } catch (error) {
      this.logger.error(`${key}: không gửi được thư, bỏ qua sau ${this.maxAttempts} lần thử: ${describeError(error)}`);
      return 'failed';
    }
  }
}
