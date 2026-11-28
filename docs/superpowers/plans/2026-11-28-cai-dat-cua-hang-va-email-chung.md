# Cài đặt cửa hàng do admin quản lý, email dùng chung, gỡ phần riêng của chatbot — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Mọi giá trị nghiệp vụ (thông tin cửa hàng, phí ship, thời gian giữ đơn, giờ nhận lịch tư vấn) có MỘT nguồn do admin sửa trên trang Cài đặt; mọi email của LuxBerry (kể cả lịch hẹn của chatbot) gửi từ MỘT dịch vụ `mail` với một người gửi; chatbot không còn hệ thống riêng (xác thực email, gửi Gmail, giao diện thử, cấu hình cửa hàng riêng).

**Architecture:** Bảng `shop_settings` (một dòng) trong `catalog` là nguồn duy nhất, đọc/ghi qua TCP; BFF mở `GET /shop` (công khai) và `GET/PUT /admin/settings` (quyền `settings.manage`). Các bên đọc: frontend (BFF), chatbot (BFF), order (TCP, có cache), mail (TCP, có cache), pdf-generator (order gửi kèm thông tin cửa hàng). Email lịch hẹn theo mẫu transactional outbox: chatbot ghi `notification_outbox` cùng transaction với lịch hẹn → ai-bridge đọc, phát Kafka `appointment-notification` → `mail` gửi bằng mẫu `appointment.ejs`.

**Tech Stack:** NestJS 11 (TCP, Kafka, TypeORM), Next.js 15 + React Query + react-hook-form + zod, FastAPI + Alembic + psycopg, PostgreSQL, Kafka, nodemailer (Gmail SMTP).

**Spec:** yêu cầu của người dùng 28/11/2026 (địa chỉ, email, người gửi chung, không viết cứng, trang Cài đặt, mục 1–5 đã thống nhất, dọn dẹp); khảo sát code cùng ngày.

## Global Constraints

- Địa chỉ cửa hàng: `225 Đường Phạm Văn Chiêu, An Hội Tây, Hồ Chí Minh, Vietnam`; email cửa hàng và người gửi: `luxberry.shop168@gmail.com`; hotline `19006750`; tên `LuxBerry Beauty`.
- Khoá bí mật (SMTP, R2, JWT, SePay, tài khoản ngân hàng, Google) KHÔNG đưa lên trang Cài đặt: vẫn ở `.env` (an toàn, không lộ qua API).
- Không còn chuỗi địa chỉ/hotline/email/giờ mở cửa viết cứng trong code frontend, chatbot, pdf-generator, mail (chỉ còn giá trị khởi tạo một lần khi bảng cài đặt chưa có dòng nào).
- Không xoá dữ liệu khách mẫu KH0001–KH0400; mọi script xoá dữ liệu phải có chế độ chạy thử mặc định.
- Không chạy `docker compose down -v`; không `build-kg`, `--drop-memory` của chatbot.
- Commit tiếng Anh, Conventional Commits; backend qua hook lint (≤ 50 file/commit trên Windows).
- Tài liệu chuẩn: NestJS (`registerAs`, TCP `@MessagePattern`), TypeORM entity, Next.js app router (server `cache()`, client React Query), Alembic migration, transactional outbox (`FOR UPDATE SKIP LOCKED`).

---

## Hợp đồng dùng chung (mọi task tuân theo đúng tên/kiểu dưới đây)

### Cài đặt cửa hàng — `ShopSettings`

```ts
// libs/interfaces/src/lib/gateway/settings/settings.dto.ts
interface ShopSettings {
  shop: { name: string; address: string; hotline: string; email: string; mapsUrl: string; openingHours: string; websiteUrl: string };
  shipping: { innerHcmFee: number; nationwideFee: number; freeShippingThreshold: number };
  payment: { holdMinutes: number };                       // thời gian giữ đơn chờ chuyển khoản
  booking: { open: string; close: string; slotMinutes: number; consultants: number; leadMinutes: number; maxDaysAhead: number; maxActivePerCustomer: number };
  updatedAt: string; updatedBy: string | null;
}
type ShopSettingsUpdate = { shop?: Partial<…>; shipping?: Partial<…>; payment?: Partial<…>; booking?: Partial<…> };  // websiteUrl không sửa được (lấy từ FRONTEND_URL)
```

- Giá trị khởi tạo (khi bảng trống): shop theo Global Constraints, `mapsUrl` = Google Maps search theo tên + địa chỉ, `openingHours` = `08:00 - 22:00 hằng ngày`; shipping 30000 / 50000 / 500000; payment 30; booking 09:00 / 20:00 / 30 / 2 / 120 / 14 / 2.
- Kiểm tra: phí, ngưỡng ≥ 0 và ≤ 10.000.000; holdMinutes 5–1440; booking HH:mm, open < close, slot ∈ {15,30,45,60}, consultants 1–20, lead 0–2880, maxDays 1–90, maxActive 1–10; email hợp lệ; chuỗi ≤ 255 (address ≤ 500, mapsUrl http(s)).
- TCP (catalog): `catalog.settings.get` → `ShopSettings`; `catalog.settings.update` `{ payload: ShopSettingsUpdate, updatedBy }` → `ShopSettings`.
- BFF: `GET /shop` công khai → `PublicShopInfo = { shop, shipping, booking }` (không có payment/updatedBy); `GET /admin/settings`, `PUT /admin/settings` cần `settings.manage`.
- Quyền mới: `PERMISSION.SETTINGS_MANAGE = 'settings.manage'` cho ADMIN (cập nhật `role.enum.ts`, bảng quyền trong `tools/seed/users.js`, seed-consistency spec).

### Email lịch hẹn — Kafka `appointment-notification`

```ts
// libs/interfaces/src/lib/queue/events.interface.ts
interface AppointmentNotificationEvent {
  outboxId: number; // khoá chống gửi trùng (dedup `appointment-notification:<outboxId>`)
  kind: 'confirmed' | 'rescheduled' | 'cancelled';
  appointmentId: string; // LH-YYYYMMDD-NNN
  customerCode: string;
  customerName: string;
  email: string;
  serviceName: string;
  startsAt: string;
  endsAt: string; // ISO có múi giờ
  previousStartsAt: string | null;
  previousEndsAt: string | null; // chỉ khi rescheduled
  note: string | null;
  cancelReason: string | null;
}
```

- Chatbot bảng `notification_outbox(id bigserial, appointment_id text, kind text, payload jsonb, status text default 'pending' CHECK in (pending, published, skipped), attempts int default 0, last_error text, created_at, published_at)`; ghi CÙNG transaction với book/reschedule/cancel; `payload` = mọi trường của event trừ `outboxId`; khách không có email → `status = 'skipped'`.
- ai-bridge `AppointmentOutboxPoller` mỗi 5 giây: `SELECT … FROM notification_outbox WHERE status='pending' ORDER BY id LIMIT 20 FOR UPDATE SKIP LOCKED` → `publish('appointment-notification', …)` chờ ack → `UPDATE status='published', published_at=now()` → COMMIT. Lỗi Kafka: rollback, tăng `attempts`, ghi `last_error` (transaction riêng).
- Email lấy từ `customers.email` (tài khoản cửa hàng đã xác thực email khi đăng ký / Google).
- Poller cập nhật luôn `appointments.email_status` trong cùng transaction: `published` → `'queued'`; outbox `skipped` (không có email) → `'skipped'`. Ý nghĩa mới của `email_status`: chỉ còn trạng thái email (`pending | queued | skipped`).
- Trạng thái Google Calendar có cột riêng `appointments.calendar_status` (`pending | synced | failed | skipped`, mặc định `pending`; `skipped` khi chưa bật lịch). `notify` ghi cột này; `chatbot notify-retry` chọn `calendar_status IN ('pending','failed') AND status IN ('confirmed','cancelled')`.
- Chỉ ghi outbox khi `created`/`changed` là true (gọi lặp không gửi thư lần hai).
- Ngày giờ trong thư định dạng theo `Asia/Ho_Chi_Minh` (container `mail` chạy UTC).
- Thư gửi lỗi sau khi đã `published`: dịch vụ `mail` tự thử lại 3 lần rồi ghi log, giống thư đơn hàng hiện nay (chấp nhận, ghi vào tài liệu).

### Giá trị khởi tạo và khi không đọc được cài đặt

- Hằng khởi tạo CHỈ nằm ở catalog (bootstrap bảng). Không bên nào khác giữ bản sao các con số.
- order: cache 60 giây; catalog lỗi và chưa từng đọc được → checkout báo `SETTINGS_UNAVAILABLE` (503), không dùng số tự đoán. Đã có bản cache → dùng bản đó.
- mail: chưa đọc được → thư vẫn gửi, footer chỉ có tên người gửi (không bịa địa chỉ/hotline).
- chatbot: lỗi → dùng bản đọc được gần nhất; chưa từng đọc được → không cache lỗi, thử lại ở lần dùng sau; trả lời "chưa có thông tin" thay cho số liệu; `BookingConfig.live` chỉ còn phụ thuộc token Google (không còn dựa vào địa chỉ).
- `FRONTEND_URL` của chatbot vẫn để trong `.env` (dùng cho CORS lúc khởi động) và trong `.env.shared`; link trong nội dung lấy `shop.websiteUrl`.

---

## Task 1: Bảng cài đặt trong catalog + TCP (backend)

**Files:** Create `apps/catalog/src/app/modules/settings/{settings.module.ts, entities/shop-settings.entity.ts, services/settings.service.ts, controllers/settings.controller.ts, utils/settings-input.util.ts (+ .spec.ts)}`; Modify `apps/catalog/src/app/app.module.ts`, `libs/constants/src/lib/enum/tcp/catalog.message.ts` (`SETTINGS_GET`, `SETTINGS_UPDATE`), `libs/interfaces/src/lib/gateway/settings/settings.dto.ts` (Swagger DTO + class-validator), `libs/interfaces/src/lib/tcp/settings/index.ts`.

- [ ] Entity một dòng (`id = 1`), cột tách theo nhóm (snake_case), `updated_by`, `updated_at`.
- [ ] `getSettings()`: thiếu dòng → tạo bằng giá trị khởi tạo (đọc `SHOP_*` trong env nếu có, không thì hằng ở Hợp đồng); cache trong service 30 giây, xoá khi update.
- [ ] `updateSettings()`: `normalizeSettingsInput` (thuần, có test) gộp từng phần, kiểm tra theo Hợp đồng, sai → `VALIDATION_ERROR` 400 kèm trường.
- [ ] Unit test: giá trị khởi tạo, gộp từng phần, từng luật kiểm tra.

## Task 2: BFF `GET /shop`, `GET/PUT /admin/settings` + quyền (backend)

**Files:** Create `apps/bff/src/app/modules/settings/{settings.module.ts, controllers/shop.controller.ts, controllers/admin-settings.controller.ts}`; Modify `apps/bff/src/app/modules/platform.modules.ts`, `libs/constants/src/lib/enum/role.enum.ts`, `tools/seed/users.js`, `apps/user-access/.../seed-consistency.spec.ts` (nếu cần).

- [ ] `GET /shop` không cần đăng nhập, trả `PublicShopInfo`, header `Cache-Control: public, max-age=60`.
- [ ] Admin: `@Authorization({ secured: true })` + `@Permissions([PERMISSION.SETTINGS_MANAGE])`, `updatedBy` = email admin.
- [ ] Quyền `settings.manage` cho ADMIN trong `role.enum.ts` (user-access tự ghi quyền vào DB lúc khởi động: `RoleService.syncDefaults`); cập nhật bảng quyền trong `tools/seed/users.js` cho seed-consistency spec. Token admin đang cache có thể chưa có quyền mới tới 5 phút: đăng nhập lại để thử.

## Task 3: order dùng cài đặt (phí ship, giữ đơn) + gửi thông tin cửa hàng cho hoá đơn (backend)

**Files:** Modify `apps/order/src/app/modules/checkout/utils/pricing.util.ts` (+spec), `checkout/services/checkout.service.ts`, `order/sagas/order-place.saga.ts`, `integration/services/invoice.gateway.ts`, thêm `integration/services/settings.gateway.ts` (TCP catalog, cache 60 giây, lỗi → dùng bản đã cache gần nhất, chưa có → hằng khởi tạo); `apps/pdf-generator/src/configuration/pdf.config.ts`, `invoice/services/invoice-pdf.service.ts`, `libs/interfaces/src/lib/tcp/pdf/index.ts` (thêm `shop`).

- [ ] `calculateShipping(subtotal, province, rules)` nhận `rules` thay hằng `SHIPPING_RULES` (giữ số ngày giao làm hằng); xoá các số 30000/50000/500000 khỏi code order (chỉ còn ở catalog bootstrap).
- [ ] Hạn thanh toán SePay = `holdMinutes` của cài đặt lúc tạo đơn (`sepay.service.ts` thay `PAYMENT_CONFIG.HOLD_MINUTES`; job hết hạn đã so với hạn lưu trong khoản thanh toán nên không đổi). Bỏ `PAYMENT_HOLD_MINUTES` khỏi config.
- [ ] Gateway cài đặt theo mục "Giá trị khởi tạo…" (không có số dự phòng).
- [ ] Hoá đơn: order gửi `shop {name,address,hotline,email,websiteUrl}`; pdf-generator bỏ `SHOP_*` khỏi config.

## Task 4: mail — người gửi chung, thông tin cửa hàng từ cài đặt, mẫu thư lịch hẹn (backend)

**Files:** Modify `apps/mail` (`mail.module.ts`, `main.ts` MAIL_TOPICS, `controllers/mail-events.controller.ts`, `utils/mail-content.util.ts` (+spec), `services/mail-template.service.ts`, `assets/templates/layout.ejs`), Create `assets/templates/appointment.ejs`, `services/shop-settings.client.ts` (TCP catalog, cache 60 giây); `libs/constants/src/lib/enum/kafka.enum.ts` (`APPOINTMENT_NOTIFICATION = 'appointment-notification'`), `libs/interfaces/src/lib/queue/events.interface.ts`.

- [ ] Người gửi: tên = `shop.name` của cài đặt, địa chỉ = `MAIL_SENDER_EMAIL` (= tài khoản SMTP); `Reply-To` = `shop.email`.
- [ ] Footer mọi thư: tên, địa chỉ, hotline từ cài đặt.
- [ ] Logo: chép `smart-cosmetics-chatbot/backend/src/chatbot/booking/templates/assets/logo-luxberry.png` sang `apps/mail/src/assets/` (ảnh inline `cid`), trước khi Task 7 xoá thư mục mẫu của chatbot.
- [ ] Ngày giờ: `Intl.DateTimeFormat('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh', … })`.
- [ ] `buildAppointmentMail(event)`: tiêu đề `{Xác nhận lịch hẹn|Lịch hẹn đã đổi|Đã huỷ lịch hẹn} · HH:mm {Thứ} dd/MM · {shop.name}`; nội dung như mẫu chatbot (trạng thái, bảng Dịch vụ/Ngày/Giờ/Địa điểm/Mã lịch/Lịch cũ/Ghi chú, nút "Xem chi tiết lịch hẹn" → `{FRONTEND_URL}/appointments/{id}`, "Thêm vào Google Calendar", "Chỉ đường" → `shop.mapsUrl`; huỷ thì gạch ngày giờ, có lý do).
- [ ] `dedupKey` = `appointment-notification:{outboxId}`; test cho 3 loại thư.

## Task 5: ai-bridge — đọc outbox, phát Kafka; bỏ đồng bộ notify_email (backend)

**Files:** Create `apps/ai-bridge/src/app/modules/sync/services/appointment-outbox.poller.ts` (+spec với repository giả); Modify `repositories/chatbot.repository.ts` (`claimPendingNotifications`, bỏ `setNotifyEmailIfEmpty`), `services/chatbot-sync.service.ts`, `sync.module.ts`, `apps/ai-bridge/src/main.ts` (`bridgeTopics` thêm topic), `bridge.config.ts` (`AI_BRIDGE_OUTBOX_INTERVAL_MS` = 5000).

- [ ] Poller theo Hợp đồng (transaction, SKIP LOCKED, chỉ đánh `published` sau ack), cờ `running` chống chạy chồng, dừng khi `onModuleDestroy`.
- [ ] Spec ai-bridge liên quan `notify_email` cập nhật.

## Task 6: BFF — gỡ proxy xác thực email của chatbot (backend)

**Files:** Modify `apps/bff/src/app/modules/ai/controllers/ai-account.controller.ts` (bỏ các route `/ai/account/email*`), spec liên quan, `libs/interfaces/.../ai.dto.ts` nếu có DTO email.

## Task 7: Chatbot — outbox, chỉ giữ Google Calendar, bỏ xác thực email riêng, cài đặt từ BFF (chatbot)

**Files:** Create `backend/src/chatbot/db/migrations/versions/0013_notification_outbox.py`, `backend/src/chatbot/core/shop_settings.py`; Modify `booking/service.py`, `booking/notify.py`, `booking/google_client.py`, `mcp_servers/booking/server.py`, `cli.py`, `core/config.py`, `agent/prompts.py`, `agent/tools/booking.py`, `api/router.py`; Delete `account/verify_email.py`, `api/routes/account.py`, `schemas/account.py`, `booking/emails.py` (phần email), `booking/templates/`, `tests/api/test_account_email.py`; cập nhật test liên quan (`test_booking_server.py`, `test_config.py`, `integration/test_booking_mcp.py`, `integration/test_actions.py`, `tests/api/conftest.py`).

- [ ] Migration 0013: tạo `notification_outbox` (+ index `status='pending'`), cấp `app_rw` SELECT/UPDATE, `booking_rw` INSERT **và USAGE trên sequence `notification_outbox_id_seq`**; thêm `appointments.calendar_status` (CHECK pending|synced|failed|skipped) chép giá trị từ `email_status` cũ (sent→synced, dry_run/skipped→skipped, còn lại giữ), đổi CHECK `email_status` thành pending|queued|skipped; bỏ bảng `email_verifications`, cột `notify_email`, `notify_email_verified_at`; `downgrade` khôi phục cấu trúc.
- [ ] **Thứ tự triển khai:** build lại ai-bridge (Task 5, không còn ghi `notify_email`) TRƯỚC khi chạy migration 0013.
- [ ] `book/reschedule/cancel` ghi outbox cùng transaction CHỈ khi `created`/`changed` (reschedule lưu giờ cũ vào payload); trả `notification: {email: queued|no_email_on_file, calendar: …}`.
- [ ] Trước khi xoá `booking/emails.py`: chuyển `google_event_id()` sang `booking/google_client.py` (lịch vẫn dùng), logo đã được Task 4 chép sang mail.
- [ ] `notify` chỉ còn Google Calendar (upsert/xoá sự kiện), ghi `calendar_status`; bỏ Gmail (`send`); `BOOKING_NOTIFY_MODE` chỉ còn điều khiển lịch; bỏ `outbox_dir`, `booking_verify_*`.
- [ ] `shop_settings.py`: lấy `GET {SHOP_API_URL}/shop` (mặc định `http://bff:3300/api/v1`), cache 5 phút, lỗi → bản gần nhất, chưa có → hằng khởi tạo; `config.py` bỏ `shop_*`, `booking_open/close/slot/consultants/lead/max_*`, `frontend_url` (lấy `websiteUrl`), mọi nơi dùng chuyển sang `shop_settings`.
- [ ] Prompt/docstring: bỏ lời mời "xác minh email"; khách không có email → nói lịch đã đặt, xem trong tài khoản.

## Task 8: Chatbot — gỡ giao diện thử cũ và đường đăng nhập dev (chatbot)

**Files:** Delete `frontend/`, `backend/src/chatbot/api/routes/auth.py` (dev-login, demo-customers), `docs/2-huong-dan-su-dung.*`, `docs/images/huong-dan/ui-*`; Modify `docker-compose.yml` (bỏ service `web`), `api/router.py`, `core/config.py` (`demo_customer_ids`), `.gitignore`, `README.md`, `docs/1-…`, `docs/3-…`, `docs/4-…`, `docs/api.md`, `docs/bao-cao-du-an.md`, `docs/build.py`.

## Task 9: Frontend — trang Cài đặt admin, thông tin cửa hàng từ API (frontend)

**Files:** Create `src/services/shopService.ts` (`fetchShopInfo`), `src/hooks/useShopInfo.ts`, `src/services/adminSettingsService.ts`, `src/app/admin/settings/page.tsx`, `src/components/admin/settings/SettingsForm.tsx` (react-hook-form + zod, 4 nhóm), `src/types/settings.ts`; Modify `components/layout/{Header,Footer}.tsx`, `app/he-thong-cua-hang/page.tsx`, `app/chinh-sach-doi-tra/page.tsx`, `components/admin/AdminSidebar.tsx` (mục "Cài đặt"), `app/layout.tsx` (`metadataBase` từ `NEXT_PUBLIC_SITE_URL`), `.env.example`.

- [ ] Server page: `fetchShopInfo` bọc `cache()`; `he-thong-cua-hang` và `chinh-sach-doi-tra` thêm `export const dynamic = "force-dynamic"` (image build không có BFF); client: `useShopInfo` (React Query, staleTime 5 phút); lỗi API → ẩn dòng liên hệ, không hiện số cũ.
- [ ] Bản đồ nhúng và nút "Chỉ đường" dùng `shop.mapsUrl`/địa chỉ từ API; giờ mở cửa dùng `shop.openingHours`.
- [ ] Trang `/admin/settings`: nạp `GET /admin/settings`, lưu `PUT`, báo lỗi theo trường, cảnh báo rời trang khi chưa lưu, `Cập nhật lần cuối … bởi …`.
- [ ] `NEXT_PUBLIC_SITE_URL`: build arg trong `Dockerfile` và `docker-compose.yml` (mặc định `http://localhost:3000`).
- [ ] Đã kiểm tra: frontend_v2 KHÔNG dùng `sent_to`, `no_email_on_file`, `email_status`, `/ai/account/email` → không có việc gỡ ở frontend.

## Task 10: Cấu hình dùng chung chỉ còn khoá bí mật

**Files:** `tools/dev/config-sync.mjs` (SHARED chỉ còn `CHATBOT_JWT_*`, `R2_*`), `.env.shared(.example)`, `.env.example` (bỏ `SHOP_*` hoặc ghi rõ "chỉ khởi tạo lần đầu"), chatbot `.env.example`.

## Task 11: Dọn dữ liệu thử (backend tools)

**Files:** Create `tools/dev/cleanup-test-data.mjs`.

- [ ] Chọn tài khoản thử: email `@example.test` VÀ (mã > KH0400 HOẶC không có mã), không thuộc `customers.json`; mặc định chỉ in số lượng, `--apply` mới xoá.
- [ ] Thứ tự: đơn chưa kết thúc → huỷ qua saga (trả hàng, voucher); đơn đã giao của tài khoản thử → **trả lại tồn kho** (stock +q) vì là hàng thử; xoá reservation của đơn thử; xoá orders (cascade), bank_transfers mồ côi, carts, customer_vouchers; tính lại `vouchers.used_count`; xoá reviews + tính lại `rating_avg`, `review_count`; chạy `nx run catalog:seed-sales` tính lại `sold_count`; xoá người dùng (cascade) + Keycloak; bên chatbot dùng `forget_customer` (trí nhớ Neo4j) rồi xoá appointments, outbox, orders/order_items, chat_threads, skin_analyses (kèm ảnh R2), customers; xoá hoá đơn PDF của đơn thử trên R2.

## Task 12: Kiểm thử, tài liệu, commit

- [ ] Backend `nx run-many -t lint test build --all`; chatbot `pytest tests/unit`, `ruff`; frontend `lint`, `tsc`, `build`.
- [ ] `MAIL_HOST` để trống (Mailpit) suốt quá trình làm; chỉ bật lại Gmail khi người dùng muốn thử bằng email thật.
- [ ] Kiểm thử luồng thư lịch hẹn không qua LLM: gọi `BookingService.book/reschedule/cancel` (hoặc tool MCP) cho một khách thử → outbox có dòng → ai-bridge phát → thư trong Mailpit từ `mail` (đúng giờ VN, có logo); `calendar_status` đúng.
- [ ] e2e: đổi phí ship trong Cài đặt → tóm tắt thanh toán đổi theo; `GET /shop` có địa chỉ mới; trang hệ thống cửa hàng hiện đúng.
- [ ] Tài liệu: PAGE_MAP/COMPONENT_MAP/CHANGE_LOG, `quy-uoc-dat-ten.md`, hướng dẫn PDF (module email + cài đặt), README 3 repo; ghi quyết định mục 5 (chatbot giữ PostgreSQL/Neo4j/Redis riêng — mỗi dịch vụ sở hữu dữ liệu của mình, không chia sẻ database).
- [ ] Commit theo task, push 3 repo.

## Thứ tự và phân công

Task 1–2 trước (hợp đồng cài đặt). Sau đó song song: backend (3–6, 10–11), chatbot (7–8), frontend (9). Người điều phối: kiểm thử tích hợp, tài liệu, commit (Task 12).
