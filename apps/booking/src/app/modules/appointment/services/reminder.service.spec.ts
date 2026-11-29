import { customer, FakeClock, FakeSettings, rulesOf } from '../testing/fixtures';
import { InMemoryAppointmentStore, InMemoryBookingDb } from '../testing/in-memory.store';
import { AppointmentWriter } from './appointment-writer.service';
import { BookingService } from './booking.service';
import { ReminderService } from './reminder.service';

const at = (date: string, time: string) => `${date}T${time}:00+07:00`;

const setup = () => {
  // Đặt lịch lúc Thứ Hai 30/11 08:00: lịch ngày 02/12 được đặt trước giờ hẹn hơn 24 giờ.
  const clock = new FakeClock(new Date(at('2026-11-30', '08:00')));
  const db = new InMemoryBookingDb(() => clock.now());
  const store = new InMemoryAppointmentStore(db);
  const writer = new AppointmentWriter();
  const settings = new FakeSettings(rulesOf());
  const booking = new BookingService(store, writer, settings.asGateway(), clock);
  const reminders = new ReminderService(store, writer, clock, settings.asGateway());
  const book = (code: string, startsAt: string) =>
    booking.create({ ...customer(code), serviceCode: 'soi_da', startsAt });
  return { clock, db, settings, booking, reminders, book };
};

const reminderRows = (db: InMemoryBookingDb) => db.outbox.filter((row) => row.kind === 'reminder');

describe('ReminderService: nhắc lịch', () => {
  it('thư nhắc có tên phòng theo ghế; chưa đọc được Cài đặt thì vẫn nhắc, chỉ không có tên phòng', async () => {
    const { clock, db, settings, reminders, book } = setup();
    const first = await book('KH0001', at('2026-12-02', '10:00'));
    const second = await book('KH0002', at('2026-12-02', '10:00'));

    clock.set(at('2026-12-01', '10:15'));
    settings.rules = null;
    await expect(reminders.sendDueReminders()).resolves.toBe(2);
    const payloadOf = (code: string) => reminderRows(db).find((row) => row.appointmentCode === code)?.payload;
    expect(payloadOf(first.code)).toMatchObject({ kind: 'reminder', roomName: null });

    settings.rules = rulesOf();
    db.get(second.code).reminderSentAt = null;
    await reminders.sendDueReminders();
    expect(
      reminderRows(db)
        .filter((row) => row.appointmentCode === second.code)
        .at(-1)?.payload,
    ).toMatchObject({
      roomName: 'Phòng tư vấn 2',
    });
  });

  it('nhắc lịch bắt đầu trong 24 giờ tới, ghi reminder_sent_at và thư reminder; lượt sau không nhắc lại', async () => {
    const { clock, db, reminders, book } = setup();
    const due = await book('KH0001', at('2026-12-02', '10:00'));
    await book('KH0002', at('2026-12-03', '10:00')); // còn hơn 24 giờ

    clock.set(at('2026-12-01', '10:15'));
    await expect(reminders.sendDueReminders()).resolves.toBe(1);
    expect(reminderRows(db)).toEqual([
      expect.objectContaining({ appointmentCode: due.code, payload: expect.objectContaining({ kind: 'reminder' }) }),
    ]);
    expect(db.byCode(due.code)?.reminderSentAt?.toISOString()).toBe(new Date(at('2026-12-01', '10:15')).toISOString());

    await expect(reminders.sendDueReminders()).resolves.toBe(0);
    expect(reminderRows(db)).toHaveLength(1);
  });

  it('đặt sát giờ (không trước giờ hẹn hơn 24 giờ): không nhắc, thư xác nhận đã đủ', async () => {
    const { clock, db, reminders, book } = setup();
    clock.set(at('2026-12-01', '12:00'));
    await book('KH0001', at('2026-12-02', '10:00'));

    clock.set(at('2026-12-01', '12:15'));
    await expect(reminders.sendDueReminders()).resolves.toBe(0);
    expect(reminderRows(db)).toEqual([]);
  });

  it('đổi giờ đặt lại reminder_sent_at: lịch được nhắc lại theo giờ mới nếu đổi trước giờ hẹn mới hơn 24 giờ', async () => {
    const { clock, db, booking, reminders, book } = setup();
    const created = await book('KH0001', at('2026-12-01', '18:00'));
    clock.set(at('2026-11-30', '18:15'));
    await reminders.sendDueReminders();
    expect(reminderRows(db)).toHaveLength(1);

    clock.set(at('2026-11-30', '19:00'));
    await booking.reschedule({ ...customer('KH0001'), code: created.code, startsAt: at('2026-12-03', '18:00') });
    expect(db.byCode(created.code)?.reminderSentAt).toBeNull();

    clock.set(at('2026-12-02', '18:15'));
    await expect(reminders.sendDueReminders()).resolves.toBe(1);
    expect(reminderRows(db).map((row) => row.payload.startsAt)).toEqual([
      at('2026-12-01', '18:00'),
      at('2026-12-03', '18:00'),
    ]);
  });

  it('lịch đã huỷ hoặc khách không có email: không có thư nhắc', async () => {
    const { clock, db, booking, reminders, book } = setup();
    const cancelled = await book('KH0001', at('2026-12-02', '10:00'));
    await booking.cancel({ ...customer('KH0001'), code: cancelled.code, reason: 'Bận việc' });
    await booking.create({
      ...customer('KH0002', { customerEmail: null }),
      serviceCode: 'soi_da',
      startsAt: at('2026-12-02', '11:00'),
    });

    clock.set(at('2026-12-01', '11:15'));
    await expect(reminders.sendDueReminders()).resolves.toBe(1); // lịch không email vẫn được đánh dấu đã nhắc
    expect(reminderRows(db)).toEqual([]);
  });
});
