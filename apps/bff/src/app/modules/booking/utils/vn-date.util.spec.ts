import { BffBusinessError } from '../../order/client/business-error';
import { isRealDate, resolveAppointmentDate, resolveAppointmentRange, vietnamToday } from './vn-date.util';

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

describe('resolveAppointmentRange', () => {
  const now = new Date('2026-11-28T20:00:00Z'); // 03:00 ngày 29/11 giờ Việt Nam

  it('1 ngày và 7 ngày (tính cả hai đầu) được', () => {
    expect(resolveAppointmentRange({ from: '2026-11-30', to: '2026-11-30' }, 7)).toEqual({
      from: '2026-11-30',
      to: '2026-11-30',
    });
    expect(resolveAppointmentRange({ from: '2026-11-30', to: '2026-12-06' }, 7)).toEqual({
      from: '2026-11-30',
      to: '2026-12-06',
    });
  });

  it('8 ngày, to trước from, ngày sai lịch: 400', () => {
    for (const query of [
      { from: '2026-11-30', to: '2026-12-07' },
      { from: '2026-12-06', to: '2026-11-30' },
      { from: '2026-02-30', to: '2026-03-01' },
      { from: '2026-11-30', to: '2026-13-01' },
    ]) {
      expect(() => resolveAppointmentRange(query, 7)).toThrow(
        expect.objectContaining({ code: 'VALIDATION_ERROR', statusCode: 400 }),
      );
    }
  });

  it('chỉ gửi from hoặc to: đúng ngày đó; không gửi gì: ?date= cũ, rồi hôm nay theo giờ Việt Nam', () => {
    expect(resolveAppointmentRange({ from: '2026-12-01' }, 7)).toEqual({ from: '2026-12-01', to: '2026-12-01' });
    expect(resolveAppointmentRange({ to: '2026-12-01' }, 7)).toEqual({ from: '2026-12-01', to: '2026-12-01' });
    expect(resolveAppointmentRange({ date: '2026-12-02' }, 7, now)).toEqual({ from: '2026-12-02', to: '2026-12-02' });
    expect(resolveAppointmentRange({}, 7, now)).toEqual({ from: '2026-11-29', to: '2026-11-29' });
    // from / to được ưu tiên hơn date.
    expect(resolveAppointmentRange({ from: '2026-12-01', to: '2026-12-03', date: '2026-12-09' }, 7)).toEqual({
      from: '2026-12-01',
      to: '2026-12-03',
    });
  });
});
