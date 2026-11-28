import { IsArray, IsString } from 'class-validator';

export class KafkaConfiguration {
  /** Danh sách broker, lấy từ KAFKA_BROKERS (cách nhau bằng dấu phẩy). */
  @IsArray()
  @IsString({ each: true })
  BROKERS: string[];

  constructor() {
    this.BROKERS = (process.env['KAFKA_BROKERS'] || 'localhost:9092')
      .split(',')
      .map((broker) => broker.trim())
      .filter(Boolean);
  }
}
