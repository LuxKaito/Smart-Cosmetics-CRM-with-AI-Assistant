/**
 * Cửa hàng làm việc theo giờ Việt Nam (UTC+7, không đổi giờ mùa). Mọi mốc "ngày", "giờ mở cửa" của lịch hẹn được hiểu
 * theo giờ này, không theo múi giờ của máy chủ (container chạy UTC).
 */
export const VN_TIME_ZONE = 'Asia/Ho_Chi_Minh';
const VN_OFFSET_MS = 7 * 60 * 60 * 1000;
export const MINUTE_MS = 60 * 1000;
export const DAY_MS = 24 * 60 * MINUTE_MS;

const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const TIME_RE = /^([01]\d|2[0-3]):([0-5]\d)$/;

/** Ngày theo giờ Việt Nam của một thời điểm, dạng yyyy-mm-dd. */
export const vnDateOf = (instant: Date): string =>
  new Date(instant.getTime() + VN_OFFSET_MS).toISOString().slice(0, 10);

/** Số phút tính từ 00:00 (giờ Việt Nam) của một thời điểm. */
export const vnMinuteOfDay = (instant: Date): number => {
  const shifted = new Date(instant.getTime() + VN_OFFSET_MS);
  return shifted.getUTCHours() * 60 + shifted.getUTCMinutes();
};

/** Ngày yyyy-mm-dd có thật hay không (2026-02-30 không có thật). */
export const isValidDate = (date: string): boolean => {
  const match = DATE_RE.exec(date ?? '');
  if (!match) return false;
  const parsed = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])));
  return parsed.toISOString().slice(0, 10) === date;
};

/** Cộng số ngày vào một ngày yyyy-mm-dd. */
export const addDays = (date: string, days: number): string =>
  new Date(Date.parse(`${date}T00:00:00.000Z`) + days * DAY_MS).toISOString().slice(0, 10);

/** "HH:mm" → số phút tính từ 00:00; null nếu sai dạng. */
export const minutesOf = (time: string): number | null => {
  const match = TIME_RE.exec(time ?? '');
  return match ? Number(match[1]) * 60 + Number(match[2]) : null;
};

/** Thời điểm ứng với `minutes` phút sau 00:00 giờ Việt Nam của ngày `date`. */
export const vnInstant = (date: string, minutes: number): Date =>
  new Date(Date.parse(`${date}T00:00:00.000+07:00`) + minutes * MINUTE_MS);

const pad = (value: number): string => String(value).padStart(2, '0');

/** ISO 8601 theo giờ Việt Nam, có múi giờ: `2026-12-01T09:00:00+07:00` (hợp đồng của BFF, thư, chatbot). */
export const toVnIso = (instant: Date): string => {
  const shifted = new Date(instant.getTime() + VN_OFFSET_MS);
  return (
    `${shifted.getUTCFullYear()}-${pad(shifted.getUTCMonth() + 1)}-${pad(shifted.getUTCDate())}` +
    `T${pad(shifted.getUTCHours())}:${pad(shifted.getUTCMinutes())}:${pad(shifted.getUTCSeconds())}+07:00`
  );
};

/** Bỏ phần giây và mili giây (giống Python: `replace(second=0, microsecond=0)`). */
export const truncateToMinute = (instant: Date): Date =>
  new Date(Math.floor(instant.getTime() / MINUTE_MS) * MINUTE_MS);

/** Đọc một thời điểm ISO 8601; null nếu không đọc được. */
export const parseInstant = (value: string | null | undefined): Date | null => {
  if (typeof value !== 'string' || !value.trim()) return null;
  const parsed = new Date(value.trim());
  return Number.isNaN(parsed.getTime()) ? null : parsed;
};

/** Số phút tính từ 00:00 → "HH:mm" (ngược với minutesOf). */
export const timeOfMinutes = (minutes: number): string => `${pad(Math.floor(minutes / 60))}:${pad(minutes % 60)}`;

/** Số ngày từ `from` tới `to` (yyyy-mm-dd); âm khi `to` trước `from`. */
export const daysBetween = (from: string, to: string): number =>
  Math.round((Date.parse(`${to}T00:00:00.000Z`) - Date.parse(`${from}T00:00:00.000Z`)) / DAY_MS);
