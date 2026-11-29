# Quy ước đặt tên — LuxBerry (backend, frontend, chatbot)

Áp dụng cho cả ba repo. Tên thương hiệu hiển thị là **LuxBerry**; tiền tố kỹ thuật chung là **`cosmetics`**.

Nguyên tắc chung:

- Tên kỹ thuật (Docker, mạng, image, script, file) viết **kebab-case**, tiền tố `cosmetics`.
- Không đổi tên nào đang gắn với **dữ liệu đã lưu** hoặc **hệ thống bên ngoài** nếu chưa có kế hoạch chuyển dữ liệu (mục 9).

## 1. Docker

| Loại                                   | Mẫu                                                        | Ví dụ                                                                                                             |
| -------------------------------------- | ---------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| Project compose                        | `cosmetics-<nhóm>`                                         | `cosmetics-provider` (hạ tầng), `cosmetics-apps` (10 ứng dụng backend), `cosmetics-chatbot`, `cosmetics-frontend` |
| Container                              | `cosmetics-<dịch vụ>`; dịch vụ của chatbot thêm `chatbot-` | `cosmetics-postgres`, `cosmetics-bff`, `cosmetics-chatbot-api`, `cosmetics-chatbot-neo4j`, `cosmetics-frontend`   |
| Image tự build                         | `cosmetics/<tên>:local`                                    | `cosmetics/bff:local`, `cosmetics/chatbot-api:local`, `cosmetics/frontend:local`                                  |
| Mạng                                   | `cosmetics-<vai trò>`                                      | `cosmetics-net` (mạng chung của cửa hàng), `cosmetics-chatbot-link` (nối BFF/ai-bridge với chatbot)               |
| Volume                                 | để compose tự sinh `<project>_<tên>`                       | `cosmetics-provider_postgres_data`, `cosmetics-chatbot_neo4j_data`                                                |
| Tên dịch vụ trong compose (DNS nội bộ) | tên ngắn, không tiền tố                                    | `postgres`, `kafka`, `bff`, `chatbot-api`                                                                         |

Mọi compose khai báo `name:` ở đầu file và `container_name:` cho từng dịch vụ, để tên không phụ thuộc vào tên thư mục.

### Cổng

LuxBerry dùng cổng gốc. Project khác trên máy dùng trùng vài cổng, nên **không chạy song song**: tắt project kia rồi mới bật LuxBerry (lệnh ở cuối mục). Bên trong mạng Docker các dịch vụ gọi nhau bằng tên (`postgres:5432`, `bff:3300`, `chatbot-api:8000`…).

| Dịch vụ                    | Trên máy    | Trong container     | Biến cấu hình                          |
| -------------------------- | ----------- | ------------------- | -------------------------------------- |
| Cửa hàng (frontend)        | 3000        | 3000                | `FRONTEND_URL`                         |
| BFF (API)                  | 3300        | 3300                | `PORT`, `BFF_PUBLIC_URL`               |
| Keycloak                   | 8180        | 8080                | `KEYCLOAK_PORT`, `KEYCLOAK_PUBLIC_URL` |
| PostgreSQL cửa hàng        | 5434        | 5432                | `POSTGRES_PORT`, `*_DB_PORT`           |
| Redis cửa hàng             | 6380        | 6379                | `REDIS_PORT`                           |
| Kafka                      | 9092        | 9092 (19092 nội bộ) | `KAFKA_PORT`, `KAFKA_BROKERS`          |
| Mailpit (giao diện / SMTP) | 8025 / 1025 | 8025 / 1025         | `MAILPIT_UI_PORT`, `MAILPIT_SMTP_PORT` |
| Chatbot API                | 8000        | 8000                | `CHATBOT_URL`                          |
| PostgreSQL chatbot         | 5433        | 5432                | `CHATBOT_DB_PORT`                      |
| Redis chatbot              | 6379        | 6379                | `REDIS_URL` của chatbot                |
| Neo4j (Browser / Bolt)     | 7474 / 7687 | 7474 / 7687         | `NEO4J_URI` của chatbot                |

Cổng chỉ dùng trong mạng Docker (không mở ra máy): HTTP 3301–3305, 3296–3299 (booking 3299); TCP giữa dịch vụ 4401–4407 (booking 4407); gRPC 5100–5101.

Trùng với project khác trên máy (28/11/2026):

| Project                                       | Cổng trùng                     |
| --------------------------------------------- | ------------------------------ |
| `vtk-second-brain` (Desktop\vtk-second-brain) | 3000, 8000, 5434               |
| `eldercare` (Desktop\Test_QR)                 | không trùng (4000, 5436, 3003) |

Tắt / bật (dữ liệu nằm trong volume, `stop`/`down` không mất dữ liệu; **không** dùng `down -v`):

```powershell
docker compose -p vtk-second-brain stop      # tắt project trùng cổng
npm run docker:start:everything               # bật LuxBerry (trong Smart-Cosmetics-Backend)
npm run docker:stop:everything                # tắt LuxBerry
docker compose -p vtk-second-brain start     # bật lại project kia
```

## 2. Biến môi trường

- `SCREAMING_SNAKE`, dạng `<DỊCH_VỤ>_<THỨ>`: `ORDER_DB_HOST`, `MEDIA_UPLOAD_MAX_BYTES`, `AI_BRIDGE_KAFKA_GROUP_ID`.
- Hậu tố đơn vị bắt buộc với thời gian và kích thước: `_MS`, `_SECONDS`, `_MINUTES`, `_HOURS`, `_DAYS`, `_BYTES`.
- `*_HOST` chỉ chứa tên máy; địa chỉ đầy đủ dùng `*_URL`.
- Tài khoản dùng `*_USERNAME` / `*_PASSWORD`.
- Cặp biến dùng chung giữa hai repo (bí mật JWT của chatbot) phải đổi cùng lúc ở cả hai `.env`.
- Chatbot (Python) giữ tên phẳng hiện có; biến mới thêm theo cùng quy tắc hậu tố đơn vị.

## 3. Kafka

- Topic: kebab `<thực thể>-<sự kiện quá khứ>`: `user-registered`, `order-paid`, `product-upserted`. Ngoại lệ giữ tên cũ: `appointment-notification` (booking phát từ outbox, mail nghe), vì khoá chống gửi trùng của mail gắn với tên này.
- Consumer group: tên dịch vụ kebab: `mail`, `catalog`, `ai-bridge`.
- Client id: `<dịch vụ>-<hostname>`.
- Mọi tên topic/group khai báo trong `libs/constants/src/lib/enum/kafka.enum.ts`; không viết chuỗi rời trong code.

## 4. TCP và gRPC (giữa các microservice)

- Pattern TCP: `<dịch vụ>.<đối tượng>.<hành động>`, chữ thường, snake trong từng đoạn (`catalog.product.get_list`). Khai báo trong `libs/constants/src/lib/enum/tcp/`.
- Token DI: `TCP_<DỊCH_VỤ>_SERVICE`, `GRPC_<DỊCH_VỤ>_SERVICE`.
- gRPC: service PascalCase, RPC lowerCamel (giữ như hiện tại).

## 5. PostgreSQL

- Database `<dịch vụ>_db`, vai trò bằng tên dịch vụ (`catalog`, `user_access`, `booking` cho `booking_db`).
- Thêm database cho dịch vụ mới khi volume PostgreSQL đã có dữ liệu: `npm run docker:db:ensure` (gọi lại `docker/postgres/init/01-databases.sh`, bỏ qua role / database đã có).
- Bảng số nhiều snake_case; cột snake_case (TypeORM `SnakeNamingStrategy`).

## 6. File và thư mục

| Repo                               | Quy tắc                                                                                                                |
| ---------------------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| Backend (NestJS)                   | kebab-case + loại file: `order.service.ts`, `create-post.dto.ts`, `process-id.decorator.ts`; thư mục kebab-case        |
| smart-cosmetics-frontend (Next.js) | Component `PascalCase.tsx`; service `camelCaseService.ts`; hook `useX.ts`; store `xStore.ts`; thư mục route chữ thường |
| Chatbot                            | Python snake_case (repo chỉ còn API ở thư mục gốc, không còn `frontend/`, `backend/`)                                  |

## 7. Script

- npm script dạng `<nhóm>:<hành động>[:<đích>]`, ngăn bằng dấu hai chấm: `docker:start:everything`, `docker:db:ensure`, `data:cleanup-test`, `dev:lite`.
- Script một lần trong `tools/dev/` viết kebab, mặc định chạy thử, ghi thật bằng `--apply`: `cleanup-test-data.mjs` (gọi qua `npm run data:cleanup-test`), `migrate-appointments.mjs` (chép lịch hẹn cũ của chatbot sang booking_db).
- Target Nx viết kebab: `seed-content`, `replay-dead`.

## 8. Tên hiển thị

- Thương hiệu: **LuxBerry** (đầy đủ: **LuxBerry Beauty**). Chữ in hoa chỉ làm bằng CSS (`uppercase`), không viết cứng "LUXBERRY".
- Tiêu đề tab trình duyệt: `<tên trang> | LuxBerry`.

## 9. Tên KHÔNG đổi (gắn dữ liệu hoặc hệ thống bên ngoài)

| Tên                                                                                                                     | Vì sao giữ                                                                      |
| ----------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------- |
| Realm Keycloak `smart-cosmetics`, client `cosmetics-bff`                                                                | Là issuer của token, lưu trong `keycloak_db`, nằm trong redirect URI của Google |
| Topic và consumer group Kafka hiện có (`ai-bridge.retry`, `ai-bridge.dead`, `ai-bridge-retry`, `ai-bridge-dead-replay`) | Đổi là mất offset hoặc sự kiện chưa phát lại                                    |
| Database/vai trò hiện có (`order_svc`, `smart_cosmetics`, `langgraph`, `app_rw`…)                                       | Script tạo DB chỉ chạy lần đầu; đổi cần migration tay                           |
| Khoá tệp trên R2 (`shop/<thư mục>/<tên>-<mã ngẫu nhiên>.<đuôi>`, `chatbot/skin-photos/...`)                             | Database lưu mã tệp; đổi thư mục là mất liên kết                                |
| Đường dẫn webhook SePay `/api/v1/webhooks/sepay`                                                                        | Đã đăng ký trên my.sepay.vn                                                     |
| Slug bài viết (tiếng Việt không dấu, kể cả bài chính sách `chinh-sach-doi-tra`)                                         | Link đã chia sẻ và SEO; chatbot đọc chính sách theo slug                        |
| Mã đơn `DH`, mã thanh toán `LB`, mã lịch hẹn `LH-` (lịch cũ chép từ chatbot giữ `LB-`)                                  | Nằm trong nội dung chuyển khoản và dữ liệu cũ                                   |

## 10. Đã đổi theo quy ước (28/11/2026)

- Project compose: `smart-cosmetics-chatbot` → `cosmetics-chatbot`; `smart-cosmetics-frontend` → `cosmetics-frontend`.
- Container chatbot: `smart-cosmetics-chatbot-<svc>-1` → `cosmetics-chatbot-<svc>`.
- Image: `smart-cosmetics-chatbot-api` → `cosmetics/chatbot-api:local`; `cosmetics/frontend:local`.
- Mạng: `smart-cosmetics-net` → `cosmetics-net`.
- Volume chatbot được **chép** sang `cosmetics-chatbot_{neo4j_data,postgres_data,hf_cache}`; volume cũ `smart-cosmetics-chatbot_*` vẫn giữ, xoá khi đã chạy ổn.
- File: `processId.decorator.ts` → `process-id.decorator.ts`, `userData.decorator.ts` → `user-data.decorator.ts`, `tcpLogging.interceptor.ts` → `tcp-logging.interceptor.ts`.
- npm script: `dev-lite` → `dev:lite`, `dev-local` → `dev:local`; thêm `docker:stop:provider`, `smoke:auth`, `smoke:e2e`.
- Tên hiển thị: "SMART COSMETICS" (trang `verify-otp`) và "Tin tức Luxberry" → LuxBerry.
- Tài liệu thiết kế: sửa cổng HTTP (3296–3298), cổng TCP (4401–4406); `sepay-simulate.mjs` mặc định gọi BFF cổng 3300.
- (29/11/2026) Route công khai của frontend sang tiếng Anh như API: `/tin-tuc-luxberry` → `/news`, `/review-my-pham` → `/reviews`, `/he-thong-cua-hang` → `/stores`, `/chinh-sach-doi-tra` → `/policies/returns`. Route cũ chuyển hướng vĩnh viễn (308, `next.config.mjs`), giữ slug và query, nên link đã chia sẻ vẫn mở được. Tham số `category` của API bài viết chỉ nhận `NEWS|REVIEW|POLICY` (không phân biệt hoa thường), bỏ alias tiếng Việt.

## 11. Còn lệch, chưa đổi (chờ chốt)

Đổi được, không mất dữ liệu, nhưng **phải sửa tay file `.env` ở mọi máy đang chạy** (máy bạn, server):

| Hiện tại                                        | Đề xuất                                             |
| ----------------------------------------------- | --------------------------------------------------- |
| `PORT` (cổng BFF)                               | `BFF_PORT`                                          |
| `MAIL_APP_PORT`                                 | `MAIL_HTTP_PORT`                                    |
| `MAIL_USER` / `MAIL_PASS`                       | `MAIL_USERNAME` / `MAIL_PASSWORD`                   |
| `KEYCLOAK_HOST` (chứa URL)                      | `KEYCLOAK_URL`                                      |
| `TCP_<SVC>_SERVICE_PORT` + `<SVC>_SERVICE_HOST` | thống nhất `<SVC>_TCP_HOST/PORT`, `<SVC>_GRPC_PORT` |
| `AI_BRIDGE_RETRY_GROUP_ID`                      | `AI_BRIDGE_RETRY_KAFKA_GROUP_ID`                    |
| `PAYMENT_*` và `SEPAY_*` cho cùng một việc      | gộp về `SEPAY_*`                                    |

Đổi được trong code, không ảnh hưởng dữ liệu, nhưng nhiều file (nên làm thành một đợt riêng):

| Hiện tại                                                                                       | Đề xuất                                                        |
| ---------------------------------------------------------------------------------------------- | -------------------------------------------------------------- |
| Pattern TCP của order dùng tiền tố `cart.`, `voucher.`, `checkout.`, `payment.`, `statistics.` | `order.cart.*`, `order.voucher.*`…                             |
| `user.*` (dịch vụ user-access), `pdf_generator.*`                                              | `user_access.*`, `pdf_generator` giữ hoặc đổi thư mục          |
| Phạm vi admin/staff viết 3 kiểu (`admin_product`, `admin.get_list`, `staff.*`)                 | một kiểu: đoạn riêng `<dịch vụ>.admin.<đối tượng>.<hành động>` |
| Frontend: `orderStatus.ts` nằm giữa các component PascalCase                                   | chuyển sang `lib/orderStatus.ts`                               |

Không đổi (xem mục 9): topic/group Kafka, tên database/vai trò, realm và client Keycloak, route công khai.
