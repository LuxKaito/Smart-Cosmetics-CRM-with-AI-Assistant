import { HttpStatus, Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Not, Repository } from 'typeorm';
import { ERROR_CODE } from '@common/constants/enum/error-code.enum';
import {
  AdminPostListQueryDto,
  ContentDeleteResponseDto,
  PostDetailResponseDto,
  PostListQueryDto,
  PostListResponseDto,
} from '@common/interfaces/gateway/content/content.dto';
import { AdminPostCreateTcpRequest, AdminPostUpdateTcpRequest } from '@common/interfaces/tcp/content';
import { rpcError } from '@common/utils/rpc.util';
import { slugify } from '@common/utils/string.util';
import { clampLimit, clampPage, searchTerms, toPagination } from '../../product/utils/product-query.util';
import { Post } from '../entities/post.entity';
import { toPostResponse } from '../mappers/content.mapper';
import {
  NormalizedPostInput,
  normalizePostInput,
  parsePostType,
  POST_STATUSES,
  PostStatus,
} from '../utils/content-input.util';
import { sanitizePostHtml } from '../utils/post-html.util';

const DEFAULT_ADMIN_PAGE_SIZE = 10;
const MAX_SLUG_LENGTH = 280;
/** Các cột của thẻ bài viết; bỏ `content` và `detail_images` để không kéo hàng trăm KB cho một trang danh sách. */
const CARD_COLUMNS = {
  id: true,
  type: true,
  title: true,
  slug: true,
  excerpt: true,
  contentFormat: true,
  thumbnailUrl: true,
  slogan: true,
  metaDescription: true,
  status: true,
  publishedAt: true,
  createdAt: true,
  updatedAt: true,
} as const;
const CARD_SELECT = Object.keys(CARD_COLUMNS).map((column) => `post.${column}`);

const isPostId = (id: unknown): id is string => typeof id === 'string' && /^\d{1,18}$/.test(id);

/** Bài viết: trang "Xem tin tức", "Review mỹ phẩm" chỉ hiện bài đã xuất bản; quản trị viên thấy cả bản nháp. */
@Injectable()
export class PostService {
  constructor(@InjectRepository(Post) private readonly posts: Repository<Post>) {}

  async getPublicList(query: PostListQueryDto): Promise<PostListResponseDto> {
    const page = clampPage(query?.page);
    const limit = clampLimit(query?.limit);
    const type = parsePostType(query?.category);
    // Loại bài không tồn tại: trả danh sách rỗng, giống cách API sản phẩm xử lý danh mục lạ.
    if (type === null) return { items: [], pagination: toPagination(page, limit, 0) };

    const [posts, total] = await this.posts.findAndCount({
      // Không lọc loại thì vẫn bỏ trang chính sách (POLICY): trang đó đọc theo slug, không nằm trong danh sách tin.
      where: { status: 'PUBLISHED', type: type ?? Not('POLICY') },
      select: CARD_COLUMNS,
      order: { publishedAt: 'DESC', id: 'DESC' },
      skip: (page - 1) * limit,
      take: limit,
    });
    return {
      items: posts.map((post) => toPostResponse(post, { withBody: false })),
      pagination: toPagination(page, limit, total),
    };
  }

  async getBySlug(slug: string): Promise<PostDetailResponseDto> {
    const key = typeof slug === 'string' ? slug.trim().toLowerCase() : '';
    const post = key ? await this.posts.findOneBy({ slug: key, status: 'PUBLISHED' }) : null;
    if (!post) throw rpcError(ERROR_CODE.POST_NOT_FOUND, HttpStatus.NOT_FOUND);
    return { post: toPostResponse(post, { withBody: true }) };
  }

  /** Danh sách cho trang quản trị: cả bản nháp; như danh sách công khai, không kèm nội dung (form sửa gọi getAdminById). */
  async getAdminList(query: AdminPostListQueryDto): Promise<PostListResponseDto> {
    const page = clampPage(query?.page);
    const limit = clampLimit(query?.limit ?? DEFAULT_ADMIN_PAGE_SIZE);
    const type = parsePostType(query?.category);
    const status = String(query?.status ?? '')
      .trim()
      .toUpperCase();
    if (type === null || (status && !(POST_STATUSES as readonly string[]).includes(status))) {
      return { items: [], pagination: toPagination(page, limit, 0) };
    }

    const builder = this.posts.createQueryBuilder('post').select(CARD_SELECT);
    if (type) builder.andWhere('post.type = :type', { type });
    if (status) builder.andWhere('post.status = :status', { status: status as PostStatus });
    searchTerms(query?.search).forEach((term, index) => {
      builder.andWhere(`unaccent(lower(post.title)) LIKE :term${index}`, { [`term${index}`]: `%${term}%` });
    });

    const [posts, total] = await builder
      .orderBy('post.createdAt', 'DESC')
      .addOrderBy('post.id', 'DESC')
      .skip((page - 1) * limit)
      .take(limit)
      .getManyAndCount();
    return {
      items: posts.map((post) => toPostResponse(post, { withBody: false })),
      pagination: toPagination(page, limit, total),
    };
  }

  /** Một bài theo khoá chính, mọi trạng thái, đủ nội dung: dùng cho form sửa của trang quản trị. */
  async getAdminById(id: string): Promise<PostDetailResponseDto> {
    return { post: toPostResponse(await this.findById(id), { withBody: true }) };
  }

  async create(request: AdminPostCreateTcpRequest): Promise<PostDetailResponseDto> {
    const { value, errors } = normalizePostInput(request?.payload, { partial: false });
    if (errors.length > 0) throw rpcError(ERROR_CODE.VALIDATION_ERROR, HttpStatus.BAD_REQUEST, errors);

    const post = await this.posts.save(
      this.posts.create({
        ...value,
        slug: await this.resolveSlug(value, null),
        authorUserId: request?.authorUserId ? String(request.authorUserId).slice(0, 64) : null,
        publishedAt: value.status === 'PUBLISHED' ? (value.publishedAt ?? new Date()) : (value.publishedAt ?? null),
      }),
    );
    return { post: toPostResponse(post, { withBody: true }) };
  }

  async update(request: AdminPostUpdateTcpRequest): Promise<PostDetailResponseDto> {
    const post = await this.findById(request?.id);
    const { value, errors } = normalizePostInput(request?.payload, {
      partial: true,
      currentFormat: post.contentFormat ?? 'TEXT',
    });
    if (errors.length > 0) throw rpcError(ERROR_CODE.VALIDATION_ERROR, HttpStatus.BAD_REQUEST, errors);

    const { slug, publishedAt, ...fields } = value;
    const becomesHtml = value.contentFormat === 'HTML' && post.contentFormat !== 'HTML';
    Object.assign(post, fields);
    // Chỉ đổi định dạng sang HTML mà không gửi nội dung mới: lọc nội dung đang lưu để cột HTML luôn là HTML sạch.
    if (becomesHtml && value.content === undefined) {
      post.content = sanitizePostHtml(post.content ?? '');
      if (!post.content) {
        throw rpcError(ERROR_CODE.VALIDATION_ERROR, HttpStatus.BAD_REQUEST, ['content: bài viết phải có nội dung']);
      }
    }
    // Slug chỉ đổi khi người quản trị tự gõ slug mới; đổi tiêu đề không đổi slug để liên kết cũ còn dùng được.
    if (slug && slug !== post.slug) post.slug = await this.resolveSlug({ ...value, slug }, post.id);
    if (publishedAt) post.publishedAt = publishedAt;
    // Xuất bản lần đầu thì ghi thời điểm; gỡ bài (về DRAFT) không xoá mốc này.
    if (post.status === 'PUBLISHED' && !post.publishedAt) post.publishedAt = new Date();

    return { post: toPostResponse(await this.posts.save(post), { withBody: true }) };
  }

  async remove(id: string): Promise<ContentDeleteResponseDto> {
    const post = await this.findById(id);
    await this.posts.delete(post.id);
    return { deleted: true };
  }

  private async findById(id: unknown): Promise<Post> {
    const post = isPostId(id) ? await this.posts.findOneBy({ id }) : null;
    if (!post) throw rpcError(ERROR_CODE.POST_NOT_FOUND, HttpStatus.NOT_FOUND);
    return post;
  }

  /** Slug tự gõ phải chưa có bài khác dùng; slug tự sinh từ tiêu đề thì thêm -2, -3… cho tới khi không trùng. */
  private async resolveSlug(value: NormalizedPostInput, postId: string | null): Promise<string> {
    const taken = (slug: string) => this.posts.existsBy({ slug, ...(postId ? { id: Not(postId) } : {}) });

    if (value.slug) {
      if (await taken(value.slug))
        throw rpcError(ERROR_CODE.POST_SLUG_EXISTS, HttpStatus.CONFLICT, { slug: value.slug });
      return value.slug;
    }

    const base =
      slugify(value.title ?? '')
        .slice(0, MAX_SLUG_LENGTH)
        .replace(/-+$/, '') || 'bai-viet';
    let slug = base;
    for (let n = 2; await taken(slug); n += 1) slug = `${base}-${n}`;
    return slug;
  }
}
