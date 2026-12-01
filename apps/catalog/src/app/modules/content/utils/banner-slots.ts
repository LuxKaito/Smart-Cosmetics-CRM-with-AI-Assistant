/**
 * Các ô ảnh của trang chủ: một nguồn duy nhất cho giới hạn, tỉ lệ ảnh và cách hiển thị khi ô trống. Frontend đọc qua
 * `GET /admin/content/slots`; không khai lại ở nơi khác.
 *
 * Thứ tự theo trang chủ. Giữ khớp BANNER_POSITION_VALUES của libs/interfaces (content.dto.ts).
 */
export const BANNER_POSITIONS = ['HERO', 'PROMO', 'HOT', 'BESTSELLER', 'BRAND'] as const;
export type BannerPosition = (typeof BANNER_POSITIONS)[number];

export type BannerDisplayStatus = 'LIVE' | 'SCHEDULED' | 'EXPIRED' | 'DISABLED';

/**
 * - AUTO: frontend tự lấp bằng dữ liệu tự động (thẻ admin đứng trước);
 * - HIDDEN: ẩn ô hoặc cả khu;
 * - KEEP: giữ cách hiển thị hiện có.
 */
export type BannerSlotFallback = 'AUTO' | 'HIDDEN' | 'KEEP';

export interface BannerSlot {
  position: BannerPosition;
  label: string;
  /** Số banner tối đa cùng hiện tại một thời điểm. */
  limit: number;
  /** Rộng / cao. */
  aspectRatio: number;
  /** Gấp đôi kích thước hiển thị lớn nhất (màn hình retina). */
  recommendedSize: { width: number; height: number };
  fallback: BannerSlotFallback;
  /**
   * HOT: liên kết phải là `/collections/{slug}` của một danh mục có thật, hoặc `/collections/all?brands=<tên>` của một
   * thương hiệu có thật (thẻ lấy sản phẩm của thương hiệu).
   */
  requiresCollectionLink: boolean;
  /**
   * BESTSELLER: mỗi ảnh thuộc một tab của "Top bán chạy", xác định bằng liên kết `/collections/{slug}?sort=-soldCount`
   * (`all` = tab "Toàn bộ"); hai ảnh đang bật không được cùng hiện ở một tab.
   */
  requiresTabLink: boolean;
  /** Ảnh riêng cho điện thoại (không bắt buộc); null: ô không dùng ảnh điện thoại. */
  mobileImage: { aspectRatio: number; recommendedSize: { width: number; height: number } } | null;
}

export interface BannerWindow {
  startsAt: Date | null;
  endsAt: Date | null;
}

/**
 * Kích thước đo từ CSS của frontend (Smart-Cosmetics-Frontend/src/styles): khung lớn nhất trên mọi điểm ngắt, nhân 2.
 * - HERO `.hero-carousel` (legacy.css) tỉ lệ 2.22:1; dưới 1120px băng chuyền chiếm cả `.container` (1090px) -> ~1090×491.
 * - PROMO `.hero-side-banner` (legacy.css): dưới 1120px là 1.6:1, hai ô một hàng -> ~538×336; màn rộng khung ~1.43:1
 *   (ảnh `object-fit: cover`, cắt bớt hai bên).
 * - HOT `.hot-products-banner` (palette.css) 4:1, đúng ảnh thẻ thương hiệu có sẵn (1500×375); lớn nhất ở một cột,
 *   viewport 720px -> ~606×152 (máy tính ~570×143).
 * - BESTSELLER `.top-selling-banner` (palette.css) 1106:2560 trên máy tính, đúng ảnh có sẵn 820×1898; dưới 720px khung
 *   20:13, dùng ảnh điện thoại 1200×780 nếu có.
 * - BRAND `.brand-showcase-card--orbit` (palette.css) tối đa 315×390.
 * HOT tối đa bằng HOT_MAX_GROUPS của frontend (src/components/home/homeQueries.ts, 14 = 7 trang × 2 thẻ).
 * BESTSELLER tối đa 9 = số tab của "Top bán chạy" (BEST_SELLER_TABS trong src/lib/content/homeBannerLinks.ts).
 */
export const BANNER_SLOTS: readonly BannerSlot[] = [
  {
    position: 'HERO',
    label: 'Băng chuyền chính',
    limit: 6,
    aspectRatio: 2.22,
    recommendedSize: { width: 2220, height: 1000 },
    fallback: 'KEEP',
    requiresCollectionLink: false,
    requiresTabLink: false,
    mobileImage: null,
  },
  {
    position: 'PROMO',
    label: 'Ô ưu đãi cạnh băng chuyền',
    limit: 2,
    aspectRatio: 1.6,
    recommendedSize: { width: 1080, height: 675 },
    fallback: 'HIDDEN',
    requiresCollectionLink: false,
    requiresTabLink: false,
    mobileImage: null,
  },
  {
    position: 'HOT',
    label: 'LuxBerry có gì HOT?',
    limit: 14,
    aspectRatio: 4,
    recommendedSize: { width: 1500, height: 375 },
    fallback: 'AUTO',
    requiresCollectionLink: true,
    requiresTabLink: false,
    mobileImage: null,
  },
  {
    position: 'BESTSELLER',
    label: 'Top bán chạy',
    limit: 9,
    aspectRatio: Number((1106 / 2560).toFixed(4)),
    recommendedSize: { width: 820, height: 1898 },
    // Tab không có ảnh thì khu "Top bán chạy" bỏ cột ảnh, sản phẩm chiếm cả hàng.
    fallback: 'HIDDEN',
    requiresCollectionLink: false,
    requiresTabLink: true,
    mobileImage: { aspectRatio: Number((20 / 13).toFixed(4)), recommendedSize: { width: 1200, height: 780 } },
  },
  {
    position: 'BRAND',
    label: 'Thương hiệu nổi bật',
    limit: 16,
    aspectRatio: Number((630 / 780).toFixed(4)),
    recommendedSize: { width: 630, height: 780 },
    fallback: 'HIDDEN',
    requiresCollectionLink: false,
    requiresTabLink: false,
    mobileImage: null,
  },
];

const SLOT_BY_POSITION = new Map(BANNER_SLOTS.map((slot) => [slot.position, slot]));

export const slotOf = (position: BannerPosition): BannerSlot => {
  const slot = SLOT_BY_POSITION.get(position);
  if (!slot) throw new Error(`Không có ô banner ${position}`);
  return slot;
};

/** Slug của tab "Toàn bộ" (`/collections/all`, không phải danh mục thật). */
export const ALL_COLLECTION_SLUG = 'all';

/** Liên kết của banner HOT tới trang danh mục; `/collections/all` không tính (xem `parseHotLink`). */
export const COLLECTION_LINK_PATTERN = /^\/collections\/([a-z0-9-]+)$/;

export type HotLinkTarget = { kind: 'collection'; slug: string } | { kind: 'brand'; brand: string };

/** Đọc phần query của liên kết trong site; null nếu không phải đường dẫn `/...` đọc được. */
const parseSitePath = (link: string): { pathname: string; params: URLSearchParams } | null => {
  if (!/^\/(?!\/)\S*$/.test(link)) return null;
  try {
    const url = new URL(link, 'http://site.invalid');
    if (url.hash) return null;
    return { pathname: url.pathname, params: url.searchParams };
  } catch {
    return null;
  }
};

/**
 * Đích của thẻ HOT: `/collections/{slug}` (slug khác `all`) là danh mục; `/collections/all?brands=<tên>` (đúng một tham
 * số `brands`, `+` hoặc `%20` là khoảng trắng) là thương hiệu. Dạng khác: null. Chưa kiểm danh mục / thương hiệu có thật.
 */
export const parseHotLink = (link: string | null | undefined): HotLinkTarget | null => {
  const value = (link ?? '').trim();
  const slug = COLLECTION_LINK_PATTERN.exec(value)?.[1];
  if (slug) return slug === ALL_COLLECTION_SLUG ? null : { kind: 'collection', slug };

  const parsed = parseSitePath(value);
  if (!parsed || parsed.pathname !== `/collections/${ALL_COLLECTION_SLUG}`) return null;
  const keys = [...parsed.params.keys()];
  const brands = parsed.params.getAll('brands');
  if (keys.length !== 1 || brands.length !== 1) return null;
  const brand = brands[0].normalize('NFC').replace(/\s+/g, ' ').trim();
  return brand && brand.length <= 160 ? { kind: 'brand', brand } : null;
};

/**
 * Tab "Top bán chạy" của banner BESTSELLER: slug trong `/collections/{slug}?sort=-soldCount` (cho phép bỏ `?sort=…`);
 * `all` là tab "Toàn bộ". Dạng khác: null. Chưa kiểm danh mục có thật.
 */
export const bestSellerTabOf = (link: string | null | undefined): string | null => {
  const parsed = parseSitePath((link ?? '').trim());
  const slug = parsed ? /^\/collections\/([a-z0-9-]+)$/.exec(parsed.pathname)?.[1] : undefined;
  if (!parsed || !slug) return null;
  const keys = [...parsed.params.keys()];
  const onlySort =
    keys.every((key) => key === 'sort') && parsed.params.getAll('sort').every((sort) => sort === '-soldCount');
  return onlySort && keys.length <= 1 ? slug : null;
};

const startOf = (window: BannerWindow) => (window.startsAt ? window.startsAt.getTime() : Number.NEGATIVE_INFINITY);
const endOf = (window: BannerWindow) => (window.endsAt ? window.endsAt.getTime() : Number.POSITIVE_INFINITY);

/** Trạng thái tính ra, không lưu. Khoảng hiển thị là [startsAt, endsAt); null là không giới hạn phía đó. */
export const bannerDisplayStatus = (banner: { isActive: boolean } & BannerWindow, now: Date): BannerDisplayStatus => {
  if (!banner.isActive) return 'DISABLED';
  const time = now.getTime();
  if (startOf(banner) > time) return 'SCHEDULED';
  if (endOf(banner) <= time) return 'EXPIRED';
  return 'LIVE';
};

/** Hai khoảng nửa mở [startsAt, endsAt) có giao nhau không; khoảng nối tiếp (A kết thúc đúng lúc B bắt đầu) thì không. */
export const windowsOverlap = (a: BannerWindow, b: BannerWindow): boolean =>
  startOf(a) < endOf(b) && startOf(b) < endOf(a);

/**
 * Số banner trong `others` cùng hiện nhiều nhất tại một thời điểm nằm trong `window`. Ô đầy khi số này cộng banner mới
 * vượt giới hạn: giới hạn tính tại mọi thời điểm, nên ảnh A đến 30/11 và ảnh B từ 01/12 cùng xếp được vào ô 1 ảnh.
 */
export const maxConcurrent = (window: BannerWindow, others: readonly BannerWindow[]): number => {
  const from = startOf(window);
  const to = endOf(window);
  // Mỗi khoảng giao `window` thành hai mốc: +1 lúc bắt đầu, -1 lúc kết thúc (đã cắt theo `window`).
  const events = others
    .filter((other) => windowsOverlap(window, other))
    .flatMap((other) => [
      { at: Math.max(startOf(other), from), delta: 1 },
      { at: Math.min(endOf(other), to), delta: -1 },
    ])
    // Cùng mốc thì trừ trước cộng sau: khoảng nửa mở, banner hết đúng lúc banner khác bắt đầu không tính là chồng.
    .sort((a, b) => a.at - b.at || a.delta - b.delta);

  let current = 0;
  let max = 0;
  for (const event of events) {
    current += event.delta;
    max = Math.max(max, current);
  }
  return max;
};
