import { ShopSettingsDto } from '@common/interfaces/gateway/settings/settings.dto';
import { SHOP_SETTINGS_ID, ShopSettings } from '../entities/shop-settings.entity';
import { SettingsValues } from '../utils/settings-input.util';

/** Dòng shop_settings -> cài đặt theo nhóm (chưa có websiteUrl). */
export const toSettingsValues = (row: ShopSettings): SettingsValues => ({
  shop: {
    name: row.shopName,
    address: row.shopAddress,
    hotline: row.shopHotline,
    email: row.shopEmail,
    mapsUrl: row.shopMapsUrl,
    openingHours: row.shopOpeningHours,
  },
  shipping: {
    innerHcmFee: row.shippingInnerHcmFee,
    nationwideFee: row.shippingNationwideFee,
    freeShippingThreshold: row.shippingFreeThreshold,
  },
  payment: { holdMinutes: row.paymentHoldMinutes },
  booking: {
    open: row.bookingOpen,
    close: row.bookingClose,
    slotMinutes: row.bookingSlotMinutes,
    consultants: row.bookingConsultants,
    leadMinutes: row.bookingLeadMinutes,
    maxDaysAhead: row.bookingMaxDaysAhead,
    maxActivePerCustomer: row.bookingMaxActivePerCustomer,
  },
});

/** Cài đặt theo nhóm -> các cột của dòng shop_settings (không gồm updated_by, updated_at). */
export const toSettingsColumns = (value: SettingsValues): Omit<ShopSettings, 'updatedBy' | 'updatedAt'> => ({
  id: SHOP_SETTINGS_ID,
  shopName: value.shop.name,
  shopAddress: value.shop.address,
  shopHotline: value.shop.hotline,
  shopEmail: value.shop.email,
  shopMapsUrl: value.shop.mapsUrl,
  shopOpeningHours: value.shop.openingHours,
  shippingInnerHcmFee: value.shipping.innerHcmFee,
  shippingNationwideFee: value.shipping.nationwideFee,
  shippingFreeThreshold: value.shipping.freeShippingThreshold,
  paymentHoldMinutes: value.payment.holdMinutes,
  bookingOpen: value.booking.open,
  bookingClose: value.booking.close,
  bookingSlotMinutes: value.booking.slotMinutes,
  bookingConsultants: value.booking.consultants,
  bookingLeadMinutes: value.booking.leadMinutes,
  bookingMaxDaysAhead: value.booking.maxDaysAhead,
  bookingMaxActivePerCustomer: value.booking.maxActivePerCustomer,
});

/** @param websiteUrl địa chỉ frontend (FRONTEND_URL), không lưu trong bảng */
export const toShopSettingsResponse = (row: ShopSettings, websiteUrl: string): ShopSettingsDto => {
  const value = toSettingsValues(row);
  return {
    shop: { ...value.shop, websiteUrl },
    shipping: value.shipping,
    payment: value.payment,
    booking: value.booking,
    updatedAt: row.updatedAt.toISOString(),
    updatedBy: row.updatedBy ?? null,
  };
};
