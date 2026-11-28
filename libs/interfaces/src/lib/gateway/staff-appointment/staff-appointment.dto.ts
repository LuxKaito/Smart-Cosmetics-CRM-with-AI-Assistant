import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsIn, IsOptional, Matches } from 'class-validator';

/** Trạng thái lịch hẹn tư vấn do chatbot quản lý. */
export const APPOINTMENT_STATUSES = ['confirmed', 'cancelled', 'completed', 'no_show'] as const;
export type AppointmentStatus = (typeof APPOINTMENT_STATUSES)[number];

/** Kết quả buổi hẹn mà nhân viên được chốt: khách đã đến, hoặc khách không đến. */
export const STAFF_APPOINTMENT_OUTCOMES = ['completed', 'no_show'] as const;
export type StaffAppointmentOutcome = (typeof STAFF_APPOINTMENT_OUTCOMES)[number];

/** Mã lịch hẹn: `LH-YYYYMMDD-NNN` (lịch mới) hoặc `LB-YYYYMMDD-NNN` (lịch cũ). */
export const APPOINTMENT_ID_PATTERN = /^(LB|LH)-\d{8}-\d{3}$/;

/** Ngày dạng YYYY-MM-DD; ngày không tồn tại (2026-02-30) do BFF kiểm thêm khi đọc tham số. */
export const APPOINTMENT_DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

/** Tham số của `GET /staff/appointments`. */
export class StaffAppointmentListQueryDto {
  @ApiPropertyOptional({
    description: 'Ngày theo giờ Việt Nam, dạng YYYY-MM-DD; bỏ trống là hôm nay',
    example: '2026-11-29',
  })
  @IsOptional()
  @Matches(APPOINTMENT_DATE_PATTERN, { message: 'date phải có dạng YYYY-MM-DD' })
  date?: string;
}

/** Thân của `PATCH /staff/appointments/:id`. */
export class UpdateStaffAppointmentStatusDto {
  @ApiProperty({ enum: STAFF_APPOINTMENT_OUTCOMES, description: 'completed = khách đã đến, no_show = khách không đến' })
  @IsIn(STAFF_APPOINTMENT_OUTCOMES, { message: 'status phải là completed hoặc no_show' })
  status: StaffAppointmentOutcome;
}

/** Một lịch hẹn trên màn hình nhân viên. Đổi từ snake_case của chatbot sang camelCase như các API khác của cửa hàng. */
export class StaffAppointmentDto {
  @ApiProperty({ example: 'LB-20261129-001' })
  id: string;

  @ApiProperty({
    type: String,
    description: `Một trong ${APPOINTMENT_STATUSES.join(', ')}; trạng thái lạ của chatbot được giữ nguyên văn`,
  })
  status: AppointmentStatus | string;

  @ApiProperty({ description: 'Mã dịch vụ tư vấn của chatbot' })
  serviceCode: string;

  @ApiProperty({ description: 'Tên dịch vụ tư vấn' })
  service: string;

  @ApiProperty({ description: 'Giờ bắt đầu, ISO 8601 theo giờ cửa hàng (+07:00)' })
  start: string;

  @ApiProperty({ description: 'Giờ kết thúc, ISO 8601 theo giờ cửa hàng (+07:00)' })
  end: string;

  @ApiProperty({ example: '29/11/2026' })
  dateLabel: string;

  @ApiProperty({ example: '09:00 – 09:30' })
  timeLabel: string;

  @ApiProperty()
  minutes: number;

  @ApiProperty()
  location: string;

  @ApiProperty({ description: 'Ghi chú khách để lại khi đặt lịch' })
  note: string;

  @ApiProperty({ description: 'Ghế / chuyên viên tư vấn thứ mấy' })
  seat: number;

  @ApiProperty({ example: 'KH0412' })
  customerCode: string;

  @ApiProperty()
  customerName: string;

  @ApiProperty({ type: String, nullable: true, description: 'null khi khách chưa có số điện thoại' })
  customerPhone: string | null;
}

/** `data` của `GET /staff/appointments`. */
export class StaffAppointmentListResponseDto {
  @ApiProperty({ example: '2026-11-29', description: 'Ngày đã xem (hôm nay theo giờ Việt Nam khi không truyền date)' })
  date: string;

  @ApiProperty({ type: [StaffAppointmentDto] })
  items: StaffAppointmentDto[];
}

/** `data` của `PATCH /staff/appointments/:id`. */
export class StaffAppointmentDetailResponseDto {
  @ApiProperty({ type: StaffAppointmentDto })
  appointment: StaffAppointmentDto;
}
