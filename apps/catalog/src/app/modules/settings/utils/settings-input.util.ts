import { isEmail, isURL } from 'class-validator';
import {
  SETTINGS_MONEY_MAX,
  SETTINGS_SLOT_MINUTES,
  SETTINGS_TIME_PATTERN,
  ShopSettingsDto,
} from '@common/interfaces/gateway/settings/settings.dto';

/**
 * Phần cài đặt lưu trong bảng shop_settings: như ShopSettingsDto nhưng không có `websiteUrl` (lấy từ FRONTEND_URL
 * mỗi lần đọc) và không có `updatedAt`, `updatedBy`.
 */
export interface SettingsValues {
  shop: Omit<ShopSettingsDto['shop'], 'websiteUrl'>;
  shipping: ShopSettingsDto['shipping'];
  payment: ShopSettingsDto['payment'];
  booking: ShopSettingsDto['booking'];
}

const MAX_TEXT_LENGTH = 255;
const MAX_LONG_TEXT_LENGTH = 500;

/** Link Google Maps tìm theo tên và địa chỉ cửa hàng (nút "Chỉ đường", bản đồ nhúng). */
export const buildMapsUrl = (name: string, address: string): string =>
  `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${name}, ${address}`)}`;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
const cleanLine = (value: string) => value.normalize('NFC').replace(/\s+/g, ' ').trim();

type TextRule = { maxLength: number; check?: (value: string) => string | null };
type NumberRule = { min: number; max: number; allowed?: readonly number[] };

const SHOP_RULES: Record<keyof SettingsValues['shop'], TextRule> = {
  name: { maxLength: MAX_TEXT_LENGTH },
  address: { maxLength: MAX_LONG_TEXT_LENGTH },
  hotline: { maxLength: MAX_TEXT_LENGTH },
  email: { maxLength: MAX_TEXT_LENGTH, check: (value) => (isEmail(value) ? null : 'email không hợp lệ') },
  mapsUrl: {
    maxLength: MAX_LONG_TEXT_LENGTH,
    check: (value) =>
      isURL(value, { protocols: ['http', 'https'], require_protocol: true })
        ? null
        : 'link bản đồ phải bắt đầu bằng http:// hoặc https://',
  },
  openingHours: { maxLength: MAX_TEXT_LENGTH },
};

const SHIPPING_RULES: Record<keyof SettingsValues['shipping'], NumberRule> = {
  innerHcmFee: { min: 0, max: SETTINGS_MONEY_MAX },
  nationwideFee: { min: 0, max: SETTINGS_MONEY_MAX },
  freeShippingThreshold: { min: 0, max: SETTINGS_MONEY_MAX },
};

const PAYMENT_RULES: Record<keyof SettingsValues['payment'], NumberRule> = {
  holdMinutes: { min: 5, max: 1440 },
};

const BOOKING_NUMBER_RULES: Record<Exclude<keyof SettingsValues['booking'], 'open' | 'close'>, NumberRule> = {
  slotMinutes: { min: 15, max: 60, allowed: SETTINGS_SLOT_MINUTES },
  consultants: { min: 1, max: 20 },
  leadMinutes: { min: 0, max: 2880 },
  maxDaysAhead: { min: 1, max: 90 },
  maxActivePerCustomer: { min: 1, max: 10 },
};

/** Lỗi của một giá trị số; null là hợp lệ. */
const numberError = (raw: unknown, rule: NumberRule): string | null => {
  if (typeof raw !== 'number' || !Number.isInteger(raw)) return 'phải là số nguyên';
  if (rule.allowed) return rule.allowed.includes(raw) ? null : `chỉ nhận ${rule.allowed.join(', ')}`;
  return raw < rule.min || raw > rule.max ? `phải từ ${rule.min} đến ${rule.max}` : null;
};

/**
 * Payload sửa cài đặt (PUT /admin/settings) gộp vào cài đặt đang có -> cài đặt mới và danh sách lỗi dạng
 * "<nhóm>.<trường>: <lý do>". Hàm thuần: không đọc database, không đọc biến môi trường.
 * - Chỉ đổi nhóm, trường được gửi; trường lạ (kể cả `websiteUrl`) bị bỏ qua.
 * - Kiểm tra theo Hợp đồng dùng chung; `open < close` xét trên kết quả sau khi gộp, nên gửi một trong hai cũng bị chặn.
 * - Đổi tên hoặc địa chỉ mà không gửi `mapsUrl`, và link đang lưu là link tự sinh từ tên + địa chỉ cũ, thì sinh lại
 *   link theo tên + địa chỉ mới. Link admin tự nhập thì giữ nguyên.
 */
export const normalizeSettingsInput = (
  current: SettingsValues,
  payload: unknown,
): { value: SettingsValues; errors: string[] } => {
  const value: SettingsValues = {
    shop: { ...current.shop },
    shipping: { ...current.shipping },
    payment: { ...current.payment },
    booking: { ...current.booking },
  };
  const errors: string[] = [];
  if (!isRecord(payload)) return { value, errors: ['payload: phải là một đối tượng JSON'] };

  /** Nhóm được gửi -> đối tượng; không gửi -> null; sai kiểu -> ghi lỗi, trả null. */
  const group = (name: keyof SettingsValues): Record<string, unknown> | null => {
    const raw = payload[name];
    if (raw === undefined || raw === null) return null;
    if (!isRecord(raw)) {
      errors.push(`${name}: phải là một đối tượng JSON`);
      return null;
    }
    return raw;
  };

  const shop = group('shop');
  if (shop) {
    for (const [field, rule] of Object.entries(SHOP_RULES) as [keyof SettingsValues['shop'], TextRule][]) {
      const raw = shop[field];
      if (raw === undefined) continue;
      const text = typeof raw === 'string' ? cleanLine(raw) : null;
      if (text === null) errors.push(`shop.${field}: phải là chuỗi`);
      else if (!text) errors.push(`shop.${field}: không được để trống`);
      else if (text.length > rule.maxLength) errors.push(`shop.${field}: tối đa ${rule.maxLength} ký tự`);
      else {
        const reason = rule.check?.(text) ?? null;
        if (reason) errors.push(`shop.${field}: ${reason}`);
        else value.shop[field] = text;
      }
    }

    const identityChanged = value.shop.name !== current.shop.name || value.shop.address !== current.shop.address;
    const autoLink = current.shop.mapsUrl === buildMapsUrl(current.shop.name, current.shop.address);
    if (shop['mapsUrl'] === undefined && identityChanged && autoLink) {
      value.shop.mapsUrl = buildMapsUrl(value.shop.name, value.shop.address);
    }
  }

  const numbers = <T extends keyof SettingsValues>(name: T, rules: Record<string, NumberRule>) => {
    const raw = group(name);
    if (!raw) return;
    const target = value[name] as unknown as Record<string, number>;
    for (const [field, rule] of Object.entries(rules)) {
      if (raw[field] === undefined) continue;
      const reason = numberError(raw[field], rule);
      if (reason) errors.push(`${name}.${field}: ${reason}`);
      else target[field] = raw[field] as number;
    }
  };
  numbers('shipping', SHIPPING_RULES);
  numbers('payment', PAYMENT_RULES);

  const booking = group('booking');
  if (booking) {
    let timesValid = true;
    for (const field of ['open', 'close'] as const) {
      const raw = booking[field];
      if (raw === undefined) continue;
      if (typeof raw !== 'string' || !SETTINGS_TIME_PATTERN.test(raw.trim())) {
        errors.push(`booking.${field}: giờ phải có dạng HH:mm (ví dụ 09:00)`);
        timesValid = false;
      } else value.booking[field] = raw.trim();
    }
    // HH:mm cùng độ dài nên so chuỗi đúng bằng so giờ.
    if (timesValid && value.booking.open >= value.booking.close) {
      errors.push('booking.close: giờ kết thúc phải sau giờ bắt đầu');
    }
    numbers('booking', BOOKING_NUMBER_RULES);
  }

  return { value, errors };
};
