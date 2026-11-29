import { isEmail, isURL } from 'class-validator';
import {
  BOOKING_ROOM_NAME_MAX,
  BOOKING_ROOMS_MAX,
  BOOKING_ROOMS_MIN,
  BOOKING_SERVICE_CODE_PATTERN,
  BOOKING_SERVICE_DESCRIPTION_MAX,
  BOOKING_SERVICE_MINUTES_MAX,
  BOOKING_SERVICE_MINUTES_MIN,
  BOOKING_SERVICE_MINUTES_STEP,
  BOOKING_SERVICE_NAME_MAX,
  BOOKING_SERVICE_PREPARE_LENGTH_MAX,
  BOOKING_SERVICE_PREPARE_MAX,
  BOOKING_SERVICES_MAX,
  BOOKING_SERVICES_MIN,
  BookingServiceSettingDto,
  DayRangeDto,
  INVENTORY_BEST_SELLER_MAX,
  INVENTORY_LOW_STOCK_MAX,
  LOYALTY_MIN_SPENT_MAX,
  LOYALTY_TIER_NAME_MAX,
  LOYALTY_TIERS_MAX,
  LOYALTY_TIERS_MIN,
  LoyaltyTierDto,
  SETTINGS_MONEY_MAX,
  SETTINGS_SLOT_MINUTES,
  SETTINGS_TIME_PATTERN,
  SHIPPING_DAYS_MAX,
  SHIPPING_INNER_PROVINCES_MAX,
  SHIPPING_PROVINCE_MAX_LENGTH,
  SHOP_ANNOUNCEMENT_MAX_LENGTH,
  SHOP_ANNOUNCEMENTS_MAX,
  SHOP_HIGHLIGHT_ICONS,
  COLLECTION_SLUG_PATTERN,
  SHOP_FEATURED_CATEGORIES_MAX,
  SHOP_FEATURED_ICON_URL_MAX,
  SHOP_FEATURED_LABEL_MAX,
  ShopFeaturedCategoryDto,
  SHOP_HIGHLIGHT_SUBTITLE_MAX,
  SHOP_HIGHLIGHT_TITLE_MAX,
  SHOP_HIGHLIGHTS_MAX,
  SHOP_SOCIAL_KEYS,
  SHOP_SOCIAL_URL_MAX,
  ShopHighlightDto,
  ShopHighlightIcon,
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
  loyalty: ShopSettingsDto['loyalty'];
  inventory: ShopSettingsDto['inventory'];
}

const MAX_TEXT_LENGTH = 255;
const MAX_LONG_TEXT_LENGTH = 500;

/** Link Google Maps tìm theo tên và địa chỉ cửa hàng (nút "Chỉ đường", bản đồ nhúng). */
export const buildMapsUrl = (name: string, address: string): string =>
  `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${name}, ${address}`)}`;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
const cleanLine = (value: string) => value.normalize('NFC').replace(/\s+/g, ' ').trim();
const isHttpUrl = (value: string) => isURL(value, { protocols: ['http', 'https'], require_protocol: true });

type ShopTextField = 'name' | 'address' | 'hotline' | 'email' | 'mapsUrl' | 'openingHours';
type TextRule = { maxLength: number; check?: (value: string) => string | null };
type NumberRule = { min: number; max: number; allowed?: readonly number[]; step?: number };

const SHOP_RULES: Record<ShopTextField, TextRule> = {
  name: { maxLength: MAX_TEXT_LENGTH },
  address: { maxLength: MAX_LONG_TEXT_LENGTH },
  hotline: { maxLength: MAX_TEXT_LENGTH },
  email: { maxLength: MAX_TEXT_LENGTH, check: (value) => (isEmail(value) ? null : 'email không hợp lệ') },
  mapsUrl: {
    maxLength: MAX_LONG_TEXT_LENGTH,
    check: (value) => (isHttpUrl(value) ? null : 'link bản đồ phải bắt đầu bằng http:// hoặc https://'),
  },
  openingHours: { maxLength: MAX_TEXT_LENGTH },
};

const SHIPPING_FEE_RULES: Record<'innerHcmFee' | 'nationwideFee' | 'freeShippingThreshold', NumberRule> = {
  innerHcmFee: { min: 0, max: SETTINGS_MONEY_MAX },
  nationwideFee: { min: 0, max: SETTINGS_MONEY_MAX },
  freeShippingThreshold: { min: 0, max: SETTINGS_MONEY_MAX },
};

const PAYMENT_RULES: Record<'holdMinutes', NumberRule> = {
  holdMinutes: { min: 5, max: 1440 },
};

/** `consultants` không có ở đây: số phòng tư vấn tính từ `rooms`, giá trị admin gửi bị bỏ qua. */
const BOOKING_NUMBER_RULES: Record<
  'slotMinutes' | 'leadMinutes' | 'maxDaysAhead' | 'maxActivePerCustomer',
  NumberRule
> = {
  slotMinutes: { min: 15, max: 60, allowed: SETTINGS_SLOT_MINUTES },
  leadMinutes: { min: 0, max: 2880 },
  maxDaysAhead: { min: 1, max: 90 },
  maxActivePerCustomer: { min: 1, max: 10 },
};

const INVENTORY_RULES: Record<keyof SettingsValues['inventory'], NumberRule> = {
  lowStockThreshold: { min: 0, max: INVENTORY_LOW_STOCK_MAX },
  bestSellerMinSold: { min: 1, max: INVENTORY_BEST_SELLER_MAX },
};

const DAY_RULE: NumberRule = { min: 0, max: SHIPPING_DAYS_MAX };
const SERVICE_MINUTES_RULE: NumberRule = {
  min: BOOKING_SERVICE_MINUTES_MIN,
  max: BOOKING_SERVICE_MINUTES_MAX,
  step: BOOKING_SERVICE_MINUTES_STEP,
};
const MIN_SPENT_RULE: NumberRule = { min: 0, max: LOYALTY_MIN_SPENT_MAX };

/** Lỗi của một giá trị số; null là hợp lệ. */
const numberError = (raw: unknown, rule: NumberRule): string | null => {
  if (typeof raw !== 'number' || !Number.isInteger(raw)) return 'phải là số nguyên';
  if (rule.allowed) return rule.allowed.includes(raw) ? null : `chỉ nhận ${rule.allowed.join(', ')}`;
  if (raw < rule.min || raw > rule.max) return `phải từ ${rule.min} đến ${rule.max}`;
  return rule.step && raw % rule.step !== 0 ? `phải là bội của ${rule.step}` : null;
};

/** Chuỗi một dòng bắt buộc: lỗi hoặc chuỗi đã chuẩn hoá. `allowEmpty`: nhận chuỗi rỗng (thiếu, null cũng là rỗng). */
const textValue = (
  raw: unknown,
  maxLength: number,
  allowEmpty = false,
): { text: string; error: null } | { text: null; error: string } => {
  if ((raw === undefined || raw === null) && allowEmpty) return { text: '', error: null };
  if (typeof raw !== 'string') return { text: null, error: 'phải là chuỗi' };
  const text = cleanLine(raw);
  if (!text && !allowEmpty) return { text: null, error: 'không được để trống' };
  if (text.length > maxLength) return { text: null, error: `tối đa ${maxLength} ký tự` };
  return { text, error: null };
};

/** HH:mm -> số phút từ 0 giờ. */
const minutesOfDay = (time: string) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3, 5));

/**
 * Payload sửa cài đặt (PUT /admin/settings) gộp vào cài đặt đang có -> cài đặt mới và danh sách lỗi dạng
 * "<nhóm>.<trường>: <lý do>" (phần tử của danh sách: "<nhóm>.<trường>[i].<trường con>: <lý do>"). Hàm thuần: không đọc
 * database, không đọc biến môi trường, không sửa `current`.
 * - Chỉ đổi nhóm, trường được gửi; trường lạ (kể cả `websiteUrl`) bị bỏ qua. `booking.consultants` cũng bị bỏ qua: luôn
 *   bằng số phần tử của `booking.rooms`.
 * - Trường dạng danh sách (highlights, announcements, featuredCategories, innerProvinces, rooms, services, tiers) thay cả
 *   danh sách; một phần tử
 *   sai thì giữ nguyên danh sách cũ. `socials`, `innerDays`, `nationwideDays`, `methods` gộp theo từng khoá.
 * - Kiểm tra theo Hợp đồng dùng chung. Luật giữa nhiều trường xét trên kết quả sau khi gộp, nên gửi một nửa cũng bị
 *   chặn: `open < close`, `min ≤ max` của số ngày giao, ít nhất một phương thức thanh toán, dịch vụ không dài hơn khung
 *   giờ nhận lịch.
 * - Đổi tên hoặc địa chỉ mà không gửi `mapsUrl`, và link đang lưu là link tự sinh từ tên + địa chỉ cũ, thì sinh lại
 *   link theo tên + địa chỉ mới. Link admin tự nhập thì giữ nguyên.
 */
export const normalizeSettingsInput = (
  current: SettingsValues,
  payload: unknown,
): { value: SettingsValues; errors: string[] } => {
  const value: SettingsValues = structuredClone(current);
  const errors: string[] = [];
  if (!isRecord(payload)) return { value, errors: ['payload: phải là một đối tượng JSON'] };

  /** Nhóm (hoặc đối tượng con) được gửi -> đối tượng; không gửi -> null; sai kiểu -> ghi lỗi, trả null. */
  const record = (raw: unknown, path: string): Record<string, unknown> | null => {
    if (raw === undefined || raw === null) return null;
    if (!isRecord(raw)) {
      errors.push(`${path}: phải là một đối tượng JSON`);
      return null;
    }
    return raw;
  };
  const group = (name: keyof SettingsValues) => record(payload[name], name);

  /** Danh sách được gửi -> mảng; không gửi -> null; sai kiểu hoặc sai số phần tử -> ghi lỗi, trả null. */
  const list = (raw: unknown, path: string, min: number, max: number): unknown[] | null => {
    if (raw === undefined) return null;
    if (!Array.isArray(raw)) {
      errors.push(`${path}: phải là một danh sách`);
      return null;
    }
    if (raw.length < min || raw.length > max) {
      errors.push(`${path}: ${min > 0 ? `từ ${min} đến ${max}` : `tối đa ${max}`} mục`);
      return null;
    }
    return raw;
  };

  /** Danh sách chuỗi một dòng; null khi không gửi hoặc có lỗi (lỗi đã ghi). */
  const textList = (raw: unknown, path: string, min: number, max: number, maxLength: number): string[] | null => {
    const items = list(raw, path, min, max);
    if (!items) return null;
    const before = errors.length;
    const texts = items.map((item, index) => {
      const { text, error } = textValue(item, maxLength);
      if (error) errors.push(`${path}[${index}]: ${error}`);
      return text ?? '';
    });
    return errors.length === before ? texts : null;
  };

  /** Gán các trường số theo luật vào `target`; trường sai không ghi đè giá trị đang có. */
  const numbers = (raw: Record<string, unknown>, target: object, path: string, rules: Record<string, NumberRule>) => {
    for (const [field, rule] of Object.entries(rules)) {
      if (raw[field] === undefined) continue;
      const reason = numberError(raw[field], rule);
      if (reason) errors.push(`${path}.${field}: ${reason}`);
      else (target as Record<string, number>)[field] = raw[field] as number;
    }
  };

  // ---------- shop ----------
  const shop = group('shop');
  if (shop) {
    for (const [field, rule] of Object.entries(SHOP_RULES) as [ShopTextField, TextRule][]) {
      if (shop[field] === undefined) continue;
      const { text, error } = textValue(shop[field], rule.maxLength);
      const reason = error ?? rule.check?.(text as string) ?? null;
      if (reason) errors.push(`shop.${field}: ${reason}`);
      else value.shop[field] = text as string;
    }

    const identityChanged = value.shop.name !== current.shop.name || value.shop.address !== current.shop.address;
    const autoLink = current.shop.mapsUrl === buildMapsUrl(current.shop.name, current.shop.address);
    if (shop['mapsUrl'] === undefined && identityChanged && autoLink) {
      value.shop.mapsUrl = buildMapsUrl(value.shop.name, value.shop.address);
    }

    const highlights = list(shop['highlights'], 'shop.highlights', 0, SHOP_HIGHLIGHTS_MAX);
    if (highlights) {
      const before = errors.length;
      const parsed = highlights.map((item, index): ShopHighlightDto => {
        const path = `shop.highlights[${index}]`;
        const raw = record(item, path) ?? {};
        if (!(SHOP_HIGHLIGHT_ICONS as readonly unknown[]).includes(raw['icon'])) {
          errors.push(`${path}.icon: chỉ nhận ${SHOP_HIGHLIGHT_ICONS.join(', ')}`);
        }
        const title = textValue(raw['title'], SHOP_HIGHLIGHT_TITLE_MAX);
        if (title.error) errors.push(`${path}.title: ${title.error}`);
        const subtitle = textValue(raw['subtitle'], SHOP_HIGHLIGHT_SUBTITLE_MAX, true);
        if (subtitle.error) errors.push(`${path}.subtitle: ${subtitle.error}`);
        return { icon: raw['icon'] as ShopHighlightIcon, title: title.text ?? '', subtitle: subtitle.text ?? '' };
      });
      if (errors.length === before) value.shop.highlights = parsed;
    }

    const featured = list(shop['featuredCategories'], 'shop.featuredCategories', 0, SHOP_FEATURED_CATEGORIES_MAX);
    if (featured) {
      const before = errors.length;
      const seen = new Set<string>();
      const parsed = featured.map((item, index): ShopFeaturedCategoryDto => {
        const path = `shop.featuredCategories[${index}]`;
        const raw = record(item, path) ?? {};
        const collection = typeof raw['collection'] === 'string' ? raw['collection'].trim() : '';
        if (!COLLECTION_SLUG_PATTERN.test(collection) || collection.length > 160) {
          errors.push(`${path}.collection: slug danh mục không hợp lệ`);
        } else if (seen.has(collection)) {
          errors.push(`${path}.collection: danh mục bị lặp`);
        }
        seen.add(collection);
        const label = textValue(raw['label'], SHOP_FEATURED_LABEL_MAX);
        if (label.error) errors.push(`${path}.label: ${label.error}`);
        const icon = raw['icon_url'];
        let iconUrl: string | null = null;
        if (icon !== undefined && icon !== null && icon !== '') {
          const url = typeof icon === 'string' ? icon.trim() : '';
          if (!/^https?:\/\//i.test(url) || url.length > SHOP_FEATURED_ICON_URL_MAX) {
            errors.push(`${path}.icon_url: phải là link http(s) tối đa ${SHOP_FEATURED_ICON_URL_MAX} ký tự`);
          } else {
            iconUrl = url;
          }
        }
        return { collection, label: label.text ?? '', icon_url: iconUrl };
      });
      if (errors.length === before) value.shop.featuredCategories = parsed;
    }

    const socials = record(shop['socials'], 'shop.socials');
    if (socials) {
      for (const key of SHOP_SOCIAL_KEYS) {
        const raw = socials[key];
        if (raw === undefined) continue;
        if (raw === null || (typeof raw === 'string' && !raw.trim())) {
          value.shop.socials[key] = null;
          continue;
        }
        const url = typeof raw === 'string' ? raw.trim() : null;
        if (url === null) errors.push(`shop.socials.${key}: phải là chuỗi`);
        else if (url.length > SHOP_SOCIAL_URL_MAX)
          errors.push(`shop.socials.${key}: tối đa ${SHOP_SOCIAL_URL_MAX} ký tự`);
        else if (!isHttpUrl(url)) errors.push(`shop.socials.${key}: link phải bắt đầu bằng http:// hoặc https://`);
        else value.shop.socials[key] = url;
      }
    }

    const announcements = textList(
      shop['announcements'],
      'shop.announcements',
      0,
      SHOP_ANNOUNCEMENTS_MAX,
      SHOP_ANNOUNCEMENT_MAX_LENGTH,
    );
    if (announcements) value.shop.announcements = announcements;
  }

  // ---------- shipping ----------
  const shipping = group('shipping');
  if (shipping) {
    numbers(shipping, value.shipping, 'shipping', SHIPPING_FEE_RULES);

    const provinces = textList(
      shipping['innerProvinces'],
      'shipping.innerProvinces',
      1,
      SHIPPING_INNER_PROVINCES_MAX,
      SHIPPING_PROVINCE_MAX_LENGTH,
    );
    if (provinces) value.shipping.innerProvinces = [...new Set(provinces)];

    for (const field of ['innerDays', 'nationwideDays'] as const) {
      const raw = record(shipping[field], `shipping.${field}`);
      if (!raw) continue;
      const before = errors.length;
      const next: DayRangeDto = { ...value.shipping[field] };
      numbers(raw, next, `shipping.${field}`, { min: DAY_RULE, max: DAY_RULE });
      if (errors.length > before) continue;
      if (next.min > next.max) errors.push(`shipping.${field}: số ngày ít nhất không được lớn hơn số ngày nhiều nhất`);
      else value.shipping[field] = next;
    }
  }

  // ---------- payment ----------
  const payment = group('payment');
  if (payment) {
    numbers(payment, value.payment, 'payment', PAYMENT_RULES);

    const methods = record(payment['methods'], 'payment.methods');
    if (methods) {
      const before = errors.length;
      const next = { ...value.payment.methods };
      for (const key of ['cod', 'sepay'] as const) {
        if (methods[key] === undefined) continue;
        if (typeof methods[key] !== 'boolean') errors.push(`payment.methods.${key}: phải là true hoặc false`);
        else next[key] = methods[key] as boolean;
      }
      if (errors.length === before) {
        if (!next.cod && !next.sepay) errors.push('payment.methods: phải bật ít nhất một phương thức thanh toán');
        else value.payment.methods = next;
      }
    }
  }

  // ---------- booking ----------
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
      timesValid = false;
    }
    numbers(booking, value.booking, 'booking', BOOKING_NUMBER_RULES);

    // Phòng tư vấn: cả danh sách mới, tên không trùng (không phân biệt hoa thường). `consultants` gửi kèm bị bỏ qua.
    const rooms = textList(
      booking['rooms'],
      'booking.rooms',
      BOOKING_ROOMS_MIN,
      BOOKING_ROOMS_MAX,
      BOOKING_ROOM_NAME_MAX,
    );
    if (rooms) {
      const seen = new Set<string>();
      const duplicate = rooms.findIndex((room) => {
        const key = room.toLowerCase();
        if (seen.has(key)) return true;
        seen.add(key);
        return false;
      });
      if (duplicate >= 0) errors.push(`booking.rooms[${duplicate}]: tên phòng tư vấn bị trùng`);
      else value.booking.rooms = rooms;
    }
    value.booking.consultants = value.booking.rooms.length;

    const services = list(booking['services'], 'booking.services', BOOKING_SERVICES_MIN, BOOKING_SERVICES_MAX);
    if (services) {
      const before = errors.length;
      const codes = new Set<string>();
      const parsed = services.map((item, index): BookingServiceSettingDto => {
        const path = `booking.services[${index}]`;
        const raw = record(item, path) ?? {};
        const code = typeof raw['code'] === 'string' ? raw['code'].trim() : '';
        if (!BOOKING_SERVICE_CODE_PATTERN.test(code)) {
          errors.push(`${path}.code: chỉ gồm a-z, 0-9, dấu _ (2 – 40 ký tự)`);
        } else if (codes.has(code)) errors.push(`${path}.code: mã dịch vụ bị trùng`);
        codes.add(code);

        const name = textValue(raw['name'], BOOKING_SERVICE_NAME_MAX);
        if (name.error) errors.push(`${path}.name: ${name.error}`);
        const minutesError = numberError(raw['minutes'], SERVICE_MINUTES_RULE);
        if (minutesError) errors.push(`${path}.minutes: ${minutesError}`);
        const description = textValue(raw['description'], BOOKING_SERVICE_DESCRIPTION_MAX, true);
        if (description.error) errors.push(`${path}.description: ${description.error}`);
        const prepare =
          raw['prepare'] === undefined || raw['prepare'] === null
            ? []
            : textList(
                raw['prepare'],
                `${path}.prepare`,
                0,
                BOOKING_SERVICE_PREPARE_MAX,
                BOOKING_SERVICE_PREPARE_LENGTH_MAX,
              );
        const active = raw['active'] === undefined || raw['active'] === null ? true : raw['active'];
        if (typeof active !== 'boolean') errors.push(`${path}.active: phải là true hoặc false`);

        return {
          code,
          name: name.text ?? '',
          minutes: raw['minutes'] as number,
          description: description.text ?? '',
          prepare: prepare ?? [],
          active: active === true,
        };
      });
      if (errors.length === before) value.booking.services = parsed;
    }

    // Dịch vụ dài hơn khung giờ nhận lịch thì không bao giờ có giờ trống: chặn ngay khi lưu.
    if (timesValid) {
      const window = minutesOfDay(value.booking.close) - minutesOfDay(value.booking.open);
      value.booking.services.forEach((service, index) => {
        if (service.minutes > window) {
          errors.push(`booking.services[${index}].minutes: dài hơn khung giờ nhận lịch (${window} phút)`);
        }
      });
    }
  }

  // ---------- loyalty ----------
  const loyalty = group('loyalty');
  if (loyalty) {
    const tiers = list(loyalty['tiers'], 'loyalty.tiers', LOYALTY_TIERS_MIN, LOYALTY_TIERS_MAX);
    if (tiers) {
      const before = errors.length;
      const names = new Set<string>();
      const parsed = tiers.map((item, index): LoyaltyTierDto => {
        const path = `loyalty.tiers[${index}]`;
        const raw = record(item, path) ?? {};
        const name = textValue(raw['name'], LOYALTY_TIER_NAME_MAX);
        if (name.error) errors.push(`${path}.name: ${name.error}`);
        else if (names.has(name.text.toLowerCase())) errors.push(`${path}.name: tên hạng bị trùng`);
        else names.add(name.text.toLowerCase());
        const spentError = numberError(raw['minSpent'], MIN_SPENT_RULE);
        if (spentError) errors.push(`${path}.minSpent: ${spentError}`);
        return { name: name.text ?? '', minSpent: raw['minSpent'] as number };
      });
      if (errors.length === before) {
        const unordered = parsed.findIndex((tier, index) => index > 0 && tier.minSpent >= parsed[index - 1].minSpent);
        if (unordered > 0) {
          errors.push(`loyalty.tiers[${unordered}].minSpent: các hạng phải sắp theo mức chi giảm dần, không trùng mức`);
        } else if (parsed[parsed.length - 1].minSpent !== 0) {
          errors.push(
            `loyalty.tiers[${parsed.length - 1}].minSpent: hạng cuối phải từ 0 đồng để khách nào cũng có hạng`,
          );
        } else value.loyalty.tiers = parsed;
      }
    }
  }

  // ---------- inventory ----------
  const inventory = group('inventory');
  if (inventory) numbers(inventory, value.inventory, 'inventory', INVENTORY_RULES);

  return { value, errors };
};
