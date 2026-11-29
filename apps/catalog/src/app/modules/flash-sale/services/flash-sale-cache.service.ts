import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { FlashEntry, isFlashApplicable } from '../mappers/flash-sale.mapper';
import { FlashSaleRepository } from '../repositories/flash-sale.repository';

/** Nạp lại định kỳ: số đã bán thay đổi ở mọi đơn, và đợt có thể bắt đầu, kết thúc mà không ai sửa gì. */
export const FLASH_SALE_CACHE_RELOAD_MS = 15_000;

/**
 * Các dòng flash sale của những đợt chưa dừng, chưa kết thúc, giữ trong bộ nhớ để danh sách sản phẩm, chi tiết và ảnh
 * chụp gửi order không phải hỏi database mỗi lần. Nạp lại mỗi 15 giây, ngay sau khi quản trị đổi đợt và sau mỗi lần giữ
 * hoặc trả suất.
 *
 * Bộ nhớ đệm chỉ để HIỂN THỊ và để order quyết định giá: chỗ thật sự trừ suất là câu lệnh có điều kiện trong transaction
 * giữ hàng (StockService), nên số đã bán cũ vài giây không làm bán quá suất. Trạng thái và giá thường được xét lúc đọc
 * (`isFlashApplicable`), nên đợt hết giờ giữa hai lần nạp vẫn về giá thường ngay.
 */
@Injectable()
export class FlashSaleCacheService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(FlashSaleCacheService.name);
  /** Khoá chính sản phẩm -> các dòng (một sản phẩm có thể ở một đợt đang chạy và một đợt sắp tới không chồng giờ). */
  private byProduct = new Map<string, FlashEntry[]>();
  private timer: ReturnType<typeof setInterval> | null = null;
  private running: Promise<void> | null = null;
  private rerun = false;

  constructor(private readonly repository: FlashSaleRepository) {}

  async onModuleInit(): Promise<void> {
    await this.refresh();
    this.timer = setInterval(() => void this.refresh(), FLASH_SALE_CACHE_RELOAD_MS);
    // Không giữ tiến trình sống chỉ vì bộ hẹn giờ này (tắt dịch vụ, chạy test).
    this.timer.unref?.();
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  /**
   * Nạp lại từ database. Lời gọi tới trong lúc đang nạp sẽ chờ thêm MỘT lượt nạp sau lượt hiện tại (lượt đang chạy có thể
   * đã đọc dữ liệu cũ), nên ai `await` xong cũng thấy dữ liệu mới nhất tính từ lúc mình gọi. Lỗi database chỉ ghi log và
   * giữ bản cũ: trang sản phẩm không được hỏng vì flash sale.
   */
  refresh(): Promise<void> {
    if (this.running) {
      this.rerun = true;
      return this.running;
    }
    this.running = (async () => {
      do {
        this.rerun = false;
        await this.loadOnce();
      } while (this.rerun);
    })().finally(() => {
      this.running = null;
    });
    return this.running;
  }

  /**
   * Dòng flash của sản phẩm thuộc đợt đang chạy lúc `now`, null khi không có. Chỉ xét khung giờ; giá thường do bên gọi
   * xét (quy tắc 8) qua `isFlashApplicable`.
   */
  activeEntry(productId: string, now: Date = new Date()): FlashEntry | null {
    const entries = this.byProduct.get(String(productId));
    if (!entries) return null;
    return entries.find((entry) => isFlashApplicable(entry, Number.POSITIVE_INFINITY, now)) ?? null;
  }

  private async loadOnce(): Promise<void> {
    try {
      const entries = await this.repository.findOpenEntries(new Date());
      const next = new Map<string, FlashEntry[]>();
      for (const entry of entries) {
        const list = next.get(entry.productId) ?? [];
        list.push(entry);
        next.set(entry.productId, list);
      }
      this.byProduct = next;
    } catch (error) {
      this.logger.warn(`Không nạp được flash sale, giữ bản đang có: ${(error as Error)?.message ?? error}`);
    }
  }
}
