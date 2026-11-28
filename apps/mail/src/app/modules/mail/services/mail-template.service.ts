import { Injectable, OnModuleInit } from '@nestjs/common';
import { promises as fs } from 'fs';
import { join } from 'path';
import { LOGO_CID, MailContext, MailMessage, renderMail } from '../utils/mail-content.util';
import { InlineImage } from './mail-sender.service';

/** Webpack chép `src/assets` vào cạnh main.js, nên lúc chạy template nằm ở `<thư mục main.js>/assets/templates`. */
const ASSET_DIR = join(__dirname, 'assets');
const TEMPLATE_DIR = join(ASSET_DIR, 'templates');
const LOGO_FILE = 'logo-luxberry.png';

@Injectable()
export class MailTemplateService implements OnModuleInit {
  private templates: Record<string, string> = {};
  private logo: Buffer | null = null;

  /** Nạp mọi template và logo một lần lúc khởi động: thiếu tệp thì dịch vụ dừng ngay, không đợi tới sự kiện đầu tiên. */
  async onModuleInit(): Promise<void> {
    const files = (await fs.readdir(TEMPLATE_DIR)).filter((file) => file.endsWith('.ejs'));
    const entries = await Promise.all(
      files.map(
        async (file) => [file.replace(/\.ejs$/, ''), await fs.readFile(join(TEMPLATE_DIR, file), 'utf8')] as const,
      ),
    );
    this.templates = Object.fromEntries(entries);
    this.logo = await fs.readFile(join(ASSET_DIR, LOGO_FILE));
  }

  render(mail: MailMessage, context: MailContext): string {
    return renderMail(this.templates, mail, context);
  }

  /** Ảnh đính kèm inline mà HTML tham chiếu bằng `cid:` (hiện ngay, không cần host ảnh ngoài). */
  inlineImagesOf(html: string): InlineImage[] {
    if (!this.logo || !html.includes(`cid:${LOGO_CID}`)) return [];
    return [{ cid: LOGO_CID, filename: LOGO_FILE, content: this.logo, contentType: 'image/png' }];
  }
}
