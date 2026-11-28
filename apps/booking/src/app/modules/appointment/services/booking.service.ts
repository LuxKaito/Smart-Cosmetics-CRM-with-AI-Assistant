import { HttpStatus, Injectable, Logger } from '@nestjs/common';
import { ERROR_CODE } from '@common/constants/enum/error-code.enum';
import { AppointmentDto, BookingServiceDto, SlotsResponseDto } from '@common/interfaces/gateway/booking/booking.dto';
import {
  BookingCancelTcpRequest,
  BookingCreateTcpRequest,
  BookingCustomerTcpRequest,
  BookingGetTcpRequest,
  BookingMyListTcpRequest,
  BookingRescheduleTcpRequest,
  BookingSlotsTcpRequest,
} from '@common/interfaces/tcp/booking';
import { rpcError } from '@common/utils/rpc.util';
import { Clock } from '../../../common/clock';
import { isValidDate, MINUTE_MS, vnDateOf } from '../../../common/vn-time.util';
import { SettingsGateway } from '../../integration/services/settings.gateway';
import { Appointment } from '../entities/appointment.entity';
import { toAppointmentDto } from '../mappers/appointment.mapper';
import { AppointmentStore, AppointmentTx } from '../repositories/appointment.store';
import { normalizeCode } from '../utils/appointment-code.util';
import {
  activeServices,
  bookingError,
  BookingRules,
  findActiveService,
  serviceDtoOf,
} from '../utils/booking-rules.util';
import { dayWindow, daySlots, startProblemOf } from '../utils/slot.util';
import {
  AppointmentWriter,
  NOTE_MAX,
  parseStart,
  problemDetails,
  requireReason,
  WriteResult,
} from './appointment-writer.service';

/** Số lịch tối đa trả cho trang "Lịch hẹn của tôi". */
export const MY_LIST_LIMIT = 100;

const notFound = () => rpcError(ERROR_CODE.APPOINTMENT_NOT_FOUND, HttpStatus.NOT_FOUND);

/** Mã khách là bắt buộc: BFF lấy từ token đã xác minh, thiếu là lỗi của bên gọi. */
const requireCustomer = (request: BookingCustomerTcpRequest): string => {
  const code = (request?.customerCode ?? '').trim();
  if (!code) throw rpcError(ERROR_CODE.VALIDATION_ERROR, HttpStatus.BAD_REQUEST, { field: 'customerCode' });
  return code;
};

/**
 * Nghiệp vụ lịch hẹn của KHÁCH (web, hoặc chatbot qua BFF). Port `chatbot/booking/service.py`:
 * giờ trống theo ghế, mã LH-YYYYMMDD-NNN sinh sau khoá ngày, đặt trước `leadMinutes`, tối đa `maxDaysAhead` ngày,
 * tối đa `maxActivePerCustomer` lịch, khách không có hai lịch chồng giờ; đổi / huỷ giữ mã lịch, gọi lặp không gửi thư lần hai.
 */
@Injectable()
export class BookingService {
  private readonly logger = new Logger(BookingService.name);

  constructor(
    private readonly store: AppointmentStore,
    private readonly writer: AppointmentWriter,
    private readonly settings: SettingsGateway,
    private readonly clock: Clock,
  ) {}

  /** `booking.services`: dịch vụ đang nhận lịch. */
  async services(): Promise<BookingServiceDto[]> {
    return activeServices(await this.settings.get());
  }

  /** `booking.slots`: mọi khung của ngày, kèm còn chỗ hay không; ngày ngoài phạm vi trả `slots: []`. */
  async slots(request: BookingSlotsTcpRequest): Promise<SlotsResponseDto> {
    const date = (request?.date ?? '').trim();
    if (!isValidDate(date)) throw rpcError(ERROR_CODE.VALIDATION_ERROR, HttpStatus.BAD_REQUEST, { field: 'date' });
    const rules = await this.settings.get();
    const service = this.activeService(rules, request.service);
    const window = dayWindow(date, rules);
    const busy = await this.store.findBusy(window.from, window.to);
    return {
      date,
      service: serviceDtoOf(service),
      slots: daySlots({ date, rules, minutes: service.minutes, now: this.clock.now(), busy }),
    };
  }

  /**
   * `booking.create`. Thứ tự như Python: kiểm giờ (đã qua, đặt trước, quá xa, ngoài giờ) → trong transaction: khoá khách,
   * khoá ngày → cùng khách, cùng dịch vụ, cùng giờ đã có thì trả lịch đó (gọi lặp, KHÔNG ghi thư lần hai) → giới hạn số
   * lịch → trùng giờ với lịch khác của khách → dò ghế, sinh mã, ghi lịch + thư `confirmed`.
   * Khoá ngày lấy TRƯỚC khi kiểm trùng giờ: nhân viên đổi giờ (chỉ khoá dòng rồi khoá ngày, không khoá khách) một lịch khác
   * của cùng khách sang cùng giờ sẽ phải chờ, nên khách không bao giờ có hai lịch chồng giờ (Python giữ luật này bằng EXCLUDE).
   */
  async create(request: BookingCreateTcpRequest): Promise<AppointmentDto> {
    const customerCode = requireCustomer(request);
    const rules = await this.settings.get();
    const service = this.activeService(rules, request.serviceCode);
    const startsAt = parseStart(request.startsAt);
    const now = this.clock.now();
    const problem = startProblemOf(startsAt, service.minutes, rules, now);
    if (problem) throw bookingError(problem, problemDetails(problem, rules));
    const endsAt = this.writer.endOf(startsAt, service.minutes);

    const result = await this.store.transaction(async (tx): Promise<WriteResult> => {
      await tx.lockCustomer(customerCode);
      await tx.lockDay(vnDateOf(startsAt));
      const same = await tx.findSameBooking(customerCode, service.code, startsAt);
      if (same) return { appointment: same, changed: false };
      if ((await tx.countActive(customerCode, now)) >= rules.maxActivePerCustomer) {
        throw bookingError('TOO_MANY', problemDetails('TOO_MANY', rules));
      }
      if (await tx.findCustomerOverlap(customerCode, startsAt, endsAt)) throw bookingError('OVERLAP_SELF');
      const appointment = await this.writer.insertOnFreeSeat(
        tx,
        {
          customerCode,
          customerName: (request.customerName ?? '').trim() || customerCode,
          customerEmail: (request.customerEmail ?? '').trim() || null,
          customerPhone: (request.customerPhone ?? '').trim() || null,
          serviceCode: service.code,
          serviceName: service.name,
          durationMinutes: service.minutes,
          servicePrepare: [...service.prepare],
          startsAt,
          endsAt,
          status: 'confirmed',
          note: (request.note ?? '').trim().slice(0, NOTE_MAX) || null,
          cancelReason: null,
          cancelledBy: null,
          cancelledAt: null,
          source: request.source === 'chatbot' ? 'chatbot' : 'web',
          googleEventId: null,
          // Google Calendar chưa nối (Task B2): mọi lịch là skipped.
          calendarStatus: 'skipped',
          reminderSentAt: null,
          scheduledAt: now,
        },
        rules.consultants,
      );
      await this.writer.enqueue(tx, 'confirmed', appointment);
      return { appointment, changed: true };
    });

    if (result.changed) {
      this.logger.log(`${result.appointment.code}: ${customerCode} đặt ${service.code} lúc ${request.startsAt}`);
    }
    return toAppointmentDto(result.appointment, now, rules.leadMinutes);
  }

  /** `booking.my.list`: giờ hẹn mới nhất trước. Chưa đọc được cài đặt vẫn xem được (không cho đổi / huỷ). */
  async myList(request: BookingMyListTcpRequest): Promise<{ items: AppointmentDto[] }> {
    const customerCode = requireCustomer(request);
    const [rules, rows] = await Promise.all([
      this.settings.getOrNull(),
      this.store.listByCustomer(customerCode, MY_LIST_LIMIT),
    ]);
    const now = this.clock.now();
    return { items: rows.map((row) => toAppointmentDto(row, now, rules?.leadMinutes ?? null)) };
  }

  /** `booking.get`: lịch của người khác hay mã lạ đều trả APPOINTMENT_NOT_FOUND như nhau. */
  async get(request: BookingGetTcpRequest): Promise<AppointmentDto> {
    const customerCode = requireCustomer(request);
    const [rules, appointment] = await Promise.all([
      this.settings.getOrNull(),
      this.store.findByCode(normalizeCode(request.code), customerCode),
    ]);
    if (!appointment) throw notFound();
    return toAppointmentDto(appointment, this.clock.now(), rules?.leadMinutes ?? null);
  }

  /** `booking.reschedule`: giữ mã lịch; cùng giờ cũ thì không ghi gì, không gửi thư. */
  async reschedule(request: BookingRescheduleTcpRequest): Promise<AppointmentDto> {
    const customerCode = requireCustomer(request);
    const rules = await this.settings.get();
    const startsAt = parseStart(request.startsAt);
    const now = this.clock.now();
    const result = await this.store.transaction(async (tx) => {
      await tx.lockCustomer(customerCode);
      const appointment = await this.ownChangeable(tx, request.code, customerCode, rules, now);
      return this.writer.move(tx, appointment, startsAt, rules, now);
    });
    if (result.changed) this.logger.log(`${result.appointment.code}: ${customerCode} đổi giờ sang ${request.startsAt}`);
    return toAppointmentDto(result.appointment, now, rules.leadMinutes);
  }

  /** `booking.cancel`: bắt buộc lý do; `cancelled_by = customer`. Huỷ lần hai: INVALID_APPOINTMENT_STATUS (như Python). */
  async cancel(request: BookingCancelTcpRequest): Promise<AppointmentDto> {
    const customerCode = requireCustomer(request);
    const reason = requireReason(request.reason);
    const rules = await this.settings.get();
    const now = this.clock.now();
    const appointment = await this.store.transaction(async (tx) => {
      const own = await this.ownChangeable(tx, request.code, customerCode, rules, now);
      return this.writer.cancel(tx, own, reason, 'customer', now);
    });
    this.logger.log(`${appointment.code}: ${customerCode} huỷ lịch`);
    return toAppointmentDto(appointment, now, rules.leadMinutes);
  }

  private activeService(rules: BookingRules, code: string) {
    const service = findActiveService(rules, code);
    if (!service) throw rpcError(ERROR_CODE.SERVICE_NOT_FOUND, HttpStatus.NOT_FOUND, { service: code ?? null });
    return service;
  }

  /** Port `_own_upcoming`: lịch của chính khách (khoá dòng), còn `confirmed`, còn trước giờ hẹn ít nhất leadMinutes. */
  private async ownChangeable(
    tx: AppointmentTx,
    code: string,
    customerCode: string,
    rules: BookingRules,
    now: Date,
  ): Promise<Appointment> {
    const appointment = await tx.lockByCode(normalizeCode(code), customerCode);
    if (!appointment) throw notFound();
    if (appointment.status !== 'confirmed') throw bookingError('NOT_ACTIVE', { status: appointment.status });
    if (appointment.startsAt.getTime() < now.getTime() + rules.leadMinutes * MINUTE_MS) {
      throw bookingError('TOO_LATE', problemDetails('TOO_LATE', rules));
    }
    return appointment;
  }
}
