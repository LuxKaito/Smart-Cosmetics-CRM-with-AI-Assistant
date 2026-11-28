import { Injectable, Logger, OnModuleDestroy } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Consumer, EachBatchPayload } from 'kafkajs';
import { KAFKA_TOPIC } from '@common/constants/enum/kafka.enum';
import { BridgeKafkaService } from '../../../kafka/bridge-kafka.service';
import { msUntilDue, parseRetryEnvelope, toDead } from '../utils/retry-policy.util';
import { RetryProcessorService } from './retry-processor.service';

/** setTimeout chỉ nhận tối đa ~24,8 ngày; khoảng chờ dài nhất ở đây là 60 phút nên chỉ để phòng cấu hình sai. */
const MAX_TIMER_MS = 2 ** 31 - 1;

/**
 * Consumer riêng (nhóm `ai-bridge-retry`) của chủ đề `ai-bridge.retry`.
 *
 * Cách chờ: PAUSE/RESUME theo phân vùng, không ngủ trong hàm xử lý. kafkajs chỉ gửi heartbeat giữa các lô thông điệp;
 * hàm xử lý chặn lâu hơn session timeout (mặc định 30 giây, ở đây 60 giây) thì consumer bị loại khỏi nhóm. Vì vậy gặp
 * thông điệp chưa tới hạn, consumer dừng nhận phân vùng đó (pause), hẹn giờ resume đúng lúc tới hạn và trả về ngay mà
 * KHÔNG đánh dấu offset của thông điệp ấy: sau khi resume, kafkajs đọc lại đúng từ thông điệp đó. Trong lúc mọi phân vùng
 * đều đang dừng, vòng fetch của kafkajs không nhận được lô nào và tự gửi heartbeat, nên consumer vẫn ở trong nhóm.
 * Không chọn cách "phát lại vào cuối chủ đề cho tới khi tới hạn" vì sẽ quay vòng thông điệp liên tục.
 *
 * Mỗi mức chờ có một phân vùng riêng (retryPartition): trong một phân vùng các thông điệp có cùng khoảng chờ nên tới hạn
 * theo đúng thứ tự ghi, thông điệp chờ 60 phút không chặn thông điệp chờ 1 phút.
 * Mọi trạng thái nằm trong thông điệp: dịch vụ khởi động lại thì đọc lại từ offset đã commit và hẹn giờ lại.
 */
@Injectable()
export class RetryConsumerService implements OnModuleDestroy {
  private readonly logger = new Logger(RetryConsumerService.name);
  private readonly groupId: string;
  private consumer: Consumer | null = null;
  private readonly resumeTimers = new Map<number, NodeJS.Timeout>();

  constructor(
    private readonly kafka: BridgeKafkaService,
    private readonly processor: RetryProcessorService,
    configService: ConfigService,
  ) {
    this.groupId = configService.get<string>('BRIDGE_CONFIG.RETRY_GROUP_ID') as string;
  }

  /** Chỉ gọi ở chế độ chạy dịch vụ (main.ts); lệnh chạy một lần không được tham gia nhóm này. */
  async start(): Promise<void> {
    if (this.consumer) return;
    const consumer = this.kafka.createConsumer({
      groupId: this.groupId,
      sessionTimeout: 60_000,
      heartbeatInterval: 5_000,
    });
    this.consumer = consumer;
    await consumer.connect();
    // Nhóm mới đọc từ đầu: thông điệp đang chờ trong hàng thử lại không được bỏ sót.
    await consumer.subscribe({ topic: KAFKA_TOPIC.AI_BRIDGE_RETRY, fromBeginning: true });
    await consumer.run({
      eachBatchAutoResolve: false,
      autoCommit: true,
      eachBatch: (payload) => this.onBatch(payload),
    });
    this.logger.log(`Consumer hàng thử lại đã chạy (nhóm ${this.groupId})`);
  }

  onModuleDestroy(): void {
    this.resumeTimers.forEach((timer) => clearTimeout(timer));
    this.resumeTimers.clear();
  }

  /** Xử lý một lô của một phân vùng. Public để kiểm thử. */
  async onBatch({
    batch,
    resolveOffset,
    heartbeat,
    pause,
    isRunning,
    isStale,
    commitOffsetsIfNecessary,
  }: EachBatchPayload): Promise<void> {
    for (const message of batch.messages) {
      if (!isRunning() || isStale()) break;

      const envelope = parseRetryEnvelope(message.value);
      if (!envelope) {
        const now = new Date();
        const raw = message.value?.toString() ?? null;
        await this.kafka.publishDead(
          toDead(
            {
              originalTopic: '(không rõ)',
              key: message.key?.toString() ?? null,
              payload: raw,
              attempt: 0,
              firstFailedAt: now.toISOString(),
            },
            'unparseable',
            'phong bì thử lại không đọc được',
            now,
          ),
        );
        this.logger.error(
          `ai-bridge.retry offset ${message.offset}: phong bì không đọc được, đã chuyển sang ai-bridge.dead`,
        );
        resolveOffset(message.offset);
        continue;
      }

      const wait = msUntilDue(envelope);
      if (wait > 0) {
        this.pauseUntilDue(batch.partition, wait, pause);
        break;
      }

      await this.processor.handle(envelope, { heartbeat });
      resolveOffset(message.offset);
      await commitOffsetsIfNecessary();
      await heartbeat();
    }
  }

  private pauseUntilDue(partition: number, waitMs: number, pause: () => () => void): void {
    const resume = pause();
    const existing = this.resumeTimers.get(partition);
    if (existing) clearTimeout(existing);
    const timer = setTimeout(
      () => {
        this.resumeTimers.delete(partition);
        try {
          resume();
        } catch (error) {
          // Consumer đã dừng hoặc đang chia lại phân vùng: lần nhận phân vùng sau sẽ tự hẹn giờ lại.
          this.logger.warn(`Không resume được phân vùng ${partition}: ${(error as Error).message}`);
        }
      },
      Math.min(waitMs + 50, MAX_TIMER_MS),
    );
    timer.unref();
    this.resumeTimers.set(partition, timer);
    this.logger.debug(`ai-bridge.retry phân vùng ${partition}: chờ ${Math.ceil(waitMs / 1000)} giây tới hạn ghi lại`);
  }
}
