import { Injectable, Logger, OnModuleDestroy } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { StoreGateway } from './store.gateway';

/** Đường nội bộ của chatbot cập nhật node Product (thuộc tính, quan hệ, vector) cho các mã đã đổi, không xoá đồ thị. */
export const KG_PRODUCTS_PATH = '/api/v1/internal/kg/products';

/** Kết quả chatbot trả về: số node đã cập nhật, số sản phẩm chuyển sang ngừng bán, mã không có trong bảng products. */
export interface KgRefreshResponse {
  updated: number;
  deactivated: number;
  missing: string[];
}

export type KgPostResult =
  | { kind: 'ok'; response: KgRefreshResponse }
  /** 404/501: chatbot chưa có đường này (đang được làm ở repo chatbot). */
  | { kind: 'unavailable'; status: number }
  | { kind: 'failed'; reason: string };

export interface KgPushSummary {
  pushed: number;
  updated: number;
  deactivated: number;
  missing: string[];
  /** Mã chưa gửi được (chatbot chưa có đường này hoặc lỗi); chạy lại lệnh để gửi. */
  notPushed: string[];
  unavailable: boolean;
}

/** Chatbot chưa có đường cập nhật đồ thị thì chỉ thử lại sau khoảng này, để không gọi vô ích mỗi 30 giây. */
const UNAVAILABLE_PROBE_MS = 5 * 60_000;
/** Lấy token mới khi token đang giữ còn dưới khoảng này. */
const TOKEN_MARGIN_MS = 30_000;

/**
 * Báo chatbot cập nhật đồ thị tri thức (Neo4j) cho các sản phẩm vừa ghi vào bảng products (Task 3.4, G5).
 * - Gom mã theo lô: gửi mỗi 30 giây, hoặc ngay khi đủ 100 mã.
 * - Gửi lỗi thì GIỮ mã lại cho lần sau (tập hợp theo mã nên không phình quá số sản phẩm).
 * - Chatbot trả 404/501 (chưa triển khai đường này): ghi cảnh báo MỘT lần, không làm hỏng hay chặn việc đồng bộ.
 * - Mã nằm trong bộ nhớ: dịch vụ khởi động lại thì mất phần đang chờ; `nx run ai-bridge:resync-products` gửi lại toàn bộ.
 */
@Injectable()
export class KgRefreshService implements OnModuleDestroy {
  private readonly logger = new Logger(KgRefreshService.name);
  private readonly baseUrl: string;
  private readonly flushSize: number;
  private readonly intervalMs: number;
  private readonly httpTimeoutMs: number;
  private readonly pending = new Set<string>();
  private timer: NodeJS.Timeout | null = null;
  private flushing: Promise<void> | null = null;
  private token: { value: string; expiresAt: number } | null = null;
  private warnedUnavailable = false;
  private probeAfter = 0;

  constructor(
    private readonly store: StoreGateway,
    configService: ConfigService,
  ) {
    this.baseUrl = configService.get<string>('CHATBOT_API.URL') as string;
    this.flushSize = configService.get<number>('CHATBOT_API.KG_FLUSH_SIZE') ?? 100;
    this.intervalMs = configService.get<number>('CHATBOT_API.KG_FLUSH_INTERVAL_MS') ?? 30_000;
    this.httpTimeoutMs = configService.get<number>('CHATBOT_API.HTTP_TIMEOUT_MS') ?? 300_000;
  }

  /** Bật gửi định kỳ. Chỉ gọi ở chế độ chạy dịch vụ (main.ts), không gọi khi chạy lệnh một lần. */
  start(): void {
    if (this.timer) return;
    this.timer = setInterval(() => void this.flush(), this.intervalMs);
    this.timer.unref();
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  /** Số mã đang chờ gửi. */
  get size(): number {
    return this.pending.size;
  }

  enqueue(code: string): void {
    this.pending.add(code);
    if (this.pending.size >= this.flushSize) void this.flush();
  }

  /** Gửi các mã đang chờ theo lô; chỉ một lượt gửi chạy tại một thời điểm. Không bao giờ ném lỗi. */
  flush(): Promise<void> {
    if (!this.flushing) {
      this.flushing = this.drain()
        .catch((error: Error) => this.logger.warn(`Gửi cập nhật đồ thị thất bại: ${error.message}`))
        .finally(() => {
          this.flushing = null;
        });
    }
    return this.flushing;
  }

  /**
   * Gửi một danh sách mã (lệnh resync-products) theo lô `batchSize` (mặc định KG_FLUSH_SIZE, như gửi định kỳ), chờ xong mới trả. Dừng ở lô đầu tiên bị từ chối:
   * các mã còn lại trả về trong notPushed để bên gọi báo cáo, không đưa vào hàng chờ (tiến trình lệnh sắp thoát).
   */
  async pushCodes(codes: string[], batchSize = this.flushSize): Promise<KgPushSummary> {
    const summary: KgPushSummary = {
      pushed: 0,
      updated: 0,
      deactivated: 0,
      missing: [],
      notPushed: [],
      unavailable: false,
    };
    for (let index = 0; index < codes.length; index += batchSize) {
      const batch = codes.slice(index, index + batchSize);
      const result = await this.post(batch);
      if (result.kind !== 'ok') {
        summary.unavailable = result.kind === 'unavailable';
        summary.notPushed = codes.slice(index);
        this.logger.warn(
          result.kind === 'unavailable'
            ? `Chatbot trả ${result.status} cho ${KG_PRODUCTS_PATH} (chưa triển khai): ${summary.notPushed.length} mã chưa gửi`
            : `Gửi cập nhật đồ thị thất bại (${result.reason}): ${summary.notPushed.length} mã chưa gửi`,
        );
        break;
      }
      summary.pushed += batch.length;
      summary.updated += result.response.updated;
      summary.deactivated += result.response.deactivated;
      summary.missing.push(...result.response.missing);
    }
    return summary;
  }

  private async drain(): Promise<void> {
    while (this.pending.size > 0) {
      if (Date.now() < this.probeAfter) return;
      // Lấy lô ra khỏi hàng chờ TRƯỚC khi gửi: mã được xếp lại trong lúc đang gửi (sản phẩm vừa đổi tiếp) vẫn nằm
      // trong hàng chờ cho lần sau; gửi không thành thì trả cả lô về hàng chờ.
      const batch = [...this.pending].slice(0, this.flushSize);
      batch.forEach((code) => this.pending.delete(code));
      const result = await this.post(batch);
      if (result.kind !== 'ok') batch.forEach((code) => this.pending.add(code));

      if (result.kind === 'unavailable') {
        this.probeAfter = Date.now() + UNAVAILABLE_PROBE_MS;
        if (!this.warnedUnavailable) {
          this.warnedUnavailable = true;
          this.logger.warn(
            `Chatbot trả ${result.status} cho ${KG_PRODUCTS_PATH}: đường cập nhật đồ thị chưa triển khai. ` +
              `Giữ ${this.pending.size} mã, thử lại mỗi ${UNAVAILABLE_PROBE_MS / 60_000} phút (chỉ báo một lần).`,
          );
        }
        return;
      }
      if (result.kind === 'failed') {
        this.logger.warn(`Gửi cập nhật đồ thị cho ${batch.length} mã thất bại (${result.reason}); giữ lại cho lần sau`);
        return;
      }

      if (this.warnedUnavailable) {
        this.warnedUnavailable = false;
        this.logger.log(`Chatbot đã có ${KG_PRODUCTS_PATH}, tiếp tục gửi cập nhật đồ thị`);
      }
      const { updated, deactivated, missing } = result.response;
      this.logger.log(
        `Đồ thị: ${batch.length} mã gửi, ${updated} cập nhật, ${deactivated} ngừng bán, ${missing.length} không có`,
      );
      if (missing.length > 0) this.logger.warn(`Chatbot không có các mã: ${missing.slice(0, 20).join(', ')}`);
    }
  }

  /** Một lời gọi POST tới chatbot. Không ném lỗi: mọi thất bại thành kết quả để bên gọi quyết định giữ mã hay không. */
  async post(codes: string[]): Promise<KgPostResult> {
    let token: string;
    try {
      token = await this.getToken();
    } catch (error) {
      return { kind: 'failed', reason: `không lấy được token dịch vụ: ${(error as Error).message}` };
    }

    try {
      const response = await fetch(`${this.baseUrl}${KG_PRODUCTS_PATH}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
        body: JSON.stringify({ product_ids: codes }),
        signal: AbortSignal.timeout(this.httpTimeoutMs),
      });
      if (response.status === 404 || response.status === 501) return { kind: 'unavailable', status: response.status };
      if (response.status === 401 || response.status === 403) this.token = null;
      if (!response.ok) return { kind: 'failed', reason: `HTTP ${response.status}` };

      const body = (await response.json().catch(() => null)) as Partial<KgRefreshResponse> | null;
      return {
        kind: 'ok',
        response: {
          updated: Number(body?.updated) || 0,
          deactivated: Number(body?.deactivated) || 0,
          missing: Array.isArray(body?.missing) ? body.missing.map(String) : [],
        },
      };
    } catch (error) {
      return { kind: 'failed', reason: (error as Error).message };
    }
  }

  private async getToken(): Promise<string> {
    if (this.token && this.token.expiresAt - TOKEN_MARGIN_MS > Date.now()) return this.token.value;
    const result = await this.store.createServiceToken();
    if (!result?.token) throw new Error('authorizer không trả token');
    this.token = { value: result.token, expiresAt: Date.now() + (Number(result.expiresIn) || 0) * 1000 };
    return result.token;
  }
}
