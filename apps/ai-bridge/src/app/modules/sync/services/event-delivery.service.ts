import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { BridgeKafkaService } from '../../../kafka/bridge-kafka.service';
import { firstRetry, isEventObject, RetryPolicy, toDead } from '../utils/retry-policy.util';
import { ApplyOptions, ChatbotSyncService } from './chatbot-sync.service';

/**
 * Đường đi của một sự kiện từ consumer chính tới chatbot, bảo đảm không mất sự kiện nào (Task 3.1):
 * 1. nội dung không đọc được (không phải đối tượng JSON) -> `ai-bridge.dead`;
 * 2. ghi có thử ngắn trong hàm xử lý (ChatbotSyncService, ≤ 15 giây);
 * 3. còn lỗi tạm thời -> `ai-bridge.retry` (lượt 1, ghi lại sau 1 phút); lỗi dữ liệu -> `ai-bridge.dead`.
 * Chỉ ném lỗi khi KHÔNG phát được sang hai chủ đề trên (Kafka hỏng): khi đó Nest ném lại cho kafkajs, offset không được
 * commit và Kafka giao lại chính sự kiện này, nên sự kiện vẫn không mất.
 */
@Injectable()
export class EventDeliveryService {
  private readonly logger = new Logger(EventDeliveryService.name);
  private readonly policy: RetryPolicy;

  constructor(
    private readonly sync: ChatbotSyncService,
    private readonly kafka: BridgeKafkaService,
    configService: ConfigService,
  ) {
    this.policy = {
      delaysMs: configService.get<number[]>('BRIDGE_CONFIG.RETRY_DELAYS_MS') as number[],
      maxAgeMs: configService.get<number>('BRIDGE_CONFIG.RETRY_MAX_AGE_MS') as number,
    };
  }

  async deliver(topic: string, payload: unknown, key: string | null, options: ApplyOptions = {}): Promise<void> {
    const now = new Date();
    if (!isEventObject(payload)) {
      const reason = 'nội dung sự kiện không đọc được (không phải đối tượng JSON)';
      this.logger.error(`${topic} (khoá ${key ?? '-'}): ${reason}, chuyển sang ai-bridge.dead`);
      await this.kafka.publishDead(
        toDead(
          { originalTopic: topic, key, payload, attempt: 0, firstFailedAt: now.toISOString() },
          'unparseable',
          reason,
          now,
        ),
      );
      return;
    }

    const result = await this.sync.apply(topic, payload, options);
    if (result.kind === 'retry') {
      const envelope = firstRetry(topic, key, payload, result.error, this.policy, now);
      await this.kafka.publishRetry(envelope);
      this.logger.warn(`${topic} (khoá ${key ?? '-'}): đã đưa vào ai-bridge.retry, ghi lại sau ${envelope.notBefore}`);
    } else if (result.kind === 'dead') {
      await this.kafka.publishDead(
        toDead(
          { originalTopic: topic, key, payload, attempt: 1, firstFailedAt: now.toISOString() },
          'data-error',
          result.error,
          now,
        ),
      );
      this.logger.error(`${topic} (khoá ${key ?? '-'}): lỗi dữ liệu, đã chuyển sang ai-bridge.dead: ${result.error}`);
    }
  }
}
