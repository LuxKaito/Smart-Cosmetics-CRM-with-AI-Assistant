import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsBoolean, IsEmail, IsOptional, IsString, MaxLength, MinLength } from 'class-validator';
import { UserDto } from '../user/user.dto';

const trim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);
const lowerTrim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim().toLowerCase() : value);

/** Độ dài mật khẩu mà frontend và tài liệu thiết kế (mục 6.1) quy định. */
export const PASSWORD_MIN_LENGTH = 8;
export const PASSWORD_MAX_LENGTH = 72;

export class LoginRequestDto {
  @ApiProperty({ example: 'khach@example.com' })
  @Transform(lowerTrim)
  @IsEmail()
  @MaxLength(255)
  email: string;

  // Không kiểm độ dài tối thiểu khi đăng nhập: mật khẩu sai phải ra 401 INVALID_CREDENTIALS chứ không phải 400.
  @ApiProperty()
  @IsString()
  @MinLength(1)
  @MaxLength(128)
  password: string;

  /**
   * Ghi nhớ đăng nhập: `true` (mặc định, giữ cách cũ) thì cookie có thời hạn theo phiên Keycloak (tối đa 30 ngày, hết nếu
   * 7 ngày không dùng); `false` thì cookie phiên, đóng trình duyệt là đăng xuất.
   */
  @ApiPropertyOptional({ default: true })
  @IsOptional()
  @IsBoolean()
  rememberMe?: boolean;
}

export class RegisterRequestDto {
  @ApiProperty({ example: 'khach@example.com' })
  @Transform(lowerTrim)
  @IsEmail()
  @MaxLength(255)
  email: string;

  @ApiProperty({ minLength: PASSWORD_MIN_LENGTH, maxLength: PASSWORD_MAX_LENGTH })
  @IsString()
  @MinLength(PASSWORD_MIN_LENGTH)
  @MaxLength(PASSWORD_MAX_LENGTH)
  password: string;

  @ApiProperty({ maxLength: 120 })
  @Transform(trim)
  @IsString()
  @MinLength(1)
  @MaxLength(120)
  name: string;
}

export class ResendVerificationRequestDto {
  @ApiProperty({ example: 'khach@example.com' })
  @Transform(lowerTrim)
  @IsEmail()
  @MaxLength(255)
  email: string;
}

export class ForgotPasswordRequestDto {
  @ApiProperty({ example: 'khach@example.com' })
  @Transform(lowerTrim)
  @IsEmail()
  @MaxLength(255)
  email: string;
}

export class ResetPasswordRequestDto {
  // Không kiểm độ dài tối thiểu: mã cụt, mã sai đều phải ra 400 RESET_TOKEN_INVALID chứ không phải VALIDATION_ERROR.
  @ApiProperty({ description: 'Mã trong liên kết đặt lại mật khẩu gửi qua email' })
  @IsString()
  @MaxLength(256)
  token: string;

  @ApiProperty({ minLength: PASSWORD_MIN_LENGTH, maxLength: PASSWORD_MAX_LENGTH })
  @IsString()
  @MinLength(PASSWORD_MIN_LENGTH)
  @MaxLength(PASSWORD_MAX_LENGTH)
  newPassword: string;
}

export class VerifyEmailQueryDto {
  @ApiProperty({ minLength: 32, description: 'Mã trong liên kết xác thực gửi qua email' })
  @IsString()
  @MinLength(32)
  @MaxLength(256)
  token: string;
}

export class RefreshRequestDto {
  @ApiPropertyOptional({ description: 'Chỉ dùng khi không gửi được cookie refresh_token' })
  @IsOptional()
  @IsString()
  @MaxLength(8192)
  refreshToken?: string;
}

export class ChangePasswordRequestDto {
  @ApiProperty()
  @IsString()
  @MinLength(1)
  @MaxLength(128)
  currentPassword: string;

  @ApiProperty({ minLength: PASSWORD_MIN_LENGTH, maxLength: PASSWORD_MAX_LENGTH })
  @IsString()
  @MinLength(PASSWORD_MIN_LENGTH)
  @MaxLength(PASSWORD_MAX_LENGTH)
  newPassword: string;
}

export class GoogleCallbackQueryDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(4096)
  code?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(512)
  state?: string;

  @ApiPropertyOptional({ description: 'Keycloak trả về khi người dùng huỷ hoặc có lỗi' })
  @IsOptional()
  @IsString()
  @MaxLength(512)
  error?: string;
}

export class LoginResponseDto {
  @ApiProperty({ type: UserDto })
  user: UserDto;

  @ApiProperty({ description: 'true khi giỏ hàng tạm (cookie cart_token) đã được gộp vào giỏ của khách' })
  mergedFromGuest: boolean;
}

export class MessageResponseDto {
  @ApiProperty()
  message: string;
}

export class VerifyEmailResponseDto {
  @ApiProperty()
  verified: boolean;
}

export class ResetPasswordResponseDto {
  @ApiProperty()
  passwordReset: boolean;
}

export class LogoutResponseDto {
  @ApiProperty()
  loggedOut: boolean;
}

export class ChangePasswordResponseDto {
  @ApiProperty()
  passwordChanged: boolean;

  @ApiProperty({ description: 'Mọi phiên đăng nhập đã bị thu hồi, người dùng phải đăng nhập lại' })
  refreshTokenRevoked: boolean;
}
