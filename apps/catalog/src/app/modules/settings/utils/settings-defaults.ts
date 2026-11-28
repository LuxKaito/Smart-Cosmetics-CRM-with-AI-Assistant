import { buildMapsUrl, SettingsValues } from './settings-input.util';

const SHOP_NAME = 'LuxBerry Beauty';
const SHOP_ADDRESS = '225 Đường Phạm Văn Chiêu, An Hội Tây, Hồ Chí Minh, Vietnam';

/**
 * Giá trị khởi tạo của bảng shop_settings, chỉ dùng MỘT lần khi bảng chưa có dòng nào. Sau đó admin sửa trên trang
 * Cài đặt. Đây là nơi DUY NHẤT giữ các con số này: order, mail, frontend, chatbot đều đọc từ catalog.
 */
export const DEFAULT_SETTINGS: SettingsValues = {
  shop: {
    name: SHOP_NAME,
    address: SHOP_ADDRESS,
    hotline: '19006750',
    email: 'luxberry.shop168@gmail.com',
    mapsUrl: buildMapsUrl(SHOP_NAME, SHOP_ADDRESS),
    openingHours: '08:00 - 22:00 hằng ngày',
  },
  shipping: { innerHcmFee: 30_000, nationwideFee: 50_000, freeShippingThreshold: 500_000 },
  payment: { holdMinutes: 30 },
  booking: {
    open: '09:00',
    close: '20:00',
    slotMinutes: 30,
    consultants: 2,
    leadMinutes: 120,
    maxDaysAhead: 14,
    maxActivePerCustomer: 2,
  },
};
