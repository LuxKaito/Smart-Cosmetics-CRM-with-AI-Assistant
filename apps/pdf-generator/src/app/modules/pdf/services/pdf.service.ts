import { HttpStatus, Injectable, Logger, OnApplicationBootstrap } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { existsSync } from 'fs';
import puppeteer, { Browser } from 'puppeteer-core';
import { ERROR_CODE } from '@common/constants/enum/error-code.enum';
import { rpcError } from '@common/utils/rpc.util';
import { resolveBrowserPath } from '../utils/browser-path.util';

/**
 * Tham số khởi chạy Chromium:
 * - `--no-sandbox`: trong container tiến trình chạy bằng người dùng thường, không có quyền tạo sandbox của Chromium.
 *   Chấp nhận được vì trang chỉ là HTML do chính dịch vụ dựng, đã tắt JavaScript và chặn mọi yêu cầu mạng.
 * - `--disable-dev-shm-usage`: /dev/shm của container mặc định chỉ 64 MB, Chromium dễ sập khi dùng nó.
 */
const BROWSER_ARGS = [
  '--no-sandbox',
  '--disable-setuid-sandbox',
  '--disable-dev-shm-usage',
  '--disable-gpu',
  '--disable-extensions',
  '--no-first-run',
  '--no-default-browser-check',
  '--font-render-hinting=none',
];

@Injectable()
export class PdfService implements OnApplicationBootstrap {
  private readonly logger = new Logger(PdfService.name);
  private readonly timeoutMs: number;
  private readonly maxConcurrency: number;
  private running = 0;
  private readonly waiting: (() => void)[] = [];

  constructor(private readonly configService: ConfigService) {
    this.timeoutMs = this.configService.get<number>('PDF_CONFIG.RENDER_TIMEOUT_MS') as number;
    this.maxConcurrency = this.configService.get<number>('PDF_CONFIG.MAX_CONCURRENCY') as number;
  }

  /**
   * Làm nóng trình duyệt ngay khi dịch vụ chạy: lần in đầu sau khi container khởi động phải nạp Chromium và font từ đĩa
   * (đo được khoảng 29 giây, vượt thời hạn 20 giây order chờ hoá đơn), các lần sau chỉ khoảng 2 giây. In thử một trang
   * trống ở nền, không chặn khởi động; lỗi chỉ ghi log (lần in thật vẫn tự mở trình duyệt như thường).
   */
  onApplicationBootstrap(): void {
    const startedAt = Date.now();
    void this.htmlToPdf('<!DOCTYPE html><html><body>.</body></html>')
      .then(() => this.logger.log(`Đã làm nóng trình duyệt in PDF sau ${Date.now() - startedAt} ms`))
      .catch((error: Error) => this.logger.warn(`Làm nóng trình duyệt in PDF lỗi: ${error.message}`));
  }

  /** In một trang HTML thành PDF khổ A4. Mỗi lần in mở một trình duyệt riêng và luôn đóng lại, kể cả khi lỗi. */
  async htmlToPdf(html: string): Promise<Buffer> {
    await this.acquire();
    let browser: Browser | undefined;
    let timer: NodeJS.Timeout | undefined;
    try {
      const executablePath = this.browserPath();
      const work = (async () => {
        browser = await puppeteer.launch({
          executablePath,
          headless: true,
          args: BROWSER_ARGS,
          timeout: this.timeoutMs,
        });
        const page = await browser.newPage();
        // Hoá đơn là HTML tĩnh: tắt JavaScript và chặn mọi yêu cầu ra ngoài, để dữ liệu khách nhập
        // (tên, địa chỉ) không thể khiến trình duyệt chạy mã hay gọi tới địa chỉ nội bộ.
        await page.setJavaScriptEnabled(false);
        await page.setRequestInterception(true);
        page.on('request', (request) => {
          const url = request.url();
          void (url.startsWith('data:') || url === 'about:blank' ? request.continue() : request.abort());
        });
        await page.setContent(html, { waitUntil: 'load', timeout: this.timeoutMs });
        // Lề trang lấy từ @page trong CSS của template.
        return page.pdf({ format: 'A4', printBackground: true, preferCSSPageSize: true, timeout: this.timeoutMs });
      })();
      const deadline = new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error(`In PDF quá ${this.timeoutMs} ms`)), this.timeoutMs);
      });
      return Buffer.from(await Promise.race([work, deadline]));
    } catch (error) {
      this.logger.error(`In PDF thất bại: ${(error as Error)?.message}`);
      throw rpcError(ERROR_CODE.PDF_RENDER_FAILED, HttpStatus.INTERNAL_SERVER_ERROR);
    } finally {
      clearTimeout(timer);
      // Đóng trình duyệt sau mỗi lần in để không còn tiến trình Chromium treo trong container.
      await (browser as Browser | undefined)
        ?.close()
        .catch((error: Error) => this.logger.warn(`Đóng trình duyệt lỗi: ${error.message}`));
      this.release();
    }
  }

  private browserPath(): string {
    const path = resolveBrowserPath({
      env: { ...process.env, PUPPETEER_EXECUTABLE_PATH: this.configService.get<string>('PDF_CONFIG.EXECUTABLE_PATH') },
      platform: process.platform,
      exists: existsSync,
    });
    if (!path) {
      throw new Error('Không tìm thấy Chrome/Chromium/Edge; hãy đặt biến PUPPETEER_EXECUTABLE_PATH');
    }
    return path;
  }

  /** Hàng đợi đơn giản giới hạn số trình duyệt mở cùng lúc. */
  private acquire(): Promise<void> {
    if (this.running < this.maxConcurrency) {
      this.running += 1;
      return Promise.resolve();
    }
    return new Promise<void>((resolve) => this.waiting.push(resolve));
  }

  private release(): void {
    const next = this.waiting.shift();
    // Chuyển thẳng lượt cho người đang chờ nên không giảm bộ đếm.
    if (next) next();
    else this.running -= 1;
  }
}
