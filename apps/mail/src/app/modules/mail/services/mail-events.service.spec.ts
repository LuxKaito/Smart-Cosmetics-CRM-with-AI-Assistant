import { readdirSync, readFileSync } from 'fs';
import { join } from 'path';
import { ConfigService } from '@nestjs/config';
import { KAFKA_TOPIC } from '@common/constants/enum/kafka.enum';
import { ShopSettingsDto } from '@common/interfaces/gateway/settings/settings.dto';
import { AppointmentNotificationEvent } from '@common/interfaces/queue/events.interface';
import { buildAppointmentMail, LOGO_CID, MailContext, MailMessage, renderMail } from '../utils/mail-content.util';
import { MailDedupService } from './mail-dedup.service';
import { MailEventsService } from './mail-events.service';
import { MailRetryStore } from './mail-retry.store';
import { MailSenderService, OutgoingMail } from './mail-sender.service';
import { MailTemplateService } from './mail-template.service';
import { ShopSettingsClient } from './shop-settings.client';

const sendMail = jest.fn<Promise<{ messageId: string }>, [Record<string, unknown>]>(async () => ({
  messageId: '<1@test>',
}));
jest.mock('nodemailer', () => ({ createTransport: () => ({ sendMail, close: jest.fn() }) }));
// @nestjs/cache-manager chỉ có bản ESM (Jest không nạp được); MailDedupService ở đây là bản giả nên chỉ cần hằng inject.
jest.mock('@nestjs/cache-manager', () => ({ CACHE_MANAGER: 'CACHE_MANAGER' }));

const TEMPLATE_DIR = join(__dirname, '..', '..', '..', '..', 'assets', 'templates');
const TEMPLATES = Object.fromEntries(
  readdirSync(TEMPLATE_DIR)
    .filter((file) => file.endsWith('.ejs'))
    .map((file) => [file.replace(/\.ejs$/, ''), readFileSync(join(TEMPLATE_DIR, file), 'utf8')]),
);

const CONFIG: Record<string, unknown> = {
  'MAIL_CONFIG.MAX_ATTEMPTS': 1,
  'MAIL_CONFIG.RETRY_DELAY_MS': 0,
  'MAIL_CONFIG.SENDER_NAME': 'Cửa hàng',
  'MAIL_CONFIG.SENDER_EMAIL': 'smtp-account@example.test',
  'MAIL_CONFIG.FRONTEND_URL': 'http://localhost:3000',
};
const config = { get: (key: string) => CONFIG[key] } as unknown as ConfigService;

const SETTINGS = {
  shop: {
    name: 'LuxBerry Beauty',
    address: '225 Đường Phạm Văn Chiêu',
    hotline: '19006750',
    email: 'shop@example.test',
    mapsUrl: 'https://maps.example.test/luxberry',
    openingHours: '08:00 - 22:00',
    websiteUrl: 'http://localhost:3000',
  },
} as ShopSettingsDto;

const event: AppointmentNotificationEvent = {
  outboxId: 7,
  kind: 'confirmed',
  appointmentId: 'LH-20261206-001',
  customerCode: 'KH0401',
  customerName: 'Lan',
  email: 'lan@example.test',
  serviceName: 'Soi da',
  startsAt: '2026-12-06T09:00:00+07:00',
  endsAt: '2026-12-06T09:30:00+07:00',
  previousStartsAt: null,
  previousEndsAt: null,
  note: null,
  cancelReason: null,
  cancelledBy: null,
};

const setup = (settings: ShopSettingsDto | null) => {
  const sender = { send: jest.fn<Promise<string>, [OutgoingMail]>(async () => '<1@test>') };
  const logo = Buffer.from('png');
  const templates = {
    render: (mail: MailMessage, context: MailContext) => renderMail(TEMPLATES, mail, context),
    inlineImagesOf: (html: string) =>
      html.includes(`cid:${LOGO_CID}`)
        ? [{ cid: LOGO_CID, filename: 'logo.png', content: logo, contentType: 'image/png' }]
        : [],
  };
  const dedup = { wasSent: jest.fn(async () => false), markSent: jest.fn(async () => undefined) };
  const shopSettings = { get: jest.fn(async () => settings) };
  const service = new MailEventsService(
    sender as unknown as MailSenderService,
    templates as unknown as MailTemplateService,
    dedup as unknown as MailDedupService,
    shopSettings as unknown as ShopSettingsClient,
    config,
    { enqueue: jest.fn(async () => true) } as unknown as MailRetryStore,
  );
  return { service, sender, dedup };
};

describe('MailEventsService: người gửi, Reply-To, logo theo cài đặt cửa hàng', () => {
  it('có cài đặt: tên người gửi = shop.name, Reply-To = shop.email, đính kèm logo inline, khoá theo outboxId', async () => {
    const { service, sender, dedup } = setup(SETTINGS);
    await expect(service.handle(KAFKA_TOPIC.APPOINTMENT_NOTIFICATION, event, buildAppointmentMail)).resolves.toBe(
      'sent',
    );
    const mail = sender.send.mock.calls[0][0];
    expect(mail).toMatchObject({ to: 'lan@example.test', fromName: 'LuxBerry Beauty', replyTo: 'shop@example.test' });
    expect(mail.inlineImages).toEqual([expect.objectContaining({ cid: LOGO_CID })]);
    expect(dedup.markSent).toHaveBeenCalledWith('appointment-notification:booking:7');
  });

  it('sự kiện của outbox booking: khoá chống trùng appointment-notification:booking:<outboxId>', async () => {
    const { service, dedup } = setup(SETTINGS);
    const booking: AppointmentNotificationEvent = { ...event, kind: 'reminder', outboxSource: 'booking' };
    await expect(service.handle(KAFKA_TOPIC.APPOINTMENT_NOTIFICATION, booking, buildAppointmentMail)).resolves.toBe(
      'sent',
    );
    expect(dedup.wasSent).toHaveBeenCalledWith('appointment-notification:booking:7');
    expect(dedup.markSent).toHaveBeenCalledWith('appointment-notification:booking:7');
  });

  it('chưa đọc được cài đặt: thư vẫn gửi với tên mặc định, không có Reply-To', async () => {
    const { service, sender } = setup(null);
    await expect(service.handle(KAFKA_TOPIC.APPOINTMENT_NOTIFICATION, event, buildAppointmentMail)).resolves.toBe(
      'sent',
    );
    const mail = sender.send.mock.calls[0][0];
    expect(mail.fromName).toBe('Cửa hàng');
    expect(mail.replyTo).toBeNull();
    expect(mail.subject).toContain('· Cửa hàng');
  });
});

describe('MailSenderService', () => {
  it('From = tên cửa hàng + MAIL_SENDER_EMAIL, Reply-To, ảnh cid; bản chữ thuần không còn mã HTML', async () => {
    sendMail.mockClear();
    const sender = new MailSenderService(config);
    const context: MailContext = {
      shopName: 'LuxBerry Beauty',
      frontendUrl: 'http://localhost:3000',
      shopAddress: '225 Đường Phạm Văn Chiêu',
      shopHotline: '19006750',
      shopEmail: 'shop@example.test',
      mapsUrl: 'https://maps.example.test/luxberry',
    };
    const message = buildAppointmentMail(event, context) as MailMessage;
    const image = { cid: LOGO_CID, filename: 'logo.png', content: Buffer.from('png'), contentType: 'image/png' };
    await sender.send({
      to: message.to,
      subject: message.subject,
      html: renderMail(TEMPLATES, message, context),
      fromName: context.shopName,
      replyTo: context.shopEmail,
      inlineImages: [image],
    });

    const options = sendMail.mock.calls[0][0];
    expect(options['from']).toEqual({ name: 'LuxBerry Beauty', address: 'smtp-account@example.test' });
    expect(options['replyTo']).toBe('shop@example.test');
    expect(options['attachments']).toEqual([image]);
    const text = String(options['text']);
    expect(text).toContain('Xem chi tiết lịch hẹn →');
    expect(text).not.toMatch(/&[#a-z0-9]+;/i);
  });

  it('không có Reply-To thì không đặt trường này', async () => {
    sendMail.mockClear();
    const sender = new MailSenderService(config);
    await sender.send({ to: 'a@example.test', subject: 'S', html: '<p>x</p>', fromName: 'Cửa hàng', replyTo: null });
    expect(sendMail.mock.calls[0][0]).not.toHaveProperty('replyTo');
  });
});
