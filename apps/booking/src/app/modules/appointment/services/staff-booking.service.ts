import { HttpStatus, Injectable, Logger } from '@nestjs/common';
import { ERROR_CODE } from '@common/constants/enum/error-code.enum';
import { AppointmentDto, StaffAppointmentsResponseDto } from '@common/interfaces/gateway/booking/booking.dto';
import { BookingStaffListTcpRequest, BookingStaffUpdateTcpRequest } from '@common/interfaces/tcp/booking';
import { rpcError } from '@common/utils/rpc.util';
import { Clock } from '../../../common/clock';
import { addDays, isValidDate, vnInstant } from '../../../common/vn-time.util';
import { SettingsGateway } from '../../integration/services/settings.gateway';
import { Appointment } from '../entities/appointment.entity';
import { toAppointmentDto } from '../mappers/appointment.mapper';
import { AppointmentStore, AppointmentTx } from '../repositories/appointment.store';
import { normalizeCode } from '../utils/appointment-code.util';
import { bookingError } from '../utils/booking-rules.util';
import { AppointmentWriter, parseStart, requireReason, WriteResult } from './appointment-writer.service';

type Outcome = 'completed' | 'no_show';
const OUTCOME_OF: Record<'complete' | 'no_show', Outcome> = { complete: 'completed', no_show: 'no_show' };

const notFound = () => rpcError(ERROR_CODE.APPOINTMENT_NOT_FOUND, HttpStatus.NOT_FOUND);

/**
 * Nghiệp vụ lịch hẹn của NHÂN VIÊN (quyền appointment.manage, BFF đã kiểm):
 * - xem lịch theo ngày (mọi trạng thái);
 * - `complete` / `no_show`: chỉ lịch `confirmed`, chỉ từ giờ hẹn trở đi, không gửi thư (port `set_outcome`);
 * - `cancel`: bất kỳ lịch `confirmed`, bắt buộc lý do, `cancelled_by = staff`, gửi thư huỷ;
 * - `reschedule`: bất kỳ lịch `confirmed`, bắt buộc lý do; kiểm như đặt mới NHƯNG bỏ luật đặt trước `leadMinutes` và
 *   `maxDaysAhead` (nhân viên xếp lịch theo điện thoại của khách), vẫn chặn giờ đã qua, ngoài giờ, hết ghế, khách trùng giờ.
 */
@Injectable()
export class StaffBookingService {
  private readonly logger = new Logger(StaffBookingService.name);

  constructor(
    private readonly store: AppointmentStore,
    private readonly writer: AppointmentWriter,
    private readonly settings: SettingsGateway,
    private readonly clock: Clock,
  ) {}

  /** `booking.staff.list`: mọi lịch bắt đầu trong ngày (giờ Việt Nam), theo giờ bắt đầu tăng dần. */
  async list(request: BookingStaffListTcpRequest): Promise<StaffAppointmentsResponseDto> {
    const date = (request?.date ?? '').trim();
    if (!isValidDate(date)) throw rpcError(ERROR_CODE.VALIDATION_ERROR, HttpStatus.BAD_REQUEST, { field: 'date' });
    const [rules, rows] = await Promise.all([
      this.settings.getOrNull(),
      this.store.listStartingBetween(vnInstant(date, 0), vnInstant(addDays(date, 1), 0)),
    ]);
    const now = this.clock.now();
    return { date, items: rows.map((row) => toAppointmentDto(row, now, rules?.leadMinutes ?? null)) };
  }

  /** `booking.staff.update`. */
  async update(request: BookingStaffUpdateTcpRequest): Promise<AppointmentDto> {
    const code = normalizeCode(request?.code);
    const actor = request?.actor?.email ?? request?.actor?.id ?? 'không rõ';
    const now = this.clock.now();
    const action = request?.action;

    if (action === 'complete' || action === 'no_show') {
      const outcome = OUTCOME_OF[action];
      const result = await this.store.transaction((tx) => this.setOutcome(tx, code, outcome, now));
      if (result.changed) this.logger.log(`${code}: nhân viên ${actor} chốt ${outcome}`);
      return this.dto(result.appointment, now);
    }

    if (action === 'cancel') {
      const reason = requireReason(request.reason);
      const appointment = await this.store.transaction(async (tx) => {
        const locked = await this.lockConfirmed(tx, code);
        return this.writer.cancel(tx, locked, reason, 'staff', now);
      });
      this.logger.log(`${code}: nhân viên ${actor} huỷ lịch, lý do: ${reason}`);
      return this.dto(appointment, now);
    }

    if (action === 'reschedule') {
      const reason = requireReason(request.reason);
      const startsAt = parseStart(request.startsAt);
      const rules = await this.settings.get();
      const result = await this.store.transaction(async (tx) => {
        const locked = await this.lockConfirmed(tx, code);
        return this.writer.move(tx, locked, startsAt, rules, now, { enforceLead: false, enforceMaxDays: false });
      });
      // Lý do đổi giờ của nhân viên chỉ ghi log: bảng appointments và thư `rescheduled` không có chỗ cho nó.
      if (result.changed)
        this.logger.log(`${code}: nhân viên ${actor} đổi giờ sang ${request.startsAt}, lý do: ${reason}`);
      return toAppointmentDto(result.appointment, now, rules.leadMinutes);
    }

    throw rpcError(ERROR_CODE.VALIDATION_ERROR, HttpStatus.BAD_REQUEST, { field: 'action' });
  }

  private async dto(appointment: Appointment, now: Date): Promise<AppointmentDto> {
    const rules = await this.settings.getOrNull();
    return toAppointmentDto(appointment, now, rules?.leadMinutes ?? null);
  }

  private async lockConfirmed(tx: AppointmentTx, code: string): Promise<Appointment> {
    const appointment = await tx.lockByCode(code);
    if (!appointment) throw notFound();
    if (appointment.status !== 'confirmed') throw bookingError('NOT_ACTIVE', { status: appointment.status });
    return appointment;
  }

  /**
   * Port `_check_outcome` + `set_outcome`: đã đúng trạng thái này thì không làm gì (gọi lặp); khác `confirmed` →
   * INVALID_APPOINTMENT_STATUS; chưa tới giờ hẹn → INVALID_APPOINTMENT_STATUS (`reason: TOO_EARLY`). Không gửi thư.
   */
  private async setOutcome(tx: AppointmentTx, code: string, outcome: Outcome, now: Date): Promise<WriteResult> {
    const appointment = await tx.lockByCode(code);
    if (!appointment) throw notFound();
    if (appointment.status === outcome) return { appointment, changed: false };
    if (appointment.status !== 'confirmed') throw bookingError('NOT_ACTIVE', { status: appointment.status });
    if (now.getTime() < appointment.startsAt.getTime()) throw bookingError('TOO_EARLY');
    appointment.status = outcome;
    return { appointment: await tx.save(appointment), changed: true };
  }
}
