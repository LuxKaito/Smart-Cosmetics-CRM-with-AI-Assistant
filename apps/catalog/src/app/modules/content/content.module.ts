import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { Category } from '../product/entities/category.entity';
import { ContentController } from './controllers/content.controller';
import { Banner } from './entities/banner.entity';
import { Post } from './entities/post.entity';
import { BannerService } from './services/banner.service';
import { PostService } from './services/post.service';

@Module({
  // Category: banner ô HOT phải liên kết tới danh mục có thật (/collections/{slug}).
  imports: [TypeOrmModule.forFeature([Post, Banner, Category])],
  controllers: [ContentController],
  providers: [PostService, BannerService],
})
export class ContentModule {}
