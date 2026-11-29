# Giao diện trang chủ theo ô — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Admin quản lý banner và bài viết trang chủ theo từng ô có giới hạn, tỉ lệ ảnh, hẹn giờ, thứ tự; thay đổi hiện ngay.

**Architecture:** Backend catalog giữ danh sách ô (`BANNER_SLOTS`) làm nguồn duy nhất, kiểm giới hạn theo khoảng thời gian giao nhau, lọc banner/bài theo thời gian cho khách, có API ô / đổi thứ tự / ghim bài. BFF chuyển tiếp. Frontend dựng trang `/admin/content` mới (sơ đồ ô + bảng ô + tab bài viết), khung cắt ảnh, chọn liên kết, và route revalidate để trang chủ đổi ngay.

**Tech Stack:** NestJS (catalog TCP + BFF HTTP), TypeORM synchronize (Postgres), Jest; Next.js 15 App Router, React Query, Tailwind 3, `react-easy-crop` (thêm mới, MIT).

**Spec:** `docs/superpowers/specs/2026-11-29-giao-dien-trang-chu-design.md`

## Global Constraints

- Thông điệp commit tiếng Anh Conventional Commits, KHÔNG có dòng Co-Authored-By; agent không commit (người điều phối commit).
- Không `docker compose down -v`, không xoá volume; không in mật khẩu/cookie.
- Python trên Windows đổi LF→CRLF: dùng Edit tool hoặc `newline=''`.
- Nút thao tác trong bảng/danh sách chỉ có biểu tượng (`IconActionButton` ở `src/components/admin/ui/`): nguy hiểm đỏ, khôi phục/bật xanh.
- Chữ trên giao diện tiếng Việt; trang không tự in tiêu đề h1 (dải `AdminTopBar` lo).
- Banner cũ không có `startsAt/endsAt` vẫn hiển thị như trước (null = không giới hạn).

---

## Hợp đồng API (cả hai phía dùng)

```ts
// GET /admin/content/slots  (quyền content.update)
type BannerSlotDto = {
  position: 'HERO' | 'PROMO' | 'HOT' | 'BESTSELLER' | 'BRAND';
  label: string; // "Băng chuyền chính"...
  limit: number; // tối đa cùng lúc
  aspectRatio: number; // rộng/cao, ví dụ 2/5 = 0.4
  recommendedSize: { width: number; height: number };
  fallback: 'DEFAULT_IMAGE' | 'AUTO' | 'HIDDEN' | 'KEEP';
  requiresCollectionLink: boolean; // HOT = true
  liveCount: number; // đang hiện lúc này
  scheduledCount: number; // chưa tới giờ, đang bật
};
// → { items: BannerSlotDto[], postPins: { limit: 8, count: number } }

// Banner trả về (admin + khách) thêm:
type BannerExtra = {
  startsAt: string | null;
  endsAt: string | null;
  caption: string | null;
  displayStatus: 'LIVE' | 'SCHEDULED' | 'EXPIRED' | 'DISABLED';
};

// PUT /admin/content/banners/reorder  body { position, ids: string[] }  → { items: Banner[] } (của ô đó, đã xếp)
// POST/PUT banner body thêm startsAt?, endsAt? (ISO | null), caption?; title bắt buộc khi tạo.
// Lỗi: BANNER_SLOT_FULL 409 {position, limit}; BANNER_SCHEDULE_INVALID 400; BANNER_LINK_INVALID 400.

// Bài viết trả về thêm: pinnedOrder: number | null; displayStatus: 'DRAFT' | 'SCHEDULED' | 'PUBLISHED'
// GET /admin/content/posts?status=SCHEDULED được nhận.
// PUT /admin/content/posts/pins  body { ids: string[] } (≤ 8, bài PUBLISHED, type ≠ POLICY) → { items: Post[] }
// GET /content/posts?pinned=true  → bài ghim theo pinnedOrder (khách).  Lỗi: POST_PINS_INVALID 400.
```

---

### Task 1 (backend): Ô banner, hẹn giờ, giới hạn, đổi thứ tự

**Files:**

- Create: `apps/catalog/src/app/modules/content/utils/banner-slots.ts`, `.../utils/banner-slots.spec.ts`
- Modify: `.../entities/banner.entity.ts`, `.../utils/content-input.util.ts` (+ spec nếu có), `.../services/banner.service.ts`, `.../mappers/content.mapper.ts`, `.../controllers/content.controller.ts`, `libs/interfaces/src/lib/gateway/content/content.dto.ts`, `libs/interfaces/src/lib/tcp/content/index.ts`, `libs/constants/src/lib/enum/tcp/catalog.message.ts`, `libs/constants/.../error/catalog.error.ts` (+ map mã lỗi nếu repo có bảng mã), BFF `apps/bff/src/app/modules/content/controllers/admin-content.controller.ts` (+ service nếu có).
- Test: `banner-slots.spec.ts`, `banner.service.spec.ts` (tạo mới theo mẫu `post.service.spec.ts`).

**Interfaces — Produces:**

```ts
export const BANNER_POSITIONS = ['HERO', 'PROMO', 'HOT', 'BESTSELLER', 'BRAND'] as const;
export interface BannerSlot { position: BannerPosition; label: string; limit: number; aspectRatio: number;
  recommendedSize: { width: number; height: number }; fallback: 'DEFAULT_IMAGE'|'AUTO'|'HIDDEN'|'KEEP';
  requiresCollectionLink: boolean; }
export const BANNER_SLOTS: readonly BannerSlot[];           // theo thứ tự trên trang chủ
export const slotOf = (position: BannerPosition): BannerSlot;
export const bannerDisplayStatus = (b: {isActive: boolean; startsAt: Date|null; endsAt: Date|null}, now: Date)
  => 'LIVE'|'SCHEDULED'|'EXPIRED'|'DISABLED';
export const windowsOverlap = (a: {startsAt: Date|null; endsAt: Date|null}, b: same) => boolean;
```

Tỉ lệ và kích thước gợi ý: đo kích thước hiển thị lớn nhất của từng ô trong CSS frontend
(`Smart-Cosmetics-Frontend/src/app/globals.css` / `palette.css`, các lớp `hero`, `promo`, `hot-products-banner`,
`top-selling-banner`, `brand`), gợi ý = 2×. BESTSELLER cố định 780×1950. HOT limit = `MAX_GROUPS` trong
`HotProductsSection.tsx`.

- [ ] **Step 1: Test thuần cho slots**

```ts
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
});
describe('windowsOverlap', () => {
  const d = (s: string) => new Date(s);
  it('nối tiếp không giao', () =>
    expect(
      windowsOverlap({ startsAt: null, endsAt: d('2026-12-01') }, { startsAt: d('2026-12-01'), endsAt: null }),
    ).toBe(false));
  it('null là vô hạn', () =>
    expect(windowsOverlap({ startsAt: null, endsAt: null }, { startsAt: d('2030-01-01'), endsAt: null })).toBe(true));
});
```

- [ ] **Step 2:** chạy `npx nx test catalog --testPathPatterns=banner-slots` → FAIL.
- [ ] **Step 3:** cài `banner-slots.ts` (khoảng `[startsAt, endsAt)`, null = vô hạn; LIVE khi `isActive && (!startsAt||startsAt<=now) && (!endsAt||endsAt>now)`).
- [ ] **Step 4:** test PASS.
- [ ] **Step 5: Entity + input:** thêm cột `startsAt`, `endsAt` (`timestamptz`, nullable), `caption` (varchar 120, nullable). `normalizeBannerInput`: nhận `startsAt/endsAt` (ISO hoặc null), `caption`; `title` bắt buộc khi `partial:false` (trim, 1–255); lỗi `endsAt <= startsAt` → mã `BANNER_SCHEDULE_INVALID`. HOT: `linkUrl` phải khớp `^/collections/[a-z0-9-]+$` và slug tồn tại (dùng repository danh mục sẵn có của catalog) → `BANNER_LINK_INVALID`.
- [ ] **Step 6: Test service (viết trước, theo mẫu post.service.spec.ts với repository giả):**
  - tạo banner BESTSELLER khi đã có 1 banner bật không hẹn giờ → ném `BANNER_SLOT_FULL` (409, `{position:'BESTSELLER', limit:1}`);
  - tạo BESTSELLER `startsAt=01/12` khi banner cũ `endsAt=01/12` → thành công;
  - bật lại (update `isActive:true`) banner trong ô đầy → 409; tắt thì luôn được;
  - `getPublicList` loại SCHEDULED/EXPIRED/DISABLED và cắt theo `limit`;
  - `reorder({position, ids})`: ids phải đúng tập banner của ô (thiếu/thừa → `VALIDATION_ERROR`), ghi `sortOrder` 0..n-1 trong một transaction.
- [ ] **Step 7:** cài service: đếm chồng lấn bằng truy vấn `isActive = true AND position = :p AND id <> :id AND (startsAt IS NULL OR startsAt < :end) AND (endsAt IS NULL OR endsAt > :start)` (null của banner mới coi như ±vô hạn) — số này `>= limit` thì 409. `getSlots(now)` trả định nghĩa + `liveCount/scheduledCount`. Mapper thêm `startsAt/endsAt/caption/displayStatus`.
- [ ] **Step 8:** TCP message mới (`BANNER_SLOTS`, `BANNER_REORDER`), BFF `GET /admin/content/slots`, `PUT /admin/content/banners/reorder` (quyền `content.update`, DTO class-validator), Swagger như các route cạnh đó.
- [ ] **Step 9:** `npx nx test catalog`, `npx nx test bff --testPathPatterns=content`, `npx tsc -p apps/catalog/tsconfig.app.json --noEmit`, `npx tsc -p apps/bff/tsconfig.app.json --noEmit`, eslint file đổi.

### Task 2 (backend): Bài viết lên lịch và ghim

**Files:** `.../entities/post.entity.ts`, `.../services/post.service.ts` + `post.service.spec.ts`, `.../utils/content-input.util.ts`, mapper, DTO/TCP/BFF như Task 1, sitemap nếu backend có route liệt kê bài.

- [ ] **Step 1: Test (thêm vào post.service.spec.ts):**
  - `getPublicList` và `getPublicDetail` bỏ bài `PUBLISHED` có `publishedAt > now`;
  - admin `status=SCHEDULED` → `status='PUBLISHED' AND publishedAt > now`; `status=PUBLISHED` → `publishedAt <= now`;
  - tạo bài PUBLISHED kèm `publishedAt` tương lai giữ nguyên ngày đó (không ép về now);
  - `setPins(['a','b'])` ghi `pinnedOrder` 0,1 và xoá ghim bài khác; 9 id → `POST_PINS_INVALID`; bài DRAFT/POLICY → `POST_PINS_INVALID`;
  - gỡ đăng (về DRAFT) hoặc đổi sang POLICY thì `pinnedOrder = null`;
  - `getPublicList({pinned:true})` trả bài ghim theo `pinnedOrder`.
- [ ] **Step 2:** FAIL → **Step 3:** cài (cột `pinnedOrder int null`, index) → **Step 4:** PASS.
- [ ] **Step 5:** mapper `pinnedOrder`, `displayStatus`; BFF `PUT /admin/content/posts/pins`, query `pinned` ở route khách.
- [ ] **Step 6:** chạy lại bộ test + tsc như Task 1; cập nhật `tools/smoke/e2e.mjs`: tạo banner BESTSELLER hẹn giờ tương lai → không có ở `/content/banners`; ghim 1 bài → có ở `?pinned=true`; dọn dẹp (xoá banner, bỏ ghim) cuối bước.

### Task 3 (frontend): Trang chủ dùng dữ liệu mới + làm mới ngay

**Files:** `src/types/content.ts`, `src/services/contentService.ts`, `src/services/adminContentService.ts`, `src/components/home/homeQueries.ts`, `src/components/layout/HomePage.tsx`, `src/components/ui/HotProductsSection.tsx`, `src/components/editorial/EditorialSection.tsx` (hoặc nơi lấy bài Góc làm đẹp), server fetch có `next: { tags: ['content'] }`, Create `src/app/api/revalidate/content/route.ts`, Create `src/lib/content/revalidateContent.ts`.

- [ ] **Step 1:** type mới theo hợp đồng API.
- [ ] **Step 2:** HOT: banner `position=HOT` đang hiện → mỗi banner là một nhóm: ảnh banner, `caption` (trống thì tên danh mục cha), tiêu đề = tên danh mục (từ cây danh mục theo slug của `linkUrl`), 2 sản phẩm `GET /products?collection={slug}&sort=-soldCount&limit=2`; nhóm tự động lấp phần còn lại (bỏ nhóm trùng danh mục), tổng ≤ `MAX_GROUPS`.
- [ ] **Step 3:** Góc làm đẹp: lấy `?pinned=true` trước, bài mới nhất lấp đủ 8, không trùng.
- [ ] **Step 4:** route `POST /api/revalidate/content`: đọc cookie của request, gọi `${API_INTERNAL_URL}/auth/me` kèm cookie; 401 nếu không đăng nhập, 403 nếu thiếu `content.update`; ngược lại `revalidateTag('content')` → `{ revalidated: true }`. Thêm tag `content` cho mọi fetch banner/bài phía server.
- [ ] **Step 5:** `revalidateContent(queryClient)`: gọi route trên (bỏ qua lỗi mạng, không chặn UI) rồi `invalidateQueries` khoá `content-banners` và các khoá bài của trang chủ.
- [ ] **Step 6:** tsc + eslint.

### Task 4 (frontend): Trang `/admin/content` mới

**Files:** `src/app/admin/content/page.tsx` (tab `?tab=layout|posts`), Create `src/components/admin/content/SlotMap.tsx`, `SlotPanel.tsx`, `BannerDialog.tsx`, `ImageCropField.tsx` (react-easy-crop, xuất WebP bằng canvas, tải qua `mediaService` folder `banners`/`content`), `LinkPicker.tsx` (danh mục từ cây `GET /products/categories`, tìm sản phẩm, tìm bài viết, hoặc URL tự gõ), `PostPinsPanel.tsx`; sửa form bài viết hiện có (ảnh bìa dùng `ImageCropField` 4:3, ngày đăng cho phép tương lai, tab Nháp/Lên lịch/Đã đăng); `package.json` thêm `react-easy-crop`.

- [ ] **Step 1:** `npm i react-easy-crop` (kiểm tra bản mới nhất hỗ trợ React 18).
- [ ] **Step 2:** SlotMap: danh sách ô theo `GET /admin/content/slots` (thứ tự trang chủ) + mục "Góc làm đẹp (bài ghim)"; mỗi dòng: tên, `liveCount/limit`, chấm trạng thái, nhãn fallback khi `liveCount=0`; chọn ô lưu ở `?slot=`.
- [ ] **Step 3:** SlotPanel: ảnh theo đúng `aspectRatio`, chip `displayStatus`, khoảng thời gian (định dạng `dd/MM HH:mm`, giờ Việt Nam), nút biểu tượng: Lên, Xuống (gọi reorder), Sửa, Bật/Tắt (xanh/trung tính), Xoá (đỏ, hộp xác nhận); "Thêm ảnh" khoá kèm lý do khi `liveCount >= limit` lúc này; ô "Xem như ngày" lọc lại danh sách bằng `bannerDisplayStatus` phía client; link "Mở trang chủ".
- [ ] **Step 4:** BannerDialog: tiêu đề bắt buộc, ImageCropField theo tỉ lệ ô + dòng "Gợi ý W×H", LinkPicker (HOT: chỉ chọn danh mục, kèm `caption`), bắt đầu/kết thúc (`datetime-local`, chuyển sang ISO theo `Asia/Ho_Chi_Minh`), bật/tắt; hiện lỗi `BANNER_SLOT_FULL` thành câu "Ô đã đủ N ảnh trong khoảng thời gian này — tắt hoặc hẹn giờ ảnh khác".
- [ ] **Step 5:** Tab Bài viết: tab trạng thái có số đếm; nút biểu tượng Ghim/Bỏ ghim (khoá kèm lý do khi đủ 8 / bài chưa đăng / bài chính sách); PostPinsPanel "Ghim trên trang chủ x/8" với Lên/Xuống.
- [ ] **Step 6:** mọi thao tác lưu gọi `revalidateContent`.
- [ ] **Step 7:** tsc + eslint; cập nhật `docs/frontend-rules/PAGE_MAP.md`, `COMPONENT_MAP.md`, `CHANGE_LOG.md`.

### Task 5 (điều phối): Kiểm tra thật và commit

- [ ] Build lại catalog, bff (`docker compose -f docker-compose.local.yaml up -d --build bff catalog`) và frontend.
- [ ] Trình duyệt (admin, 1440 + 390): thêm banner Bán chạy → trang chủ đổi ngay; ô đầy khoá nút; hẹn giờ hiện "Lên lịch"; HOT có thẻ admin + thẻ tự động; ghim bài hiện ở Góc làm đẹp; cắt ảnh đúng tỉ lệ.
- [ ] `node tools/smoke/e2e.mjs` đạt.
- [ ] Commit tách nhỏ (< 38 tệp mỗi commit), fetch kiểm tra rồi push `develop/v2` cả hai repo.
