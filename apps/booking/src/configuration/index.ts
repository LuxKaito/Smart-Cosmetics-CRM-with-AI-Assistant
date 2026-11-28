import { BaseConfiguration } from '@common/configuration/base.config';
import { AppConfiguration } from '@common/configuration/app.config';
import { KafkaConfiguration } from '@common/configuration/kafka.config';
import { TcpConfiguration } from '@common/configuration/tcp.config';
import { TypeOrmConfiguration } from '@common/configuration/type-orm.config';
import { ValidateNested } from 'class-validator';
import { Type } from 'class-transformer';
import { BookingConfiguration } from './booking.config';

class Configuration extends BaseConfiguration {
  /** Cổng HTTP nội bộ (health check): `BOOKING_PORT`. Windows có thể giữ dải 3307–3706 nên dùng 3299. */
  @ValidateNested()
  @Type(() => AppConfiguration)
  APP_CONFIG = new AppConfiguration('BOOKING_PORT', 3299);

  @ValidateNested()
  @Type(() => TcpConfiguration)
  TCP_SERV = new TcpConfiguration();

  /** Database riêng của booking; đọc các biến `BOOKING_DB_*`. */
  @ValidateNested()
  @Type(() => TypeOrmConfiguration)
  TYPEORM_CONFIG = new TypeOrmConfiguration('BOOKING_DB');

  @ValidateNested()
  @Type(() => KafkaConfiguration)
  KAFKA_CONFIG = new KafkaConfiguration();

  /** Đọc các biến `BOOKING_*` còn lại. */
  @ValidateNested()
  @Type(() => BookingConfiguration)
  BOOKING_CONFIG = new BookingConfiguration();
}

export const CONFIGURATION = new Configuration();

export type ConfigurationType = typeof CONFIGURATION;

CONFIGURATION.validate();
