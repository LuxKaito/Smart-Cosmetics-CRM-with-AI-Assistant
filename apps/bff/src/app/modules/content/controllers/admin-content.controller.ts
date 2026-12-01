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
  BannerReorderDto,
  BannerSlotsResponseDto,
  BannerUpdateDto,
  ContentDeleteResponseDto,
  PostDetailResponseDto,
  PostListResponseDto,
  PostPayloadDto,
  PostPinsDto,
  PostPinsResponseDto,
  PostUpdateDto,
} from '@common/interfaces/gateway/content/content.dto';
import { ResponseDto } from '@common/interfaces/gateway/response.interface';
import { TcpClient } from '@common/interfaces/tcp/common/tcp-client.interface';
import {
  AdminBannerCreateTcpRequest,
  AdminBannerReorderTcpRequest,
  AdminBannerSlotsTcpRequest,
  AdminBannerSlotsTcpResponse,
  AdminBannerUpdateTcpRequest,
  AdminPostCreateTcpRequest,
  AdminPostGetByIdTcpRequest,
  AdminPostListTcpRequest,
  AdminPostSetPinsTcpRequest,
  AdminPostSetPinsTcpResponse,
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
      'Mọi bài viết (cả bản nháp), lọc theo loại (category), trạng thái (status: DRAFT|SCHEDULED|PUBLISHED), ' +
      'tiêu đề (search), bài ghim (pinned=true); không kèm nội dung',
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

  // Khai trước 'posts/:id' để ':id' không bắt mất đường dẫn 'posts/pins'.
  @Put('posts/pins')
  @Permissions([PERMISSION.CONTENT_UPDATE])
  @ApiOperation({
    summary:
      'Ghim bài lên "Góc làm đẹp" của trang chủ: gửi toàn bộ danh sách theo thứ tự hiển thị ([] để bỏ hết); ' +
      'tối đa 8 bài đang hiện, không phải trang chính sách, sai thì POST_PINS_INVALID',
  })
  @ApiOkResponse({ type: PostPinsResponseDto })
  setPostPins(@Body() body: PostPinsDto, @ProcessId() processId: string) {
    return this.catalogClient
      .send<AdminPostSetPinsTcpResponse, AdminPostSetPinsTcpRequest>(TCP_REQUEST_MESSAGE.CONTENT.ADMIN_POST_SET_PINS, {
        data: { ids: body.ids },
        processId,
      })
      .pipe(map((response) => new ResponseDto<PostPinsResponseDto>({ data: response.data })));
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

  @Get('slots')
  @Permissions([PERMISSION.CONTENT_UPDATE])
  @ApiOperation({
    summary:
      'Các ô ảnh của trang chủ theo thứ tự trên trang: giới hạn, tỉ lệ ảnh, kích thước gợi ý, cách hiển thị khi trống, ' +
      'số ảnh đang hiện và đang lên lịch; kèm số bài ghim ở "Góc làm đẹp"',
  })
  @ApiOkResponse({ type: BannerSlotsResponseDto })
  getSlots(@ProcessId() processId: string) {
    return this.catalogClient
      .send<AdminBannerSlotsTcpResponse, AdminBannerSlotsTcpRequest>(TCP_REQUEST_MESSAGE.CONTENT.ADMIN_BANNER_SLOTS, {
        data: {},
        processId,
      })
      .pipe(map((response) => new ResponseDto<BannerSlotsResponseDto>({ data: response.data })));
  }

  @Get('banners')
  @Permissions([PERMISSION.CONTENT_UPDATE])
  @ApiOperation({
    summary: 'Mọi banner (cả banner đang tắt), theo ô và thứ tự, kèm trạng thái tính ra (displayStatus)',
  })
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
  @ApiOperation({
    summary:
      'Thêm banner; ảnh tải lên trước qua POST /media/upload rồi gửi imageUrl và publicId. Ô đã đủ ảnh trong khoảng ' +
      'thời gian này thì BANNER_SLOT_FULL (409), endsAt <= startsAt thì BANNER_SCHEDULE_INVALID, ô HOT / BESTSELLER ' +
      'sai liên kết thì BANNER_LINK_INVALID, tab "Top bán chạy" đã có ảnh hiện cùng lúc thì BANNER_TAB_TAKEN (409)',
  })
  @ApiCreatedResponse({ type: BannerDetailResponseDto })
  createBanner(@Body() body: BannerPayloadDto, @ProcessId() processId: string) {
    return this.catalogClient
      .send<BannerDetailTcpResponse, AdminBannerCreateTcpRequest>(TCP_REQUEST_MESSAGE.CONTENT.ADMIN_BANNER_CREATE, {
        data: body,
        processId,
      })
      .pipe(map((response) => created<BannerDetailResponseDto>(response.data)));
  }

  // Khai trước 'banners/:id' để ':id' không bắt mất đường dẫn 'banners/reorder'.
  @Put('banners/reorder')
  @Permissions([PERMISSION.CONTENT_UPDATE])
  @ApiOperation({
    summary:
      'Đổi thứ tự một ô: ids là toàn bộ banner của ô (cả banner đang tắt) theo thứ tự mới; trả lại banner của ô đã xếp',
  })
  @ApiOkResponse({ type: BannerListResponseDto })
  reorderBanners(@Body() body: BannerReorderDto, @ProcessId() processId: string) {
    return this.catalogClient
      .send<BannerListTcpResponse, AdminBannerReorderTcpRequest>(TCP_REQUEST_MESSAGE.CONTENT.ADMIN_BANNER_REORDER, {
        data: { position: body.position, ids: body.ids },
        processId,
      })
      .pipe(map((response) => new ResponseDto<BannerListResponseDto>({ data: response.data })));
  }

  @Put('banners/:id')
  @Permissions([PERMISSION.CONTENT_UPDATE])
  @ApiOperation({
    summary:
      'Sửa banner: ảnh, liên kết, ô, thứ tự, khung giờ, bật tắt; bật lại hoặc đổi giờ khi ô đã đủ thì BANNER_SLOT_FULL (409)',
  })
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
