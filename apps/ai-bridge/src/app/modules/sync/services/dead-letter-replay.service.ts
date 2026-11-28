import { Injectable, Logger } from '@nestjs/common';
import { KAFKA_GROUP, KAFKA_TOPIC } from '@common/constants/enum/kafka.enum';
import { BridgeKafkaService } from '../../../kafka/bridge-kafka.service';
import { originalValueOf, parseDeadEnvelope } from '../utils/retry-policy.util';
import { SYNC_TOPICS } from './chatbot-sync.service';

const REPLAYABLE_TOPICS: string[] = [...SYNC_TOPICS];

export interface DeadReplayStats {
  replayed: number;
  /** Phong bì hỏng, hoặc chủ đề gốc không phải chủ đề ai-bridge nghe: không phát (đã ghi log), vẫn đánh dấu đã xử lý. */
  skipped: number;
  byTopic: Record<string, number>;
}

/** Không có thông điệp mới trong khoảng này thì coi như đã đọc hết (phòng khi offset cuối không đọc tới được). */
const IDLE_TIMEOUT_MS = 30_000;

/**
 * Lệnh `npx nx run ai-bridge:replay-dead`: phát lại các sự kiện trong `ai-bridge.dead` vào ĐÚNG chủ đề gốc với đúng
 * khoá, sau khi đã sửa nguyên nhân (ví dụ cấp lại quyền, sửa dữ liệu nguồn).
 * - Nhóm consumer riêng (`ai-bridge-dead-replay`) ghi nhớ offset đã phát lại: chạy lại lệnh không phát trùng.
 * - Chỉ đọc tới offset cuối chụp lúc bắt đầu, nên sự kiện chết thêm trong lúc chạy để lần sau.
 * - Phát về chủ đề gốc thì MỌI bên nghe chủ đề đó đều nhận lại: mail chống gửi trùng theo khoá (giữ 7 ngày), catalog
 *   chốt kho lặp lại được. Sự kiện chết quá 7 ngày của user-registered có thể làm mail gửi lại thư xác thực.
 */
@Injectable()
export class DeadLetterReplayService {
  private readonly logger = new Logger(DeadLetterReplayService.name);

  constructor(private readonly kafka: BridgeKafkaService) {}

  async replay(): Promise<DeadReplayStats> {
    const stats: DeadReplayStats = { replayed: 0, skipped: 0, byTopic: {} };
    const topic = KAFKA_TOPIC.AI_BRIDGE_DEAD;
    const groupId = KAFKA_GROUP.AI_BRIDGE_DEAD_REPLAY;

    const admin = this.kafka.admin();
    await admin.connect();
    let remaining: Map<number, bigint>;
    try {
      const ends = await admin.fetchTopicOffsets(topic);
      const committed = (await admin.fetchOffsets({ groupId, topics: [topic] }))[0]?.partitions ?? [];
      remaining = new Map();
      for (const { partition, offset, low } of ends) {
        const end = BigInt(offset);
        const done = committed.find((item) => item.partition === partition)?.offset;
        const start = done && Number(done) >= 0 ? BigInt(done) : BigInt(low);
        if (start < end) remaining.set(partition, end);
      }
    } finally {
      await admin.disconnect();
    }
    if (remaining.size === 0) {
      this.logger.log('ai-bridge.dead không có sự kiện nào chưa phát lại');
      return stats;
    }

    const consumer = this.kafka.createConsumer({ groupId, sessionTimeout: 30_000 });
    await consumer.connect();
    try {
      await consumer.subscribe({ topic, fromBeginning: true });
      await new Promise<void>((resolve, reject) => {
        let idle = setTimeout(resolve, IDLE_TIMEOUT_MS);
        consumer
          .run({
            // Tự commit từng offset sau khi phát xong: thông điệp nằm sau offset cuối (chết thêm lúc đang chạy) không bao
            // giờ bị đánh dấu, lần chạy sau vẫn phát lại chúng.
            autoCommit: false,
            eachBatchAutoResolve: false,
            eachBatch: async ({ batch, resolveOffset, heartbeat, isRunning, isStale }) => {
              clearTimeout(idle);
              idle = setTimeout(resolve, IDLE_TIMEOUT_MS);
              const { partition } = batch;
              for (const message of batch.messages) {
                if (!isRunning() || isStale()) break;
                const end = remaining.get(partition);
                if (end === undefined || BigInt(message.offset) >= end) {
                  consumer.pause([{ topic, partitions: [partition] }]);
                  break;
                }
                const envelope = parseDeadEnvelope(message.value);
                if (!envelope || !REPLAYABLE_TOPICS.includes(envelope.originalTopic)) {
                  // Phong bì hỏng hoặc chủ đề lạ (ví dụ "(không rõ)" của phong bì thử lại hỏng): không có chỗ để phát
                  // về; phát vào chủ đề không tồn tại sẽ lỗi mãi và chặn mọi lần chạy sau ở đúng thông điệp này.
                  stats.skipped += 1;
                  this.logger.error(
                    `ai-bridge.dead offset ${message.offset}: không phát lại được (${envelope ? `chủ đề ${envelope.originalTopic}` : 'phong bì hỏng'}), bỏ qua`,
                  );
                } else {
                  await this.kafka.publish(envelope.originalTopic, [
                    { key: envelope.key, value: originalValueOf(envelope.payload) },
                  ]);
                  stats.replayed += 1;
                  stats.byTopic[envelope.originalTopic] = (stats.byTopic[envelope.originalTopic] ?? 0) + 1;
                  this.logger.log(
                    `Đã phát lại ${envelope.originalTopic} (khoá ${envelope.key ?? '-'}, lý do chết: ${envelope.reason})`,
                  );
                }
                resolveOffset(message.offset);
                await consumer.commitOffsets([{ topic, partition, offset: (BigInt(message.offset) + 1n).toString() }]);
                await heartbeat();
                if (BigInt(message.offset) + 1n >= end) {
                  remaining.delete(partition);
                  consumer.pause([{ topic, partitions: [partition] }]);
                  break;
                }
              }
              if (remaining.size === 0) {
                clearTimeout(idle);
                resolve();
              }
            },
          })
          .catch(reject);
      });
      await consumer.stop();
    } finally {
      await consumer.disconnect();
    }
    this.logger.log(`Phát lại hàng chết: ${JSON.stringify(stats)}`);
    return stats;
  }
}
