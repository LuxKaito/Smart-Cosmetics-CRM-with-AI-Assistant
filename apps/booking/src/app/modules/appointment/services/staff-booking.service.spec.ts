import { BookingStaffCreateTcpRequest, BookingStaffUpdateTcpRequest } from '@common/interfaces/tcp/booking';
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
  const settings = new FakeSettings(rules);
  const store = new InMemoryAppointmentStore(db);
  const writer = new AppointmentWriter();
  const customers = new BookingService(store, writer, settings.asGateway(), clock);
  const staff = new StaffBookingService(store, writer, settings.asGateway(), clock);
  const book = (code: string, startsAt: string) =>
    customers.create({ ...customer(code), serviceCode: 'soi_da', startsAt });
  const update = (request: Omit<BookingStaffUpdateTcpRequest, 'source' | 'actor'>) =>
    staff.update({ ...request, source: 'staff', actor: staffActor });
  /** Nhân viên đặt hộ: thông tin khách như BFF tra được ở user-access. */
  const create = (
    request: Partial<Omit<BookingStaffCreateTcpRequest, 'source' | 'actor'>> & {
      customerCode: string;
      startsAt: string;
    },
  ) => {
    const { customerName, customerEmail, customerPhone } = customer(request.customerCode);
    return staff.create({
      serviceCode: 'soi_da',
      customerName,
      customerEmail,
      customerPhone,
      ...request,
      source: 'staff',
      actor: staffActor,
    });
  };
  return { clock, db, settings, staff, book, update, create };
};

describe('StaffBookingService.list', () => {
  it('mọi lịch (mọi trạng thái) bắt đầu trong ngày theo giờ Việt Nam, giờ tăng dần; có ghế, mã khách, tên phòng', async () => {
    const { staff, book, update } = setup();
    const late = await book('KH0001', at('15:00'));
    const early = await book('KH0002', at('09:00'));
    await book('KH0003', at('09:00', '2026-12-03'));
    await update({ code: late.code, action: 'cancel', reason: 'Khách bận đột xuất' });

    const result = await staff.list({ from: DAY, to: DAY, actor: staffActor });
    expect([result.from, result.to]).toEqual([DAY, DAY]);
    expect(result.items.map((item) => [item.code, item.status])).toEqual([
      [early.code, 'confirmed'],
      [late.code, 'cancelled'],
    ]);
    expect(result.items[0]).toMatchObject({ seat: 1, customerCode: 'KH0002', roomName: 'Phòng tư vấn 1' });
    expect(await errorOf(staff.list({ from: '2026-02-30', to: '2026-02-30', actor: staffActor }))).toMatchObject({
      code: 'VALIDATION_ERROR',
    });
  });

  it('khoảng ngày: 1 ngày, 7 ngày được; 8 ngày hoặc to trước from là VALIDATION_ERROR 400', async () => {
    const { staff, book } = setup();
    await book('KH0001', at('10:00'));
    await book('KH0002', at('10:00', '2026-12-08'));
    await book('KH0003', at('10:00', '2026-12-09'));

    expect((await staff.list({ from: DAY, to: DAY, actor: staffActor })).items).toHaveLength(1);
    const week = await staff.list({ from: DAY, to: '2026-12-08', actor: staffActor });
    expect(week.items.map((item) => item.customerCode)).toEqual(['KH0001', 'KH0002']);
    expect(await errorOf(staff.list({ from: DAY, to: '2026-12-09', actor: staffActor }))).toMatchObject({
      code: 'VALIDATION_ERROR',
      statusCode: 400,
      details: { field: 'to', reason: 'RANGE_TOO_LONG', maxDays: 7 },
    });
    expect(await errorOf(staff.list({ from: DAY, to: '2026-12-01', actor: staffActor }))).toMatchObject({
      code: 'VALIDATION_ERROR',
      details: { reason: 'BEFORE_FROM' },
    });
  });

  it('cách gọi cũ ?date= vẫn chạy; chỉ có from hoặc to: đúng ngày đó', async () => {
    const { staff, book } = setup();
    await book('KH0001', at('10:00'));
    await expect(staff.list({ date: DAY, actor: staffActor })).resolves.toMatchObject({ from: DAY, to: DAY });
    await expect(staff.list({ to: DAY, actor: staffActor })).resolves.toMatchObject({ from: DAY, to: DAY });
    expect(await errorOf(staff.list({ actor: staffActor }))).toMatchObject({ code: 'VALIDATION_ERROR' });
  });

  it('schedule lấy từ Cài đặt; chưa đọc được Cài đặt: SETTINGS_UNAVAILABLE 503', async () => {
    const rooms = ['Phòng Hồng', 'Phòng Xanh', 'Phòng Vàng'];
    const { staff, settings } = setup(rulesOf({ openMinutes: 8 * 60 + 30, slotMinutes: 45, consultants: 3, rooms }));
    expect((await staff.list({ from: DAY, to: DAY, actor: staffActor })).schedule).toEqual({
      open: '08:30',
      close: '20:00',
      slotMinutes: 45,
      consultants: 3,
      rooms,
      timezone: 'Asia/Ho_Chi_Minh',
    });
    settings.rules = null;
    expect(await errorOf(staff.list({ from: DAY, to: DAY, actor: staffActor }))).toMatchObject({
      code: 'SETTINGS_UNAVAILABLE',
      statusCode: 503,
    });
  });

  it('ghế vượt số phòng hiện có (admin vừa bớt phòng): tên phòng "Phòng {ghế}"', async () => {
    const { staff, book, settings } = setup();
    await book('KH0001', at('10:00'));
    await book('KH0002', at('10:00'));
    settings.rules = rulesOf({ consultants: 1, rooms: ['Phòng duy nhất'] });
    const { items } = await staff.list({ from: DAY, to: DAY, actor: staffActor });
    expect(items.map((item) => [item.seat, item.roomName])).toEqual([
      [1, 'Phòng duy nhất'],
      [2, 'Phòng 2'],
    ]);
  });
});

describe('StaffBookingService.create (nhân viên đặt hộ)', () => {
  it('đặt được: source = staff, chọn ghế trống như khách, thư confirmed có nguồn staff và tên phòng', async () => {
    const { db, book, create } = setup();
    await book('KH0002', at('10:00'));

    const created = await create({ customerCode: 'KH0001', startsAt: at('10:00'), note: ' Khách gọi điện ' });
    expect(created).toMatchObject({
      source: 'staff',
      seat: 2,
      customerCode: 'KH0001',
      customerName: 'Khách KH0001',
      customerPhone: '0900000000',
      roomName: 'Phòng tư vấn 2',
      note: 'Khách gọi điện',
      status: 'confirmed',
    });
    expect(db.outbox.at(-1)?.payload).toMatchObject({
      kind: 'confirmed',
      source: 'staff',
      roomName: 'Phòng tư vấn 2',
      email: 'kh0001@example.test',
    });
  });

  it('có seat: chỉ thử đúng ghế đó; ghế bận là SLOT_UNAVAILABLE 409 SEAT_TAKEN dù ghế khác còn trống', async () => {
    const { db, book, create } = setup();
    await book('KH0002', at('10:00')); // ghế 1

    expect(await errorOf(create({ customerCode: 'KH0001', startsAt: at('10:00'), seat: 1 }))).toMatchObject({
      code: 'SLOT_UNAVAILABLE',
      statusCode: 409,
      details: { reason: 'SEAT_TAKEN', seat: 1 },
    });
    await expect(create({ customerCode: 'KH0001', startsAt: at('10:00'), seat: 2 })).resolves.toMatchObject({
      seat: 2,
    });
    expect(db.outbox.map((row) => row.kind)).toEqual(['confirmed', 'confirmed']);
    expect(await errorOf(create({ customerCode: 'KH0003', startsAt: at('11:00'), seat: 3 }))).toMatchObject({
      code: 'VALIDATION_ERROR',
      statusCode: 400,
      details: { field: 'seat', max: 2 },
    });
  });

  it('bỏ lead time và maxDaysAhead; vẫn chặn giờ đã qua, ngoài giờ, lệch khung', async () => {
    const { create } = setup();
    // 08:00 hôm nay: 09:00 chỉ còn 60 phút (khách tự đặt cần trước 120 phút).
    await expect(create({ customerCode: 'KH0001', startsAt: at('09:00', '2026-12-01') })).resolves.toMatchObject({
      source: 'staff',
    });
    await expect(create({ customerCode: 'KH0002', startsAt: at('10:00', '2026-12-31') })).resolves.toMatchObject({
      source: 'staff',
    });
    expect(await errorOf(create({ customerCode: 'KH0003', startsAt: at('07:30', '2026-12-01') }))).toMatchObject({
      code: 'BOOKING_TOO_LATE',
      details: { reason: 'PAST' },
    });
    expect(await errorOf(create({ customerCode: 'KH0003', startsAt: at('19:45') }))).toMatchObject({
      code: 'SLOT_UNAVAILABLE',
      statusCode: 422,
      details: { reason: 'OUTSIDE_HOURS' },
    });
    expect(await errorOf(create({ customerCode: 'KH0003', startsAt: at('10:10') }))).toMatchObject({
      details: { reason: 'OUTSIDE_HOURS' },
    });
  });

  it('vẫn áp maxActivePerCustomer và không trùng giờ của chính khách', async () => {
    const { book, create } = setup();
    await book('KH0001', at('10:00'));
    expect(
      await errorOf(create({ customerCode: 'KH0001', serviceCode: 'tu_van_routine', startsAt: at('09:30') })),
    ).toMatchObject({ code: 'SLOT_UNAVAILABLE', statusCode: 409, details: { reason: 'OVERLAP_SELF' } });

    await create({ customerCode: 'KH0001', startsAt: at('15:00') });
    expect(await errorOf(create({ customerCode: 'KH0001', startsAt: at('16:00') }))).toMatchObject({
      code: 'BOOKING_LIMIT_REACHED',
      details: { reason: 'TOO_MANY', maxActivePerCustomer: 2 },
    });
  });

  it('bấm lặp (cùng khách, dịch vụ, giờ): trả lịch đã có, không ghi thư lần hai', async () => {
    const { db, create } = setup();
    const first = await create({ customerCode: 'KH0001', startsAt: at('10:00') });
    const again = await create({ customerCode: 'KH0001', startsAt: at('10:00') });
    expect(again.code).toBe(first.code);
    expect(db.outbox).toHaveLength(1);
  });

  it('dịch vụ tạm ngừng 404; thiếu mã khách 400; chưa đọc được Cài đặt 503', async () => {
    const { create, settings } = setup();
    expect(
      await errorOf(create({ customerCode: 'KH0001', serviceCode: 'tam_ngung', startsAt: at('10:00') })),
    ).toMatchObject({ code: 'SERVICE_NOT_FOUND', statusCode: 404 });
    expect(await errorOf(create({ customerCode: ' ', startsAt: at('10:00') }))).toMatchObject({
      code: 'VALIDATION_ERROR',
      details: { field: 'customerCode' },
    });
    settings.rules = null;
    expect(await errorOf(create({ customerCode: 'KH0001', startsAt: at('10:00') }))).toMatchObject({
      code: 'SETTINGS_UNAVAILABLE',
      statusCode: 503,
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

describe('StaffBookingService.roomsInUse (trước khi admin bớt phòng tư vấn)', () => {
  it('liệt kê lịch confirmed sắp tới đang giữ ghế lớn hơn số phòng mới; huỷ rồi thì không tính', async () => {
    const { staff, book, update } = setup();
    await book('KH0001', at('09:00'));
    const second = await book('KH0002', at('09:00'));
    await book('KH0003', at('10:00', '2026-12-03'));

    expect(await staff.roomsInUse({ rooms: 2 })).toEqual({ rooms: 2, conflicts: [] });
    expect(await staff.roomsInUse({ rooms: 1 })).toEqual({
      rooms: 1,
      conflicts: [{ seat: 2, count: 1, firstStartsAt: at('09:00') }],
    });

    await update({ code: second.code, action: 'cancel', reason: 'Khách bận' });
    expect(await staff.roomsInUse({ rooms: 1 })).toEqual({ rooms: 1, conflicts: [] });
  });
});
