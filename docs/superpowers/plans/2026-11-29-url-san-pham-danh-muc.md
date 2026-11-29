# Đường dẫn sản phẩm theo tên và trang danh mục `/collections`

**Mục tiêu:** URL giống các cửa hàng mỹ phẩm (Lam Thảo, Haravan/Shopify): `/products/{slug-tên}` thay cho mã SP,
`/collections/{slug-danh-mục}` thay cho `/products?category=…&subcategory=…`, `/collections/all` cho tất cả và tìm kiếm.
URL cũ không chết: chuyển hướng 308.

## Quy tắc slug (dùng chung: seed, quản trị tạo / đổi tên, dữ liệu hiện có)

- `slugify(tên)`: bỏ dấu (đ → d), chữ thường, ký tự khác a-z0-9 thành `-`, bỏ `-` thừa. Cùng hàm với
  `tools/seed/catalog-products.js` (`slugify`), đưa vào một chỗ dùng chung cho catalog.
- Sản phẩm: `slugify(tên)`; trùng thì thêm `-2`, `-3`… theo thứ tự mã SP. Sản phẩm đổi tên trong quản trị thì slug đổi
  theo, slug cũ KHÔNG giữ lại (đơn giản; mã SP vẫn chuyển hướng được).
- Danh mục: `slugify(tên)` (tên danh mục không trùng, đã kiểm tra); riêng cấp 4 "Chưa phân loại" (giữ chỗ) dùng
  `{slug cha}-chua-phan-loai`. Danh mục mới tạo qua quản trị (`resolvePath`) theo cùng quy tắc.
- Một lệnh chuyển dữ liệu hiện có: `tools/seed/slugs.js` (`npx nx run catalog:seed-slugs`), chạy lại không đổi gì.

## Backend

- `GET /products/:idOrSlug`: nhận mã SP (`/^SP\d{6}$/i`) hoặc slug.
- `GET /products?collection={slug}`: lọc theo danh mục có slug đó và mọi danh mục con (`all` = không lọc). Giữ
  `category` / `subcategory` cũ để tương thích.
- `GET /products/collections/{slug}` → `{ slug, name, level, breadcrumb: [{ name, slug }], children: [{ name, slug }] }`
  (`all` → `{ slug: 'all', name: 'Tất cả sản phẩm', level: 0, breadcrumb: [], children: các danh mục cấp 2 }`);
  404 `COLLECTION_NOT_FOUND`.
- `GET /products/categories` thêm `collections: [{ slug, name, level, parent_slug }]` (cấp 2–4, bỏ giữ chỗ).
- Sự kiện `product-upserted` mang `slug`; ai-bridge ghi `product_url = {FRONTEND_URL}/products/{slug}` (thiếu slug thì
  dùng mã như cũ). Đồng bộ lại toàn bộ bằng `resync-products` sau khi chuyển slug.

## Frontend

- `/collections/[slug]` (gồm `all`): trang danh sách hiện tại chuyển về đây; tiêu đề, breadcrumb, danh mục con lấy từ
  API collection; bộ lọc thương hiệu / giá / sắp xếp / trang nằm ở query (`?sort=…&brands=…&page=2`, tìm kiếm `?q=`).
- `/products` (không slug) → 308 tới `/collections/all` hoặc `/collections/{slug}` (đổi `category` / `subcategory` cũ
  sang slug), giữ các tham số lọc còn lại.
- `/products/{SP…}` → 308 tới `/products/{slug}`. Trang chi tiết đọc theo slug; `canonical` là URL slug.
- Mọi link nội bộ dùng slug: thẻ sản phẩm, gợi ý, đã xem, yêu thích, giỏ hàng, đơn hàng, chatbot, menu cấp 2–4, bộ lọc
  danh mục, breadcrumb, trang chủ (danh mục nổi bật, chăm sóc toàn diện, xem tất cả).

## Kiểm tra

- jest phần sửa; `node --test tools/seed/*.test.js`; tsc + eslint frontend.
- Thực tế: `/products/son-tint-bong-nookoi-blooming-moment-water-tint` 200; `/products/SP001588` 308 → slug;
  `/collections/ma-hong`, `/collections/mat-na-dat-set`, `/collections/all?q=son` đúng sản phẩm;
  `/products?category=Trang%20Điểm&subcategory=Má%20Hồng` 308 → `/collections/ma-hong`; e2e đạt.
