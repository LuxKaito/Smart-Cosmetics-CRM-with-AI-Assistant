import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  IsIn,
  IsInt,
  IsISO8601,
  IsNotEmpty,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
  MinLength,
  ValidateIf,
} from 'class-validator';
import { BOOKING_ROOMS_MAX, BOOKING_SERVICE_CODE_PATTERN } from '../settings/settings.dto';

// Hợp đồng HTTP của lịch hẹn tư vấn (dịch vụ booking). Khách: /appointments/*; nhân viên: /staff/appointments/*
// (quyền appointment.manage). Mọi giờ là ISO 8601; ngày tính theo giờ Việt Nam (Asia/Ho_Chi_Minh).

/** Trạng thái lịch hẹn. */
export const BOOKING_APPOINTMENT_STATUSES = ['confirmed', 'cancelled', 'completed', 'no_show'] as const;
export type BookingAppointmentStatus = (typeof BOOKING_APPOINTMENT_STATUSES)[number];

/** Lịch được đặt từ đâu. */
export const APPOINTMENT_SOURCES = ['web', 'chatbot', 'staff'] as const;
export type AppointmentSource = (typeof APPOINTMENT_SOURCES)[number];

/** Ai huỷ lịch. */
export const APPOINTMENT_CANCELLED_BY = ['customer', 'staff'] as const;
export type AppointmentCancelledBy = (typeof APPOINTMENT_CANCELLED_BY)[number];

/** Thao tác của nhân viên trên một lịch `confirmed`. */
export const STAFF_APPOINTMENT_ACTIONS = ['complete', 'no_show', 'cancel', 'reschedule'] as const;
export type StaffAppointmentAction = (typeof STAFF_APPOINTMENT_ACTIONS)[number];

/** Mã lịch hẹn `LH-YYYYMMDD-NNN`; lịch chép từ chatbot giữ mã cũ (`LB-…` hoặc `LH-…`). */
export const BOOKING_APPOINTMENT_CODE_PATTERN = /^(LB|LH)-\d{8}-\d{3}$/;

/** Ngày dạng YYYY-MM-DD; ngày không tồn tại (2026-02-30) do dịch vụ booking chặn khi đọc. */
export const BOOKING_DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const DATE_MESSAGE = 'date phải có dạng YYYY-MM-DD';

export const APPOINTMENT_NOTE_MAX = 500;
export const APPOINTMENT_REASON_MIN = 3;
export const APPOINTMENT_REASON_MAX = 300;

const trim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);
/** Tham số query để trống (`?date=`) coi như không gửi: cách gọi cũ hiểu `?date=` là hôm nay. */
const blankToUndefined = ({ value }: { value: unknown }) =>
  typeof value === 'string' && value.trim() === '' ? undefined : value;
/** startsAt phải có múi giờ (Z hoặc +07:00) để không bị hiểu theo giờ máy chủ. */
const ISO_WITH_ZONE = /(Z|[+-]\d{2}:\d{2})$/;
const STARTS_AT_MESSAGE = 'startsAt phải là thời điểm ISO 8601 có múi giờ (ví dụ 2026-12-01T09:00:00+07:00)';

// ---------- Yêu cầu ----------

/** Tham số của `GET /appointments/slots`. */
export class SlotsQueryDto {
  @ApiProperty({ example: 'soi_da', description: 'Mã dịch vụ (booking.services[].code)' })
  @Matches(BOOKING_SERVICE_CODE_PATTERN, { message: 'service không hợp lệ' })
  service: string;

  @ApiProperty({ example: '2026-12-01', description: 'Ngày theo giờ Việt Nam' })
  @Matches(BOOKING_DATE_PATTERN, { message: DATE_MESSAGE })
  date: string;
}

/** Thân của `POST /appointments`. Tên, email, điện thoại của khách lấy từ tài khoản, không nhận từ thân yêu cầu. */
export class CreateAppointmentDto {
  @ApiProperty({ example: 'soi_da' })
  @Matches(BOOKING_SERVICE_CODE_PATTERN, { message: 'serviceCode không hợp lệ' })
  serviceCode: string;

  @ApiProperty({ example: '2026-12-01T09:00:00+07:00', description: 'Giờ bắt đầu, phải trùng một khung của /slots' })
  @IsISO8601({ strict: true }, { message: STARTS_AT_MESSAGE })
  @Matches(ISO_WITH_ZONE, { message: STARTS_AT_MESSAGE })
  startsAt: string;

  @ApiPropertyOptional({ maxLength: APPOINTMENT_NOTE_MAX, description: 'Ghi chú cho chuyên viên' })
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(APPOINTMENT_NOTE_MAX)
  note?: string;
}

/** Thân của `PATCH /appointments/:code/reschedule`: kiểm như đặt mới, giữ nguyên mã lịch. */
export class RescheduleAppointmentDto {
  @ApiProperty({ example: '2026-12-02T14:00:00+07:00' })
  @IsISO8601({ strict: true }, { message: STARTS_AT_MESSAGE })
  @Matches(ISO_WITH_ZONE, { message: STARTS_AT_MESSAGE })
  startsAt: string;
}

/** Thân của `PATCH /appointments/:code/cancel`: bắt buộc lý do. */
export class CancelAppointmentDto {
  @ApiProperty({ minLength: APPOINTMENT_REASON_MIN, maxLength: APPOINTMENT_REASON_MAX })
  @Transform(trim)
  @IsString()
  @MinLength(APPOINTMENT_REASON_MIN, { message: 'Lý do huỷ cần ít nhất 3 ký tự' })
  @MaxLength(APPOINTMENT_REASON_MAX)
  reason: string;
}

/** Số ngày tối đa của một lần xem lịch nhân viên (`from` → `to`, tính cả hai đầu): một tuần. */
export const STAFF_APPOINTMENT_RANGE_MAX_DAYS = 7;

/** Mã khách hàng `KH` + chữ số (KH0001), cùng dạng với parseCustomerCode của user-access. */
export const BOOKING_CUSTOMER_CODE_PATTERN = /^KH\d+$/;

/**
 * Tham số của `GET /staff/appointments`. `from`, `to`: khoảng ngày (tính cả hai đầu, tối đa 7 ngày); chỉ gửi một trong
 * hai thì khoảng là đúng ngày đó. Không gửi `from` / `to` thì dùng `date` (một ngày, cách gọi cũ); không gửi gì: hôm nay.
 * Giờ Việt Nam.
 */
export class StaffAppointmentQueryDto {
  @ApiPropertyOptional({ example: '2026-11-30', description: 'Ngày đầu (YYYY-MM-DD, giờ Việt Nam)' })
  @Transform(blankToUndefined)
  @IsOptional()
  @Matches(BOOKING_DATE_PATTERN, { message: 'from phải có dạng YYYY-MM-DD' })
  from?: string;

  @ApiPropertyOptional({ example: '2026-12-06', description: 'Ngày cuối, tính cả ngày này; to − from ≤ 6 ngày' })
  @Transform(blankToUndefined)
  @IsOptional()
  @Matches(BOOKING_DATE_PATTERN, { message: 'to phải có dạng YYYY-MM-DD' })
  to?: string;

  @ApiPropertyOptional({ example: '2026-12-01', description: 'Cách gọi cũ: một ngày (= from = to)' })
  @Transform(blankToUndefined)
  @IsOptional()
  @Matches(BOOKING_DATE_PATTERN, { message: DATE_MESSAGE })
  date?: string;
}

/**
 * Thân của `POST /staff/appointments`: nhân viên đặt hộ khách ĐÃ CÓ TÀI KHOẢN (khách gọi điện / ghé cửa hàng). Tên,
 * email, điện thoại của khách BFF tra từ user-access theo `customerCode`, không nhận từ thân yêu cầu.
 */
export class StaffCreateAppointmentDto {
  @ApiProperty({ example: 'KH0001', description: 'Mã khách hàng (tìm bằng GET /staff/customers?search=)' })
  @Transform(({ value }) => (typeof value === 'string' ? value.trim().toUpperCase() : value))
  @IsString()
  @Matches(BOOKING_CUSTOMER_CODE_PATTERN, { message: 'customerCode phải có dạng KH0001' })
  customerCode: string;

  @ApiProperty({ example: 'soi_da' })
  @Matches(BOOKING_SERVICE_CODE_PATTERN, { message: 'serviceCode không hợp lệ' })
  serviceCode: string;

  @ApiProperty({
    example: '2026-12-01T09:00:00+07:00',
    description: 'Giờ bắt đầu: đúng khung giờ, trong giờ nhận lịch, chưa qua (không áp đặt trước leadMinutes)',
  })
  @IsISO8601({ strict: true }, { message: STARTS_AT_MESSAGE })
  @Matches(ISO_WITH_ZONE, { message: STARTS_AT_MESSAGE })
  startsAt: string;

  @ApiPropertyOptional({
    minimum: 1,
    maximum: BOOKING_ROOMS_MAX,
    description: 'Ghế (phòng tư vấn thứ mấy, từ 1). Có: chỉ thử đúng ghế này; bỏ trống: chọn ghế còn trống',
  })
  @IsOptional()
  @IsInt({ message: 'seat phải là số nguyên' })
  @Min(1)
  @Max(BOOKING_ROOMS_MAX)
  seat?: number;

  @ApiPropertyOptional({ maxLength: APPOINTMENT_NOTE_MAX, description: 'Ghi chú cho buổi tư vấn' })
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(APPOINTMENT_NOTE_MAX)
  note?: string;
}

/**
 * Thân của `PATCH /staff/appointments/:code`. `complete`, `no_show`: từ giờ hẹn trở đi. `cancel`, `reschedule`: bắt buộc
 * `reason`; `reschedule` bắt buộc thêm `startsAt`.
 */
export class StaffAppointmentUpdateDto {
  @ApiProperty({ enum: STAFF_APPOINTMENT_ACTIONS })
  @IsIn(STAFF_APPOINTMENT_ACTIONS, { message: 'action phải là complete, no_show, cancel hoặc reschedule' })
  action: StaffAppointmentAction;

  @ApiPropertyOptional({
    minLength: APPOINTMENT_REASON_MIN,
    maxLength: APPOINTMENT_REASON_MAX,
    description: 'Bắt buộc khi cancel, reschedule',
  })
  @ValidateIf((body: StaffAppointmentUpdateDto) => body.action === 'cancel' || body.action === 'reschedule')
  @Transform(trim)
  @IsString()
  @IsNotEmpty({ message: 'Vui lòng nhập lý do' })
  @MinLength(APPOINTMENT_REASON_MIN, { message: 'Lý do cần ít nhất 3 ký tự' })
  @MaxLength(APPOINTMENT_REASON_MAX)
  reason?: string;

  @ApiPropertyOptional({ example: '2026-12-02T14:00:00+07:00', description: 'Bắt buộc khi reschedule' })
  @ValidateIf((body: StaffAppointmentUpdateDto) => body.action === 'reschedule')
  @IsISO8601({ strict: true }, { message: STARTS_AT_MESSAGE })
  @Matches(ISO_WITH_ZONE, { message: STARTS_AT_MESSAGE })
  startsAt?: string;
}

// ---------- Phản hồi ----------

/** Một dịch vụ đang nhận đặt (`GET /appointments/services`, công khai). */
export class BookingServiceDto {
  @ApiProperty({ example: 'soi_da' })
  code: string;

  @ApiProperty({ example: 'Soi da & tư vấn chăm sóc da 1:1' })
  name: string;

  @ApiProperty({ example: 30, description: 'Thời lượng (phút)' })
  minutes: number;

  @ApiProperty()
  description: string;

  @ApiProperty({ type: [String], description: 'Dặn khách chuẩn bị trước buổi hẹn' })
  prepare: string[];
}

export class SlotDto {
  @ApiProperty({ example: '2026-12-01T09:00:00+07:00' })
  startsAt: string;

  @ApiProperty({ example: '2026-12-01T09:30:00+07:00', description: 'startsAt + thời lượng dịch vụ' })
  endsAt: string;

  @ApiProperty({ description: 'false: hết chỗ, hoặc đã quá hạn đặt trước (leadMinutes)' })
  available: boolean;
}

export class SlotsResponseDto {
  @ApiProperty({ example: '2026-12-01' })
  date: string;

  @ApiProperty({ type: BookingServiceDto })
  service: BookingServiceDto;

  @ApiProperty({
    type: [SlotDto],
    description: 'Mọi khung từ giờ mở tới giờ đóng − thời lượng; rỗng khi ngày nằm ngoài phạm vi',
  })
  slots: SlotDto[];
}

export class AppointmentDto {
  @ApiProperty({ example: 'LH-20261201-001' })
  code: string;

  @ApiProperty({ example: 'soi_da' })
  serviceCode: string;

  @ApiProperty({ description: 'Tên dịch vụ lúc đặt' })
  serviceName: string;

  @ApiProperty({ example: 30, description: 'Thời lượng lúc đặt (phút)' })
  durationMinutes: number;

  @ApiProperty({ example: '2026-12-01T09:00:00+07:00' })
  startsAt: string;

  @ApiProperty({ example: '2026-12-01T09:30:00+07:00' })
  endsAt: string;

  @ApiProperty({ enum: BOOKING_APPOINTMENT_STATUSES })
  status: BookingAppointmentStatus;

  @ApiPropertyOptional({ nullable: true, type: String })
  note: string | null;

  @ApiPropertyOptional({ nullable: true, type: String, description: 'Có khi status = cancelled' })
  cancelReason: string | null;

  @ApiPropertyOptional({ nullable: true, enum: APPOINTMENT_CANCELLED_BY, description: 'Có khi status = cancelled' })
  cancelledBy: AppointmentCancelledBy | null;

  @ApiProperty({ enum: APPOINTMENT_SOURCES })
  source: AppointmentSource;

  @ApiProperty({ example: 'Nguyễn Thị A', description: 'Ảnh chụp lúc đặt' })
  customerName: string;

  @ApiPropertyOptional({ nullable: true, type: String })
  customerEmail: string | null;

  @ApiPropertyOptional({ nullable: true, type: String })
  customerPhone: string | null;

  @ApiProperty({
    example: 'Phòng tư vấn 1',
    description:
      'Phòng tư vấn của lịch (tính lúc đọc từ Cài đặt `booking.rooms`); ghế vượt số phòng hiện có: "Phòng {ghế}"',
  })
  roomName: string;

  @ApiProperty({ description: 'ISO 8601' })
  createdAt: string;

  @ApiProperty({ description: 'Khách còn được đổi giờ: lịch confirmed và còn trước giờ hẹn ít nhất leadMinutes' })
  canReschedule: boolean;

  @ApiProperty({ description: 'Khách còn được huỷ: cùng điều kiện với canReschedule' })
  canCancel: boolean;
}

/**
 * Kết quả đặt lịch của KHÁCH (web và chatbot). Gọi lặp cùng dịch vụ, cùng giờ thì không tạo lịch mới,
 * không gửi email nữa mà trả lại lịch đã có với `alreadyBooked: true`.
 */
export class CreatedAppointmentDto extends AppointmentDto {
  @ApiProperty({ description: 'true: khách đã có đúng lịch này từ trước, không tạo lịch mới' })
  alreadyBooked: boolean;
}

/** `GET /appointments/my`: giờ hẹn mới nhất trước. */
export class MyAppointmentsResponseDto {
  @ApiProperty({ type: [AppointmentDto] })
  items: AppointmentDto[];
}

/** Lịch hẹn ở các route NHÂN VIÊN: thêm ghế và mã khách (route của khách không bao giờ trả hai trường này). */
export class StaffAppointmentDto extends AppointmentDto {
  @ApiProperty({ example: 1, description: 'Ghế = phòng tư vấn thứ mấy (từ 1); lịch đã huỷ vẫn giữ ghế cũ' })
  seat: number;

  @ApiProperty({ example: 'KH0001' })
  customerCode: string;
}

/** Lưới lịch của cửa hàng lấy từ Cài đặt (`booking`), để frontend dựng hàng / cột mà không viết cứng con số nào. */
export class StaffScheduleDto {
  @ApiProperty({ example: '09:00', description: 'Giờ mở nhận lịch (HH:mm, giờ Việt Nam)' })
  open: string;

  @ApiProperty({ example: '20:00', description: 'Giờ đóng nhận lịch (HH:mm, giờ Việt Nam)' })
  close: string;

  @ApiProperty({ example: 30, description: 'Độ dài một khung giờ (phút)' })
  slotMinutes: number;

  @ApiProperty({ example: 2, description: 'Số phòng tư vấn (= rooms.length)' })
  consultants: number;

  @ApiProperty({ type: [String], example: ['Phòng tư vấn 1', 'Phòng tư vấn 2'], description: 'Ghế i = rooms[i - 1]' })
  rooms: string[];

  @ApiProperty({ example: 'Asia/Ho_Chi_Minh' })
  timezone: string;
}

/** `GET /staff/appointments?from=&to=`: mọi lịch bắt đầu trong khoảng ngày, theo giờ bắt đầu, ghế, mã. */
export class StaffAppointmentsResponseDto {
  @ApiProperty({ example: '2026-11-30' })
  from: string;

  @ApiProperty({ example: '2026-12-06' })
  to: string;

  @ApiProperty({ type: StaffScheduleDto })
  schedule: StaffScheduleDto;

  @ApiProperty({ type: [StaffAppointmentDto] })
  items: StaffAppointmentDto[];
}
