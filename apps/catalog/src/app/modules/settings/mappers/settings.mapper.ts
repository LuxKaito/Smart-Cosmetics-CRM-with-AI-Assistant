import {
  BOOKING_ROOMS_MAX,
  BOOKING_ROOMS_MIN,
  SHOP_SOCIAL_KEYS,
  ShopSettingsDto,
  ShopSocialsDto,
} from '@common/interfaces/gateway/settings/settings.dto';
import { SHOP_SETTINGS_ID, ShopSettings } from '../entities/shop-settings.entity';
import { DEFAULT_SETTINGS, defaultRoomNames } from '../utils/settings-defaults';
import { SettingsValues } from '../utils/settings-input.util';

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/**
 * Cột thêm sau (null ở dòng đã có từ trước) -> giá trị đang lưu, hoặc bản sao của giá trị khởi tạo. Luôn sao chép để
 * bên gọi sửa kết quả cũng không làm hỏng DEFAULT_SETTINGS hay dòng đang giữ trong cache.
 */
const listOr = <T>(stored: T[] | null | undefined, fallback: T[]): T[] =>
  structuredClone(Array.isArray(stored) ? stored : fallback);
const recordOr = <T extends object>(stored: T | null | undefined, fallback: T): T =>
  structuredClone(isRecord(stored) ? { ...fallback, ...stored } : fallback);
const numberOr = (stored: number | null | undefined, fallback: number): number =>
  typeof stored === 'number' && Number.isFinite(stored) ? stored : fallback;

/**
 * Phòng tư vấn: danh sách đang lưu nếu hợp lệ. Dòng cũ (cột `booking_rooms` còn null) chỉ có số ghế `consultants = n`: sinh
 * "Phòng tư vấn 1…n" để sức chứa giữ nguyên như trước; `n` sai thì dùng danh sách khởi tạo.
 */
const roomsOf = (stored: string[] | null | undefined, consultants: number | null | undefined): string[] => {
  const valid =
    Array.isArray(stored) &&
    stored.length >= BOOKING_ROOMS_MIN &&
    stored.length <= BOOKING_ROOMS_MAX &&
    stored.every((room) => typeof room === 'string' && room.trim() !== '');
  if (valid) return [...stored];
  const count =
    typeof consultants === 'number' &&
    Number.isInteger(consultants) &&
    consultants >= BOOKING_ROOMS_MIN &&
    consultants <= BOOKING_ROOMS_MAX
      ? consultants
      : DEFAULT_SETTINGS.booking.rooms.length;
  return defaultRoomNames(count);
};

/** Link mạng xã hội: đủ năm khoá, khoá thiếu hoặc rỗng là null. */
const socialsOf = (stored: Partial<ShopSocialsDto> | null | undefined): ShopSocialsDto => {
  const source = isRecord(stored) ? stored : DEFAULT_SETTINGS.shop.socials;
  return Object.fromEntries(
    SHOP_SOCIAL_KEYS.map((key) => {
      const url = source[key];
      return [key, typeof url === 'string' && url.trim() ? url : null];
    }),
  ) as unknown as ShopSocialsDto;
};

/**
 * Dòng shop_settings -> cài đặt theo nhóm (chưa có websiteUrl). Cột mới còn null thì lấy giá trị khởi tạo.
 * `booking.consultants` luôn là số phòng tư vấn (`rooms.length`), không đọc thẳng từ cột.
 */
export const toSettingsValues = (row: ShopSettings): SettingsValues => {
  const rooms = roomsOf(row.bookingRooms, row.bookingConsultants);
  return {
    shop: {
      name: row.shopName,
      address: row.shopAddress,
      hotline: row.shopHotline,
      email: row.shopEmail,
      mapsUrl: row.shopMapsUrl,
      openingHours: row.shopOpeningHours,
      highlights: listOr(row.shopHighlights, DEFAULT_SETTINGS.shop.highlights),
      socials: socialsOf(row.shopSocials),
      announcements: listOr(row.shopAnnouncements, DEFAULT_SETTINGS.shop.announcements),
      featuredCategories: listOr(row.shopFeaturedCategories, DEFAULT_SETTINGS.shop.featuredCategories),
    },
    shipping: {
      innerHcmFee: row.shippingInnerHcmFee,
      nationwideFee: row.shippingNationwideFee,
      freeShippingThreshold: row.shippingFreeThreshold,
      innerProvinces: listOr(row.shippingInnerProvinces, DEFAULT_SETTINGS.shipping.innerProvinces),
      innerDays: recordOr(row.shippingInnerDays, DEFAULT_SETTINGS.shipping.innerDays),
      nationwideDays: recordOr(row.shippingNationwideDays, DEFAULT_SETTINGS.shipping.nationwideDays),
    },
    payment: {
      holdMinutes: row.paymentHoldMinutes,
      methods: recordOr(row.paymentMethods, DEFAULT_SETTINGS.payment.methods),
    },
    booking: {
      open: row.bookingOpen,
      close: row.bookingClose,
      slotMinutes: row.bookingSlotMinutes,
      consultants: rooms.length,
      rooms,
      leadMinutes: row.bookingLeadMinutes,
      maxDaysAhead: row.bookingMaxDaysAhead,
      maxActivePerCustomer: row.bookingMaxActivePerCustomer,
      services: listOr(row.bookingServices, DEFAULT_SETTINGS.booking.services),
    },
    loyalty: { tiers: listOr(row.loyaltyTiers, DEFAULT_SETTINGS.loyalty.tiers) },
    inventory: {
      lowStockThreshold: numberOr(row.inventoryLowStockThreshold, DEFAULT_SETTINGS.inventory.lowStockThreshold),
      bestSellerMinSold: numberOr(row.inventoryBestSellerMinSold, DEFAULT_SETTINGS.inventory.bestSellerMinSold),
    },
  };
};

/** Cài đặt theo nhóm -> các cột của dòng shop_settings (không gồm updated_by, updated_at). */
export const toSettingsColumns = (value: SettingsValues): Omit<ShopSettings, 'updatedBy' | 'updatedAt'> => ({
  id: SHOP_SETTINGS_ID,
  shopName: value.shop.name,
  shopAddress: value.shop.address,
  shopHotline: value.shop.hotline,
  shopEmail: value.shop.email,
  shopMapsUrl: value.shop.mapsUrl,
  shopOpeningHours: value.shop.openingHours,
  shopHighlights: value.shop.highlights,
  shopSocials: value.shop.socials,
  shopAnnouncements: value.shop.announcements,
  shopFeaturedCategories: value.shop.featuredCategories,
  shippingInnerHcmFee: value.shipping.innerHcmFee,
  shippingNationwideFee: value.shipping.nationwideFee,
  shippingFreeThreshold: value.shipping.freeShippingThreshold,
  shippingInnerProvinces: value.shipping.innerProvinces,
  shippingInnerDays: value.shipping.innerDays,
  shippingNationwideDays: value.shipping.nationwideDays,
  paymentHoldMinutes: value.payment.holdMinutes,
  paymentMethods: value.payment.methods,
  bookingOpen: value.booking.open,
  bookingClose: value.booking.close,
  bookingSlotMinutes: value.booking.slotMinutes,
  // Cột cũ vẫn NOT NULL và còn bên đọc cũ: luôn ghi bằng số phòng.
  bookingConsultants: value.booking.rooms.length,
  bookingRooms: value.booking.rooms,
  bookingLeadMinutes: value.booking.leadMinutes,
  bookingMaxDaysAhead: value.booking.maxDaysAhead,
  bookingMaxActivePerCustomer: value.booking.maxActivePerCustomer,
  bookingServices: value.booking.services,
  loyaltyTiers: value.loyalty.tiers,
  inventoryLowStockThreshold: value.inventory.lowStockThreshold,
  inventoryBestSellerMinSold: value.inventory.bestSellerMinSold,
});

/** @param websiteUrl địa chỉ frontend (FRONTEND_URL), không lưu trong bảng */
export const toShopSettingsResponse = (row: ShopSettings, websiteUrl: string): ShopSettingsDto => {
  const value = toSettingsValues(row);
  return {
    shop: { ...value.shop, websiteUrl },
    shipping: value.shipping,
    payment: value.payment,
    booking: value.booking,
    loyalty: value.loyalty,
    inventory: value.inventory,
    updatedAt: row.updatedAt.toISOString(),
    updatedBy: row.updatedBy ?? null,
  };
};
