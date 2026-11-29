import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsDateString,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
  MinLength,
  ValidateNested,
} from 'class-validator';
import { PRODUCT_CODE_PATTERN } from '../cart/cart.dto';
import { FLASH_SALE_STATUSES, FlashSaleStatus, PaginationDto, ProductResponseDto } from '../product/product.dto';

/** Giới hạn của một dòng flash sale (quy tắc 2 của kế hoạch flash sale). */
export const FLASH_SALE_QUOTA_MAX = 10_000;
export const FLASH_SALE_DEFAULT_PER_ORDER_LIMIT = 2;
/** Một đợt dài tối đa 7 ngày (quy tắc 1). */
export const FLASH_SALE_MAX_DURATION_MS = 7 * 24 * 60 * 60 * 1000;
/** Số sản phẩm tối đa của một đợt; trang chủ chỉ hiện một hàng sản phẩm nên con số này đã rất rộng. */
export const FLASH_SALE_ITEMS_MAX = 100;

// ---------- Công khai ----------

/** Sản phẩm của đợt flash sale: đúng ProductResponse của GET /products, `flash_sale` luôn có. */
export class FlashSaleProductDto extends ProductResponseDto {}

export class FlashSaleCurrentDto {
  @ApiProperty({ example: 'FS-20261129-01' })
  code: string;

  @ApiProperty({ example: 'Flash Sale cuối tuần' })
  name: string;

  @ApiProperty({ enum: ['ACTIVE', 'UPCOMING'] })
  status: FlashSaleStatus;

  @ApiProperty({ example: '2026-11-29T01:00:00.000Z' })
  starts_at: string;

  @ApiProperty({ example: '2026-12-02T01:00:00.000Z' })
  ends_at: string;

  @ApiProperty({
    type: [FlashSaleProductDto],
    description: 'Theo thứ tự sort_order, gồm cả dòng đã hết suất (flash_sale.remaining = 0); bỏ sản phẩm đã ẩn',
  })
  items: FlashSaleProductDto[];
}

/** `GET /flash-sales/current`. */
export class FlashSaleCurrentResponseDto {
  @ApiProperty({
    description: 'Giờ máy chủ lúc trả lời, để frontend tính lệch đồng hồ',
    example: '2026-11-29T08:00:00.000Z',
  })
  server_time: string;

  @ApiPropertyOptional({
    type: FlashSaleCurrentDto,
    nullable: true,
    description: 'Đợt ACTIVE kết thúc sớm nhất; không có thì đợt UPCOMING gần nhất trong 7 ngày tới; không có thì null',
  })
  flash_sale: FlashSaleCurrentDto | null;
}

// ---------- Quản trị ----------

export class AdminFlashSaleListQueryDto {
  @ApiPropertyOptional({ enum: FLASH_SALE_STATUSES })
  @IsOptional()
  @IsIn(FLASH_SALE_STATUSES)
  status?: FlashSaleStatus;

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
}

export class FlashSaleItemPayloadDto {
  @ApiProperty({ example: 'SP000001' })
  @IsString()
  @Matches(PRODUCT_CODE_PATTERN, { message: 'product_code phải là mã sản phẩm dạng SP000001' })
  product_code: string;

  @ApiPropertyOptional({
    description:
      'Biến thể được gắn suất flash; bỏ trống = biến thể mặc định (biến thể đầu tiên theo id). Giá flash phải thấp hơn ' +
      'giá của biến thể này, suất còn lại không vượt tồn kho của nó. Nhận cả tên `variant_id`.',
    example: '15132',
  })
  @IsOptional()
  @IsString()
  @Matches(/^\d{1,19}$/, { message: 'variantId phải là chuỗi số' })
  variantId?: string;

  @ApiPropertyOptional({ description: 'Tên khác của `variantId`' })
  @IsOptional()
  @IsString()
  @Matches(/^\d{1,19}$/, { message: 'variant_id phải là chuỗi số' })
  variant_id?: string;

  @ApiProperty({ minimum: 1, description: 'Đồng; phải thấp hơn giá bán thường hiện tại của biến thể' })
  @Type(() => Number)
  @IsInt()
  @Min(1)
  flash_price: number;

  @ApiProperty({ minimum: 1, maximum: FLASH_SALE_QUOTA_MAX })
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(FLASH_SALE_QUOTA_MAX)
  quota: number;

  @ApiPropertyOptional({
    minimum: 1,
    default: FLASH_SALE_DEFAULT_PER_ORDER_LIMIT,
    description: 'Từ 1 tới quota; bỏ trống thì là 2 (hoặc bằng quota khi quota nhỏ hơn 2)',
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(FLASH_SALE_QUOTA_MAX)
  per_order_limit?: number;
}

/** Thân của `POST /admin/flash-sales` và `PUT /admin/flash-sales/:code`. Thứ tự `items` là thứ tự hiển thị. */
export class FlashSalePayloadDto {
  @ApiProperty({ example: 'Flash Sale cuối tuần' })
  @IsString()
  @MinLength(1)
  @MaxLength(160)
  name: string;

  @ApiProperty({ example: '2026-11-29T01:00:00.000Z' })
  @IsDateString()
  starts_at: string;

  @ApiProperty({ example: '2026-12-02T01:00:00.000Z', description: 'Sau starts_at, dài tối đa 7 ngày' })
  @IsDateString()
  ends_at: string;

  @ApiProperty({ type: [FlashSaleItemPayloadDto] })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(FLASH_SALE_ITEMS_MAX)
  @ValidateNested({ each: true })
  @Type(() => FlashSaleItemPayloadDto)
  items: FlashSaleItemPayloadDto[];
}

export class AdminFlashSaleSummaryDto {
  @ApiProperty({ example: 'FS-20261129-01' })
  code: string;

  @ApiProperty()
  name: string;

  @ApiProperty({ enum: FLASH_SALE_STATUSES })
  status: FlashSaleStatus;

  @ApiProperty()
  starts_at: string;

  @ApiProperty()
  ends_at: string;

  @ApiProperty({ description: 'false sau khi quản trị bấm "Dừng ngay"' })
  is_active: boolean;

  @ApiProperty({ description: 'Số sản phẩm của đợt' })
  item_count: number;

  @ApiProperty()
  total_quota: number;

  @ApiProperty()
  total_sold: number;

  @ApiProperty()
  created_at: string;

  @ApiProperty()
  updated_at: string;
}

export class AdminFlashSaleListResponseDto {
  @ApiProperty({ type: [AdminFlashSaleSummaryDto] })
  items: AdminFlashSaleSummaryDto[];

  @ApiProperty({ type: PaginationDto })
  pagination: PaginationDto;
}

export class AdminFlashSaleItemDto {
  @ApiProperty({ example: 'SP000001' })
  product_code: string;

  @ApiProperty()
  name: string;

  @ApiPropertyOptional({ nullable: true })
  image_url: string | null;

  @ApiProperty({ description: 'Khoá của biến thể được gắn suất', example: '15132' })
  variant_id: string | null;

  @ApiPropertyOptional({ nullable: true, example: '50ml' })
  variant_title: string | null;

  @ApiPropertyOptional({
    nullable: true,
    description: 'Nhãn phân loại của sản phẩm ("Dung tích: 50ml"); null = "Phân loại"',
    example: 'Dung tích',
  })
  variant_label?: string | null;

  @ApiProperty({ description: 'Giá bán thường hiện tại của biến thể được gắn suất' })
  regular_price: number;

  @ApiProperty({ description: 'Số còn bán được của biến thể được gắn suất' })
  variant_stock: number;

  @ApiProperty()
  flash_price: number;

  @ApiProperty()
  quota: number;

  @ApiProperty()
  sold: number;

  @ApiProperty()
  per_order_limit: number;

  @ApiProperty()
  sort_order: number;
}

export class AdminFlashSaleDetailDto extends AdminFlashSaleSummaryDto {
  @ApiProperty({ type: [AdminFlashSaleItemDto] })
  items: AdminFlashSaleItemDto[];
}

export class AdminFlashSaleDeleteResponseDto {
  @ApiProperty()
  deleted: boolean;

  @ApiProperty({ example: 'FS-20261129-01' })
  code: string;
}
