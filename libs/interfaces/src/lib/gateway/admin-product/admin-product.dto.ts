import { ApiProperty, ApiPropertyOptional, PartialType } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsInt,
  IsNumber,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
  MinLength,
  ValidateIf,
} from 'class-validator';
import { PaginationDto, ProductResponseDto } from '../product/product.dto';

const toBoolean = ({ value }: { value: unknown }) =>
  value === 'true' || value === true ? true : value === 'false' || value === false ? false : value;

/** Tham số của `GET /admin/products`. */
export class AdminProductListQueryDto {
  @ApiPropertyOptional({ default: 1, minimum: 1 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page?: number;

  @ApiPropertyOptional({ default: 10, minimum: 1, maximum: 100 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit?: number;

  @ApiPropertyOptional({ description: 'Từ khoá (tên, tên tiếng Anh, thương hiệu, mã SP, SKU), không phân biệt dấu' })
  @IsOptional()
  @IsString()
  @MaxLength(120)
  search?: string;

  @ApiPropertyOptional({ description: 'Tên danh mục ở bất kỳ cấp nào; lấy cả danh mục con' })
  @IsOptional()
  @IsString()
  @MaxLength(160)
  category?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(160)
  brand?: string;

  @ApiPropertyOptional({ description: 'true: đang bán; false: đã ẩn; bỏ trống: tất cả' })
  @IsOptional()
  @Transform(toBoolean)
  @IsBoolean()
  isActive?: boolean;

  @ApiPropertyOptional({
    description: 'createdAt, soldCount, price, rating, stock, name; thêm dấu - phía trước để giảm dần',
    example: '-createdAt',
  })
  @IsOptional()
  @IsString()
  @MaxLength(40)
  sort?: string;
}

/**
 * Thân của `POST /admin/products`. Tên trường theo `AdminProductPayload` của frontend. Dịch vụ catalog chuẩn hoá lại
 * toàn bộ (gộp khoảng trắng, tên trường thay thế, tìm hoặc tạo thương hiệu và danh mục).
 */
export class AdminProductPayloadDto {
  @ApiProperty({ minLength: 2, maxLength: 255 })
  @IsString()
  @MinLength(2)
  @MaxLength(255)
  name: string;

  @ApiPropertyOptional({ description: 'Bỏ trống để hệ thống sinh từ tên và thương hiệu' })
  @IsOptional()
  @IsString()
  @MaxLength(300)
  slug?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(80)
  sku?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(255)
  product_name_vn?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(255)
  product_name_en?: string;

  @ApiPropertyOptional({ description: 'Tên thương hiệu; chưa có thì được tạo mới' })
  @IsOptional()
  @IsString()
  @MaxLength(160)
  brand?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(160)
  category_level_1?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(160)
  category_level_2?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(160)
  category_level_3?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(160)
  category_level_4?: string;

  @ApiPropertyOptional({ description: 'Loại sản phẩm; được hiểu là danh mục cấp sâu nhất (ví dụ "Sữa Rửa Mặt")' })
  @IsOptional()
  @IsString()
  @MaxLength(160)
  product_type?: string;

  @ApiPropertyOptional({ description: 'Công dụng' })
  @IsOptional()
  @IsString()
  benefits?: string;

  @ApiProperty({ minimum: 0, description: 'Giá bán, đơn vị đồng' })
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  sale_price: number;

  @ApiPropertyOptional({ nullable: true, minimum: 0 })
  @ValidateIf((_object, value) => value !== null && value !== undefined && value !== '')
  @IsNumber()
  @Min(0)
  original_price?: number | null;

  @ApiProperty({ minimum: 0, description: 'Số lượng còn bán được' })
  @Type(() => Number)
  @IsInt()
  @Min(0)
  stock: number;

  @ApiPropertyOptional({ description: 'Ảnh đại diện' })
  @IsOptional()
  @IsString()
  @MaxLength(1000)
  image_url?: string;

  @ApiPropertyOptional({ type: [String], description: 'Cả bộ ảnh; gửi trường này thì bộ ảnh cũ bị thay' })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(20)
  @IsString({ each: true })
  images?: string[];

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  description?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  shortDescription?: string;

  @ApiPropertyOptional({ description: 'Dùng làm mô tả khi `description` để trống' })
  @IsOptional()
  @IsString()
  detailDescription?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  ingredients?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  usage_instructions?: string;

  @ApiPropertyOptional({ description: 'Các loại da, cách nhau bằng dấu phẩy' })
  @IsOptional()
  @IsString()
  skin_type?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(120)
  volume?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(120)
  origin?: string;

  @ApiPropertyOptional({ default: true })
  @IsOptional()
  @IsBoolean()
  isActive?: boolean;
}

/** Thân của `PATCH /admin/products/:id`: chỉ gửi trường cần đổi. Hiện lại sản phẩm đã ẩn: `{ "isActive": true }`. */
export class AdminProductUpdateDto extends PartialType(AdminProductPayloadDto) {}

/** Thân của `PATCH /admin/products/:id/stock`. Gửi đúng một trong hai trường. */
export class AdminProductStockDto {
  @ApiPropertyOptional({ minimum: 0, description: 'Đặt số còn bán được về đúng giá trị này' })
  @IsOptional()
  @IsInt()
  @Min(0)
  stock?: number;

  @ApiPropertyOptional({
    description: 'Cộng (nhập hàng) hoặc trừ (số âm) vào số còn bán được; an toàn khi đang có đơn đặt cùng lúc',
  })
  @IsOptional()
  @IsInt()
  delta?: number;
}

export class AdminProductStatsDto {
  @ApiProperty()
  total: number;

  @ApiProperty({ description: 'Đang bán' })
  active: number;

  @ApiProperty({ description: 'Đã ẩn' })
  hidden: number;

  @ApiProperty({ description: 'Đang bán, còn từ 1 đến 10 sản phẩm' })
  lowStock: number;

  @ApiProperty({ description: 'Đang bán, đã hết hàng' })
  outOfStock: number;

  @ApiProperty({ description: 'Đang bán, đã bán từ 10 sản phẩm trở lên' })
  bestseller: number;
}

export class AdminProductFiltersDto {
  @ApiProperty({ type: [String], description: 'Tên danh mục cấp 2' })
  categories: string[];

  @ApiProperty({ type: [String] })
  brands: string[];
}

export class AdminProductListResponseDto {
  @ApiProperty({ type: [ProductResponseDto] })
  items: ProductResponseDto[];

  @ApiProperty({ type: PaginationDto })
  pagination: PaginationDto;

  @ApiProperty({ type: AdminProductStatsDto })
  stats: AdminProductStatsDto;

  @ApiProperty({ type: AdminProductFiltersDto })
  filters: AdminProductFiltersDto;
}

export class AdminProductResponseDto {
  @ApiProperty({ type: ProductResponseDto })
  product: ProductResponseDto;
}

export class AdminProductDeleteResponseDto {
  @ApiProperty({ description: 'Luôn true: sản phẩm không còn hiện với khách' })
  deleted: boolean;

  @ApiProperty({ description: 'true: xoá mềm (ẩn), khôi phục được bằng PATCH { isActive: true }' })
  disabled: boolean;
}

export class CategoryOptionDto {
  @ApiProperty()
  id: string;

  @ApiProperty()
  name: string;

  @ApiProperty({ minimum: 1, maximum: 4 })
  level: number;

  @ApiProperty({ type: () => [CategoryOptionDto] })
  children: CategoryOptionDto[];
}

/** Dữ liệu cho các ô chọn của form sản phẩm. */
export class AdminProductOptionsResponseDto {
  @ApiProperty({ type: [CategoryOptionDto], description: 'Cây danh mục, từ cấp 1' })
  categories: CategoryOptionDto[];

  @ApiProperty({ type: [String] })
  brands: string[];

  @ApiProperty({ type: [String] })
  skinTypes: string[];
}
