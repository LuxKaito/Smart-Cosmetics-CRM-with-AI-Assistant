import { IsNotEmpty, IsNumber, IsString, Min } from 'class-validator';

/** Bằng giới hạn ảnh ở REST của BFF (`MEDIA_UPLOAD_MAX_BYTES`), để hai tầng báo cùng một con số. */
const DEFAULT_MAX_FILE_BYTES = 10 * 1024 * 1024;

const REQUIRED_R2 = (name: string) => ({
  message: `Thiếu ${name} trong .env: media lưu mọi tệp trên Cloudflare R2 (bucket luxberry, API token "Object Read & Write").`,
});

/**
 * Nơi lưu tệp của media: Cloudflare R2, bucket dùng chung với chatbot (chatbot ở `chatbot/skin-photos`, cửa hàng ở
 * `R2_PREFIX`). Bucket để riêng tư; BFF đọc tệp qua media rồi phát tại `/api/v1/files/<mã tệp>`.
 */
export class MediaConfiguration {
  @IsString()
  @IsNotEmpty(REQUIRED_R2('R2_ACCOUNT_ID'))
  R2_ACCOUNT_ID: string;

  @IsString()
  @IsNotEmpty(REQUIRED_R2('R2_BUCKET'))
  R2_BUCKET: string;

  @IsString()
  @IsNotEmpty(REQUIRED_R2('R2_ACCESS_KEY_ID'))
  R2_ACCESS_KEY_ID: string;

  @IsString()
  @IsNotEmpty(REQUIRED_R2('R2_SECRET_ACCESS_KEY'))
  R2_SECRET_ACCESS_KEY: string;

  /** Thư mục của cửa hàng trong bucket. */
  @IsString()
  @IsNotEmpty()
  R2_PREFIX: string;

  /** Địa chỉ BFF mà trình duyệt thấy; URL của tệp là `${BFF_PUBLIC_URL}/<prefix>/files/<mã tệp>`. */
  @IsString()
  BFF_PUBLIC_URL: string;

  /**
   * Kích thước tối đa của một tệp (byte) ở tầng dịch vụ, mặc định 10 MB như REST của BFF. Áp cho cả hoá đơn PDF mà
   * order gửi qua TCP (mỗi hoá đơn chỉ vài trăm KB).
   */
  @IsNumber()
  @Min(1)
  MAX_FILE_BYTES: number;

  constructor() {
    this.R2_ACCOUNT_ID = process.env['R2_ACCOUNT_ID'] || '';
    this.R2_BUCKET = process.env['R2_BUCKET'] || '';
    this.R2_ACCESS_KEY_ID = process.env['R2_ACCESS_KEY_ID'] || '';
    this.R2_SECRET_ACCESS_KEY = process.env['R2_SECRET_ACCESS_KEY'] || '';
    this.R2_PREFIX = process.env['R2_PREFIX'] || 'shop';
    this.BFF_PUBLIC_URL = process.env['BFF_PUBLIC_URL'] || 'http://localhost:3300';
    this.MAX_FILE_BYTES = Number(process.env['MEDIA_MAX_FILE_BYTES']) || DEFAULT_MAX_FILE_BYTES;
  }
}
