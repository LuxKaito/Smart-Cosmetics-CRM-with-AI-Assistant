import { addDays, toVnDate, vnDateOf, vnDayRange, vnStartOfDay } from './vn-time.util';

describe('giờ Việt Nam', () => {
  it('vnDateOf: 23:30 UTC đã là ngày hôm sau ở Việt Nam', () => {
    expect(vnDateOf(new Date('2026-11-26T23:30:00.000Z'))).toBe('2026-11-27');
    expect(vnDateOf(new Date('2026-11-26T16:59:59.000Z'))).toBe('2026-11-26');
    expect(vnDateOf(new Date('2026-11-26T17:00:00.000Z'))).toBe('2026-11-27');
  });

  it('vnStartOfDay: 00:00 giờ Việt Nam là 17:00 UTC hôm trước', () => {
    expect(vnStartOfDay('2026-11-26').toISOString()).toBe('2026-11-25T17:00:00.000Z');
  });

  it('addDays qua cuối tháng và cuối năm', () => {
    expect(addDays('2026-11-30', 1)).toBe('2026-12-01');
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
    expect(addDays('2026-03-01', -1)).toBe('2026-02-28');
  });

  it('toVnDate nhận yyyy-mm-dd và chuỗi ISO; chuỗi sai trả null', () => {
    expect(toVnDate('2026-11-26')).toBe('2026-11-26');
    expect(toVnDate('2026-11-26T20:00:00.000Z')).toBe('2026-11-27');
    expect(toVnDate('hôm qua')).toBeNull();
    expect(toVnDate('2026-13-45')).toBeNull();
    expect(toVnDate(undefined)).toBeNull();
  });

  it('vnDayRange: "đến hết ngày" nên đầu trên là 00:00 ngày kế tiếp', () => {
    const range = vnDayRange('2026-11-01', '2026-11-26');

    expect(range.from?.toISOString()).toBe('2026-10-31T17:00:00.000Z');
    expect(range.to?.toISOString()).toBe('2026-11-26T17:00:00.000Z');
  });

  it('vnDayRange: thiếu đầu nào thì để ngỏ đầu đó', () => {
    expect(vnDayRange(undefined, undefined)).toEqual({});
    expect(vnDayRange('2026-11-01')).toEqual({ from: new Date('2026-10-31T17:00:00.000Z') });
  });
});
