import { HttpStatus, Injectable } from '@nestjs/common';
import { ERROR_CODE } from '@common/constants/enum/error-code.enum';
import { AppointmentCancelledBy } from '@common/interfaces/gateway/booking/booking.dto';
import { rpcError } from '@common/utils/rpc.util';
import { MINUTE_MS, parseInstant, truncateToMinute, vnDateOf } from '../../../common/vn-time.util';
import { Appointment } from '../entities/appointment.entity';
import { OutboxKind } from '../entities/notification-outbox.entity';
import { AppointmentCodeTakenError, AppointmentTx, NewAppointment } from '../repositories/appointment.store';
import { APPOINTMENT_CODE_ATTEMPTS, nextAppointmentCode } from '../utils/appointment-code.util';
import { BookingRules, bookingError } from '../utils/booking-rules.util';
import { notificationPayloadOf, PreviousTime } from '../utils/notification.util';
import { findFreeSeat, startProblemOf, StartCheckOptions } from '../utils/slot.util';

/** Kết quả một lệnh ghi: `changed = false` khi gọi lặp (không ghi gì, không có thư). */
export interface WriteResult {
  appointment: Appointment;
  changed: boolean;
}

export const NOTE_MAX = 500;
export const REASON_MAX = 300;

/** Giờ bắt đầu từ chuỗi ISO 8601 (đã bỏ giây); sai dạng: VALIDATION_ERROR 400. */
export const parseStart = (value: string | null | undefined): Date => {
  const parsed = parseInstant(value);
  if (!parsed) throw rpcError(ERROR_CODE.VALIDATION_ERROR, HttpStatus.BAD_REQUEST, { field: 'startsAt' });
  return truncateToMinute(parsed);
};

/** Lý do huỷ / đổi bắt buộc (BFF đã kiểm ít nhất 3 ký tự; ở đây chặn lần cuối chuỗi rỗng). */
export const requireReason = (reason: string | null | undefined): string => {
  const trimmed = (reason ?? '').trim().slice(0, REASON_MAX);
  if (!trimmed) throw rpcError(ERROR_CODE.VALIDATION_ERROR, HttpStatus.BAD_REQUEST, { field: 'reason' });
  return trimmed;
};

const endOf = (startsAt: Date, minutes: number): Date => new Date(startsAt.getTime() + minutes * MINUTE_MS);

/**
 * Phần ghi dùng chung của khách và nhân viên: giữ ghế, sinh mã, đổi giờ, huỷ, ghi outbox. Mọi hàm chạy BÊN TRONG
 * transaction (`tx`); bên gọi đã khoá khách / dòng lịch theo đúng thứ tự của AppointmentTx.
 */
@Injectable()
export class AppointmentWriter {
  /** Ghi dòng outbox cùng transaction; khách không có email thì không có thư. */
  async enqueue(tx: AppointmentTx, kind: OutboxKind, appointment: Appointment, previous?: PreviousTime): Promise<void> {
    const payload = notificationPayloadOf(kind, appointment, previous ?? null);
    if (payload) await tx.enqueueNotification(kind, appointment.code, payload);
  }

  /**
   * Thêm lịch mới trên ghế còn rảnh (port `_insert_on_free_seat` + `_next_code` của Python): dò ghế → mã = số lớn nhất của
   * ngày + 1 → INSERT; trùng mã thì thử số kế tiếp. Bên gọi PHẢI đang giữ khoá ngày (`tx.lockDay`), nên mã được tính
   * sau khi giữ khoá.
   */
  async insertOnFreeSeat(
    tx: AppointmentTx,
    data: Omit<NewAppointment, 'code' | 'seat'>,
    consultants: number,
  ): Promise<Appointment> {
    const date = vnDateOf(data.startsAt);
    const seat = findFreeSeat(await tx.findBusy(data.startsAt, data.endsAt), data.startsAt, data.endsAt, consultants);
    if (seat === null) throw bookingError('SLOT_TAKEN');
    const maxNumber = await tx.maxCodeNumber(date);
    for (let skip = 0; ; skip += 1) {
      const code = nextAppointmentCode(date, maxNumber, skip);
      try {
        return await tx.insert({ ...data, code, seat });
      } catch (error) {
        if (!(error instanceof AppointmentCodeTakenError) || skip + 1 >= APPOINTMENT_CODE_ATTEMPTS) throw error;
      }
    }
  }

  /**
   * Đổi giờ một lịch `confirmed` đã khoá: kiểm như đặt mới (giữ thời lượng đã chụp lúc đặt), giữ mã lịch, đặt lại
   * `reminder_sent_at = null`, ghi thư `rescheduled` kèm giờ cũ. Cùng giờ cũ thì không làm gì (`changed = false`).
   */
  async move(
    tx: AppointmentTx,
    appointment: Appointment,
    startsAt: Date,
    rules: BookingRules,
    now: Date,
    options: StartCheckOptions = {},
  ): Promise<WriteResult> {
    const problem = startProblemOf(startsAt, appointment.durationMinutes, rules, now, options);
    if (problem) throw bookingError(problem, problemDetails(problem, rules));
    if (startsAt.getTime() === appointment.startsAt.getTime()) return { appointment, changed: false };
    const endsAt = endOf(startsAt, appointment.durationMinutes);

    await tx.lockDay(vnDateOf(startsAt));
    if (await tx.findCustomerOverlap(appointment.customerCode, startsAt, endsAt, appointment.id)) {
      throw bookingError('OVERLAP_SELF');
    }
    const busy = await tx.findBusy(startsAt, endsAt);
    const seat = findFreeSeat(busy, startsAt, endsAt, rules.consultants, appointment.id);
    if (seat === null) throw bookingError('SLOT_TAKEN');

    const previous: PreviousTime = { startsAt: appointment.startsAt, endsAt: appointment.endsAt };
    Object.assign(appointment, { seat, startsAt, endsAt, scheduledAt: now, reminderSentAt: null });
    const saved = await tx.save(appointment);
    await this.enqueue(tx, 'rescheduled', saved, previous);
    return { appointment: saved, changed: true };
  }

  /** Huỷ một lịch `confirmed` đã khoá, ghi thư `cancelled` (kèm lý do, ai huỷ). */
  async cancel(
    tx: AppointmentTx,
    appointment: Appointment,
    reason: string,
    cancelledBy: AppointmentCancelledBy,
    now: Date,
  ): Promise<Appointment> {
    Object.assign(appointment, { status: 'cancelled', cancelReason: reason, cancelledBy, cancelledAt: now });
    const saved = await tx.save(appointment);
    await this.enqueue(tx, 'cancelled', saved);
    return saved;
  }

  endOf(startsAt: Date, minutes: number): Date {
    return endOf(startsAt, minutes);
  }
}

/** Số liệu kèm lỗi để BFF / chatbot nói rõ giới hạn (đặt trước bao lâu, bao nhiêu ngày). */
export const problemDetails = (problem: string, rules: BookingRules): Record<string, unknown> => {
  if (problem === 'TOO_SOON' || problem === 'TOO_LATE') return { leadMinutes: rules.leadMinutes };
  if (problem === 'TOO_FAR') return { maxDaysAhead: rules.maxDaysAhead };
  if (problem === 'TOO_MANY') return { maxActivePerCustomer: rules.maxActivePerCustomer };
  return {};
};
