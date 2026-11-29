import { HttpStatus } from '@nestjs/common';
import { RpcException } from '@nestjs/microservices';
import { ErrorCode } from '@common/constants/enum/error-code.enum';
import { BookingServiceDto } from '@common/interfaces/gateway/booking/booking.dto';
import { BookingServiceSettingDto, ShopSettingsDto } from '@common/interfaces/gateway/settings/settings.dto';
import { rpcError } from '@common/utils/rpc.util';
import { minutesOf } from '../../../common/vn-time.util';

/** Nhóm `booking` của cài đặt cửa hàng, đã kiểm và đổi giờ "HH:mm" ra số phút. */
export interface BookingRules {
  /** Giờ mở, đóng nhận lịch: số phút tính từ 00:00 giờ Việt Nam. */
  openMinutes: number;
  closeMinutes: number;
  slotMinutes: number;
  /** Số phòng tư vấn nhận lịch cùng lúc = số ghế (1…consultants). */
  consultants: number;
  /** Tên phòng theo ghế: ghế i là `rooms[i - 1]`; có thể ngắn hơn `consultants` (xem roomNameOf). */
  rooms: string[];
  leadMinutes: number;
  maxDaysAhead: number;
  maxActivePerCustomer: number;
  /** Mọi dịch vụ hợp lệ (kể cả đang tạm ngừng); chỉ dịch vụ `active` nhận lịch mới. */
  services: BookingServiceSettingDto[];
}

const isInt = (value: unknown, min: number): value is number =>
  typeof value === 'number' && Number.isInteger(value) && value >= min;

const isService = (value: unknown): value is BookingServiceSettingDto => {
  const service = value as Partial<BookingServiceSettingDto> | null;
  return (
    !!service &&
    typeof service.code === 'string' &&
    typeof service.name === 'string' &&
    isInt(service.minutes, 1) &&
    typeof service.active === 'boolean'
  );
};

/**
 * Tên phòng của các ghế: `booking.rooms` của catalog. Catalog chưa cập nhật (chưa trả `rooms`) thì sinh "Phòng tư vấn
 * 1…n" từ `consultants`, đúng như catalog mới làm với dòng cài đặt cũ; trả null ở đây sẽ làm mọi thao tác đặt lịch 503.
 */
const roomsOf = (rooms: unknown, consultants: number): string[] =>
  Array.isArray(rooms) && rooms.length > 0 && rooms.every((room) => typeof room === 'string' && room.trim() !== '')
    ? rooms.map((room: string) => room.trim())
    : Array.from({ length: consultants }, (_, index) => `Phòng tư vấn ${index + 1}`);

/** Tên phòng của ghế `seat`; ghế vượt số phòng hiện có (admin vừa bớt phòng) hiện "Phòng {ghế}". */
export const roomNameOf = (seat: number, rooms: readonly string[] | null | undefined): string =>
  rooms?.[seat - 1] ?? `Phòng ${seat}`;

/**
 * Quy tắc đặt lịch từ cài đặt cửa hàng; null khi thiếu hoặc sai một con số (khi đó coi như chưa đọc được cài đặt, không
 * đoán). Dịch vụ sai dạng bị bỏ qua từng mục; `description`, `prepare` thiếu thì là rỗng. Số ghế là `consultants`
 * (catalog luôn trả bằng số phòng).
 */
export const bookingRulesOf = (settings: ShopSettingsDto | null | undefined): BookingRules | null => {
  const booking = settings?.booking;
  if (!booking) return null;
  const openMinutes = minutesOf(booking.open);
  const closeMinutes = minutesOf(booking.close);
  if (openMinutes === null || closeMinutes === null || openMinutes >= closeMinutes) return null;
  if (
    !isInt(booking.slotMinutes, 1) ||
    !isInt(booking.consultants, 1) ||
    !isInt(booking.leadMinutes, 0) ||
    !isInt(booking.maxDaysAhead, 0) ||
    !isInt(booking.maxActivePerCustomer, 1) ||
    !Array.isArray(booking.services)
  ) {
    return null;
  }
  return {
    openMinutes,
    closeMinutes,
    slotMinutes: booking.slotMinutes,
    consultants: booking.consultants,
    rooms: roomsOf(booking.rooms, booking.consultants),
    leadMinutes: booking.leadMinutes,
    maxDaysAhead: booking.maxDaysAhead,
    maxActivePerCustomer: booking.maxActivePerCustomer,
    services: booking.services.filter(isService).map((service) => ({
      ...service,
      description: typeof service.description === 'string' ? service.description : '',
      prepare: Array.isArray(service.prepare) ? service.prepare.filter((line) => typeof line === 'string') : [],
    })),
  };
};

/** Phần công khai của một dịch vụ (`BOOKING.SERVICES`, `BOOKING.SLOTS`). */
export const serviceDtoOf = (service: BookingServiceSettingDto): BookingServiceDto => ({
  code: service.code,
  name: service.name,
  minutes: service.minutes,
  description: service.description,
  prepare: [...service.prepare],
});

/** Dịch vụ đang nhận lịch, theo thứ tự admin xếp. */
export const activeServices = (rules: BookingRules): BookingServiceDto[] =>
  rules.services.filter((service) => service.active).map(serviceDtoOf);

/** Dịch vụ `active` theo mã; null khi không có hoặc đã tạm ngừng. */
export const findActiveService = (rules: BookingRules, code: string): BookingServiceSettingDto | null =>
  rules.services.find((service) => service.active && service.code === (code ?? '').trim()) ?? null;

/**
 * Lý do cụ thể của một lỗi nghiệp vụ, đặt trong `details.reason` (máy đọc; BFF, chatbot chọn câu trả lời). Tên lấy theo
 * mã lỗi của code Python để dễ đối chiếu: PAST, TOO_SOON, TOO_FAR, OUTSIDE_HOURS, SLOT_TAKEN, OVERLAP_SELF, TOO_MANY,
 * NOT_ACTIVE, TOO_LATE, TOO_EARLY. SEAT_TAKEN (không có ở Python): nhân viên đặt hộ vào đúng một ghế mà ghế đó đã có lịch.
 */
export type BookingProblem =
  | 'PAST'
  | 'TOO_SOON'
  | 'TOO_FAR'
  | 'OUTSIDE_HOURS'
  | 'SLOT_TAKEN'
  | 'SEAT_TAKEN'
  | 'OVERLAP_SELF'
  | 'TOO_MANY'
  | 'NOT_ACTIVE'
  | 'TOO_LATE'
  | 'TOO_EARLY';

/** Mã lỗi trong BOOKING_ERRORS và HTTP status của từng lý do. */
const PROBLEMS: Record<BookingProblem, { code: ErrorCode; status: HttpStatus }> = {
  // Quá sát giờ hoặc đã qua: 422.
  PAST: { code: 'BOOKING_TOO_LATE', status: HttpStatus.UNPROCESSABLE_ENTITY },
  TOO_SOON: { code: 'BOOKING_TOO_LATE', status: HttpStatus.UNPROCESSABLE_ENTITY },
  TOO_LATE: { code: 'BOOKING_TOO_LATE', status: HttpStatus.UNPROCESSABLE_ENTITY },
  // Ngoài phạm vi nhận lịch (quá xa, ngoài giờ, lệch khung): khung giờ "không còn nhận lịch", 422.
  TOO_FAR: { code: 'SLOT_UNAVAILABLE', status: HttpStatus.UNPROCESSABLE_ENTITY },
  OUTSIDE_HOURS: { code: 'SLOT_UNAVAILABLE', status: HttpStatus.UNPROCESSABLE_ENTITY },
  // Hết chỗ, hoặc khách đã có lịch khác chồng giờ: xung đột, 409.
  SLOT_TAKEN: { code: 'SLOT_UNAVAILABLE', status: HttpStatus.CONFLICT },
  SEAT_TAKEN: { code: 'SLOT_UNAVAILABLE', status: HttpStatus.CONFLICT },
  OVERLAP_SELF: { code: 'SLOT_UNAVAILABLE', status: HttpStatus.CONFLICT },
  // Vượt số lịch tối đa: 422.
  TOO_MANY: { code: 'BOOKING_LIMIT_REACHED', status: HttpStatus.UNPROCESSABLE_ENTITY },
  // Sai trạng thái (đã huỷ, đã chốt) hoặc chốt kết quả khi chưa tới giờ hẹn: 409.
  NOT_ACTIVE: { code: 'INVALID_APPOINTMENT_STATUS', status: HttpStatus.CONFLICT },
  TOO_EARLY: { code: 'INVALID_APPOINTMENT_STATUS', status: HttpStatus.CONFLICT },
};

/** Lỗi nghiệp vụ của booking: mã trong BOOKING_ERRORS, `details = { reason, ...extra }`. */
export const bookingError = (problem: BookingProblem, extra: Record<string, unknown> = {}): RpcException => {
  const { code, status } = PROBLEMS[problem];
  return rpcError(code, status, { reason: problem, ...extra });
};
