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
  PostListQueryDto,
  PostListResponseDto,
  PostPayloadDto,
  PostPinsDto,
  PostPinsResponseDto,
  PostUpdateDto,
} from '../../gateway/content/content.dto';

// Hợp đồng TCP giữa BFF và catalog cho bài viết và banner.

export type PostListTcpRequest = PostListQueryDto;
export type PostListTcpResponse = PostListResponseDto;

/** Slug của bài viết đã xuất bản. */
export type PostGetBySlugTcpRequest = string;
export type PostDetailTcpResponse = PostDetailResponseDto;

export type AdminPostListTcpRequest = AdminPostListQueryDto;

/** Khoá chính của bài viết (mọi trạng thái); trả về như PostDetailTcpResponse. */
export type AdminPostGetByIdTcpRequest = string;

export interface AdminPostCreateTcpRequest {
  payload: PostPayloadDto;
  /** users.id của người tạo (bên user-access), để biết ai viết bài. */
  authorUserId: string | null;
}

export interface AdminPostUpdateTcpRequest {
  /** Khoá chính của bài viết. */
  id: string;
  payload: PostUpdateDto;
}

/** Khoá chính của bài viết hoặc banner cần xoá. */
export type ContentDeleteTcpRequest = string;
export type ContentDeleteTcpResponse = ContentDeleteResponseDto;

export type BannerListTcpRequest = BannerListQueryDto;
export type BannerListTcpResponse = BannerListResponseDto;
export type BannerDetailTcpResponse = BannerDetailResponseDto;

export type AdminBannerCreateTcpRequest = BannerPayloadDto;

export interface AdminBannerUpdateTcpRequest {
  /** Khoá chính của banner. */
  id: string;
  payload: BannerUpdateDto;
}

/** Định nghĩa các ô trang chủ kèm số ảnh đang hiện / lên lịch và số bài đang ghim; không có tham số. */
export type AdminBannerSlotsTcpRequest = Record<string, never>;
export type AdminBannerSlotsTcpResponse = BannerSlotsResponseDto;

/** Đổi thứ tự cả ô; trả lại banner của ô theo thứ tự mới (như BannerListTcpResponse). */
export type AdminBannerReorderTcpRequest = BannerReorderDto;

/** Thay toàn bộ danh sách bài ghim trên trang chủ. */
export type AdminPostSetPinsTcpRequest = PostPinsDto;
export type AdminPostSetPinsTcpResponse = PostPinsResponseDto;
