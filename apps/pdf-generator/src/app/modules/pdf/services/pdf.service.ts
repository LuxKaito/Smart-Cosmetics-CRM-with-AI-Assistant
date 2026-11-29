import { HttpStatus, Injectable, Logger, OnApplicationBootstrap, OnModuleDestroy } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { existsSync } from 'fs';
import puppeteer, { Browser, Page } from 'puppeteer-core';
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
export class PdfService implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly logger = new Logger(PdfService.name);
  private readonly timeoutMs: number;
  private readonly maxConcurrency: number;
  private running = 0;
  private readonly waiting: (() => void)[] = [];
  /** Một trình duyệt dùng chung, mở sẵn và giữ chạy; mỗi lần in chỉ mở một tab riêng. */
  private browser: Promise<Browser> | null = null;

  constructor(private readonly configService: ConfigService) {
    this.timeoutMs = this.configService.get<number>('PDF_CONFIG.RENDER_TIMEOUT_MS') as number;
    this.maxConcurrency = this.configService.get<number>('PDF_CONFIG.MAX_CONCURRENCY') as number;
  }

  /**
   * Mở sẵn trình duyệt ngay khi dịch vụ chạy. Trước đây mỗi lần in mở Chromium mới rồi đóng: lần mở mất 25–29 giây khi
   * máy thiếu RAM (file Chromium bị đẩy khỏi bộ nhớ), vượt thời hạn 20 giây order chờ hoá đơn. Giữ một trình duyệt
   * chạy sẵn thì mỗi lần in chỉ còn mở tab (khoảng 1–2 giây). Không chặn khởi động; lỗi chỉ ghi log.
   */
  onApplicationBootstrap(): void {
    const startedAt = Date.now();
    void this.getBrowser()
      .then(() => this.logger.log(`Đã mở sẵn trình duyệt in PDF sau ${Date.now() - startedAt} ms`))
      .catch((error: Error) => this.logger.warn(`Mở sẵn trình duyệt in PDF lỗi: ${error.message}`));
  }

  async onModuleDestroy(): Promise<void> {
    const browser = await this.browser?.catch(() => null);
    this.browser = null;
    await browser?.close().catch(() => undefined);
  }

  /** In một trang HTML thành PDF khổ A4 trong một tab riêng của trình duyệt dùng chung; tab luôn được đóng, kể cả khi lỗi. */
  async htmlToPdf(html: string): Promise<Buffer> {
    await this.acquire();
    let page: Page | undefined;
    let timer: NodeJS.Timeout | undefined;
    try {
      const work = (async () => {
        page = await (await this.getBrowser()).newPage();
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
      await (page as Page | undefined)
        ?.close()
        .catch((error: Error) => this.logger.warn(`Đóng tab in PDF lỗi: ${error.message}`));
      this.release();
    }
  }

  /** Trình duyệt dùng chung; mở lại nếu chưa có, lần mở trước lỗi, hoặc tiến trình Chromium đã sập / ngắt kết nối. */
  private async getBrowser(): Promise<Browser> {
    if (this.browser) {
      const current = await this.browser.catch(() => null);
      if (current?.connected) return current;
      this.browser = null;
    }
    const launching = puppeteer
      .launch({ executablePath: this.browserPath(), headless: true, args: BROWSER_ARGS, timeout: this.timeoutMs })
      .then((browser) => {
        browser.on('disconnected', () => {
          if (this.browser === launching) this.browser = null;
          this.logger.warn('Trình duyệt in PDF đã ngắt kết nối; lần in sau sẽ mở lại');
        });
        return browser;
      });
    this.browser = launching;
    launching.catch(() => {
      if (this.browser === launching) this.browser = null;
    });
    return launching;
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

  /** Hàng đợi đơn giản giới hạn số tab in cùng lúc. */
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
