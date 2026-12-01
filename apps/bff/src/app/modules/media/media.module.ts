import { Module } from '@nestjs/common';
import { ConfigModule, ConfigType } from '@nestjs/config';
import { ClientsModule } from '@nestjs/microservices';
import { MulterModule } from '@nestjs/platform-express';
import { TCP_SERVICES, TcpProvider } from '@common/configuration/tcp.config';
import { MediaController } from './controllers/media.controller';
import { UploadErrorInterceptor } from './interceptors/upload-error.interceptor';
import { bffMediaConfig } from './media.config';

@Module({
  imports: [
    ClientsModule.registerAsync([TcpProvider(TCP_SERVICES.MEDIA_SERVICE)]),
    // Không khai `dest` hay `storage`: multer giữ tệp trong bộ nhớ, đủ cho ảnh tối đa 10 MB và không để lại tệp tạm.
    MulterModule.registerAsync({
      imports: [ConfigModule.forFeature(bffMediaConfig)],
      inject: [bffMediaConfig.KEY],
      useFactory: (config: ConfigType<typeof bffMediaConfig>) => ({
        limits: { fileSize: config.maxImageBytes, files: 1, fields: 5 },
        // Tên tệp tiếng Việt: trình duyệt gửi UTF-8, mặc định của multer là latin1 nên phải khai rõ.
        defParamCharset: 'utf8',
      }),
    }),
  ],
  controllers: [MediaController],
  providers: [UploadErrorInterceptor],
})
export class MediaModule {}
