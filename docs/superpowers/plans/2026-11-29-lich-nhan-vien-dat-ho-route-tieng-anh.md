# Lịch hẹn dạng lịch cho nhân viên, nhân viên đặt hộ, route tiếng Anh — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Nhân viên xem và xử lý lịch hẹn trên giao diện LỊCH (ngày / tuần, ô bằng nhau, đủ chú thích trạng thái và nguồn), đặt hộ khách gọi điện / ghé cửa hàng; mọi trang của frontend dùng route tiếng Anh như API.

**Architecture:** Service `booking` trả thêm ghế (`seat`) và lưới khung giờ (giờ mở/đóng, độ dài khung, số chuyên viên lấy từ Cài đặt) cho một khoảng ngày; thêm use case "nhân viên đặt hộ" (`source = staff`). Frontend dựng lưới đều: hàng = khung giờ (`slotMinutes`), cột = chuyên viên (ngày) hoặc ngày (tuần); thẻ lịch nằm ở ô bắt đầu, ô kế tiếp của lịch dài hơn một khung tô nhạt "đang tư vấn".

**Tech Stack:** NestJS 11 (TCP, TypeORM), Next.js 15 App Router + React Query + react-hook-form + zod + Tailwind + lucide-react.

**Spec:** chốt của chủ dự án ngày 29/11/2026 (bản mẫu `.playwright-mcp/mockup-lich-nhan-vien.html` đã duyệt: ô chữ nhật bằng nhau, bấm ô xem chi tiết, chú thích 4 trạng thái + 🌐 Web · 🤖 Trợ lý AI · 🧑‍💼 Nhân viên; mobile cũng dạng lịch); đổi route tiếng Việt sang tiếng Anh có chuyển hướng; Google Calendar của cửa hàng chưa làm.

## Global Constraints

- Commit tiếng Anh, Conventional Commits, KHÔNG `Co-Authored-By`; backend ≤ 50 file/commit.
- Tối đa 2 agent cùng lúc; nx `--parallel=1`; `next build` một lần cuối mỗi task với `NODE_OPTIONS=--max-old-space-size=2048`.
- Giờ hiển thị luôn theo `Asia/Ho_Chi_Minh` (máy nhân viên có thể khác múi giờ).
- Không viết cứng giờ mở/đóng, độ dài khung, số chuyên viên: lấy từ API (Cài đặt).
- Không làm lộ dữ liệu khách ra ngoài quyền `appointment.manage`; số điện thoại / email trong panel chi tiết hiện đầy đủ cho nhân viên (cần gọi khách) nhưng không ghi log.
- Chuẩn: NestJS TCP `@MessagePattern`, class-validator; Next.js App Router (server component cho khung trang, client component cho lưới tương tác), React Query (`staleTime`, `refetchOnWindowFocus`, `refetchInterval` 60 giây), a11y WAI-ARIA grid.

---

## Quyết định 29/11: "Phòng tư vấn" thay cho "chuyên viên"

- Hệ thống quản lý SỨC CHỨA theo phòng, không gắn lịch với nhân viên cụ thể. Mỗi `seat` = một phòng tư vấn.
- Cài đặt thêm `booking.rooms: string[]` (1–20 tên, không trùng, ≤ 60 ký tự; mặc định `["Phòng tư vấn 1", "Phòng tư vấn 2"]`). `booking.consultants` giữ trong hợp đồng để tương thích nhưng TÍNH TỪ `rooms.length` (admin không sửa trực tiếp nữa; PUT gửi `consultants` thì bỏ qua). Dòng cài đặt cũ có `consultants = n` mà chưa có `rooms` → mapper sinh `Phòng tư vấn 1…n`.
- Ghế i ↔ `rooms[i-1]`; ghế vượt số phòng hiện tại (sau khi admin bớt phòng) hiển thị "Phòng {i}".
- `AppointmentDto.roomName` (tính lúc đọc) trả cho KHÁCH và NHÂN VIÊN; email xác nhận / đổi giờ / nhắc lịch có dòng "Phòng: …" (thêm `roomName` vào `AppointmentNotificationEvent`, tuỳ chọn); trang chi tiết lịch của khách hiện phòng.
- Giao diện: cột lịch nhân viên = tên phòng; trang Cài đặt tab Lịch tư vấn: danh sách phòng (thêm / xoá / đổi tên / sắp xếp) thay ô "Số chuyên viên". Không còn chữ "chuyên viên" cho ý nghĩa sức chứa ở mọi giao diện, email, chatbot.
- Chatbot: không cần đổi logic (đọc `consultants`); câu trả lời nếu có nói "chuyên viên" về sức chứa thì đổi.

## Task C1 — Backend: lưới lịch theo khoảng ngày + nhân viên đặt hộ

**Files:** `libs/interfaces/src/lib/gateway/settings/settings.dto.ts` + catalog settings (rooms, mặc định, mapper, validate, spec), `libs/interfaces/src/lib/gateway/booking/booking.dto.ts`, `libs/interfaces/src/lib/tcp/booking/index.ts`, `libs/constants/src/lib/enum/tcp/booking.message.ts`; `apps/booking/src/app/modules/appointment/**` (mapper, `staff-booking.service.ts`, controller, spec); `apps/bff/src/app/modules/booking/**` (staff controller, spec); `apps/mail` (thư xác nhận khi `source = staff`); `tools/smoke/e2e.mjs`.

- [ ] `StaffAppointmentDto extends AppointmentDto` thêm `seat: number`, `customerCode: string`; chỉ route nhân viên trả kiểu này (route khách giữ `AppointmentDto`, không lọc tay).
- [ ] `GET /staff/appointments?from=YYYY-MM-DD&to=YYYY-MM-DD` (giữ `?date=` cũ = from = to; khoảng tối đa 7 ngày; thiếu cả hai = hôm nay giờ VN) → `{ from, to, schedule: { open, close, slotMinutes, consultants, timezone: 'Asia/Ho_Chi_Minh' }, items: AppointmentDto[] }`. `schedule` lấy từ Cài đặt; chưa đọc được Cài đặt → 503 `SETTINGS_UNAVAILABLE`.
- [ ] TCP `booking.staff.create` + `POST /staff/appointments {customerCode, serviceCode, startsAt, seat?, note?}` (quyền `appointment.manage`):
  - khách phải tồn tại và không bị khoá: BFF tra user-access theo `customerCode`; **tra lỗi / không thấy → báo lỗi (503 / 404 `CUSTOMER_NOT_FOUND`), KHÔNG đặt** (khác luồng web vì mọi thông tin khách lấy từ kết quả tra). Chỉ khách ĐÃ CÓ TÀI KHOẢN;
  - dùng lại `appointment-writer` (khoá khách → ngày, outbox) qua tuỳ chọn, không viết đường ghi riêng;
  - luật như khách đặt TRỪ `leadMinutes` và `maxDaysAhead` (thống nhất với nhân viên đổi giờ): không đặt giờ đã qua; vẫn áp `maxActivePerCustomer`, không trùng giờ của chính khách, trong giờ mở cửa;
  - `seat` có → chỉ thử đúng ghế đó (ô nhân viên bấm), ghế bận → 409 `SLOT_UNAVAILABLE` reason `SEAT_TAKEN`; không có `seat` → chọn ghế trống như luồng khách;
  - `source = 'staff'`, `actor` = nhân viên; outbox `confirmed` (thư xác nhận gửi khách như thường).
- [ ] Mail: thư xác nhận khi `source = staff` mở đầu "LuxBerry đã đặt lịch tư vấn cho bạn theo yêu cầu" (thêm `source` vào `AppointmentNotificationEvent`, tuỳ chọn, mặc định thư cũ).
- [ ] Tìm khách cho hộp "đặt hộ": dùng `GET /staff/customers?search=` có sẵn (xác minh tìm được theo số điện thoại, email, mã KH; thiếu thì bổ sung ở user-access + spec).
- [ ] Unit test: khoảng ngày (1, 7, 8 ngày → 400), schedule từ Cài đặt, staff create (đúng, ghế bận, khách bị khoá / không tồn tại, bỏ lead time, vẫn chặn giờ đã qua, vượt maxActive), route khách không lộ `seat` / `customerCode`.
- [ ] e2e: nhân viên đặt hộ cho khách thử → thấy trong `?from&to` với `source=staff`, `seat` đúng → huỷ.

## Task C2 — Frontend: lịch nhân viên (ngày / tuần / danh sách)

**Files:** `src/app/staff/appointments/page.tsx`, `src/components/staff/schedule/*` (mới: `ScheduleToolbar`, `ScheduleLegend`, `DayGrid`, `WeekGrid`, `AppointmentCell`, `AppointmentDetailPanel` (desktop) / `AppointmentDetailSheet` (mobile), `StaffBookDialog`, `useStaffSchedule`), `src/services/staffAppointmentService.ts` (hoặc file booking service hiện có), `src/types/booking.ts`, `docs/frontend-rules/*`.

- [ ] **Lưới dựng từ cả Cài đặt LẪN dữ liệu** (admin đổi Cài đặt không làm lịch cũ lệch / mất): hàng phủ từ min(open, giờ bắt đầu sớm nhất) đến max(close, giờ kết thúc muộn nhất), bước `slotMinutes`; lịch không thẳng khung (đặt khi khung khác) nằm ở hàng chứa giờ bắt đầu; số cột = max(`consultants`, seat lớn nhất); lịch dài tô ⌈thời lượng / khung⌉ − 1 ô kế tiếp. `consultants` tới 20 → lưới cuộn ngang, cột giờ dính trái.
- [ ] **Một ô nhiều lịch:** lịch đã huỷ vẫn giữ `seat`; ô hiện lịch CÒN HIỆU LỰC (đã đặt / đã đến / không đến), lịch huỷ cùng ô thành huy hiệu "n đã huỷ" (bấm xem); ô chỉ có lịch huỷ vẫn là ô trống đặt hộ được.
- [ ] **Ô bằng nhau:** hàng = các khung theo `slotMinutes`; mọi ô cùng kích thước (desktop cao 72px, mobile 64px; rộng chia đều cột). Thẻ lịch nằm trọn trong ô bắt đầu: dòng 1 giờ `14:30–15:00` + nhãn nguồn (emoji + chữ), dòng 2 dịch vụ · tên khách (rút gọn "…"). Lịch dài hơn 1 khung: ô kế tiếp tô sọc nhạt cùng màu + chữ "đang tư vấn" (không phải thẻ thứ hai).
- [ ] **Ngày:** cột = tên phòng (`schedule.rooms`, trả kèm trong `schedule`); ô trống bấm được → hộp "Đặt hộ khách" điền sẵn giờ + ghế (chỉ ô tương lai, trong giờ mở). Vạch "giờ hiện tại" (giờ VN, cập nhật mỗi phút) trên ngày hôm nay.
- [ ] **Tuần:** cột = 7 ngày (T2–CN), hàng = khung giờ; mỗi ô chứa tối đa `consultants` thẻ mini xếp cạnh nhau (mỗi thẻ = 1 ghế, cùng kích thước), quá chỗ thì "+n"; bấm ô có lịch → mở chi tiết; bấm tên ngày → sang xem ngày.
- [ ] **Danh sách:** giữ bảng hiện tại làm tab thứ ba.
- [ ] **Chú thích** (dòng ngay trên lưới, như ảnh duyệt): ô màu Đã đặt · Đã đến · Không đến · Đã huỷ, rồi 🌐 Web · 🤖 Trợ lý AI · 🧑‍💼 Nhân viên. Màu đạt tương phản WCAG AA cho chữ; trạng thái không chỉ dựa vào màu (đã huỷ gạch ngang + nhãn, không đến có biểu tượng).
- [ ] **Thanh công cụ:** ‹ ngày/tuần › , "Hôm nay", chọn ngày (input date), tab Ngày / Tuần / Danh sách, ô đếm (Hôm nay n lịch · Sắp tới · Chưa chốt · Đã huỷ), nút "Đặt hộ khách". Trạng thái xem (view, ngày) nằm trên URL (`?view=day|week|list&date=`).
- [ ] **Chi tiết:** desktop panel bên phải (dính khi cuộn), mobile bottom sheet (focus trap, Esc, kéo xuống đóng); nội dung như bản mẫu + số điện thoại bấm gọi (`tel:`), email, ghi chú, lý do huỷ, người huỷ; nút Hoàn thành / Không đến (từ giờ hẹn), Đổi giờ (dùng lại `RescheduleDialog` có sẵn — không kéo/bấm ô để đổi vì API đổi giờ không nhận ghế), Huỷ (lý do bắt buộc) theo `canReschedule` / `canCancel` và trạng thái.
- [ ] **Đặt hộ khách:** hộp có ô tìm khách (`/staff/customers?search=`, debounce 300ms, hiện tên · mã · SĐT), chọn dịch vụ, ngày, giờ, ghi chú. Giờ trống tính từ CHÍNH dữ liệu lịch nhân viên (ghế × khung còn trống, bỏ qua lead time) — KHÔNG dùng `/appointments/slots` công khai (route đó áp `leadMinutes`); server quyết cuối cùng bằng 409; lỗi theo mã (`SLOT_UNAVAILABLE`/`SEAT_TAKEN`, `BOOKING_LIMIT_REACHED`…) bằng tiếng Việt; thành công → làm mới lịch, mở chi tiết lịch mới.
- [ ] **Responsive:** ≥1024px ngày = 1 cột giờ + N cột chuyên viên + panel; 640–1023px ngày không panel (chi tiết dạng sheet); <640px **vẫn là lịch**: tab chọn phòng (segmented theo tên phòng + "Tất cả"; nhiều phòng → chọn dạng dropdown) + 1–2 cột, tuần = cuộn ngang theo ngày với cột ngày rộng cố định, cột giờ dính trái. Không tràn ngang trang.
- [ ] **a11y:** lưới `role="grid"`, ô `role="gridcell"` là `button` có `aria-label` đầy đủ ("14:30, Phòng tư vấn 1, Soi da 1:1, Lê H. Vy, Đã đặt, nguồn Trợ lý AI"), di chuyển bằng phím mũi tên, Enter mở chi tiết; `prefers-reduced-motion`.
- [ ] **Dữ liệu:** React Query khoá `['staff-schedule', from, to]`, `refetchInterval` 60s, `refetchOnWindowFocus`; sau thao tác `invalidateQueries`. Skeleton đúng kích thước lưới khi tải.
- [ ] Chụp 390 / 768 / 1440 cho ngày, tuần, chi tiết, đặt hộ; tự xem lại và sửa.

## Task C3 — Route tiếng Anh

**Files:** frontend `src/app/{stores,policies/returns,news,news/[slug],reviews,reviews/[slug]}` (chuyển từ `he-thong-cua-hang`, `chinh-sach-doi-tra`, `tin-tuc-luxberry`, `review-my-pham`), `next.config.mjs` (`redirects` vĩnh viễn, giữ slug và query), mọi `Link`/`href`, sitemap/metadata nếu có, `docs/frontend-rules/*`, README; backend `apps/catalog/src/app/modules/content/utils/content-input.util.ts` (bỏ alias `tin-tuc`, `tin-tuc-luxberry`, `review-my-pham`, `chinh-sach`; chỉ nhận `NEWS|REVIEW|POLICY`, không phân biệt hoa thường) + spec; mọi link trong `apps/mail` / `apps/pdf-generator` / chatbot (`src/chatbot`, tool trả link bài viết / cửa hàng) trỏ tới route cũ → đổi sang route mới.

- [ ] `/news` hiện là redirect sang `/tin-tuc-luxberry`: đảo lại (trang thật ở `/news`, `/tin-tuc-luxberry` → `/news`).
- [ ] Grep toàn bộ 3 repo (frontend services, seed `tools/seed`, e2e, chatbot) xem đang gửi `category` gì TRƯỚC khi bỏ alias; thêm kiểm e2e: `GET /content/posts?category=NEWS` và `REVIEW` có bài, trang `/news`, `/reviews` trả 200 và có bài.
- [ ] Slug bài viết giữ nguyên (tiếng Việt không dấu).

## Task C4 — Tích hợp, kiểm thử, tài liệu

- [ ] Chatbot: `uv sync` → `pytest tests/unit` → build image → `chatbot mcp-check` (thay đổi `uv.lock` ở `b618e60`, Dockerfile ở `62c6489` chưa build).
- [ ] Build lại image booking, bff, mail, catalog, user-access (+ frontend) CHỈ khi working tree sạch (không còn code dở của agent), chạy e2e (thêm bước C1), thử tay lịch nhân viên bằng Playwright với dữ liệu thật.
- [ ] Tài liệu: thiết kế (route staff mới, đặt hộ), hướng dẫn PDF (ảnh lịch mới), PAGE_MAP / COMPONENT_MAP / CHANGE_LOG, README.
- [ ] Dọn dữ liệu thử (`npm run data:cleanup-test -- --apply`), commit, push 3 repo (`main` khi e2e xanh).

## Thứ tự

CHỜ agent "Quên mật khẩu" xong → commit + build + e2e xanh → rồi mới C1 ∥ C3 (C1 đụng `mail-content.util.ts`, `events.interface.ts`, `e2e.mjs`; C3 đụng `login/page.tsx`, PAGE_MAP — đều là file agent đó đang sửa). Commit plan bằng đường dẫn cụ thể. Chuẩn hình cho C2: bản mẫu `.playwright-mcp/mockup-lich-nhan-vien.html` bản 3 (ô bằng nhau, ca 45′ tô ô kế, ca huỷ + đặt cùng ô).

C1 (backend) ∥ C3 (route, chủ yếu frontend + 1 file catalog) → C2 (frontend, cần hợp đồng C1 đã commit) → C4. Agent "Quên mật khẩu" đang chạy song song: không đụng `auth`, `user-access` ngoài phần tìm khách nếu cần.
