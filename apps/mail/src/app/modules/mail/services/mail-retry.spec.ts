import { ConfigService } from '@nestjs/config';
import { KAFKA_TOPIC } from '@common/constants/enum/kafka.enum';
import { OrderEvent } from '@common/interfaces/queue/events.interface';
import { buildOrderPaidMail, MailMessage } from '../utils/mail-content.util';
import { isLinkExpired, redactSecretLinks, retryDelayMs } from '../utils/mail-retry.util';
import { MailDedupService } from './mail-dedup.service';
import { MailEventsService } from './mail-events.service';
import { MailRetryEntry, MailRetryStore } from './mail-retry.store';
import { MailRetryScheduler } from './mail-retry.scheduler';
import { MailSenderService } from './mail-sender.service';
import { MailTemplateService } from './mail-template.service';
import { ShopSettingsClient } from './shop-settings.client';

jest.mock('nodemailer', () => ({ createTransport: () => ({ sendMail: jest.fn(), close: jest.fn() }) }));
jest.mock('@nestjs/cache-manager', () => ({ CACHE_MANAGER: 'CACHE_MANAGER' }));

const BASE_MS = 60_000;
const CONFIG: Record<string, unknown> = {
  'MAIL_CONFIG.MAX_ATTEMPTS': 1,
  'MAIL_CONFIG.RETRY_DELAY_MS': 0,
  'MAIL_CONFIG.SENDER_NAME': 'Cửa hàng',
  'MAIL_CONFIG.FRONTEND_URL': 'http://localhost:3000',
  'MAIL_CONFIG.RETRY_QUEUE_MAX_ATTEMPTS': 4,
  'MAIL_CONFIG.RETRY_QUEUE_BASE_DELAY_MS': BASE_MS,
  'MAIL_CONFIG.RETRY_QUEUE_MAX_DELAY_MS': 3_600_000,
  'MAIL_CONFIG.RETRY_QUEUE_POLL_MS': 30_000,
};
const config = { get: (key: string) => CONFIG[key] } as unknown as ConfigService;

const order = {
  orderCode: 'DH000123',
  customerEmail: 'lan@example.test',
  customerName: 'Lan',
  items: [],
} as unknown as OrderEvent;

/** Hàng đợi trong bộ nhớ có cùng ngữ nghĩa với bản Redis (ZSET theo thời điểm đến hạn + bản ghi theo id). */
class MemoryRetryStore extends MailRetryStore {
  readonly due = new Map<string, number>();
  readonly entries = new Map<string, MailRetryEntry>();
  readonly dead = new Map<string, MailRetryEntry>();
  failNext = false;

  async enqueue(entry: MailRetryEntry, dueAt: number): Promise<boolean> {
    if (this.failNext) throw new Error('Redis down');
    if (this.entries.has(entry.id)) return false;
    this.entries.set(entry.id, entry);
    this.due.set(entry.id, dueAt);
    return true;
  }
  async reschedule(entry: MailRetryEntry, dueAt: number): Promise<void> {
    this.entries.set(entry.id, entry);
    this.due.set(entry.id, dueAt);
  }
  async claimDue(now: number, leaseMs: number, limit: number): Promise<MailRetryEntry[]> {
    const ids = [...this.due]
      .filter(([, at]) => at <= now)
      .slice(0, limit)
      .map(([id]) => id);
    ids.forEach((id) => this.due.set(id, now + leaseMs));
    return ids.map((id) => this.entries.get(id) as MailRetryEntry);
  }
  async complete(id: string): Promise<void> {
    this.due.delete(id);
    this.entries.delete(id);
  }
  async markDead(entry: MailRetryEntry): Promise<void> {
    await this.complete(entry.id);
    this.dead.set(entry.id, entry);
  }
}

const setup = () => {
  let now = Date.parse('2026-12-01T03:00:00.000Z');
  jest.spyOn(Date, 'now').mockImplementation(() => now);
  const sender = { send: jest.fn(async (): Promise<string> => '<1@test>') };
  const templates = { render: (mail: MailMessage) => `<p>${mail.subject}</p>`, inlineImagesOf: () => [] };
  const sent = new Set<string>();
  const dedup = {
    wasSent: jest.fn(async (key: string) => sent.has(key)),
    markSent: jest.fn(async (key: string) => void sent.add(key)),
  };
  const store = new MemoryRetryStore();
  const service = new MailEventsService(
    sender as unknown as MailSenderService,
    templates as unknown as MailTemplateService,
    dedup as unknown as MailDedupService,
    { get: jest.fn(async () => null) } as unknown as ShopSettingsClient,
    config,
    store,
  );
  const scheduler = new MailRetryScheduler(service, store, config);
  return { service, scheduler, store, sender, dedup, advance: (ms: number) => (now += ms), now: () => now };
};

afterEach(() => jest.restoreAllMocks());

describe('retryDelayMs (giãn cách gửi lại theo cấp số nhân)', () => {
  it('lần thử thứ n chờ base × 2^(n-1), không quá trần', () => {
    expect(retryDelayMs(1, 60_000, 3_600_000)).toBe(60_000);
    expect(retryDelayMs(2, 60_000, 3_600_000)).toBe(120_000);
    expect(retryDelayMs(4, 60_000, 3_600_000)).toBe(480_000);
    expect(retryDelayMs(30, 60_000, 3_600_000)).toBe(3_600_000);
  });
});

describe('MailEventsService.handle: hết lần thử trong tiến trình thì xếp vào hàng đợi bền', () => {
  it('SMTP lỗi: lưu sự kiện vào hàng đợi (khoá = khoá chống trùng), hẹn sau base ms; Kafka commit không làm mất thư', async () => {
    const { service, store, sender, now } = setup();
    sender.send.mockRejectedValueOnce(new Error('ECONNREFUSED'));

    await expect(service.handle(KAFKA_TOPIC.ORDER_PAID, order, buildOrderPaidMail)).resolves.toBe('retry_scheduled');

    const entry = store.entries.get('order-paid:DH000123');
    expect(entry).toMatchObject({ topic: KAFKA_TOPIC.ORDER_PAID, payload: order, attempts: 1 });
    expect(entry?.lastError).toContain('ECONNREFUSED');
    expect(store.due.get('order-paid:DH000123')).toBe(now() + BASE_MS);
  });

  it('Kafka giao lại cùng sự kiện khi thư đang chờ gửi lại: không tạo bản ghi thứ hai, giữ số lần đã thử', async () => {
    const { service, store, sender } = setup();
    sender.send.mockRejectedValue(new Error('ETIMEDOUT'));
    await service.handle(KAFKA_TOPIC.ORDER_PAID, order, buildOrderPaidMail);
    await store.reschedule({ ...(store.entries.get('order-paid:DH000123') as MailRetryEntry), attempts: 3 }, 1);
    await service.handle(KAFKA_TOPIC.ORDER_PAID, order, buildOrderPaidMail);
    expect(store.entries.size).toBe(1);
    expect(store.entries.get('order-paid:DH000123')?.attempts).toBe(3);
  });

  it('không ghi được hàng đợi (Redis lỗi): trả failed, không ném lỗi (ném sẽ chặn phân vùng Kafka)', async () => {
    const { service, store, sender } = setup();
    sender.send.mockRejectedValueOnce(new Error('ECONNREFUSED'));
    store.failNext = true;
    await expect(service.handle(KAFKA_TOPIC.ORDER_PAID, order, buildOrderPaidMail)).resolves.toBe('failed');
  });
});

describe('MailRetryScheduler', () => {
  it('chưa tới hạn thì không gửi; tới hạn thì gửi lại, đánh dấu đã gửi và xoá khỏi hàng đợi', async () => {
    const { service, scheduler, store, sender, dedup, advance } = setup();
    sender.send.mockRejectedValueOnce(new Error('ECONNREFUSED'));
    await service.handle(KAFKA_TOPIC.ORDER_PAID, order, buildOrderPaidMail);

    advance(BASE_MS - 1);
    await scheduler.runOnce();
    expect(sender.send).toHaveBeenCalledTimes(1);

    advance(1);
    await scheduler.runOnce();
    expect(sender.send).toHaveBeenCalledTimes(2);
    expect(dedup.markSent).toHaveBeenCalledWith('order-paid:DH000123');
    expect(store.entries.size).toBe(0);
    expect(scheduler.stats.recovered).toBe(1);
  });

  it('thư đã gửi rồi (Kafka giao lại thành công trước đó): không gửi lần hai, chỉ xoá khỏi hàng đợi', async () => {
    const { service, scheduler, store, sender, advance } = setup();
    sender.send.mockRejectedValueOnce(new Error('ECONNREFUSED'));
    await service.handle(KAFKA_TOPIC.ORDER_PAID, order, buildOrderPaidMail);
    await service.handle(KAFKA_TOPIC.ORDER_PAID, order, buildOrderPaidMail); // giao lại, lần này SMTP chạy
    expect(sender.send).toHaveBeenCalledTimes(2);

    advance(BASE_MS);
    await scheduler.runOnce();
    expect(sender.send).toHaveBeenCalledTimes(2);
    expect(store.entries.size).toBe(0);
  });

  it('gửi lại vẫn lỗi: hẹn lần sau với khoảng chờ gấp đôi; tới số lần tối đa thì chuyển sang "chết", ghi log lỗi', async () => {
    const { service, scheduler, store, sender, advance, now } = setup();
    const error = jest.spyOn((scheduler as unknown as { logger: { error: () => void } }).logger, 'error');
    sender.send.mockRejectedValue(new Error('535 auth failed'));
    await service.handle(KAFKA_TOPIC.ORDER_PAID, order, buildOrderPaidMail); // lần 1

    advance(BASE_MS);
    await scheduler.runOnce(); // lần 2
    expect(store.entries.get('order-paid:DH000123')?.attempts).toBe(2);
    expect(store.due.get('order-paid:DH000123')).toBe(now() + 2 * BASE_MS);

    advance(2 * BASE_MS);
    await scheduler.runOnce(); // lần 3
    advance(4 * BASE_MS);
    await scheduler.runOnce(); // lần 4 = tối đa

    expect(store.entries.size).toBe(0);
    expect(store.dead.get('order-paid:DH000123')).toMatchObject({ attempts: 4 });
    expect(scheduler.stats.dead).toBe(1);
    expect(error).toHaveBeenCalledWith(expect.stringContaining('mail_retry_dead'));
    expect(sender.send).toHaveBeenCalledTimes(4);
  });

  it('hai lượt chạy chồng nhau không gửi trùng', async () => {
    const { service, scheduler, sender, advance } = setup();
    sender.send.mockRejectedValueOnce(new Error('ECONNREFUSED'));
    await service.handle(KAFKA_TOPIC.ORDER_PAID, order, buildOrderPaidMail);
    advance(BASE_MS);
    await Promise.all([scheduler.runOnce(), scheduler.runOnce()]);
    expect(sender.send).toHaveBeenCalledTimes(2);
  });
});

describe('liên kết có mã bí mật trong hàng đợi gửi lại', () => {
  const reset = (expiresAt: string): MailRetryEntry => ({
    id: 'password-reset-requested:abc',
    topic: KAFKA_TOPIC.PASSWORD_RESET_REQUESTED,
    payload: { email: 'a@example.test', name: 'A', resetUrl: 'http://x/reset-password?token=SECRET', expiresAt },
    attempts: 1,
    lastError: 'ECONNREFUSED',
    firstFailedAt: '2026-12-01T03:00:00.000Z',
  });

  it('redactSecretLinks bỏ liên kết xác thực / đặt lại mật khẩu, giữ người nhận', () => {
    const redacted = redactSecretLinks(reset('2026-12-01T03:30:00.000Z'));
    expect(JSON.stringify(redacted)).not.toContain('SECRET');
    expect(redacted.payload).toMatchObject({ email: 'a@example.test', resetUrl: '[đã xoá]' });
    expect(redactSecretLinks({ payload: { verifyUrl: null } }).payload).toEqual({ verifyUrl: null });
  });

  it('isLinkExpired chỉ đúng khi expiresAt đã qua', () => {
    const now = Date.parse('2026-12-01T03:30:00.000Z');
    expect(isLinkExpired({ expiresAt: '2026-12-01T03:30:00.000Z' }, now)).toBe(true);
    expect(isLinkExpired({ expiresAt: '2026-12-01T03:31:00.000Z' }, now)).toBe(false);
    expect(isLinkExpired({ orderCode: 'DH1' }, now)).toBe(false);
  });

  it('thư đặt lại mật khẩu đã hết hạn: không gửi lại, vào danh sách "chết" không còn liên kết', async () => {
    const { scheduler, store, sender, now } = setup();
    await store.enqueue(reset(new Date(now() - 1).toISOString()), now());
    await scheduler.runOnce();
    expect(sender.send).not.toHaveBeenCalled();
    expect(store.entries.size).toBe(0);
    expect(JSON.stringify(store.dead.get('password-reset-requested:abc'))).not.toContain('SECRET');
    expect(scheduler.stats.expired).toBe(1);
  });

  it('hết số lần thử: bản lưu trong danh sách "chết" không còn liên kết', async () => {
    const { scheduler, store, sender, now } = setup();
    sender.send.mockRejectedValue(new Error('535 auth failed'));
    await store.enqueue({ ...reset(new Date(now() + 3_600_000).toISOString()), attempts: 3 }, now());
    await scheduler.runOnce();
    expect(store.dead.get('password-reset-requested:abc')).toMatchObject({ attempts: 4 });
    expect(JSON.stringify(store.dead.get('password-reset-requested:abc'))).not.toContain('SECRET');
  });
});
