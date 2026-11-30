import { ApiProperty, ApiPropertyOptional, PartialType } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsNumber,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Matches,
  Min,
  MinLength,
  ValidateBy,
  ValidateIf,
  ValidateNested,
  ValidationArguments,
} from 'class-validator';
import { isVariantLabel, VARIANT_LABELS } from '@common/constants/variant-label.constant';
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

  @ApiPropertyOptional({
    enum: ['low', 'out'],
    description:
      'low: sản phẩm có ít nhất một phân loại đang bán còn 1..ngưỡng "sắp hết" (Cài đặt); out: có phân loại đang bán đã ' +
      'hết hàng. Cùng điều kiện với stats.lowStock / stats.outOfStock (đếm theo phân loại).',
  })
  @IsOptional()
  @Transform(({ value }) => (typeof value === 'string' ? value.trim().toLowerCase() : value))
  @IsIn(['low', 'out'])
  stock?: 'low' | 'out';
}

/** Số biến thể tối đa của một sản phẩm (dữ liệu nguồn nhiều nhất vài chục màu). */
export const PRODUCT_VARIANTS_MAX = 100;

/** Khoá chính bigint của biến thể, gửi dạng chuỗi số. */
export const VARIANT_ID_PATTERN = /^\d{1,19}$/;

/**
 * Một biến thể trong `variants[]` của form sản phẩm. Thiếu `variantId` = tạo biến thể mới; biến thể đang có mà không có
 * trong danh sách thì bị xoá (409 VARIANT_IN_USE khi đơn đang giữ hàng hoặc flash sale đang mở dùng nó).
 */
export class AdminProductVariantInputDto {
  @ApiPropertyOptional({ description: 'Khoá của biến thể đang có; bỏ trống để tạo biến thể mới', example: '15132' })
  @IsOptional()
  @IsString()
  @Matches(VARIANT_ID_PATTERN, { message: 'variantId phải là chuỗi số' })
  variantId?: string;

  @ApiProperty({ minLength: 1, maxLength: 255, example: '50ml' })
  @IsString()
  @MinLength(1)
  @MaxLength(255)
  title: string;

  @ApiPropertyOptional({ nullable: true, maxLength: 80 })
  @IsOptional()
  @IsString()
  @MaxLength(80)
  sku?: string | null;

  @ApiProperty({
    minimum: 0,
    description: 'Giá bán, đơn vị đồng; phải lớn hơn 0 với dòng đang bán. Dòng không bán (isSellable false) được 0đ.',
  })
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @ValidateBy({
    name: 'sellableVariantPrice',
    validator: {
      validate: (value: unknown, args?: ValidationArguments) =>
        (args?.object as AdminProductVariantInputDto | undefined)?.isSellable === false ||
        (typeof value === 'number' && value >= 1),
      defaultMessage: () => 'salePrice phải lớn hơn 0 với phân loại đang bán',
    },
  })
  salePrice: number;

  @ApiPropertyOptional({
    default: true,
    description:
      '"Đang bán". false: hàng tặng, tester, mã chưa giá — hiện "Không bán" ở trang sản phẩm, không vào giỏ, không làm ' +
      'nguồn giá của sản phẩm; được để giá 0đ/1đ.',
  })
  @IsOptional()
  @IsBoolean()
  isSellable?: boolean;

  @ApiPropertyOptional({ nullable: true, description: 'Giá gốc; null hoặc lớn hơn giá bán' })
  @ValidateIf((_object, value) => value !== null && value !== undefined)
  @IsInt()
  @Min(1)
  originalPrice?: number | null;

  @ApiProperty({ minimum: 0, description: 'Số còn bán được của biến thể (giá trị tuyệt đối)' })
  @Type(() => Number)
  @IsInt()
  @Min(0)
  stockQuantity: number;

  @ApiPropertyOptional({
    minimum: 0,
    description:
      'Tồn kho của biến thể lúc mở form (chỉ với biến thể đang có; form luôn gửi). stockQuantity = expectedStockQuantity ' +
      '(ô tồn kho không sửa) thì KHÔNG đụng tồn kho, kể cả khi kho vừa đổi. Ô đã sửa mà tồn kho hiện tại khác số lúc ' +
      'mở form (đơn mới giữ hàng, người khác vừa sửa) thì 409 VARIANT_STOCK_CHANGED { variantId, current }.',
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  expectedStockQuantity?: number;

  @ApiPropertyOptional({ nullable: true, maxLength: 1000 })
  @IsOptional()
  @IsString()
  @MaxLength(1000)
  imageUrl?: string | null;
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

  @ApiPropertyOptional({
    nullable: true,
    enum: VARIANT_LABELS,
    description:
      'Nhãn phân loại hiện trước tên biến thể ("Dung tích: 15ml"): một nhãn của danh sách, hoặc hai nhãn khác nhau ghép ' +
      '" / " ("Màu sắc / Dung tích"); null = tự động (khách thấy "Phân loại"). Bỏ trống khi sửa = giữ nguyên.',
    example: 'Dung tích',
  })
  @ValidateIf((_object, value) => value !== null && value !== undefined)
  @ValidateBy({
    name: 'variantLabel',
    validator: {
      validate: (value: unknown) => isVariantLabel(value),
      defaultMessage: () =>
        `variantLabel phải là một trong ${VARIANT_LABELS.join(', ')} (hoặc hai nhãn ghép " / "), hoặc null`,
    },
  })
  variantLabel?: string | null;

  @ApiPropertyOptional({ default: true })
  @IsOptional()
  @IsBoolean()
  isActive?: boolean;

  @ApiPropertyOptional({
    type: [AdminProductVariantInputDto],
    description:
      'Cả bộ biến thể của sản phẩm (ít nhất 1). Có trường này thì sale_price, original_price, stock ở cấp sản phẩm bị ' +
      'bỏ qua: tồn kho sản phẩm = tổng tồn kho biến thể, giá sản phẩm = giá biến thể bán được và còn hàng đầu tiên ' +
      'theo id. Thêm sản phẩm mà không gửi: tạo một biến thể "Mặc định" từ sale_price, original_price, stock.',
  })
  // Không đặt ArrayMinSize: mảng rỗng đi tới catalog để trả đúng mã 400 VARIANT_REQUIRED của hợp đồng.
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(PRODUCT_VARIANTS_MAX)
  @ValidateNested({ each: true })
  @Type(() => AdminProductVariantInputDto)
  variants?: AdminProductVariantInputDto[];
}

/** Thân của `PATCH /admin/products/:id`: chỉ gửi trường cần đổi. Hiện lại sản phẩm đã ẩn: `{ "isActive": true }`. */
export class AdminProductUpdateDto extends PartialType(AdminProductPayloadDto) {}

/**
 * Thân của `PATCH /admin/products/:id/stock`. Gửi đúng một trong hai trường `stock` / `delta`. Tồn kho nằm ở biến thể:
 * sản phẩm nhiều biến thể phải gửi `variantId` (thiếu thì 400 VARIANT_REQUIRED).
 */
export class AdminProductStockDto {
  @ApiPropertyOptional({ description: 'Biến thể cần chỉnh; bỏ trống khi sản phẩm chỉ có một biến thể' })
  @IsOptional()
  @IsString()
  @Matches(VARIANT_ID_PATTERN, { message: 'variantId phải là chuỗi số' })
  variantId?: string;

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

  @ApiProperty({
    description:
      'Số PHÂN LOẠI đang bán (của sản phẩm đang bán) còn từ 1 tới ngưỡng "sắp hết hàng" của Cài đặt; lọc bằng ?stock=low',
  })
  lowStock: number;

  @ApiProperty({ description: 'Số PHÂN LOẠI đang bán (của sản phẩm đang bán) đã hết hàng; lọc bằng ?stock=out' })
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
