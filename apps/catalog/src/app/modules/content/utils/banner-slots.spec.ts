import {
  BANNER_POSITIONS,
  BANNER_SLOTS,
  bannerDisplayStatus,
  bestSellerTabOf,
  maxConcurrent,
  parseHotLink,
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

  it('ô Bán chạy: 9 ảnh (một mỗi tab) 1106:2560, gợi ý 820×1898, ảnh điện thoại 20:13; tab trống thì ẩn cột ảnh', () => {
    expect(slotOf('BESTSELLER')).toMatchObject({
      limit: 9,
      aspectRatio: 0.432,
      recommendedSize: { width: 820, height: 1898 },
      fallback: 'HIDDEN',
      requiresCollectionLink: false,
      requiresTabLink: true,
      mobileImage: { aspectRatio: 1.5385, recommendedSize: { width: 1200, height: 780 } },
    });
  });

  it('ô HOT: 14 thẻ (bằng HOT_MAX_GROUPS của frontend) 4:1, trống thì lấy tự động', () => {
    expect(slotOf('HOT')).toMatchObject({
      limit: 14,
      aspectRatio: 4,
      recommendedSize: { width: 1500, height: 375 },
      fallback: 'AUTO',
      requiresCollectionLink: true,
    });
  });

  it('chỉ HOT bắt buộc liên kết danh mục / thương hiệu, chỉ BESTSELLER theo tab và có ảnh điện thoại', () => {
    expect(BANNER_SLOTS.filter((slot) => slot.requiresCollectionLink).map((slot) => slot.position)).toEqual(['HOT']);
    expect(BANNER_SLOTS.filter((slot) => slot.requiresTabLink).map((slot) => slot.position)).toEqual(['BESTSELLER']);
    expect(BANNER_SLOTS.filter((slot) => slot.mobileImage).map((slot) => slot.position)).toEqual(['BESTSELLER']);
  });

  it('kích thước gợi ý khớp tỉ lệ ô (cả ảnh điện thoại)', () => {
    for (const slot of BANNER_SLOTS) {
      const { width, height } = slot.recommendedSize;
      expect(Math.abs(width / height - slot.aspectRatio)).toBeLessThan(0.01);
      expect(slot.limit).toBeGreaterThan(0);
      if (slot.mobileImage) {
        const mobile = slot.mobileImage.recommendedSize;
        expect(Math.abs(mobile.width / mobile.height - slot.mobileImage.aspectRatio)).toBeLessThan(0.01);
      }
    }
  });
});

describe('parseHotLink', () => {
  it.each([
    ['/collections/cham-soc-da', { kind: 'collection', slug: 'cham-soc-da' }],
    ['/collections/all?brands=Glorie', { kind: 'brand', brand: 'Glorie' }],
    ['/collections/all?brands=MD+CARE', { kind: 'brand', brand: 'MD CARE' }],
    ['/collections/all?brands=MD%20CARE', { kind: 'brand', brand: 'MD CARE' }],
    ['/collections/all?brands=Make%20P%3Arem', { kind: 'brand', brand: 'Make P:rem' }],
  ])('%s', (link, expected) => {
    expect(parseHotLink(link)).toEqual(expected);
  });

  it.each([
    [null],
    [''],
    ['/collections/all'],
    ['/collections/all?brands='],
    ['/collections/all?brands=A&brands=B'],
    ['/collections/all?brands=A&sort=-soldCount'],
    ['/collections/cham-soc-da?brands=A'],
    ['/collections/Cham-Soc'],
    ['/products?brand=Glorie'],
    ['https://luxberry.vn/collections/all?brands=Glorie'],
    ['//evil.example/collections/all?brands=A'],
    ['/collections/all?brands=A#x'],
  ])('không nhận %s', (link) => {
    expect(parseHotLink(link)).toBeNull();
  });
});

describe('bestSellerTabOf', () => {
  it.each([
    ['/collections/mat-na?sort=-soldCount', 'mat-na'],
    ['/collections/all?sort=-soldCount', 'all'],
    ['/collections/mat-na', 'mat-na'],
  ])('%s -> %s', (link, tab) => {
    expect(bestSellerTabOf(link)).toBe(tab);
  });

  it.each([
    [null],
    [''],
    ['/collections/mat-na?sort=price'],
    ['/collections/mat-na?sort=-soldCount&brands=A'],
    ['/collections/mat-na?sort=-soldCount&sort=-soldCount'],
    ['/products?sort=-soldCount'],
    ['https://luxberry.vn/collections/mat-na?sort=-soldCount'],
  ])('không nhận %s', (link) => {
    expect(bestSellerTabOf(link)).toBeNull();
  });
});
