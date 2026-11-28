import { BffBusinessError } from '../../order/client/business-error';
import { isRealDate, resolveAppointmentDate, vietnamToday } from './vn-date.util';

describe('vietnamToday', () => {
  it('lấy ngày theo giờ Việt Nam, không theo UTC', () => {
    // 23:30 UTC ngày 28 là 06:30 sáng ngày 29 ở Việt Nam.
    expect(vietnamToday(new Date('2026-11-28T23:30:00Z'))).toBe('2026-11-29');
    expect(vietnamToday(new Date('2026-11-28T16:59:59Z'))).toBe('2026-11-28');
    expect(vietnamToday(new Date('2026-11-28T17:00:00Z'))).toBe('2026-11-29');
  });
});

describe('isRealDate / resolveAppointmentDate', () => {
  it('nhận ngày có thật', () => {
    expect(isRealDate('2026-11-29')).toBe(true);
    expect(isRealDate('2028-02-29')).toBe(true);
    expect(resolveAppointmentDate('2026-11-29')).toBe('2026-11-29');
  });

  it('bỏ trống thì là hôm nay theo giờ Việt Nam', () => {
    const now = new Date('2026-11-28T20:00:00Z');
    expect(resolveAppointmentDate(undefined, now)).toBe('2026-11-29');
    expect(resolveAppointmentDate('', now)).toBe('2026-11-29');
  });

  it.each(['2026-02-30', '2026-13-01', '2027-02-29', '2026-11-29T00:00', '29/11/2026', '２０２６-11-29'])(
    'từ chối %s bằng lỗi 400',
    (value) => {
      expect(isRealDate(value)).toBe(false);
      expect(() => resolveAppointmentDate(value)).toThrow(BffBusinessError);
      expect(() => resolveAppointmentDate(value)).toThrow(
        expect.objectContaining({ code: 'VALIDATION_ERROR', statusCode: 400 }),
      );
    },
  );
});
