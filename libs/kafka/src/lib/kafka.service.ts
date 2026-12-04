import { Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { ClientKafka } from '@nestjs/microservices';
import { lastValueFrom } from 'rxjs';
import { KAFKA_TOPIC } from '@common/constants/enum/kafka.enum';

/**
 * Phát sự kiện lên Kafka. Gọi SAU KHI transaction ghi dữ liệu đã thành công (mục 4.6 của tài liệu thiết kế).
 * Phát lỗi không làm hỏng nghiệp vụ: lỗi được ghi log, dữ liệu gốc vẫn đúng và tác vụ phát lại ban đêm sẽ bù.
 * Kết nối hỏng (Kafka chưa sẵn sàng, mất kết nối) tự kết nối lại ở lần phát kế tiếp.
 */
export class KafkaService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(KafkaService.name);

  constructor(private readonly client: ClientKafka) {}

  async onModuleInit() {
    try {
      await this.client.connect();
    } catch (error) {
      this.logger.error('Không kết nối được Kafka: ' + (error as Error).message);
      await this.resetConnection();
    }
  }

  async onModuleDestroy() {
    await this.client.close();
  }

  /**
   * Phát lỗi thì bỏ kết nối hiện tại rồi phát lại một lần. ClientKafka giữ promise kết nối đầu tiên: dịch vụ khởi
   * động trước Kafka (máy chủ khởi động lại) thì mọi lần phát sau đều trả lại lỗi cũ dù Kafka đã chạy, cho tới khi
   * close() xoá promise đó.
   *
   * @param key khoá phân vùng (ví dụ mã đơn) để các sự kiện của cùng một đối tượng giữ đúng thứ tự
   */
  async emit<T extends object>(topic: KAFKA_TOPIC, payload: T, key?: string): Promise<boolean> {
    const message = key ? { key, value: payload } : payload;
    try {
      await lastValueFrom(this.client.emit(topic, message));
      return true;
    } catch {
      await this.resetConnection();
    }
    try {
      await lastValueFrom(this.client.emit(topic, message));
      return true;
    } catch (error) {
      this.logger.error('Phát sự kiện ' + topic + ' thất bại: ' + (error as Error).message);
      await this.resetConnection();
      return false;
    }
  }

  /** Bỏ kết nối hỏng để lần phát sau kết nối mới. */
  private async resetConnection(): Promise<void> {
    await this.client.close().catch(() => undefined);
  }
}
