import { ApiProperty, ApiPropertyOptional, PartialType } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  IsBoolean,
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
  ValidateIf,
} from 'class-validator';
import { PaginationDto } from '../product/product.dto';

export const VOUCHER_DISCOUNT_TYPES = ['percent', 'fixed'] as const;
export type VoucherDiscountType = (typeof VOUCHER_DISCOUNT_TYPES)[number];

/** Lý do một voucher chưa dùng được, để frontend hiện chú thích. */
export type VoucherDisabledReason =
  'INACTIVE' | 'NOT_STARTED' | 'EXPIRED' | 'OUT_OF_USES' | 'USER_LIMIT_REACHED' | 'MIN_ORDER_NOT_MET';

const toBoolean = ({ value }: { value: unknown }) =>
  value === 'true' || value === true ? true : value === 'false' || value === false ? false : value;

/** Voucher trả cho frontend; tên trường theo `frontend_v2/src/types/voucher.ts`. */
export class VoucherResponseDto {
  @ApiProperty({ description: 'Khoá chính, dạng chuỗi' })
  _id: string;

  @ApiProperty({ example: 'WELCOME10' })
  code: string;

  @ApiProperty()
  name: string;

  @ApiPropertyOptional({ nullable: true })
  description: string | null;

  @ApiProperty({ enum: VOUCHER_DISCOUNT_TYPES })
  discountType: VoucherDiscountType;

  @ApiProperty({ description: 'Phần trăm (1–100) hoặc số tiền cố định (đồng)' })
  discountValue: number;

  @ApiProperty()
  minOrderValue: number;

  @ApiPropertyOptional({ nullable: true, description: 'Mức giảm tối đa của loại phần trăm' })
  maxDiscount: number | null;

  @ApiProperty()
  startDate: string;

  @ApiProperty()
  endDate: string;

  @ApiProperty({ description: '0 = không giới hạn' })
  usageLimit: number;

  @ApiProperty()
  usedCount: number;

  @ApiProperty({ description: 'Số lần mỗi khách được dùng; 0 = không giới hạn' })
  perUserLimit: number;

  @ApiProperty()
  isActive: boolean;

  @ApiPropertyOptional({ description: 'Dùng được cho giỏ hiện tại (chỉ có ở API của khách)' })
  eligible?: boolean;

  @ApiPropertyOptional({ nullable: true })
  disabledReason?: VoucherDisabledReason | null;

  @ApiPropertyOptional({ description: 'Còn thiếu bao nhiêu tiền hàng để đạt mức tối thiểu' })
  missingAmount?: number;

  @ApiPropertyOptional({ description: 'Số tiền được giảm với giỏ hiện tại' })
  discountAmount?: number;

  @ApiPropertyOptional()
  createdAt?: string;

  @ApiPropertyOptional()
  updatedAt?: string;
}

export class VoucherListQueryDto {
  @ApiPropertyOptional({ default: 12, minimum: 1, maximum: 40 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(40)
  limit?: number;
}

export class VoucherListResponseDto {
  @ApiProperty({ type: [VoucherResponseDto] })
  items: VoucherResponseDto[];
}

export class SaveVoucherResponseDto {
  @ApiProperty()
  saved: boolean;

  @ApiProperty({ type: VoucherResponseDto })
  voucher: VoucherResponseDto;
}

// ---------- Quản trị ----------

export class AdminVoucherListQueryDto {
  @ApiPropertyOptional({ default: 1 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page?: number;

  @ApiPropertyOptional({ default: 10, maximum: 100 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit?: number;

  @ApiPropertyOptional({ description: 'Tìm theo mã hoặc tên' })
  @IsOptional()
  @IsString()
  @MaxLength(120)
  search?: string;

  @ApiPropertyOptional({ enum: VOUCHER_DISCOUNT_TYPES })
  @IsOptional()
  @IsIn(VOUCHER_DISCOUNT_TYPES)
  discountType?: VoucherDiscountType;

  @ApiPropertyOptional()
  @IsOptional()
  @Transform(toBoolean)
  @IsBoolean()
  isActive?: boolean;

  @ApiPropertyOptional({
    description: 'createdAt, endDate, startDate, code, usedCount; thêm dấu - để giảm dần',
    example: '-createdAt',
  })
  @IsOptional()
  @IsString()
  @MaxLength(40)
  sort?: string;
}

export class CreateVoucherDto {
  @ApiProperty({ example: 'WELCOME10', description: 'Được đổi sang chữ hoa; chỉ gồm chữ, số, gạch ngang, gạch dưới' })
  @Transform(({ value }) => (typeof value === 'string' ? value.trim().toUpperCase() : value))
  @IsString()
  @MinLength(2)
  @MaxLength(64)
  @Matches(/^[A-Z0-9_-]+$/, { message: 'code chỉ gồm chữ không dấu, số, gạch ngang, gạch dưới' })
  code: string;

  @ApiPropertyOptional({ description: 'Bỏ trống thì lấy theo mã' })
  @IsOptional()
  @IsString()
  @MaxLength(160)
  name?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  description?: string;

  @ApiProperty({ enum: VOUCHER_DISCOUNT_TYPES })
  @IsIn(VOUCHER_DISCOUNT_TYPES)
  discountType: VoucherDiscountType;

  @ApiProperty({ minimum: 1 })
  @Type(() => Number)
  @IsInt()
  @Min(1)
  discountValue: number;

  @ApiPropertyOptional({ default: 0 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  minOrderValue?: number;

  @ApiPropertyOptional({ nullable: true, description: 'Chỉ có nghĩa với loại phần trăm' })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  maxDiscount?: number | null;

  @ApiProperty({
    example: '2026-12-01',
    description:
      'Ngày theo giờ Việt Nam: yyyy-mm-dd = từ 00:00:00.000 +07:00. ISO đầy đủ có múi giờ được giữ nguyên thời điểm; ' +
      'ISO thiếu múi giờ được hiểu là giờ Việt Nam.',
  })
  @IsDateString()
  startDate: string;

  @ApiProperty({
    example: '2026-12-31',
    description: 'Tính cả ngày này: yyyy-mm-dd = tới 23:59:59.999 +07:00. ISO đầy đủ có múi giờ được giữ nguyên.',
  })
  @IsDateString()
  endDate: string;

  @ApiPropertyOptional({ default: 0, description: '0 = không giới hạn' })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  usageLimit?: number;

  @ApiPropertyOptional({ default: 1, description: 'Số lần mỗi khách được dùng; 0 = không giới hạn' })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  perUserLimit?: number;

  @ApiPropertyOptional({ default: true })
  @IsOptional()
  @IsBoolean()
  isActive?: boolean;
}

/**
 * Chỉ bỏ qua trường KHÔNG gửi (undefined); gửi `null` thì kiểm như giá trị thật nên bị 400. `@IsOptional()` (do
 * PartialType hay CreateVoucherDto gắn) bỏ qua cả null: khai lại trường ở lớp con với một `@ValidateIf` riêng thì
 * class-validator dùng điều kiện của lớp con thay cho điều kiện kế thừa, các ràng buộc khác vẫn giữ.
 */
const SkipIfUndefined = () => ValidateIf((_, value: unknown) => value !== undefined);

/**
 * `usedCount` mà trang quản trị gửi kèm bị bỏ qua: số lượt dùng chỉ đổi theo đơn hàng (mục 7.2 của thiết kế).
 * `maxDiscount`, `description` nhận null (xoá trần giảm, xoá mô tả); các trường còn lại không nhận null.
 */
export class UpdateVoucherDto extends PartialType(CreateVoucherDto, { skipNullProperties: false }) {
  @SkipIfUndefined()
  override code?: string;

  @SkipIfUndefined()
  override name?: string;

  @SkipIfUndefined()
  override discountType?: VoucherDiscountType;

  @SkipIfUndefined()
  override discountValue?: number;

  @SkipIfUndefined()
  override minOrderValue?: number;

  @SkipIfUndefined()
  override startDate?: string;

  @SkipIfUndefined()
  override endDate?: string;

  @SkipIfUndefined()
  override usageLimit?: number;

  @SkipIfUndefined()
  override perUserLimit?: number;

  @SkipIfUndefined()
  override isActive?: boolean;
}

export class VoucherStatsDto {
  @ApiProperty()
  total: number;

  @ApiProperty({ description: 'Đang kích hoạt và trong thời gian hiệu lực' })
  active: number;

  @ApiProperty()
  inactive: number;

  @ApiProperty()
  expired: number;

  @ApiProperty({ description: 'Có giới hạn lượt và còn từ 10% lượt trở xuống' })
  lowUsageLeft: number;
}

export class AdminVoucherListResponseDto {
  @ApiProperty({ type: [VoucherResponseDto] })
  items: VoucherResponseDto[];

  @ApiProperty({ type: PaginationDto })
  pagination: PaginationDto;

  @ApiProperty({ type: VoucherStatsDto })
  stats: VoucherStatsDto;
}

export class AdminVoucherResponseDto {
  @ApiProperty({ type: VoucherResponseDto })
  voucher: VoucherResponseDto;
}

export class AdminVoucherDeleteResponseDto {
  @ApiProperty()
  deleted: boolean;

  @ApiProperty({ type: VoucherResponseDto })
  voucher: VoucherResponseDto;
}
