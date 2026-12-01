import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { Brand } from '../product/entities/brand.entity';
import { Category } from '../product/entities/category.entity';
import { ContentController } from './controllers/content.controller';
import { Banner } from './entities/banner.entity';
import { Post } from './entities/post.entity';
import { BannerService } from './services/banner.service';
import { PostService } from './services/post.service';

@Module({
  // Category, Brand: banner ô HOT liên kết tới danh mục hoặc thương hiệu có thật, ô BESTSELLER tới tab có thật.
  imports: [TypeOrmModule.forFeature([Post, Banner, Category, Brand])],
  controllers: [ContentController],
  providers: [PostService, BannerService],
})
export class ContentModule {}
