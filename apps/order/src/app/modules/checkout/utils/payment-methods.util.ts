import { CHECKOUT_PAYMENT_METHODS, PAYMENT_METHOD } from '@common/constants/enum/order.enum';
import { ShopSettingsDto } from '@common/interfaces/gateway/settings/settings.dto';

export type CheckoutPaymentMethod = (typeof CHECKOUT_PAYMENT_METHODS)[number];

/** Công tắc của từng phương thức trong `payment.methods` của cài đặt cửa hàng. */
const SWITCH_OF: Record<CheckoutPaymentMethod, keyof ShopSettingsDto['payment']['methods']> = {
  [PAYMENT_METHOD.COD]: 'cod',
  [PAYMENT_METHOD.SEPAY]: 'sepay',
};

/**
 * Phương thức thanh toán đang nhận, theo thứ tự hiển thị của CHECKOUT_PAYMENT_METHODS. Admin bật / tắt ở trang Cài đặt
 * (catalog luôn giữ ít nhất một cái bật); chỉ giá trị `true` mới tính là bật.
 */
export const enabledPaymentMethods = (methods: ShopSettingsDto['payment']['methods']): CheckoutPaymentMethod[] =>
  CHECKOUT_PAYMENT_METHODS.filter((method) => methods?.[SWITCH_OF[method]] === true);
