import { BaseConfiguration } from '@common/configuration/base.config';
import { AppConfiguration } from '@common/configuration/app.config';
import { KafkaConfiguration } from '@common/configuration/kafka.config';
import { TcpConfiguration } from '@common/configuration/tcp.config';
import { TypeOrmConfiguration } from '@common/configuration/type-orm.config';
import { ValidateNested } from 'class-validator';
import { Type } from 'class-transformer';
import { OrderConfiguration, PaymentConfiguration } from './order.config';

class Configuration extends BaseConfiguration {
  @ValidateNested()
  @Type(() => AppConfiguration)
  APP_CONFIG = new AppConfiguration('ORDER_PORT', 3301);

  @ValidateNested()
  @Type(() => TcpConfiguration)
  TCP_SERV = new TcpConfiguration();

  /** Database riêng của order; đọc các biến `ORDER_DB_*`. */
  @ValidateNested()
  @Type(() => TypeOrmConfiguration)
  TYPEORM_CONFIG = new TypeOrmConfiguration('ORDER_DB');

  @ValidateNested()
  @Type(() => KafkaConfiguration)
  KAFKA_CONFIG = new KafkaConfiguration();

  @ValidateNested()
  @Type(() => OrderConfiguration)
  ORDER_CONFIG = new OrderConfiguration();

  /** Đọc các biến `PAYMENT_*`. */
  @ValidateNested()
  @Type(() => PaymentConfiguration)
  PAYMENT_CONFIG = new PaymentConfiguration();
}

export const CONFIGURATION = new Configuration();

export type ConfigurationType = typeof CONFIGURATION;

CONFIGURATION.validate();
