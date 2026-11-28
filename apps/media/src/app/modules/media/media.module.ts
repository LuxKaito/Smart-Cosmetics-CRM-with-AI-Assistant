import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { MediaController } from './controllers/media.controller';
import { MediaService } from './services/media.service';
import { FILE_STORAGE, FileStorage } from './storage/file-storage.interface';
import { R2FileStorage } from './storage/r2-file.storage';

@Module({
  controllers: [MediaController],
  providers: [
    MediaService,
    {
      // Mọi tệp lưu trên Cloudflare R2; khoá đã được kiểm tra lúc khởi động (MediaConfiguration).
      provide: FILE_STORAGE,
      inject: [ConfigService],
      useFactory: (configService: ConfigService): FileStorage => {
        const get = (key: string): string => configService.get<string>(`MEDIA_CONFIG.${key}`) as string;
        return new R2FileStorage(
          {
            ACCOUNT_ID: get('R2_ACCOUNT_ID'),
            BUCKET: get('R2_BUCKET'),
            ACCESS_KEY_ID: get('R2_ACCESS_KEY_ID'),
            SECRET_ACCESS_KEY: get('R2_SECRET_ACCESS_KEY'),
            PREFIX: get('R2_PREFIX'),
          },
          get('BFF_PUBLIC_URL'),
          configService.get<string>('GLOBAL_PREFIX') as string,
        );
      },
    },
  ],
})
export class MediaModule {}
