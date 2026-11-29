import { Appointment } from '../entities/appointment.entity';
import { notificationEventOf, notificationPayloadOf } from './notification.util';

const appointment = (overrides: Partial<Appointment> = {}): Appointment =>
  Object.assign(new Appointment(), {
    id: '1',
    code: 'LH-20261202-001',
    customerCode: 'KH0001',
    customerName: ' Nguyễn Thị A ',
    customerEmail: 'a@example.test',
    customerPhone: null,
    serviceCode: 'soi_da',
    serviceName: 'Soi da',
    durationMinutes: 30,
    servicePrepare: [],
    seat: 1,
    startsAt: new Date('2026-12-02T07:00:00Z'),
    endsAt: new Date('2026-12-02T07:30:00Z'),
    status: 'confirmed',
    note: ' da nhạy cảm ',
    cancelReason: null,
    cancelledBy: null,
    cancelledAt: null,
    source: 'web',
    googleEventId: null,
    calendarStatus: 'skipped',
    reminderSentAt: null,
    scheduledAt: new Date('2026-11-30T00:00:00Z'),
    ...overrides,
  });

describe('nội dung thư lịch hẹn (outbox)', () => {
  it('confirmed: giờ ISO +07:00, tên đã cắt khoảng trắng, không có giờ cũ / lý do huỷ, kèm nguồn và tên phòng', () => {
    expect(notificationPayloadOf('confirmed', appointment(), null, ['Phòng Hồng', 'Phòng Xanh'])).toEqual({
      kind: 'confirmed',
      appointmentId: 'LH-20261202-001',
      customerCode: 'KH0001',
      customerName: 'Nguyễn Thị A',
      email: 'a@example.test',
      serviceName: 'Soi da',
      startsAt: '2026-12-02T14:00:00+07:00',
      endsAt: '2026-12-02T14:30:00+07:00',
      previousStartsAt: null,
      previousEndsAt: null,
      note: 'da nhạy cảm',
      cancelReason: null,
      cancelledBy: null,
      source: 'web',
      roomName: 'Phòng Hồng',
    });
  });

  it('tên phòng theo ghế; ghế vượt số phòng: "Phòng {ghế}"; chưa có Cài đặt: không có tên phòng', () => {
    const rooms = ['Phòng Hồng', 'Phòng Xanh'];
    expect(notificationPayloadOf('reminder', appointment({ seat: 2 }), null, rooms)?.roomName).toBe('Phòng Xanh');
    expect(notificationPayloadOf('reminder', appointment({ seat: 3 }), null, rooms)?.roomName).toBe('Phòng 3');
    expect(notificationPayloadOf('reminder', appointment())?.roomName).toBeNull();
    expect(notificationPayloadOf('confirmed', appointment({ source: 'staff' }), null, rooms)?.source).toBe('staff');
  });

  it('rescheduled kèm giờ cũ; cancelled kèm lý do và ai huỷ', () => {
    const previous = { startsAt: new Date('2026-12-02T03:00:00Z'), endsAt: new Date('2026-12-02T03:30:00Z') };
    expect(notificationPayloadOf('rescheduled', appointment(), previous)).toMatchObject({
      previousStartsAt: '2026-12-02T10:00:00+07:00',
      previousEndsAt: '2026-12-02T10:30:00+07:00',
    });
    expect(
      notificationPayloadOf(
        'cancelled',
        appointment({ status: 'cancelled', cancelReason: 'Chuyên viên nghỉ ốm', cancelledBy: 'staff' }),
      ),
    ).toMatchObject({ kind: 'cancelled', cancelReason: 'Chuyên viên nghỉ ốm', cancelledBy: 'staff' });
    // Giờ cũ chỉ có ở rescheduled.
    expect(notificationPayloadOf('reminder', appointment(), previous)).toMatchObject({ previousStartsAt: null });
  });

  it('khách không có email: không có thư', () => {
    expect(notificationPayloadOf('confirmed', appointment({ customerEmail: null }))).toBeNull();
    expect(notificationPayloadOf('confirmed', appointment({ customerEmail: '  ' }))).toBeNull();
  });

  it('sự kiện Kafka: outboxId dạng số và outboxSource = booking (khoá dedup riêng của mail)', () => {
    const payload = notificationPayloadOf('reminder', appointment());
    if (!payload) throw new Error('lịch có email phải có thư');
    expect(notificationEventOf({ id: '42', payload })).toMatchObject({
      kind: 'reminder',
      outboxId: 42,
      outboxSource: 'booking',
      appointmentId: 'LH-20261202-001',
    });
  });
});
