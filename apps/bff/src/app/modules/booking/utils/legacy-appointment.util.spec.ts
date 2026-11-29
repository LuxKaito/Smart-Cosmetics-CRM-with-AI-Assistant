import { AppointmentDto } from '@common/interfaces/gateway/booking/booking.dto';
import {
  googleCalendarUrlOf,
  LegacyShop,
  selectLegacyAppointments,
  toLegacyDetail,
  toLegacySummary,
} from './legacy-appointment.util';

const appointment = (overrides: Partial<AppointmentDto> = {}): AppointmentDto => ({
  code: 'LH-20261201-001',
  serviceCode: 'soi_da',
  serviceName: 'Soi da',
  durationMinutes: 30,
  startsAt: '2026-12-01T09:00:00+07:00',
  endsAt: '2026-12-01T09:30:00+07:00',
  status: 'confirmed',
  note: 'Da dầu',
  cancelReason: null,
  cancelledBy: null,
  source: 'web',
  customerName: 'Nguyễn Thị A',
  customerEmail: 'a@example.test',
  customerPhone: null,
  roomName: 'Phòng tư vấn 1',
  createdAt: '2026-11-29T10:00:00+07:00',
  canReschedule: true,
  canCancel: true,
  ...overrides,
});

const shop: LegacyShop = { name: 'Cửa hàng Thử', address: '1 Đường Thử', mapsUrl: 'https://maps.example.test/1' };

describe('toLegacySummary', () => {
  it('đổi AppointmentDto sang đúng dạng snake_case chatbot từng trả, giờ theo giờ Việt Nam', () => {
    expect(toLegacySummary(appointment(), shop)).toEqual({
      appointment_id: 'LH-20261201-001',
      status: 'confirmed',
      service_code: 'soi_da',
      service: 'Soi da',
      start: '2026-12-01T09:00:00+07:00',
      end: '2026-12-01T09:30:00+07:00',
      when: 'Thứ Ba, 01/12/2026 · 09:00–09:30',
      date_label: '01/12/2026',
      time_label: '09:00 – 09:30',
      minutes: 30,
      location: 'Cửa hàng Thử — 1 Đường Thử',
      note: 'Da dầu',
    });
  });

  it('chưa đọc được cài đặt cửa hàng: địa điểm rỗng, không đoán; ghi chú null thành chuỗi rỗng', () => {
    expect(toLegacySummary(appointment({ note: null }), null)).toMatchObject({ location: '', note: '' });
  });
});

describe('toLegacyDetail', () => {
  const now = new Date('2026-11-29T03:00:00Z');

  it('thêm thứ, tên khách, link chỉ đường, link Google Calendar; không có trường when', () => {
    const detail = toLegacyDetail(appointment(), shop, now);

    expect(detail).toMatchObject({
      appointment_id: 'LH-20261201-001',
      weekday: 'Thứ Ba',
      customer_name: 'Nguyễn Thị A',
      maps_url: 'https://maps.example.test/1',
      stage: 'confirmed',
    });
    expect(detail).not.toHaveProperty('when');
    expect(detail.gcal_url).toContain('dates=20261201T020000Z%2F20261201T023000Z');
  });

  it('stage: upcoming từ ngày hẹn; completed; cancelled gồm cả không đến', () => {
    expect(toLegacyDetail(appointment(), shop, new Date('2026-12-01T01:00:00Z')).stage).toBe('upcoming');
    expect(toLegacyDetail(appointment({ status: 'completed' }), shop, now).stage).toBe('completed');
    expect(toLegacyDetail(appointment({ status: 'no_show' }), shop, now).stage).toBe('cancelled');
    expect(toLegacyDetail(appointment({ status: 'cancelled' }), shop, now).stage).toBe('cancelled');
  });

  it('cài đặt chưa có link bản đồ: tìm theo tên và địa chỉ; chưa đọc được cài đặt: rỗng', () => {
    expect(toLegacyDetail(appointment(), { ...shop, mapsUrl: '' }, now).maps_url).toBe(
      `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent('Cửa hàng Thử 1 Đường Thử')}`,
    );
    expect(toLegacyDetail(appointment(), null, now).maps_url).toBe('');
  });
});

describe('googleCalendarUrlOf', () => {
  it('mẫu sự kiện có tên dịch vụ, cửa hàng, mã lịch, giờ UTC', () => {
    const url = new URL(googleCalendarUrlOf(appointment(), shop));
    expect(url.origin + url.pathname).toBe('https://calendar.google.com/calendar/render');
    expect(url.searchParams.get('action')).toBe('TEMPLATE');
    expect(url.searchParams.get('text')).toBe('Soi da — Cửa hàng Thử');
    expect(url.searchParams.get('dates')).toBe('20261201T020000Z/20261201T023000Z');
    expect(url.searchParams.get('details')).toBe('Soi da tại Cửa hàng Thử. Mã lịch hẹn: LH-20261201-001.');
  });
});

describe('selectLegacyAppointments', () => {
  const now = new Date('2026-11-30T03:00:00Z');
  // booking.my.list trả giờ hẹn mới nhất trước.
  const items = [
    appointment({
      code: 'LH-20261205-001',
      startsAt: '2026-12-05T09:00:00+07:00',
      endsAt: '2026-12-05T09:30:00+07:00',
    }),
    appointment({ code: 'LH-20261201-001' }),
    appointment({ code: 'LH-20261202-001', status: 'cancelled', startsAt: '2026-12-02T09:00:00+07:00' }),
    appointment({ code: 'LH-20261120-001', status: 'completed', startsAt: '2026-11-20T09:00:00+07:00' }),
    appointment({
      code: 'LH-20261125-001',
      startsAt: '2026-11-25T09:00:00+07:00',
      endsAt: '2026-11-25T09:30:00+07:00',
    }),
  ];

  it('mặc định: chỉ lịch confirmed chưa kết thúc, sớm nhất trước', () => {
    expect(selectLegacyAppointments(items, false, now).map((item) => item.code)).toEqual([
      'LH-20261201-001',
      'LH-20261205-001',
    ]);
  });

  it('kèm lịch sử: sắp tới trước, sau đó mọi lịch còn lại mới nhất trước', () => {
    expect(selectLegacyAppointments(items, true, now).map((item) => item.code)).toEqual([
      'LH-20261201-001',
      'LH-20261205-001',
      'LH-20261202-001',
      'LH-20261125-001',
      'LH-20261120-001',
    ]);
  });
});
