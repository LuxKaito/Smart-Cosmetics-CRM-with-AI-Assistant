import { slugify } from '@common/utils/string.util';
import { isBlankPostHtml, sanitizePostHtml } from './post-html.util';

/** Giữ khớp POST_TYPE_VALUES của libs/interfaces (content.dto.ts). POLICY: trang chính sách, đọc theo slug. */
export const POST_TYPES = ['NEWS', 'REVIEW', 'POLICY'] as const;
export type PostType = (typeof POST_TYPES)[number];

export const POST_STATUSES = ['DRAFT', 'PUBLISHED'] as const;
export type PostStatus = (typeof POST_STATUSES)[number];

/** TEXT: văn bản thuần của bài cũ (frontend dựng bố cục theo dòng); HTML: bài soạn bằng trình soạn, đã lọc khi ghi. */
export const POST_CONTENT_FORMATS = ['TEXT', 'HTML'] as const;
export type PostContentFormat = (typeof POST_CONTENT_FORMATS)[number];

/** Giữ khớp BANNER_POSITION_VALUES của libs/interfaces. BESTSELLER: ảnh bên trái mục "Top bán chạy". */
export const BANNER_POSITIONS = ['HERO', 'BRAND', 'PROMO', 'BESTSELLER'] as const;
export type BannerPosition = (typeof BANNER_POSITIONS)[number];

/** Trường `undefined` nghĩa là payload không gửi, giữ nguyên giá trị đang có. */
export interface NormalizedPostInput {
  type?: PostType;
  title?: string;
  slug?: string;
  excerpt?: string | null;
  content?: string;
  contentFormat?: PostContentFormat;
  thumbnailUrl?: string | null;
  slogan?: string | null;
  metaDescription?: string | null;
  detailImages?: string[];
  status?: PostStatus;
  publishedAt?: Date;
}

export interface NormalizedBannerInput {
  title?: string;
  imageUrl?: string;
  publicId?: string | null;
  linkUrl?: string | null;
  position?: BannerPosition;
  sortOrder?: number;
  isActive?: boolean;
}

const MAX_URL_LENGTH = 1000;
const MAX_DETAIL_IMAGES = 60;
const MAX_CONTENT_LENGTH = 200_000;

/** Tên và slug mà frontend dùng cho hai trang bài viết -> loại bài. */
const POST_TYPE_ALIASES: Record<string, PostType> = {
  news: 'NEWS',
  'tin-tuc': 'NEWS',
  'tin-tuc-luxberry': 'NEWS',
  review: 'REVIEW',
  reviews: 'REVIEW',
  'review-my-pham': 'REVIEW',
  policy: 'POLICY',
  'chinh-sach': 'POLICY',
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
const isText = (value: unknown): value is string | number => typeof value === 'string' || typeof value === 'number';
const cleanLine = (value: string | number) => String(value).normalize('NFC').replace(/\s+/g, ' ').trim();
const cleanBlock = (value: string | number) => String(value).normalize('NFC').trim();

/** Đường dẫn tệp tĩnh của frontend (/banner/a.png) hoặc địa chỉ http(s). Chặn `javascript:`, `data:`… */
const isSafePath = (value: string) =>
  value.length <= MAX_URL_LENGTH && (/^https?:\/\/\S+$/i.test(value) || /^\/(?!\/)\S*$/.test(value));

/**
 * Tham số `category` của API bài viết -> loại bài. `undefined`: không lọc; `null`: giá trị không khớp loại nào,
 * bên gọi trả danh sách rỗng thay vì báo lỗi.
 */
export const parsePostType = (category: unknown): PostType | null | undefined => {
  if (!isText(category) || !String(category).trim()) return undefined;
  return POST_TYPE_ALIASES[slugify(String(category))] ?? null;
};

export const parseBannerPosition = (position: unknown): BannerPosition | null | undefined => {
  if (!isText(position) || !String(position).trim()) return undefined;
  const value = String(position).trim().toUpperCase();
  return (BANNER_POSITIONS as readonly string[]).includes(value) ? (value as BannerPosition) : null;
};

/**
 * Payload bài viết của form quản trị -> dữ liệu đã chuẩn hoá và danh sách lỗi dạng "<trường>: <lý do>".
 * Nhận cả tên trường của dữ liệu bài viết tĩnh trên frontend (`summary`, `imageUrl`).
 * Nội dung HTML được lọc ngay tại đây, nên mọi dòng `content_format = HTML` trong bảng đều là HTML đã lọc.
 *
 * @param options.currentFormat định dạng đang lưu của bài khi sửa: payload gửi `content` mà không gửi
 * `contentFormat` thì nội dung mới theo định dạng cũ (bài HTML vẫn được lọc)
 */
export const normalizePostInput = (
  payload: unknown,
  options: { partial: boolean; currentFormat?: PostContentFormat },
): { value: NormalizedPostInput; errors: string[] } => {
  const value: NormalizedPostInput = {};
  const errors: string[] = [];
  if (!isRecord(payload)) return { value, errors: ['payload: phải là một đối tượng JSON'] };

  const first = (...keys: string[]) => keys.map((key) => payload[key]).find((item) => item !== undefined);
  const required = !options.partial;

  const rawType = first('type', 'category');
  if (rawType !== undefined || required) {
    const type = isText(rawType) ? String(rawType).trim().toUpperCase() : '';
    if ((POST_TYPES as readonly string[]).includes(type)) value.type = type as PostType;
    else errors.push('type: loại bài phải là NEWS, REVIEW hoặc POLICY');
  }

  const rawTitle = first('title');
  if (rawTitle !== undefined || required) {
    const title = isText(rawTitle) ? cleanLine(rawTitle) : '';
    if (title.length < 2 || title.length > 255) errors.push('title: tiêu đề phải dài từ 2 đến 255 ký tự');
    else value.title = title;
  }

  const rawSlug = first('slug');
  if (rawSlug !== undefined && rawSlug !== null && rawSlug !== '') {
    const slug = isText(rawSlug) ? String(rawSlug).trim() : '';
    if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug) || slug.length > 300) {
      errors.push('slug: chỉ gồm chữ thường không dấu, số và dấu gạch ngang, tối đa 300 ký tự');
    } else value.slug = slug;
  }

  const rawFormat = first('contentFormat');
  let format: PostContentFormat = options.currentFormat ?? 'TEXT';
  if (rawFormat !== undefined) {
    const parsed = isText(rawFormat) ? String(rawFormat).trim().toUpperCase() : '';
    if ((POST_CONTENT_FORMATS as readonly string[]).includes(parsed)) {
      format = parsed as PostContentFormat;
      value.contentFormat = format;
    } else errors.push('contentFormat: định dạng nội dung phải là TEXT hoặc HTML');
  } else if (required) value.contentFormat = format;

  const rawContent = first('content');
  if (rawContent !== undefined || required) {
    const text = isText(rawContent) ? cleanBlock(rawContent) : '';
    const content = format === 'HTML' ? sanitizePostHtml(text) : text;
    if (!content || (format === 'HTML' && isBlankPostHtml(content))) {
      errors.push('content: bài viết phải có nội dung');
    } else if (content.length > MAX_CONTENT_LENGTH) errors.push(`content: tối đa ${MAX_CONTENT_LENGTH} ký tự`);
    else value.content = content;
  }

  const optionalText = (target: 'excerpt' | 'slogan' | 'metaDescription', keys: string[], maxLength: number) => {
    const raw = first(...keys);
    if (raw === undefined && !required) return;
    if (raw === undefined || raw === null || raw === '') value[target] = null;
    else if (!isText(raw)) errors.push(`${keys[0]}: phải là chuỗi`);
    else if (cleanBlock(raw).length > maxLength) errors.push(`${keys[0]}: tối đa ${maxLength} ký tự`);
    else value[target] = cleanBlock(raw) || null;
  };
  optionalText('excerpt', ['excerpt', 'summary'], 2000);
  optionalText('slogan', ['slogan'], 255);
  optionalText('metaDescription', ['metaDescription'], 300);

  const rawThumbnail = first('thumbnailUrl', 'imageUrl');
  if (rawThumbnail !== undefined || required) {
    if (rawThumbnail === undefined || rawThumbnail === null || rawThumbnail === '') value.thumbnailUrl = null;
    else if (!isText(rawThumbnail) || !isSafePath(String(rawThumbnail).trim())) {
      errors.push('thumbnailUrl: đường dẫn ảnh phải bắt đầu bằng http://, https:// hoặc /');
    } else value.thumbnailUrl = String(rawThumbnail).trim();
  }

  const rawImages = first('detailImages');
  if (rawImages !== undefined || required) {
    if (rawImages === undefined || rawImages === null) value.detailImages = [];
    else if (!Array.isArray(rawImages)) errors.push('detailImages: phải là mảng đường dẫn ảnh');
    else {
      const images = [
        ...new Set(
          rawImages
            .filter(isText)
            .map((item) => String(item).trim())
            .filter(Boolean),
        ),
      ];
      if (images.length > MAX_DETAIL_IMAGES || images.some((image) => !isSafePath(image))) {
        errors.push(`detailImages: tối đa ${MAX_DETAIL_IMAGES} ảnh, mỗi ảnh bắt đầu bằng http://, https:// hoặc /`);
      } else value.detailImages = images;
    }
  }

  const rawStatus = first('status');
  if (rawStatus !== undefined) {
    const status = isText(rawStatus) ? String(rawStatus).trim().toUpperCase() : '';
    if ((POST_STATUSES as readonly string[]).includes(status)) value.status = status as PostStatus;
    else errors.push('status: trạng thái phải là DRAFT hoặc PUBLISHED');
  } else if (required) value.status = 'DRAFT';

  const rawPublishedAt = first('publishedAt');
  if (rawPublishedAt !== undefined && rawPublishedAt !== null && rawPublishedAt !== '') {
    const date = new Date(isText(rawPublishedAt) ? rawPublishedAt : Number.NaN);
    if (Number.isNaN(date.getTime())) errors.push('publishedAt: ngày đăng phải ở dạng ISO 8601');
    else value.publishedAt = date;
  }

  return { value, errors };
};

export const normalizeBannerInput = (
  payload: unknown,
  options: { partial: boolean },
): { value: NormalizedBannerInput; errors: string[] } => {
  const value: NormalizedBannerInput = {};
  const errors: string[] = [];
  if (!isRecord(payload)) return { value, errors: ['payload: phải là một đối tượng JSON'] };

  const required = !options.partial;
  const sent = (key: string) => payload[key] !== undefined;

  if (sent('title') || required) {
    const raw = payload['title'];
    const title = raw === undefined || raw === null ? '' : isText(raw) ? cleanLine(raw) : null;
    if (title === null || title.length > 255) errors.push('title: tiêu đề là chuỗi tối đa 255 ký tự');
    else value.title = title;
  }

  if (sent('imageUrl') || required) {
    const imageUrl = isText(payload['imageUrl']) ? String(payload['imageUrl']).trim() : '';
    if (!imageUrl || !isSafePath(imageUrl)) {
      errors.push('imageUrl: cần đường dẫn ảnh bắt đầu bằng http://, https:// hoặc /');
    } else value.imageUrl = imageUrl;
  }

  if (sent('publicId') || required) {
    const raw = payload['publicId'];
    if (raw === undefined || raw === null || raw === '') value.publicId = null;
    else if (!isText(raw) || String(raw).length > 255) errors.push('publicId: là chuỗi tối đa 255 ký tự');
    else value.publicId = String(raw).trim();
  }

  if (sent('linkUrl') || required) {
    const raw = payload['linkUrl'];
    if (raw === undefined || raw === null || raw === '') value.linkUrl = null;
    else if (!isText(raw) || !isSafePath(String(raw).trim())) {
      errors.push('linkUrl: liên kết phải bắt đầu bằng http://, https:// hoặc /');
    } else value.linkUrl = String(raw).trim();
  }

  if (sent('position') || required) {
    const position = parseBannerPosition(payload['position']);
    if (!position) errors.push('position: vị trí phải là HERO, BRAND hoặc PROMO');
    else value.position = position;
  }

  if (sent('sortOrder') || required) {
    const raw = payload['sortOrder'] ?? 0;
    if (typeof raw !== 'number' || !Number.isInteger(raw) || raw < 0 || raw > 100_000) {
      errors.push('sortOrder: thứ tự phải là số nguyên từ 0 trở lên');
    } else value.sortOrder = raw;
  }

  if (sent('isActive') || required) {
    const raw = payload['isActive'] ?? true;
    if (typeof raw !== 'boolean') errors.push('isActive: phải là true hoặc false');
    else value.isActive = raw;
  }

  return { value, errors };
};
