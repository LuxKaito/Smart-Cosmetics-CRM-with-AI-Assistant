import {
  BANNER_POSITIONS,
  BANNER_SLOTS,
  bannerDisplayStatus,
  maxConcurrent,
  slotOf,
  windowsOverlap,
} from './banner-slots';

describe('bannerDisplayStatus', () => {
  const now = new Date('2026-12-01T00:00:00Z');
  it('tắt thì DISABLED', () =>
    expect(bannerDisplayStatus({ isActive: false, startsAt: null, endsAt: null }, now)).toBe('DISABLED'));
  it('chưa tới giờ thì SCHEDULED', () =>
    expect(bannerDisplayStatus({ isActive: true, startsAt: new Date('2026-12-02'), endsAt: null }, now)).toBe(
      'SCHEDULED',
    ));
  it('quá giờ thì EXPIRED', () =>
    expect(bannerDisplayStatus({ isActive: true, startsAt: null, endsAt: new Date('2026-11-30') }, now)).toBe(
      'EXPIRED',
    ));
  it('không giới hạn thì LIVE', () =>
    expect(bannerDisplayStatus({ isActive: true, startsAt: null, endsAt: null }, now)).toBe('LIVE'));
  it('khoảng [startsAt, endsAt): đúng giờ bắt đầu là LIVE, đúng giờ kết thúc là EXPIRED', () => {
    expect(bannerDisplayStatus({ isActive: true, startsAt: now, endsAt: null }, now)).toBe('LIVE');
    expect(bannerDisplayStatus({ isActive: true, startsAt: null, endsAt: now }, now)).toBe('EXPIRED');
  });
});

describe('windowsOverlap', () => {
  const d = (s: string) => new Date(s);
  it('nối tiếp không giao', () =>
    expect(
      windowsOverlap({ startsAt: null, endsAt: d('2026-12-01') }, { startsAt: d('2026-12-01'), endsAt: null }),
    ).toBe(false));
  it('null là vô hạn', () =>
    expect(windowsOverlap({ startsAt: null, endsAt: null }, { startsAt: d('2030-01-01'), endsAt: null })).toBe(true));
  it('hai khoảng lồng nhau thì giao', () =>
    expect(
      windowsOverlap(
        { startsAt: d('2026-12-01'), endsAt: d('2026-12-10') },
        { startsAt: d('2026-12-03'), endsAt: d('2026-12-04') },
      ),
    ).toBe(true));
});

describe('maxConcurrent', () => {
  const d = (s: string) => new Date(s);
  const window = { startsAt: d('2026-12-01'), endsAt: d('2026-12-31') };

  it('đếm số banner cùng hiện nhiều nhất trong khoảng, không phải tổng số banner giao khoảng', () => {
    const others = [
      { startsAt: d('2026-12-01'), endsAt: d('2026-12-10') },
      { startsAt: d('2026-12-10'), endsAt: d('2026-12-20') },
    ];
    expect(maxConcurrent(window, others)).toBe(1);
  });

  it('banner chồng lên nhau trong khoảng thì cộng dồn; banner ngoài khoảng bị bỏ', () => {
    const others = [
      { startsAt: null, endsAt: null },
      { startsAt: d('2026-12-05'), endsAt: d('2026-12-08') },
      { startsAt: null, endsAt: d('2026-12-01') },
      { startsAt: d('2027-01-01'), endsAt: null },
    ];
    expect(maxConcurrent(window, others)).toBe(2);
    expect(maxConcurrent(window, [])).toBe(0);
  });
});

describe('BANNER_SLOTS', () => {
  it('có đủ các ô theo thứ tự trên trang chủ, mỗi vị trí một ô', () => {
    expect(BANNER_SLOTS.map((slot) => slot.position)).toEqual([...BANNER_POSITIONS]);
    expect(BANNER_POSITIONS).toEqual(['HERO', 'PROMO', 'HOT', 'BESTSELLER', 'BRAND']);
  });

  it('ô Bán chạy: 1 ảnh 2:5, gợi ý 780×1950, trống thì dùng ảnh mặc định', () => {
    expect(slotOf('BESTSELLER')).toMatchObject({
      limit: 1,
      aspectRatio: 0.4,
      recommendedSize: { width: 780, height: 1950 },
      fallback: 'DEFAULT_IMAGE',
      requiresCollectionLink: false,
    });
  });

  it('chỉ ô HOT bắt buộc liên kết danh mục; kích thước gợi ý khớp tỉ lệ ô', () => {
    expect(BANNER_SLOTS.filter((slot) => slot.requiresCollectionLink).map((slot) => slot.position)).toEqual(['HOT']);
    for (const slot of BANNER_SLOTS) {
      const { width, height } = slot.recommendedSize;
      expect(Math.abs(width / height - slot.aspectRatio)).toBeLessThan(0.01);
      expect(slot.limit).toBeGreaterThan(0);
    }
  });
});
