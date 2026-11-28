import { INestMicroservice, Logger } from '@nestjs/common';
import { KafkaOptions, Transport } from '@nestjs/microservices';
import { Kafka, logLevel } from 'kafkajs';
import { hostname } from 'os';
import { KAFKA_GROUP, KAFKA_TOPIC } from '@common/constants/enum/kafka.enum';

/** Các chủ đề catalog nghe (xem OrderEventsController). */
export const CATALOG_TOPICS = [KAFKA_TOPIC.ORDER_STATUS_CHANGED];

const RETRY_DELAY_MS = 15_000;
const CONTEXT = 'KafkaConsumer';

const clientId = () => `${KAFKA_GROUP.CATALOG}-${hostname()}`;

/** Tuỳ chọn của consumer Kafka cho `app.connectMicroservice(...)` trong main.ts. */
export const kafkaConsumerOptions = (brokers: string[]): KafkaOptions => ({
  transport: Transport.KAFKA,
  options: {
    // Nest mặc định nối thêm "-server" vào clientId và groupId; để rỗng cho nhóm đúng tên trong KAFKA_GROUP.
    postfixId: '',
    client: { clientId: clientId(), brokers },
    consumer: { groupId: KAFKA_GROUP.CATALOG },
    // Lần đầu nhóm `catalog` xuất hiện thì đọc từ đầu chủ đề: một đơn đã giao hay đã huỷ trước khi catalog kịp nghe
    // vẫn phải được chốt hoặc trả hàng. Việc xử lý lặp lại được nên đọc lại sự kiện cũ không gây sai.
    subscribe: { fromBeginning: true },
  },
});

/**
 * Tạo các chủ đề còn thiếu trước khi consumer đăng ký nghe. Khi chủ đề chưa có (order chưa phát lần nào), yêu cầu
 * metadata đầu tiên của consumer nhận lỗi UNKNOWN_TOPIC_OR_PARTITION dù broker có bật tự tạo chủ đề.
 */
const ensureTopics = async (brokers: string[], topics: string[]): Promise<void> => {
  const admin = new Kafka({ clientId: clientId(), brokers, logLevel: logLevel.NOTHING }).admin();
  await admin.connect();
  try {
    const existing = new Set(await admin.listTopics());
    const missing = topics.filter((topic) => !existing.has(topic));
    if (missing.length === 0) return;
    await admin.createTopics({ waitForLeaders: true, topics: missing.map((topic) => ({ topic })) });
    Logger.log(`Đã tạo chủ đề Kafka còn thiếu: ${missing.join(', ')}`, CONTEXT);
  } finally {
    await admin.disconnect();
  }
};

/**
 * Bật consumer Kafka ở chế độ nền và thử lại cho tới khi được. Không chờ ở bước khởi động: order gọi giữ hàng, trả hàng
 * qua TCP và việc đó không được phụ thuộc vào Kafka (mục 4.6: mất sự kiện thì dữ liệu gốc vẫn đúng). Sự kiện phát ra
 * trong lúc consumer chưa lên vẫn nằm trong chủ đề và được đọc khi nó kết nối lại.
 */
export const startKafkaConsumer = async (consumer: INestMicroservice, brokers: string[]): Promise<void> => {
  for (;;) {
    try {
      await ensureTopics(brokers, CATALOG_TOPICS);
      await consumer.listen();
      Logger.log(`Đang nghe ${CATALOG_TOPICS.join(', ')} với nhóm "${KAFKA_GROUP.CATALOG}".`, CONTEXT);
      return;
    } catch (error) {
      Logger.error(
        `Chưa kết nối được Kafka (${(error as Error)?.message ?? error}); thử lại sau ${RETRY_DELAY_MS / 1000} giây.`,
        CONTEXT,
      );
      await new Promise((resolve) => setTimeout(resolve, RETRY_DELAY_MS));
    }
  }
};
