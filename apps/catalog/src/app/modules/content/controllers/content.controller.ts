import { Controller, UseInterceptors } from '@nestjs/common';
import { MessagePattern, Transport } from '@nestjs/microservices';
import { TCP_REQUEST_MESSAGE } from '@common/constants/enum/tcp-request-message.enum';
import { RequestParams } from '@common/decorators/request-param.decorator';
import { TcpLoggingInterceptor } from '@common/interceptors/tcp-logging.interceptor';
import { Response } from '@common/interfaces/tcp/common/response.interface';
import {
  AdminBannerCreateTcpRequest,
  AdminBannerUpdateTcpRequest,
  AdminPostCreateTcpRequest,
  AdminPostGetByIdTcpRequest,
  AdminPostListTcpRequest,
  AdminPostUpdateTcpRequest,
  BannerDetailTcpResponse,
  BannerListTcpRequest,
  BannerListTcpResponse,
  ContentDeleteTcpRequest,
  ContentDeleteTcpResponse,
  PostDetailTcpResponse,
  PostGetBySlugTcpRequest,
  PostListTcpRequest,
  PostListTcpResponse,
} from '@common/interfaces/tcp/content';
import { BannerService } from '../services/banner.service';
import { PostService } from '../services/post.service';

/** Thông điệp TCP của phần nội dung. Quyền `CONTENT_*` của các thông điệp quản trị đã được kiểm ở BFF. */
@Controller()
@UseInterceptors(TcpLoggingInterceptor)
export class ContentController {
  constructor(
    private readonly postService: PostService,
    private readonly bannerService: BannerService,
  ) {}

  // ---------- công khai ----------

  @MessagePattern(TCP_REQUEST_MESSAGE.CONTENT.POST_GET_LIST, Transport.TCP)
  async getPosts(@RequestParams() query: PostListTcpRequest): Promise<Response<PostListTcpResponse>> {
    return Response.success(await this.postService.getPublicList(query ?? {}));
  }

  @MessagePattern(TCP_REQUEST_MESSAGE.CONTENT.POST_GET_BY_SLUG, Transport.TCP)
  async getPostBySlug(@RequestParams() slug: PostGetBySlugTcpRequest): Promise<Response<PostDetailTcpResponse>> {
    return Response.success(await this.postService.getBySlug(slug));
  }

  @MessagePattern(TCP_REQUEST_MESSAGE.CONTENT.BANNER_GET_LIST, Transport.TCP)
  async getBanners(@RequestParams() query: BannerListTcpRequest): Promise<Response<BannerListTcpResponse>> {
    return Response.success(await this.bannerService.getPublicList(query ?? {}));
  }

  // ---------- quản trị: bài viết ----------

  @MessagePattern(TCP_REQUEST_MESSAGE.CONTENT.ADMIN_POST_GET_LIST, Transport.TCP)
  async getAdminPosts(@RequestParams() query: AdminPostListTcpRequest): Promise<Response<PostListTcpResponse>> {
    return Response.success(await this.postService.getAdminList(query ?? {}));
  }

  @MessagePattern(TCP_REQUEST_MESSAGE.CONTENT.ADMIN_POST_GET_BY_ID, Transport.TCP)
  async getAdminPost(@RequestParams() id: AdminPostGetByIdTcpRequest): Promise<Response<PostDetailTcpResponse>> {
    return Response.success(await this.postService.getAdminById(id));
  }

  @MessagePattern(TCP_REQUEST_MESSAGE.CONTENT.ADMIN_POST_CREATE, Transport.TCP)
  async createPost(@RequestParams() request: AdminPostCreateTcpRequest): Promise<Response<PostDetailTcpResponse>> {
    return Response.success(await this.postService.create(request));
  }

  @MessagePattern(TCP_REQUEST_MESSAGE.CONTENT.ADMIN_POST_UPDATE, Transport.TCP)
  async updatePost(@RequestParams() request: AdminPostUpdateTcpRequest): Promise<Response<PostDetailTcpResponse>> {
    return Response.success(await this.postService.update(request));
  }

  @MessagePattern(TCP_REQUEST_MESSAGE.CONTENT.ADMIN_POST_DELETE, Transport.TCP)
  async removePost(@RequestParams() id: ContentDeleteTcpRequest): Promise<Response<ContentDeleteTcpResponse>> {
    return Response.success(await this.postService.remove(id));
  }

  // ---------- quản trị: banner ----------

  @MessagePattern(TCP_REQUEST_MESSAGE.CONTENT.ADMIN_BANNER_GET_LIST, Transport.TCP)
  async getAdminBanners(@RequestParams() query: BannerListTcpRequest): Promise<Response<BannerListTcpResponse>> {
    return Response.success(await this.bannerService.getAdminList(query ?? {}));
  }

  @MessagePattern(TCP_REQUEST_MESSAGE.CONTENT.ADMIN_BANNER_CREATE, Transport.TCP)
  async createBanner(
    @RequestParams() payload: AdminBannerCreateTcpRequest,
  ): Promise<Response<BannerDetailTcpResponse>> {
    return Response.success(await this.bannerService.create(payload));
  }

  @MessagePattern(TCP_REQUEST_MESSAGE.CONTENT.ADMIN_BANNER_UPDATE, Transport.TCP)
  async updateBanner(
    @RequestParams() request: AdminBannerUpdateTcpRequest,
  ): Promise<Response<BannerDetailTcpResponse>> {
    return Response.success(await this.bannerService.update(request));
  }

  @MessagePattern(TCP_REQUEST_MESSAGE.CONTENT.ADMIN_BANNER_DELETE, Transport.TCP)
  async removeBanner(@RequestParams() id: ContentDeleteTcpRequest): Promise<Response<ContentDeleteTcpResponse>> {
    return Response.success(await this.bannerService.remove(id));
  }
}
