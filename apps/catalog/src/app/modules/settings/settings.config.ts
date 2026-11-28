import { registerAs } from '@nestjs/config';

/** Cấu hình riêng của module cài đặt ở catalog. */
export const catalogSettingsConfig = registerAs('catalogSettings', () => ({
  /**
   * Địa chỉ website của cửa hàng trả trong `shop.websiteUrl`; không lưu trong bảng nên admin không sửa được.
   * Biến `FRONTEND_URL` (dùng chung với các dịch vụ khác), mặc định http://localhost:3000, bỏ dấu / cuối.
   */
  websiteUrl: (process.env['FRONTEND_URL'] || 'http://localhost:3000').trim().replace(/\/+$/, ''),
}));

export type CatalogSettingsConfig = ReturnType<typeof catalogSettingsConfig>;
