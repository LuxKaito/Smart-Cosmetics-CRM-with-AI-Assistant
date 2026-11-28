import { BannerResponseDto, PostResponseDto } from '@common/interfaces/gateway/content/content.dto';
import { Banner } from '../entities/banner.entity';
import { Post } from '../entities/post.entity';

/**
 * @param options.withBody false ở mọi danh sách (công khai và quản trị): thẻ bài viết không cần nội dung và ảnh trong
 * bài, mà mỗi bài dài hàng chục nghìn ký tự. Form sửa lấy đủ nội dung qua API chi tiết theo id.
 */
export const toPostResponse = (post: Post, options: { withBody: boolean }): PostResponseDto => ({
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
  createdAt: post.createdAt.toISOString(),
  updatedAt: post.updatedAt.toISOString(),
});

export const toBannerResponse = (banner: Banner): BannerResponseDto => ({
  _id: banner.id,
  title: banner.title,
  imageUrl: banner.imageUrl,
  publicId: banner.publicId,
  linkUrl: banner.linkUrl ?? '',
  position: banner.position,
  sortOrder: banner.sortOrder,
  isActive: banner.isActive,
  createdAt: banner.createdAt.toISOString(),
  updatedAt: banner.updatedAt.toISOString(),
});
