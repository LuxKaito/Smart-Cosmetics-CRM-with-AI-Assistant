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

  constructor() {
    const cooldown = process.env['EMAIL_VERIFICATION_RESEND_COOLDOWN_SECONDS'];

    this.FRONTEND_URL = process.env['FRONTEND_URL'] || 'http://localhost:3000';
    this.EMAIL_VERIFICATION_TTL_MINUTES = Number(process.env['EMAIL_VERIFICATION_TTL_MINUTES']) || 60;
    this.RESEND_COOLDOWN_SECONDS = cooldown && Number(cooldown) >= 0 ? Number(cooldown) : 60;
  }
}
