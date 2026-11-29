import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  ArrayUnique,
  IsArray,
  IsBoolean,
  IsDivisibleBy,
  IsEmail,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  IsUrl,
  Matches,
  Max,
  MaxLength,
  Min,
  MinLength,
  ValidateIf,
  ValidateNested,
} from 'class-validator';

// Cài đặt cửa hàng: MỘT nguồn (bảng shop_settings của catalog), admin sửa trên trang Cài đặt.
// Khoá bí mật (SMTP, R2, JWT, SePay, Google) KHÔNG nằm ở đây: vẫn ở .env.
// Luật kiểm tra dưới đây chặn sai kiểu ở BFF; catalog kiểm tra lại toàn bộ (kể cả open < close) khi ghi.

/** Phí giao hàng, ngưỡng miễn phí: đồng, 0 – 10.000.000. */
export const SETTINGS_MONEY_MAX = 10_000_000;
export const SETTINGS_SLOT_MINUTES = [15, 30, 45, 60] as const;
/** Giờ dạng HH:mm, 00:00 – 23:59. */
export const SETTINGS_TIME_PATTERN = /^([01]\d|2[0-3]):[0-5]\d$/;
const TIME_MESSAGE = 'Giờ phải có dạng HH:mm (ví dụ 09:00)';

/**
 * Chuỗi giữ chỗ cho ngưỡng miễn phí giao hàng trong `shop.highlights[].title|subtitle` và `shop.announcements[]`:
 * frontend thay bằng `shipping.freeShippingThreshold` đã định dạng tiền (ví dụ "500.000đ").
 */
export const SETTINGS_THRESHOLD_TOKEN = '{ngưỡng}';

/** Icon chọn được cho dải cam kết dịch vụ ở footer; frontend tự vẽ (lucide-react / SVG), không nhận ảnh. */
export const SHOP_HIGHLIGHT_ICONS = [
  'truck',
  'gift',
  'receipt',
  'lipstick',
  'refresh',
  'shield',
  'sparkles',
  'clock',
  'phone',
  'heart',
] as const;
export type ShopHighlightIcon = (typeof SHOP_HIGHLIGHT_ICONS)[number];
export const SHOP_HIGHLIGHTS_MAX = 6;
export const SHOP_HIGHLIGHT_TITLE_MAX = 60;
export const SHOP_HIGHLIGHT_SUBTITLE_MAX = 120;
/** Ô "Danh mục nổi bật" ở trang chủ: tối đa bấy nhiêu ô; tên hiển thị tối đa bấy nhiêu ký tự. */
export const SHOP_FEATURED_CATEGORIES_MAX = 12;
export const SHOP_FEATURED_LABEL_MAX = 40;
export const SHOP_FEATURED_ICON_URL_MAX = 500;
/** Slug danh mục (đường dẫn /collections/{slug}). */
export const COLLECTION_SLUG_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

/** Mạng xã hội hiện ở footer; link trống thì frontend ẩn biểu tượng. */
export const SHOP_SOCIAL_KEYS = ['facebook', 'instagram', 'tiktok', 'youtube', 'zalo'] as const;
export type ShopSocialKey = (typeof SHOP_SOCIAL_KEYS)[number];
export const SHOP_SOCIAL_URL_MAX = 500;

/** Dòng chữ chạy đầu trang: tối đa 5 câu, mỗi câu tối đa 120 ký tự. */
export const SHOP_ANNOUNCEMENTS_MAX = 5;
export const SHOP_ANNOUNCEMENT_MAX_LENGTH = 120;

/** Cách viết tên tỉnh được tính là nội thành: 1 – 20 mục, mỗi mục tối đa 60 ký tự. */
export const SHIPPING_INNER_PROVINCES_MAX = 20;
export const SHIPPING_PROVINCE_MAX_LENGTH = 60;
/** Số ngày giao dự kiến: 0 (trong ngày) – 30. */
export const SHIPPING_DAYS_MAX = 30;

/** Dịch vụ tư vấn: mã chữ thường, số, gạch dưới; thời lượng 15 – 240 phút, bội của 15. */
export const BOOKING_SERVICE_CODE_PATTERN = /^[a-z0-9_]{2,40}$/;
export const BOOKING_SERVICES_MIN = 1;
export const BOOKING_SERVICES_MAX = 20;
export const BOOKING_SERVICE_MINUTES_MIN = 15;
export const BOOKING_SERVICE_MINUTES_MAX = 240;
export const BOOKING_SERVICE_MINUTES_STEP = 15;
export const BOOKING_SERVICE_NAME_MAX = 120;
export const BOOKING_SERVICE_DESCRIPTION_MAX = 500;
export const BOOKING_SERVICE_PREPARE_MAX = 5;
export const BOOKING_SERVICE_PREPARE_LENGTH_MAX = 200;
/** Phòng tư vấn (sức chứa của lịch hẹn): 1 – 20 phòng, tên không trùng, tối đa 60 ký tự. */
export const BOOKING_ROOMS_MIN = 1;
export const BOOKING_ROOMS_MAX = 20;
export const BOOKING_ROOM_NAME_MAX = 60;

/** Hạng thành viên: 1 – 10 hạng, tên tối đa 60 ký tự, mức chi 0 – 10 tỷ đồng. */
export const LOYALTY_TIERS_MIN = 1;
export const LOYALTY_TIERS_MAX = 10;
export const LOYALTY_TIER_NAME_MAX = 60;
export const LOYALTY_MIN_SPENT_MAX = 10_000_000_000;

/** Ngưỡng "sắp hết hàng" 0 – 10.000 sản phẩm; ngưỡng "bán chạy" 1 – 1.000.000 đã bán. */
export const INVENTORY_LOW_STOCK_MAX = 10_000;
export const INVENTORY_BEST_SELLER_MAX = 1_000_000;

const SOCIAL_URL_MESSAGE = 'Link mạng xã hội phải bắt đầu bằng http:// hoặc https://';
/** Bỏ qua kiểm tra khi không gửi, gửi null hoặc chuỗi rỗng (xoá link). */
const hasSocialValue = (_: object, value: unknown) => value !== undefined && value !== null && value !== '';

// ---------- Kiểu đọc ----------

/** Một ô của dải cam kết dịch vụ ở footer. */
export class ShopHighlightDto {
  @ApiProperty({ enum: SHOP_HIGHLIGHT_ICONS, example: 'truck' })
  icon: ShopHighlightIcon;

  @ApiProperty({ example: 'Giao hàng miễn phí', description: `Được có ${SETTINGS_THRESHOLD_TOKEN}` })
  title: string;

  @ApiProperty({ example: `Đơn từ ${SETTINGS_THRESHOLD_TOKEN}`, description: 'Dòng phụ; có thể rỗng' })
  subtitle: string;
}

/** Một ô "Danh mục nổi bật" ở trang chủ: danh mục (slug), tên hiển thị và icon (ảnh đã tải lên). */
export class ShopFeaturedCategoryDto {
  @ApiProperty({ example: 'cham-soc-da-mat', description: 'Slug danh mục; link là /collections/{collection}' })
  collection: string;

  @ApiProperty({ example: 'Chăm Sóc Da Mặt', maxLength: SHOP_FEATURED_LABEL_MAX })
  label: string;

  @ApiProperty({ nullable: true, type: String, description: 'Ảnh icon (URL do POST /media/upload trả về)' })
  icon_url: string | null;
}

/** Link mạng xã hội; null khi chưa có (frontend ẩn biểu tượng). */
export class ShopSocialsDto {
  @ApiProperty({ nullable: true, type: String, example: 'https://www.facebook.com/luxberry' })
  facebook: string | null;

  @ApiProperty({ nullable: true, type: String })
  instagram: string | null;

  @ApiProperty({ nullable: true, type: String })
  tiktok: string | null;

  @ApiProperty({ nullable: true, type: String })
  youtube: string | null;

  @ApiProperty({ nullable: true, type: String, example: 'https://zalo.me/19006750' })
  zalo: string | null;
}

export class ShopInfoDto {
  @ApiProperty({ example: 'LuxBerry Beauty' })
  name: string;

  @ApiProperty({ example: '225 Đường Phạm Văn Chiêu, An Hội Tây, Hồ Chí Minh, Vietnam' })
  address: string;

  @ApiProperty({ example: '19006750' })
  hotline: string;

  @ApiProperty({ example: 'luxberry.shop168@gmail.com', description: 'Email liên hệ; cũng là Reply-To của mọi thư' })
  email: string;

  @ApiProperty({ description: 'Link Google Maps của cửa hàng (nút Chỉ đường, bản đồ nhúng)' })
  mapsUrl: string;

  @ApiProperty({ example: '08:00 - 22:00 hằng ngày' })
  openingHours: string;

  @ApiProperty({
    example: 'http://localhost:3000',
    description: 'Địa chỉ website (lấy từ FRONTEND_URL, không sửa ở đây)',
  })
  websiteUrl: string;

  @ApiProperty({
    type: [ShopHighlightDto],
    maxItems: SHOP_HIGHLIGHTS_MAX,
    description: 'Dải cam kết dịch vụ ở footer; mảng rỗng thì ẩn dải này',
  })
  highlights: ShopHighlightDto[];

  @ApiProperty({ type: ShopSocialsDto })
  socials: ShopSocialsDto;

  @ApiProperty({
    type: [String],
    maxItems: SHOP_ANNOUNCEMENTS_MAX,
    description: `Dòng chữ chạy đầu trang; được có ${SETTINGS_THRESHOLD_TOKEN} (frontend thay bằng ngưỡng miễn phí giao)`,
    example: ['Cam kết 100% hàng chính hãng, nguồn gốc rõ ràng'],
  })
  announcements: string[];

  @ApiProperty({
    type: [ShopFeaturedCategoryDto],
    maxItems: SHOP_FEATURED_CATEGORIES_MAX,
    description: 'Ô "Danh mục nổi bật" ở trang chủ theo thứ tự; mảng rỗng thì trang chủ tự chọn danh mục bán chạy',
  })
  featuredCategories: ShopFeaturedCategoryDto[];
}

/** Số ngày giao dự kiến, `min ≤ max`. */
export class DayRangeDto {
  @ApiProperty({ example: 1, minimum: 0, maximum: SHIPPING_DAYS_MAX })
  min: number;

  @ApiProperty({ example: 2, minimum: 0, maximum: SHIPPING_DAYS_MAX })
  max: number;
}

export class ShippingSettingsDto {
  @ApiProperty({ example: 30000, description: 'Phí giao nội thành TP.HCM (đồng)' })
  innerHcmFee: number;

  @ApiProperty({ example: 50000, description: 'Phí giao tỉnh khác (đồng)' })
  nationwideFee: number;

  @ApiProperty({ example: 500000, description: 'Đơn từ mức này được miễn phí giao (đồng)' })
  freeShippingThreshold: number;

  @ApiProperty({
    type: [String],
    example: ['Hồ Chí Minh', 'Sài Gòn', 'HCM', 'TPHCM', 'SG'],
    description:
      'Các cách viết tên tỉnh tính là nội thành (phí innerHcmFee, số ngày innerDays). So trên chuỗi đã bỏ dấu, viết ' +
      'thường, ký tự khác chữ và số coi như khoảng trắng. Mục CÓ khoảng trắng (nhiều từ, ví dụ "Hồ Chí Minh") khớp ' +
      'khi tên tỉnh đã bỏ hết khoảng trắng CHỨA mục đã bỏ khoảng trắng ("hochiminh"); mục KHÔNG có khoảng trắng (một ' +
      'từ, ví dụ "SG") phải trùng nguyên một từ của tên tỉnh, để không khớp nhầm tỉnh khác (isInnerProvince của ' +
      'order).',
  })
  innerProvinces: string[];

  @ApiProperty({ type: DayRangeDto, description: 'Số ngày giao dự kiến nội thành' })
  innerDays: DayRangeDto;

  @ApiProperty({ type: DayRangeDto, description: 'Số ngày giao dự kiến tỉnh khác' })
  nationwideDays: DayRangeDto;
}

/** Phương thức thanh toán đang nhận; luôn có ít nhất một cái bật. */
export class PaymentMethodsDto {
  @ApiProperty({ example: true, description: 'Thanh toán khi nhận hàng' })
  cod: boolean;

  @ApiProperty({ example: true, description: 'Chuyển khoản qua SePay (mã QR)' })
  sepay: boolean;
}

export class PaymentSettingsDto {
  @ApiProperty({ example: 30, description: 'Thời gian giữ đơn chờ chuyển khoản (phút)' })
  holdMinutes: number;

  @ApiProperty({ type: PaymentMethodsDto })
  methods: PaymentMethodsDto;
}

/** Phần công khai của thanh toán (`GET /shop`): chỉ phương thức đang nhận, không có thời gian giữ đơn. */
export class PublicPaymentSettingsDto {
  @ApiProperty({ type: PaymentMethodsDto })
  methods: PaymentMethodsDto;
}

/** Một dịch vụ tư vấn tại cửa hàng; lịch hẹn chụp lại tên, thời lượng lúc đặt. */
export class BookingServiceSettingDto {
  @ApiProperty({ example: 'soi_da', description: 'Mã cố định (a-z, 0-9, _), không trùng; lịch hẹn lưu mã này' })
  code: string;

  @ApiProperty({ example: 'Soi da & tư vấn chăm sóc da 1:1' })
  name: string;

  @ApiProperty({
    example: 30,
    minimum: BOOKING_SERVICE_MINUTES_MIN,
    maximum: BOOKING_SERVICE_MINUTES_MAX,
    description: 'Thời lượng (phút), bội của 15',
  })
  minutes: number;

  @ApiProperty({ description: 'Mô tả ngắn trên thẻ chọn dịch vụ; có thể rỗng' })
  description: string;

  @ApiProperty({
    type: [String],
    maxItems: BOOKING_SERVICE_PREPARE_MAX,
    description: 'Dặn khách chuẩn bị trước buổi hẹn',
  })
  prepare: string[];

  @ApiProperty({ description: 'false: tạm ngừng nhận lịch mới (lịch đã đặt vẫn giữ)' })
  active: boolean;
}

export class BookingSettingsDto {
  @ApiProperty({ example: '09:00', description: 'Giờ bắt đầu nhận lịch tư vấn' })
  open: string;

  @ApiProperty({ example: '20:00', description: 'Giờ kết thúc nhận lịch tư vấn' })
  close: string;

  @ApiProperty({ example: 30, enum: SETTINGS_SLOT_MINUTES, description: 'Độ dài một khung giờ (phút)' })
  slotMinutes: number;

  @ApiProperty({
    example: 2,
    description:
      'Số phòng tư vấn nhận lịch cùng lúc; luôn bằng `rooms.length` (giữ để tương thích, không sửa trực tiếp)',
  })
  consultants: number;

  @ApiProperty({
    type: [String],
    example: ['Phòng tư vấn 1', 'Phòng tư vấn 2'],
    minItems: BOOKING_ROOMS_MIN,
    maxItems: BOOKING_ROOMS_MAX,
    description: 'Tên các phòng tư vấn theo thứ tự; ghế (`seat`) i của lịch hẹn là `rooms[i - 1]`',
  })
  rooms: string[];

  @ApiProperty({ example: 120, description: 'Phải đặt trước ít nhất (phút)' })
  leadMinutes: number;

  @ApiProperty({ example: 14, description: 'Đặt trước tối đa (ngày)' })
  maxDaysAhead: number;

  @ApiProperty({ example: 2, description: 'Số lịch còn hiệu lực tối đa của một khách' })
  maxActivePerCustomer: number;

  @ApiProperty({
    type: [BookingServiceSettingDto],
    description: 'Dịch vụ tư vấn; `GET /shop` chỉ trả dịch vụ `active`, trang Cài đặt trả tất cả',
  })
  services: BookingServiceSettingDto[];
}

/** Một hạng thành viên: khách có tổng chi (đơn "Hoàn thành") từ `minSpent` trở lên. */
export class LoyaltyTierDto {
  @ApiProperty({ example: 'Kim cương' })
  name: string;

  @ApiProperty({ example: 15000000, description: 'Tổng chi tối thiểu (đồng)' })
  minSpent: number;
}

/** Hạng thành viên: chỉ trang Cài đặt và dịch vụ backend đọc, không trả ở `GET /shop`. */
export class LoyaltySettingsDto {
  @ApiProperty({
    type: [LoyaltyTierDto],
    description: '`minSpent` giảm dần, tên không trùng; hạng cuối có `minSpent = 0` để khách nào cũng có hạng',
  })
  tiers: LoyaltyTierDto[];
}

/** Ngưỡng tồn kho: chỉ trang Cài đặt và dịch vụ backend đọc, không trả ở `GET /shop`. */
export class InventorySettingsDto {
  @ApiProperty({ example: 10, description: 'Sản phẩm đang bán còn từ 1 tới mức này là "sắp hết hàng"' })
  lowStockThreshold: number;

  @ApiProperty({ example: 10, description: 'Đã bán từ mức này trở lên là "bán chạy"' })
  bestSellerMinSold: number;
}

/** Toàn bộ cài đặt (trang Cài đặt của admin, các dịch vụ backend). */
export class ShopSettingsDto {
  @ApiProperty({ type: ShopInfoDto })
  shop: ShopInfoDto;

  @ApiProperty({ type: ShippingSettingsDto })
  shipping: ShippingSettingsDto;

  @ApiProperty({ type: PaymentSettingsDto })
  payment: PaymentSettingsDto;

  @ApiProperty({ type: BookingSettingsDto })
  booking: BookingSettingsDto;

  @ApiProperty({ type: LoyaltySettingsDto })
  loyalty: LoyaltySettingsDto;

  @ApiProperty({ type: InventorySettingsDto })
  inventory: InventorySettingsDto;

  @ApiProperty({ example: '2026-11-28T08:00:00.000Z' })
  updatedAt: string;

  @ApiPropertyOptional({ nullable: true, example: 'admin@luxberry.vn', description: 'Email admin sửa lần cuối' })
  updatedBy: string | null;
}

/**
 * `GET /shop` (công khai): không có `payment.holdMinutes`, `loyalty`, `inventory`, `updatedAt`, `updatedBy`;
 * `booking.services` chỉ gồm dịch vụ `active`.
 */
export class PublicShopInfoDto {
  @ApiProperty({ type: ShopInfoDto })
  shop: ShopInfoDto;

  @ApiProperty({ type: ShippingSettingsDto })
  shipping: ShippingSettingsDto;

  @ApiProperty({ type: BookingSettingsDto })
  booking: BookingSettingsDto;

  /** Tuỳ chọn trong kiểu chỉ để BFF chưa cập nhật (chưa trả nhóm này) vẫn biên dịch; BFF mới luôn trả. */
  @ApiPropertyOptional({ type: PublicPaymentSettingsDto })
  payment?: PublicPaymentSettingsDto;
}

// ---------- Kiểu sửa (PUT /admin/settings): mỗi nhóm, mỗi trường đều tuỳ chọn ----------
// Trường dạng danh sách (highlights, announcements, innerProvinces, rooms, services, tiers) gửi CẢ danh sách mới, thay toàn bộ.

export class ShopHighlightUpdateDto {
  @ApiProperty({ enum: SHOP_HIGHLIGHT_ICONS })
  @IsIn(SHOP_HIGHLIGHT_ICONS)
  icon: ShopHighlightIcon;

  @ApiProperty({ maxLength: SHOP_HIGHLIGHT_TITLE_MAX })
  @IsString()
  @MinLength(1)
  @MaxLength(SHOP_HIGHLIGHT_TITLE_MAX)
  title: string;

  @ApiPropertyOptional({ maxLength: SHOP_HIGHLIGHT_SUBTITLE_MAX, description: 'Bỏ trống là chuỗi rỗng' })
  @IsOptional()
  @IsString()
  @MaxLength(SHOP_HIGHLIGHT_SUBTITLE_MAX)
  subtitle?: string;
}

export class ShopFeaturedCategoryUpdateDto {
  @ApiProperty({ example: 'cham-soc-da-mat' })
  @IsString()
  @Matches(COLLECTION_SLUG_PATTERN, { message: 'Slug danh mục chỉ gồm chữ thường không dấu, số và dấu -' })
  @MaxLength(160)
  collection: string;

  @ApiProperty({ maxLength: SHOP_FEATURED_LABEL_MAX })
  @IsString()
  @MinLength(1)
  @MaxLength(SHOP_FEATURED_LABEL_MAX)
  label: string;

  @ApiPropertyOptional({ nullable: true, type: String, description: 'http(s)://… hoặc null để dùng icon mặc định' })
  @IsOptional()
  @IsUrl(
    { protocols: ['http', 'https'], require_protocol: true, require_tld: false },
    { message: 'Link icon phải bắt đầu bằng http:// hoặc https://' },
  )
  @MaxLength(SHOP_FEATURED_ICON_URL_MAX)
  icon_url?: string | null;
}

/** Chỉ đổi link được gửi; null hoặc "" để xoá link. */
export class ShopSocialsUpdateDto {
  @ApiPropertyOptional({ nullable: true, type: String, maxLength: SHOP_SOCIAL_URL_MAX })
  @ValidateIf(hasSocialValue)
  @IsUrl({ protocols: ['http', 'https'], require_protocol: true }, { message: SOCIAL_URL_MESSAGE })
  @MaxLength(SHOP_SOCIAL_URL_MAX)
  facebook?: string | null;

  @ApiPropertyOptional({ nullable: true, type: String, maxLength: SHOP_SOCIAL_URL_MAX })
  @ValidateIf(hasSocialValue)
  @IsUrl({ protocols: ['http', 'https'], require_protocol: true }, { message: SOCIAL_URL_MESSAGE })
  @MaxLength(SHOP_SOCIAL_URL_MAX)
  instagram?: string | null;

  @ApiPropertyOptional({ nullable: true, type: String, maxLength: SHOP_SOCIAL_URL_MAX })
  @ValidateIf(hasSocialValue)
  @IsUrl({ protocols: ['http', 'https'], require_protocol: true }, { message: SOCIAL_URL_MESSAGE })
  @MaxLength(SHOP_SOCIAL_URL_MAX)
  tiktok?: string | null;

  @ApiPropertyOptional({ nullable: true, type: String, maxLength: SHOP_SOCIAL_URL_MAX })
  @ValidateIf(hasSocialValue)
  @IsUrl({ protocols: ['http', 'https'], require_protocol: true }, { message: SOCIAL_URL_MESSAGE })
  @MaxLength(SHOP_SOCIAL_URL_MAX)
  youtube?: string | null;

  @ApiPropertyOptional({ nullable: true, type: String, maxLength: SHOP_SOCIAL_URL_MAX })
  @ValidateIf(hasSocialValue)
  @IsUrl({ protocols: ['http', 'https'], require_protocol: true }, { message: SOCIAL_URL_MESSAGE })
  @MaxLength(SHOP_SOCIAL_URL_MAX)
  zalo?: string | null;
}

export class ShopInfoUpdateDto {
  @ApiPropertyOptional({ maxLength: 255 })
  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(255)
  name?: string;

  @ApiPropertyOptional({ maxLength: 500 })
  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(500)
  address?: string;

  @ApiPropertyOptional({ maxLength: 255 })
  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(255)
  hotline?: string;

  @ApiPropertyOptional({ maxLength: 255 })
  @IsOptional()
  @IsEmail({}, { message: 'Email không hợp lệ' })
  @MaxLength(255)
  email?: string;

  @ApiPropertyOptional({ maxLength: 500, description: 'http(s)://…' })
  @IsOptional()
  @IsUrl(
    { protocols: ['http', 'https'], require_protocol: true },
    { message: 'Link bản đồ phải bắt đầu bằng http:// hoặc https://' },
  )
  @MaxLength(500)
  mapsUrl?: string;

  @ApiPropertyOptional({ maxLength: 255 })
  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(255)
  openingHours?: string;

  @ApiPropertyOptional({
    type: [ShopHighlightUpdateDto],
    maxItems: SHOP_HIGHLIGHTS_MAX,
    description: 'Cả danh sách mới; [] để ẩn dải cam kết',
  })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(SHOP_HIGHLIGHTS_MAX)
  @ValidateNested({ each: true })
  @Type(() => ShopHighlightUpdateDto)
  highlights?: ShopHighlightUpdateDto[];

  @ApiPropertyOptional({ type: ShopSocialsUpdateDto })
  @IsOptional()
  @ValidateNested()
  @Type(() => ShopSocialsUpdateDto)
  socials?: ShopSocialsUpdateDto;

  @ApiPropertyOptional({ type: [String], maxItems: SHOP_ANNOUNCEMENTS_MAX, description: 'Cả danh sách mới' })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(SHOP_ANNOUNCEMENTS_MAX)
  @IsString({ each: true })
  @MinLength(1, { each: true })
  @MaxLength(SHOP_ANNOUNCEMENT_MAX_LENGTH, { each: true })
  announcements?: string[];

  @ApiPropertyOptional({
    type: [ShopFeaturedCategoryUpdateDto],
    maxItems: SHOP_FEATURED_CATEGORIES_MAX,
    description: 'Cả danh sách mới, đúng thứ tự hiển thị; [] để trang chủ tự chọn',
  })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(SHOP_FEATURED_CATEGORIES_MAX)
  @ValidateNested({ each: true })
  @Type(() => ShopFeaturedCategoryUpdateDto)
  featuredCategories?: ShopFeaturedCategoryUpdateDto[];
}

/** `min ≤ max` do catalog kiểm trên kết quả sau khi gộp. */
export class DayRangeUpdateDto {
  @ApiPropertyOptional({ minimum: 0, maximum: SHIPPING_DAYS_MAX })
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(SHIPPING_DAYS_MAX)
  min?: number;

  @ApiPropertyOptional({ minimum: 0, maximum: SHIPPING_DAYS_MAX })
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(SHIPPING_DAYS_MAX)
  max?: number;
}

export class ShippingSettingsUpdateDto {
  @ApiPropertyOptional({ minimum: 0, maximum: SETTINGS_MONEY_MAX })
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(SETTINGS_MONEY_MAX)
  innerHcmFee?: number;

  @ApiPropertyOptional({ minimum: 0, maximum: SETTINGS_MONEY_MAX })
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(SETTINGS_MONEY_MAX)
  nationwideFee?: number;

  @ApiPropertyOptional({ minimum: 0, maximum: SETTINGS_MONEY_MAX })
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(SETTINGS_MONEY_MAX)
  freeShippingThreshold?: number;

  @ApiPropertyOptional({ type: [String], maxItems: SHIPPING_INNER_PROVINCES_MAX, description: 'Cả danh sách mới' })
  @IsOptional()
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(SHIPPING_INNER_PROVINCES_MAX)
  @IsString({ each: true })
  @MinLength(1, { each: true })
  @MaxLength(SHIPPING_PROVINCE_MAX_LENGTH, { each: true })
  innerProvinces?: string[];

  @ApiPropertyOptional({ type: DayRangeUpdateDto })
  @IsOptional()
  @ValidateNested()
  @Type(() => DayRangeUpdateDto)
  innerDays?: DayRangeUpdateDto;

  @ApiPropertyOptional({ type: DayRangeUpdateDto })
  @IsOptional()
  @ValidateNested()
  @Type(() => DayRangeUpdateDto)
  nationwideDays?: DayRangeUpdateDto;
}

/** Ít nhất một phương thức bật: catalog kiểm trên kết quả sau khi gộp. */
export class PaymentMethodsUpdateDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  cod?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  sepay?: boolean;
}

export class PaymentSettingsUpdateDto {
  @ApiPropertyOptional({ minimum: 5, maximum: 1440 })
  @IsOptional()
  @IsInt()
  @Min(5)
  @Max(1440)
  holdMinutes?: number;

  @ApiPropertyOptional({ type: PaymentMethodsUpdateDto })
  @IsOptional()
  @ValidateNested()
  @Type(() => PaymentMethodsUpdateDto)
  methods?: PaymentMethodsUpdateDto;
}

export class BookingServiceUpdateDto {
  @ApiProperty({ example: 'soi_da', pattern: BOOKING_SERVICE_CODE_PATTERN.source })
  @Matches(BOOKING_SERVICE_CODE_PATTERN, { message: 'Mã dịch vụ chỉ gồm a-z, 0-9, dấu _ (2 – 40 ký tự)' })
  code: string;

  @ApiProperty({ maxLength: BOOKING_SERVICE_NAME_MAX })
  @IsString()
  @MinLength(1)
  @MaxLength(BOOKING_SERVICE_NAME_MAX)
  name: string;

  @ApiProperty({ minimum: BOOKING_SERVICE_MINUTES_MIN, maximum: BOOKING_SERVICE_MINUTES_MAX })
  @IsInt()
  @Min(BOOKING_SERVICE_MINUTES_MIN)
  @Max(BOOKING_SERVICE_MINUTES_MAX)
  @IsDivisibleBy(BOOKING_SERVICE_MINUTES_STEP, { message: 'Thời lượng phải là bội của 15 phút' })
  minutes: number;

  @ApiPropertyOptional({ maxLength: BOOKING_SERVICE_DESCRIPTION_MAX, description: 'Bỏ trống là chuỗi rỗng' })
  @IsOptional()
  @IsString()
  @MaxLength(BOOKING_SERVICE_DESCRIPTION_MAX)
  description?: string;

  @ApiPropertyOptional({ type: [String], maxItems: BOOKING_SERVICE_PREPARE_MAX, description: 'Bỏ trống là []' })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(BOOKING_SERVICE_PREPARE_MAX)
  @IsString({ each: true })
  @MinLength(1, { each: true })
  @MaxLength(BOOKING_SERVICE_PREPARE_LENGTH_MAX, { each: true })
  prepare?: string[];

  @ApiPropertyOptional({ default: true, description: 'Bỏ trống là true' })
  @IsOptional()
  @IsBoolean()
  active?: boolean;
}

export class BookingSettingsUpdateDto {
  @ApiPropertyOptional({ example: '09:00' })
  @IsOptional()
  @Matches(SETTINGS_TIME_PATTERN, { message: TIME_MESSAGE })
  open?: string;

  @ApiPropertyOptional({ example: '20:00' })
  @IsOptional()
  @Matches(SETTINGS_TIME_PATTERN, { message: TIME_MESSAGE })
  close?: string;

  @ApiPropertyOptional({ enum: SETTINGS_SLOT_MINUTES })
  @IsOptional()
  @IsIn(SETTINGS_SLOT_MINUTES)
  slotMinutes?: number;

  /** Giữ trong kiểu để trang Cài đặt cũ gửi kèm vẫn qua; catalog bỏ qua, số phòng tính từ `rooms`. */
  @ApiPropertyOptional({ deprecated: true, description: 'Bỏ qua: catalog tính từ `rooms.length`' })
  @IsOptional()
  consultants?: number;

  @ApiPropertyOptional({
    type: [String],
    minItems: BOOKING_ROOMS_MIN,
    maxItems: BOOKING_ROOMS_MAX,
    description: 'Cả danh sách phòng mới theo thứ tự hiển thị; tên không trùng, tối đa 60 ký tự',
  })
  @IsOptional()
  @IsArray()
  @ArrayMinSize(BOOKING_ROOMS_MIN)
  @ArrayMaxSize(BOOKING_ROOMS_MAX)
  @IsString({ each: true })
  @MinLength(1, { each: true })
  @MaxLength(BOOKING_ROOM_NAME_MAX, { each: true })
  @ArrayUnique((room: string) => (typeof room === 'string' ? room.trim().toLowerCase() : room), {
    message: 'Tên phòng tư vấn bị trùng',
  })
  rooms?: string[];

  @ApiPropertyOptional({ minimum: 0, maximum: 2880 })
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(2880)
  leadMinutes?: number;

  @ApiPropertyOptional({ minimum: 1, maximum: 90 })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(90)
  maxDaysAhead?: number;

  @ApiPropertyOptional({ minimum: 1, maximum: 10 })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(10)
  maxActivePerCustomer?: number;

  @ApiPropertyOptional({
    type: [BookingServiceUpdateDto],
    minItems: BOOKING_SERVICES_MIN,
    maxItems: BOOKING_SERVICES_MAX,
    description: 'Cả danh sách mới; mã không trùng',
  })
  @IsOptional()
  @IsArray()
  @ArrayMinSize(BOOKING_SERVICES_MIN)
  @ArrayMaxSize(BOOKING_SERVICES_MAX)
  @ArrayUnique((service: BookingServiceUpdateDto) => service?.code, { message: 'Mã dịch vụ bị trùng' })
  @ValidateNested({ each: true })
  @Type(() => BookingServiceUpdateDto)
  services?: BookingServiceUpdateDto[];
}

export class LoyaltyTierUpdateDto {
  @ApiProperty({ maxLength: LOYALTY_TIER_NAME_MAX })
  @IsString()
  @MinLength(1)
  @MaxLength(LOYALTY_TIER_NAME_MAX)
  name: string;

  @ApiProperty({ minimum: 0, maximum: LOYALTY_MIN_SPENT_MAX })
  @IsInt()
  @Min(0)
  @Max(LOYALTY_MIN_SPENT_MAX)
  minSpent: number;
}

/** Thứ tự giảm dần và hạng cuối từ 0 đồng do catalog kiểm. */
export class LoyaltySettingsUpdateDto {
  @ApiPropertyOptional({ type: [LoyaltyTierUpdateDto], description: 'Cả danh sách mới, minSpent giảm dần' })
  @IsOptional()
  @IsArray()
  @ArrayMinSize(LOYALTY_TIERS_MIN)
  @ArrayMaxSize(LOYALTY_TIERS_MAX)
  @ArrayUnique((tier: LoyaltyTierUpdateDto) => tier?.name, { message: 'Tên hạng bị trùng' })
  @ValidateNested({ each: true })
  @Type(() => LoyaltyTierUpdateDto)
  tiers?: LoyaltyTierUpdateDto[];
}

export class InventorySettingsUpdateDto {
  @ApiPropertyOptional({ minimum: 0, maximum: INVENTORY_LOW_STOCK_MAX })
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(INVENTORY_LOW_STOCK_MAX)
  lowStockThreshold?: number;

  @ApiPropertyOptional({ minimum: 1, maximum: INVENTORY_BEST_SELLER_MAX })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(INVENTORY_BEST_SELLER_MAX)
  bestSellerMinSold?: number;
}

/** Thân `PUT /admin/settings`: chỉ gửi nhóm/trường cần đổi. `websiteUrl` không sửa được. */
export class ShopSettingsUpdateDto {
  @ApiPropertyOptional({ type: ShopInfoUpdateDto })
  @IsOptional()
  @ValidateNested()
  @Type(() => ShopInfoUpdateDto)
  shop?: ShopInfoUpdateDto;

  @ApiPropertyOptional({ type: ShippingSettingsUpdateDto })
  @IsOptional()
  @ValidateNested()
  @Type(() => ShippingSettingsUpdateDto)
  shipping?: ShippingSettingsUpdateDto;

  @ApiPropertyOptional({ type: PaymentSettingsUpdateDto })
  @IsOptional()
  @ValidateNested()
  @Type(() => PaymentSettingsUpdateDto)
  payment?: PaymentSettingsUpdateDto;

  @ApiPropertyOptional({ type: BookingSettingsUpdateDto })
  @IsOptional()
  @ValidateNested()
  @Type(() => BookingSettingsUpdateDto)
  booking?: BookingSettingsUpdateDto;

  @ApiPropertyOptional({ type: LoyaltySettingsUpdateDto })
  @IsOptional()
  @ValidateNested()
  @Type(() => LoyaltySettingsUpdateDto)
  loyalty?: LoyaltySettingsUpdateDto;

  @ApiPropertyOptional({ type: InventorySettingsUpdateDto })
  @IsOptional()
  @ValidateNested()
  @Type(() => InventorySettingsUpdateDto)
  inventory?: InventorySettingsUpdateDto;
}
