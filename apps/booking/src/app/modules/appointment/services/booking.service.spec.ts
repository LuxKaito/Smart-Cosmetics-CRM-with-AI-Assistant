import { BookingCreateTcpRequest } from '@common/interfaces/tcp/booking';
import { customer, errorOf, FakeClock, FakeSettings, rulesOf } from '../testing/fixtures';
import { InMemoryAppointmentStore, InMemoryBookingDb } from '../testing/in-memory.store';
import { AppointmentWriter } from './appointment-writer.service';
import { BookingService } from './booking.service';

// Đồng hồ cố định: Thứ Ba 01/12/2026 08:00 giờ Việt Nam. Ngày hẹn chính: Thứ Tư 02/12.
const NOW = '2026-12-01T08:00:00+07:00';
const DAY = '2026-12-02';
const at = (time: string, date = DAY) => `${date}T${time}:00+07:00`;

const setup = (rules = rulesOf()) => {
  const clock = new FakeClock(new Date(NOW));
  const db = new InMemoryBookingDb(() => clock.now());
  const settings = new FakeSettings(rules);
  const service = new BookingService(
    new InMemoryAppointmentStore(db),
    new AppointmentWriter(),
    settings.asGateway(),
    clock,
  );
  const book = (code: string, startsAt: string, overrides: Partial<BookingCreateTcpRequest> = {}) =>
    service.create({ ...customer(code), serviceCode: 'soi_da', startsAt, ...overrides });
  return { clock, db, settings, service, book };
};

describe('BookingService: dịch vụ và giờ trống', () => {
  it('services: chỉ dịch vụ active, kèm câu dặn chuẩn bị', async () => {
    const { service } = setup();
    expect((await service.services()).map((item) => item.code)).toEqual(['soi_da', 'tu_van_routine']);
  });

  it('slots theo ghế: lịch dài chồng hai lịch ngắn nối tiếp trên một ghế vẫn còn ghế kia', async () => {
    const { db, service } = setup();
    db.seed({ code: 'LH-20261202-001', seat: 1, startsAt: new Date(at('09:00')), endsAt: new Date(at('09:30')) });
    db.seed({ code: 'LH-20261202-002', seat: 1, startsAt: new Date(at('09:30')), endsAt: new Date(at('10:00')) });
    db.seed({
      code: 'LH-20261202-003',
      seat: 2,
      serviceCode: 'tu_van_routine',
      startsAt: new Date(at('09:00')),
      endsAt: new Date(at('09:45')),
    });

    const result = await service.slots({ service: 'tu_van_routine', date: DAY });
    const slot = (time: string) => result.slots.find((item) => item.startsAt === at(time));

    expect(result.service).toMatchObject({ code: 'tu_van_routine', minutes: 45 });
    expect(slot('09:00')?.available).toBe(false); // hai ghế đều bận lúc 09:00
    expect(slot('09:30')?.available).toBe(false); // ghế 1 bận tới 10:00, ghế 2 bận tới 09:45
    expect(slot('10:00')).toEqual({ startsAt: at('10:00'), endsAt: at('10:45'), available: true });
  });

  it('slots: ngày ngoài phạm vi trả rỗng; ngày không có thật là VALIDATION_ERROR; dịch vụ tạm ngừng 404', async () => {
    const { service } = setup();
    expect((await service.slots({ service: 'soi_da', date: '2026-12-31' })).slots).toEqual([]);
    expect(await errorOf(service.slots({ service: 'soi_da', date: '2026-02-30' }))).toMatchObject({
      code: 'VALIDATION_ERROR',
      statusCode: 400,
    });
    expect(await errorOf(service.slots({ service: 'tam_ngung', date: DAY }))).toMatchObject({
      code: 'SERVICE_NOT_FOUND',
      statusCode: 404,
    });
  });

  it('chưa từng đọc được cài đặt: SETTINGS_UNAVAILABLE 503', async () => {
    const { service, settings, book } = setup();
    settings.rules = null;
    expect(await errorOf(service.slots({ service: 'soi_da', date: DAY }))).toMatchObject({
      code: 'SETTINGS_UNAVAILABLE',
      statusCode: 503,
    });
    expect(await errorOf(book('KH0001', at('10:00')))).toMatchObject({ code: 'SETTINGS_UNAVAILABLE' });
  });
});

describe('BookingService.create', () => {
  it('đặt được: mã LH-YYYYMMDD-001, ghế 1, chụp tên / thời lượng / câu dặn, một thư confirmed trong outbox', async () => {
    const { db, book } = setup();
    const created = await book('KH0001', at('14:00'), { note: '  da nhạy cảm ', source: 'chatbot' });

    expect(created).toMatchObject({
      code: 'LH-20261202-001',
      serviceName: 'Soi da & tư vấn 1:1',
      durationMinutes: 30,
      startsAt: at('14:00'),
      endsAt: at('14:30'),
      status: 'confirmed',
      note: 'da nhạy cảm',
      source: 'chatbot',
      canCancel: true,
    });
    const stored = db.get('LH-20261202-001');
    expect(stored).toMatchObject({ seat: 1, servicePrepare: ['Không trang điểm'], calendarStatus: 'skipped' });
    expect(stored.scheduledAt.toISOString()).toBe(new Date(NOW).toISOString());
    expect(db.outbox).toHaveLength(1);
    expect(db.outbox[0]).toMatchObject({ kind: 'confirmed', appointmentCode: 'LH-20261202-001', status: 'pending' });
    expect(db.outbox[0].payload).toMatchObject({ email: 'kh0001@example.test', startsAt: at('14:00') });
    // Khoá khách trước, khoá ngày sau (thứ tự khoá cố định).
    expect(db.locks).toEqual(['customer:KH0001', 'day:2026-12-02']);
  });

  it('route của khách: có tên phòng, không lộ ghế / mã khách; thư confirmed có tên phòng, nguồn web', async () => {
    const { db, book } = setup();
    const created = await book('KH0001', at('10:00'));
    expect(created.roomName).toBe('Phòng tư vấn 1');
    expect(created).not.toHaveProperty('seat');
    expect(created).not.toHaveProperty('customerCode');
    expect(db.outbox[0].payload).toMatchObject({ source: 'web', roomName: 'Phòng tư vấn 1' });
  });

  it('gọi lặp cùng khách, cùng dịch vụ, cùng giờ: trả lịch đã có kèm alreadyBooked, không ghi thư lần hai', async () => {
    const { db, book } = setup();
    const first = await book('KH0001', at('14:00'));
    const again = await book('KH0001', at('14:00'));

    expect(first.alreadyBooked).toBe(false);
    expect(again.alreadyBooked).toBe(true);
    expect(again.code).toBe(first.code);
    expect(db.appointments).toHaveLength(1);
    expect(db.outbox).toHaveLength(1);
  });

  it('đã đủ lịch: đặt lại đúng lịch đang có vẫn trả lịch đó (alreadyBooked), giờ khác thì BOOKING_LIMIT_REACHED', async () => {
    const { db, book } = setup();
    const first = await book('KH0001', at('10:00'));
    await book('KH0001', at('11:00'));

    await expect(book('KH0001', at('10:00'))).resolves.toMatchObject({ code: first.code, alreadyBooked: true });
    expect(await errorOf(book('KH0001', at('15:00')))).toMatchObject({ code: 'BOOKING_LIMIT_REACHED' });
    expect(db.appointments).toHaveLength(2);
    expect(db.outbox).toHaveLength(2);
  });

  it('lịch cũ đã huỷ: đặt lại cùng giờ tạo lịch mới, alreadyBooked false', async () => {
    const { db, book, service } = setup();
    const first = await book('KH0001', at('14:00'));
    await service.cancel({ ...customer('KH0001'), code: first.code, reason: 'Bận việc' });

    const again = await book('KH0001', at('14:00'));
    expect(again.code).not.toBe(first.code);
    expect(again.alreadyBooked).toBe(false);
    expect(db.appointments).toHaveLength(2);
  });

  it('hai phòng tư vấn: khách thứ hai vào ghế 2, khách thứ ba SLOT_UNAVAILABLE 409', async () => {
    const { db, book } = setup();
    await book('KH0001', at('14:00'));
    await book('KH0002', at('14:00'));

    expect(db.byCode('LH-20261202-002')?.seat).toBe(2);
    expect(await errorOf(book('KH0003', at('14:00')))).toMatchObject({
      code: 'SLOT_UNAVAILABLE',
      statusCode: 409,
      details: { reason: 'SLOT_TAKEN' },
    });
    // Lỗi thì không ghi gì: không lịch, không thư.
    expect(db.appointments).toHaveLength(2);
    expect(db.outbox).toHaveLength(2);
  });

  it('lead time: trước now + leadMinutes là BOOKING_TOO_LATE 422; giờ đã qua cũng vậy', async () => {
    const { book } = setup();
    expect(await errorOf(book('KH0001', at('09:30', '2026-12-01')))).toMatchObject({
      code: 'BOOKING_TOO_LATE',
      statusCode: 422,
      details: { reason: 'TOO_SOON', leadMinutes: 120 },
    });
    expect(await errorOf(book('KH0001', at('10:00', '2026-11-30')))).toMatchObject({
      code: 'BOOKING_TOO_LATE',
      details: { reason: 'PAST' },
    });
    await expect(book('KH0001', at('10:00', '2026-12-01'))).resolves.toMatchObject({ code: 'LH-20261201-001' });
  });

  it('maxDaysAhead: ngày thứ 15 không nhận (SLOT_UNAVAILABLE 422, TOO_FAR); ngày thứ 14 nhận', async () => {
    const { book } = setup();
    expect(await errorOf(book('KH0001', at('10:00', '2026-12-16')))).toMatchObject({
      code: 'SLOT_UNAVAILABLE',
      statusCode: 422,
      details: { reason: 'TOO_FAR', maxDaysAhead: 14 },
    });
    await expect(book('KH0001', at('10:00', '2026-12-15'))).resolves.toBeDefined();
  });

  it('ngoài giờ, lệch khung, kết thúc sau giờ đóng: SLOT_UNAVAILABLE 422 OUTSIDE_HOURS', async () => {
    const { book } = setup();
    for (const time of ['08:30', '14:10', '19:45']) {
      expect(await errorOf(book('KH0001', at(time)))).toMatchObject({
        code: 'SLOT_UNAVAILABLE',
        statusCode: 422,
        details: { reason: 'OUTSIDE_HOURS' },
      });
    }
  });

  it('maxActivePerCustomer: lịch thứ ba sắp tới là BOOKING_LIMIT_REACHED 422; lịch đã huỷ không tính', async () => {
    const { book, service } = setup();
    const first = await book('KH0001', at('10:00'));
    await book('KH0001', at('11:00'));

    expect(await errorOf(book('KH0001', at('12:00')))).toMatchObject({
      code: 'BOOKING_LIMIT_REACHED',
      statusCode: 422,
      details: { reason: 'TOO_MANY', maxActivePerCustomer: 2 },
    });
    await service.cancel({ ...customer('KH0001'), code: first.code, reason: 'Bận việc' });
    await expect(book('KH0001', at('12:00'))).resolves.toBeDefined();
  });

  it('cùng khách không đặt hai lịch chồng giờ (khác dịch vụ): SLOT_UNAVAILABLE 409 OVERLAP_SELF', async () => {
    const { book } = setup();
    await book('KH0001', at('14:00'));
    expect(await errorOf(book('KH0001', at('14:00'), { serviceCode: 'tu_van_routine' }))).toMatchObject({
      code: 'SLOT_UNAVAILABLE',
      statusCode: 409,
      details: { reason: 'OVERLAP_SELF' },
    });
    // Nối tiếp (14:30) thì được.
    await expect(book('KH0001', at('14:30'), { serviceCode: 'tu_van_routine' })).resolves.toBeDefined();
  });

  it('dịch vụ không có hoặc tạm ngừng: SERVICE_NOT_FOUND 404', async () => {
    const { book } = setup();
    expect(await errorOf(book('KH0001', at('10:00'), { serviceCode: 'massage' }))).toMatchObject({
      code: 'SERVICE_NOT_FOUND',
      statusCode: 404,
    });
    expect(await errorOf(book('KH0001', at('10:00'), { serviceCode: 'tam_ngung' }))).toMatchObject({
      code: 'SERVICE_NOT_FOUND',
    });
  });

  it('khách không có email: lịch vẫn đặt được, không có dòng outbox', async () => {
    const { db, book } = setup();
    await book('KH0001', at('10:00'), { customerEmail: null });
    expect(db.appointments).toHaveLength(1);
    expect(db.outbox).toEqual([]);
  });
});

describe('BookingService: sinh mã lịch', () => {
  it('đánh số theo ngày hẹn, mỗi ngày bắt đầu lại từ 001; lịch đã huỷ vẫn giữ số', async () => {
    const { book, service } = setup();
    const a = await book('KH0001', at('10:00', '2026-12-05'));
    const b = await book('KH0002', at('15:00', '2026-12-05'));
    const c = await book('KH0001', at('10:00', '2026-12-06'));
    expect([a.code, b.code, c.code]).toEqual(['LH-20261205-001', 'LH-20261205-002', 'LH-20261206-001']);

    await service.cancel({ ...customer('KH0002'), code: b.code, reason: 'Đổi ý' });
    expect((await book('KH0003', at('16:00', '2026-12-05'))).code).toBe('LH-20261205-003');
  });

  it('lấy số lớn nhất của ngày, xét chung mã LB cũ của chatbot', async () => {
    const { db, book } = setup();
    db.seed({
      code: 'LB-20261205-002',
      status: 'cancelled',
      startsAt: new Date(at('18:00', '2026-12-05')),
      endsAt: new Date(at('18:30', '2026-12-05')),
    });
    expect((await book('KH0001', at('10:00', '2026-12-05'))).code).toBe('LH-20261205-003');
  });

  it('trùng mã (có mã ghi ngoài service, số lớn nhất đọc được đã cũ): thử số kế tiếp', async () => {
    const { db, book } = setup();
    db.seed({
      code: 'LH-20261205-001',
      startsAt: new Date(at('18:00', '2026-12-05')),
      endsAt: new Date(at('18:30', '2026-12-05')),
    });
    db.maxCodeOverride = 0;
    expect((await book('KH0001', at('10:00', '2026-12-05'))).code).toBe('LH-20261205-002');
  });
});

describe('BookingService: đổi giờ, huỷ, xem', () => {
  it('đổi giờ giữ mã, đặt lại reminder_sent_at, thư rescheduled kèm giờ cũ; giờ cũ được giải phóng', async () => {
    const { db, book, service } = setup(rulesOf({ consultants: 1 }));
    const created = await book('KH0001', at('10:00'));
    db.get(created.code).reminderSentAt = new Date(NOW);

    const moved = await service.reschedule({
      ...customer('KH0001'),
      code: created.code.toLowerCase(),
      startsAt: at('15:30'),
    });

    expect(moved).toMatchObject({ code: created.code, startsAt: at('15:30'), endsAt: at('16:00') });
    expect(db.byCode(created.code)).toMatchObject({ reminderSentAt: null, seat: 1 });
    expect(db.outbox.map((row) => row.kind)).toEqual(['confirmed', 'rescheduled']);
    expect(db.outbox[1].payload).toMatchObject({
      startsAt: at('15:30'),
      previousStartsAt: at('10:00'),
      previousEndsAt: at('10:30'),
    });
    await expect(book('KH0002', at('10:00'))).resolves.toMatchObject({ startsAt: at('10:00') });
  });

  it('đổi sang giờ chồng lên chính giờ cũ (một phòng tư vấn): lịch không tự chặn mình', async () => {
    const { book, service } = setup(rulesOf({ consultants: 1 }));
    const created = await book('KH0001', at('10:00'), { serviceCode: 'tu_van_routine' });
    await expect(
      service.reschedule({ ...customer('KH0001'), code: created.code, startsAt: at('10:30') }),
    ).resolves.toMatchObject({ startsAt: at('10:30'), endsAt: at('11:15') });
  });

  it('đổi sang đúng giờ cũ: không ghi gì, không gửi thư lần hai', async () => {
    const { db, book, service } = setup();
    const created = await book('KH0001', at('10:00'));
    await service.reschedule({ ...customer('KH0001'), code: created.code, startsAt: at('10:00') });
    expect(db.outbox).toHaveLength(1);
  });

  it('đổi giờ: lịch của khách khác 404; quá sát giờ 422 TOO_LATE; giờ mới hết chỗ 409', async () => {
    const { clock, book, service } = setup(rulesOf({ consultants: 1 }));
    const mine = await book('KH0001', at('10:00'));
    await book('KH0002', at('11:00'));

    expect(
      await errorOf(service.reschedule({ ...customer('KH0002'), code: mine.code, startsAt: at('12:00') })),
    ).toMatchObject({ code: 'APPOINTMENT_NOT_FOUND', statusCode: 404 });
    expect(
      await errorOf(service.reschedule({ ...customer('KH0001'), code: mine.code, startsAt: at('11:00') })),
    ).toMatchObject({ code: 'SLOT_UNAVAILABLE', statusCode: 409, details: { reason: 'SLOT_TAKEN' } });

    clock.set(at('08:30'));
    expect(
      await errorOf(service.reschedule({ ...customer('KH0001'), code: mine.code, startsAt: at('15:00') })),
    ).toMatchObject({ code: 'BOOKING_TOO_LATE', statusCode: 422, details: { reason: 'TOO_LATE' } });
  });

  it('huỷ: cancelled_by = customer, thư cancelled kèm lý do; huỷ lần hai 409, không thêm thư', async () => {
    const { db, book, service } = setup();
    const created = await book('KH0001', at('10:00'));
    const cancelled = await service.cancel({ ...customer('KH0001'), code: created.code, reason: '  Bận đột xuất ' });

    expect(cancelled).toMatchObject({
      status: 'cancelled',
      cancelReason: 'Bận đột xuất',
      cancelledBy: 'customer',
      canCancel: false,
    });
    expect(db.outbox[1].payload).toMatchObject({
      kind: 'cancelled',
      cancelReason: 'Bận đột xuất',
      cancelledBy: 'customer',
    });
    expect(
      await errorOf(service.cancel({ ...customer('KH0001'), code: created.code, reason: 'Lần nữa' })),
    ).toMatchObject({ code: 'INVALID_APPOINTMENT_STATUS', statusCode: 409, details: { reason: 'NOT_ACTIVE' } });
    expect(db.outbox).toHaveLength(2);
    expect(await errorOf(service.cancel({ ...customer('KH0001'), code: created.code, reason: '   ' }))).toMatchObject({
      code: 'VALIDATION_ERROR',
    });
  });

  it('huỷ quá sát giờ: BOOKING_TOO_LATE 422', async () => {
    const { clock, book, service } = setup();
    const created = await book('KH0001', at('10:00', '2026-12-01'));
    clock.set(at('09:00', '2026-12-01'));
    expect(
      await errorOf(service.cancel({ ...customer('KH0001'), code: created.code, reason: 'Bận việc' })),
    ).toMatchObject({ code: 'BOOKING_TOO_LATE', statusCode: 422 });
  });

  it('get / my.list chỉ thấy lịch của chính khách, mới nhất trước; catalog tắt vẫn xem được nhưng không cho đổi', async () => {
    const { settings, book, service } = setup();
    const early = await book('KH0001', at('10:00'));
    const late = await book('KH0001', at('10:00', '2026-12-03'));
    await book('KH0002', at('11:00'));

    expect((await service.myList(customer('KH0001'))).items.map((item) => item.code)).toEqual([late.code, early.code]);
    expect(await errorOf(service.get({ ...customer('KH0002'), code: early.code }))).toMatchObject({
      code: 'APPOINTMENT_NOT_FOUND',
    });
    settings.rules = null;
    expect(await service.get({ ...customer('KH0001'), code: early.code })).toMatchObject({
      code: early.code,
      canReschedule: false,
    });
  });
});
