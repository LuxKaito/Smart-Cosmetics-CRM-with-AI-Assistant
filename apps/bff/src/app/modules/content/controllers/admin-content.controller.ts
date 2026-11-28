import { Body, Controller, Delete, Get, HttpStatus, Inject, Param, Post, Put, Query } from '@nestjs/common';
import { ApiCreatedResponse, ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { map } from 'rxjs';
import { TCP_SERVICES } from '@common/configuration/tcp.config';
import { HTTP_MESSAGE } from '@common/constants/enum/http-message.enum';
import { PERMISSION } from '@common/constants/enum/role.enum';
import { TCP_REQUEST_MESSAGE } from '@common/constants/enum/tcp-request-message.enum';
import { Authorization } from '@common/decorators/authorizer.decorator';
import { Permissions } from '@common/decorators/permission.decorator';
import { ProcessId } from '@common/decorators/process-id.decorator';
import { UserData } from '@common/decorators/user-data.decorator';
import { AuthorizedUser } from '@common/interfaces/common/authorized-user.interface';
import {
  AdminPostListQueryDto,
  BannerDetailResponseDto,
  BannerListQueryDto,
  BannerListResponseDto,
  BannerPayloadDto,
  BannerUpdateDto,
  ContentDeleteResponseDto,
  PostDetailResponseDto,
  PostListResponseDto,
  PostPayloadDto,
  PostUpdateDto,
} from '@common/interfaces/gateway/content/content.dto';
import { ResponseDto } from '@common/interfaces/gateway/response.interface';
import { TcpClient } from '@common/interfaces/tcp/common/tcp-client.interface';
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
  PostListTcpResponse,
} from '@common/interfaces/tcp/content';

const created = <T>(data: T | undefined) =>
  new ResponseDto<T>({ data, message: HTTP_MESSAGE.CREATED, statusCode: HttpStatus.CREATED });

/**
 * Quản trị bài viết và banner. Bảng quyền chưa có quyền "xem" riêng cho nội dung, nên hai API danh sách dùng quyền
 * `content.update` (ai sửa được nội dung thì xem được danh sách quản trị, kể cả bản nháp).
 */
@ApiTags('Admin - Content')
@Controller('admin/content')
@Authorization({ secured: true })
export class AdminContentController {
  constructor(@Inject(TCP_SERVICES.CATALOG_SERVICE) private readonly catalogClient: TcpClient) {}

  // ---------- bài viết ----------

  @Get('posts')
  @Permissions([PERMISSION.CONTENT_UPDATE])
  @ApiOperation({
    summary:
      'Mọi bài viết (cả bản nháp), lọc theo loại (category), trạng thái (status), tiêu đề (search); không kèm nội dung',
  })
  @ApiOkResponse({ type: PostListResponseDto })
  getPosts(@Query() query: AdminPostListQueryDto, @ProcessId() processId: string) {
    return this.catalogClient
      .send<PostListTcpResponse, AdminPostListTcpRequest>(TCP_REQUEST_MESSAGE.CONTENT.ADMIN_POST_GET_LIST, {
        data: query,
        processId,
      })
      .pipe(map((response) => new ResponseDto<PostListResponseDto>({ data: response.data })));
  }

  @Get('posts/:id')
  @Permissions([PERMISSION.CONTENT_UPDATE])
  @ApiOperation({ summary: 'Một bài viết theo id (cả bản nháp), đủ nội dung, để nạp vào form sửa' })
  @ApiOkResponse({ type: PostDetailResponseDto })
  getPost(@Param('id') id: string, @ProcessId() processId: string) {
    return this.catalogClient
      .send<PostDetailTcpResponse, AdminPostGetByIdTcpRequest>(TCP_REQUEST_MESSAGE.CONTENT.ADMIN_POST_GET_BY_ID, {
        data: id,
        processId,
      })
      .pipe(map((response) => new ResponseDto<PostDetailResponseDto>({ data: response.data })));
  }

  @Post('posts')
  @Permissions([PERMISSION.CONTENT_CREATE])
  @ApiOperation({ summary: 'Tạo bài viết (mặc định là bản nháp); slug sinh từ tiêu đề nếu không gửi' })
  @ApiCreatedResponse({ type: PostDetailResponseDto })
  createPost(@Body() body: PostPayloadDto, @UserData() user: AuthorizedUser, @ProcessId() processId: string) {
    return this.catalogClient
      .send<PostDetailTcpResponse, AdminPostCreateTcpRequest>(TCP_REQUEST_MESSAGE.CONTENT.ADMIN_POST_CREATE, {
        data: { payload: body, authorUserId: user.id },
        processId,
      })
      .pipe(map((response) => created<PostDetailResponseDto>(response.data)));
  }

  @Put('posts/:id')
  @Permissions([PERMISSION.CONTENT_UPDATE])
  @ApiOperation({ summary: 'Sửa bài viết; xuất bản hoặc gỡ bằng trường status' })
  @ApiOkResponse({ type: PostDetailResponseDto })
  updatePost(@Param('id') id: string, @Body() body: PostUpdateDto, @ProcessId() processId: string) {
    return this.catalogClient
      .send<PostDetailTcpResponse, AdminPostUpdateTcpRequest>(TCP_REQUEST_MESSAGE.CONTENT.ADMIN_POST_UPDATE, {
        data: { id, payload: body },
        processId,
      })
      .pipe(map((response) => new ResponseDto<PostDetailResponseDto>({ data: response.data })));
  }

  @Delete('posts/:id')
  @Permissions([PERMISSION.CONTENT_DELETE])
  @ApiOperation({ summary: 'Xoá hẳn bài viết' })
  @ApiOkResponse({ type: ContentDeleteResponseDto })
  removePost(@Param('id') id: string, @ProcessId() processId: string) {
    return this.catalogClient
      .send<ContentDeleteTcpResponse, ContentDeleteTcpRequest>(TCP_REQUEST_MESSAGE.CONTENT.ADMIN_POST_DELETE, {
        data: id,
        processId,
      })
      .pipe(map((response) => new ResponseDto<ContentDeleteResponseDto>({ data: response.data })));
  }

  // ---------- banner ----------

  @Get('banners')
  @Permissions([PERMISSION.CONTENT_UPDATE])
  @ApiOperation({ summary: 'Mọi banner (cả banner đang tắt), theo vị trí và thứ tự' })
  @ApiOkResponse({ type: BannerListResponseDto })
  getBanners(@Query() query: BannerListQueryDto, @ProcessId() processId: string) {
    return this.catalogClient
      .send<BannerListTcpResponse, BannerListTcpRequest>(TCP_REQUEST_MESSAGE.CONTENT.ADMIN_BANNER_GET_LIST, {
        data: query,
        processId,
      })
      .pipe(map((response) => new ResponseDto<BannerListResponseDto>({ data: response.data })));
  }

  @Post('banners')
  @Permissions([PERMISSION.CONTENT_CREATE])
  @ApiOperation({ summary: 'Thêm banner; ảnh tải lên trước qua POST /media/upload rồi gửi imageUrl và publicId' })
  @ApiCreatedResponse({ type: BannerDetailResponseDto })
  createBanner(@Body() body: BannerPayloadDto, @ProcessId() processId: string) {
    return this.catalogClient
      .send<BannerDetailTcpResponse, AdminBannerCreateTcpRequest>(TCP_REQUEST_MESSAGE.CONTENT.ADMIN_BANNER_CREATE, {
        data: body,
        processId,
      })
      .pipe(map((response) => created<BannerDetailResponseDto>(response.data)));
  }

  @Put('banners/:id')
  @Permissions([PERMISSION.CONTENT_UPDATE])
  @ApiOperation({ summary: 'Sửa banner: ảnh, liên kết, vị trí, thứ tự, bật tắt' })
  @ApiOkResponse({ type: BannerDetailResponseDto })
  updateBanner(@Param('id') id: string, @Body() body: BannerUpdateDto, @ProcessId() processId: string) {
    return this.catalogClient
      .send<BannerDetailTcpResponse, AdminBannerUpdateTcpRequest>(TCP_REQUEST_MESSAGE.CONTENT.ADMIN_BANNER_UPDATE, {
        data: { id, payload: body },
        processId,
      })
      .pipe(map((response) => new ResponseDto<BannerDetailResponseDto>({ data: response.data })));
  }

  @Delete('banners/:id')
  @Permissions([PERMISSION.CONTENT_DELETE])
  @ApiOperation({ summary: 'Xoá banner' })
  @ApiOkResponse({ type: ContentDeleteResponseDto })
  removeBanner(@Param('id') id: string, @ProcessId() processId: string) {
    return this.catalogClient
      .send<ContentDeleteTcpResponse, ContentDeleteTcpRequest>(TCP_REQUEST_MESSAGE.CONTENT.ADMIN_BANNER_DELETE, {
        data: id,
        processId,
      })
      .pipe(map((response) => new ResponseDto<ContentDeleteResponseDto>({ data: response.data })));
  }
}
