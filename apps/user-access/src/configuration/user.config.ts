import { IsNotEmpty, IsNumber, IsString } from 'class-validator';

/** Cấu hình riêng của user-access. */
export class UserConfiguration {
  /** Địa chỉ frontend, dùng để dựng liên kết xác thực email trong thư. */
  @IsString()
  @IsNotEmpty()
  FRONTEND_URL: string;

  /** Hạn của mã xác thực email, phút (mục 6.1 của thiết kế: 60 phút). */
  @IsNumber()
  EMAIL_VERIFICATION_TTL_MINUTES: number;

  /** Khoảng cách tối thiểu giữa hai lần gửi lại thư xác thực cho cùng một tài khoản, giây. 0 là không giới hạn. */
  @IsNumber()
  RESEND_COOLDOWN_SECONDS: number;

  /** Hạn của liên kết đặt lại mật khẩu, phút (thiết kế: 30 phút). */
  @IsNumber()
  PASSWORD_RESET_TTL_MINUTES: number;

  /** Số thư đặt lại mật khẩu tối đa của một email trong 60 phút (thiết kế: 3). */
  @IsNumber()
  PASSWORD_RESET_MAX_PER_HOUR: number;

  /** Khoảng cách tối thiểu giữa hai thư đặt lại mật khẩu của một email, giây (thiết kế: 60). */
  @IsNumber()
  PASSWORD_RESET_COOLDOWN_SECONDS: number;

  constructor() {
    const cooldown = process.env['EMAIL_VERIFICATION_RESEND_COOLDOWN_SECONDS'];
    const resetCooldown = process.env['PASSWORD_RESET_COOLDOWN_SECONDS'];

    this.FRONTEND_URL = process.env['FRONTEND_URL'] || 'http://localhost:3000';
    this.EMAIL_VERIFICATION_TTL_MINUTES = Number(process.env['EMAIL_VERIFICATION_TTL_MINUTES']) || 60;
    this.RESEND_COOLDOWN_SECONDS = cooldown && Number(cooldown) >= 0 ? Number(cooldown) : 60;
    // Mặc định nằm ngay trong mã: container đang chạy không cần thêm biến môi trường nào.
    this.PASSWORD_RESET_TTL_MINUTES = Number(process.env['PASSWORD_RESET_TTL_MINUTES']) || 30;
    this.PASSWORD_RESET_MAX_PER_HOUR = Number(process.env['PASSWORD_RESET_MAX_PER_HOUR']) || 3;
    this.PASSWORD_RESET_COOLDOWN_SECONDS = resetCooldown && Number(resetCooldown) >= 0 ? Number(resetCooldown) : 60;
  }
}
