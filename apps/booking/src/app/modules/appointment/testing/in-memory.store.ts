import { Appointment } from '../entities/appointment.entity';
import { NotificationOutbox, OutboxKind, OutboxPayload } from '../entities/notification-outbox.entity';
import {
  AppointmentCodeTakenError,
  AppointmentStore,
  AppointmentTx,
  NewAppointment,
  OutboxBatch,
  OutboxStore,
} from '../repositories/appointment.store';
import { numberOfCode, sameDayCodePattern } from '../utils/appointment-code.util';
import { overlaps } from '../utils/slot.util';

// Bản giả trong bộ nhớ của AppointmentStore và OutboxStore, CHỈ dùng trong bộ test (không module nào của ứng dụng import).
// Transaction: chạy lần lượt (như khoá advisory), ném lỗi thì khôi phục toàn bộ dữ liệu về lúc bắt đầu.

const DAY_MS = 24 * 60 * 60 * 1000;

const cloneAppointment = (item: Appointment): Appointment =>
  Object.assign(new Appointment(), {
    ...item,
    servicePrepare: [...(item.servicePrepare ?? [])],
  });

export type OutboxItem = Pick<
  NotificationOutbox,
  'id' | 'appointmentCode' | 'kind' | 'payload' | 'status' | 'attempts' | 'lastError'
>;

export class InMemoryBookingDb {
  appointments: Appointment[] = [];
  outbox: OutboxItem[] = [];
  /** Các khoá đã lấy, theo thứ tự (kiểm thứ tự khoá). */
  locks: string[] = [];
  /** Đặt số này để maxCodeNumber trả số cũ (giả lập mã được ghi ngoài service) và kiểm lần thử số kế tiếp. */
  maxCodeOverride: number | null = null;
  private nextId = 1;
  private nextOutboxId = 1;
  private queue: Promise<unknown> = Promise.resolve();

  constructor(private readonly now: () => Date) {}

  /** Thêm thẳng một lịch (dữ liệu có sẵn, lịch chép từ chatbot). */
  seed(data: Partial<Appointment> & Pick<Appointment, 'code' | 'startsAt' | 'endsAt'>): Appointment {
    const item = Object.assign(new Appointment(), {
      customerCode: 'KH9999',
      customerName: 'Khách có sẵn',
      customerEmail: null,
      customerPhone: null,
      serviceCode: 'soi_da',
      serviceName: 'Soi da',
      durationMinutes: Math.round((data.endsAt.getTime() - data.startsAt.getTime()) / 60000),
      servicePrepare: [],
      seat: 1,
      status: 'confirmed',
      note: null,
      cancelReason: null,
      cancelledBy: null,
      cancelledAt: null,
      source: 'chatbot',
      googleEventId: null,
      calendarStatus: 'skipped',
      reminderSentAt: null,
      scheduledAt: new Date(data.startsAt.getTime() - 7 * DAY_MS),
      createdAt: this.now(),
      updatedAt: this.now(),
      ...data,
      id: String(this.nextId++),
    });
    this.appointments.push(item);
    return item;
  }

  byCode(code: string): Appointment | undefined {
    return this.appointments.find((item) => item.code === code);
  }

  /** Như byCode nhưng ném lỗi khi không có (bộ test cần lịch đó phải tồn tại). */
  get(code: string): Appointment {
    const found = this.byCode(code);
    if (!found) throw new Error(`Không có lịch ${code}`);
    return found;
  }

  async transaction<T>(work: (tx: AppointmentTx) => Promise<T>): Promise<T> {
    const run = async () => {
      const snapshot = {
        appointments: this.appointments.map(cloneAppointment),
        outbox: this.outbox.map((item) => ({ ...item })),
        nextId: this.nextId,
        nextOutboxId: this.nextOutboxId,
      };
      try {
        return await work(this.tx());
      } catch (error) {
        this.appointments = snapshot.appointments;
        this.outbox = snapshot.outbox;
        this.nextId = snapshot.nextId;
        this.nextOutboxId = snapshot.nextOutboxId;
        throw error;
      }
    };
    const result = this.queue.then(run, run);
    this.queue = result.catch(() => undefined);
    return result;
  }

  busy(from: Date, to: Date): Appointment[] {
    return this.appointments
      .filter((item) => item.status === 'confirmed' && overlaps(item.startsAt, item.endsAt, from, to))
      .map(cloneAppointment);
  }

  private tx(): AppointmentTx {
    return {
      lockDay: async (date) => {
        this.locks.push(`day:${date}`);
      },
      lockCustomer: async (customerCode) => {
        this.locks.push(`customer:${customerCode}`);
      },
      findBusy: async (from, to) => this.busy(from, to),
      findSameBooking: async (customerCode, serviceCode, startsAt) =>
        this.appointments.find(
          (item) =>
            item.customerCode === customerCode &&
            item.serviceCode === serviceCode &&
            item.status === 'confirmed' &&
            item.startsAt.getTime() === startsAt.getTime(),
        ) ?? null,
      countActive: async (customerCode, now) =>
        this.appointments.filter(
          (item) =>
            item.customerCode === customerCode &&
            item.status === 'confirmed' &&
            item.startsAt.getTime() > now.getTime(),
        ).length,
      findCustomerOverlap: async (customerCode, startsAt, endsAt, excludeId) =>
        this.appointments.find(
          (item) =>
            item.customerCode === customerCode &&
            item.status === 'confirmed' &&
            item.id !== excludeId &&
            overlaps(item.startsAt, item.endsAt, startsAt, endsAt),
        ) ?? null,
      maxCodeNumber: async (date) => {
        if (this.maxCodeOverride !== null) return this.maxCodeOverride;
        const pattern = new RegExp(sameDayCodePattern(date));
        return this.appointments
          .filter((item) => pattern.test(item.code))
          .reduce((max, item) => Math.max(max, numberOfCode(item.code) ?? 0), 0);
      },
      insert: async (data: NewAppointment) => {
        if (this.byCode(data.code)) throw new AppointmentCodeTakenError(data.code);
        const now = this.now();
        const item = Object.assign(new Appointment(), {
          ...data,
          id: String(this.nextId++),
          createdAt: now,
          updatedAt: now,
        });
        this.appointments.push(item);
        return cloneAppointment(item);
      },
      lockByCode: async (code, customerCode) => {
        this.locks.push(`row:${code}`);
        const found = this.appointments.find(
          (item) => item.code === code && (customerCode === undefined || item.customerCode === customerCode),
        );
        return found ? cloneAppointment(found) : null;
      },
      save: async (appointment) => {
        const index = this.appointments.findIndex((item) => item.id === appointment.id);
        const saved = cloneAppointment({ ...appointment, updatedAt: this.now() } as Appointment);
        if (index < 0) this.appointments.push(saved);
        else this.appointments[index] = saved;
        return cloneAppointment(saved);
      },
      enqueueNotification: async (kind: OutboxKind, appointmentCode: string, payload: OutboxPayload) => {
        this.outbox.push({
          id: String(this.nextOutboxId++),
          appointmentCode,
          kind,
          payload,
          status: 'pending',
          attempts: 0,
          lastError: null,
        });
      },
      // Viết lại điều kiện của câu SQL (không gọi isReminderDue) để bộ test so được hai bên.
      lockReminderCandidates: async (now, limit) =>
        this.appointments
          .filter(
            (item) =>
              item.status === 'confirmed' &&
              item.reminderSentAt === null &&
              item.startsAt.getTime() > now.getTime() &&
              item.startsAt.getTime() <= now.getTime() + DAY_MS &&
              item.scheduledAt.getTime() < item.startsAt.getTime() - DAY_MS,
          )
          .sort((a, b) => a.startsAt.getTime() - b.startsAt.getTime())
          .slice(0, limit)
          .map(cloneAppointment),
    };
  }
}

export class InMemoryAppointmentStore extends AppointmentStore {
  constructor(readonly db: InMemoryBookingDb) {
    super();
  }

  transaction<T>(work: (tx: AppointmentTx) => Promise<T>): Promise<T> {
    return this.db.transaction(work);
  }

  async findBusy(from: Date, to: Date): Promise<Appointment[]> {
    return this.db.busy(from, to);
  }

  async listByCustomer(customerCode: string, limit: number): Promise<Appointment[]> {
    return this.db.appointments
      .filter((item) => item.customerCode === customerCode)
      .sort((a, b) => b.startsAt.getTime() - a.startsAt.getTime())
      .slice(0, limit)
      .map(cloneAppointment);
  }

  async findByCode(code: string, customerCode?: string): Promise<Appointment | null> {
    const found = this.db.appointments.find(
      (item) => item.code === code && (customerCode === undefined || item.customerCode === customerCode),
    );
    return found ? cloneAppointment(found) : null;
  }

  async listStartingBetween(from: Date, to: Date): Promise<Appointment[]> {
    return this.db.appointments
      .filter((item) => item.startsAt >= from && item.startsAt < to)
      .sort((a, b) => a.startsAt.getTime() - b.startsAt.getTime() || a.seat - b.seat || a.code.localeCompare(b.code))
      .map(cloneAppointment);
  }
}

export class InMemoryOutboxStore extends OutboxStore {
  failures: { id: string; error: string }[] = [];
  commits = 0;
  rollbacks = 0;

  constructor(readonly db: InMemoryBookingDb) {
    super();
  }

  async claimPending(limit: number): Promise<OutboxBatch> {
    const rows = this.db.outbox
      .filter((item) => item.status === 'pending')
      .slice(0, limit)
      .map((item) => ({ id: item.id, appointmentCode: item.appointmentCode, kind: item.kind, payload: item.payload }));
    const marked: string[] = [];
    return {
      rows,
      markPublished: async (row) => {
        marked.push(row.id);
      },
      commit: async () => {
        this.commits += 1;
        for (const item of this.db.outbox) if (marked.includes(item.id)) item.status = 'published';
      },
      rollback: async () => {
        this.rollbacks += 1;
      },
    };
  }

  async recordFailure(id: string, error: string): Promise<void> {
    this.failures.push({ id, error });
    const item = this.db.outbox.find((row) => row.id === id);
    if (item) {
      item.attempts += 1;
      item.lastError = error;
    }
  }
}
