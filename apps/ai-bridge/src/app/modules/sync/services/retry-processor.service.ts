import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { KAFKA_TOPIC } from '@common/constants/enum/kafka.enum';
import { BridgeKafkaService } from '../../../kafka/bridge-kafka.service';
import { isCustomerCode } from '../utils/chatbot-mapping.util';
import {
  describeError,
  isEventObject,
  nextRetry,
  RetryEnvelope,
  RetryPolicy,
  toDead,
} from '../utils/retry-policy.util';
import { ApplyOptions, ChatbotSyncService } from './chatbot-sync.service';
import { StoreGateway } from './store.gateway';

export type RetryDecision = 'done' | 'retry' | 'dead';

const CUSTOMER_TOPICS: string[] = [KAFKA_TOPIC.USER_REGISTERED, KAFKA_TOPIC.CUSTOMER_UPDATED];

/**
 * Ghi lại MỘT sự kiện lấy từ `ai-bridge.retry` khi đã tới hạn.
 * Trước khi ghi, khách hàng và sản phẩm được đọc lại từ dịch vụ nguồn (user-access, catalog): sự kiện có thể đã nằm
 * chờ hàng giờ, trong lúc đó sự kiện mới hơn của cùng mã đã ghi thành công; ghi nội dung cũ sẽ kéo lùi tên, giá, tồn kho.
 * Đơn hàng không cần đọc lại: trạng thái đơn chỉ đi tiến (shouldApplyStatus), sự kiện cũ không đè được.
 */
@Injectable()
export class RetryProcessorService {
  private readonly logger = new Logger(RetryProcessorService.name);
  private readonly policy: RetryPolicy;

  constructor(
    private readonly sync: ChatbotSyncService,
    private readonly store: StoreGateway,
    private readonly kafka: BridgeKafkaService,
    configService: ConfigService,
  ) {
    this.policy = {
      delaysMs: configService.get<number[]>('BRIDGE_CONFIG.RETRY_DELAYS_MS') as number[],
      maxAgeMs: configService.get<number>('BRIDGE_CONFIG.RETRY_MAX_AGE_MS') as number,
    };
  }

  /** Ghi lại; lỗi tạm thời thì hẹn lượt sau (hoặc sang hàng chết khi quá 24 giờ). Chỉ ném lỗi khi không phát được Kafka. */
  async handle(envelope: RetryEnvelope, options: ApplyOptions = {}): Promise<RetryDecision> {
    const label = `${envelope.originalTopic} (khoá ${envelope.key ?? '-'}, lượt ${envelope.attempt + 1})`;
    const payload = await this.refresh(envelope);
    if (!isEventObject(payload)) {
      await this.kafka.publishDead(toDead(envelope, 'unparseable', 'nội dung sự kiện không đọc được'));
      this.logger.error(`${label}: nội dung không đọc được, đã chuyển sang ai-bridge.dead`);
      return 'dead';
    }

    const result = await this.sync.apply(envelope.originalTopic, payload, options);
    if (result.kind === 'done') {
      this.logger.log(`${label}: đã ghi sang chatbot sau ${envelope.attempt} lượt lỗi (${result.outcome})`);
      return 'done';
    }
    if (result.kind === 'dead') {
      const reason = result.unknownTopic ? 'unknown-topic' : 'data-error';
      await this.kafka.publishDead(toDead({ ...envelope, attempt: envelope.attempt + 1 }, reason, result.error));
      this.logger.error(`${label}: ${result.error}; đã chuyển sang ai-bridge.dead`);
      return 'dead';
    }

    const next = nextRetry(envelope, result.error, this.policy);
    if (next.kind === 'dead') {
      await this.kafka.publishDead(next.envelope);
      this.logger.error(
        `${label}: vẫn lỗi sau ${this.policy.maxAgeMs / 3_600_000} giờ kể từ ${envelope.firstFailedAt}, đã chuyển sang ai-bridge.dead ` +
          `(phát lại bằng: npx nx run ai-bridge:replay-dead): ${result.error}`,
      );
      return 'dead';
    }
    await this.kafka.publishRetry(next.envelope);
    this.logger.warn(`${label}: vẫn lỗi, hẹn ghi lại sau ${next.envelope.notBefore}: ${result.error}`);
    return 'retry';
  }

  /** Nội dung mới nhất của khách hàng / sản phẩm; không đọc được nguồn thì dùng nội dung đang có trong phong bì. */
  private async refresh(envelope: RetryEnvelope): Promise<unknown> {
    const payload = envelope.payload;
    if (!isEventObject(payload)) return payload;
    try {
      if (CUSTOMER_TOPICS.includes(envelope.originalTopic) && isCustomerCode(payload['customerCode'])) {
        const fresh = await this.store.getCustomer(payload['customerCode']);
        // Giữ các trường riêng của sự kiện (emailVerified của customer-updated); chỉ thay tên, email, điện thoại.
        return fresh ? { ...payload, ...fresh } : payload;
      }
      if (envelope.originalTopic === KAFKA_TOPIC.PRODUCT_UPSERTED && typeof payload['code'] === 'string') {
        return (await this.store.getProduct(payload['code'])) ?? payload;
      }
    } catch (error) {
      this.logger.warn(
        `Không đọc lại được dữ liệu nguồn cho ${envelope.originalTopic} ${envelope.key ?? ''}, dùng nội dung đã lưu: ${describeError(error)}`,
      );
    }
    return payload;
  }
}
