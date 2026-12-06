import { Injectable, Logger, OnModuleDestroy } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { StoreGateway } from './store.gateway';

/** Đường nội bộ của chatbot cập nhật node Product (thuộc tính, quan hệ, vector) cho các mã đã đổi, không xoá đồ thị. */
export const KG_PRODUCTS_PATH = '/api/v1/internal/kg/products';
/** Đường nội bộ của chatbot cập nhật node Customer, Order, PURCHASED của các khách đã đổi (khách mới, hạng, đơn), không xoá đồ thị. */
export const KG_CUSTOMERS_PATH = '/api/v1/internal/kg/customers';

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

/** Một hàng chờ: mã sản phẩm hoặc mã khách, mỗi loại một đường và một trạng thái "chatbot chưa có đường này" riêng. */
interface Lane {
  path: string;
  bodyKey: 'product_ids' | 'customer_ids';
  pending: Set<string>;
  warnedUnavailable: boolean;
  probeAfter: number;
}

/** Chatbot chưa có đường cập nhật đồ thị thì chỉ thử lại sau khoảng này, để không gọi vô ích mỗi 30 giây. */
const UNAVAILABLE_PROBE_MS = 5 * 60_000;
/** Lấy token mới khi token đang giữ còn dưới khoảng này. */
const TOKEN_MARGIN_MS = 30_000;

/**
 * Báo chatbot cập nhật đồ thị tri thức (Neo4j) cho các sản phẩm vừa ghi vào bảng products, và cho các khách vừa ghi vào
 * bảng customers / có đơn vừa ghi vào bảng orders (node Customer, Order, PURCHASED; không có thì trí nhớ của trợ lý và hồ sơ
 * soi da của khách mới không ghi được vào đồ thị).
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
  private readonly products: Lane = this.lane(KG_PRODUCTS_PATH, 'product_ids');
  private readonly customers: Lane = this.lane(KG_CUSTOMERS_PATH, 'customer_ids');
  private timer: NodeJS.Timeout | null = null;
  private flushing: Promise<void> | null = null;
  private token: { value: string; expiresAt: number } | null = null;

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

  /** Số mã sản phẩm đang chờ gửi. */
  get size(): number {
    return this.products.pending.size;
  }

  /** Số mã khách đang chờ gửi. */
  get customerSize(): number {
    return this.customers.pending.size;
  }

  /** Probe-after của hàng sản phẩm (test đặt về 0 để thử lại ngay). */
  get probeAfter(): number {
    return this.products.probeAfter;
  }

  set probeAfter(value: number) {
    this.products.probeAfter = value;
  }

  enqueue(code: string): void {
    this.add(this.products, code);
  }

  enqueueCustomer(code: string): void {
    this.add(this.customers, code);
  }

  /** Gửi các mã đang chờ theo lô; chỉ một lượt gửi chạy tại một thời điểm. Không bao giờ ném lỗi. */
  flush(): Promise<void> {
    if (!this.flushing) {
      this.flushing = this.drain(this.products)
        .then(() => this.drain(this.customers))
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
      const result = await this.post(batch, this.products);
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

  private lane(path: string, bodyKey: Lane['bodyKey']): Lane {
    return { path, bodyKey, pending: new Set<string>(), warnedUnavailable: false, probeAfter: 0 };
  }

  private add(lane: Lane, code: string): void {
    lane.pending.add(code);
    if (lane.pending.size >= this.flushSize) void this.flush();
  }

  private async drain(lane: Lane): Promise<void> {
    while (lane.pending.size > 0) {
      if (Date.now() < lane.probeAfter) return;
      // Lấy lô ra khỏi hàng chờ TRƯỚC khi gửi: mã được xếp lại trong lúc đang gửi (sản phẩm vừa đổi tiếp) vẫn nằm
      // trong hàng chờ cho lần sau; gửi không thành thì trả cả lô về hàng chờ.
      const batch = [...lane.pending].slice(0, this.flushSize);
      batch.forEach((code) => lane.pending.delete(code));
      const result = await this.post(batch, lane);
      if (result.kind !== 'ok') batch.forEach((code) => lane.pending.add(code));

      if (result.kind === 'unavailable') {
        lane.probeAfter = Date.now() + UNAVAILABLE_PROBE_MS;
        if (!lane.warnedUnavailable) {
          lane.warnedUnavailable = true;
          this.logger.warn(
            `Chatbot trả ${result.status} cho ${lane.path}: đường cập nhật đồ thị chưa triển khai. ` +
              `Giữ ${lane.pending.size} mã, thử lại mỗi ${UNAVAILABLE_PROBE_MS / 60_000} phút (chỉ báo một lần).`,
          );
        }
        return;
      }
      if (result.kind === 'failed') {
        this.logger.warn(`Gửi cập nhật đồ thị cho ${batch.length} mã thất bại (${result.reason}); giữ lại cho lần sau`);
        return;
      }

      if (lane.warnedUnavailable) {
        lane.warnedUnavailable = false;
        this.logger.log(`Chatbot đã có ${lane.path}, tiếp tục gửi cập nhật đồ thị`);
      }
      const { updated, deactivated, missing } = result.response;
      this.logger.log(
        lane === this.customers
          ? `Đồ thị: ${batch.length} mã khách gửi, ${updated} khách cập nhật, ${missing.length} không có`
          : `Đồ thị: ${batch.length} mã gửi, ${updated} cập nhật, ${deactivated} ngừng bán, ${missing.length} không có`,
      );
      if (missing.length > 0) this.logger.warn(`Chatbot không có các mã: ${missing.slice(0, 20).join(', ')}`);
    }
  }

  /** Một lời gọi POST tới chatbot. Không ném lỗi: mọi thất bại thành kết quả để bên gọi quyết định giữ mã hay không. */
  async post(codes: string[], lane: Lane = this.products): Promise<KgPostResult> {
    let token: string;
    try {
      token = await this.getToken();
    } catch (error) {
      return { kind: 'failed', reason: `không lấy được token dịch vụ: ${(error as Error).message}` };
    }

    try {
      const response = await fetch(`${this.baseUrl}${lane.path}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
        body: JSON.stringify({ [lane.bodyKey]: codes }),
        signal: AbortSignal.timeout(this.httpTimeoutMs),
      });
      if (response.status === 404 || response.status === 501) return { kind: 'unavailable', status: response.status };
      if (response.status === 401 || response.status === 403) this.token = null;
      if (!response.ok) return { kind: 'failed', reason: `HTTP ${response.status}` };

      const body = (await response.json().catch(() => null)) as
        (Partial<KgRefreshResponse> & { customers?: number }) | null;
      return {
        kind: 'ok',
        response: {
          updated: Number(body?.updated ?? body?.customers) || 0,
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
