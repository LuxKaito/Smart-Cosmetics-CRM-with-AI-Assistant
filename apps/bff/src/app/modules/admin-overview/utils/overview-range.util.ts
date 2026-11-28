import { OverviewPreset, OverviewRangeDto } from '@common/interfaces/gateway/statistics/statistics.dto';

const VN_OFFSET_MS = 7 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;
const MAX_RANGE_DAYS = 366;

/** Ngày theo giờ Việt Nam (UTC+7, không đổi giờ mùa) của một thời điểm, dạng yyyy-mm-dd. */
const vnDateOf = (instant: Date): string => new Date(instant.getTime() + VN_OFFSET_MS).toISOString().slice(0, 10);

const addDays = (date: string, days: number): string =>
  new Date(Date.parse(`${date}T00:00:00.000Z`) + days * DAY_MS).toISOString().slice(0, 10);

/** yyyy-mm-dd giữ nguyên; chuỗi ISO đầy đủ thì lấy ngày theo giờ Việt Nam; sai thì null. */
const toVnDate = (value: string | undefined): string | null => {
  if (!value) return null;
  const trimmed = value.trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) return Number.isNaN(Date.parse(`${trimmed}T00:00:00Z`)) ? null : trimmed;
  const parsed = new Date(trimmed);
  return Number.isNaN(parsed.getTime()) ? null : vnDateOf(parsed);
};

/**
 * Quy đổi preset của trang tổng quan ra khoảng ngày theo giờ Việt Nam (backend cũ dùng giờ của máy chủ).
 * 7d: hôm nay và 6 ngày trước; 30d: hôm nay và 29 ngày trước; month: từ ngày 1 của tháng; custom: dateFrom..dateTo.
 * @returns null khi custom thiếu ngày, sai ngày, ngược chiều, hoặc dài quá một năm
 */
export const resolveOverviewRange = (
  query: { preset?: OverviewPreset; dateFrom?: string; dateTo?: string },
  now: Date = new Date(),
): OverviewRangeDto | null => {
  const preset = query.preset ?? '7d';
  const today = vnDateOf(now);

  switch (preset) {
    case '7d':
      return { preset, dateFrom: addDays(today, -6), dateTo: today };
    case '30d':
      return { preset, dateFrom: addDays(today, -29), dateTo: today };
    case 'month':
      return { preset, dateFrom: `${today.slice(0, 8)}01`, dateTo: today };
    case 'custom': {
      const from = toVnDate(query.dateFrom);
      const to = toVnDate(query.dateTo);
      if (!from || !to || from > to || addDays(from, MAX_RANGE_DAYS) < to) return null;
      return { preset, dateFrom: from, dateTo: to };
    }
    default:
      return null;
  }
};

/** Mốc ISO 00:00 giờ Việt Nam của ngày đầu và 23:59:59.999 của ngày cuối (user-access nhận ngày dạng ISO). */
export const toIsoBounds = (range: OverviewRangeDto): { dateFrom: string; dateTo: string } => ({
  dateFrom: new Date(`${range.dateFrom}T00:00:00.000+07:00`).toISOString(),
  dateTo: new Date(`${range.dateTo}T23:59:59.999+07:00`).toISOString(),
});
