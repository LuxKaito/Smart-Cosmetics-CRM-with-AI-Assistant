import { BannerResponseDto, PostResponseDto } from '@common/interfaces/gateway/content/content.dto';
import { Banner } from '../entities/banner.entity';
import { Post } from '../entities/post.entity';
import { bannerDisplayStatus } from '../utils/banner-slots';
import { postDisplayStatus } from '../utils/content-input.util';

/**
 * @param options.withBody false ở mọi danh sách (công khai và quản trị): thẻ bài viết không cần nội dung và ảnh trong
 * bài, mà mỗi bài dài hàng chục nghìn ký tự. Form sửa lấy đủ nội dung qua API chi tiết theo id.
 * @param options.now thời điểm tính `displayStatus` (mặc định lúc gọi)
 */
export const toPostResponse = (post: Post, options: { withBody: boolean; now?: Date }): PostResponseDto => ({
  _id: post.id,
  type: post.type,
  title: post.title,
  slug: post.slug,
  excerpt: post.excerpt,
  ...(options.withBody ? { content: post.content } : {}),
  contentFormat: post.contentFormat ?? 'TEXT',
  thumbnailUrl: post.thumbnailUrl,
  slogan: post.slogan,
  metaDescription: post.metaDescription ?? null,
  ...(options.withBody ? { detailImages: post.detailImages ?? [] } : {}),
  status: post.status,
  publishedAt: post.publishedAt ? post.publishedAt.toISOString() : null,
  pinnedOrder: post.pinnedOrder ?? null,
  displayStatus: postDisplayStatus(post, options.now ?? new Date()),
  createdAt: post.createdAt.toISOString(),
  updatedAt: post.updatedAt.toISOString(),
});

/** @param now thời điểm tính `displayStatus`; gọi trong `.map` thì truyền rõ, đừng để `.map` đưa chỉ số vào. */
export const toBannerResponse = (banner: Banner, now: Date = new Date()): BannerResponseDto => ({
  _id: banner.id,
  title: banner.title,
  imageUrl: banner.imageUrl,
  publicId: banner.publicId,
  mobileImageUrl: banner.mobileImageUrl ?? null,
  linkUrl: banner.linkUrl ?? '',
  position: banner.position,
  sortOrder: banner.sortOrder,
  isActive: banner.isActive,
  startsAt: banner.startsAt ? banner.startsAt.toISOString() : null,
  endsAt: banner.endsAt ? banner.endsAt.toISOString() : null,
  caption: banner.caption ?? null,
  displayStatus: bannerDisplayStatus(
    { isActive: banner.isActive, startsAt: banner.startsAt ?? null, endsAt: banner.endsAt ?? null },
    now,
  ),
  createdAt: banner.createdAt.toISOString(),
  updatedAt: banner.updatedAt.toISOString(),
});
