import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { AuthorizerModule } from './modules/authorizer/authorizer.module';
import { CONFIGURATION, ConfigurationType } from '../configuration';

@Module({
  imports: [ConfigModule.forRoot({ isGlobal: true, load: [() => CONFIGURATION] }), AuthorizerModule],
})
export class AppModule {
  static CONFIGURATION: ConfigurationType = CONFIGURATION;
}
