import { SETTINGS_THRESHOLD_TOKEN } from '@common/interfaces/gateway/settings/settings.dto';
import { buildMapsUrl, SettingsValues } from './settings-input.util';

const SHOP_NAME = 'LuxBerry Beauty';
const SHOP_ADDRESS = '225 Đường Phạm Văn Chiêu, An Hội Tây, Hồ Chí Minh, Vietnam';

/** Câu dặn chuẩn bị giống nhau của hai dịch vụ (chép nguyên văn từ `SERVICES` của chatbot, core/config.py). */
const BRING_PRODUCTS = 'Mang theo (hoặc chụp ảnh) các sản phẩm bạn đang dùng.';
const NOTE_IRRITANTS = 'Ghi lại những thành phần từng làm bạn kích ứng, nếu có.';

/** Tên phòng tư vấn khởi tạo: "Phòng tư vấn 1" … "Phòng tư vấn n" (cũng dùng cho dòng cũ chỉ có số ghế `consultants`). */
export const defaultRoomNames = (count: number): string[] =>
  Array.from({ length: count }, (_, index) => `Phòng tư vấn ${index + 1}`);

/**
 * Giá trị khởi tạo của bảng shop_settings. Dùng khi bảng chưa có dòng nào, và cho từng cột thêm sau (null ở dòng cũ)
 * tới lần admin lưu đầu tiên. Sau đó admin sửa trên trang Cài đặt. Đây là nơi DUY NHẤT giữ các con số này: order, mail,
 * booking, ai-bridge, frontend, chatbot đều đọc từ catalog.
 */
export const DEFAULT_SETTINGS: SettingsValues = {
  shop: {
    name: SHOP_NAME,
    address: SHOP_ADDRESS,
    hotline: '19006750',
    email: 'luxberry.shop168@gmail.com',
    mapsUrl: buildMapsUrl(SHOP_NAME, SHOP_ADDRESS),
    openingHours: '08:00 - 22:00 hằng ngày',
    highlights: [
      { icon: 'truck', title: 'Giao hàng miễn phí', subtitle: `Đơn từ ${SETTINGS_THRESHOLD_TOKEN}` },
      { icon: 'gift', title: 'Gói quà miễn phí', subtitle: 'Theo yêu cầu khi đặt hàng' },
      { icon: 'receipt', title: 'Xuất hoá đơn VAT', subtitle: 'Theo yêu cầu khi đặt hàng' },
      { icon: 'lipstick', title: 'Khắc son miễn phí', subtitle: 'Cá nhân hoá món quà của bạn' },
      { icon: 'refresh', title: 'Đổi trả trong 7 ngày', subtitle: 'Theo chính sách đổi trả' },
    ],
    socials: { facebook: null, instagram: null, tiktok: null, youtube: null, zalo: null },
    announcements: [
      `Miễn phí giao hàng cho đơn từ ${SETTINGS_THRESHOLD_TOKEN}`,
      'Cam kết 100% hàng chính hãng, nguồn gốc rõ ràng',
      'Ưu đãi mới cập nhật mỗi tuần, xem ngay mục Khuyến mãi',
    ],
    // Icon là ảnh tải lên R2 (URL theo môi trường) nên không có mặc định trong code: tools/seed/featured-categories.js
    // tải icon lên và lưu danh sách qua API quản trị, như quản trị viên tự làm.
    featuredCategories: [],
  },
  shipping: {
    innerHcmFee: 30_000,
    nationwideFee: 50_000,
    freeShippingThreshold: 500_000,
    // Đúng các chuỗi order từng viết cứng trước khi đọc từ Cài đặt (isInnerProvince, pricing.util.ts): "hochiminh",
    // "saigon" (chứa), "hcm", "tphcm", "sg" (đứng thành từ riêng).
    innerProvinces: ['Hồ Chí Minh', 'Sài Gòn', 'HCM', 'TPHCM', 'SG'],
    innerDays: { min: 1, max: 2 },
    nationwideDays: { min: 3, max: 5 },
  },
  payment: { holdMinutes: 30, methods: { cod: true, sepay: true } },
  booking: {
    open: '09:00',
    close: '20:00',
    slotMinutes: 30,
    // Luôn bằng rooms.length (mapper và normalizeSettingsInput tính lại); giữ trong hợp đồng cho bên đọc cũ.
    consultants: 2,
    rooms: defaultRoomNames(2),
    leadMinutes: 120,
    maxDaysAhead: 14,
    maxActivePerCustomer: 2,
    services: [
      {
        code: 'soi_da',
        name: 'Soi da & tư vấn chăm sóc da 1:1',
        minutes: 30,
        description: 'Chuyên viên soi da, đánh giá tình trạng da và gợi ý cách chăm sóc phù hợp với riêng bạn.',
        prepare: [
          'Để mặt mộc hoặc trang điểm thật nhẹ để chuyên viên xem da chính xác hơn.',
          BRING_PRODUCTS,
          NOTE_IRRITANTS,
        ],
        active: true,
      },
      {
        code: 'tu_van_routine',
        name: 'Tư vấn routine & sản phẩm cá nhân hoá',
        minutes: 45,
        description: 'Xây dựng chu trình chăm sóc da và chọn sản phẩm hợp với làn da, mục tiêu, ngân sách của bạn.',
        prepare: ['Nghĩ trước mục tiêu chăm da và khoảng ngân sách mỗi tháng.', BRING_PRODUCTS, NOTE_IRRITANTS],
        active: true,
      },
    ],
  },
  // Đúng các ngưỡng tierOf của ai-bridge (chatbot-mapping.util.ts), cũng là ngưỡng chatbot dùng khi nạp dữ liệu gốc.
  loyalty: {
    tiers: [
      { name: 'Kim cương', minSpent: 15_000_000 },
      { name: 'Vàng', minSpent: 6_000_000 },
      { name: 'Bạc', minSpent: 2_000_000 },
      { name: 'Thành viên', minSpent: 0 },
    ],
  },
  inventory: { lowStockThreshold: 10, bestSellerMinSold: 10 },
};
