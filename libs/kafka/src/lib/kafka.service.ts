import { Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { ClientKafka } from '@nestjs/microservices';
import { lastValueFrom } from 'rxjs';
import { KAFKA_TOPIC } from '@common/constants/enum/kafka.enum';

/**
 * Phát sự kiện lên Kafka. Gọi SAU KHI transaction ghi dữ liệu đã thành công (mục 4.6 của tài liệu thiết kế).
 * Phát lỗi không làm hỏng nghiệp vụ: lỗi được ghi log, dữ liệu gốc vẫn đúng và tác vụ phát lại ban đêm sẽ bù.
 */
export class KafkaService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(KafkaService.name);

  constructor(private readonly client: ClientKafka) {}

  async onModuleInit() {
    try {
      await this.client.connect();
    } catch (error) {
      this.logger.error('Không kết nối được Kafka: ' + (error as Error).message);
    }
  }

  async onModuleDestroy() {
    await this.client.close();
  }

  /** @param key khoá phân vùng (ví dụ mã đơn) để các sự kiện của cùng một đối tượng giữ đúng thứ tự */
  async emit<T extends object>(topic: KAFKA_TOPIC, payload: T, key?: string): Promise<boolean> {
    try {
      await lastValueFrom(this.client.emit(topic, key ? { key, value: payload } : payload));
      return true;
    } catch (error) {
      this.logger.error('Phát sự kiện ' + topic + ' thất bại: ' + (error as Error).message);
      return false;
    }
  }
}
