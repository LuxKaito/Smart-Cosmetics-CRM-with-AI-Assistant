import {
  AppointmentDto,
  AppointmentSource,
  BookingServiceDto,
  CancelAppointmentDto,
  CreateAppointmentDto,
  MyAppointmentsResponseDto,
  RescheduleAppointmentDto,
  SlotsQueryDto,
  SlotsResponseDto,
  StaffAppointmentQueryDto,
  StaffAppointmentsResponseDto,
  StaffAppointmentUpdateDto,
} from '../../gateway/booking/booking.dto';

// Hợp đồng TCP giữa BFF và dịch vụ booking. Thông tin khách (mã, tên, email, điện thoại) BFF lấy từ token đã xác minh
// (khách đăng nhập web, hoặc token khách mà chatbot chuyển tiếp), không bao giờ lấy từ thân yêu cầu.

/** Người thực hiện thao tác, ghi vào log và `cancelled_by`. */
export interface BookingActor {
  role: 'customer' | 'staff';
  /** Mã khách (KH0001) hoặc users.id của nhân viên. */
  id: string;
  /** Email đăng nhập, để đọc log; null khi không có. */
  email: string | null;
}

/** Phần chung của mọi yêu cầu do khách gửi (web hoặc chatbot). */
export interface BookingCustomerTcpRequest {
  customerCode: string;
  customerName: string;
  customerEmail: string | null;
  customerPhone: string | null;
  /** `web`: frontend; `chatbot`: BFF /internal/booking/* gọi thay khách. */
  source: Exclude<AppointmentSource, 'staff'>;
  actor: BookingActor;
}

/** `booking.services`: không có tham số; chỉ dịch vụ `active`. */
export type BookingServicesTcpRequest = Record<string, never>;
export type BookingServicesTcpResponse = BookingServiceDto[];

/** `booking.slots`. */
export type BookingSlotsTcpRequest = SlotsQueryDto;
export type BookingSlotsTcpResponse = SlotsResponseDto;

/** `booking.create`. */
export interface BookingCreateTcpRequest extends BookingCustomerTcpRequest, CreateAppointmentDto {}
export type BookingAppointmentTcpResponse = AppointmentDto;

/** `booking.my.list`. */
export type BookingMyListTcpRequest = BookingCustomerTcpRequest;
export type BookingMyListTcpResponse = MyAppointmentsResponseDto;

/** `booking.get`: chỉ lịch của chính khách; lịch của người khác trả APPOINTMENT_NOT_FOUND. */
export interface BookingGetTcpRequest extends BookingCustomerTcpRequest {
  code: string;
}

/** `booking.reschedule`. */
export interface BookingRescheduleTcpRequest extends BookingCustomerTcpRequest, RescheduleAppointmentDto {
  code: string;
}

/** `booking.cancel`. */
export interface BookingCancelTcpRequest extends BookingCustomerTcpRequest, CancelAppointmentDto {
  code: string;
}

/** `booking.staff.list`. */
export interface BookingStaffListTcpRequest extends StaffAppointmentQueryDto {
  actor: BookingActor;
}
export type BookingStaffListTcpResponse = StaffAppointmentsResponseDto;

/** `booking.staff.update`: `source` luôn là `staff`, `cancelled_by = staff`. */
export interface BookingStaffUpdateTcpRequest extends StaffAppointmentUpdateDto {
  code: string;
  source: Extract<AppointmentSource, 'staff'>;
  actor: BookingActor;
}
