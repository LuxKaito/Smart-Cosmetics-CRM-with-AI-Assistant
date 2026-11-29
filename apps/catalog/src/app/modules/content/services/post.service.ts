import { HttpStatus, Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { In, IsNull, LessThanOrEqual, Not, Or, Repository } from 'typeorm';
import { ERROR_CODE } from '@common/constants/enum/error-code.enum';
import {
  AdminPostListQueryDto,
  ContentDeleteResponseDto,
  PostDetailResponseDto,
  PostListQueryDto,
  PostListResponseDto,
  PostPinsResponseDto,
} from '@common/interfaces/gateway/content/content.dto';
import {
  AdminPostCreateTcpRequest,
  AdminPostSetPinsTcpRequest,
  AdminPostUpdateTcpRequest,
} from '@common/interfaces/tcp/content';
import { rpcError } from '@common/utils/rpc.util';
import { slugify } from '@common/utils/string.util';
import { clampLimit, clampPage, searchTerms, toPagination } from '../../product/utils/product-query.util';
import { Post } from '../entities/post.entity';
import { toPostResponse } from '../mappers/content.mapper';
import {
  ADMIN_POST_STATUS_FILTERS,
  NormalizedPostInput,
  normalizePostInput,
  parsePostType,
  POST_PIN_LIMIT,
  postDisplayStatus,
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
  pinnedOrder: true,
  createdAt: true,
  updatedAt: true,
} as const;
const CARD_SELECT = Object.keys(CARD_COLUMNS).map((column) => `post.${column}`);

const isPostId = (id: unknown): id is string => typeof id === 'string' && /^\d{1,18}$/.test(id);

/** Bài khách đang thấy: PUBLISHED và đã tới ngày đăng (bài cũ không có ngày đăng coi như đã đăng). */
const visibleAt = (now: Date) => Or(IsNull(), LessThanOrEqual(now));
const isTrue = (value: unknown) => value === true || value === 'true';

/**
 * Bài viết: trang "Xem tin tức", "Review mỹ phẩm" chỉ hiện bài đã xuất bản và đã tới ngày đăng (bài lên lịch chưa hiện);
 * quản trị viên thấy cả bản nháp. Bài ghim (pinnedOrder) hiện trước ở "Góc làm đẹp" trên trang chủ.
 */
@Injectable()
export class PostService {
  constructor(@InjectRepository(Post) private readonly posts: Repository<Post>) {}

  /** `pinned=true`: chỉ bài ghim, theo pinnedOrder (trang chủ lấy bài ghim trước rồi lấp bằng bài mới nhất). */
  async getPublicList(query: PostListQueryDto, now: Date = new Date()): Promise<PostListResponseDto> {
    const page = clampPage(query?.page);
    const limit = clampLimit(query?.limit);
    const type = parsePostType(query?.category);
    // Loại bài không tồn tại: trả danh sách rỗng, giống cách API sản phẩm xử lý danh mục lạ.
    if (type === null) return { items: [], pagination: toPagination(page, limit, 0) };
    const pinned = isTrue(query?.pinned);

    const [posts, total] = await this.posts.findAndCount({
      // Không lọc loại thì vẫn bỏ trang chính sách (POLICY): trang đó đọc theo slug, không nằm trong danh sách tin.
      where: {
        status: 'PUBLISHED',
        type: type ?? Not('POLICY'),
        publishedAt: visibleAt(now),
        ...(pinned ? { pinnedOrder: Not(IsNull()) } : {}),
      },
      select: CARD_COLUMNS,
      order: pinned ? { pinnedOrder: 'ASC', id: 'ASC' } : { publishedAt: 'DESC', id: 'DESC' },
      skip: (page - 1) * limit,
      take: limit,
    });
    return {
      items: posts.map((post) => toPostResponse(post, { withBody: false, now })),
      pagination: toPagination(page, limit, total),
    };
  }

  async getBySlug(slug: string, now: Date = new Date()): Promise<PostDetailResponseDto> {
    const key = typeof slug === 'string' ? slug.trim().toLowerCase() : '';
    const post = key
      ? await this.posts.findOneBy({ slug: key, status: 'PUBLISHED', publishedAt: visibleAt(now) })
      : null;
    if (!post) throw rpcError(ERROR_CODE.POST_NOT_FOUND, HttpStatus.NOT_FOUND);
    return { post: toPostResponse(post, { withBody: true, now }) };
  }

  /**
   * Danh sách cho trang quản trị: cả bản nháp; như danh sách công khai, không kèm nội dung (form sửa gọi getAdminById).
   * `status`: DRAFT; SCHEDULED (PUBLISHED, ngày đăng ở tương lai); PUBLISHED (khách đang thấy). `pinned=true`: bài ghim.
   */
  async getAdminList(query: AdminPostListQueryDto, now: Date = new Date()): Promise<PostListResponseDto> {
    const page = clampPage(query?.page);
    const limit = clampLimit(query?.limit ?? DEFAULT_ADMIN_PAGE_SIZE);
    const type = parsePostType(query?.category);
    const status = String(query?.status ?? '')
      .trim()
      .toUpperCase();
    if (type === null || (status && !(ADMIN_POST_STATUS_FILTERS as readonly string[]).includes(status))) {
      return { items: [], pagination: toPagination(page, limit, 0) };
    }
    const pinned = isTrue(query?.pinned);

    const builder = this.posts.createQueryBuilder('post').select(CARD_SELECT);
    if (type) builder.andWhere('post.type = :type', { type });
    if (status === 'DRAFT') builder.andWhere('post.status = :status', { status: 'DRAFT' });
    else if (status) {
      builder.andWhere('post.status = :status', { status: 'PUBLISHED' });
      if (status === 'SCHEDULED') builder.andWhere('post.publishedAt > :now', { now });
      else builder.andWhere('(post.publishedAt IS NULL OR post.publishedAt <= :now)', { now });
    }
    if (pinned) builder.andWhere('post.pinnedOrder IS NOT NULL');
    searchTerms(query?.search).forEach((term, index) => {
      builder.andWhere(`unaccent(lower(post.title)) LIKE :term${index}`, { [`term${index}`]: `%${term}%` });
    });

    if (pinned) builder.orderBy('post.pinnedOrder', 'ASC').addOrderBy('post.id', 'ASC');
    else builder.orderBy('post.createdAt', 'DESC').addOrderBy('post.id', 'DESC');
    const [posts, total] = await builder
      .skip((page - 1) * limit)
      .take(limit)
      .getManyAndCount();
    return {
      items: posts.map((post) => toPostResponse(post, { withBody: false, now })),
      pagination: toPagination(page, limit, total),
    };
  }

  /** Một bài theo khoá chính, mọi trạng thái, đủ nội dung: dùng cho form sửa của trang quản trị. */
  async getAdminById(id: string): Promise<PostDetailResponseDto> {
    return { post: toPostResponse(await this.findById(id), { withBody: true }) };
  }

  /** Số bài đang ghim (cho `GET /admin/content/slots`). */
  countPins(): Promise<number> {
    return this.posts.count({ where: { pinnedOrder: Not(IsNull()) } });
  }

  /**
   * Thay toàn bộ danh sách ghim ở "Góc làm đẹp": thứ tự trong `ids` là thứ tự hiển thị; [] bỏ hết ghim. Tối đa 8 bài,
   * không trùng, mỗi bài đang hiện cho khách (đã đăng, đã tới ngày đăng) và không phải trang chính sách.
   */
  async setPins(request: AdminPostSetPinsTcpRequest, now: Date = new Date()): Promise<PostPinsResponseDto> {
    const ids: unknown = request?.ids;
    const invalid = (reason: string) => rpcError(ERROR_CODE.POST_PINS_INVALID, HttpStatus.BAD_REQUEST, [reason]);
    if (!Array.isArray(ids)) throw invalid('ids: phải là mảng mã bài viết');
    if (ids.length > POST_PIN_LIMIT) throw invalid(`ids: ghim tối đa ${POST_PIN_LIMIT} bài`);
    if (!ids.every(isPostId)) throw invalid('ids: mã bài viết không hợp lệ');
    if (new Set(ids).size !== ids.length) throw invalid('ids: mỗi bài chỉ ghim một lần');

    const found = ids.length ? await this.posts.find({ where: { id: In(ids) }, select: CARD_COLUMNS }) : [];
    const byId = new Map(found.map((post) => [post.id, post]));
    for (const id of ids) {
      const post = byId.get(id);
      if (!post) throw invalid(`${id}: không có bài viết này`);
      if (post.type === 'POLICY') throw invalid(`${id}: không ghim trang chính sách`);
      if (postDisplayStatus(post, now) !== 'PUBLISHED') throw invalid(`${id}: chỉ ghim bài đang hiện cho khách`);
    }

    await this.posts.manager.transaction(async (manager) => {
      await manager.update(Post, { pinnedOrder: Not(IsNull()) }, { pinnedOrder: null });
      for (const [index, id] of ids.entries()) await manager.update(Post, { id }, { pinnedOrder: index });
    });

    const items = ids.map((id, index) => Object.assign(byId.get(id) as Post, { pinnedOrder: index }));
    return { items: items.map((post) => toPostResponse(post, { withBody: false, now })) };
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
    // Gỡ đăng, dời ngày đăng sang tương lai hoặc đổi thành trang chính sách thì bỏ ghim trên trang chủ.
    if (post.type === 'POLICY' || postDisplayStatus(post, new Date()) !== 'PUBLISHED') post.pinnedOrder = null;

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
