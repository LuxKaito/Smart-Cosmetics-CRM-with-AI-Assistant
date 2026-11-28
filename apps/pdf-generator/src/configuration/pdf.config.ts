import { IsNumber, IsString, Min } from 'class-validator';

/** Cấu hình in PDF và thông tin cửa hàng in trên hoá đơn. */
export class PdfConfiguration {
  /**
   * Đường dẫn Chrome/Chromium/Edge cho puppeteer-core (gói không tự tải trình duyệt).
   * Để trống thì dịch vụ tự dò: Chrome rồi Edge trên Windows, /usr/bin/chromium trong container.
   */
  @IsString()
  EXECUTABLE_PATH: string;

  /** Thời gian tối đa cho một lần in (ms), tính cả lúc mở trình duyệt. */
  @IsNumber()
  @Min(1000)
  RENDER_TIMEOUT_MS: number;

  /** Số lần in chạy cùng lúc; mỗi lần mở một trình duyệt riêng nên phải chặn để không cạn bộ nhớ. */
  @IsNumber()
  @Min(1)
  MAX_CONCURRENCY: number;

  @IsString()
  SHOP_NAME: string;

  @IsString()
  SHOP_ADDRESS: string;

  @IsString()
  SHOP_PHONE: string;

  @IsString()
  SHOP_EMAIL: string;

  @IsString()
  SHOP_WEBSITE: string;

  constructor() {
    this.EXECUTABLE_PATH = process.env['PUPPETEER_EXECUTABLE_PATH'] || '';
    this.RENDER_TIMEOUT_MS = Number(process.env['PDF_RENDER_TIMEOUT_MS']) || 30000;
    this.MAX_CONCURRENCY = Number(process.env['PDF_MAX_CONCURRENCY']) || 2;
    this.SHOP_NAME = process.env['SHOP_NAME'] || process.env['MAIL_SENDER_NAME'] || 'LuxBerry Beauty';
    this.SHOP_ADDRESS = process.env['SHOP_ADDRESS'] || '252 Phạm Văn Chiêu, Gò Vấp, TP. Hồ Chí Minh';
    this.SHOP_PHONE = process.env['SHOP_PHONE'] || '';
    this.SHOP_EMAIL = process.env['SHOP_EMAIL'] || '';
    this.SHOP_WEBSITE = process.env['FRONTEND_URL'] || '';
  }
}
