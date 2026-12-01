import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ChatbotRepository, UpsertOutcome } from '../repositories/chatbot.repository';
import { isAllowedCode, toChatbotCustomer, toChatbotOrder, toChatbotProduct } from '../utils/chatbot-mapping.util';
import { classifyError, describeError } from '../utils/retry-policy.util';
import { KgPushSummary, KgRefreshService } from './kg-refresh.service';
import { StoreGateway } from './store.gateway';

/** Cỡ trang khi đọc từ user-access, catalog, order. Lô gửi cập nhật đồ thị theo KG_FLUSH_SIZE (KgRefreshService). */
export const REPLAY_PAGE_SIZE = 200;

export interface ReplayStats {
  total: number;
  inserted: number;
  updated: number;
  unchanged: number;
  /** Bỏ vì thiếu dữ liệu hoặc ngoài bộ lọc chạy thử. */
  skipped: number;
  /** Lỗi dữ liệu của từng bản ghi (đã ghi log); các bản ghi khác vẫn chạy tiếp. */
  failed: number;
}

export interface ProductResyncStats extends ReplayStats {
  graph: KgPushSummary;
}

export interface OrderResyncStats extends ReplayStats {
  /** Số khách (khác nhau) có tổng chi, số đơn, ngày mua gần nhất hoặc hạng thật sự đổi. */
  customersRecomputed: number;
  /** Số dòng hàng bị bỏ vì sản phẩm chưa có bên chatbot. */
  itemsSkipped: number;
  /** Đơn có bên chatbot mà không có bên cửa hàng (để nguyên, chỉ đếm). */
  notInStore: number;
}

/** Số mã đơn in ra log khi liệt kê đơn bên chatbot không có bên cửa hàng. */
const LOG_CODES_MAX = 20;

const emptyStats = (): ReplayStats => ({ total: 0, inserted: 0, updated: 0, unchanged: 0, skipped: 0, failed: 0 });

/**
 * Đồng bộ lại TOÀN BỘ từ nguồn gốc (không qua Kafka, không sửa tay database):
 * - khách hàng (Task 3.2): đối chiếu toàn bộ mỗi đêm 02:45 giờ Việt Nam (CustomerReplayScheduler) và bằng lệnh
 *   `npx nx run ai-bridge:replay-customers`. Ghi khách còn thiếu, sửa tên, điện thoại, email bị lệch; dùng đúng
 *   ChatbotRepository.upsertCustomer như khi nhận sự kiện (chỉ ghi khi khác, giá trị null không xoá giá trị đang có).
 *   KHÔNG bao giờ đụng email nhận thông báo: chạy bù không phải tín hiệu khách vừa xác thực email.
 * - sản phẩm (Task 3.3): lệnh `npx nx run ai-bridge:resync-products`, ghi lại mọi sản phẩm (kể cả đã ẩn) với link
 *   cửa hàng, rồi gửi mọi mã qua đường cập nhật đồ thị của chatbot theo lô 200.
 * - đơn hàng: lệnh `npx nx run ai-bridge:resync-orders`, GHI ĐÈ bản sao đơn của chatbot (orders, order_items, tổng chi và
 *   hạng của khách) theo order_db, dùng khi lịch sử đơn bên cửa hàng được sửa hàng loạt. Không đụng đồ thị (Neo4j).
 * Ghi thẳng bằng repository: lỗi của từng bản ghi được đếm, không đưa vào hàng thử lại (chạy lại lệnh là đủ).
 * Lỗi tạm thời (database chatbot hoặc dịch vụ nguồn không trả lời) dừng cả lượt chạy thay vì chờ từng bản ghi hết hạn.
 */
@Injectable()
export class StoreReplayService {
  private readonly logger = new Logger(StoreReplayService.name);
  private readonly onlyCodes: string[];
  private readonly frontendUrl: string;
  private readonly orderChannel: string;

  constructor(
    private readonly store: StoreGateway,
    private readonly repository: ChatbotRepository,
    private readonly kgRefresh: KgRefreshService,
    configService: ConfigService,
  ) {
    this.onlyCodes = configService.get<string[]>('BRIDGE_CONFIG.ONLY_CODES') ?? [];
    this.frontendUrl = configService.get<string>('BRIDGE_CONFIG.FRONTEND_URL') as string;
    this.orderChannel = configService.get<string>('BRIDGE_CONFIG.ORDER_CHANNEL') as string;
  }

  async replayCustomers(): Promise<ReplayStats> {
    const stats = emptyStats();
    let afterId: string | null = null;
    do {
      const page = await this.store.getCustomerSyncPage({ afterId, limit: REPLAY_PAGE_SIZE });
      for (const customer of page.items) {
        stats.total += 1;
        const row = toChatbotCustomer(customer);
        if (!row || !isAllowedCode(this.onlyCodes, row.customer_id)) {
          stats.skipped += 1;
          continue;
        }
        await this.write(stats, row.customer_id, () => this.repository.upsertCustomer(row));
      }
      afterId = page.nextAfterId;
    } while (afterId);
    this.logger.log(`Chạy bù khách hàng: ${JSON.stringify(stats)}`);
    return stats;
  }

  async resyncProducts(): Promise<ProductResyncStats> {
    const stats = emptyStats();
    const codes: string[] = [];
    let afterId: string | null = null;
    do {
      const page = await this.store.getProductSyncPage({ afterId, limit: REPLAY_PAGE_SIZE });
      for (const product of page.items) {
        stats.total += 1;
        const row = toChatbotProduct(product, this.frontendUrl);
        if (!row || !isAllowedCode(this.onlyCodes, row.product_id)) {
          stats.skipped += 1;
          continue;
        }
        if (await this.write(stats, row.product_id, () => this.repository.upsertProduct(row)))
          codes.push(row.product_id);
      }
      afterId = page.nextAfterId;
    } while (afterId);
    this.logger.log(`Đồng bộ lại sản phẩm: ${JSON.stringify(stats)}`);

    // Mọi mã đã ghi (kể cả không đổi) đều gửi qua đường cập nhật đồ thị: link, giá, tồn trong Neo4j có thể còn cũ.
    const graph = await this.kgRefresh.pushCodes(codes);
    this.logger.log(
      `Cập nhật đồ thị: gửi ${graph.pushed}/${codes.length} mã, ${graph.updated} cập nhật, ${graph.deactivated} ngừng bán, ` +
        `${graph.missing.length} không có` +
        (graph.notPushed.length > 0 ? `, ${graph.notPushed.length} chưa gửi` : ''),
    );
    return { ...stats, graph };
  }

  /**
   * Ghi đè mọi đơn khách và nhân viên nhìn thấy (đọc từ order theo trang, đúng dạng sự kiện đơn hàng) sang chatbot bằng
   * ChatbotRepository.replaceOrder. Đơn bên chatbot không có bên cửa hàng: để nguyên, chỉ đếm và ghi log.
   */
  async resyncOrders(): Promise<OrderResyncStats> {
    const stats: OrderResyncStats = { ...emptyStats(), customersRecomputed: 0, itemsSkipped: 0, notInStore: 0 };
    const seen = new Set<string>();
    const recomputed = new Set<string>();
    let afterId: string | null = null;
    do {
      const page = await this.store.getOrderSyncPage({ afterId, limit: REPLAY_PAGE_SIZE });
      for (const order of page.items) {
        stats.total += 1;
        if (order?.orderCode) seen.add(order.orderCode);
        const row = toChatbotOrder(order, this.orderChannel);
        // Đơn ghi cả vào dòng của khách (tổng chi, hạng), nên cả mã đơn lẫn mã khách đều phải qua bộ lọc (như syncOrder).
        if (!row || !isAllowedCode(this.onlyCodes, row.order_id) || !isAllowedCode(this.onlyCodes, row.customer_id)) {
          stats.skipped += 1;
          continue;
        }
        await this.write(stats, row.order_id, async () => {
          const result = await this.repository.replaceOrder(row);
          if (result.missingProducts.length > 0) {
            stats.itemsSkipped += result.missingProducts.length;
            this.logger.warn(
              `${row.order_id}: bỏ ${result.missingProducts.length} dòng hàng vì sản phẩm chưa có bên chatbot: ${result.missingProducts.join(', ')}`,
            );
          }
          if (result.aggregatesUpdated) recomputed.add(row.customer_id);
          if (result.outcome === 'mismatch') {
            this.logger.warn(
              `${row.order_id}: mã đơn đã thuộc về khách khác bên chatbot (không phải ${row.customer_id}), không ghi`,
            );
            return 'skipped';
          }
          return result.outcome;
        });
      }
      afterId = page.nextAfterId;
    } while (afterId);
    stats.customersRecomputed = recomputed.size;

    const extra = (await this.repository.listOrderIds()).filter(
      (code) => !seen.has(code) && isAllowedCode(this.onlyCodes, code),
    );
    stats.notInStore = extra.length;
    if (extra.length > 0) {
      this.logger.warn(
        `${extra.length} đơn bên chatbot không có bên cửa hàng (để nguyên): ${extra.slice(0, LOG_CODES_MAX).join(', ')}` +
          (extra.length > LOG_CODES_MAX ? ', ...' : ''),
      );
    }
    this.logger.log(`Đồng bộ lại đơn hàng: ${JSON.stringify(stats)}`);
    return stats;
  }

  /** @returns true nếu ghi thành công */
  private async write(
    stats: ReplayStats,
    code: string,
    upsert: () => Promise<UpsertOutcome | 'skipped'>,
  ): Promise<boolean> {
    try {
      stats[await upsert()] += 1;
      return true;
    } catch (error) {
      if (classifyError(error) === 'transient') throw error;
      stats.failed += 1;
      this.logger.error(`${code}: lỗi dữ liệu, bỏ qua bản ghi này: ${describeError(error)}`);
      return false;
    }
  }
}
