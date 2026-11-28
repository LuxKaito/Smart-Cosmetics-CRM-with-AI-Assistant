import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  IsBoolean,
  IsDateString,
  IsEmail,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';
import { PaginationDto } from '../product/product.dto';
import { DEPARTMENTS, Department, UserDto } from '../user/user.dto';

const trim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);
const lowerTrim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim().toLowerCase() : value);
/** Tham số query đến dưới dạng chuỗi 'true' | 'false'. */
const toBoolean = ({ value }: { value: unknown }) =>
  value === 'true' || value === true ? true : value === 'false' || value === false ? false : value;

/** Vai trò mà trang quản trị được tạo và gán; khách hàng chỉ sinh ra qua đăng ký. */
export const ADMIN_ASSIGNABLE_ROLES = ['admin', 'staff'] as const;
export type AdminAssignableRole = (typeof ADMIN_ASSIGNABLE_ROLES)[number];

const PHONE_OR_EMPTY = /^(0\d{8,14})?$/;
const PHONE_MESSAGE = 'Số điện thoại phải bắt đầu bằng 0 và có 9 đến 15 chữ số.';

export class AdminUserListQueryDto {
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

  @ApiPropertyOptional({ description: 'Tìm theo email, tên, điện thoại' })
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(120)
  search?: string;

  @ApiPropertyOptional({ enum: ADMIN_ASSIGNABLE_ROLES })
  @IsOptional()
  @IsIn(ADMIN_ASSIGNABLE_ROLES)
  role?: AdminAssignableRole;

  @ApiPropertyOptional()
  @IsOptional()
  @Transform(toBoolean)
  @IsBoolean()
  isBlocked?: boolean;

  @ApiPropertyOptional({ description: 'Ngày tạo từ (ISO)' })
  @IsOptional()
  @IsDateString()
  dateFrom?: string;

  @ApiPropertyOptional({ description: 'Ngày tạo đến (ISO)' })
  @IsOptional()
  @IsDateString()
  dateTo?: string;
}

export class AdminUserStatsDto {
  @ApiProperty()
  total: number;

  @ApiProperty()
  admins: number;

  @ApiProperty()
  staff: number;

  @ApiProperty()
  customers: number;

  @ApiProperty()
  blocked: number;
}

export class AdminUserListResponseDto {
  @ApiProperty({ type: [UserDto] })
  items: UserDto[];

  @ApiProperty({ type: PaginationDto })
  pagination: PaginationDto;

  @ApiProperty({ type: AdminUserStatsDto })
  stats: AdminUserStatsDto;
}

export class AdminCreateUserRequestDto {
  @ApiProperty({ maxLength: 120 })
  @Transform(trim)
  @IsString()
  @MinLength(1)
  @MaxLength(120)
  name: string;

  @ApiProperty()
  @Transform(lowerTrim)
  @IsEmail()
  @MaxLength(255)
  email: string;

  @ApiPropertyOptional({ example: '0901234567' })
  @IsOptional()
  @Transform(trim)
  @IsString()
  @Matches(PHONE_OR_EMPTY, { message: PHONE_MESSAGE })
  phone?: string;

  @ApiProperty({ minLength: 8, maxLength: 128 })
  @IsString()
  @MinLength(8)
  @MaxLength(128)
  password: string;

  @ApiProperty({ enum: ADMIN_ASSIGNABLE_ROLES })
  @IsIn(ADMIN_ASSIGNABLE_ROLES)
  role: AdminAssignableRole;

  @ApiPropertyOptional({ enum: ['', ...DEPARTMENTS] })
  @IsOptional()
  @IsIn(['', ...DEPARTMENTS])
  department?: Department | '';

  @ApiPropertyOptional({ default: false })
  @IsOptional()
  @IsBoolean()
  isBlocked?: boolean;
}

export class AdminUpdateUserRequestDto {
  @ApiPropertyOptional({ maxLength: 120 })
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MinLength(1)
  @MaxLength(120)
  name?: string;

  @ApiPropertyOptional({ example: '0901234567' })
  @IsOptional()
  @Transform(trim)
  @IsString()
  @Matches(PHONE_OR_EMPTY, { message: PHONE_MESSAGE })
  phone?: string;

  @ApiPropertyOptional({ enum: ['', ...DEPARTMENTS] })
  @IsOptional()
  @IsIn(['', ...DEPARTMENTS])
  department?: Department | '';

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  isBlocked?: boolean;
}

export class AdminBlockUserRequestDto {
  @ApiProperty()
  @IsBoolean()
  isBlocked: boolean;
}

export class AdminAssignRoleRequestDto {
  @ApiProperty({ enum: ADMIN_ASSIGNABLE_ROLES })
  @IsIn(ADMIN_ASSIGNABLE_ROLES)
  role: AdminAssignableRole;
}
