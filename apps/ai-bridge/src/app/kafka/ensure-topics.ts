import { Logger } from '@nestjs/common';
import { Kafka, logLevel } from 'kafkajs';

/** Tên chủ đề, hoặc tên kèm số phân vùng tối thiểu (chủ đề `ai-bridge.retry` cần một phân vùng cho mỗi mức chờ). */
export type TopicSpec = string | { topic: string; numPartitions: number };

/**
 * Tạo các chủ đề còn thiếu trước khi consumer đăng ký nghe (cùng cách làm với dịch vụ mail).
 * Lý do: khi chủ đề chưa có (bên phát chưa phát lần nào), yêu cầu metadata đầu tiên của consumer nhận lỗi
 * UNKNOWN_TOPIC_OR_PARTITION và làm ứng dụng dừng lúc khởi động, dù broker có bật tự tạo chủ đề.
 * Số phân vùng và số bản sao lấy theo mặc định của broker (-1), giống hệt chủ đề do broker tự tạo, trừ khi khai số
 * phân vùng; chủ đề đã có nhưng ít phân vùng hơn số khai thì được tăng thêm (Kafka chỉ cho tăng, không cho giảm).
 */
export const ensureTopics = async (brokers: string[], clientId: string, topics: TopicSpec[]): Promise<void> => {
  const specs = topics.map((spec) => (typeof spec === 'string' ? { topic: spec, numPartitions: -1 } : spec));
  const admin = new Kafka({ clientId, brokers, logLevel: logLevel.ERROR }).admin();
  await admin.connect();
  try {
    const existing = new Set(await admin.listTopics());
    const missing = specs.filter(({ topic }) => !existing.has(topic));
    if (missing.length > 0) {
      await admin.createTopics({
        waitForLeaders: true,
        topics: missing.map(({ topic, numPartitions }) => ({ topic, numPartitions })),
      });
      Logger.log(`Đã tạo chủ đề Kafka còn thiếu: ${missing.map(({ topic }) => topic).join(', ')}`, 'Kafka');
    }

    const sized = specs.filter(({ topic, numPartitions }) => numPartitions > 0 && existing.has(topic));
    if (sized.length === 0) return;
    const metadata = await admin.fetchTopicMetadata({ topics: sized.map(({ topic }) => topic) });
    for (const { topic, numPartitions } of sized) {
      const current = metadata.topics.find((item) => item.name === topic)?.partitions.length ?? 0;
      if (current > 0 && current < numPartitions) {
        await admin.createPartitions({ topicPartitions: [{ topic, count: numPartitions }] });
        Logger.log(`Đã tăng số phân vùng của ${topic} từ ${current} lên ${numPartitions}`, 'Kafka');
      }
    }
  } finally {
    await admin.disconnect();
  }
};
