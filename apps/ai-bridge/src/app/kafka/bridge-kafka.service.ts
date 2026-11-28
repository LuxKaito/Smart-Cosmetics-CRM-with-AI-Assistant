import { Injectable, Logger, OnModuleDestroy } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { hostname } from 'os';
import { Admin, Consumer, ConsumerConfig, Kafka, logLevel, Message, Producer } from 'kafkajs';
import { KAFKA_TOPIC } from '@common/constants/enum/kafka.enum';
import { DeadEnvelope, RetryEnvelope, retryPartition } from '../modules/sync/utils/retry-policy.util';

/** Số phân vùng của `ai-bridge.retry`: một phân vùng cho mỗi mức chờ (xem retryPartition). */
export const retryPartitionsOf = (delaysMs: number[]): number => Math.max(1, delaysMs.length);

/**
 * Kafka "thô" (kafkajs) của ai-bridge, tách khỏi consumer chính do Nest quản lý.
 * Không dùng KafkaService dùng chung vì hàm emit của nó nuốt lỗi (trả false): ở đây phát vào hàng thử lại / hàng chết
 * mà lỗi thì phải ném ra, để hàm xử lý ném lại cho Kafka giao lại sự kiện gốc thay vì mất nó. Consumer của hàng thử lại
 * cũng cần pause/resume theo phân vùng, việc mà server Kafka của Nest không cho làm.
 */
@Injectable()
export class BridgeKafkaService implements OnModuleDestroy {
  private readonly logger = new Logger(BridgeKafkaService.name);
  readonly kafka: Kafka;
  private producer: Producer | null = null;
  private connecting: Promise<Producer> | null = null;
  private readonly consumers: Consumer[] = [];
  private readonly retryPartitions: number;

  constructor(configService: ConfigService) {
    this.kafka = new Kafka({
      clientId: `ai-bridge-raw-${hostname()}`,
      brokers: configService.get<string[]>('KAFKA_CONFIG.BROKERS') ?? ['localhost:9092'],
      logLevel: logLevel.WARN,
    });
    this.retryPartitions = retryPartitionsOf(configService.get<number[]>('BRIDGE_CONFIG.RETRY_DELAYS_MS') ?? []);
  }

  async onModuleDestroy(): Promise<void> {
    await Promise.all(this.consumers.map((consumer) => consumer.disconnect().catch(() => undefined)));
    if (this.producer) await this.producer.disconnect().catch(() => undefined);
  }

  /** Phát vào một chủ đề và chờ broker xác nhận; lỗi thì ném ra. */
  async publish(topic: string, messages: Message[]): Promise<void> {
    const producer = await this.getProducer();
    await producer.send({ topic, messages });
  }

  async publishRetry(envelope: RetryEnvelope): Promise<void> {
    await this.publish(KAFKA_TOPIC.AI_BRIDGE_RETRY, [
      {
        key: envelope.key,
        value: JSON.stringify(envelope),
        partition: retryPartition(envelope.attempt, this.retryPartitions),
      },
    ]);
  }

  async publishDead(envelope: DeadEnvelope): Promise<void> {
    await this.publish(KAFKA_TOPIC.AI_BRIDGE_DEAD, [{ key: envelope.key, value: JSON.stringify(envelope) }]);
  }

  /** Consumer kafkajs mới; được ngắt khi ứng dụng dừng. */
  createConsumer(config: ConsumerConfig): Consumer {
    const consumer = this.kafka.consumer(config);
    this.consumers.push(consumer);
    return consumer;
  }

  admin(): Admin {
    return this.kafka.admin();
  }

  private async getProducer(): Promise<Producer> {
    if (this.producer) return this.producer;
    if (!this.connecting) {
      const producer = this.kafka.producer({ allowAutoTopicCreation: false });
      this.connecting = producer
        .connect()
        .then(() => {
          this.producer = producer;
          return producer;
        })
        .catch((error: Error) => {
          this.logger.error(`Không kết nối được producer Kafka: ${error.message}`);
          throw error;
        })
        .finally(() => {
          this.connecting = null;
        });
    }
    return this.connecting;
  }
}
