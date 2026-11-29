import { HttpStatus } from '@nestjs/common';
import { ERROR_CODE } from '@common/constants/enum/error-code.enum';
import { STAFF_APPOINTMENT_RANGE_MAX_DAYS, StaffScheduleDto } from '@common/interfaces/gateway/booking/booking.dto';
import { BookingStaffListTcpRequest } from '@common/interfaces/tcp/booking';
import { rpcError } from '@common/utils/rpc.util';
import { daysBetween, isValidDate, timeOfMinutes, VN_TIME_ZONE } from '../../../common/vn-time.util';
import { BookingRules } from './booking-rules.util';

/** Khoảng ngày nhân viên xem: `[from, to]`, tính cả hai đầu, giờ Việt Nam. */
export interface StaffRange {
  from: string;
  to: string;
}

const invalid = (field: string, extra: Record<string, unknown> = {}) =>
  rpcError(ERROR_CODE.VALIDATION_ERROR, HttpStatus.BAD_REQUEST, { field, ...extra });

/**
 * Khoảng ngày của `booking.staff.list`. BFF luôn gửi đủ `from`, `to`; chỉ có một trong hai thì khoảng là đúng ngày đó;
 * không có cả hai thì dùng `date` (bên gọi cũ, một ngày). Ngày không có thật, `to` trước `from`, hoặc dài hơn
 * STAFF_APPOINTMENT_RANGE_MAX_DAYS ngày (tính cả hai đầu): VALIDATION_ERROR 400.
 */
export const staffRangeOf = (request: BookingStaffListTcpRequest | null | undefined): StaffRange => {
  const clean = (value: string | undefined) => (value ?? '').trim() || null;
  const from = clean(request?.from) ?? clean(request?.to) ?? clean(request?.date) ?? '';
  const to = clean(request?.to) ?? clean(request?.from) ?? clean(request?.date) ?? '';
  if (!isValidDate(from)) throw invalid('from');
  if (!isValidDate(to)) throw invalid('to');
  const days = daysBetween(from, to) + 1;
  if (days < 1) throw invalid('to', { reason: 'BEFORE_FROM' });
  if (days > STAFF_APPOINTMENT_RANGE_MAX_DAYS) {
    throw invalid('to', { reason: 'RANGE_TOO_LONG', maxDays: STAFF_APPOINTMENT_RANGE_MAX_DAYS });
  }
  return { from, to };
};

/** Lưới lịch trả cho frontend: lấy nguyên từ Cài đặt, frontend không viết cứng giờ mở / đóng, khung, số phòng. */
export const scheduleOf = (rules: BookingRules): StaffScheduleDto => ({
  open: timeOfMinutes(rules.openMinutes),
  close: timeOfMinutes(rules.closeMinutes),
  slotMinutes: rules.slotMinutes,
  consultants: rules.consultants,
  rooms: [...rules.rooms],
  timezone: VN_TIME_ZONE,
});
