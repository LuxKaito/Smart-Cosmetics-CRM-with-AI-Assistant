import { registerAs } from '@nestjs/config';

const DEFAULT_MAX_IMAGE_BYTES = 10 * 1024 * 1024;

/** Cấu hình riêng của module media ở BFF. */
export const bffMediaConfig = registerAs('bffMedia', () => ({
  /**
   * Kích thước tối đa của ảnh tải lên qua REST (byte). Biến `MEDIA_UPLOAD_MAX_BYTES`, mặc định 10 MB; dịch vụ media
   * dùng cùng mặc định (`MEDIA_MAX_FILE_BYTES`), đổi một bên thì đổi cả bên kia.
   */
  maxImageBytes: Number(process.env['MEDIA_UPLOAD_MAX_BYTES']) || DEFAULT_MAX_IMAGE_BYTES,
}));
