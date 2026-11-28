import { Appointment } from '../entities/appointment.entity';

/** Nhắc các lịch bắt đầu trong 24 giờ tới. */
export const REMINDER_WINDOW_MS = 24 * 60 * 60 * 1000;
/** Số lịch tối đa một lượt nhắc. */
export const REMINDER_BATCH_SIZE = 50;

export type ReminderCandidate = Pick<Appointment, 'status' | 'startsAt' | 'reminderSentAt' | 'scheduledAt'>;

/**
 * Lịch có cần thư nhắc ngay lúc `now` không (luật của kế hoạch; câu SQL của AppointmentStore viết đúng luật này):
 * - `confirmed`, chưa nhắc (`reminder_sent_at` null);
 * - bắt đầu trong 24 giờ tới: `now < starts_at <= now + 24h`;
 * - lần đặt / đổi giờ gần nhất trước giờ hẹn HƠN 24 giờ: đặt sát giờ thì thư xác nhận vừa nhận đã đủ.
 */
export const isReminderDue = (appointment: ReminderCandidate, now: Date): boolean => {
  if (appointment.status !== 'confirmed' || appointment.reminderSentAt) return false;
  const start = appointment.startsAt.getTime();
  if (start <= now.getTime() || start > now.getTime() + REMINDER_WINDOW_MS) return false;
  return appointment.scheduledAt.getTime() < start - REMINDER_WINDOW_MS;
};
