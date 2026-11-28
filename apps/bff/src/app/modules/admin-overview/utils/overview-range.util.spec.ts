import { resolveOverviewRange } from './overview-range.util';

// 23:30 UTC ngày 26/11 đã là 06:30 ngày 27/11 ở Việt Nam.
const now = new Date('2026-11-26T23:30:00.000Z');

describe('resolveOverviewRange (ngày theo giờ Việt Nam)', () => {
  it('mặc định 7d: hôm nay và 6 ngày trước', () => {
    expect(resolveOverviewRange({}, now)).toEqual({ preset: '7d', dateFrom: '2026-11-21', dateTo: '2026-11-27' });
  });

  it('30d: hôm nay và 29 ngày trước', () => {
    expect(resolveOverviewRange({ preset: '30d' }, now)).toEqual({
      preset: '30d',
      dateFrom: '2026-10-29',
      dateTo: '2026-11-27',
    });
  });

  it('month: từ ngày 1 của tháng này tới hôm nay', () => {
    expect(resolveOverviewRange({ preset: 'month' }, now)).toEqual({
      preset: 'month',
      dateFrom: '2026-11-01',
      dateTo: '2026-11-27',
    });
  });

  it('custom: nhận yyyy-mm-dd hoặc ISO; bỏ qua dateFrom/dateTo ở các preset khác', () => {
    expect(resolveOverviewRange({ preset: 'custom', dateFrom: '2026-01-01', dateTo: '2026-01-31' }, now)).toEqual({
      preset: 'custom',
      dateFrom: '2026-01-01',
      dateTo: '2026-01-31',
    });
    expect(
      resolveOverviewRange({ preset: 'custom', dateFrom: '2025-12-31T18:00:00.000Z', dateTo: '2026-01-02' }, now)
        ?.dateFrom,
    ).toBe('2026-01-01');
    expect(resolveOverviewRange({ preset: '7d', dateFrom: '2020-01-01' }, now)?.dateFrom).toBe('2026-11-21');
  });

  it('custom thiếu ngày, ngược chiều, hoặc dài quá một năm: null', () => {
    expect(resolveOverviewRange({ preset: 'custom', dateFrom: '2026-01-01' }, now)).toBeNull();
    expect(resolveOverviewRange({ preset: 'custom', dateFrom: '2026-02-01', dateTo: '2026-01-01' }, now)).toBeNull();
    expect(resolveOverviewRange({ preset: 'custom', dateFrom: '2024-01-01', dateTo: '2026-01-01' }, now)).toBeNull();
  });
});
