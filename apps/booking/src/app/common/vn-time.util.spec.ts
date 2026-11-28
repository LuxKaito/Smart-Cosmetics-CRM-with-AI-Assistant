import {
  addDays,
  isValidDate,
  minutesOf,
  parseInstant,
  toVnIso,
  truncateToMinute,
  vnDateOf,
  vnInstant,
  vnMinuteOfDay,
} from './vn-time.util';

describe('giờ Việt Nam', () => {
  it('vnDateOf: 17:00 UTC đã là ngày hôm sau ở Việt Nam', () => {
    expect(vnDateOf(new Date('2026-11-30T16:59:59.000Z'))).toBe('2026-11-30');
    expect(vnDateOf(new Date('2026-11-30T17:00:00.000Z'))).toBe('2026-12-01');
  });

  it('vnInstant và vnMinuteOfDay: 09:00 giờ Việt Nam là 02:00 UTC', () => {
    const nine = vnInstant('2026-12-01', 9 * 60);
    expect(nine.toISOString()).toBe('2026-12-01T02:00:00.000Z');
    expect(vnMinuteOfDay(nine)).toBe(540);
  });

  it('toVnIso luôn in múi giờ +07:00, kể cả khi máy chủ chạy UTC', () => {
    expect(toVnIso(new Date('2026-12-01T02:00:00.000Z'))).toBe('2026-12-01T09:00:00+07:00');
    expect(toVnIso(new Date('2026-12-31T18:30:00.000Z'))).toBe('2027-01-01T01:30:00+07:00');
  });

  it('isValidDate chặn ngày không có thật', () => {
    expect(isValidDate('2026-12-01')).toBe(true);
    expect(isValidDate('2028-02-29')).toBe(true);
    expect(isValidDate('2026-02-30')).toBe(false);
    expect(isValidDate('2026-13-01')).toBe(false);
    expect(isValidDate('mai')).toBe(false);
  });

  it('addDays qua cuối tháng, cuối năm', () => {
    expect(addDays('2026-11-30', 1)).toBe('2026-12-01');
    expect(addDays('2026-12-31', 14)).toBe('2027-01-14');
  });

  it('minutesOf đọc HH:mm, sai dạng trả null', () => {
    expect(minutesOf('09:00')).toBe(540);
    expect(minutesOf('20:30')).toBe(1230);
    expect(minutesOf('24:00')).toBeNull();
    expect(minutesOf('9:00')).toBeNull();
  });

  it('truncateToMinute bỏ giây; parseInstant đọc ISO, chuỗi hỏng trả null', () => {
    expect(truncateToMinute(new Date('2026-12-01T02:00:42.500Z')).toISOString()).toBe('2026-12-01T02:00:00.000Z');
    expect(parseInstant('2026-12-01T09:00:00+07:00')?.toISOString()).toBe('2026-12-01T02:00:00.000Z');
    expect(parseInstant('không phải ngày')).toBeNull();
    expect(parseInstant(undefined)).toBeNull();
  });
});
