import { ApiProperty, ApiPropertyOptional, PartialType } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsISO8601,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';
import { PaginationDto } from '../product/product.dto';

// Tên trường theo `frontend_v2/src/types/content.ts` và `services/contentService.ts`.

/** POLICY: trang chính sách (đổi trả…), đọc theo slug, ví dụ `GET /content/posts/chinh-sach-doi-tra`. */
export const POST_TYPE_VALUES = ['NEWS', 'REVIEW', 'POLICY'] as const;
export const POST_STATUS_VALUES = ['DRAFT', 'PUBLISHED'] as const;
/** TEXT: văn bản thuần của bài cũ; HTML: bài soạn bằng trình soạn, catalog lọc bằng sanitize-html khi ghi. */
export const POST_CONTENT_FORMAT_VALUES = ['TEXT', 'HTML'] as const;
/** Lọc của trang quản trị: SCHEDULED = PUBLISHED nhưng publishedAt còn ở tương lai (không phải trạng thái lưu). */
export const ADMIN_POST_STATUS_FILTER_VALUES = ['DRAFT', 'SCHEDULED', 'PUBLISHED'] as const;
/** Trạng thái tính ra của bài viết: SCHEDULED = đã đặt đăng nhưng chưa tới publishedAt (khách chưa thấy). */
export const POST_DISPLAY_STATUS_VALUES = ['DRAFT', 'SCHEDULED', 'PUBLISHED'] as const;
/**
 * Các ô ảnh của trang chủ theo thứ tự trên trang (BANNER_SLOTS của catalog). PROMO: hai ô cạnh băng chuyền;
 * HOT: thẻ "LuxBerry có gì HOT?"; BESTSELLER: ảnh bên trái mục "Top bán chạy"; BRAND: dải thương hiệu.
 */
export const BANNER_POSITION_VALUES = ['HERO', 'PROMO', 'HOT', 'BESTSELLER', 'BRAND'] as const;
/** Trạng thái tính ra của banner (không lưu): đang hiện, chưa tới giờ, đã hết giờ, đang tắt. */
export const BANNER_DISPLAY_STATUS_VALUES = ['LIVE', 'SCHEDULED', 'EXPIRED', 'DISABLED'] as const;
/** Ô trống thì: ảnh mặc định, lấy tự động, ẩn, giữ cách hiển thị hiện có. */
export const BANNER_SLOT_FALLBACK_VALUES = ['AUTO', 'HIDDEN', 'KEEP'] as const;

/** Chuỗi 'true'/'false' của query string -> boolean; giá trị khác giữ nguyên để IsBoolean báo lỗi. */
const toBoolean = ({ value }: { value: unknown }) =>
  value === 'true' || value === true ? true : value === 'false' || value === false ? false : value;

// ---------- Bài viết ----------

/** Tham số của `GET /content/posts`. */
export class PostListQueryDto {
  @ApiPropertyOptional({ default: 1, minimum: 1 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page?: number;

  @ApiPropertyOptional({ default: 20, minimum: 1, maximum: 100 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit?: number;

  @ApiPropertyOptional({
    description: 'Loại bài: NEWS (tin tức), REVIEW (bài review) hoặc POLICY (trang chính sách)',
    enum: POST_TYPE_VALUES,
  })
  @IsOptional()
  @IsString()
  @MaxLength(60)
  category?: string;

  @ApiPropertyOptional({ description: 'true: chỉ bài ghim trên trang chủ ("Góc làm đẹp"), theo pinnedOrder' })
  @IsOptional()
  @Transform(toBoolean)
  @IsBoolean()
  pinned?: boolean;
}

/** Tham số của `GET /admin/content/posts`: thêm lọc theo trạng thái và tìm theo tiêu đề. */
export class AdminPostListQueryDto extends PostListQueryDto {
  @ApiPropertyOptional({
    enum: ADMIN_POST_STATUS_FILTER_VALUES,
    description: 'SCHEDULED: đã đặt đăng, publishedAt ở tương lai; PUBLISHED: khách đang thấy',
  })
  @IsOptional()
  @IsString()
  @MaxLength(20)
  status?: string;

  @ApiPropertyOptional({ description: 'Tìm trong tiêu đề, không phân biệt dấu' })
  @IsOptional()
  @IsString()
  @MaxLength(120)
  search?: string;
}

export class PostResponseDto {
  @ApiProperty({ description: 'Khoá chính của bài viết, dạng chuỗi' })
  _id: string;

  @ApiProperty({ enum: POST_TYPE_VALUES })
  type: string;

  @ApiProperty()
  title: string;

  @ApiProperty()
  slug: string;

  @ApiPropertyOptional({ nullable: true, description: 'Tóm tắt hiện ở thẻ bài viết' })
  excerpt: string | null;

  @ApiPropertyOptional({ description: 'Nội dung bài; chỉ API chi tiết trả trường này, các API danh sách thì không' })
  content?: string;

  @ApiProperty({ enum: POST_CONTENT_FORMAT_VALUES, description: 'HTML: nội dung là HTML đã lọc; TEXT: văn bản thuần' })
  contentFormat: string;

  @ApiPropertyOptional({ nullable: true })
  thumbnailUrl: string | null;

  @ApiPropertyOptional({ nullable: true, description: 'Dòng chữ nổi bật trên ảnh bìa bài review' })
  slogan: string | null;

  @ApiPropertyOptional({ nullable: true, description: 'Mô tả cho máy tìm kiếm và thẻ chia sẻ; null thì dùng excerpt' })
  metaDescription: string | null;

  @ApiPropertyOptional({
    type: [String],
    description: 'Ảnh chèn trong bài (bài TEXT cũ); chỉ API chi tiết trả trường này',
  })
  detailImages?: string[];

  @ApiProperty({ enum: POST_STATUS_VALUES })
  status: string;

  @ApiPropertyOptional({
    nullable: true,
    description: 'ISO 8601; null khi chưa từng xuất bản; ở tương lai kèm PUBLISHED = lên lịch đăng',
  })
  publishedAt: string | null;

  @ApiProperty({ nullable: true, description: 'Thứ tự ghim trên trang chủ (0 là đầu); null khi không ghim' })
  pinnedOrder: number | null;

  @ApiProperty({ enum: POST_DISPLAY_STATUS_VALUES })
  displayStatus: string;

  @ApiProperty({ description: 'ISO 8601' })
  createdAt: string;

  @ApiProperty({ description: 'ISO 8601' })
  updatedAt: string;
}

export class PostListResponseDto {
  @ApiProperty({ type: [PostResponseDto] })
  items: PostResponseDto[];

  @ApiProperty({ type: PaginationDto })
  pagination: PaginationDto;
}

export class PostDetailResponseDto {
  @ApiProperty({ type: PostResponseDto })
  post: PostResponseDto;
}

/** Thân của `PUT /admin/content/posts/pins`: toàn bộ danh sách ghim, thứ tự = thứ tự hiển thị; [] để bỏ hết. */
export class PostPinsDto {
  @ApiProperty({
    type: [String],
    description: 'Tối đa 8 bài đã đăng, không phải trang chính sách; sai thì POST_PINS_INVALID',
  })
  @IsArray()
  @ArrayMaxSize(100)
  @IsString({ each: true })
  @MaxLength(20, { each: true })
  ids: string[];
}

export class PostPinsResponseDto {
  @ApiProperty({ type: [PostResponseDto], description: 'Các bài đang ghim theo pinnedOrder' })
  items: PostResponseDto[];
}

/** Thân của `POST /admin/content/posts`. */
export class PostPayloadDto {
  @ApiProperty({ enum: POST_TYPE_VALUES })
  @IsIn(POST_TYPE_VALUES)
  type: string;

  @ApiProperty({ minLength: 2, maxLength: 255 })
  @IsString()
  @MinLength(2)
  @MaxLength(255)
  title: string;

  @ApiPropertyOptional({ description: 'Bỏ trống để hệ thống sinh từ tiêu đề' })
  @IsOptional()
  @IsString()
  @MaxLength(300)
  slug?: string;

  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  excerpt?: string | null;

  @ApiProperty({ description: 'Văn bản thuần (TEXT) hoặc HTML (chỉ giữ các thẻ của trình soạn, phần còn lại bị lọc)' })
  @IsString()
  @MinLength(1)
  content: string;

  @ApiPropertyOptional({
    enum: POST_CONTENT_FORMAT_VALUES,
    description: 'Tạo mới bỏ trống thì là TEXT; sửa bỏ trống thì giữ định dạng đang lưu',
  })
  @IsOptional()
  @IsIn(POST_CONTENT_FORMAT_VALUES)
  contentFormat?: string;

  @ApiPropertyOptional({
    nullable: true,
    description:
      'Đường dẫn ảnh (từ POST /media/upload hoặc tệp tĩnh của frontend); null hoặc chuỗi rỗng để xoá ảnh bìa',
  })
  @IsOptional()
  @IsString()
  @MaxLength(1000)
  thumbnailUrl?: string | null;

  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @IsString()
  @MaxLength(255)
  slogan?: string | null;

  @ApiPropertyOptional({
    nullable: true,
    maxLength: 300,
    description: 'Mô tả cho máy tìm kiếm; bỏ trống thì dùng excerpt',
  })
  @IsOptional()
  @IsString()
  @MaxLength(300)
  metaDescription?: string | null;

  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(60)
  @IsString({ each: true })
  detailImages?: string[];

  @ApiPropertyOptional({ enum: POST_STATUS_VALUES, default: 'DRAFT' })
  @IsOptional()
  @IsIn(POST_STATUS_VALUES)
  status?: string;

  @ApiPropertyOptional({
    description: 'ISO 8601; bỏ trống thì lấy thời điểm xuất bản lần đầu; ngày tương lai kèm PUBLISHED = lên lịch đăng',
  })
  @IsOptional()
  @IsISO8601()
  publishedAt?: string;
}

/** Thân của `PUT /admin/content/posts/:id`: chỉ gửi trường cần đổi. Gỡ bài: `{ "status": "DRAFT" }`. */
export class PostUpdateDto extends PartialType(PostPayloadDto) {}

// ---------- Banner ----------

/** Tham số của `GET /content/banners`. */
export class BannerListQueryDto {
  @ApiPropertyOptional({ enum: BANNER_POSITION_VALUES, description: 'Bỏ trống để lấy mọi vị trí' })
  @IsOptional()
  @IsString()
  @MaxLength(20)
  position?: string;
}

export class BannerResponseDto {
  @ApiProperty({ description: 'Khoá chính của banner, dạng chuỗi' })
  _id: string;

  @ApiProperty()
  title: string;

  @ApiProperty()
  imageUrl: string;

  @ApiPropertyOptional({ nullable: true, description: 'Mã tệp do dịch vụ media trả về khi tải ảnh lên' })
  publicId: string | null;

  @ApiProperty({ nullable: true, description: 'Ảnh cho điện thoại (màn ≤ 720px, ô BESTSELLER); null: dùng imageUrl' })
  mobileImageUrl: string | null;

  @ApiProperty({ description: 'Liên kết khi bấm vào banner; chuỗi rỗng khi không có' })
  linkUrl: string;

  @ApiProperty({ enum: BANNER_POSITION_VALUES })
  position: string;

  @ApiProperty()
  sortOrder: number;

  @ApiProperty()
  isActive: boolean;

  @ApiProperty({ nullable: true, description: 'ISO 8601; bắt đầu hiện (gồm mốc này); null là không giới hạn' })
  startsAt: string | null;

  @ApiProperty({ nullable: true, description: 'ISO 8601; thôi hiện từ mốc này; null là không giới hạn' })
  endsAt: string | null;

  @ApiProperty({ nullable: true, description: 'Dòng chữ nhỏ trên thẻ HOT' })
  caption: string | null;

  @ApiProperty({ enum: BANNER_DISPLAY_STATUS_VALUES, description: 'Tính tại thời điểm trả về' })
  displayStatus: string;

  @ApiProperty({ description: 'ISO 8601' })
  createdAt: string;

  @ApiProperty({ description: 'ISO 8601' })
  updatedAt: string;
}

export class BannerListResponseDto {
  @ApiProperty({ type: [BannerResponseDto] })
  items: BannerResponseDto[];
}

export class BannerDetailResponseDto {
  @ApiProperty({ type: BannerResponseDto })
  banner: BannerResponseDto;
}

/** Thân của `POST /admin/content/banners`. Ô đã đủ ảnh trong khoảng thời gian này -> BANNER_SLOT_FULL (409). */
export class BannerPayloadDto {
  @ApiProperty({ minLength: 1, maxLength: 255, description: 'Bắt buộc: mô tả ảnh (alt) trên trang chủ' })
  @IsString()
  @MinLength(1)
  @MaxLength(255)
  title: string;

  @ApiProperty()
  @IsString()
  @MinLength(1)
  @MaxLength(1000)
  imageUrl: string;

  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @IsString()
  @MaxLength(255)
  publicId?: string | null;

  @ApiPropertyOptional({
    nullable: true,
    maxLength: 1000,
    description: 'Ảnh cho điện thoại (màn ≤ 720px, ô BESTSELLER); null hoặc bỏ trống: dùng imageUrl',
  })
  @IsOptional()
  @IsString()
  @MaxLength(1000)
  mobileImageUrl?: string | null;

  @ApiPropertyOptional({
    description:
      'Ô HOT: bắt buộc /collections/{slug} của danh mục có thật hoặc /collections/all?brands=<tên> của thương hiệu ' +
      'có thật. Ô BESTSELLER: bắt buộc /collections/{slug}?sort=-soldCount (slug là all hoặc danh mục có thật) = tab ' +
      'của ảnh. Sai thì BANNER_LINK_INVALID; tab đã có ảnh hiện cùng lúc thì BANNER_TAB_TAKEN (409)',
  })
  @IsOptional()
  @IsString()
  @MaxLength(1000)
  linkUrl?: string;

  @ApiProperty({ enum: BANNER_POSITION_VALUES })
  @IsIn(BANNER_POSITION_VALUES)
  position: string;

  @ApiPropertyOptional({
    minimum: 0,
    description: 'Bỏ trống khi tạo thì xếp cuối ô; đổi thứ tự cả ô bằng PUT banners/reorder',
  })
  @IsOptional()
  @IsInt()
  @Min(0)
  sortOrder?: number;

  @ApiPropertyOptional({ default: true })
  @IsOptional()
  @IsBoolean()
  isActive?: boolean;

  @ApiPropertyOptional({ nullable: true, description: 'ISO 8601; null hoặc bỏ trống là hiện ngay' })
  @IsOptional()
  @IsISO8601()
  startsAt?: string | null;

  @ApiPropertyOptional({
    nullable: true,
    description: 'ISO 8601; null hoặc bỏ trống là không hết hạn; phải sau startsAt, sai thì BANNER_SCHEDULE_INVALID',
  })
  @IsOptional()
  @IsISO8601()
  endsAt?: string | null;

  @ApiPropertyOptional({ nullable: true, maxLength: 120, description: 'Dòng chữ nhỏ trên thẻ HOT' })
  @IsOptional()
  @IsString()
  @MaxLength(120)
  caption?: string | null;
}

/** Thân của `PUT /admin/content/banners/:id`: chỉ gửi trường cần đổi. */
export class BannerUpdateDto extends PartialType(BannerPayloadDto) {}

/** Thân của `PUT /admin/content/banners/reorder`: đúng toàn bộ banner của ô, theo thứ tự mới. */
export class BannerReorderDto {
  @ApiProperty({ enum: BANNER_POSITION_VALUES })
  @IsIn(BANNER_POSITION_VALUES)
  position: string;

  @ApiProperty({
    type: [String],
    description: 'Mọi banner của ô (cả banner đang tắt); thiếu hoặc thừa -> VALIDATION_ERROR',
  })
  @IsArray()
  @ArrayMaxSize(500)
  @IsString({ each: true })
  @MaxLength(20, { each: true })
  ids: string[];
}

export class BannerSlotSizeDto {
  @ApiProperty()
  width: number;

  @ApiProperty()
  height: number;
}

export class BannerSlotMobileImageDto {
  @ApiProperty({ description: 'Rộng / cao, ví dụ 1.5385 = 20:13' })
  aspectRatio: number;

  @ApiProperty({ type: BannerSlotSizeDto })
  recommendedSize: BannerSlotSizeDto;
}

export class BannerSlotDto {
  @ApiProperty({ enum: BANNER_POSITION_VALUES })
  position: string;

  @ApiProperty({ description: 'Tên ô trên trang chủ' })
  label: string;

  @ApiProperty({ description: 'Số ảnh tối đa cùng hiện tại một thời điểm' })
  limit: number;

  @ApiProperty({ description: 'Rộng / cao, ví dụ 0.432 ≈ 1106:2560' })
  aspectRatio: number;

  @ApiProperty({ type: BannerSlotSizeDto, description: 'Gấp đôi kích thước hiển thị lớn nhất' })
  recommendedSize: BannerSlotSizeDto;

  @ApiProperty({ enum: BANNER_SLOT_FALLBACK_VALUES, description: 'Ô không có ảnh đang hiện thì trang chủ làm gì' })
  fallback: string;

  @ApiProperty({
    description: 'true: liên kết phải là /collections/{slug} hoặc /collections/all?brands=<tên> có thật (ô HOT)',
  })
  requiresCollectionLink: boolean;

  @ApiProperty({
    description:
      'true: liên kết là tab "Top bán chạy" /collections/{slug}?sort=-soldCount, mỗi tab một ảnh (BESTSELLER)',
  })
  requiresTabLink: boolean;

  @ApiProperty({
    type: BannerSlotMobileImageDto,
    nullable: true,
    description: 'Ảnh cho điện thoại (không bắt buộc) của ô; null: ô không dùng ảnh điện thoại',
  })
  mobileImage: BannerSlotMobileImageDto | null;

  @ApiProperty({ description: 'Số ảnh đang hiện lúc này' })
  liveCount: number;

  @ApiProperty({ description: 'Số ảnh đang bật nhưng chưa tới giờ' })
  scheduledCount: number;
}

export class PostPinsSummaryDto {
  @ApiProperty({ example: 8 })
  limit: number;

  @ApiProperty({ description: 'Số bài đang ghim' })
  count: number;
}

export class BannerSlotsResponseDto {
  @ApiProperty({ type: [BannerSlotDto], description: 'Theo thứ tự trên trang chủ' })
  items: BannerSlotDto[];

  @ApiProperty({ type: PostPinsSummaryDto, description: 'Bài ghim ở "Góc làm đẹp"' })
  postPins: PostPinsSummaryDto;
}

export class ContentDeleteResponseDto {
  @ApiProperty()
  deleted: boolean;
}
