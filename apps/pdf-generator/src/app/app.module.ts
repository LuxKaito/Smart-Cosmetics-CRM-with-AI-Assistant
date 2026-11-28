import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { InvoiceModule } from './modules/invoice/invoice.module';
import { CONFIGURATION, ConfigurationType } from '../configuration';

@Module({
  imports: [ConfigModule.forRoot({ isGlobal: true, load: [() => CONFIGURATION] }), InvoiceModule],
})
export class AppModule {
  static CONFIGURATION: ConfigurationType = CONFIGURATION;
}
