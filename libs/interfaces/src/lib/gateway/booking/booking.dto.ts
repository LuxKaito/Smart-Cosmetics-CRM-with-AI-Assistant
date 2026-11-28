import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  IsIn,
  IsISO8601,
  IsNotEmpty,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
  MinLength,
  ValidateIf,
} from 'class-validator';
import { BOOKING_SERVICE_CODE_PATTERN } from '../settings/settings.dto';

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

/** Tham số của `GET /staff/appointments`. */
export class StaffAppointmentQueryDto {
  @ApiProperty({ example: '2026-12-01', description: 'Ngày theo giờ Việt Nam' })
  @Matches(BOOKING_DATE_PATTERN, { message: DATE_MESSAGE })
  date: string;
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

  @ApiProperty({ description: 'ISO 8601' })
  createdAt: string;

  @ApiProperty({ description: 'Khách còn được đổi giờ: lịch confirmed và còn trước giờ hẹn ít nhất leadMinutes' })
  canReschedule: boolean;

  @ApiProperty({ description: 'Khách còn được huỷ: cùng điều kiện với canReschedule' })
  canCancel: boolean;
}

/** `GET /appointments/my`: giờ hẹn mới nhất trước. */
export class MyAppointmentsResponseDto {
  @ApiProperty({ type: [AppointmentDto] })
  items: AppointmentDto[];
}

/** `GET /staff/appointments?date=`: theo giờ bắt đầu tăng dần. */
export class StaffAppointmentsResponseDto {
  @ApiProperty({ example: '2026-12-01' })
  date: string;

  @ApiProperty({ type: [AppointmentDto] })
  items: AppointmentDto[];
}
