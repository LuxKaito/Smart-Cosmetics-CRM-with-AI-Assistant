import { Injectable, Logger, OnModuleDestroy } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createTransport, Transporter } from 'nodemailer';

/** Ảnh đính kèm inline, HTML tham chiếu bằng `<img src="cid:...">`. */
export interface InlineImage {
  cid: string;
  filename: string;
  content: Buffer;
  contentType: string;
}

export interface OutgoingMail {
  to: string;
  subject: string;
  html: string;
  /** Tên người gửi (`shop.name` của cài đặt cửa hàng); địa chỉ người gửi luôn là MAIL_SENDER_EMAIL. */
  fromName: string;
  /** Email liên hệ của cửa hàng; không có (chưa đọc được cài đặt) thì không đặt Reply-To. */
  replyTo?: string | null;
  inlineImages?: InlineImage[];
}

/**
 * Thời gian chờ của kết nối SMTP. Mặc định của nodemailer tính bằng phút; consumer Kafka đang chờ hàm xử lý trả về,
 * nên phải cắt sớm để ba lần thử vẫn nằm trong thời hạn phiên của consumer (sessionTimeout ở main.ts).
 */
const CONNECTION_TIMEOUT_MS = 5000;
const SOCKET_TIMEOUT_MS = 8000;

/** Gửi thư qua SMTP bằng nodemailer. Chỉ gửi một lần; việc thử lại do nơi gọi quyết định. */
@Injectable()
export class MailSenderService implements OnModuleDestroy {
  private readonly logger = new Logger(MailSenderService.name);
  private readonly transporter: Transporter;
  private readonly senderEmail: string;

  constructor(configService: ConfigService) {
    const user = configService.get<string>('MAIL_CONFIG.USER');
    const pass = configService.get<string>('MAIL_CONFIG.PASS');
    this.transporter = createTransport({
      host: configService.get<string>('MAIL_CONFIG.HOST'),
      port: configService.get<number>('MAIL_CONFIG.PORT'),
      secure: configService.get<boolean>('MAIL_CONFIG.SECURE'),
      // Mailpit không yêu cầu đăng nhập; gửi thông tin đăng nhập rỗng sẽ bị một số máy chủ từ chối.
      auth: user ? { user, pass } : undefined,
      connectionTimeout: CONNECTION_TIMEOUT_MS,
      greetingTimeout: CONNECTION_TIMEOUT_MS,
      socketTimeout: SOCKET_TIMEOUT_MS,
    });
    this.senderEmail = configService.get<string>('MAIL_CONFIG.SENDER_EMAIL') as string;
  }

  async send(mail: OutgoingMail): Promise<string> {
    const info = await this.transporter.sendMail({
      // Dạng đối tượng: nodemailer tự mã hoá tên có dấu hoặc ký tự đặc biệt (tên do admin sửa trên trang Cài đặt).
      from: { name: mail.fromName, address: this.senderEmail },
      ...(mail.replyTo ? { replyTo: mail.replyTo } : {}),
      to: mail.to,
      subject: mail.subject,
      html: mail.html,
      // Bản chữ thuần cho trình đọc thư không hiển thị HTML.
      text: MailSenderService.toText(mail.html),
      // Ảnh có cid được nodemailer đặt vào multipart/related và đánh dấu inline.
      attachments: (mail.inlineImages ?? []).map((image) => ({ ...image })),
    });
    return String(info.messageId ?? '');
  }

  onModuleDestroy(): void {
    this.transporter.close();
  }

  private static toText(html: string): string {
    return html
      .replace(/<(style|head)[\s\S]*?<\/\1>/gi, '')
      .replace(/<a\s[^>]*href="([^"]*)"[^>]*>([\s\S]*?)<\/a>/gi, '$2 ($1)')
      .replace(/<\/(p|tr|div|table)>|<br\s*\/?>/gi, '\n')
      .replace(/<[^>]+>/g, '')
      .replace(/&amp;/g, '&')
      .replace(/&lt;/g, '<')
      .replace(/&gt;/g, '>')
      .replace(/&#34;|&quot;/g, '"')
      .replace(/&#39;/g, "'")
      .replace(/&nbsp;/g, ' ')
      .replace(/&#(\d+);/g, (_, code: string) => String.fromCodePoint(Number(code)))
      .replace(/[ \t]+/g, ' ')
      .replace(/\n\s*\n+/g, '\n\n')
      .trim();
  }
}
