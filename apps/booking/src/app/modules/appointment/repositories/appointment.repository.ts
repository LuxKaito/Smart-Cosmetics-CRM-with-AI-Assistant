import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource, EntityManager, LessThan, MoreThan, Not } from 'typeorm';
import { runInTransaction } from '../../../common/transaction.util';
import { APPOINTMENT_CODE_UNIQUE, Appointment } from '../entities/appointment.entity';
import { NotificationOutbox, OutboxKind, OutboxPayload } from '../entities/notification-outbox.entity';
import { sameDayCodePattern } from '../utils/appointment-code.util';
import { REMINDER_WINDOW_MS } from '../utils/reminder.util';
import { AppointmentCodeTakenError, AppointmentStore, AppointmentTx, NewAppointment } from './appointment.store';

const UNIQUE_VIOLATION = '23505';

/** Lỗi trùng chỉ mục duy nhất của mã lịch. TypeORM chép `code`, `constraint` của lỗi pg lên QueryFailedError. */
const isCodeCollision = (error: unknown): boolean => {
  const candidates = [error, (error as { driverError?: unknown })?.driverError];
  return candidates.some((item) => {
    const { code, constraint } = (item ?? {}) as { code?: string; constraint?: string };
    return code === UNIQUE_VIOLATION && constraint === APPOINTMENT_CODE_UNIQUE;
  });
};

/** Lịch `confirmed` chồng lên `[from, to)`: starts_at < to AND ends_at > from. */
const busyOf = (manager: EntityManager, from: Date, to: Date): Promise<Appointment[]> =>
  manager.find(Appointment, {
    where: { status: 'confirmed', startsAt: LessThan(to), endsAt: MoreThan(from) },
    order: { startsAt: 'ASC', seat: 'ASC' },
  });

/** Các lệnh của một transaction đang mở trên `manager` (EntityManager của QueryRunner). */
class TypeOrmAppointmentTx implements AppointmentTx {
  constructor(private readonly manager: EntityManager) {}

  async lockDay(date: string): Promise<void> {
    await this.manager.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`booking:${date}`]);
  }

  async lockCustomer(customerCode: string): Promise<void> {
    await this.manager.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`booking:customer:${customerCode}`]);
  }

  findBusy(from: Date, to: Date): Promise<Appointment[]> {
    return busyOf(this.manager, from, to);
  }

  findSameBooking(customerCode: string, serviceCode: string, startsAt: Date): Promise<Appointment | null> {
    return this.manager.findOne(Appointment, {
      where: { customerCode, serviceCode, startsAt, status: 'confirmed' },
    });
  }

  countActive(customerCode: string, now: Date): Promise<number> {
    return this.manager.count(Appointment, {
      where: { customerCode, status: 'confirmed', startsAt: MoreThan(now) },
    });
  }

  findCustomerOverlap(
    customerCode: string,
    startsAt: Date,
    endsAt: Date,
    excludeId?: string,
  ): Promise<Appointment | null> {
    return this.manager.findOne(Appointment, {
      where: {
        customerCode,
        status: 'confirmed',
        startsAt: LessThan(endsAt),
        endsAt: MoreThan(startsAt),
        ...(excludeId ? { id: Not(excludeId) } : {}),
      },
    });
  }

  async maxCodeNumber(date: string): Promise<number> {
    const rows: { n: number | string | null }[] = await this.manager.query(
      `SELECT coalesce(max(substring(code FROM '[0-9]+$')::int), 0) AS n FROM appointments WHERE code ~ $1`,
      [sameDayCodePattern(date)],
    );
    return Number(rows[0]?.n ?? 0);
  }

  /**
   * Lệnh INSERT lỗi làm hỏng cả transaction của PostgreSQL, nên chạy trong SAVEPOINT: trùng mã thì quay về savepoint,
   * transaction (đang giữ khoá ngày) dùng tiếp được để thử số kế tiếp.
   */
  async insert(data: NewAppointment): Promise<Appointment> {
    await this.manager.query('SAVEPOINT appointment_insert');
    try {
      const saved = await this.manager.save(this.manager.create(Appointment, data));
      await this.manager.query('RELEASE SAVEPOINT appointment_insert');
      return saved;
    } catch (error) {
      if (!isCodeCollision(error)) throw error;
      await this.manager.query('ROLLBACK TO SAVEPOINT appointment_insert');
      throw new AppointmentCodeTakenError(data.code);
    }
  }

  lockByCode(code: string, customerCode?: string): Promise<Appointment | null> {
    return this.manager.findOne(Appointment, {
      where: { code, ...(customerCode ? { customerCode } : {}) },
      lock: { mode: 'pessimistic_write' },
    });
  }

  save(appointment: Appointment): Promise<Appointment> {
    return this.manager.save(appointment);
  }

  async enqueueNotification(kind: OutboxKind, appointmentCode: string, payload: OutboxPayload): Promise<void> {
    await this.manager.insert(NotificationOutbox, { kind, appointmentCode, payload, status: 'pending' });
  }

  /** Câu SQL của luật isReminderDue (reminder.util.ts). SKIP LOCKED: hai bản booking chạy cùng lúc không nhắc trùng. */
  lockReminderCandidates(now: Date, limit: number): Promise<Appointment[]> {
    return this.manager
      .createQueryBuilder(Appointment, 'a')
      .where(`a.status = 'confirmed'`)
      .andWhere('a.reminderSentAt IS NULL')
      .andWhere('a.startsAt > :now', { now })
      .andWhere('a.startsAt <= :until', { until: new Date(now.getTime() + REMINDER_WINDOW_MS) })
      .andWhere(`a.scheduledAt < a.startsAt - interval '24 hours'`)
      .orderBy('a.startsAt', 'ASC')
      .addOrderBy('a.id', 'ASC')
      .limit(limit)
      .setLock('pessimistic_write')
      .setOnLocked('skip_locked')
      .getMany();
  }
}

/** Bảng appointments trên booking_db (TypeORM). */
@Injectable()
export class AppointmentRepository extends AppointmentStore {
  constructor(@InjectDataSource() private readonly dataSource: DataSource) {
    super();
  }

  transaction<T>(work: (tx: AppointmentTx) => Promise<T>): Promise<T> {
    return runInTransaction(this.dataSource, (manager) => work(new TypeOrmAppointmentTx(manager)));
  }

  findBusy(from: Date, to: Date): Promise<Appointment[]> {
    return busyOf(this.dataSource.manager, from, to);
  }

  listByCustomer(customerCode: string, limit: number): Promise<Appointment[]> {
    return this.dataSource.manager.find(Appointment, {
      where: { customerCode },
      order: { startsAt: 'DESC', id: 'DESC' },
      take: limit,
    });
  }

  findByCode(code: string, customerCode?: string): Promise<Appointment | null> {
    return this.dataSource.manager.findOne(Appointment, {
      where: { code, ...(customerCode ? { customerCode } : {}) },
    });
  }

  listStartingBetween(from: Date, to: Date): Promise<Appointment[]> {
    return this.dataSource.manager
      .createQueryBuilder(Appointment, 'a')
      .where('a.startsAt >= :from', { from })
      .andWhere('a.startsAt < :to', { to })
      .orderBy('a.startsAt', 'ASC')
      .addOrderBy('a.seat', 'ASC')
      .addOrderBy('a.code', 'ASC')
      .getMany();
  }
}
