import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { MediaModule } from './modules/media/media.module';
import { CONFIGURATION, ConfigurationType } from '../configuration';

@Module({
  imports: [ConfigModule.forRoot({ isGlobal: true, load: [() => CONFIGURATION] }), MediaModule],
})
export class AppModule {
  static CONFIGURATION: ConfigurationType = CONFIGURATION;
}
