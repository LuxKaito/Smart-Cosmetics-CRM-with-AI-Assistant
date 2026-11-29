import { ApiProperty, ApiPropertyOptional, PartialType } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsBoolean, IsOptional, IsString, Matches, MaxLength, MinLength } from 'class-validator';

const trim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);

/** Số điện thoại Việt Nam dạng đơn giản mà frontend đang kiểm: bắt đầu bằng 0, 9 đến 15 chữ số. */
export const PHONE_PATTERN = /^0\d{8,14}$/;

export const DEPARTMENTS = ['sales', 'warehouse', 'support', 'marketing'] as const;
export type Department = (typeof DEPARTMENTS)[number];

export class ShippingAddressDto {
  @ApiProperty({ description: 'Khoá chính của địa chỉ, dạng chuỗi' })
  _id: string;

  @ApiProperty()
  label: string;

  @ApiProperty()
  fullName: string;

  @ApiProperty()
  phone: string;

  @ApiProperty()
  province: string;

  @ApiProperty()
  district: string;

  @ApiProperty()
  ward: string;

  @ApiProperty()
  addressLine: string;

  @ApiProperty()
  isDefault: boolean;

  @ApiProperty()
  createdAt: string;

  @ApiProperty()
  updatedAt: string;
}

/** Người dùng trả cho frontend (`frontend_v2/src/types/auth.ts`). Không chứa thông tin đăng nhập. */
export class UserDto {
  @ApiProperty({ description: 'Khoá chính users.id, dạng chuỗi' })
  _id: string;

  @ApiProperty({ nullable: true, description: 'Mã khách hàng (KH0001); null với quản trị viên và nhân viên' })
  customerCode: string | null;

  @ApiProperty()
  email: string;

  @ApiProperty()
  name: string;

  @ApiProperty()
  avatar: string;

  @ApiProperty()
  phone: string;

  @ApiProperty({ type: [ShippingAddressDto] })
  shippingAddresses: ShippingAddressDto[];

  @ApiProperty({ type: [String], description: 'Mã các sản phẩm yêu thích (SP000001)' })
  savedProductIds: string[];

  @ApiProperty({ enum: ['admin', 'staff', 'customer'], description: 'Vai trò cao nhất, chữ thường' })
  role: 'admin' | 'staff' | 'customer';

  @ApiProperty({ type: [String] })
  roles: string[];

  @ApiProperty({ enum: ['', ...DEPARTMENTS] })
  department: Department | '';

  @ApiProperty({ type: [String] })
  permissions: string[];

  @ApiProperty()
  isBlocked: boolean;

  @ApiProperty()
  emailVerified: boolean;

  @ApiProperty()
  createdAt: string;

  @ApiProperty({ nullable: true })
  lastLoginAt: string | null;
}

export class UserResponseDto {
  @ApiProperty({ type: UserDto })
  user: UserDto;
}

export class UpdateProfileRequestDto {
  @ApiPropertyOptional({ maxLength: 120 })
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MinLength(1)
  @MaxLength(120)
  name?: string;

  @ApiPropertyOptional({ description: 'Chuỗi rỗng để xoá số điện thoại', example: '0901234567' })
  @IsOptional()
  @Transform(trim)
  @IsString()
  @Matches(/^(0\d{8,14})?$/, { message: 'Số điện thoại phải bắt đầu bằng 0 và có 9 đến 15 chữ số.' })
  phone?: string;
}

export class CreateAddressRequestDto {
  @ApiPropertyOptional({ maxLength: 80, default: 'Địa chỉ giao hàng' })
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(80)
  label?: string;

  @ApiProperty({ maxLength: 120 })
  @Transform(trim)
  @IsString()
  @MinLength(1)
  @MaxLength(120)
  fullName: string;

  @ApiProperty({ example: '0901234567' })
  @Transform(trim)
  @IsString()
  @Matches(PHONE_PATTERN, { message: 'Số điện thoại phải bắt đầu bằng 0 và có 9 đến 15 chữ số.' })
  phone: string;

  @ApiProperty({ maxLength: 120 })
  @Transform(trim)
  @IsString()
  @MinLength(1)
  @MaxLength(120)
  province: string;

  @ApiProperty({ maxLength: 120 })
  @Transform(trim)
  @IsString()
  @MinLength(1)
  @MaxLength(120)
  district: string;

  @ApiProperty({ maxLength: 120 })
  @Transform(trim)
  @IsString()
  @MinLength(1)
  @MaxLength(120)
  ward: string;

  @ApiProperty({ maxLength: 240 })
  @Transform(trim)
  @IsString()
  @MinLength(1)
  @MaxLength(240)
  addressLine: string;

  @ApiPropertyOptional({ default: false })
  @IsOptional()
  @IsBoolean()
  isDefault?: boolean;
}

export class UpdateAddressRequestDto extends PartialType(CreateAddressRequestDto) {}

export class AddressListResponseDto {
  @ApiProperty({ type: [ShippingAddressDto] })
  addresses: ShippingAddressDto[];
}

export class SavedProductIdsResponseDto {
  @ApiProperty({ type: [String] })
  savedProductIds: string[];
}

/** Sản phẩm yêu thích; cùng dạng thẻ sản phẩm rút gọn mà giỏ hàng dùng (lấy từ catalog). */
export class FavoriteProductDto {
  @ApiProperty({ description: 'Mã sản phẩm' })
  _id: string;

  @ApiProperty()
  code: string;

  @ApiPropertyOptional({ nullable: true, description: 'Slug trang sản phẩm (/products/{slug}); null thì link dùng mã' })
  slug: string | null;

  @ApiProperty()
  name: string;

  @ApiProperty()
  product_name_vn: string;

  @ApiProperty({ nullable: true })
  brand: string | null;

  @ApiProperty({ nullable: true })
  image_url: string | null;

  @ApiProperty()
  sale_price: number;

  @ApiProperty({ nullable: true })
  original_price: number | null;

  @ApiProperty({ description: 'Phần trăm giảm so với giá gốc, 0 khi không giảm' })
  discount_percent: number;

  @ApiProperty()
  stock: number;

  @ApiProperty()
  isActive: boolean;
}

export class FavoriteListResponseDto {
  @ApiProperty({ type: [FavoriteProductDto] })
  items: FavoriteProductDto[];

  @ApiProperty({ type: [String] })
  savedProductIds: string[];
}
