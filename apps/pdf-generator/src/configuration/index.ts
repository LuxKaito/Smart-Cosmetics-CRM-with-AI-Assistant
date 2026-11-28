import { BaseConfiguration } from '@common/configuration/base.config';
import { AppConfiguration } from '@common/configuration/app.config';
import { TcpConfiguration } from '@common/configuration/tcp.config';
import { ValidateNested } from 'class-validator';
import { Type } from 'class-transformer';
import { PdfConfiguration } from './pdf.config';

class Configuration extends BaseConfiguration {
  @ValidateNested()
  @Type(() => AppConfiguration)
  APP_CONFIG = new AppConfiguration('PDF_GENERATOR_PORT', 3305);

  @ValidateNested()
  @Type(() => TcpConfiguration)
  TCP_SERV = new TcpConfiguration();

  /** Trình duyệt dùng để in và thông tin cửa hàng trên hoá đơn. */
  @ValidateNested()
  @Type(() => PdfConfiguration)
  PDF_CONFIG = new PdfConfiguration();
}

export const CONFIGURATION = new Configuration();

export type ConfigurationType = typeof CONFIGURATION;

CONFIGURATION.validate();
