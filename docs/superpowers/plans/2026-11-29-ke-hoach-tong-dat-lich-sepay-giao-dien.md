# Kế hoạch tổng: đặt lịch về backend, SePay, đồng bộ chatbot, giao diện cửa hàng — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** LuxBerry hoàn chỉnh ở mức cơ bản nhưng đúng nghiệp vụ: lịch hẹn tư vấn là nghiệp vụ của backend cửa hàng (web, nhân viên, chatbot cùng dùng), thanh toán SePay không còn lỗi đối soát, chatbot nhận đủ dữ liệu cần trả lời, giao diện cửa hàng (footer, chi tiết sản phẩm, bộ lọc) đẹp, nhanh, đúng UX, responsive.

**Spec:** các yêu cầu của chủ dự án ngày 28–29/11/2026 (chốt "toàn bộ": 11 việc + 6 chỗ hở + footer / trang chi tiết / bộ lọc theo tham khảo lamthaocosmetics.vn); khảo sát code cùng ngày.

## Global Constraints

- Ba repo: backend `Smart-Cosmetics-Backend` (nhánh `develop/v2`, push cả `develop/v2` và `main`), frontend `Smart-Cosmetics-Frontend` (repo smart-cosmetics-frontend, app ở thư mục gốc, nhánh `main`), chatbot `smart-cosmetics-chatbot` (`main`).
- Commit tiếng Anh, Conventional Commits, **không có dòng `Co-Authored-By`**; ≤ 50 file mỗi commit ở backend (hook lint trên Windows).
- Máy 16 GB RAM: tối đa 2 agent cùng lúc; nx luôn `--parallel=1`; `next build` một lần cuối mỗi đợt với `NODE_OPTIONS=--max-old-space-size=2048`; không build Docker khi agent đang chạy test.
- Không viết cứng thông tin cửa hàng / quy tắc nghiệp vụ: mọi giá trị admin cần đổi nằm ở trang Cài đặt (`shop_settings` của catalog).
- Giữ nguyên quy trình đơn hàng và saga hoàn tác hiện có; không thêm bảng hoàn tiền, không mã HT, không email hoàn tiền.
- Không lấy ảnh / dữ liệu / tài sản thương hiệu của cửa hàng khác (Lam Thảo chỉ tham khảo bố cục). Icon tự dựng (lucide-react / SVG), màu và logo LuxBerry.
- Không gửi email thật khi thử (`MAIL_HOST` trống → Mailpit); Google Calendar mặc định tắt.
- Tài liệu chuẩn: NestJS (TCP `@MessagePattern`, `registerAs`, `@nestjs/schedule`), TypeORM, Next.js 15 App Router (server component, `next/image`, `generateMetadata`), React Query, react-hook-form + zod, Alembic.

---

## Đợt 0 — Ổn định đợt vừa làm (người điều phối)

- [ ] Build lại image chatbot sau khi đưa mã ra thư mục gốc; `docker compose up -d`; `/api/v1/ready` OK.
- [ ] Thử: `/admin/settings` (đăng nhập lại admin) sửa phí ship → `GET /checkout/summary` đổi theo sau ≤ 90 giây; `GET /shop`.
- [ ] Chạy `tools/smoke/e2e.mjs`; sửa phần e2e còn gọi route đã gỡ (`/ai/account/email*`, dev-login).
- [ ] Commit + push chatbot (cấu trúc mới).

## Đợt 1 — Lịch hẹn tư vấn chuyển về backend (service `booking`)

### Thiết kế

- **Nguồn sự thật cho logic: code Python đang chạy** (`smart-cosmetics-chatbot/src/chatbot/booking/service.py` + test). B2 PORT nguyên luật tính chỗ trống theo **ghế (`seat`)**: mỗi lịch giữ một ghế 1…`consultants` suốt thời lượng; một khung trống khi còn ít nhất một ghế rảnh suốt `[start, start + duration)` (không đếm "số lịch chồng" — sai khi lịch dài chồng hai lịch ngắn nối tiếp). Mọi chỗ khác với Python (lead time khi đổi/huỷ, giới hạn khách…) phải liệt kê trong báo cáo.
- **Service mới `apps/booking`** (NestJS, TCP + Kafka producer, TypeORM, database `booking_db` trên PostgreSQL của cửa hàng, cổng TCP kế tiếp theo quy ước trong `docs/quy-uoc-dat-ten.md`).
- **Bảng `appointments`**: `id`, `code` (`LH-YYYYMMDD-NNN`, sinh trong transaction theo ngày), `customer_code`, `customer_name`, `customer_email`, `customer_phone`, `service_code`, `service_name` (ảnh chụp lúc đặt), `duration_minutes`, `seat` (1…consultants), `starts_at`, `ends_at` (timestamptz), `status` (`confirmed|cancelled|completed|no_show`), `note`, `cancel_reason`, `cancelled_by` (`customer|staff`), `source` (`web|chatbot|staff`), `google_event_id`, `calendar_status` (`pending|synced|failed|skipped`), `reminder_sent_at`, `created_at`, `updated_at`. Index `(starts_at)`, `(customer_code, status)`.
- **Bảng `notification_outbox`** trong booking_db (giữ đúng mẫu transactional outbox đã làm): ghi cùng transaction với đặt / đổi / huỷ / nhắc; relay trong chính service booking (`FOR UPDATE SKIP LOCKED`, 5 giây) phát Kafka `appointment-notification` (hợp đồng có sẵn, thêm `kind: 'reminder'`).
- **Quy tắc** đọc từ Cài đặt (catalog, TCP, cache 60 giây; chưa đọc được → 503 `SETTINGS_UNAVAILABLE`): `booking.open/close/slotMinutes/consultants/leadMinutes/maxDaysAhead/maxActivePerCustomer` + **mới** `booking.services: [{code, name, minutes, description, prepare: string[], active}]` (giá trị khởi tạo = 2 dịch vụ đang viết cứng trong chatbot: `soi_da` 30 phút, `tu_van_routine` 45 phút, kèm câu dặn chuẩn bị).
- **Giờ trống**: khung `slotMinutes` từ `open` tới `close - duration`, theo giờ Asia/Ho_Chi_Minh; một khung trống khi số lịch `confirmed` chồng lên < `consultants`; bỏ khung trước `now + leadMinutes`; ngày trong `[hôm nay, hôm nay + maxDaysAhead]`.
- **Chống đặt trùng chỗ**: transaction + `pg_advisory_xact_lock(hashtext('booking:' || ngày))` rồi đếm lại trước khi ghi; mỗi khách tối đa `maxActivePerCustomer` lịch `confirmed` trong tương lai; cùng khách không đặt hai lịch chồng giờ.
- **Đổi / huỷ** (khách): chỉ lịch `confirmed` của chính khách, trước giờ hẹn ít nhất `leadMinutes`; đổi giờ = kiểm tra như đặt mới, giữ mã lịch, outbox `rescheduled` (kèm giờ cũ). Huỷ bắt buộc lý do. **Nhân viên**: huỷ / đổi bất kỳ lịch `confirmed` (bắt buộc lý do, `cancelled_by=staff`), chốt `completed|no_show` từ giờ hẹn trở đi.
- **Nhắc lịch**: cron mỗi 15 phút (`@nestjs/schedule`, giờ VN): lịch `confirmed` bắt đầu trong 24 giờ tới, `reminder_sent_at IS NULL`, và **được đặt / đổi giờ lần cuối trước giờ hẹn hơn 24 giờ** (đặt sát giờ thì thư xác nhận đã đủ) → outbox `reminder`, ghi `reminder_sent_at`. Đổi giờ → `reminder_sent_at = NULL`.
- **Chống gửi trùng**: khoá dedup của mail đổi namespace thành `appointment-notification:booking:{outboxId}` (outbox mới đánh số lại từ 1, không được trùng khoá cũ `appointment-notification:{outboxId}` của outbox chatbot); kiểm tra TTL khoá trong mail.
- **Google Calendar** (tuỳ chọn, `BOOKING_CALENDAR_MODE=off|on`, mặc định `off`): `googleapis`, OAuth client + refresh token của tài khoản cửa hàng (file trong `secrets/google/`, không commit); tạo / sửa / xoá sự kiện sau commit, ghi `calendar_status`; job thử lại `pending|failed`.
- **BFF**:
  - Khách (đăng nhập, role CUSTOMER): `GET /appointments/services`, `GET /appointments/slots?service=&date=`, `POST /appointments`, `GET /appointments/my`, `GET /appointments/:code`, `PATCH /appointments/:code/reschedule`, `PATCH /appointments/:code/cancel`. `GET /appointments/services` công khai.
  - Nhân viên (`appointment.manage` — quyền mới cho STAFF, ADMIN): `GET /staff/appointments?date=`, `PATCH /staff/appointments/:code` (`{action: complete|no_show|cancel|reschedule, reason?, startsAt?}`).
  - Chatbot (token dịch vụ HS256 `CHATBOT_JWT_SECRET`, `role: service`, header `X-Customer-Code`): `/internal/booking/*` gọi đúng các use case của khách với `source=chatbot`.
- **Chatbot**: tool đặt lịch / MCP booking gọi BFF `/internal/booking/*` (httpx), **chuyển tiếp chính token khách do BFF ký** (BFF xác minh chữ ký + `role` khách, không tin header tự khai; `/internal/*` chỉ nhận từ mạng nội bộ `cosmetics-chatbot-link`, chặn khi đi qua tunnel); bỏ `booking/service.py` (phần dữ liệu), `notify.py`, `outbox.py`, `google_client.py`, route `/staff`, `/appointments` của chatbot; migration 0014 bỏ `appointments`, `notification_outbox` (chỉ sau khi đã chép dữ liệu); prompt giữ quy tắc xác nhận trước khi đặt.
- **ai-bridge**: bỏ `AppointmentOutboxPoller` và quyền đọc outbox chatbot.
- **Chép dữ liệu cũ**: script `tools/dev/migrate-appointments.mjs` (chạy thử mặc định) chép `appointments` của chatbot sang booking_db (giữ mã `LH-…`, map trạng thái, `source=chatbot`), chạy TRƯỚC migration 0014.
- **Thứ tự triển khai**: booking (bảng tự tạo) → chép dữ liệu → BFF + ai-bridge mới → chatbot mới + migration 0014.

### Task B1: Hợp đồng (người điều phối, commit trước) — gom MỌI thay đổi hợp đồng của Đợt 1 và Đợt 4

- Cài đặt: `booking.services`, `shop.highlights`, `shop.socials` — **dòng `id=1` đã tồn tại**: cột mới nullable, mapper điền giá trị mặc định khi null, có test cho dòng cũ.
- Lọc sản phẩm: DTO `GET /products/filters` trả thêm `priceRange {min,max}` thật và `count` cho mỗi thương hiệu (agent backend đọc API hiện có trước, chỉ thêm).
  `libs/constants`: TCP `BOOKING.*`, quyền `APPOINTMENT_MANAGE`, mã lỗi (`SLOT_UNAVAILABLE`, `BOOKING_LIMIT_REACHED`, `BOOKING_TOO_LATE`, `APPOINTMENT_NOT_FOUND`, `INVALID_APPOINTMENT_STATUS`); `libs/interfaces/src/lib/gateway/booking/booking.dto.ts` (DTO + class-validator), `tcp/booking`; `AppointmentNotificationEvent.kind` thêm `reminder`; `ShopSettings.booking.services` + DTO sửa.

### Task B2: Service booking (agent backend)

Catalog: thêm `booking.services`, `shop.highlights`, `shop.socials` vào settings (validate, mặc định); product: `priceRange` + `count` cho `GET /products/filters`, lọc nhiều thương hiệu.
`apps/booking/**` + spec (giờ trống, giới hạn, khoá, đổi/huỷ, outbox, nhắc lịch, mã lịch); `docker-compose.local.yaml`, `.env.example`, `tools/dev/shop.mjs` nếu cần; catalog: `booking.services` trong cài đặt (mặc định + kiểm tra); mail: mẫu thư `reminder` và `cancelled_by=staff`.

### Task B3: BFF + ai-bridge + script chép dữ liệu (agent backend, sau B2)

### Task B4: Chatbot gọi backend (agent chatbot, sau B3)

### Task B5: Giao diện đặt lịch (agent frontend, sau B1 — làm song song B2/B3 với dữ liệu giả, nối API khi B3 xong)

- `/dat-lich`: 4 bước có thanh tiến trình — ① chọn dịch vụ (thẻ: tên, thời lượng, mô tả) ② chọn ngày (dải 14 ngày cuộn ngang trên mobile, lịch tháng trên desktop; ngày ngoài phạm vi mờ) ③ chọn giờ (lưới ô theo buổi Sáng / Chiều / Tối; ô hết chỗ mờ, không bấm được) ④ xác nhận (thông tin khách từ tài khoản, ghi chú ≤ 500 ký tự, tóm tắt) → trang thành công có mã lịch, nút "Thêm vào Google Calendar", "Xem lịch hẹn". Khung tóm tắt dính bên phải (desktop) / thanh dưới (mobile). Chưa đăng nhập → chuyển đăng nhập rồi quay lại đúng bước.
- `/account/appointments`: tab Sắp tới / Đã qua / Đã huỷ; đổi giờ (chọn lại ngày giờ, cùng lưới), huỷ (hộp xác nhận + lý do).
- `/staff/appointments`: chọn ngày, danh sách theo giờ, nút Hoàn thành / Không đến / Đổi giờ / Huỷ (lý do bắt buộc).
- Lối vào: nút "Đặt lịch tư vấn" ở Header, trang chủ, trang chi tiết sản phẩm, trang Phân tích da; link trong email lịch hẹn.

## Đợt 2 — SePay: sửa 6 lỗi (backend + frontend), giữ nguyên quy trình

Theo `docs/superpowers/plans/2026-11-29-sepay-doi-soat-hoan-tien.md` đã thu gọn:

1. Khoản `UNDERPAID` **ra khỏi "Cần xử lý"** (không thêm action resolve): nhãn suy từ trạng thái đơn lúc đọc — đơn còn chờ → "Chờ khách chuyển nốt"; đơn đã huỷ → "Đơn đã huỷ, hoàn tiền ở đơn" (đơn đã bật `refund_required`, hoàn bằng nút "Đã hoàn tiền" của mục 5 — một đường duy nhất).
2. Khoản `MATCHED/OVERPAID` không cho "Bỏ qua"; chỉ "Đã hoàn phần thừa" (ghi mã tham chiếu) — trạng thái khoản vẫn `MATCHED`.
3. Ô "Gắn vào đơn" nhận `DH…` hoặc `LB…`; giá trị điền sẵn đúng.
4. Mã dán liền số: `(?<![A-Z])LB(\d{6})(?!\d)`; tiền vào sai tài khoản có mã → `UNMATCHED/OTHER_ACCOUNT`; `transferType` thiếu → `in`.
5. Đơn có `refund_required`: nút "Đã hoàn tiền" (nhân viên `payment.reconcile`) nhập mã tham chiếu lệnh chuyển + ghi chú → lưu `refunded_at`, `refunded_by`, `refund_reference`, `refund_note` trên `orders`, tắt cờ, ghi `order_status_history`.
6. Chi tiết đơn (nhân viên): mã thanh toán `LB…`, đã nhận / còn thiếu, danh sách khoản tiền (mã tham chiếu ngân hàng có nút chép, "Mã bên cổng thanh toán" = id SePay, thời gian, số tiền). Chi tiết đơn (khách): mã thanh toán, mã tham chiếu. Trang QR: đồng hồ đếm ngược tới hạn, nút "Huỷ thanh toán" (huỷ đơn chưa nhận đồng nào, qua saga huỷ có sẵn), dòng hướng dẫn gọi hotline (từ Cài đặt) nếu đã chuyển mà 5 phút chưa cập nhật.

## Đợt 3 — Đồng bộ thêm cho chatbot

- [ ] catalog: tạo / sửa đánh giá → `productEventService.emitUpserted([productId])` (điểm, số đánh giá sang chatbot).
- [ ] order → ai-bridge → chatbot: thêm `payment_status`, `refund_required` vào sự kiện đơn và bảng `orders` của chatbot (migration); tool `get_my_order_detail` trả trạng thái thanh toán.

## Đợt 4 — Giao diện cửa hàng (frontend)

Tham khảo bố cục lamthaocosmetics.vn (không dùng ảnh / chữ / logo của họ). Thư viện: giữ Tailwind; thêm `lucide-react` (icon), `embla-carousel-react` (gallery, dải ngày), Radix primitives (`@radix-ui/react-dialog`, `-tabs`, `-accordion`, `-popover`) cho drawer, tab, accordion có sẵn a11y — chỉ thêm gói nào thực dùng.

### F1 Footer (vừa phải, không to như tham khảo)

- Dải **cam kết dịch vụ** 5 ô tròn (icon hồng LuxBerry + 2 dòng chữ), cuộn ngang trên mobile: mặc định "Giao hàng miễn phí — đơn từ {ngưỡng từ Cài đặt}", "Gói quà miễn phí", "Xuất hoá đơn VAT", "Khắc son miễn phí", "Đổi trả trong {N} ngày" — **admin sửa được** ở Cài đặt (`shop.highlights: [{icon, title, subtitle}]`, tối đa 6, icon chọn từ bộ có sẵn).
- Khối thông tin: logo LuxBerry, tên, địa chỉ, hotline, email, giờ mở cửa (Cài đặt); 3 cột link (Chăm sóc khách hàng, Về LuxBerry, Hỗ trợ); mạng xã hội (link trong Cài đặt `shop.socials`, ẩn nếu trống); dòng bản quyền. Chiều cao desktop ~ 360–420px; mobile accordion cho các cột link.

### F2 Trang chi tiết sản phẩm (bố cục như tham khảo)

- Trái: ảnh chính + dải thumbnail dọc (desktop) / ngang (mobile), vuốt, phóng to (lightbox), `next/image` có `sizes`, ảnh đầu `priority`; dưới gallery: dải voucher đang có (lưu voucher bằng API có sẵn).
- Phải: tên, chip (thương hiệu → link lọc, danh mục, "Đã bán N"), sao + số đánh giá (cuộn tới tab đánh giá), khung giá (giá gốc gạch, giá bán, "Tiết kiệm X", % giảm, "Giá đã gồm VAT"), mô tả ngắn, lưới biến thể (hết hàng mờ, có ảnh biến thể thì đổi ảnh chính), số lượng (giới hạn theo tồn), "Thêm vào giỏ", "Mua ngay"; 3 thẻ cam kết (freeship theo ngưỡng Cài đặt, hotline, chính hãng).
- Dưới: tab "Thông tin sản phẩm" (mô tả, thành phần, cách dùng; thu gọn + "Xem thêm") / "Đánh giá"; cột phải "Sản phẩm liên quan"; "Sản phẩm vừa xem" (localStorage, tối đa 10). Mobile: thanh "Thêm vào giỏ / Mua ngay" dính đáy.
- Server component lấy dữ liệu + `generateMetadata` (title, description, ảnh OG); phần tương tác tách client component nhỏ.

### F3 Trang danh sách + bộ lọc

- Lỗi hiện có cần sửa: thanh giá chặn ở 2.000.000đ do viết cứng (`ProductSection.tsx:130,171`; giá cao nhất 3.788.000đ; API chưa trả khoảng giá); **cột lọc bị cắt, có thanh cuộn riêng** (ảnh người dùng) — tái hiện ở viewport ~1366×768 và 1440×900 trước khi sửa; danh sách thương hiệu 313 mục không tìm được; rà các lỗi khác (lọc không đồng bộ URL, phân trang, mobile).
- Ảnh sản phẩm hotlink từ `product.hstatic.net` / `cdn.hstatic.net`: thêm `images.remotePatterns`; trang chi tiết phải đẹp với 285 sản phẩm chỉ có 1 ảnh (ẩn dải thumbnail khi chỉ 1 ảnh).
- Sidebar (desktop) / drawer từ dưới (mobile, nút "Lọc (n)"): danh mục dạng cây; **Khoảng giá** dạng nút chọn nhanh `0 – 500.000đ`, `500.000đ – 1.000.000đ`, `Trên 1.000.000đ` + ô nhập từ–đến; **Thương hiệu**: ô tìm kiếm (bỏ dấu tiếng Việt), hiện 8 + "Xem thêm", chọn nhiều, có số lượng sản phẩm; Loại da; nút "Xoá lọc"; chip các lọc đang chọn trên đầu danh sách.
- Thanh sắp xếp: Bán chạy / Mới nhất / Giá thấp → cao / Giá cao → thấp + "Hiển thị 20/40/60". Mọi lọc nằm trên URL (chia sẻ, back được); React Query giữ trang trước khi chuyển (`placeholderData`), skeleton khi tải.
- Backend nếu cần: `GET /products/filters` trả số lượng theo thương hiệu, khoảng giá thật (min/max); lọc nhiều thương hiệu, nhiều khoảng giá.

### F4 Tốc độ và responsive (kiểm chứng bằng số)

- Lighthouse mobile trang chủ, danh sách, chi tiết trước / sau (mục tiêu Performance ≥ 85, LCP < 2,5 s, CLS < 0,1); kiểm tra 360px, 768px, 1280px, 1440px.
- `next/image` đúng `sizes`, `remotePatterns` cho CDN ảnh; không chặn render bằng fetch phía client cho dữ liệu đầu trang; tách bundle nặng (`dynamic()` cho lightbox, chatbot widget); React Query `staleTime` hợp lý.

### F5 Dọn trang trùng

- Xoá `/verify-otp`; `/orders` → redirect `/account/orders`; `/change-password` → redirect `/account/change-password`.

## Đợt 4b — Bỏ dữ liệu viết cứng (rà soát 29/11: 21 chỗ)

Mọi thay đổi hợp đồng dưới đây gom vào **B1** (một lần sửa `shop_settings` + DTO + trang Cài đặt), cột mới nullable + mặc định trong mapper.

| #   | Chỗ viết cứng                                                                                                                                   | Quyết định                                                                                                                                                         |
| --- | ----------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 1   | FLASH SALE trang chủ = 20 SP mới nhất + đồng hồ giả tới 23:59 (`HomePage.tsx:103-131`, `FlashDeals.tsx:37-41`)                                  | Đổi thành **"Deal hot"** = sản phẩm giảm giá nhiều nhất thật: catalog thêm sort `-discountPercent` (tính từ giá gốc / giá bán); **bỏ đồng hồ giả**                 |
| 2   | Mega menu 6 nhóm / ~70 mục con (`CategorySidebar.tsx:42-208`)                                                                                   | Lấy từ `GET /products/categories` (server, cache); không còn link chết                                                                                             |
| 3   | Nội dung Chính sách đổi trả (`chinh-sach-doi-tra/page.tsx:11-32`)                                                                               | Bài viết loại mới **`POLICY`** trong content (admin soạn bằng trình soạn có sẵn), trang đọc `GET /content/posts/chinh-sach-doi-tra`; seed nội dung hiện tại        |
| 4   | "LuxBerry có gì HOT?" 14 nhóm + ảnh (`hotProductGroups.ts`, `HotProductsSection.tsx`)                                                           | Nhóm = danh mục con có nhiều lượt bán nhất (`/products/categories` + `GET /products?subcategory=&sort=-soldCount`); ảnh nhóm = ảnh sản phẩm bán chạy nhất của nhóm |
| 5   | Dịch vụ tư vấn trong chatbot (`core/config.py:40-53`, `confirmation.py:24`)                                                                     | `booking.services` trong Cài đặt (Đợt 1)                                                                                                                           |
| 6   | Tab "Top bán chạy" 8 từ khoá (`BestSellerSection.tsx`)                                                                                          | Tab = danh mục gốc; dữ liệu `sort=-soldCount`; ảnh bên trái = banner vị trí mới `BESTSELLER` (admin đổi được)                                                      |
| 7   | "Chăm sóc toàn diện" cây 5 × ~40 tab (`ComprehensiveCareSection.tsx`)                                                                           | Cây từ `/products/categories`                                                                                                                                      |
| 8   | 8 ô "Danh mục nổi bật" (`HomePage.tsx:42-93`, bản trùng `homeData.ts`)                                                                          | 8 danh mục con nhiều sản phẩm nhất, ảnh = sản phẩm tiêu biểu                                                                                                       |
| 9   | Khoảng giá 0–2.000.000đ (`ProductSection.tsx:130,171`)                                                                                          | `GET /products/filters` trả `priceRange` thật (Đợt 4 F3)                                                                                                           |
| 10  | Phương thức thanh toán COD/SEPAY cố định (FE `checkout/page.tsx:819-851`, BE `checkout.service.ts:63`)                                          | Cài đặt `payment.methods {cod, sepay}` (admin bật/tắt, ít nhất 1 bật); checkout hiện theo `availablePaymentMethods`                                                |
| 11  | Số ngày giao 1–2 / 3–5, tỉnh "nội thành" theo chuỗi HCM (`pricing.util.ts:11-14,97-107,134`; FE dự phòng "1 - 2 ngày")                          | Cài đặt `shipping.innerProvinces[]`, `shipping.innerDays {min,max}`, `shipping.nationwideDays {min,max}`; FE bỏ chuỗi dự phòng                                     |
| 12  | Hạng thành viên ≥15tr / 6tr / 2tr (`ai-bridge/.../chatbot-mapping.util.ts:248-252`)                                                             | Cài đặt `loyalty.tiers [{name, minSpent}]`; ai-bridge đọc qua TCP catalog (cache)                                                                                  |
| 13  | Chatbot nói "không có dữ liệu khuyến mãi", chuyển CSKH câu ship / voucher / đổi trả (`prompts.py:122`, `policy_guard.py`, `smalltalk_guard.py`) | Chatbot trả lời bằng dữ liệu thật: voucher `GET /vouchers`, phí ship / ngưỡng / số ngày giao từ `GET /shop`, chính sách đổi trả từ bài `POLICY`                    |
| 14  | Dòng chữ chạy đầu trang (`Header.tsx:84-93`)                                                                                                    | Cài đặt `shop.announcements[]` (tối đa 5, admin sửa) + chèn ngưỡng freeship thật                                                                                   |
| 15  | Footer còn sót tên, "giao nhanh toàn quốc", "© 2026", ô nhận tin không chạy                                                                     | Tên từ `/shop`; năm theo ngày hiện tại; **bỏ ô nhận tin** (chưa có chức năng, không để nút giả) — làm cùng F1                                                      |
| 16  | Icon "miễn phí vận chuyển" trên mọi thẻ SP (`ProductCard.tsx:288-296`)                                                                          | Chỉ hiện khi giá ≥ `freeShippingThreshold`                                                                                                                         |
| 17  | Code chết `homeData.ts`, `useHomeData.ts`, `NewsSection.tsx`, `QuickSection.tsx`                                                                | Xoá (kiểm tra không còn import)                                                                                                                                    |
| 18  | `public/Luxberry_Blogs.xlsx`, `public/Luxberry_Reviews_My_Pham.xlsx` công khai                                                                  | Xoá                                                                                                                                                                |
| 19  | Ngưỡng sắp hết hàng 10 (3 chỗ), ngưỡng bán chạy 10                                                                                              | Cài đặt `inventory.lowStockThreshold`, `inventory.bestSellerMinSold`; một hằng dùng chung ở catalog đọc từ cài đặt                                                 |
| 20  | Phân khúc giá chatbot <150k / <500k (`graph_build.py:88-89`)                                                                                    | Tính theo phân vị giá (P33 / P66) của catalog lúc dựng đồ thị                                                                                                      |
| 21  | Chatbot viết thẳng "LuxBerry", hứa "bác sĩ da liễu" (`prompts.py:46`, `skin/classify.py:311`, `skin/safety.py:24`)                              | Tên từ `shop_settings`; đổi "bác sĩ da liễu" → "chuyên viên tư vấn" cho khớp dịch vụ thật                                                                          |
| —   | Mức ngân sách routine 200k/400k/700k (`lib/skin/labels.ts:71-76`)                                                                               | Giữ: lựa chọn giao diện, không phải dữ liệu nghiệp vụ                                                                                                              |

Phân công: #1–4, 6–9, 14–18 → agent frontend (Đợt 4); #10–12, 19 + sort `discountPercent` + bài `POLICY` + banner `BESTSELLER` → agent backend (cùng B2); #13, 20, 21 → agent chatbot (cùng B4).

## Đợt 5 — Kết thúc

- [ ] Dọn `.env` thật (bỏ biến không dùng), sửa 2 lỗi nhỏ (chatbot chậm khi BFF tắt: chờ 10 giây giữa các lần hỏi lại; lỗi nhập trang Cài đặt báo đúng ô).
- [ ] e2e cập nhật luồng đặt lịch web + SePay + Cài đặt; chạy toàn bộ.
- [ ] `npm run data:cleanup-test -- --apply` (thêm bảng của booking vào script).
- [ ] Tài liệu: thiết kế (R2, booking service, email chung), PDF hướng dẫn (chụp lại ảnh), README 3 repo, PAGE_MAP / COMPONENT_MAP / CHANGE_LOG, quy ước đặt tên (service booking, cổng).
- [ ] Commit + push 3 repo (không `Co-Authored-By`).

## Thứ tự và phân công (tối đa 2 agent)

- Đợt 0 phải XONG (e2e xanh) rồi mới B1 — không song song.
- Tunnel SePay (`cosmetics-tunnel`) đang phục vụ thử tiền thật: không dừng cả cửa hàng / build lại BFF khi chưa báo người dùng.
- Giữa đợt chỉ push `develop/v2`; push `main` ở ranh giới đợt khi 3 repo khớp và e2e xanh.
- Google Calendar của booking là task cuối Đợt 1.

Đợt 0 (điều phối) → B1 (điều phối) → song song [B2 backend] + [F1–F3 frontend] → B3 backend + B5 frontend → B4 chatbot + Đợt 2 SePay backend → Đợt 2 SePay frontend + Đợt 3 → F4, F5 → Đợt 5.
