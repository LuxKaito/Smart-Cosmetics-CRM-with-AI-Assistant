# Biến thể sản phẩm đúng nghiệp vụ — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Khách chọn biến thể (15ml / 50ml…) thì thấy đúng giá, đặt đúng giá, cửa hàng biết giao biến thể nào, kho trừ đúng biến thể; flash sale gắn với một biến thể; admin sửa giá/tồn kho từng biến thể.

**Architecture:** Biến thể là đơn vị bán (SKU). Catalog: tồn kho thật nằm ở `product_variants.stock_quantity`; `products.stock_quantity` = tổng các biến thể (cập nhật trong cùng transaction); `products.sale_price/original_price` = giá của biến thể nguồn giá: biến thể đầu tiên theo id vừa bán được (`is_sellable`, giá > 0) vừa còn hàng; hết hàng cả thì biến thể bán được đầu tiên; không có thì biến thể đầu tiên (`PRICE_SOURCE_ORDER_SQL`). Giá này tính lại khi admin sửa biến thể và khi giữ / trả hàng, nên thẻ sản phẩm luôn hiện giá khách mua được; `default_variant_id` (biến thể chọn sẵn ở trang chi tiết) là biến thể đó. Dòng cũ không mang biến thể vẫn gắn biến thể id nhỏ nhất. Mọi sản phẩm luôn có ≥ 1 biến thể (sản phẩm mới tạo kèm biến thể "Mặc định"). Order: dòng giỏ và dòng đơn mang `variantId` + tên biến thể; giá luôn tính lại từ catalog theo biến thể. Flash sale item có `variantId`.

**Tech Stack:** NestJS Nx (catalog, order, bff, ai-bridge; TCP + Kafka), TypeORM synchronize (cột mới phải nullable rồi backfill), Jest; Next.js 15 + React Query.

**Hiện trạng (đã kiểm tra):** 2288 sản phẩm, 5188 biến thể, mỗi sản phẩm ≥ 1 biến thể, không biến thể nào thiếu giá; 414 sản phẩm có biến thể khác giá; 7 sản phẩm có tồn kho khác tổng biến thể. `cart_items.variant_id` có cột nhưng luôn null, unique `(cart_id, product_code)`; `order_items` không có biến thể; flash sale item theo `productId`; DTO biến thể (`ProductVariantResponseDto`) đã có `variant_id, variant_title, sale_price, original_price, available, stock…`; cart DTO có `selectedVariant: null`. Route giỏ: `POST /cart/items {productId, quantity}`, `PATCH/DELETE /cart/items/:productId`.

## Global Constraints

- Commit tiếng Anh Conventional Commits, KHÔNG có Co-Authored-By; agent không commit, không chạy git add/commit/stash/reset.
- Không `docker compose down -v`, không xoá volume, không in bí mật.
- Python trên Windows đổi LF→CRLF: dùng Edit tool hoặc `newline=''`.
- KHÔNG sửa repo chatbot (`smart-cosmetics-chatbot`) — có việc dở của người dùng. Chatbot chỉ nhận dữ liệu qua ai-bridge (backend).
- Đơn cũ (không có biến thể) vẫn hiển thị và hoàn/huỷ được: biến thể của dòng cũ coi là biến thể mặc định khi trả kho.
- Nút thao tác trong bảng admin chỉ có biểu tượng (`IconActionButton`), chữ giao diện tiếng Việt.

## Hợp đồng API (backend và frontend dùng chung)

```ts
// Chi tiết sản phẩm: giữ các trường cũ, thêm
//   default_variant_id: string
//   price_min: number, price_max: number          // theo các biến thể đang bán
//   variants[]: { variant_id, variant_title, option1..3, sale_price, original_price, available, stock_quantity, image_url, sku,
//                 flash_sale: FlashSnapshot | null }   // flash chỉ có ở biến thể được gắn suất
//   flash_sale (cấp sản phẩm, giữ như cũ) = flash của biến thể mặc định nếu có, kèm variant_id
// Danh sách sản phẩm (thẻ): thêm price_min, price_max (thẻ hiện "từ …" khi khác nhau).

// Giỏ hàng
// POST   /cart/items           { productId: 'SP…', variantId?: string, quantity }
//        sản phẩm có > 1 biến thể mà thiếu variantId -> 400 VARIANT_REQUIRED; variantId không thuộc sản phẩm -> 400 VARIANT_INVALID
//        sản phẩm 1 biến thể: bỏ trống = biến thể đó
// PATCH  /cart/items/:productId?variantId=…   { quantity }      (variantId bỏ trống = biến thể mặc định, giữ tương thích)
// DELETE /cart/items/:productId?variantId=…
// Dòng giỏ: selectedVariant: { variant_id, variant_title } | null; giá dòng = giá biến thể (hoặc giá flash nếu suất gắn đúng biến thể)
// Gộp giỏ khách vãng lai giữ biến thể.

// Đặt hàng: items[].variantId (tuỳ chọn như trên). Lỗi kho: OUT_OF_STOCK kèm { productId, variantId, available }.
// Đơn hàng (khách + admin + email + PDF): items[].variant_id, items[].variant_title (null với đơn cũ).

// Flash sale admin: items[] thêm variantId (bỏ trống = biến thể mặc định). Một sản phẩm tối đa 1 dòng mỗi đợt (giữ quy tắc cũ).
//   Kiểm tra giá flash < giá biến thể; suất còn lại ≤ tồn kho biến thể (FLASH_SALE_QUOTA_EXCEEDS_STOCK như cũ, kèm variantId).
//   Phản hồi dòng flash thêm variant_id, variant_title.

// Admin sản phẩm: GET chi tiết trả variants (như trên). PUT /admin/products/:code nhận variants[]:
//   { variantId?: string (thiếu = tạo mới), title, sku?, salePrice, originalPrice?, stockQuantity, imageUrl? }
//   Biến thể bị bỏ khỏi danh sách: xoá nếu không có dòng giỏ/đơn đang mở giữ hàng, ngược lại 409 VARIANT_IN_USE.
//   Phải còn ≥ 1 biến thể (400 VARIANT_REQUIRED). salePrice > 0; originalPrice null hoặc > salePrice.
//   Sau khi lưu: products.stock_quantity = tổng, products.sale_price/original_price = biến thể mặc định; phát sự kiện sản phẩm như cũ.
```

---

### Task 1 (backend catalog): biến thể là đơn vị bán

**Files:** product/variant entities + mapper + DTO (`libs/interfaces/.../product/product.dto.ts`), `apps/catalog/src/app/modules/stock/services/stock.service.ts` (+spec), product service/admin-product service (+spec), flash-sale entity/util/service (+spec), product-event mapper (+spec), `tools/seed/catalog-products.js` (tồn kho sản phẩm = tổng biến thể), Create `tools/seed/variants-backfill.js` (+ nx target `seed-variants-backfill`, README).

- [ ] Test trước (jest, theo mẫu spec sẵn có):
  - giữ hàng `[{productCode, variantId, quantity}]` trừ đúng `product_variants.stock_quantity` (điều kiện `>= quantity`) và trừ `products.stock_quantity` cùng transaction; thiếu hàng biến thể -> OUT_OF_STOCK kèm variantId; trả hàng cộng lại đúng biến thể; dòng không có variantId -> biến thể mặc định.
  - quota flash chỉ trừ khi dòng mua đúng biến thể được gắn suất; mua biến thể khác -> giá thường, không đụng quota.
  - `checkProducts` (flash): giá flash so với giá BIẾN THỂ; suất ≤ tồn kho biến thể.
  - mapper chi tiết: `price_min/price_max`, `default_variant_id`, `variants[].flash_sale`.
  - admin cập nhật variants: tạo/sửa/xoá, ≥ 1 biến thể, VARIANT_IN_USE, cập nhật tổng kho + giá mặc định.
- [ ] Cài: `flash_sale_items.variant_id` (bigint, nullable lúc đầu); pricing API nội bộ cho order nhận `(productCode, variantId)`; sự kiện sản phẩm mang `variants` (title, giá, còn hàng) để ai-bridge dùng.
- [ ] Script backfill (idempotent, `--dry-run`): flash item thiếu variant -> biến thể mặc định; 7 sản phẩm lệch -> `stock = tổng biến thể`; in số dòng đổi.
- [ ] `npx nx test catalog`, tsc catalog.

### Task 2 (backend order + bff + ai-bridge)

**Files:** cart entity/service/mapper (+spec), `order-item.entity.ts`, checkout/order-place saga + `catalog.gateway.ts` (+spec), order mapper/DTO, PDF/email payload (pdf-generator, mail templates có dòng sản phẩm), BFF cart/order/admin-flash-sale/admin-product controllers + DTO, ai-bridge mapping (biến thể vào dữ liệu chatbot qua cột/JSON chatbot ĐANG CÓ — đọc `chatbot.repository.ts` để biết cột; nếu không có chỗ, đưa "Phân loại: 15ml 170.000đ; 50ml 354.000đ" vào trường mô tả giá/biến thể đang có, KHÔNG đổi schema chatbot), `tools/smoke/e2e.mjs`.

- [ ] Test trước: thêm 2 biến thể của cùng sản phẩm -> 2 dòng giỏ; thiếu variantId khi > 1 biến thể -> VARIANT_REQUIRED; đặt hàng 50ml ra đúng giá 50ml và `order_items.variant_id/variant_title`; huỷ đơn trả kho đúng biến thể; gộp giỏ giữ biến thể; đơn cũ không có biến thể vẫn map được.
- [ ] Cài: unique giỏ đổi thành `(cart_id, product_code, variant_id)` — cột variant_id dòng cũ null -> backfill biến thể mặc định (trong script Task 1 hoặc lúc đọc); `order_items.variant_id` (bigint null), `variant_title` (varchar 255 null).
- [ ] e2e: thêm bước chọn biến thể khác giá (SP002126: 50ml) -> giỏ đúng giá, đơn đúng giá và tên biến thể, kho biến thể giảm đúng; flash chỉ áp biến thể gắn suất.
- [ ] `npx nx test order`, `npx nx test bff`, tsc order/bff/ai-bridge, eslint file đổi.

### Task 3 (frontend)

**Files:** `src/types/product.ts`, cart types/services/store, `src/components/product-detail/*` (ProductOverview, khu giá + flash, chọn biến thể, nút thêm giỏ/mua ngay), `ProductCard.tsx` (giá "từ …"), giỏ hàng + checkout + chi tiết đơn (khách) + chi tiết đơn admin + email preview nếu có, admin flash sale form (chọn biến thể cho từng dòng, kiểm tồn theo biến thể), admin product form (bảng biến thể: tên, SKU, giá bán, giá gốc, tồn kho, ảnh; thêm/xoá bằng nút biểu tượng; tổng tồn kho chỉ đọc).

- [ ] Trang sản phẩm: biến thể đang chọn ở URL `?variant=<id>` (mặc định `default_variant_id`); đổi biến thể -> giá bán, giá gốc, % giảm, "Tiết kiệm", flash (chỉ hiện nếu biến thể có `flash_sale`), "Còn hàng/Hết hàng", ảnh (nếu biến thể có ảnh) đổi theo; biến thể hết hàng vẫn chọn được nhưng nút mua bị khoá kèm lý do.
- [ ] Thêm giỏ / mua ngay gửi `variantId`; giỏ, checkout, đơn hiện "Phân loại: …"; sửa số lượng / xoá theo `productId + variantId`.
- [ ] Thẻ sản phẩm: `price_min < price_max` thì "từ {price_min}".
- [ ] tsc + eslint; cập nhật docs/frontend-rules.

### Task 4 (điều phối): build, chạy backfill, e2e, trình duyệt (chọn 50ml Cocoon -> 354.000đ, thêm giỏ, đặt hàng, admin thấy "50ml"), commit tách nhỏ, fetch rồi push.

## Nhãn phân loại (tên lựa chọn theo sản phẩm)

Thay chữ "Phân loại" chung bằng tên đúng của lựa chọn, như Hasaki: "Dung tích: 15ml" (sữa rửa mặt, serum, tẩy trang, chống nắng), "Màu sắc: Brick Red (Đỏ Gạch)" (son, phấn), "Mùi hương: Santal" (nước hoa, xịt thơm), "Phân loại: 1 Miếng" (mặt nạ, dụng cụ, combo).

- **Dữ liệu:** `products.variant_label varchar(40) null` (synchronize thêm cột). Giá trị: một nhãn của `VARIANT_LABELS` (`libs/constants/src/lib/variant-label.constant.ts`: Dung tích, Khối lượng, Màu sắc, Mùi hương, Kích thước, Phân loại) hoặc hai nhãn khác nhau ghép " / " cho sản phẩm hai lựa chọn ("Màu sắc / Dung tích", cùng thứ tự với tên biến thể "Đỏ / 50ml"). null = tự động: mọi nơi hiện "Phân loại".
- **Hợp đồng:** `variant_label` ở sản phẩm (chi tiết, danh sách, flash sale công khai: `ProductResponseDto`), dòng flash quản trị (`AdminFlashSaleItemDto`), `selectedVariant.variant_label` của giỏ (null khi catalog không trả lời), dòng tóm tắt thanh toán, dòng đơn (`OrderLineDto`). TCP: `ProductSnapshotTcpResponse.variantLabel`; Kafka đơn `OrderEventItem.variantLabel`; PDF `OrderInvoiceItem.variantLabel`. Sự kiện `product-upserted` (chatbot) KHÔNG mang nhãn.
- **Quản trị:** `POST/PATCH /admin/products` nhận `variantLabel` (nhãn hợp lệ hoặc null = tự động; sai: 400 VALIDATION_ERROR); không gửi = giữ nguyên.
- **Đơn:** chụp `order_items.variant_label varchar(40) null` lúc đặt (như `variant_title`), lấy từ ảnh chụp sản phẩm của catalog. Email và hoá đơn PDF in "{variant_label ?? 'Phân loại'}: {variant_title}"; đơn cũ null -> "Phân loại: …".
- **Điền dữ liệu có sẵn:** `npx nx run catalog:seed-variant-labels -- --dry-run` rồi chạy thật (`tools/seed/variant-labels.js`, quy tắc trong `tools/seed/variant-label.js` + test). Chỉ điền sản phẩm còn null (`--force` tính lại cả nhãn quản trị đã chọn), dùng tên lựa chọn và loại sản phẩm của JSON nguồn (`tools/seed/.cache/lamthao-descriptions`) khi tên biến thể còn trùng, không thì tên biến thể + danh mục. Giá trị toàn ml -> Dung tích, toàn g -> Khối lượng (kể cả khi nguồn ghi nhầm "Dung Tích: 2g"); tên "Tiêu đề" / "Kích thước" của Haravan không đáng tin; "Màu sắc" của nguồn chỉ tin khi giá trị có tên màu; đồ trang điểm có màu -> Màu sắc; nước hoa / xịt thơm / sữa tắm / khử mùi -> Mùi hương; quy cách đóng gói (1 Hộp, Combo) và còn lại -> Phân loại; chỉ có "Default Title" -> null. Lựa chọn không đổi giữa các biến thể (mọi màu đều "6g") không vào nhãn.
- **Frontend:** `variantLabelOf(x)` (`src/lib/variantLabel.ts`, xuất lại ở `src/lib/variants.ts`) = `variant_label` đã trim, trống thì "Phân loại"; dùng ở ô chọn trang sản phẩm, thẻ / dải flash sale, giỏ, thanh toán, chi tiết đơn (khách, quản trị). Form sản phẩm quản trị có ô "Tên phân loại" (danh sách trên + "Tự động (Phân loại)" = null).
