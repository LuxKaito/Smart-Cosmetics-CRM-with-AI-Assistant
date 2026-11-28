import { Appointment } from '../entities/appointment.entity';
import { toAppointmentDto } from './appointment.mapper';

const NOW = new Date('2026-12-01T08:00:00+07:00');

const appointment = (overrides: Partial<Appointment> = {}): Appointment =>
  Object.assign(new Appointment(), {
    id: '7',
    code: 'LH-20261201-003',
    customerCode: 'KH0001',
    customerName: 'Nguyễn Thị A',
    customerEmail: 'a@example.test',
    customerPhone: '0900000000',
    serviceCode: 'soi_da',
    serviceName: 'Soi da',
    durationMinutes: 30,
    servicePrepare: [],
    seat: 2,
    startsAt: new Date('2026-12-01T10:00:00+07:00'),
    endsAt: new Date('2026-12-01T10:30:00+07:00'),
    status: 'confirmed',
    note: null,
    cancelReason: 'cũ',
    cancelledBy: 'customer',
    cancelledAt: null,
    source: 'chatbot',
    googleEventId: null,
    calendarStatus: 'skipped',
    reminderSentAt: null,
    scheduledAt: NOW,
    createdAt: new Date('2026-11-29T01:00:00Z'),
    updatedAt: NOW,
    ...overrides,
  });

describe('toAppointmentDto', () => {
  it('giờ theo +07:00; lý do huỷ chỉ hiện khi đã huỷ; đúng hạn leadMinutes thì còn đổi / huỷ được', () => {
    expect(toAppointmentDto(appointment(), NOW, 120)).toEqual({
      code: 'LH-20261201-003',
      serviceCode: 'soi_da',
      serviceName: 'Soi da',
      durationMinutes: 30,
      startsAt: '2026-12-01T10:00:00+07:00',
      endsAt: '2026-12-01T10:30:00+07:00',
      status: 'confirmed',
      note: null,
      cancelReason: null,
      cancelledBy: null,
      source: 'chatbot',
      customerName: 'Nguyễn Thị A',
      customerEmail: 'a@example.test',
      customerPhone: '0900000000',
      createdAt: '2026-11-29T08:00:00+07:00',
      canReschedule: true,
      canCancel: true,
    });
  });

  it('quá sát giờ, không còn confirmed, hoặc chưa đọc được cài đặt: không cho đổi / huỷ', () => {
    expect(toAppointmentDto(appointment(), NOW, 121).canCancel).toBe(false);
    expect(toAppointmentDto(appointment({ status: 'cancelled' }), NOW, 0)).toMatchObject({
      canReschedule: false,
      cancelReason: 'cũ',
      cancelledBy: 'customer',
    });
    expect(toAppointmentDto(appointment(), NOW, null).canReschedule).toBe(false);
  });
});
