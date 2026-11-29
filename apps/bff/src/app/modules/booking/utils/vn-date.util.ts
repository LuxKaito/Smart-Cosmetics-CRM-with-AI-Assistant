import { HttpStatus } from '@nestjs/common';
import { BOOKING_DATE_PATTERN } from '@common/interfaces/gateway/booking/booking.dto';
import { BffBusinessError } from '../../order/client/business-error';

/** Cửa hàng ở Việt Nam, không có giờ mùa hè: giờ địa phương luôn là UTC+7. */
export const VN_OFFSET_MS = 7 * 60 * 60 * 1000;

/** Hôm nay theo giờ Việt Nam, dạng YYYY-MM-DD. Không dùng ngày UTC: trước 7 giờ sáng ngày UTC vẫn là hôm qua. */
export const vietnamToday = (now: Date = new Date()): string =>
  new Date(now.getTime() + VN_OFFSET_MS).toISOString().slice(0, 10);

/** Ngày YYYY-MM-DD có thật trên lịch không (chặn 2026-02-30, 2026-13-01). */
export const isRealDate = (value: string): boolean => {
  if (!BOOKING_DATE_PATTERN.test(value)) return false;
  const [year, month, day] = value.split('-').map(Number);
  const parsed = new Date(Date.UTC(year, month - 1, day));
  return parsed.getUTCFullYear() === year && parsed.getUTCMonth() === month - 1 && parsed.getUTCDate() === day;
};

/** Ngày nhân viên xem: ngày được chọn, hoặc hôm nay. Ngày sai lịch là lỗi đầu vào (400). */
export const resolveAppointmentDate = (date: string | undefined, now: Date = new Date()): string => {
  if (date === undefined || date === '') return vietnamToday(now);
  if (!isRealDate(date))
    throw new BffBusinessError('VALIDATION_ERROR', HttpStatus.BAD_REQUEST, [
      'date phải là ngày có thật, dạng YYYY-MM-DD',
    ]);
  return date;
};

const DAY_MS = 24 * 60 * 60 * 1000;
const dayNumber = (date: string): number => Date.parse(`${date}T00:00:00.000Z`) / DAY_MS;

/**
 * Khoảng ngày nhân viên xem (`GET /staff/appointments`), tính cả hai đầu, giờ Việt Nam:
 * - có `from` / `to`: dùng hai ngày đó; chỉ gửi một trong hai thì khoảng là đúng ngày đó;
 * - không có cả hai: `date` (cách gọi cũ, một ngày), bỏ trống nốt thì hôm nay.
 * Ngày sai lịch, `to` trước `from`, dài hơn `maxDays` ngày: VALIDATION_ERROR 400.
 */
export const resolveAppointmentRange = (
  query: { from?: string; to?: string; date?: string },
  maxDays: number,
  now: Date = new Date(),
): { from: string; to: string } => {
  const from = query.from || query.to;
  const to = query.to || query.from;
  if (!from) {
    const day = resolveAppointmentDate(query.date, now);
    return { from: day, to: day };
  }
  const invalid = (message: string) => new BffBusinessError('VALIDATION_ERROR', HttpStatus.BAD_REQUEST, [message]);
  if (!isRealDate(from)) throw invalid('from phải là ngày có thật, dạng YYYY-MM-DD');
  if (!isRealDate(to)) throw invalid('to phải là ngày có thật, dạng YYYY-MM-DD');
  const days = dayNumber(to) - dayNumber(from) + 1;
  if (days < 1) throw invalid('to không được trước from');
  if (days > maxDays) throw invalid(`Chỉ xem được tối đa ${maxDays} ngày một lần (from → to, tính cả hai đầu)`);
  return { from, to };
};
