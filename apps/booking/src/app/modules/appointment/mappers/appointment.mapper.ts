import { AppointmentDto } from '@common/interfaces/gateway/booking/booking.dto';
import { MINUTE_MS, toVnIso } from '../../../common/vn-time.util';
import { Appointment } from '../entities/appointment.entity';

/**
 * Khách còn được đổi / huỷ không: lịch `confirmed` và còn trước giờ hẹn ít nhất `leadMinutes`.
 * `leadMinutes` null (chưa đọc được cài đặt): false, vì không biết hạn chót thì không mời khách thao tác.
 */
export const customerCanChange = (appointment: Appointment, now: Date, leadMinutes: number | null): boolean =>
  appointment.status === 'confirmed' &&
  leadMinutes !== null &&
  appointment.startsAt.getTime() >= now.getTime() + leadMinutes * MINUTE_MS;

/** Lịch hẹn ở dạng hợp đồng `AppointmentDto`; giờ in theo giờ Việt Nam (+07:00). */
export const toAppointmentDto = (appointment: Appointment, now: Date, leadMinutes: number | null): AppointmentDto => {
  const canChange = customerCanChange(appointment, now, leadMinutes);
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
    createdAt: toVnIso(appointment.createdAt),
    canReschedule: canChange,
    canCancel: canChange,
  };
};
