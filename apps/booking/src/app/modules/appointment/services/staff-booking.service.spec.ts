import { BookingStaffUpdateTcpRequest } from '@common/interfaces/tcp/booking';
import { customer, errorOf, FakeClock, FakeSettings, rulesOf, staffActor } from '../testing/fixtures';
import { InMemoryAppointmentStore, InMemoryBookingDb } from '../testing/in-memory.store';
import { AppointmentWriter } from './appointment-writer.service';
import { BookingService } from './booking.service';
import { StaffBookingService } from './staff-booking.service';

const NOW = '2026-12-01T08:00:00+07:00';
const DAY = '2026-12-02';
const at = (time: string, date = DAY) => `${date}T${time}:00+07:00`;

const setup = (rules = rulesOf()) => {
  const clock = new FakeClock(new Date(NOW));
  const db = new InMemoryBookingDb(() => clock.now());
  const settings = new FakeSettings(rules).asGateway();
  const store = new InMemoryAppointmentStore(db);
  const writer = new AppointmentWriter();
  const customers = new BookingService(store, writer, settings, clock);
  const staff = new StaffBookingService(store, writer, settings, clock);
  const book = (code: string, startsAt: string) =>
    customers.create({ ...customer(code), serviceCode: 'soi_da', startsAt });
  const update = (request: Omit<BookingStaffUpdateTcpRequest, 'source' | 'actor'>) =>
    staff.update({ ...request, source: 'staff', actor: staffActor });
  return { clock, db, staff, book, update };
};

describe('StaffBookingService.list', () => {
  it('mọi lịch (mọi trạng thái) bắt đầu trong ngày theo giờ Việt Nam, giờ tăng dần', async () => {
    const { staff, book, update } = setup();
    const late = await book('KH0001', at('15:00'));
    const early = await book('KH0002', at('09:00'));
    await book('KH0003', at('09:00', '2026-12-03'));
    await update({ code: late.code, action: 'cancel', reason: 'Chuyên viên nghỉ' });

    const result = await staff.list({ date: DAY, actor: staffActor });
    expect(result.date).toBe(DAY);
    expect(result.items.map((item) => [item.code, item.status])).toEqual([
      [early.code, 'confirmed'],
      [late.code, 'cancelled'],
    ]);
    expect(await errorOf(staff.list({ date: '2026-02-30', actor: staffActor }))).toMatchObject({
      code: 'VALIDATION_ERROR',
    });
  });
});

describe('StaffBookingService.update', () => {
  it('complete / no_show chỉ từ giờ hẹn trở đi; không gửi thư; gọi lặp không đổi gì', async () => {
    const { clock, db, book, update } = setup();
    const created = await book('KH0001', at('10:00'));

    expect(await errorOf(update({ code: created.code, action: 'complete' }))).toMatchObject({
      code: 'INVALID_APPOINTMENT_STATUS',
      statusCode: 409,
      details: { reason: 'TOO_EARLY' },
    });

    clock.set(at('10:00'));
    await expect(update({ code: created.code, action: 'complete' })).resolves.toMatchObject({ status: 'completed' });
    await expect(update({ code: created.code, action: 'complete' })).resolves.toMatchObject({ status: 'completed' });
    expect(await errorOf(update({ code: created.code, action: 'no_show' }))).toMatchObject({
      code: 'INVALID_APPOINTMENT_STATUS',
      details: { reason: 'NOT_ACTIVE' },
    });
    expect(db.outbox.map((row) => row.kind)).toEqual(['confirmed']);
  });

  it('no_show trên lịch đã huỷ: 409; mã lạ: 404', async () => {
    const { clock, book, update } = setup();
    const created = await book('KH0001', at('10:00'));
    await update({ code: created.code, action: 'cancel', reason: 'Khách gọi huỷ' });
    clock.set(at('11:00'));

    expect(await errorOf(update({ code: created.code, action: 'no_show' }))).toMatchObject({ statusCode: 409 });
    expect(await errorOf(update({ code: 'LH-20991231-999', action: 'no_show' }))).toMatchObject({
      code: 'APPOINTMENT_NOT_FOUND',
      statusCode: 404,
    });
  });

  it('nhân viên huỷ được cả khi đã sát giờ: cancelled_by = staff, thư huỷ ghi rõ nhân viên huỷ', async () => {
    const { clock, db, book, update } = setup();
    const created = await book('KH0001', at('10:00'));
    clock.set(at('09:45'));

    const cancelled = await update({ code: created.code, action: 'cancel', reason: 'Chuyên viên nghỉ ốm' });
    expect(cancelled).toMatchObject({ status: 'cancelled', cancelledBy: 'staff', cancelReason: 'Chuyên viên nghỉ ốm' });
    expect(db.outbox[1].payload).toMatchObject({ kind: 'cancelled', cancelledBy: 'staff' });
    expect(await errorOf(update({ code: created.code, action: 'cancel', reason: '' }))).toMatchObject({
      code: 'VALIDATION_ERROR',
    });
  });

  it('nhân viên đổi giờ: bỏ lead time, giữ mã, đặt lại nhắc lịch, gửi thư; vẫn chặn giờ đã qua và hết ghế', async () => {
    const { db, book, update } = setup(rulesOf({ consultants: 1 }));
    const created = await book('KH0001', at('10:00'));
    db.get(created.code).reminderSentAt = new Date(NOW);
    await book('KH0002', at('11:00'));

    const moved = await update({
      code: created.code,
      action: 'reschedule',
      reason: 'Khách gọi đổi',
      startsAt: at('09:00', '2026-12-01'),
    });
    expect(moved).toMatchObject({ code: created.code, startsAt: at('09:00', '2026-12-01') });
    expect(db.byCode(created.code)?.reminderSentAt).toBeNull();
    expect(db.outbox.map((row) => row.kind)).toEqual(['confirmed', 'confirmed', 'rescheduled']);

    expect(
      await errorOf(
        update({ code: created.code, action: 'reschedule', reason: 'x y z', startsAt: at('07:00', '2026-12-01') }),
      ),
    ).toMatchObject({ code: 'BOOKING_TOO_LATE', details: { reason: 'PAST' } });
    expect(
      await errorOf(update({ code: created.code, action: 'reschedule', reason: 'x y z', startsAt: at('11:00') })),
    ).toMatchObject({ code: 'SLOT_UNAVAILABLE', statusCode: 409 });
    expect(
      await errorOf(update({ code: created.code, action: 'reschedule', reason: 'x y z', startsAt: 'mai' })),
    ).toMatchObject({ code: 'VALIDATION_ERROR' });
  });

  it('đổi lịch đã chốt kết quả: 409', async () => {
    const { clock, book, update } = setup();
    const created = await book('KH0001', at('10:00'));
    clock.set(at('10:30'));
    await update({ code: created.code, action: 'no_show' });

    expect(
      await errorOf(
        update({ code: created.code, action: 'reschedule', reason: 'Khách xin lại', startsAt: at('15:00') }),
      ),
    ).toMatchObject({ code: 'INVALID_APPOINTMENT_STATUS', statusCode: 409 });
  });
});
