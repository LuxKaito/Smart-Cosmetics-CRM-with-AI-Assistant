# Hợp nhất chatbot vào LuxBerry Cosmetics: kế hoạch triển khai

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Chatbot không còn là một sản phẩm thử nghiệm đứng riêng mà trở thành một dịch vụ của cửa hàng LuxBerry: một tài khoản, một giao diện, một nguồn dữ liệu, một quy trình nghiệp vụ, một lệnh chạy.

**Architecture:** Chatbot_V4 giữ vai trò "dịch vụ AI" phía sau BFF (không có giao diện, không có tài khoản riêng). Frontend_v2 là giao diện duy nhất; BFF là cổng duy nhất; danh tính luôn là tài khoản cửa hàng (Keycloak → mã khách KH…). Dữ liệu cửa hàng (khách, sản phẩm, đơn) chỉ có một nguồn gốc là các dịch vụ backend; chatbot giữ bản sao do ai-bridge đồng bộ qua Kafka. Chatbot là nguồn gốc của dữ liệu riêng nó: hội thoại, trí nhớ, phân tích da, lịch hẹn.

**Tech Stack:** NestJS 11 / Nx (backend), Next.js 15 + React 18 + Tailwind (frontend_v2), FastAPI + LangGraph + Neo4j + PostgreSQL (Chatbot_V4), Kafka, Docker Compose, Playwright để kiểm tra giao diện.

**Spec:** `docs/thiet-ke-he-thong/thiet-ke-he-thong-smart-cosmetics.pdf` (thiết kế v2.0) và `docs/superpowers/plans/2026-11-26-dot-2-huong-dan-chung.md` (quy tắc chung, ánh xạ dữ liệu với chatbot).

## Global Constraints

- Giao diện tiếng Việt, đúng bảng màu cửa hàng: hồng `#F999B7`, hồng nhạt `#FFD4E1`, nền `#FFF7FA`, chữ `#2B1B24`, chữ phụ `#7A6A70`. Không chép component của giao diện chatbot cũ; viết lại theo phong cách frontend_v2.
- Danh tính: chỉ tài khoản cửa hàng. Không có bộ chọn tài khoản, không có đăng nhập riêng của chatbot. Khách chưa đăng nhập = khách vãng lai.
- Trình duyệt chỉ gọi BFF (`/api/v1/ai/...`); không bao giờ gọi thẳng chatbot. API chatbot không mở ra Internet.
- Mã đơn giữ `DH` + 6 số, mã thanh toán `LB` + 6 số, mã khách `KH` + 4 số, mã sản phẩm `SP` + 6 số (đã đồng bộ với dữ liệu chatbot).
- Không in giá trị bí mật trong `.env`. Không commit khi chưa được yêu cầu. Mỗi giai đoạn chụp `scripts/snapshot.sh` trước khi sửa.
- Thử chat thật tốn tiền khoá LLM của người dùng: mỗi lần kiểm tra chỉ vài lượt chat; đăng nhập cách nhau để không dính giới hạn 429.
- `Chatbot_V4` chỉ được sửa ở các điểm kế hoạch nêu tên (compose, `.env`, một migration cấp quyền, module cập nhật đồ thị, API lịch hẹn cho nhân viên, kiểm tra vai trò trong token, tiền tố mã lịch). Mỗi thay đổi ghi rõ trong báo cáo. Repo này chưa có commit nào: sao lưu file trước khi sửa.
- **Không bao giờ gửi email thật lúc phát triển.** Email của cửa hàng đi vào Mailpit; email lịch hẹn của chatbot đi qua Gmail API ra Internet, nên `BOOKING_NOTIFY_MODE` của chatbot phải ở chế độ gửi thử khi phát triển. 390/400 tài khoản mẫu có email dạng gmail/yahoo/outlook (có thể là địa chỉ của người thật) và đều có cờ "đã xác minh": không được dùng các địa chỉ này để gửi thư.

**Phạm vi:** Giai đoạn 1, 2 và Task 3.3 là phần người dùng yêu cầu trực tiếp (một tài khoản, giao diện chat nhỏ/toàn màn hình, link về đúng cửa hàng). Các Task còn lại của giai đoạn 3 cần để "đồng bộ" đúng nghĩa. Giai đoạn 4, Task 5.1 và D2 là **mở rộng do người lập kế hoạch đề xuất**: người dùng có thể bỏ. Giai đoạn 1–2 không phụ thuộc D1–D5, bắt đầu ngay được với các mặc định.

---

## 0. Hiện trạng (đã kiểm tra ngày 2026-11-28)

| #   | Lệch                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               | Bằng chứng                                                                                                                      |
| --- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| G1  | **Giao diện chatbot cũ có bộ chọn tài khoản.** `Chatbot_V4/frontend` có `identity-picker.tsx` gọi `/auth/demo-customers` + `/auth/dev-login` (chọn khách bất kỳ để chat thay). Hai đường này mở vì `Chatbot_V4/.env` đặt `APP_ENV=dev`. Dịch vụ `web` của compose chatbot chiếm cổng 3000, trùng frontend_v2.                                                                                                                                                                                                                                                                                                                      | `components/identity-picker.tsx`, `api/routes/auth.py`, `core/config.py:188`                                                    |
| G2  | **Frontend_v2 đã đúng tài khoản nhưng giao diện còn thiếu.** BFF xin token chatbot theo mã KH từ phiên đăng nhập (`chatbot-token.provider.ts`); frontend không có bộ chọn tài khoản. Nhưng khung chat chỉ có cỡ nhỏ 430×580, không phóng to được; frontend mới dùng 2/5 nhóm API (chat, da), chưa dùng trí nhớ, lịch hẹn, tìm bằng ảnh, `auth/me`.                                                                                                                                                                                                                                                                                 | `ChatbotWidget.tsx`, `chatbotService.ts`, `skinService.ts`                                                                      |
| G3  | **Link sản phẩm trong chatbot trỏ ra website khác.** 2288/2288 dòng `products.product_url` của chatbot là `https://lamthaocosmetics.vn/products/...`; thẻ sản phẩm trong chat dẫn khách rời cửa hàng.                                                                                                                                                                                                                                                                                                                                                                                                                              | truy vấn DB chatbot; `chat/cards.py:106`                                                                                        |
| G4  | **Ảnh sản phẩm dùng CDN của cửa hàng khác** (`cdn.hstatic.net`, `product.hstatic.net`) ở cả catalog (8546 ảnh) và chatbot (2288 sản phẩm).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         | `catalog_db.product_images.url`, chatbot `products.image_url`                                                                   |
| G5  | **Đồ thị kiến thức không cập nhật theo cửa hàng.** Catalog phát `product-upserted` khi admin sửa sản phẩm và khi tồn kho đổi; ai-bridge ghi tên, giá, tồn, `is_active`, ảnh vào bảng `products` (PostgreSQL) của chatbot. Nhưng Neo4j (2288 node `Product` + vector, có cả giá, tồn, `product_url` riêng) chỉ được dựng bằng `chatbot build-kg`, lệnh này **xoá sạch đồ thị** trước khi dựng (kể cả trí nhớ khách nếu thêm `--drop-memory`), nên không chạy định kỳ được. Suy ra từ code: sản phẩm mới hoặc vừa hết hàng không được phản ánh trong gợi ý; **chưa thử bằng cách sửa một sản phẩm thật** (Task 3.4 bước đầu là thử). | `cli.py:207-216`, `chatbot-mapping.util.ts:187-221`, `stock.service.ts`, Neo4j                                                  |
| G6  | **Email lịch hẹn trỏ về giao diện chatbot cũ**: `{FRONTEND_URL}/appointments/{mã}`; frontend_v2 không có trang này.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                | `booking/emails.py:134`                                                                                                         |
| G7  | **Email nhận thông báo lịch hẹn là một "tài khoản thứ hai"**: chatbot chỉ gửi tới `notify_email` khách tự xác minh lại bằng mã 6 số, dù email cửa hàng đã được xác minh khi đăng ký. ai-bridge cố ý không ghi cột này; vai trò `app_rw` không có quyền. Cửa hàng **không phát sự kiện nào khi khách xác minh email** (`user-registered` phát ngay lúc đăng ký, trước khi xác minh).                                                                                                                                                                                                                                                | `account/verify_email.py`, migration `0009`, `chatbot.repository.ts:70`, `registration.service.ts:107`, danh sách `KAFKA_TOPIC` |
| G8  | **Nhân viên cửa hàng không thấy lịch hẹn.** Chatbot có lịch hẹn (soi da, tư vấn routine; trạng thái `confirmed/cancelled/completed/no_show`) nhưng không có trang nhân viên nào; `completed`/`no_show` không ai đặt.                                                                                                                                                                                                                                                                                                                                                                                                               | `0002_appointments.py`, `api/routes/appointments.py` (chỉ có đường của khách)                                                   |
| G9  | **Đồng bộ mất dữ liệu khi chatbot lỗi**: ai-bridge ghi lỗi 3 lần thì bỏ sự kiện; đơn có chạy bù 02:15, khách hàng thì không (KH0403 đang thiếu bên chatbot).                                                                                                                                                                                                                                                                                                                                                                                                                                                                       | `chatbot-sync.service.ts:93-107`                                                                                                |
| G10 | **Hạ tầng tách rời**: compose chatbot mở API cổng 8000, backend gọi 8001 (đang phải chạy kèm file tạm). Hai hệ thống gửi email (backend: dịch vụ mail + SMTP; chatbot: Gmail API). Mã lịch hẹn `LB-YYYYMMDD-NNN` trùng tiền tố với mã thanh toán `LB` + 6 số.                                                                                                                                                                                                                                                                                                                                                                      | `docker-compose.yml` chatbot, `.env.example` backend, `0002_appointments.py:33`                                                 |
| G11 | **Tài liệu, kiểm thử chưa theo kịp**: thiết kế PDF còn ghi mã thanh toán `DH`; e2e chỉ đếm sự kiện SSE, không kiểm tra giao diện chat, link sản phẩm, lịch hẹn, trí nhớ.                                                                                                                                                                                                                                                                                                                                                                                                                                                           | `tools/smoke/e2e.mjs`                                                                                                           |

## 1. Quy trình nghiệp vụ đích (review nghiệp vụ)

### 1.1 Ai là nguồn gốc của dữ liệu nào

| Dữ liệu                                    | Nguồn gốc (ghi)        | Bản sao (chỉ đọc)                        | Cách đồng bộ                                                         |
| ------------------------------------------ | ---------------------- | ---------------------------------------- | -------------------------------------------------------------------- |
| Tài khoản, tên, SĐT, email khách           | user-access + Keycloak | chatbot `customers`                      | Kafka `user-registered`, `customer-updated` → ai-bridge              |
| Sản phẩm, giá, tồn, ảnh, link              | catalog                | chatbot `products` + Neo4j + chỉ mục ảnh | Kafka `product-upserted` → ai-bridge → (mới) chatbot cập nhật đồ thị |
| Đơn hàng, trạng thái, thanh toán           | order                  | chatbot `orders`, `order_items`          | Kafka `order-*` → ai-bridge; chạy bù 02:15                           |
| Hội thoại, trí nhớ, phân tích da, lịch hẹn | chatbot                | (không)                                  | Đọc/ghi qua BFF `/ai/*`                                              |
| Giỏ hàng                                   | order (giỏ)            | (không)                                  | Thẻ sản phẩm trong chat gọi giỏ hàng của cửa hàng                    |

Nguyên tắc: chatbot **không bao giờ sửa** dữ liệu do cửa hàng làm chủ (khách, sản phẩm, đơn, thanh toán); cửa hàng **không ghi thẳng** dữ liệu của chatbot mà gọi API của chatbot.

### 1.2 Các luồng của khách

1. **Khách vãng lai**: mở trang chủ → bấm nút chat → khung nhỏ → hỏi tư vấn → thẻ sản phẩm có link `/products/SP…` của cửa hàng và nút thêm vào giỏ → có thể phóng to toàn màn hình. Hỏi "đơn của tôi" / đặt lịch → mời đăng nhập (link `/login?redirect=...`; trang đăng nhập đã đọc tham số `redirect`). Chatbot có nhánh riêng cho khách vãng lai muốn đặt lịch (`_guest_booking_question`); câu trả lời cụ thể của nhánh này chưa thử, Task 6.2 ghi lại.
2. **Đăng nhập giữa chừng**: đăng nhập xong, chatbot nhận đúng tài khoản; hội thoại vãng lai không tự gộp vào tài khoản (an toàn danh tính); phân tích da vãng lai được nhận về tài khoản bằng `POST /ai/skin/analyses/claim` (đã có).
3. **Khách đã đăng nhập**: hỏi đơn → chatbot đọc đơn của chính khách (mã DH…, trạng thái tiếng Việt khớp trang Đơn hàng); xem/xoá điều chatbot nhớ; đặt, đổi, huỷ lịch tư vấn (có thẻ xác nhận) → nhận email lịch hẹn tới email tài khoản → link email mở trang lịch hẹn của cửa hàng.
4. **Phân tích da**: `/skin` → ảnh → câu hỏi → báo cáo → routine → sản phẩm → giỏ → thanh toán (luồng đặt hàng bình thường, SePay mã `LB…`).
5. **Đăng xuất**: khung chat xoá hội thoại đang hiện và danh sách hội thoại; không còn thấy dữ liệu của tài khoản trước.

### 1.3 Các luồng của nhân viên

6. **Lịch hẹn tại cửa hàng**: nhân viên xem lịch theo ngày (khách, dịch vụ, giờ, ghế), đánh dấu đã đến (`completed`) hoặc không đến (`no_show`); khách thấy trạng thái này trong trang lịch hẹn.
7. **Sản phẩm**: admin thêm/sửa sản phẩm → trong vài phút chatbot gợi ý được sản phẩm đó với giá, tồn, link đúng.

### 1.4 Quyết định nghiệp vụ (mặc định đề xuất; người dùng đổi được)

| #   | Câu hỏi                              | Mặc định đề xuất                                                                                                                                                                                         | Lý do                                                                                                      |
| --- | ------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------- |
| D1  | Email nhận thông báo lịch hẹn        | Khách **đăng ký thật và vừa xác minh email** thì email đó thành email nhận lịch hẹn, không bắt xác minh lại; khách vẫn đổi được sang email khác. **Không áp dụng cho 400 tài khoản mẫu** (không chạy bù) | "Một tài khoản", nhưng chỉ dựa trên tín hiệu xác minh thật; tài khoản mẫu có thể mang email của người thật |
| D2  | Tiền tố mã lịch hẹn                  | Đổi `LB-` thành `LH-` (lịch hẹn) cho lịch mới; lịch cũ giữ nguyên mã                                                                                                                                     | Tránh nhầm với mã thanh toán `LB` + 6 số khi khách chuyển khoản                                            |
| D3  | Ai gửi email lịch hẹn                | Giữ chatbot gửi (Gmail API) ở giai đoạn này; giai đoạn sau chuyển sang dịch vụ mail qua Kafka                                                                                                            | Không đổi hai hệ thống cùng lúc; ghi rõ nợ kỹ thuật                                                        |
| D4  | Phạm vi trang nhân viên cho lịch hẹn | Xem theo ngày + đánh dấu đã đến / không đến; chưa làm đặt hộ hay đổi lịch hộ                                                                                                                             | Đủ khép vòng trạng thái; phần còn lại khách tự làm qua chat                                                |
| D5  | Ảnh sản phẩm                         | Chuyển ảnh về kho của cửa hàng (Cloudinary hoặc R2) trước khi deploy công khai; lúc phát triển giữ nguyên                                                                                                | Không phụ thuộc CDN của cửa hàng khác khi chạy thật                                                        |

---

## 2. Cấu trúc tệp

**Chatbot_V4** (tối thiểu):

- Modify `docker-compose.yml`: dịch vụ `web` vào profile `standalone`; ghi chú cổng.
- Modify `.env` (người dùng tự sửa theo hướng dẫn, không in giá trị): `APP_ENV=production`, `FRONTEND_URL=<địa chỉ frontend_v2>`.
- Create `backend/src/chatbot/knowledge/incremental.py` + lệnh CLI `sync-kg` + endpoint nội bộ: cập nhật node `Product` và vector cho các mã sản phẩm thay đổi (G5).
- Create `backend/src/chatbot/api/routes/staff_appointments.py`: danh sách lịch theo ngày, đổi trạng thái `completed/no_show`; chỉ nhận token có vai trò nhân viên (G8).
- Modify `booking/service.py`: tiền tố mã lịch mới `LH-` (D2).

**Backend (repo này)**:

- Modify `docker-compose.local.yaml`, `.env.example`, `README.md`: gọi chatbot bằng `chatbot-api:8000` / `chatbot-postgres:5432` trên mạng chung; `FRONTEND_URL` (sẵn có) cho link sản phẩm.
- Modify `apps/user-access/.../user.service.ts` (hoặc nơi xử lý xác minh email) + `libs/interfaces` (`CustomerUpdatedEvent.emailVerified`): phát sự kiện khi khách xác minh email (D1).
- Modify authorizer: token chatbot có claim `role` (`customer` | `staff` | `service`).
- Modify `apps/ai-bridge/.../chatbot-sync.service.ts`: không bỏ sự kiện (G9).
- Modify `apps/ai-bridge/.../chatbot.repository.ts` + `chatbot-mapping.util.ts`: ghi `product_url` nội bộ; ghi email thông báo khi còn trống (D1); gọi chatbot cập nhật đồ thị cho sản phẩm vừa đổi (G5).
- Create `apps/ai-bridge/.../customer-replay` (chạy bù khách như chạy bù đơn) (G9).
- Create BFF `apps/bff/src/app/modules/staff-appointment/` (controller, DTO, quyền `STAFF_APPOINTMENT_READ/WRITE`) chuyển tiếp tới chatbot bằng token nhân viên (G8).
- Modify authorizer: token chatbot cho nhân viên có claim vai trò (G8).
- Modify `tools/smoke/e2e.mjs`: thêm kiểm tra mục 6 bên dưới.
- Modify thiết kế (nguồn HTML → PDF): phần SePay `LB`, phần tích hợp chatbot mới.

**Frontend_v2**:

- Modify `src/app/chatbot/ChatbotWidget.tsx` → tách thành `src/components/chatbot/` (`ChatShell.tsx` 3 trạng thái, `ChatMessages.tsx`, `ChatComposer.tsx`, `ChatSidebar.tsx`, `ProductRail.tsx`, `ConfirmCard.tsx`, `MemoryDialog.tsx`, `IdentityBar.tsx`).
- Modify `src/hooks/useChatbot.ts`: chờ `sessionChecked` trước khi khôi phục hội thoại.
- Create `src/services/chatAccountService.ts` (memory, appointments, auth/me), `src/services/visionService.ts`.
- Create `src/app/account/appointments/page.tsx`, `src/app/appointments/[id]/page.tsx` (khớp link trong email).
- Create `src/app/staff/appointments/page.tsx`.
- Modify `src/app/chatbot/page.tsx`: hiển thị chế độ toàn màn hình.

---

## 3. Các giai đoạn và nhiệm vụ

Thứ tự: 1 → 2 → 3 → 4 → 5 → 6. Giai đoạn 1 và 2 cho người dùng thấy kết quả ngay; 3–4 sửa nghiệp vụ; 5–6 khép lại.

### Giai đoạn 1: Một tài khoản, một cổng (G1, G10 phần cổng)

#### Task 1.1: Tắt giao diện và đăng nhập thử của chatbot cũ

**Files:** Modify `Chatbot_V4/docker-compose.yml`; hướng dẫn sửa `Chatbot_V4/.env`.

- [ ] Sao lưu `docker-compose.yml` vào scratchpad.
- [ ] Thêm `profiles: [standalone]` cho dịch vụ `web` kèm chú thích: "Giao diện thử nghiệm cũ, có bộ chọn khách. Cửa hàng dùng frontend_v2; chỉ bật khi cần so sánh: `docker compose --profile standalone up -d web`".
- [ ] Người dùng đặt `APP_ENV=production` trong `.env` chatbot (giá trị khác `dev` đóng `/auth/dev-login`, `/auth/demo-customers`; checkpointer bền đã có vì `LANGGRAPH_PG_URI` trỏ PostgreSQL).
- [ ] Tạo lại API chatbot; kiểm tra:
  - `curl -s -o /dev/null -w '%{http_code}' -X POST http://localhost:8000/api/v1/auth/dev-login` → `404`.
  - `curl -s http://localhost:8000/api/v1/ready` → `"checkpointer":true`.
  - `docker compose ps` trong Chatbot_V4 không có `web`.

#### Task 1.2: Backend gọi chatbot bằng tên trên mạng chung, không qua cổng của máy

Lý do: compose chatbot mở 8000 nhưng trước đây từng chạy 8001; gọi qua `host.docker.internal:<cổng>` phụ thuộc cổng máy. Cả hai compose đều có dịch vụ tên `postgres` và `redis`, nên **không** gộp bằng `include:` và **không** nối nguyên compose chatbot vào mạng backend (tên `postgres` sẽ trỏ tới hai database). Chỉ nối hai dịch vụ cần thiết, với tên riêng.

**Files:** Modify `Chatbot_V4/docker-compose.yml`: dịch vụ `api` và `postgres` thêm mạng ngoài `smart-cosmetics-net` với alias `chatbot-api`, `chatbot-postgres` (giữ mạng mặc định của compose chatbot). Modify backend `docker-compose.local.yaml`: `CHATBOT_URL: http://chatbot-api:8000`, `CHATBOT_DB_HOST: chatbot-postgres`, `CHATBOT_DB_PORT: 5432`. Modify `.env.example`, `README.md`, bảng cổng trong `2026-11-26-dot-2-huong-dan-chung.md` (`nx serve` trên máy vẫn dùng `localhost:8000` / `localhost:5433`).

- [ ] `docker compose config --quiet` cho cả hai file đạt; `docker network inspect smart-cosmetics-net` thấy `chatbot-api`, `chatbot-postgres`.
- [ ] Bỏ file tạm `chatbot-port-8001.yaml`.
- [ ] `node tools/smoke/e2e.mjs` → mục 6 (chat SSE, đồng bộ sang chatbot) đạt.
- [ ] Chatbot chưa chạy thì backend vẫn khởi động (mạng ngoài đã có do compose hạ tầng tạo) và BFF trả 503 cho `/ai/*`.

#### Task 1.3: Chatbot biết địa chỉ cửa hàng và không gửi thư thật khi phát triển

- [ ] Đọc `booking/notify.py` để biết giá trị chính xác của chế độ gửi thử; người dùng đặt `BOOKING_NOTIFY_MODE` = giá trị đó trong `.env` chatbot lúc phát triển (hiện là `auto`).
- [ ] Người dùng đặt `FRONTEND_URL` trong `.env` chatbot = địa chỉ frontend_v2 (dùng cho link trong email lịch hẹn và CORS).
- [ ] Kiểm tra: đặt một lịch thử → `appointments.email_status = 'dry_run'`, nội dung thư (log) có link bắt đầu bằng địa chỉ frontend_v2.

### Giai đoạn 2: Giao diện chatbot trong cửa hàng (G2)

#### Task 2.1: Khung chat 3 trạng thái trong cùng một component

**Files:** `src/components/chatbot/ChatShell.tsx` (mới), `src/app/chatbot/ChatbotWidget.tsx` (chỉ còn bọc `ChatShell`), `src/app/layout.tsx`.

**Interfaces:**

- Produces: `type ChatMode = "closed" | "compact" | "full"`; `ChatShell({ initialMode }: { initialMode?: ChatMode })`.
- Consumes: `useChatbot(active: boolean)` (giữ nguyên chữ ký).

Yêu cầu:

- Một instance `useChatbot` duy nhất cho cả ba trạng thái: đổi `compact` ↔ `full` không unmount, lượt đang stream tiếp tục chạy.
- `compact`: 430×580 góc phải dưới (như hiện tại). `full`: `fixed inset-0`, z-index trên header, khoá cuộn `body`, có sidebar trái (≥ 1024px) hoặc ngăn kéo (màn hình nhỏ); thẻ sản phẩm thành lưới 2–4 cột.
- Nút trên header khung chat: "Phóng to" (`Maximize2`) / "Thu nhỏ" (`Minimize2`), "Đóng". `Esc` ở `full` → `compact`.
- Ẩn trên `/admin`, `/staff`. Trên `/chatbot`: render thẳng `full`, không có nút nổi.
- Mobile < 640px: `compact` chiếm toàn chiều rộng đáy màn hình; `full` như desktop nhưng sidebar là ngăn kéo.

- [ ] Tách `ProductRail`, `ConfirmCard`, phần danh sách tin nhắn, ô nhập ra file riêng (không đổi hành vi).
- [ ] Viết `ChatShell` với `mode` state; nhận kích thước theo `mode`.
- [ ] `npm run lint && npm run build` đạt.
- [ ] Playwright: mở trang chủ → bấm nút chat → gửi 1 câu → khi chữ đang về bấm "Phóng to" → chữ tiếp tục về trong khung lớn, tin nhắn cũ còn nguyên → `Esc` → khung nhỏ vẫn đủ tin nhắn.

#### Task 2.2: Hiển thị đúng tài khoản đang chat

**Files:** `src/components/chatbot/IdentityBar.tsx` (mới), `src/hooks/useChatbot.ts`, `src/services/chatAccountService.ts` (mới).

- Produces: `fetchChatIdentity()` gọi `GET /ai/auth/me` (BFF `ai-account.controller.ts`, `@Controller('ai')`); kiểu trả về lấy đúng theo schema `Me` trong `/openapi.json` của chatbot, không tự đặt.
- Thanh dưới header: "Đang trò chuyện bằng tài khoản **{tên}**" hoặc "Bạn đang chat với tư cách khách · Đăng nhập để chatbot xem đơn hàng và lịch hẹn của bạn" (link `/login?redirect=<trang hiện tại>`).
- `useChatbot`: chỉ khôi phục hội thoại khi `authStore.sessionChecked === true` (tránh mở hội thoại vãng lai rồi mới đổi sang tài khoản).

- [ ] Viết service + component; nối vào `ChatShell`.
- [ ] Playwright: khách vãng lai thấy dòng mời đăng nhập; đăng nhập KH A → thanh hiện tên A; `auth/me` qua BFF trả mã KH của A; đăng xuất → hội thoại và danh sách hội thoại trống.
- [ ] Hai khách A, B (đăng nhập cách nhau ≥ 1 phút) cùng hỏi "đơn hàng gần nhất của tôi" → mỗi người nhận đúng mã DH của mình.

#### Task 2.3: Sidebar chế độ toàn màn hình

**Files:** `src/components/chatbot/ChatSidebar.tsx` (mới).

- Mục: "Cuộc trò chuyện mới", danh sách hội thoại (đổi tên hiện có từ màn lịch sử), "Phân tích da" (`/skin`), "Lịch hẹn của tôi" (`/account/appointments`, chỉ khi đăng nhập), "Chatbot nhớ gì về bạn" (mở `MemoryDialog`, chỉ khi đăng nhập).
- [ ] Viết sidebar; ở `compact` giữ nút lịch sử như hiện tại.
- [ ] Playwright: mở hội thoại cũ từ sidebar, xoá một hội thoại, tạo hội thoại mới.

#### Task 2.4: Trí nhớ của chatbot

**Files:** `src/components/chatbot/MemoryDialog.tsx`, `chatAccountService.ts`.

- Produces: `fetchMemory()`, `deleteMemory(factId)`, `forgetAll()` gọi `GET /ai/memory`, `DELETE /ai/memory/:factId`, `DELETE /ai/memory`.
- [ ] Hộp thoại liệt kê điều đã nhớ, xoá từng mục, "Quên tất cả" có xác nhận.
- [ ] Kiểm tra với một khách có trí nhớ (tạo bằng một lượt chat "mình da dầu, hay bị mụn").

#### Task 2.5: Trang lịch hẹn của khách

**Files:** `src/app/account/appointments/page.tsx`, `src/app/appointments/[id]/page.tsx`, `chatAccountService.ts`.

- Produces: `fetchAppointments()`, `fetchAppointment(id)` gọi `GET /ai/appointments`, `GET /ai/appointments/:id`.
- Danh sách: dịch vụ, ngày giờ (giờ Việt Nam), trạng thái tiếng Việt (Đã đặt / Đã huỷ / Đã đến / Không đến), nút "Đổi lịch" và "Huỷ" mở khung chat với câu soạn sẵn (thao tác ghi vẫn đi qua thẻ xác nhận của chatbot).
- Trang chi tiết đúng đường dẫn trong email (`/appointments/{mã}`); chưa đăng nhập → chuyển `/login?redirect=...`.
- Thêm mục "Lịch hẹn" vào menu tài khoản trên header.
- [ ] Viết trang; Playwright với một lịch đặt thử.

#### Task 2.6: Tìm sản phẩm bằng ảnh trong khung chat

**Files:** `src/services/visionService.ts`, `src/components/chatbot/ChatComposer.tsx`.

- Produces: `detectPhotoKind(file)` → `POST /ai/vision/kind`; `searchProductsByPhoto(file)` → `POST /ai/vision/products`. Thân là **JSON** theo schema `PhotoIn` của chatbot (không phải multipart); BFF chuyển tiếp nguyên văn, giới hạn 24 MB (`AI_MAX_IMAGE_BODY_BYTES`). Thu nhỏ ảnh phía trình duyệt trước khi gửi.
- Nút đính kèm ảnh: ảnh mặt → gợi ý chuyển sang `/skin`; ảnh sản phẩm → hiện thẻ sản phẩm tương tự.
- [ ] Viết; thử với 1 ảnh sản phẩm thật và 1 ảnh khuôn mặt.

#### Task 2.7: Thẻ sản phẩm luôn dẫn về cửa hàng

**Files:** `ProductRail.tsx`.

- Link thẻ = `/products/{product_id}` (mã SP), không dùng `product_url` của chatbot.
- [ ] Sửa; kiểm tra bấm thẻ mở trang sản phẩm của cửa hàng.

### Giai đoạn 3: Đồng bộ dữ liệu đúng nghiệp vụ (G3, G5, G7, G9)

#### Task 3.1: ai-bridge không bỏ sự kiện

**Files:** `apps/ai-bridge/src/app/modules/sync/services/chatbot-sync.service.ts` + spec.

- Không giữ handler quá lâu: kafkajs chỉ gửi heartbeat giữa các message, handler chặn lâu hơn session timeout (mặc định 30 giây) làm consumer bị loại khỏi nhóm. Trước khi viết, tra Context7 (kafkajs, NestJS microservices Kafka) để xác nhận con số này với phiên bản đang dùng.
- Lỗi tạm thời (mất kết nối, timeout): thử lại trong handler tổng cộng ≤ 15 giây; còn lỗi thì đẩy nguyên sự kiện sang topic **`ai-bridge.retry`** (kèm số lần thử, lỗi cuối) rồi trả về. Một consumer riêng của ai-bridge đọc `ai-bridge.retry`, chờ theo khoảng tăng dần (1, 5, 15, 60 phút) rồi ghi lại; quá 24 giờ thì chuyển sang **`ai-bridge.dead`** và log lỗi.
- Lỗi dữ liệu (vi phạm ràng buộc, sự kiện không đọc được): sang thẳng `ai-bridge.dead`.
- Lệnh `npx nx run ai-bridge:replay-dead` phát lại các sự kiện trong `ai-bridge.dead` sau khi sửa nguyên nhân.
- [ ] Viết test: chatbot DB "sập" rồi sống lại → sự kiện vẫn được ghi qua `ai-bridge.retry`; lỗi ràng buộc → vào `ai-bridge.dead`, sự kiện sau vẫn chạy.
- [ ] `npx nx test ai-bridge` đạt; thử thật: dừng PostgreSQL chatbot 1 phút, đăng ký khách mới, bật lại → khách có bên chatbot.

#### Task 3.2: Chạy bù khách hàng

- [ ] Tác vụ `@Cron` trong ai-bridge lúc 02:30 (sau chạy bù đơn 02:15): lấy danh sách khách từ user-access qua TCP, ghi các khách thiếu hoặc lệch tên/SĐT/email sang chatbot; thêm lệnh chạy tay `npx nx run ai-bridge:replay-customers`.
- [ ] Chạy một lần: KH0403 xuất hiện bên chatbot.

#### Task 3.3: Link và ảnh sản phẩm của chatbot là của cửa hàng

- [x] Quyền: đã kiểm tra ngày 2026-11-28, `app_rw` đã có `UPDATE` trên `products.product_url`, `image_url` (không cần migration).
- [ ] ai-bridge ghi `product_url = ${FRONTEND_URL}/products/${code}` khi đồng bộ sản phẩm (dùng biến `FRONTEND_URL` sẵn có, không thêm biến mới).
- [ ] Lệnh `npx nx run ai-bridge:resync-products`: đọc toàn bộ sản phẩm từ catalog qua TCP và ghi lại bên chatbot (không phát lại Kafka, không sửa tay DB).
- [ ] Link sản phẩm còn nằm trong Neo4j (thuộc tính `product_url` của node `Product`): cập nhật bằng Task 3.4, nên Task 3.3 chỉ xong khi 3.4 xong.
- [ ] Kiểm tra: PostgreSQL chatbot `select count(*) from products where product_url not like '<FRONTEND_URL>%'` = 0; Neo4j `MATCH (p:Product) WHERE NOT p.product_url STARTS WITH '<FRONTEND_URL>' RETURN count(p)` = 0; chat gợi ý sản phẩm → link mở trang cửa hàng. (Đã kiểm tra: BFF `GET /products/SP000001` trả 200 và giỏ hàng nhận `productId` dạng mã SP.)

#### Task 3.4: Đồ thị kiến thức cập nhật theo sản phẩm

- [ ] Bước đầu: sửa giá một sản phẩm trong trang quản trị, hỏi chatbot về sản phẩm đó, ghi lại giá chatbot trả lời (xác nhận G5 bằng thực nghiệm).
- [ ] Chatbot: hàm cập nhật tăng dần cho danh sách mã sản phẩm (node `Product`, thuộc tính, quan hệ thương hiệu/danh mục, vector), dùng lại phần dựng node của `build-kg` nhưng **không xoá đồ thị**; lệnh `chatbot sync-kg --codes SP…` và endpoint nội bộ `POST /internal/kg/products`. Không dùng `build-kg` định kỳ vì nó xoá sạch đồ thị.
- [ ] Token dịch vụ: authorizer ký token chatbot (cùng `CHATBOT_JWT_SECRET`, HS256) với claim `role: "service"`; chatbot thêm kiểm tra claim `role` cho các đường `/internal/*`.
- [ ] ai-bridge gọi endpoint này sau khi ghi `products` (gộp theo lô, tối đa mỗi 30 giây).
- [ ] Kiểm tra: admin tạo sản phẩm mới → ≤ 1 phút sau hỏi chatbot đúng tên sản phẩm → được gợi ý, giá đúng.

#### Task 3.5: Email thông báo lịch hẹn theo tài khoản (D1)

- [ ] user-access: khi khách xác minh email thành công, phát `customer-updated` với `emailVerified: true` (thêm trường vào `CustomerUpdatedEvent`, cập nhật interface trong `libs/interfaces`). Hiện không có sự kiện nào ở bước này.
- [x] Quyền: `app_rw` đã có `UPDATE (notify_email, notify_email_verified_at)` trên `customers` (kiểm tra 2026-11-28; G7 ghi "không có quyền" là sai), không cần migration.
- [ ] ai-bridge: chỉ khi nhận `customer-updated` có `emailVerified: true` **và** `notify_email` bên chatbot đang trống thì ghi `notify_email` = email đó, `notify_email_verified_at = now()`. Không ghi từ `user-registered`, không ghi đè email khách đã tự đổi, **không chạy bù cho tài khoản mẫu**.
- [ ] Kiểm tra (chế độ gửi thử của Task 1.3): đăng ký khách mới với email `@example.test`, xác minh qua Mailpit, đặt lịch → `email_status = 'dry_run'` với đúng địa chỉ đó, không bị hỏi mã; một tài khoản mẫu đặt lịch → chatbot vẫn hỏi email như cũ.

### Giai đoạn 4: Lịch hẹn phía cửa hàng (G8, D2, D4)

#### Task 4.1: API lịch hẹn cho nhân viên

- [ ] Chatbot `staff_appointments.py`: `GET /staff/appointments?date=YYYY-MM-DD`, `PATCH /staff/appointments/{id}` (`status: completed|no_show`); chỉ nhận token có claim `role: "staff"`.
- [ ] Authorizer: token chatbot cho nhân viên (`sub` = mã nhân viên, `role: "staff"`, cùng khoá và thuật toán với token khách); BFF module `staff-appointment` với quyền mới, chuyển tiếp hai đường trên.
- [ ] Test đơn vị BFF (quyền) và test chatbot (từ chối token khách).

#### Task 4.2: Trang lịch hẹn nhân viên

- [ ] `src/app/staff/appointments/page.tsx`: chọn ngày, bảng lịch, nút "Đã đến" / "Không đến"; mục mới trong menu nhân viên.
- [ ] Playwright: nhân viên đánh dấu đã đến → khách thấy "Đã đến" trong trang lịch hẹn.

#### Task 4.3: Mã lịch hẹn `LH-`

- [ ] Chatbot: `booking/service.py` (`CODE_PREFIX`), mô tả công cụ `agent/tools/booking.py:42,52,64`, lời nhắc `agent/prompts.py:180` đổi sang `LH-`; mọi chỗ kiểm tra mẫu mã chấp nhận cả `LB-` (lịch cũ) và `LH-`. Frontend hiển thị mã nguyên văn.

### Giai đoạn 5: Hạ tầng một khối (G10, D3, D5)

#### Task 5.1: Một lệnh chạy cả hệ thống

- [ ] Script `npm run docker:start:everything` chạy lần lượt: compose hạ tầng → compose chatbot (`--project-directory ../Chatbot_V4`, không bật profile `standalone`) → compose ứng dụng → compose frontend, mỗi bước chờ health. Không dùng `include:` (trùng tên dịch vụ `postgres`, `redis`). README một mục "Chạy toàn bộ cửa hàng".
- [ ] `npm run docker:stop:everything` theo thứ tự ngược lại.

#### Task 5.2: Ghi nợ kỹ thuật có chủ đích

- [ ] README + thiết kế: email lịch hẹn vẫn do chatbot gửi (D3); ảnh sản phẩm chuyển về kho riêng trước khi deploy (D5); `APP_ENV=production` bắt buộc khi deploy.

### Giai đoạn 6: Kiểm thử và tài liệu (G11)

#### Task 6.1: Mở rộng e2e

- [ ] `tools/smoke/e2e.mjs` thêm: `auth/me` qua BFF trả đúng mã KH; `/auth/dev-login` của chatbot trả 404; thẻ sản phẩm trong SSE có link cửa hàng; `GET /ai/memory`, `GET /ai/appointments` trả 200 với dữ liệu của chính khách đã đăng nhập; khách vãng lai không nhận được dữ liệu của ai (ghi lại mã trạng thái thật mà chatbot trả, rồi khoá nó trong test).

#### Task 6.2: Kiểm tra giao diện bằng Playwright

Danh sách đạt/không đạt (ghi kết quả vào báo cáo):

1. Phóng to giữa lúc đang stream, thu nhỏ lại: không mất tin nhắn.
2. Hai tài khoản hỏi đơn gần nhất: mỗi người đúng mã DH của mình.
3. KH không có bên chatbot (trước Task 3.2) và tài khoản nhân viên: ghi lại chatbot trả lời gì.
4. Đăng xuất: hội thoại và danh sách hội thoại trống.
5. Màn hình 375×812: cả khung nhỏ và toàn màn hình dùng được.
6. Thẻ sản phẩm mở trang cửa hàng; nút "+" thêm vào giỏ.
7. Link trong email lịch hẹn mở trang lịch hẹn của cửa hàng.

#### Task 6.3: Tài liệu

- [ ] README backend, README frontend_v2, thiết kế (HTML → PDF): kiến trúc chatbot sau BFF, bảng nguồn dữ liệu mục 1.1, luồng 1.2–1.3, mã `LB` thanh toán, `LH-` lịch hẹn.

#### Task 6.4: Commit (khi người dùng đồng ý)

- [ ] Backend (`develop/v2`), frontend_v2, Chatbot_V4: mỗi giai đoạn một commit, có dòng `Co-Authored-By` theo quy định.

---

## 4. Rủi ro

| Rủi ro                                                 | Giảm thiểu                                                                                                      |
| ------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------- |
| Đổi `APP_ENV=production` làm chatbot từ chối khởi động | Kiểm tra `/ready` ngay sau khi đổi; nếu lỗi checkpointer thì sửa `LANGGRAPH_PG_URI` trước, không quay lại `dev` |
| Cập nhật đồ thị tăng dần làm sai vector                | Chạy `build-kg` toàn bộ trên bản sao Neo4j để so số node trước và sau                                           |
| Ghi `notify_email` từ cửa hàng gửi thư nhầm người      | Chỉ ghi khi cột đang trống và email cửa hàng đã xác minh; không ghi đè                                          |
| Kiểm thử chat tốn tiền LLM                             | Mỗi kịch bản tối đa 2 lượt chat; dùng câu hỏi ngắn                                                              |
| Hai repo chưa commit, sửa nhiều                        | Snapshot trước mỗi giai đoạn; Chatbot_V4 sao lưu file trước khi sửa                                             |

---

## 5. Kết quả thực hiện (2026-11-28)

Giai đoạn 1–5 và Task 6.1–6.3 đã làm và kiểm tra; Task 6.4 (commit) chờ người dùng đồng ý. Snapshot: backend `refs/backup/phase1-one-account`, `phase2-chat-ui`, `phase3-sync`, `before-phase4-staff`; frontend `phase2-chat-ui`, `before-phase4-staff`.

| Giai đoạn | Kết quả                                                                                                                                                                                                                                                                | Khác với kế hoạch                                                                                                                                                 |
| --------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1         | Chatbot `APP_ENV=production` (`/auth/dev-login`, `/auth/demo-customers` trả 404), `web` vào profile `standalone`, `BOOKING_NOTIFY_MODE=dry_run`, link email lịch hẹn về frontend_v2                                                                                    | Không nối chatbot vào `smart-cosmetics-net`: dùng mạng riêng `cosmetics-chatbot-link` (chỉ `api`, `postgres` của chatbot với bff, ai-bridge) vì trùng tên dịch vụ |
| 2         | `ChatShell` 3 trạng thái, thanh danh tính, thanh bên, trí nhớ, tìm bằng ảnh, trang lịch hẹn; kiểm tra bằng Playwright (2 khách, đăng xuất, điện thoại 375px)                                                                                                           | Sửa thêm 4 lỗi: z-index header, `logoutUser` xoá store trước khi máy chủ huỷ phiên (rò dữ liệu hội thoại), trang `/chatbot` tự cuộn, danh tính cũ sau đăng xuất   |
| 3         | Không mất sự kiện (`ai-bridge.retry`/`ai-bridge.dead`, đã thử tắt PostgreSQL chatbot), chạy bù khách (KH0403 đã có), `product_url` của cửa hàng (0/2288 sai, cả Neo4j), đồ thị cập nhật theo sản phẩm (đổi giá → khoảng 7 giây), email lịch hẹn theo email đã xác minh | Không cần migration cấp quyền (`app_rw` đã có); dùng `FRONTEND_URL` thay `SHOP_PUBLIC_URL`; sửa múi giờ các tác vụ chạy bù hằng đêm (trước đó chạy theo UTC)      |
| 4         | Token nhân viên, quyền `appointment.get_all` / `appointment.update_status`, BFF `/staff/appointments`, trang `/staff/appointments`, mã lịch `LH-`                                                                                                                      | Thêm `GET /appointments?include_past=true` để khách thấy kết quả nhân viên chốt (trước đó API chỉ trả lịch sắp tới); lệnh gửi bù thư bỏ qua lịch đã chốt          |
| 5         | `npm run docker:start:everything [-- --build]` / `docker:stop:everything` (đã chạy thật)                                                                                                                                                                               | Không dùng `include:` (trùng tên dịch vụ)                                                                                                                         |
| 6         | e2e thêm 5 kiểm tra (đúng tài khoản, link cửa hàng, trí nhớ/lịch hẹn, vãng lai 401, không có đăng nhập thử); README backend, README frontend, bản đồ `docs/frontend-rules`, thiết kế bản 2.1 (HTML + PDF), tài liệu chatbot (`LH-`)                                    | Chưa commit                                                                                                                                                       |

Còn mở: thay `SHOP_ADDRESS` của chatbot bằng địa chỉ thật; ảnh sản phẩm vẫn ở CDN của cửa hàng khác (D5); email lịch hẹn vẫn do chatbot gửi qua Gmail (D3); API admin bỏ qua trường lạ mà vẫn trả 200 (ví dụ gửi `salePrice` thay vì `sale_price`); hàng đợi cập nhật đồ thị nằm trong bộ nhớ ai-bridge (mất khi khởi động lại, chạy `ai-bridge:resync-products` để bù).
