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
