import { BaseConfiguration } from '@common/configuration/base.config';
import { AppConfiguration } from '@common/configuration/app.config';
import { KafkaConfiguration } from '@common/configuration/kafka.config';
import { TcpConfiguration } from '@common/configuration/tcp.config';
import { TypeOrmConfiguration } from '@common/configuration/type-orm.config';
import { ValidateNested } from 'class-validator';
import { Type } from 'class-transformer';

class Configuration extends BaseConfiguration {
  @ValidateNested()
  @Type(() => AppConfiguration)
  APP_CONFIG = new AppConfiguration('CATALOG_PORT', 3302);

  @ValidateNested()
  @Type(() => TcpConfiguration)
  TCP_SERV = new TcpConfiguration();

  /** Database riêng của catalog; đọc các biến `CATALOG_DB_*`. */
  @ValidateNested()
  @Type(() => TypeOrmConfiguration)
  TYPEORM_CONFIG = new TypeOrmConfiguration('CATALOG_DB');

  /** Kafka: phát product-upserted và nghe order-status-changed; đọc biến `KAFKA_BROKERS`. */
  @ValidateNested()
  @Type(() => KafkaConfiguration)
  KAFKA_CONFIG = new KafkaConfiguration();
}

export const CONFIGURATION = new Configuration();

export type ConfigurationType = typeof CONFIGURATION;

CONFIGURATION.validate();
