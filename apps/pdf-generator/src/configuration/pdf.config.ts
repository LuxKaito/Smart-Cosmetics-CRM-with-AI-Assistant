import { IsNumber, IsString, Min } from 'class-validator';

/**
 * Cấu hình in PDF. Thông tin cửa hàng in trên hoá đơn không nằm ở đây: order gửi kèm mỗi yêu cầu (`shop`), lấy từ
 * cài đặt cửa hàng của catalog.
 */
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

  constructor() {
    this.EXECUTABLE_PATH = process.env['PUPPETEER_EXECUTABLE_PATH'] || '';
    this.RENDER_TIMEOUT_MS = Number(process.env['PDF_RENDER_TIMEOUT_MS']) || 30000;
    this.MAX_CONCURRENCY = Number(process.env['PDF_MAX_CONCURRENCY']) || 2;
  }
}
