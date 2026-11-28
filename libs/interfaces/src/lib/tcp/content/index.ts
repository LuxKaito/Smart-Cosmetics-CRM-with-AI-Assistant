import {
  AdminPostListQueryDto,
  BannerDetailResponseDto,
  BannerListQueryDto,
  BannerListResponseDto,
  BannerPayloadDto,
  BannerUpdateDto,
  ContentDeleteResponseDto,
  PostDetailResponseDto,
  PostListQueryDto,
  PostListResponseDto,
  PostPayloadDto,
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
