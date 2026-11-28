/**
 * Cửa hàng làm việc theo giờ Việt Nam (UTC+7, không đổi giờ mùa). Mọi mốc "ngày" trong bộ lọc và thống kê
 * được hiểu theo giờ này, không theo múi giờ của máy chủ hay UTC.
 */
export const VN_TIME_ZONE = 'Asia/Ho_Chi_Minh';
const VN_OFFSET_MS = 7 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

/** Ngày theo giờ Việt Nam của một thời điểm, dạng yyyy-mm-dd. */
export const vnDateOf = (instant: Date): string =>
  new Date(instant.getTime() + VN_OFFSET_MS).toISOString().slice(0, 10);

/** Thời điểm 00:00 giờ Việt Nam của một ngày yyyy-mm-dd. */
export const vnStartOfDay = (date: string): Date => new Date(`${date}T00:00:00.000+07:00`);

/** Cộng số ngày vào một ngày yyyy-mm-dd. */
export const addDays = (date: string, days: number): string =>
  new Date(Date.parse(`${date}T00:00:00.000Z`) + days * DAY_MS).toISOString().slice(0, 10);

/**
 * Phần ngày của một tham số dateFrom/dateTo. Nhận `yyyy-mm-dd` hoặc chuỗi ISO đầy đủ (khi đó lấy ngày theo giờ Việt Nam).
 * Trả null nếu không đọc được.
 */
export const toVnDate = (value: string | undefined | null): string | null => {
  if (!value) return null;
  const trimmed = value.trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) return Number.isNaN(Date.parse(`${trimmed}T00:00:00Z`)) ? null : trimmed;
  const parsed = new Date(trimmed);
  return Number.isNaN(parsed.getTime()) ? null : vnDateOf(parsed);
};

export interface InstantRange {
  /** Từ thời điểm này (tính cả). */
  from?: Date;
  /** Trước thời điểm này (không tính). */
  to?: Date;
}

/** Khoảng thời điểm ứng với "từ ngày ... đến hết ngày ..." theo giờ Việt Nam; thiếu đầu nào thì để ngỏ đầu đó. */
export const vnDayRange = (dateFrom?: string | null, dateTo?: string | null): InstantRange => {
  const from = toVnDate(dateFrom);
  const to = toVnDate(dateTo);
  return {
    ...(from ? { from: vnStartOfDay(from) } : {}),
    ...(to ? { to: vnStartOfDay(addDays(to, 1)) } : {}),
  };
};
