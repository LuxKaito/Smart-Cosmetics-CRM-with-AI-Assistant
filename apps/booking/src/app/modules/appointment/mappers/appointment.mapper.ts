import { AppointmentDto, StaffAppointmentDto } from '@common/interfaces/gateway/booking/booking.dto';
import { MINUTE_MS, toVnIso } from '../../../common/vn-time.util';
import { Appointment } from '../entities/appointment.entity';
import { BookingRules, roomNameOf } from '../utils/booking-rules.util';

/** Phần cài đặt mà bản đọc cần: hạn đổi / huỷ của khách và tên phòng. null: chưa đọc được cài đặt. */
export type ReadRules = Pick<BookingRules, 'leadMinutes' | 'rooms'> | null;

/**
 * Khách còn được đổi / huỷ không: lịch `confirmed` và còn trước giờ hẹn ít nhất `leadMinutes`.
 * `leadMinutes` null (chưa đọc được cài đặt): false, vì không biết hạn chót thì không mời khách thao tác.
 */
export const customerCanChange = (appointment: Appointment, now: Date, leadMinutes: number | null): boolean =>
  appointment.status === 'confirmed' &&
  leadMinutes !== null &&
  appointment.startsAt.getTime() >= now.getTime() + leadMinutes * MINUTE_MS;

/**
 * Lịch hẹn ở dạng hợp đồng `AppointmentDto` (route của KHÁCH và chatbot); giờ in theo giờ Việt Nam (+07:00).
 * Không có ghế, mã khách: hai trường đó chỉ route nhân viên trả (toStaffAppointmentDto). `roomName` tính lúc đọc từ
 * Cài đặt; chưa đọc được Cài đặt thì "Phòng {ghế}".
 */
export const toAppointmentDto = (appointment: Appointment, now: Date, rules: ReadRules): AppointmentDto => {
  const canChange = customerCanChange(appointment, now, rules?.leadMinutes ?? null);
  return {
    code: appointment.code,
    serviceCode: appointment.serviceCode,
    serviceName: appointment.serviceName,
    durationMinutes: appointment.durationMinutes,
    startsAt: toVnIso(appointment.startsAt),
    endsAt: toVnIso(appointment.endsAt),
    status: appointment.status,
    note: appointment.note ?? null,
    cancelReason: appointment.status === 'cancelled' ? (appointment.cancelReason ?? null) : null,
    cancelledBy: appointment.status === 'cancelled' ? (appointment.cancelledBy ?? null) : null,
    source: appointment.source,
    customerName: appointment.customerName,
    customerEmail: appointment.customerEmail ?? null,
    customerPhone: appointment.customerPhone ?? null,
    roomName: roomNameOf(appointment.seat, rules?.rooms),
    createdAt: toVnIso(appointment.createdAt),
    canReschedule: canChange,
    canCancel: canChange,
  };
};

/** Lịch hẹn cho route NHÂN VIÊN (quyền appointment.manage): như AppointmentDto, thêm ghế và mã khách. */
export const toStaffAppointmentDto = (appointment: Appointment, now: Date, rules: ReadRules): StaffAppointmentDto => ({
  ...toAppointmentDto(appointment, now, rules),
  seat: appointment.seat,
  customerCode: appointment.customerCode,
});
