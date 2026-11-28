import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { KAFKA_TOPIC } from '@common/constants/enum/kafka.enum';
import {
  CustomerUpdatedEvent,
  OrderEvent,
  ProductUpsertedEvent,
  UserRegisteredEvent,
} from '@common/interfaces/queue/events.interface';
import { ChatbotRepository } from '../repositories/chatbot.repository';
import { isAllowedCode, toChatbotCustomer, toChatbotOrder, toChatbotProduct } from '../utils/chatbot-mapping.util';
import { classifyError, describeError } from '../utils/retry-policy.util';
import { KgRefreshService } from './kg-refresh.service';

export type SyncOutcome = 'inserted' | 'updated' | 'unchanged' | 'stale' | 'mismatch' | 'skipped' | 'filtered';

/**
 * Kết quả xử lý một sự kiện:
 * - done: đã ghi (hoặc cố ý bỏ qua: tài khoản nhân viên, trạng thái nội bộ, ngoài bộ lọc chạy thử);
 * - retry: lỗi tạm thời còn sau ngân sách thử trong hàm xử lý, cần ghi lại sau qua `ai-bridge.retry`;
 * - dead: lỗi dữ liệu, thử lại vô ích, sang `ai-bridge.dead`.
 */
export type SyncResult =
  | { kind: 'done'; outcome: SyncOutcome }
  | { kind: 'retry'; error: string }
  | { kind: 'dead'; error: string; unknownTopic?: boolean };

export interface ApplyOptions {
  /** Heartbeat của consumer Kafka: gọi giữa hai lần thử để broker biết consumer còn sống. */
  heartbeat?: () => Promise<void>;
}

/** Các chủ đề mà dịch vụ biết cách ghi. */
export const SYNC_TOPICS = [
  KAFKA_TOPIC.USER_REGISTERED,
  KAFKA_TOPIC.CUSTOMER_UPDATED,
  KAFKA_TOPIC.PRODUCT_UPSERTED,
  KAFKA_TOPIC.ORDER_CREATED,
  KAFKA_TOPIC.ORDER_PAID,
  KAFKA_TOPIC.ORDER_CONFIRMED,
  KAFKA_TOPIC.ORDER_STATUS_CHANGED,
] as const;

const CUSTOMER_TOPICS: string[] = [KAFKA_TOPIC.USER_REGISTERED, KAFKA_TOPIC.CUSTOMER_UPDATED];
const ORDER_TOPICS: string[] = [
  KAFKA_TOPIC.ORDER_CREATED,
  KAFKA_TOPIC.ORDER_PAID,
  KAFKA_TOPIC.ORDER_CONFIRMED,
  KAFKA_TOPIC.ORDER_STATUS_CHANGED,
];

/** Sau một sự kiện phải chuyển sang hàng thử lại, các sự kiện tới trong khoảng này chỉ thử một lần rồi chuyển luôn. */
const DEGRADED_WINDOW_MS = 30_000;

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Nhận sự kiện của cửa hàng, đổi sang dạng bảng của chatbot rồi ghi.
 * Mọi hàm KHÔNG ném lỗi: kết quả cho biết đã ghi, cần ghi lại sau, hay là lỗi dữ liệu; việc đưa sự kiện sang
 * `ai-bridge.retry` / `ai-bridge.dead` do EventDeliveryService và RetryConsumerService làm. Mọi thao tác ghi lặp lại được.
 */
@Injectable()
export class ChatbotSyncService {
  private readonly logger = new Logger(ChatbotSyncService.name);
  private readonly onlyCodes: string[];
  private readonly orderChannel: string;
  private readonly frontendUrl: string;
  private readonly maxAttempts: number;
  private readonly retryDelayMs: number;
  private readonly budgetMs: number;
  private readonly attemptTimeoutMs: number;
  /** Chatbot vừa lỗi tạm thời: tới mốc này, không chờ thử lại trong hàm xử lý (tránh giữ mỗi sự kiện 15 giây khi chatbot sập). */
  private degradedUntil = 0;

  constructor(
    private readonly repository: ChatbotRepository,
    private readonly kgRefresh: KgRefreshService,
    configService: ConfigService,
  ) {
    this.onlyCodes = configService.get<string[]>('BRIDGE_CONFIG.ONLY_CODES') ?? [];
    this.orderChannel = configService.get<string>('BRIDGE_CONFIG.ORDER_CHANNEL') as string;
    this.frontendUrl = configService.get<string>('BRIDGE_CONFIG.FRONTEND_URL') as string;
    this.maxAttempts = configService.get<number>('BRIDGE_CONFIG.MAX_ATTEMPTS') as number;
    this.retryDelayMs = configService.get<number>('BRIDGE_CONFIG.RETRY_DELAY_MS') as number;
    this.budgetMs = configService.get<number>('BRIDGE_CONFIG.INLINE_RETRY_BUDGET_MS') ?? 15_000;
    this.attemptTimeoutMs = configService.get<number>('BRIDGE_CONFIG.ATTEMPT_TIMEOUT_MS') ?? 10_000;
    if (this.onlyCodes.length > 0) {
      this.logger.warn(`CHẾ ĐỘ CHẠY THỬ: chỉ đồng bộ các mã bắt đầu bằng ${this.onlyCodes.join(', ')}`);
    }
  }

  /** Ghi một sự kiện theo chủ đề gốc của nó. Chủ đề lạ là lỗi dữ liệu (không biết ghi vào đâu). */
  apply(topic: string, payload: unknown, options: ApplyOptions = {}): Promise<SyncResult> {
    if (CUSTOMER_TOPICS.includes(topic)) return this.syncCustomer(topic, payload as CustomerUpdatedEvent, options);
    if (topic === KAFKA_TOPIC.PRODUCT_UPSERTED)
      return this.syncProduct(topic, payload as ProductUpsertedEvent, options);
    if (ORDER_TOPICS.includes(topic)) return this.syncOrder(topic, payload as OrderEvent, options);
    return Promise.resolve({ kind: 'dead', error: `chủ đề ${topic} không được ai-bridge xử lý`, unknownTopic: true });
  }

  /**
   * user-registered và customer-updated: tạo hoặc cập nhật dòng khách (chatbot cần dòng này để nhận mã khách trong token).
   * Riêng customer-updated mang emailVerified: true (khách vừa xác thực email ở cửa hàng): đặt email đó làm email nhận
   * thông báo lịch hẹn nếu bên chatbot đang trống (quyết định D1). Không bao giờ làm việc này từ user-registered
   * (lúc đó email chưa xác thực) hay từ lần chạy bù.
   */
  syncCustomer(
    topic: string,
    event: UserRegisteredEvent | CustomerUpdatedEvent,
    options: ApplyOptions = {},
  ): Promise<SyncResult> {
    const row = toChatbotCustomer(event ?? ({} as CustomerUpdatedEvent));
    const label = `${topic} ${event?.customerCode ?? '(không có mã khách)'}`;
    if (!row) return this.skip(label, 'không phải khách hàng hoặc thiếu dữ liệu');
    if (!isAllowedCode(this.onlyCodes, row.customer_id)) return this.filtered(label);
    const justVerified =
      topic === KAFKA_TOPIC.CUSTOMER_UPDATED &&
      (event as CustomerUpdatedEvent).emailVerified === true &&
      row.email !== null;

    return this.run(
      label,
      async () => {
        const outcome = await this.repository.upsertCustomer(row);
        if (justVerified && (await this.repository.setNotifyEmailIfEmpty(row.customer_id, row.email as string))) {
          this.logger.log(`${label}: đã đặt email nhận thông báo lịch hẹn theo email vừa xác thực`);
        }
        return outcome;
      },
      options,
    );
  }

  /** product-upserted. Ghi xong (có đổi) thì xếp mã vào hàng chờ cập nhật đồ thị tri thức của chatbot. */
  syncProduct(topic: string, event: ProductUpsertedEvent, options: ApplyOptions = {}): Promise<SyncResult> {
    const row = toChatbotProduct(event ?? ({} as ProductUpsertedEvent), this.frontendUrl);
    const label = `${topic} ${event?.code ?? '(không có mã SP)'}`;
    if (!row) return this.skip(label, 'mã hoặc tên sản phẩm không hợp lệ');
    if (!isAllowedCode(this.onlyCodes, row.product_id)) return this.filtered(label);
    return this.run(
      label,
      async () => {
        const outcome = await this.repository.upsertProduct(row);
        if (outcome !== 'unchanged') this.kgRefresh.enqueue(row.product_id);
        return outcome;
      },
      options,
    );
  }

  /** order-created, order-paid, order-confirmed, order-status-changed: cùng một dạng sự kiện, cùng một cách ghi. */
  syncOrder(topic: string, event: OrderEvent, options: ApplyOptions = {}): Promise<SyncResult> {
    const row = toChatbotOrder(event ?? ({} as OrderEvent), this.orderChannel);
    const label = `${topic} ${event?.orderCode ?? '(không có mã đơn)'} (${event?.status})`;
    if (!row) return this.skip(label, 'trạng thái nội bộ hoặc mã không hợp lệ');
    // Đơn ghi cả vào dòng của khách (tổng chi, hạng), nên cả mã đơn lẫn mã khách đều phải qua bộ lọc.
    if (!isAllowedCode(this.onlyCodes, row.order_id) || !isAllowedCode(this.onlyCodes, row.customer_id))
      return this.filtered(label);

    return this.run(
      label,
      async () => {
        const result = await this.repository.upsertOrder(row);
        if (result.missingProducts.length > 0) {
          this.logger.warn(
            `${label}: bỏ ${result.missingProducts.length} dòng hàng vì sản phẩm chưa có bên chatbot: ${result.missingProducts.join(', ')}`,
          );
        }
        if (result.outcome === 'mismatch')
          this.logger.warn(`${label}: mã đơn đã thuộc về khách khác bên chatbot, không ghi`);
        if (result.aggregatesUpdated) this.logger.log(`${label}: đã tính lại tổng chi và hạng của ${row.customer_id}`);
        return result.outcome;
      },
      options,
    );
  }

  private async skip(label: string, reason: string): Promise<SyncResult> {
    this.logger.log(`${label}: bỏ qua (${reason})`);
    return { kind: 'done', outcome: 'skipped' };
  }

  private async filtered(label: string): Promise<SyncResult> {
    this.logger.debug(`${label}: ngoài danh sách mã của chế độ chạy thử`);
    return { kind: 'done', outcome: 'filtered' };
  }

  /**
   * Ghi có thử lại NGẮN trong hàm xử lý. Ngân sách tính theo đồng hồ: chỉ bắt đầu lần thử mới khi
   * (thời gian đã dùng + khoảng chờ + thời gian dài nhất của một lần ghi) còn trong INLINE_RETRY_BUDGET_MS (15 giây),
   * nên hàm xử lý không bao giờ giữ thông điệp gần tới session timeout của consumer (main.ts: 60 giây).
   */
  private async run(label: string, write: () => Promise<SyncOutcome>, options: ApplyOptions): Promise<SyncResult> {
    const startedAt = Date.now();
    const maxAttempts = Date.now() < this.degradedUntil ? 1 : this.maxAttempts;
    for (let attempt = 1; ; attempt += 1) {
      try {
        const outcome = await write();
        this.degradedUntil = 0;
        this.logger.log(`${label}: ${outcome}`);
        return { kind: 'done', outcome };
      } catch (error) {
        const reason = describeError(error);
        if (classifyError(error) === 'data') {
          this.logger.error(`${label}: lỗi dữ liệu, không thử lại: ${reason}`);
          return { kind: 'dead', error: reason };
        }
        const delay = this.retryDelayMs * attempt;
        const fitsBudget = Date.now() - startedAt + delay + this.attemptTimeoutMs <= this.budgetMs;
        if (attempt >= maxAttempts || !fitsBudget) {
          this.degradedUntil = Date.now() + DEGRADED_WINDOW_MS;
          this.logger.warn(`${label}: ghi lần ${attempt} thất bại, chuyển sang hàng thử lại: ${reason}`);
          return { kind: 'retry', error: reason };
        }
        this.logger.warn(`${label}: ghi lần ${attempt}/${maxAttempts} thất bại, thử lại sau ${delay} ms: ${reason}`);
        await sleep(delay);
        await options.heartbeat?.().catch(() => undefined);
      }
    }
  }
}
