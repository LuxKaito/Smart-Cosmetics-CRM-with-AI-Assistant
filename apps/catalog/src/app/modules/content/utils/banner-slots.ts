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
 * - DEFAULT_IMAGE: ô trống thì frontend dùng ảnh LuxBerry mặc định;
 * - AUTO: frontend tự lấp bằng dữ liệu tự động (thẻ admin đứng trước);
 * - HIDDEN: ẩn ô hoặc cả khu;
 * - KEEP: giữ cách hiển thị hiện có.
 */
export type BannerSlotFallback = 'DEFAULT_IMAGE' | 'AUTO' | 'HIDDEN' | 'KEEP';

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
  /** HOT: liên kết phải là `/collections/{slug}` của một danh mục có thật. */
  requiresCollectionLink: boolean;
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
 * - HOT `.hot-products-banner` (palette.css) 3:1; lớn nhất ở một cột, viewport 720px -> ~606×202 (máy tính ~570×190).
 * - BESTSELLER cố định 780×1950 (2:5).
 * - BRAND `.brand-showcase-card--orbit` (palette.css) tối đa 315×390.
 * HOT tối đa bằng MAX_GROUPS của HotProductsSection.tsx (12).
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
  },
  {
    position: 'PROMO',
    label: 'Ô ưu đãi cạnh băng chuyền',
    limit: 2,
    aspectRatio: 1.6,
    recommendedSize: { width: 1080, height: 675 },
    fallback: 'HIDDEN',
    requiresCollectionLink: false,
  },
  {
    position: 'HOT',
    label: 'LuxBerry có gì HOT?',
    limit: 12,
    aspectRatio: 3,
    recommendedSize: { width: 1200, height: 400 },
    fallback: 'AUTO',
    requiresCollectionLink: true,
  },
  {
    position: 'BESTSELLER',
    label: 'Top bán chạy',
    limit: 1,
    aspectRatio: 0.4,
    recommendedSize: { width: 780, height: 1950 },
    fallback: 'DEFAULT_IMAGE',
    requiresCollectionLink: false,
  },
  {
    position: 'BRAND',
    label: 'Thương hiệu nổi bật',
    limit: 16,
    aspectRatio: Number((630 / 780).toFixed(4)),
    recommendedSize: { width: 630, height: 780 },
    fallback: 'HIDDEN',
    requiresCollectionLink: false,
  },
];

const SLOT_BY_POSITION = new Map(BANNER_SLOTS.map((slot) => [slot.position, slot]));

export const slotOf = (position: BannerPosition): BannerSlot => {
  const slot = SLOT_BY_POSITION.get(position);
  if (!slot) throw new Error(`Không có ô banner ${position}`);
  return slot;
};

/** Liên kết của banner HOT: trang danh mục, không nhận `/collections/all`. */
export const COLLECTION_LINK_PATTERN = /^\/collections\/([a-z0-9-]+)$/;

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
