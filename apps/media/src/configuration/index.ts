import { BaseConfiguration } from '@common/configuration/base.config';
import { AppConfiguration } from '@common/configuration/app.config';
import { TcpConfiguration } from '@common/configuration/tcp.config';
import { ValidateNested } from 'class-validator';
import { Type } from 'class-transformer';
import { MediaConfiguration } from './media.config';

class Configuration extends BaseConfiguration {
  @ValidateNested()
  @Type(() => AppConfiguration)
  APP_CONFIG = new AppConfiguration('MEDIA_PORT', 3296);

  @ValidateNested()
  @Type(() => TcpConfiguration)
  TCP_SERV = new TcpConfiguration();

  /** Nơi lưu tệp: Cloudflare R2 (`R2_*`). */
  @ValidateNested()
  @Type(() => MediaConfiguration)
  MEDIA_CONFIG = new MediaConfiguration();
}

export const CONFIGURATION = new Configuration();

export type ConfigurationType = typeof CONFIGURATION;

CONFIGURATION.validate();
