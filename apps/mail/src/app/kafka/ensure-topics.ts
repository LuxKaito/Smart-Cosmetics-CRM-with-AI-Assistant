import { Logger } from '@nestjs/common';
import { Kafka, logLevel } from 'kafkajs';

/**
 * Tạo các chủ đề còn thiếu trước khi consumer đăng ký nghe.
 * Lý do: khi chủ đề chưa có (bên phát chưa phát lần nào), yêu cầu metadata đầu tiên của consumer nhận lỗi
 * UNKNOWN_TOPIC_OR_PARTITION và làm ứng dụng dừng lúc khởi động, dù broker có bật tự tạo chủ đề.
 * Số phân vùng và số bản sao lấy theo mặc định của broker (-1), giống hệt chủ đề do broker tự tạo.
 */
export const ensureTopics = async (brokers: string[], clientId: string, topics: string[]): Promise<void> => {
  const admin = new Kafka({ clientId, brokers, logLevel: logLevel.ERROR }).admin();
  await admin.connect();
  try {
    const existing = new Set(await admin.listTopics());
    const missing = topics.filter((topic) => !existing.has(topic));
    if (missing.length === 0) return;
    await admin.createTopics({ waitForLeaders: true, topics: missing.map((topic) => ({ topic })) });
    Logger.log(`Đã tạo chủ đề Kafka còn thiếu: ${missing.join(', ')}`, 'Kafka');
  } finally {
    await admin.disconnect();
  }
};
