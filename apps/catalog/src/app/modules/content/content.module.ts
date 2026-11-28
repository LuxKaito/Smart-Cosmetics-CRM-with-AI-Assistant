import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { ContentController } from './controllers/content.controller';
import { Banner } from './entities/banner.entity';
import { Post } from './entities/post.entity';
import { BannerService } from './services/banner.service';
import { PostService } from './services/post.service';

@Module({
  imports: [TypeOrmModule.forFeature([Post, Banner])],
  controllers: [ContentController],
  providers: [PostService, BannerService],
})
export class ContentModule {}
