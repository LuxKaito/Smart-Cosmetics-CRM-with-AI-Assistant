import { Controller, Get, Inject, Param, Query } from '@nestjs/common';
import { ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { map } from 'rxjs';
import { TCP_SERVICES } from '@common/configuration/tcp.config';
import { TCP_REQUEST_MESSAGE } from '@common/constants/enum/tcp-request-message.enum';
import { ProcessId } from '@common/decorators/process-id.decorator';
import {
  BannerListQueryDto,
  BannerListResponseDto,
  PostDetailResponseDto,
  PostListQueryDto,
  PostListResponseDto,
} from '@common/interfaces/gateway/content/content.dto';
import { ResponseDto } from '@common/interfaces/gateway/response.interface';
import { TcpClient } from '@common/interfaces/tcp/common/tcp-client.interface';
import {
  BannerListTcpRequest,
  BannerListTcpResponse,
  PostDetailTcpResponse,
  PostGetBySlugTcpRequest,
  PostListTcpRequest,
  PostListTcpResponse,
} from '@common/interfaces/tcp/content';

/** Nội dung công khai: bài viết đã xuất bản và banner đang bật. Không cần đăng nhập. */
@ApiTags('Content')
@Controller('content')
export class ContentController {
  constructor(@Inject(TCP_SERVICES.CATALOG_SERVICE) private readonly catalogClient: TcpClient) {}

  @Get('posts')
  @ApiOperation({
    summary:
      'Bài viết đã xuất bản và đã tới ngày đăng, mới nhất trước; lọc theo loại bằng category=NEWS|REVIEW; ' +
      'pinned=true: bài ghim trên trang chủ theo pinnedOrder',
  })
  @ApiOkResponse({ type: PostListResponseDto })
  getPosts(@Query() query: PostListQueryDto, @ProcessId() processId: string) {
    return this.catalogClient
      .send<PostListTcpResponse, PostListTcpRequest>(TCP_REQUEST_MESSAGE.CONTENT.POST_GET_LIST, {
        data: query,
        processId,
      })
      .pipe(map((response) => new ResponseDto<PostListResponseDto>({ data: response.data })));
  }

  @Get('posts/:slug')
  @ApiOperation({ summary: 'Một bài viết đã xuất bản theo slug, kèm nội dung và ảnh trong bài' })
  @ApiOkResponse({ type: PostDetailResponseDto })
  getPost(@Param('slug') slug: string, @ProcessId() processId: string) {
    return this.catalogClient
      .send<PostDetailTcpResponse, PostGetBySlugTcpRequest>(TCP_REQUEST_MESSAGE.CONTENT.POST_GET_BY_SLUG, {
        data: slug,
        processId,
      })
      .pipe(map((response) => new ResponseDto<PostDetailResponseDto>({ data: response.data })));
  }

  @Get('banners')
  @ApiOperation({
    summary:
      'Banner đang hiện (bật và trong khung giờ), theo ô và thứ tự, tối đa bằng giới hạn của ô; ' +
      'lọc bằng position=HERO|PROMO|HOT|BESTSELLER|BRAND',
  })
  @ApiOkResponse({ type: BannerListResponseDto })
  getBanners(@Query() query: BannerListQueryDto, @ProcessId() processId: string) {
    return this.catalogClient
      .send<BannerListTcpResponse, BannerListTcpRequest>(TCP_REQUEST_MESSAGE.CONTENT.BANNER_GET_LIST, {
        data: query,
        processId,
      })
      .pipe(map((response) => new ResponseDto<BannerListResponseDto>({ data: response.data })));
  }
}
