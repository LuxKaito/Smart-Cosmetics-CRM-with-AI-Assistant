import { BaseConfiguration } from '@common/configuration/base.config';
import { AppConfiguration } from '@common/configuration/app.config';
import { KafkaConfiguration } from '@common/configuration/kafka.config';
import { TcpConfiguration } from '@common/configuration/tcp.config';
import { ValidateNested } from 'class-validator';
import { Type } from 'class-transformer';
import { MailConfiguration } from './mail.config';

class Configuration extends BaseConfiguration {
  @ValidateNested()
  @Type(() => AppConfiguration)
  APP_CONFIG = new AppConfiguration('MAIL_APP_PORT', 3297);

  /** Địa chỉ TCP của các dịch vụ; mail chỉ gọi catalog (`CATALOG_SERVICE_HOST`, `TCP_CATALOG_SERVICE_PORT`) để đọc cài đặt cửa hàng. */
  @ValidateNested()
  @Type(() => TcpConfiguration)
  TCP_SERV = new TcpConfiguration();

  /** Broker Kafka mà dịch vụ nghe sự kiện (`KAFKA_BROKERS`). */
  @ValidateNested()
  @Type(() => KafkaConfiguration)
  KAFKA_CONFIG = new KafkaConfiguration();

  /** SMTP, người gửi, số lần gửi lại, thời gian chống gửi trùng (`MAIL_*`). */
  @ValidateNested()
  @Type(() => MailConfiguration)
  MAIL_CONFIG = new MailConfiguration();
}

export const CONFIGURATION = new Configuration();

export type ConfigurationType = typeof CONFIGURATION;

CONFIGURATION.validate();
