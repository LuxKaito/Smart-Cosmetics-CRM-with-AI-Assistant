import { HttpStatus, Injectable, Logger } from '@nestjs/common';
import { ERROR_CODE } from '@common/constants/enum/error-code.enum';
import { StaffAppointmentDto, StaffAppointmentsResponseDto } from '@common/interfaces/gateway/booking/booking.dto';
import {
  BookingRoomsInUseTcpRequest,
  BookingRoomsInUseTcpResponse,
  BookingStaffCreateTcpRequest,
  BookingStaffListTcpRequest,
  BookingStaffUpdateTcpRequest,
} from '@common/interfaces/tcp/booking';
import { rpcError } from '@common/utils/rpc.util';
import { Clock } from '../../../common/clock';
import { addDays, toVnIso, vnInstant } from '../../../common/vn-time.util';
import { SettingsGateway } from '../../integration/services/settings.gateway';
import { Appointment } from '../entities/appointment.entity';
import { toStaffAppointmentDto } from '../mappers/appointment.mapper';
import { AppointmentStore, AppointmentTx } from '../repositories/appointment.store';
import { normalizeCode } from '../utils/appointment-code.util';
import { bookingError, findActiveService } from '../utils/booking-rules.util';
import { scheduleOf, staffRangeOf } from '../utils/schedule.util';
import { AppointmentWriter, noteOf, parseStart, requireReason, WriteResult } from './appointment-writer.service';

/** Nhân viên đặt hộ: như khách đặt nhưng bỏ luật đặt trước `leadMinutes` và `maxDaysAhead` (như nhân viên đổi giờ). */
const STAFF_START_CHECK = { enforceLead: false, enforceMaxDays: false } as const;

type Outcome = 'completed' | 'no_show';
const OUTCOME_OF: Record<'complete' | 'no_show', Outcome> = { complete: 'completed', no_show: 'no_show' };

const notFound = () => rpcError(ERROR_CODE.APPOINTMENT_NOT_FOUND, HttpStatus.NOT_FOUND);

/**
 * Nghiệp vụ lịch hẹn của NHÂN VIÊN (quyền appointment.manage, BFF đã kiểm). Mọi kết quả là StaffAppointmentDto (có ghế,
 * mã khách); route của khách không bao giờ trả dạng này.
 * - xem lịch theo khoảng ngày (tối đa 7 ngày, mọi trạng thái) kèm lưới giờ từ Cài đặt;
 * - đặt hộ khách đã có tài khoản (`source = staff`): luật như khách đặt TRỪ `leadMinutes`, `maxDaysAhead`; có `seat`
 *   thì chỉ thử đúng ghế đó;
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

  /**
   * `booking.rooms.in-use`: lịch `confirmed` chưa kết thúc đang giữ ghế lớn hơn `rooms`, gom theo ghế. BFF hỏi trước khi
   * lưu Cài đặt có ít phòng hơn, để từ chối khi còn lịch ở các phòng sắp bỏ. Không khoá gì: lịch mới đặt vào đúng các
   * ghế đó giữa lúc hỏi và lúc lưu vẫn được tính chỗ nhờ `effectiveBusy` (slot.util), chỉ là nhân viên cần xếp lại phòng.
   */
  async roomsInUse(request: BookingRoomsInUseTcpRequest): Promise<BookingRoomsInUseTcpResponse> {
    const rooms = Number(request?.rooms);
    if (!Number.isInteger(rooms) || rooms < 1) {
      throw rpcError(ERROR_CODE.VALIDATION_ERROR, HttpStatus.BAD_REQUEST, { field: 'rooms' });
    }
    const now = this.clock.now();
    // Mọi lịch confirmed còn chồng lên [bây giờ, rất xa): lịch đang diễn ra và lịch sắp tới.
    const busy = await this.store.findBusy(now, new Date(now.getTime() + 10 * 365 * 24 * 60 * 60 * 1000));
    const bySeat = new Map<number, { count: number; first: Date }>();
    for (const appointment of busy) {
      if (appointment.seat <= rooms) continue;
      const entry = bySeat.get(appointment.seat);
      if (!entry) bySeat.set(appointment.seat, { count: 1, first: appointment.startsAt });
      else {
        entry.count += 1;
        if (appointment.startsAt < entry.first) entry.first = appointment.startsAt;
      }
    }
    const conflicts = [...bySeat]
      .sort(([a], [b]) => a - b)
      .map(([seat, { count, first }]) => ({ seat, count, firstStartsAt: toVnIso(first) }));
    return { rooms, conflicts };
  }

  /**
   * `booking.staff.list`: mọi lịch bắt đầu trong `[from, to]` (giờ Việt Nam), theo giờ bắt đầu, ghế, mã; kèm `schedule`
   * (giờ mở / đóng, khung, phòng) để dựng lưới. Lưới không viết cứng ở đâu cả nên chưa đọc được Cài đặt thì báo
   * SETTINGS_UNAVAILABLE 503 thay vì trả lịch không có lưới.
   */
  async list(request: BookingStaffListTcpRequest): Promise<StaffAppointmentsResponseDto> {
    const { from, to } = staffRangeOf(request);
    const [rules, rows] = await Promise.all([
      this.settings.get(),
      this.store.listStartingBetween(vnInstant(from, 0), vnInstant(addDays(to, 1), 0)),
    ]);
    const now = this.clock.now();
    return {
      from,
      to,
      schedule: scheduleOf(rules),
      items: rows.map((row) => toStaffAppointmentDto(row, now, rules)),
    };
  }

  /**
   * `booking.staff.create`: nhân viên đặt hộ. Khách đã được BFF tra ở user-access (có tài khoản, không bị khoá); phần
   * ghi dùng chung AppointmentWriter.book với khách (khoá khách → khoá ngày, gọi lặp không ghi thư lần hai, outbox
   * `confirmed`). Vẫn chặn giờ đã qua, ngoài giờ, vượt `maxActivePerCustomer`, khách trùng giờ.
   */
  async create(request: BookingStaffCreateTcpRequest): Promise<StaffAppointmentDto> {
    const customerCode = (request?.customerCode ?? '').trim();
    if (!customerCode) throw rpcError(ERROR_CODE.VALIDATION_ERROR, HttpStatus.BAD_REQUEST, { field: 'customerCode' });
    const actor = request?.actor?.email ?? request?.actor?.id ?? 'không rõ';
    const rules = await this.settings.get();
    const service = findActiveService(rules, request.serviceCode);
    if (!service) {
      throw rpcError(ERROR_CODE.SERVICE_NOT_FOUND, HttpStatus.NOT_FOUND, { service: request.serviceCode ?? null });
    }
    const startsAt = parseStart(request.startsAt);
    const seat = request.seat ?? undefined;
    const now = this.clock.now();

    const result = await this.store.transaction((tx): Promise<WriteResult> =>
      this.writer.book(
        tx,
        {
          customerCode,
          customerName: (request.customerName ?? '').trim() || customerCode,
          customerEmail: (request.customerEmail ?? '').trim() || null,
          customerPhone: (request.customerPhone ?? '').trim() || null,
          service,
          startsAt,
          note: noteOf(request.note),
          source: 'staff',
        },
        rules,
        now,
        { ...STAFF_START_CHECK, seat },
      ),
    );
    if (result.changed) {
      this.logger.log(
        `${result.appointment.code}: nhân viên ${actor} đặt hộ ${customerCode} ${service.code} lúc ${request.startsAt}` +
          ` (ghế ${result.appointment.seat})`,
      );
    }
    return toStaffAppointmentDto(result.appointment, now, rules);
  }

  /** `booking.staff.update`. */
  async update(request: BookingStaffUpdateTcpRequest): Promise<StaffAppointmentDto> {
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
        return this.writer.move(tx, locked, startsAt, rules, now, STAFF_START_CHECK);
      });
      // Lý do đổi giờ của nhân viên chỉ ghi log: bảng appointments và thư `rescheduled` không có chỗ cho nó.
      if (result.changed)
        this.logger.log(`${code}: nhân viên ${actor} đổi giờ sang ${request.startsAt}, lý do: ${reason}`);
      return toStaffAppointmentDto(result.appointment, now, rules);
    }

    throw rpcError(ERROR_CODE.VALIDATION_ERROR, HttpStatus.BAD_REQUEST, { field: 'action' });
  }

  /** Chốt / huỷ vẫn làm được khi chưa đọc được Cài đặt: khi đó `roomName` là "Phòng {ghế}". */
  private async dto(appointment: Appointment, now: Date): Promise<StaffAppointmentDto> {
    return toStaffAppointmentDto(appointment, now, await this.settings.getOrNull());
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
