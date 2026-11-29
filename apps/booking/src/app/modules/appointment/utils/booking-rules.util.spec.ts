import { RpcException } from '@nestjs/microservices';
import { ShopSettingsDto } from '@common/interfaces/gateway/settings/settings.dto';
import { activeServices, bookingError, bookingRulesOf, findActiveService, roomNameOf } from './booking-rules.util';

const settingsWith = (booking: Record<string, unknown>): ShopSettingsDto =>
  ({
    booking: {
      open: '09:00',
      close: '20:00',
      slotMinutes: 30,
      consultants: 2,
      rooms: ['Phòng Hồng', 'Phòng Xanh'],
      leadMinutes: 120,
      maxDaysAhead: 14,
      maxActivePerCustomer: 2,
      services: [
        {
          code: 'soi_da',
          name: 'Soi da',
          minutes: 30,
          description: 'Mô tả',
          prepare: ['Không trang điểm'],
          active: true,
        },
        { code: 'tam_ngung', name: 'Tạm ngừng', minutes: 45, description: '', prepare: [], active: false },
        { code: 'hong', name: 'Sai dạng', minutes: 'ba mươi', active: true },
      ],
      ...booking,
    },
  }) as unknown as ShopSettingsDto;

describe('bookingRulesOf', () => {
  it('đổi giờ HH:mm ra phút, giữ các con số, bỏ dịch vụ sai dạng', () => {
    const rules = bookingRulesOf(settingsWith({}));
    expect(rules).toMatchObject({ openMinutes: 540, closeMinutes: 1200, consultants: 2, leadMinutes: 120 });
    expect(rules?.services.map((service) => service.code)).toEqual(['soi_da', 'tam_ngung']);
  });

  it('thiếu hoặc sai một con số: null (coi như chưa đọc được cài đặt)', () => {
    expect(bookingRulesOf(null)).toBeNull();
    expect(bookingRulesOf(settingsWith({ open: '9h' }))).toBeNull();
    expect(bookingRulesOf(settingsWith({ open: '20:00', close: '09:00' }))).toBeNull();
    expect(bookingRulesOf(settingsWith({ consultants: 0 }))).toBeNull();
    expect(bookingRulesOf(settingsWith({ services: undefined }))).toBeNull();
  });

  it('tên phòng lấy từ booking.rooms; catalog cũ chưa trả rooms: sinh "Phòng tư vấn 1…n" từ consultants', () => {
    expect(bookingRulesOf(settingsWith({}))?.rooms).toEqual(['Phòng Hồng', 'Phòng Xanh']);
    expect(bookingRulesOf(settingsWith({ rooms: undefined, consultants: 3 }))?.rooms).toEqual([
      'Phòng tư vấn 1',
      'Phòng tư vấn 2',
      'Phòng tư vấn 3',
    ]);
    expect(bookingRulesOf(settingsWith({ rooms: ['Phòng A', ''] }))?.rooms).toEqual([
      'Phòng tư vấn 1',
      'Phòng tư vấn 2',
    ]);
  });

  it('roomNameOf: ghế i = rooms[i - 1]; ghế vượt số phòng hoặc không có danh sách: "Phòng {ghế}"', () => {
    expect(roomNameOf(1, ['Phòng Hồng'])).toBe('Phòng Hồng');
    expect(roomNameOf(2, ['Phòng Hồng'])).toBe('Phòng 2');
    expect(roomNameOf(4, null)).toBe('Phòng 4');
  });

  it('chỉ dịch vụ active được trả và nhận lịch', () => {
    const rules = bookingRulesOf(settingsWith({}));
    if (!rules) throw new Error('cài đặt mẫu phải hợp lệ');
    expect(activeServices(rules)).toEqual([
      { code: 'soi_da', name: 'Soi da', minutes: 30, description: 'Mô tả', prepare: ['Không trang điểm'] },
    ]);
    expect(findActiveService(rules, ' soi_da ')?.name).toBe('Soi da');
    expect(findActiveService(rules, 'tam_ngung')).toBeNull();
    expect(findActiveService(rules, 'massage')).toBeNull();
  });
});

describe('bookingError: mã BOOKING_ERRORS và HTTP status', () => {
  const payloadOf = (error: RpcException) => error.getError() as { code: string; statusCode: number; details: unknown };

  it.each([
    ['SLOT_TAKEN', 'SLOT_UNAVAILABLE', 409],
    ['SEAT_TAKEN', 'SLOT_UNAVAILABLE', 409],
    ['OVERLAP_SELF', 'SLOT_UNAVAILABLE', 409],
    ['TOO_FAR', 'SLOT_UNAVAILABLE', 422],
    ['OUTSIDE_HOURS', 'SLOT_UNAVAILABLE', 422],
    ['TOO_SOON', 'BOOKING_TOO_LATE', 422],
    ['PAST', 'BOOKING_TOO_LATE', 422],
    ['TOO_LATE', 'BOOKING_TOO_LATE', 422],
    ['TOO_MANY', 'BOOKING_LIMIT_REACHED', 422],
    ['NOT_ACTIVE', 'INVALID_APPOINTMENT_STATUS', 409],
    ['TOO_EARLY', 'INVALID_APPOINTMENT_STATUS', 409],
  ] as const)('%s → %s %d', (problem, code, status) => {
    expect(payloadOf(bookingError(problem, { leadMinutes: 120 }))).toEqual({
      code,
      statusCode: status,
      message: code,
      details: { reason: problem, leadMinutes: 120 },
    });
  });
});
