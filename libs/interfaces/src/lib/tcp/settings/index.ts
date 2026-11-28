import { ShopSettingsDto, ShopSettingsUpdateDto } from '../../gateway/settings/settings.dto';

// Hợp đồng TCP với catalog cho cài đặt cửa hàng (BFF, order, mail đều đọc qua đây).

/** `catalog.settings.get`: không có tham số. */
export type SettingsGetTcpRequest = Record<string, never>;
export type ShopSettingsTcpResponse = ShopSettingsDto;

/** `catalog.settings.update`: trả về cài đặt sau khi ghi. */
export interface SettingsUpdateTcpRequest {
  payload: ShopSettingsUpdateDto;
  /** Email admin đang sửa (ghi vào updated_by). */
  updatedBy: string | null;
}

/** Thông tin cửa hàng in trên hoá đơn PDF (order gửi kèm yêu cầu tạo hoá đơn). */
export type InvoiceShopInfo = Pick<ShopSettingsDto['shop'], 'name' | 'address' | 'hotline' | 'email' | 'websiteUrl'>;
