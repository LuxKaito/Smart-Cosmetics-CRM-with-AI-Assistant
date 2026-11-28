import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { MailModule } from './modules/mail/mail.module';
import { CONFIGURATION, ConfigurationType } from '../configuration';

@Module({
  imports: [ConfigModule.forRoot({ isGlobal: true, load: [() => CONFIGURATION] }), MailModule],
})
export class AppModule {
  static CONFIGURATION: ConfigurationType = CONFIGURATION;
}
