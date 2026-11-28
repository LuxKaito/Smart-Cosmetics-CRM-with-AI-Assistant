import { Injectable, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { promises as fs } from 'fs';
import { join } from 'path';
import { MailContext, MailMessage, renderMail } from '../utils/mail-content.util';

/** Webpack chép `src/assets` vào cạnh main.js, nên lúc chạy template nằm ở `<thư mục main.js>/assets/templates`. */
const TEMPLATE_DIR = join(__dirname, 'assets', 'templates');

@Injectable()
export class MailTemplateService implements OnModuleInit {
  private readonly context: MailContext;
  private templates: Record<string, string> = {};

  constructor(configService: ConfigService) {
    this.context = {
      shopName: configService.get<string>('MAIL_CONFIG.SENDER_NAME') as string,
      frontendUrl: configService.get<string>('MAIL_CONFIG.FRONTEND_URL') as string,
    };
  }

  /** Nạp mọi template một lần lúc khởi động: thiếu thư mục thì dịch vụ dừng ngay, không đợi tới sự kiện đầu tiên. */
  async onModuleInit(): Promise<void> {
    const files = (await fs.readdir(TEMPLATE_DIR)).filter((file) => file.endsWith('.ejs'));
    const entries = await Promise.all(
      files.map(
        async (file) => [file.replace(/\.ejs$/, ''), await fs.readFile(join(TEMPLATE_DIR, file), 'utf8')] as const,
      ),
    );
    this.templates = Object.fromEntries(entries);
  }

  render(mail: MailMessage): string {
    return renderMail(this.templates, mail, this.context);
  }
}
