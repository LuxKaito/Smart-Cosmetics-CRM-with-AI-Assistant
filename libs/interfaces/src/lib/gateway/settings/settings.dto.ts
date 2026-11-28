import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  IsEmail,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  IsUrl,
  Matches,
  Max,
  MaxLength,
  Min,
  MinLength,
  ValidateNested,
} from 'class-validator';

// Cài đặt cửa hàng: MỘT nguồn (bảng shop_settings của catalog), admin sửa trên trang Cài đặt.
// Khoá bí mật (SMTP, R2, JWT, SePay, Google) KHÔNG nằm ở đây: vẫn ở .env.
// Luật kiểm tra dưới đây chặn sai kiểu ở BFF; catalog kiểm tra lại toàn bộ (kể cả open < close) khi ghi.

/** Phí giao hàng, ngưỡng miễn phí: đồng, 0 – 10.000.000. */
export const SETTINGS_MONEY_MAX = 10_000_000;
export const SETTINGS_SLOT_MINUTES = [15, 30, 45, 60] as const;
/** Giờ dạng HH:mm, 00:00 – 23:59. */
export const SETTINGS_TIME_PATTERN = /^([01]\d|2[0-3]):[0-5]\d$/;
const TIME_MESSAGE = 'Giờ phải có dạng HH:mm (ví dụ 09:00)';

// ---------- Kiểu đọc ----------

export class ShopInfoDto {
  @ApiProperty({ example: 'LuxBerry Beauty' })
  name: string;

  @ApiProperty({ example: '225 Đường Phạm Văn Chiêu, An Hội Tây, Hồ Chí Minh, Vietnam' })
  address: string;

  @ApiProperty({ example: '19006750' })
  hotline: string;

  @ApiProperty({ example: 'luxberry.shop168@gmail.com', description: 'Email liên hệ; cũng là Reply-To của mọi thư' })
  email: string;

  @ApiProperty({ description: 'Link Google Maps của cửa hàng (nút Chỉ đường, bản đồ nhúng)' })
  mapsUrl: string;

  @ApiProperty({ example: '08:00 - 22:00 hằng ngày' })
  openingHours: string;

  @ApiProperty({
    example: 'http://localhost:3000',
    description: 'Địa chỉ website (lấy từ FRONTEND_URL, không sửa ở đây)',
  })
  websiteUrl: string;
}

export class ShippingSettingsDto {
  @ApiProperty({ example: 30000, description: 'Phí giao nội thành TP.HCM (đồng)' })
  innerHcmFee: number;

  @ApiProperty({ example: 50000, description: 'Phí giao tỉnh khác (đồng)' })
  nationwideFee: number;

  @ApiProperty({ example: 500000, description: 'Đơn từ mức này được miễn phí giao (đồng)' })
  freeShippingThreshold: number;
}

export class PaymentSettingsDto {
  @ApiProperty({ example: 30, description: 'Thời gian giữ đơn chờ chuyển khoản (phút)' })
  holdMinutes: number;
}

export class BookingSettingsDto {
  @ApiProperty({ example: '09:00', description: 'Giờ bắt đầu nhận lịch tư vấn' })
  open: string;

  @ApiProperty({ example: '20:00', description: 'Giờ kết thúc nhận lịch tư vấn' })
  close: string;

  @ApiProperty({ example: 30, enum: SETTINGS_SLOT_MINUTES, description: 'Độ dài một khung giờ (phút)' })
  slotMinutes: number;

  @ApiProperty({ example: 2, description: 'Số chuyên viên tư vấn cùng lúc' })
  consultants: number;

  @ApiProperty({ example: 120, description: 'Phải đặt trước ít nhất (phút)' })
  leadMinutes: number;

  @ApiProperty({ example: 14, description: 'Đặt trước tối đa (ngày)' })
  maxDaysAhead: number;

  @ApiProperty({ example: 2, description: 'Số lịch còn hiệu lực tối đa của một khách' })
  maxActivePerCustomer: number;
}

/** Toàn bộ cài đặt (trang Cài đặt của admin, các dịch vụ backend). */
export class ShopSettingsDto {
  @ApiProperty({ type: ShopInfoDto })
  shop: ShopInfoDto;

  @ApiProperty({ type: ShippingSettingsDto })
  shipping: ShippingSettingsDto;

  @ApiProperty({ type: PaymentSettingsDto })
  payment: PaymentSettingsDto;

  @ApiProperty({ type: BookingSettingsDto })
  booking: BookingSettingsDto;

  @ApiProperty({ example: '2026-11-28T08:00:00.000Z' })
  updatedAt: string;

  @ApiPropertyOptional({ nullable: true, example: 'admin@luxberry.vn', description: 'Email admin sửa lần cuối' })
  updatedBy: string | null;
}

/** `GET /shop` (công khai): không có payment, updatedBy. */
export class PublicShopInfoDto {
  @ApiProperty({ type: ShopInfoDto })
  shop: ShopInfoDto;

  @ApiProperty({ type: ShippingSettingsDto })
  shipping: ShippingSettingsDto;

  @ApiProperty({ type: BookingSettingsDto })
  booking: BookingSettingsDto;
}

// ---------- Kiểu sửa (PUT /admin/settings): mỗi nhóm, mỗi trường đều tuỳ chọn ----------

export class ShopInfoUpdateDto {
  @ApiPropertyOptional({ maxLength: 255 })
  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(255)
  name?: string;

  @ApiPropertyOptional({ maxLength: 500 })
  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(500)
  address?: string;

  @ApiPropertyOptional({ maxLength: 255 })
  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(255)
  hotline?: string;

  @ApiPropertyOptional({ maxLength: 255 })
  @IsOptional()
  @IsEmail({}, { message: 'Email không hợp lệ' })
  @MaxLength(255)
  email?: string;

  @ApiPropertyOptional({ maxLength: 500, description: 'http(s)://…' })
  @IsOptional()
  @IsUrl(
    { protocols: ['http', 'https'], require_protocol: true },
    { message: 'Link bản đồ phải bắt đầu bằng http:// hoặc https://' },
  )
  @MaxLength(500)
  mapsUrl?: string;

  @ApiPropertyOptional({ maxLength: 255 })
  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(255)
  openingHours?: string;
}

export class ShippingSettingsUpdateDto {
  @ApiPropertyOptional({ minimum: 0, maximum: SETTINGS_MONEY_MAX })
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(SETTINGS_MONEY_MAX)
  innerHcmFee?: number;

  @ApiPropertyOptional({ minimum: 0, maximum: SETTINGS_MONEY_MAX })
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(SETTINGS_MONEY_MAX)
  nationwideFee?: number;

  @ApiPropertyOptional({ minimum: 0, maximum: SETTINGS_MONEY_MAX })
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(SETTINGS_MONEY_MAX)
  freeShippingThreshold?: number;
}

export class PaymentSettingsUpdateDto {
  @ApiPropertyOptional({ minimum: 5, maximum: 1440 })
  @IsOptional()
  @IsInt()
  @Min(5)
  @Max(1440)
  holdMinutes?: number;
}

export class BookingSettingsUpdateDto {
  @ApiPropertyOptional({ example: '09:00' })
  @IsOptional()
  @Matches(SETTINGS_TIME_PATTERN, { message: TIME_MESSAGE })
  open?: string;

  @ApiPropertyOptional({ example: '20:00' })
  @IsOptional()
  @Matches(SETTINGS_TIME_PATTERN, { message: TIME_MESSAGE })
  close?: string;

  @ApiPropertyOptional({ enum: SETTINGS_SLOT_MINUTES })
  @IsOptional()
  @IsIn(SETTINGS_SLOT_MINUTES)
  slotMinutes?: number;

  @ApiPropertyOptional({ minimum: 1, maximum: 20 })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(20)
  consultants?: number;

  @ApiPropertyOptional({ minimum: 0, maximum: 2880 })
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(2880)
  leadMinutes?: number;

  @ApiPropertyOptional({ minimum: 1, maximum: 90 })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(90)
  maxDaysAhead?: number;

  @ApiPropertyOptional({ minimum: 1, maximum: 10 })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(10)
  maxActivePerCustomer?: number;
}

/** Thân `PUT /admin/settings`: chỉ gửi nhóm/trường cần đổi. `websiteUrl` không sửa được. */
export class ShopSettingsUpdateDto {
  @ApiPropertyOptional({ type: ShopInfoUpdateDto })
  @IsOptional()
  @ValidateNested()
  @Type(() => ShopInfoUpdateDto)
  shop?: ShopInfoUpdateDto;

  @ApiPropertyOptional({ type: ShippingSettingsUpdateDto })
  @IsOptional()
  @ValidateNested()
  @Type(() => ShippingSettingsUpdateDto)
  shipping?: ShippingSettingsUpdateDto;

  @ApiPropertyOptional({ type: PaymentSettingsUpdateDto })
  @IsOptional()
  @ValidateNested()
  @Type(() => PaymentSettingsUpdateDto)
  payment?: PaymentSettingsUpdateDto;

  @ApiPropertyOptional({ type: BookingSettingsUpdateDto })
  @IsOptional()
  @ValidateNested()
  @Type(() => BookingSettingsUpdateDto)
  booking?: BookingSettingsUpdateDto;
}
