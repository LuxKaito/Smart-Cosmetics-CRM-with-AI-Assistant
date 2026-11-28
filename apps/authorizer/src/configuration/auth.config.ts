import { IsNumber, IsString } from 'class-validator';

/** Cấu hình riêng của authorizer: thu hồi phiên và token dành cho chatbot. */
export class AuthConfiguration {
  /**
   * Thời gian giữ các dấu thu hồi trong Redis, mili giây. Phải dài hơn thời gian sống của access token (15 phút)
   * và thời hạn đệm của Guard, nếu không dấu thu hồi biến mất khi token bị thu hồi vẫn còn dùng được.
   */
  @IsNumber()
  REVOCATION_TTL: number;

  /** Khoá bí mật dùng chung với smart-cosmetics-chatbot (JWT_SECRET của chatbot); để trống thì không ký được token chatbot. */
  @IsString()
  CHATBOT_JWT_SECRET: string;

  /** Để trống thì token không mang `iss`; chatbot chỉ kiểm khi JWT_ISSUER của nó có giá trị. */
  @IsString()
  CHATBOT_JWT_ISSUER: string;

  @IsString()
  CHATBOT_JWT_AUDIENCE: string;

  /** Hạn của token chatbot, giây (mục 8.2 của thiết kế: 10 phút). */
  @IsNumber()
  CHATBOT_TOKEN_TTL: number;

  constructor() {
    this.REVOCATION_TTL = (Number(process.env['AUTH_REVOCATION_TTL_SECONDS']) || 3600) * 1000;
    this.CHATBOT_JWT_SECRET = process.env['CHATBOT_JWT_SECRET'] || '';
    this.CHATBOT_JWT_ISSUER = process.env['CHATBOT_JWT_ISSUER'] || '';
    this.CHATBOT_JWT_AUDIENCE = process.env['CHATBOT_JWT_AUDIENCE'] || '';
    this.CHATBOT_TOKEN_TTL = Number(process.env['CHATBOT_TOKEN_TTL_SECONDS']) || 600;
  }
}
