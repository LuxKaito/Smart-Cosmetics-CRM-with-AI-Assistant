import { ApiProperty, ApiPropertyOptional, PartialType } from '@nestjs/swagger';
import { Type } from 'class-transformer';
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
/** BESTSELLER: ảnh bên trái mục "Top bán chạy" của trang chủ. */
export const BANNER_POSITION_VALUES = ['HERO', 'BRAND', 'PROMO', 'BESTSELLER'] as const;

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
}

/** Tham số của `GET /admin/content/posts`: thêm lọc theo trạng thái và tìm theo tiêu đề. */
export class AdminPostListQueryDto extends PostListQueryDto {
  @ApiPropertyOptional({ enum: POST_STATUS_VALUES })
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

  @ApiPropertyOptional({ nullable: true, description: 'ISO 8601; null khi chưa từng xuất bản' })
  publishedAt: string | null;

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

  @ApiPropertyOptional({ description: 'ISO 8601; bỏ trống thì lấy thời điểm xuất bản lần đầu' })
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

  @ApiProperty({ description: 'Liên kết khi bấm vào banner; chuỗi rỗng khi không có' })
  linkUrl: string;

  @ApiProperty({ enum: BANNER_POSITION_VALUES })
  position: string;

  @ApiProperty()
  sortOrder: number;

  @ApiProperty()
  isActive: boolean;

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

/** Thân của `POST /admin/content/banners`. */
export class BannerPayloadDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(255)
  title?: string;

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

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(1000)
  linkUrl?: string;

  @ApiProperty({ enum: BANNER_POSITION_VALUES })
  @IsIn(BANNER_POSITION_VALUES)
  position: string;

  @ApiPropertyOptional({ default: 0, minimum: 0 })
  @IsOptional()
  @IsInt()
  @Min(0)
  sortOrder?: number;

  @ApiPropertyOptional({ default: true })
  @IsOptional()
  @IsBoolean()
  isActive?: boolean;
}

/** Thân của `PUT /admin/content/banners/:id`: chỉ gửi trường cần đổi. */
export class BannerUpdateDto extends PartialType(BannerPayloadDto) {}

export class ContentDeleteResponseDto {
  @ApiProperty()
  deleted: boolean;
}
