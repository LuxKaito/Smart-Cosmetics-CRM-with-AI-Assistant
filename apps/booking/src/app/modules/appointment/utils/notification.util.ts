import { AppointmentNotificationEvent } from '@common/interfaces/queue/events.interface';
import { toVnIso } from '../../../common/vn-time.util';
import { Appointment } from '../entities/appointment.entity';
import { OutboxKind, OutboxPayload } from '../entities/notification-outbox.entity';
import { roomNameOf } from './booking-rules.util';

/** Giờ cũ của lịch trước khi đổi (chỉ dùng cho `rescheduled`). */
export type PreviousTime = Pick<Appointment, 'startsAt' | 'endsAt'>;

const blankToNull = (value: string | null | undefined): string | null => (value ?? '').trim() || null;

/**
 * Nội dung một thư lịch hẹn (port `outbox.build_payload` của Python). `appointment`: bản ghi SAU khi ghi; `previous`:
 * giờ TRƯỚC khi đổi. Giờ là ISO 8601 có múi giờ +07:00. Trả null khi khách không có email: không ghi outbox.
 * `rooms`: tên phòng theo ghế (Cài đặt) để thư có dòng "Phòng: …"; null (chưa đọc được Cài đặt) thì thư không có dòng
 * này chứ không đoán tên phòng.
 */
export const notificationPayloadOf = (
  kind: OutboxKind,
  appointment: Appointment,
  previous: PreviousTime | null = null,
  rooms: readonly string[] | null = null,
): OutboxPayload | null => {
  const email = blankToNull(appointment.customerEmail);
  if (!email) return null;
  const moved = kind === 'rescheduled' ? previous : null;
  const cancelled = kind === 'cancelled';
  return {
    kind,
    appointmentId: appointment.code,
    customerCode: appointment.customerCode,
    customerName: (appointment.customerName ?? '').trim(),
    email,
    serviceName: appointment.serviceName,
    startsAt: toVnIso(appointment.startsAt),
    endsAt: toVnIso(appointment.endsAt),
    previousStartsAt: moved ? toVnIso(moved.startsAt) : null,
    previousEndsAt: moved ? toVnIso(moved.endsAt) : null,
    note: blankToNull(appointment.note),
    cancelReason: cancelled ? blankToNull(appointment.cancelReason) : null,
    cancelledBy: cancelled ? (appointment.cancelledBy ?? 'customer') : null,
    source: appointment.source,
    roomName: rooms ? roomNameOf(appointment.seat, rooms) : null,
  };
};

/** Sự kiện Kafka của một dòng outbox: payload cộng khoá chống gửi trùng (`outboxId` + `outboxSource = 'booking'`). */
export const notificationEventOf = (row: {
  id: string | number;
  payload: OutboxPayload;
}): AppointmentNotificationEvent => ({
  ...row.payload,
  outboxId: Number(row.id),
  outboxSource: 'booking',
});
