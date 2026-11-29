# Flash Sale có bộ đếm giờ

**Mục tiêu:** Thay "Deal hot" bằng chương trình Flash Sale thật: quản trị đặt khung giờ, sản phẩm, giá flash và số suất;
trang chủ có bộ đếm theo giờ kết thúc thật và thanh "Đã bán x/y"; giá flash áp ở máy chủ khi đặt hàng, suất trừ nguyên tử
khi giữ hàng, đơn huỷ thì trả suất (dùng đúng saga đặt hàng đang có).

**Kiến trúc:** Dữ liệu và quy tắc nằm ở catalog (bảng `flash_sales`, `flash_sale_items`), vì catalog đã sở hữu giá và
giữ hàng. Order không có bảng mới: lúc tính tiền, order đọc thông tin flash trong ảnh chụp sản phẩm của catalog và quyết
định dòng nào hưởng giá flash; lúc giữ hàng, catalog trừ suất trong cùng transaction giữ hàng và từ chối nếu hết suất.
BFF mở API công khai và API quản trị. Frontend: khối Flash Sale trang chủ, nhãn trên thẻ / trang chi tiết, trang quản trị.

**Repo:** backend (NestJS Nx: apps/catalog, apps/order, apps/bff, libs/interfaces), frontend (Next.js 15).
Chatbot không đổi trong đợt này (trợ lý vẫn báo giá thường; ghi chú ở cuối).

## Ràng buộc chung

- Không bộ đếm giả: mọi thời điểm lấy từ `starts_at` / `ends_at` trong database; frontend tính lệch giờ theo
  `server_time` của API.
- Giá do máy chủ quyết; trình duyệt không gửi giá. Hết giờ / hết suất thì về giá thường ngay.
- Code đúng kiểu đang có của từng app (TCP message pattern, `rpcError`, `Response.success`, DTO class-validator,
  TypeORM `synchronize`, mapper snake_case cho frontend). Commit tiếng Anh, không có dòng Co-Authored-By.
- Tối đa 2 agent chạy cùng lúc (RAM). Không chạy Docker build khi agent khác đang build.

## Quy tắc nghiệp vụ

1. Một đợt: `name`, `starts_at` < `ends_at`, dài tối đa 7 ngày, `is_active` (quản trị dừng sớm = false).
   Trạng thái suy ra: `UPCOMING` (chưa tới giờ), `ACTIVE` (đang chạy), `ENDED` (quá `ends_at`), `STOPPED` (`is_active` false).
2. Mỗi dòng: sản phẩm (đang bán), `flash_price` > 0 và < giá bán thường hiện tại, `quota` 1–10.000,
   `per_order_limit` 1–`quota` (mặc định 2), `sold` (máy chủ tự đếm). Một sản phẩm chỉ ở MỘT đợt có khung giờ chồng nhau.
3. Dòng đang hưởng giá flash khi: đợt ACTIVE và `sold < quota`.
4. Đặt hàng: số lượng > `per_order_limit` → lỗi `FLASH_SALE_LIMIT_EXCEEDED` (400, details `{ productCode, limit }`).
   Còn suất nhỏ hơn số lượng → dòng tính giá thường (không chia nửa flash nửa thường).
5. Giữ hàng: dòng có `flashSaleItemId` thì trong cùng transaction `UPDATE flash_sale_items SET sold = sold + q WHERE
id = $1 AND sold + q <= quota` kèm điều kiện đợt còn ACTIVE; không cập nhật được → `FLASH_SALE_UNAVAILABLE`
   (409, details `{ productCode }`), saga hoàn tác như hết hàng. Lưu `flash_sale_item_id`, `flash_quantity` vào
   `stock_reservations`.
6. Trả hàng giữ (release, đơn huỷ / hết hạn thanh toán): trừ lại `sold` theo `flash_quantity` (không âm). Commit không đổi suất.
7. Sửa đợt: không hạ `quota` dưới `sold`; không đổi `flash_price` khi đợt đang ACTIVE (dừng rồi tạo đợt mới).
   Xoá chỉ khi chưa bán suất nào; còn lại dùng "Dừng ngay".

8. Giá flash chỉ áp khi còn nhỏ hơn giá bán thường HIỆN TẠI (quản trị có thể hạ giá thường giữa đợt).
9. Voucher vẫn cộng dồn trên giá flash (mặc định đơn giản); giới hạn tính theo mỗi đơn, không theo khách.
10. Sắp xếp và lọc theo giá ở `GET /products` vẫn chạy trên giá thường trong SQL (chấp nhận; giá hiển thị là giá flash).

## Kết quả rà code trước khi làm (bắt buộc theo)

- `toProductResponse` dùng chung cho API công khai VÀ quản trị (`admin-product.service.ts`): lớp phủ giá flash đặt trong
  `ProductService` công khai (danh sách, chi tiết) và API flash sale, KHÔNG đặt trong mapper; form quản trị luôn thấy giá
  thường. Sự kiện / trang đồng bộ chatbot dùng `product-event.mapper` riêng: không gắn flash ở đó.
- Giỏ hàng, đơn hàng tính theo SẢN PHẨM (không theo biến thể); trang chi tiết hiện giá sản phẩm. Flash theo sản phẩm.
  Seed chỉ chọn sản phẩm mà mọi biến thể cùng giá.
- Giỏ hàng (`cart.service.ts`) lấy giá từ `catalogGateway.getProducts`: dùng MỘT hàm chung trong
  `checkout/utils/pricing.util.ts` (`effectiveUnitPrice(snapshot, quantity)`) cho giỏ hàng, tóm tắt thanh toán và tạo đơn.
- `stock.service.release` chỉ đổi các dòng `RESERVED` (`UPDATE … WHERE status = RESERVED RETURNING`): trả suất theo
  đúng các dòng trả về trong cùng câu lệnh / transaction, để huỷ do saga và hết hạn thanh toán gọi hai lần không trả suất hai lần.
- Lúc giữ hàng, kiểm tra `flashSaleItemId` thuộc đúng sản phẩm của dòng.
- Frontend lấy `/flash-sales/current` phía trình duyệt, không cache (`cache: 'no-store'`); thẻ và trang chi tiết tự bỏ
  giá flash khi `ends_at` đã qua theo đồng hồ đã chỉnh lệch.

## Hợp đồng API (BFF `/api/v1`, dữ liệu trong `data` như các API khác) — ĐÃ CHỐT, đổi gì phải báo lại

### Công khai

`GET /flash-sales/current` →

```json
{
  "server_time": "2026-11-29T08:00:00.000Z",
  "flash_sale": {
    "code": "FS-20261129-01", "name": "Flash Sale cuối tuần", "status": "ACTIVE",
    "starts_at": "...", "ends_at": "...",
    "items": [ { ...ProductResponse như GET /products, "flash_sale": FlashInfo } ]
  }
}
```

`flash_sale` = đợt ACTIVE kết thúc sớm nhất; không có thì đợt UPCOMING gần nhất trong 7 ngày; không có thì `null`.
Danh sách `items` giữ thứ tự `sort_order`, gồm cả dòng hết suất (`remaining` 0).

`FlashInfo` (cũng gắn vào mọi ProductResponse của `GET /products`, `GET /products/:id` khi sản phẩm thuộc đợt ACTIVE, ngược lại `null`):

```json
{
  "item_id": "12",
  "sale_code": "FS-20261129-01",
  "flash_price": 99000,
  "regular_price": 159000,
  "quota": 100,
  "sold": 37,
  "remaining": 63,
  "per_order_limit": 2,
  "starts_at": "...",
  "ends_at": "...",
  "status": "ACTIVE"
}
```

Khi dòng đang hưởng giá flash: `sale_price` = `flash_price`, `original_price` = giá gốc (hoặc giá thường nếu không có
giá gốc), `discount_percent` tính lại. Hết suất: giữ giá thường, `flash_sale.remaining` = 0.

### Quản trị (quyền như trang quản trị voucher)

- `GET /admin/flash-sales?status=UPCOMING|ACTIVE|ENDED|STOPPED&page=&limit=` → danh sách kèm số dòng, tổng suất, đã bán.
- `GET /admin/flash-sales/:code` → đợt + `items[]` (`product_code`, `name`, `image_url`, `regular_price`, `flash_price`,
  `quota`, `sold`, `per_order_limit`, `sort_order`).
- `POST /admin/flash-sales` body `{ name, starts_at, ends_at, items: [{ product_code, flash_price, quota, per_order_limit }] }`.
- `PUT /admin/flash-sales/:code` cùng body (theo quy tắc 7).
- `POST /admin/flash-sales/:code/stop` → `is_active` = false.
- `DELETE /admin/flash-sales/:code` → chỉ khi `sold` = 0 ở mọi dòng.
  Mã lỗi mới: `FLASH_SALE_NOT_FOUND`, `FLASH_SALE_INVALID_WINDOW`, `FLASH_SALE_OVERLAP` (details `{ productCode, saleCode }`),
  `FLASH_SALE_PRICE_INVALID` (details `{ productCode, regularPrice }`), `FLASH_SALE_LOCKED`, `FLASH_SALE_LIMIT_EXCEEDED`,
  `FLASH_SALE_UNAVAILABLE`.

### TCP nội bộ

- `ProductSnapshotTcpResponse` thêm `flashSale: { itemId, flashPrice, remaining, perOrderLimit, endsAt } | null`
  (`salePrice` vẫn là giá thường; order quyết định).
- `StockItem` thêm `flashSaleItemId?: string`.
- Order: `PricingLineInput` / `PricedLine` thêm `flashSaleItemId?: string`; summary và đơn hiện nhãn "Flash sale".
  Context saga mang `flashSaleItemId` sang bước giữ hàng.

## Task 1 (backend, 1 agent): catalog + order + BFF

- catalog `modules/flash-sale/` (entity, repository, service, admin/public TCP controller, mapper, validator):
  cache các dòng ACTIVE trong bộ nhớ, nạp lại mỗi 15 giây và ngay khi quản trị đổi; product mapper gắn `flash_sale`.
- catalog `stock.service`: trừ / trả suất theo quy tắc 5–6 (transaction sẵn có).
- order: đọc `flashSale` trong snapshot, quy tắc 4, mang `flashSaleItemId` vào reserve; thông báo lỗi tiếng Việt.
- BFF: controller công khai + quản trị, DTO + Swagger.
- Seed `tools/seed/flash-sales.js` (`nx run catalog:seed-flash-sale`): đợt mẫu `FS-DEMO` từ đầu giờ hiện tại tới +3 ngày,
  12 sản phẩm chăm sóc da / trang điểm còn hàng, rating cao; giá flash ≈ 70% giá thường làm tròn nghìn; suất 30–200;
  chạy lại thì dời khung giờ, không nhân đôi.
- Test: đơn vị cho quy tắc 2–7, tính giá order, mapper; e2e `tools/smoke/e2e.mjs` thêm bước đặt hàng flash + huỷ trả suất.

## Task 2 (frontend, 1 agent, chạy song song theo hợp đồng trên)

- `FlashSaleSection` trang chủ thay "Deal hot" khi API có đợt; không có đợt thì giữ Deal hot như cũ.
  Tiêu đề "FLASH SALE" + đồng hồ HH:MM:SS (quá 24 giờ thì "x ngày"), "Kết thúc sau" / "Bắt đầu sau"; hết giờ thì tải lại.
  Thẻ: giá flash, giá gạch, -x%, thanh "Đã bán x/y" thật, "Sắp hết" khi còn ≤ 20%, "Hết suất" khi 0; đợt sắp diễn ra
  hiện "Sắp mở bán". Responsive, `prefers-reduced-motion`, đồng hồ `aria-live="off"` + nhãn đọc được.
- ProductCard: nhãn "⚡ Flash sale". Trang chi tiết: dải flash có đồng hồ, "Còn x suất · tối đa y/đơn".
- Giỏ / thanh toán: nhãn "Flash sale" ở dòng hưởng giá; thông báo cho hai mã lỗi đặt hàng mới.
- Trang `/admin/flash-sales` (+ mục trong thanh bên quản trị): danh sách theo trạng thái, form tạo / sửa (giờ bắt đầu,
  kết thúc; chọn sản phẩm bằng ô tìm kiếm của API sản phẩm quản trị; giá flash, suất, giới hạn mỗi đơn; hiện giá thường
  và % giảm; báo lỗi theo mã), "Dừng ngay", "Xoá".

## Kiểm tra

- `npx jest` cho catalog, order, bff phần mới; `node --test tools/seed`; tsc + eslint frontend; `npm run build` frontend.
- Thực tế: seed đợt mẫu → trang chủ có đồng hồ chạy đúng; đặt 1 sản phẩm flash → giá flash ở thanh toán và đơn,
  `sold` +1; huỷ đơn → `sold` −1; đặt quá giới hạn → báo lỗi; quản trị tạo / dừng đợt.

## Ngoài phạm vi

- Chatbot báo giá flash (cần đồng bộ giá tạm thời sang knowledge graph) — làm sau nếu cần.
- Giới hạn theo khách qua nhiều đơn (hiện là theo mỗi đơn).
