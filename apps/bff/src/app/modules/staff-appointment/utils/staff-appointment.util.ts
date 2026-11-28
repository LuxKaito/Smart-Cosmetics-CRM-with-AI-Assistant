import { HttpException, HttpStatus } from '@nestjs/common';
import {
  APPOINTMENT_DATE_PATTERN,
  APPOINTMENT_ID_PATTERN,
  StaffAppointmentDto,
} from '@common/interfaces/gateway/staff-appointment/staff-appointment.dto';
import { BffBusinessError } from '../../order/client/business-error';

/** Cửa hàng ở Việt Nam, không có giờ mùa hè: giờ địa phương luôn là UTC+7. */
const VN_OFFSET_MS = 7 * 60 * 60 * 1000;

/** Hôm nay theo giờ Việt Nam, dạng YYYY-MM-DD. Không dùng ngày UTC: trước 7 giờ sáng ngày UTC vẫn là hôm qua. */
export const vietnamToday = (now: Date = new Date()): string =>
  new Date(now.getTime() + VN_OFFSET_MS).toISOString().slice(0, 10);

/** Ngày YYYY-MM-DD có thật trên lịch không (chặn 2026-02-30, 2026-13-01). */
export const isRealDate = (value: string): boolean => {
  if (!APPOINTMENT_DATE_PATTERN.test(value)) return false;
  const [year, month, day] = value.split('-').map(Number);
  const parsed = new Date(Date.UTC(year, month - 1, day));
  return parsed.getUTCFullYear() === year && parsed.getUTCMonth() === month - 1 && parsed.getUTCDate() === day;
};

/** Ngày sẽ hỏi chatbot: ngày nhân viên chọn, hoặc hôm nay. Ngày sai lịch là lỗi đầu vào (400). */
export const resolveAppointmentDate = (date: string | undefined, now: Date = new Date()): string => {
  if (date === undefined || date === '') return vietnamToday(now);
  if (!isRealDate(date))
    throw new BffBusinessError('VALIDATION_ERROR', HttpStatus.BAD_REQUEST, [
      'date phải là ngày có thật, dạng YYYY-MM-DD',
    ]);
  return date;
};

/** Kiểm mã lịch hẹn trước khi ghép vào URL gọi chatbot, để không gửi đi chuỗi lạ. */
export const assertAppointmentId = (id: string): string => {
  if (!APPOINTMENT_ID_PATTERN.test(id ?? '')) {
    throw new BffBusinessError('VALIDATION_ERROR', HttpStatus.BAD_REQUEST, [
      'Mã lịch hẹn phải có dạng LH-YYYYMMDD-NNN hoặc LB-YYYYMMDD-NNN',
    ]);
  }
  return id;
};

const text = (value: unknown): string => (typeof value === 'string' ? value : '');
const numberOf = (value: unknown): number =>
  typeof value === 'number' && Number.isFinite(value) ? value : Number(value) || 0;

/**
 * Đổi một lịch hẹn của chatbot (snake_case) sang dạng của cửa hàng.
 * @returns null khi bản ghi thiếu mã lịch hẹn (không hiển thị được, cũng không thao tác được)
 */
export const toStaffAppointment = (raw: unknown): StaffAppointmentDto | null => {
  if (!raw || typeof raw !== 'object') return null;
  const item = raw as Record<string, unknown>;
  const id = text(item['appointment_id']);
  if (!id) return null;
  const phone = text(item['customer_phone']);
  return {
    id,
    // Giữ nguyên trạng thái lạ thay vì đoán: đoán thành "confirmed" sẽ hiện nút chốt kết quả cho một lịch không chốt được.
    status: text(item['status']),
    serviceCode: text(item['service_code']),
    service: text(item['service']),
    start: text(item['start']),
    end: text(item['end']),
    dateLabel: text(item['date_label']),
    timeLabel: text(item['time_label']),
    minutes: numberOf(item['minutes']),
    location: text(item['location']),
    note: text(item['note']),
    seat: numberOf(item['seat']),
    customerCode: text(item['customer_id']),
    customerName: text(item['customer_name']),
    customerPhone: phone || null,
  };
};

/** Thông báo dự phòng khi thân lỗi của chatbot không có `message` dạng chuỗi (ví dụ lỗi 422 mặc định của FastAPI). */
const FALLBACK_MESSAGES: Partial<Record<number, string>> = {
  [HttpStatus.NOT_FOUND]: 'Không tìm thấy lịch hẹn.',
  [HttpStatus.CONFLICT]: 'Không đổi được trạng thái của lịch hẹn này.',
  [HttpStatus.UNPROCESSABLE_ENTITY]: 'Dữ liệu lịch hẹn gửi lên không hợp lệ.',
  [HttpStatus.TOO_MANY_REQUESTS]: 'Bạn thao tác quá nhanh, vui lòng thử lại sau ít giây.',
};

/** Các mã lỗi của chatbot được chuyển cho nhân viên kèm nguyên thông báo tiếng Việt của chatbot. */
const PASS_THROUGH_STATUSES = new Set([
  HttpStatus.NOT_FOUND,
  HttpStatus.CONFLICT,
  HttpStatus.UNPROCESSABLE_ENTITY,
  HttpStatus.TOO_MANY_REQUESTS,
]);

const messageOf = (body: unknown): string | null => {
  const message = body && typeof body === 'object' ? (body as { message?: unknown }).message : undefined;
  return typeof message === 'string' && message.trim() ? message.trim() : null;
};

/**
 * Lỗi trả cho nhân viên ứng với một phản hồi lỗi của chatbot.
 * - 404, 409 (INVALID_STATUS, TOO_EARLY), 422, 429: giữ mã HTTP và thông báo tiếng Việt của chatbot. Dùng HttpException
 *   vì ExceptionInterceptor giữ nguyên `message` của nó; lỗi dạng `{ code, statusCode }` sẽ bị thay bằng thông báo chung.
 *   400 của chatbot cũng đi ra 422: interceptor đổi mọi 400 thành thông báo chung "Dữ liệu gửi lên không hợp lệ".
 * - Còn lại (5xx, 401/403 sau khi đã thử token mới, mã lạ): 503. Không trả 401 cho trình duyệt vì frontend sẽ hiểu là
 *   phiên đăng nhập của cửa hàng hết hạn và tự làm mới phiên rồi gửi lại.
 */
export const chatbotErrorToException = (status: number, body: unknown): HttpException | BffBusinessError => {
  const effective = status === HttpStatus.BAD_REQUEST ? HttpStatus.UNPROCESSABLE_ENTITY : status;
  if (PASS_THROUGH_STATUSES.has(effective)) {
    return new HttpException(messageOf(body) ?? FALLBACK_MESSAGES[effective] ?? 'Yêu cầu không thành công.', effective);
  }
  return new BffBusinessError('SERVICE_UNAVAILABLE', HttpStatus.SERVICE_UNAVAILABLE);
};
