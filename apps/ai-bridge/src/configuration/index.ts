import { BaseConfiguration } from '@common/configuration/base.config';
import { AppConfiguration } from '@common/configuration/app.config';
import { KafkaConfiguration } from '@common/configuration/kafka.config';
import { TcpConfiguration } from '@common/configuration/tcp.config';
import { ValidateNested } from 'class-validator';
import { Type } from 'class-transformer';
import { BridgeConfiguration, ChatbotApiConfiguration, ChatbotDbConfiguration } from './bridge.config';

class Configuration extends BaseConfiguration {
  @ValidateNested()
  @Type(() => AppConfiguration)
  APP_CONFIG = new AppConfiguration('AI_BRIDGE_PORT', 3298);

  @ValidateNested()
  @Type(() => TcpConfiguration)
  TCP_SERV = new TcpConfiguration();

  /** Broker Kafka mà dịch vụ nghe sự kiện (`KAFKA_BROKERS`). */
  @ValidateNested()
  @Type(() => KafkaConfiguration)
  KAFKA_CONFIG = new KafkaConfiguration();

  /**
   * PostgreSQL của smart-cosmetics-chatbot (`CHATBOT_DB_*`, vai trò app_rw). Dùng thư viện `pg` trực tiếp, KHÔNG dùng TypeORM:
   * cấu trúc bảng thuộc về chatbot (migration alembic của nó), dịch vụ này chỉ ghi dữ liệu.
   */
  @ValidateNested()
  @Type(() => ChatbotDbConfiguration)
  CHATBOT_DB = new ChatbotDbConfiguration();

  @ValidateNested()
  @Type(() => BridgeConfiguration)
  BRIDGE_CONFIG = new BridgeConfiguration();

  @ValidateNested()
  @Type(() => ChatbotApiConfiguration)
  CHATBOT_API = new ChatbotApiConfiguration();
}

export const CONFIGURATION = new Configuration();

export type ConfigurationType = typeof CONFIGURATION;

CONFIGURATION.validate();
