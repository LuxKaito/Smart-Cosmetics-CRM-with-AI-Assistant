# Smart Cosmetics – Backend

Backend của cửa hàng mỹ phẩm LuxBerry: NestJS 11 microservices trong Nx monorepo. Thiết kế đầy đủ (kiến trúc, ERD, quy trình nghiệp vụ, SePay, chatbot) ở `docs/thiet-ke-he-thong/thiet-ke-he-thong-smart-cosmetics.pdf`.

## Thành phần

| Ứng dụng      | Việc                                                                            | HTTP | TCP  | gRPC |
| ------------- | ------------------------------------------------------------------------------- | ---- | ---- | ---- |
| bff           | Cổng REST duy nhất cho frontend, Swagger ở `/api/v1/docs`                       | 3300 | –    | –    |
| order         | Giỏ hàng, voucher, đặt hàng (saga), thanh toán SePay, đối soát, thống kê        | 3301 | 4401 | –    |
| catalog       | Sản phẩm, tồn kho (giữ/nhả/chốt), đánh giá, bài viết, banner                    | 3302 | 4402 | –    |
| user-access   | Người dùng, vai trò, quyền, địa chỉ, yêu thích                                  | 3303 | 4403 | 5101 |
| authorizer    | Đăng nhập qua Keycloak, xác minh token, token chatbot                           | 3304 | 4404 | 5100 |
| pdf-generator | Hoá đơn PDF (Chromium)                                                          | 3305 | 4405 | –    |
| media         | Lưu tệp trên Cloudflare R2 (bucket `luxberry`, thư mục `shop/`)                 | 3296 | 4406 | –    |
| mail          | Gửi email theo sự kiện Kafka                                                    | 3297 | –    | –    |
| ai-bridge     | Đồng bộ khách, đơn, sản phẩm sang database của chatbot                          | 3298 | –    | –    |
| booking       | Lịch hẹn tư vấn: giờ trống theo ghế, đặt / đổi / huỷ, thư qua outbox, nhắc lịch | 3299 | 4407 | –    |

Hạ tầng (`docker-compose.provider.yaml`): PostgreSQL 5434 (mỗi dịch vụ một database), Redis 6380, Keycloak 8180, Kafka 9092, Mailpit 8025 (hộp thư thử). Bảng cổng đầy đủ và lệnh tắt/bật khi trùng cổng với project khác: `docs/quy-uoc-dat-ten.md`, mục Cổng. Windows có thể giữ dải cổng 3307–3706 (`netsh int ipv4 show excludedportrange protocol=tcp`), nên cổng TCP nội bộ nằm ở 4401–4407.

Ba repository chạy chung mạng Docker `cosmetics-net`: backend (repo này), frontend (`Smart-Cosmetics-Frontend`, repo smart-cosmetics-frontend), chatbot (`smart-cosmetics-chatbot`).

Chatbot là một dịch vụ AI nằm sau BFF, không có giao diện và tài khoản riêng: khách chat bằng tài khoản cửa hàng (BFF xin token chatbot theo mã khách KH…), giao diện chat nằm trong frontend_v2. bff và ai-bridge nối với `api`, `postgres` của chatbot qua mạng riêng `cosmetics-chatbot-link` (tên `chatbot-api:8000`, `chatbot-postgres:5432`); không dùng chung `cosmetics-net` vì hai bên đều có dịch vụ tên `postgres` và `redis`. Trong `.env` của chatbot đặt `APP_ENV=production` (đóng các đường đăng nhập thử) và `BOOKING_NOTIFY_MODE=dry_run` khi phát triển: thư lịch hẹn của chatbot đi qua Gmail ra Internet thật, còn tài khoản mẫu mang email dạng gmail/yahoo.

## Chạy toàn bộ bằng Docker

```sh
cp .env.example .env            # lần đầu; điền mật khẩu, khoá (xem chú thích trong file)
npm ci
npm run docker:start:provider   # PostgreSQL, Redis, Keycloak, Kafka, Mailpit
npm run docker:db:ensure        # tạo database còn thiếu (vd. booking_db) khi volume PostgreSQL đã có từ trước
npm run docker:build:apps       # build image cho 10 ứng dụng
npm run docker:start:apps       # chạy 10 ứng dụng
```

Lần đầu (database trống), đợi các dịch vụ chạy xong (TypeORM tự tạo bảng) rồi nạp dữ liệu, cùng nguồn với chatbot (`SEED_DIR`):

```sh
npx nx run catalog:seed           # 2288 sản phẩm, mã SP000001…
npx nx run user-access:seed       # vai trò, quyền, admin, nhân viên, 400 khách KH0001…KH0400 (kèm tài khoản Keycloak)
npx nx run order:seed             # 1429 đơn lịch sử DH000001…DH001429
npx nx run catalog:seed-sales     # số đã bán tính từ đơn lịch sử
npx nx run catalog:seed-content   # bài viết, banner
```

Các lệnh nạp chạy lại nhiều lần không sinh trùng và không phát sự kiện Kafka (chatbot đã có sẵn các dòng này).

Frontend: trong `Smart-Cosmetics-Frontend` chạy `docker compose up -d --build`, mở http://localhost:3000. Chatbot: trong `smart-cosmetics-chatbot` chạy `docker compose up -d` (API ở `localhost:8000` để thử trên máy; giao diện thử nghiệm cũ `web` nằm trong profile `standalone`, mặc định không chạy).

Một lệnh cho cả cửa hàng (hạ tầng → tạo database còn thiếu → chatbot → 10 ứng dụng → frontend, chờ từng phần sẵn sàng): `npm run docker:start:everything` (thêm `-- --build` để build lại image backend và frontend từ code hiện tại), dừng: `npm run docker:stop:everything` (chỉ dừng, không xoá dữ liệu). Ba repo nằm cạnh nhau; để chỗ khác thì đặt `CHATBOT_DIR`, `FRONTEND_DIR`.

Lệnh hữu ích: `npm run docker:logs:apps`, `npm run docker:stop:apps`.

Thêm dịch vụ có database mới (booking_db) khi PostgreSQL đã có dữ liệu: `docker/postgres/init/01-databases.sh` chỉ tự chạy lúc tạo volume lần đầu, nên điền `BOOKING_DB_PASSWORD` (và `BOOKING_DB_*` khác nếu muốn đổi) vào `.env` rồi chạy `npm run docker:db:ensure`. Lệnh gọi lại chính script đó trong container `cosmetics-postgres` (role, database đã có thì bỏ qua), không xoá volume, không khởi động lại container. Thiếu `BOOKING_DB_PASSWORD` thì `docker compose -f docker-compose.provider.yaml …` báo lỗi ngay. Lệnh tay tương đương:

```sh
docker exec -e BOOKING_DB_NAME=booking_db -e BOOKING_DB_USERNAME=booking -e BOOKING_DB_PASSWORD=<mật khẩu>   cosmetics-postgres bash /docker-entrypoint-initdb.d/01-databases.sh
```

Mỗi container có giới hạn RAM (khối `deploy.resources.limits` trong hai file compose), đặt theo số đo khi chạy `tools/smoke/e2e.mjs`: dịch vụ Node 256 MB (bff, media 384 MB; pdf-generator 1 GB vì có Chromium), Keycloak 1 GB, Kafka 1 GB (heap 512 MB). Heap V8 đặt bằng `NODE_OPTIONS` trong compose, không đặt trong `.env`, để `nx serve` và các lệnh chạy trên máy không bị giới hạn theo. Xem container có bị tắt vì hết RAM không: `docker inspect -f '{{.Name}} {{.State.OOMKilled}} {{.RestartCount}}' $(docker ps -q)`.

## Phát triển trên máy

```sh
npm run docker:start:provider
npx nx serve bff                 # hoặc: npm run dev (mọi ứng dụng)
npx nx run-many -t build lint test --all
node --test tools/seed/*.test.js
```

## Đồng bộ dữ liệu sang chatbot

Cửa hàng là nguồn gốc của khách, sản phẩm, đơn; chatbot giữ bản sao do ai-bridge ghi qua Kafka. Chatbot là nguồn gốc của hội thoại, trí nhớ, phân tích da, lịch hẹn.

- Không mất sự kiện: ghi sang chatbot lỗi (chatbot tắt, mạng chập chờn) thì sự kiện vào topic `ai-bridge.retry` và được ghi lại sau 1, 5, 15, 60 phút; quá 24 giờ hoặc dữ liệu sai thì vào `ai-bridge.dead`. Sửa xong nguyên nhân thì phát lại: `npx nx run ai-bridge:replay-dead`.
- Sản phẩm admin thêm, sửa giá, đổi tồn kho: vài giây sau đồ thị và vector của chatbot được cập nhật theo (ai-bridge gọi `POST /api/v1/internal/kg/products` của chatbot bằng token dịch vụ `role: service`). Link sản phẩm bên chatbot là `${FRONTEND_URL}/products/SP…`.
- Chạy bù hằng đêm (giờ Việt Nam): đơn đổi trong 25 giờ lúc 02:15, khách đổi trong 25 giờ lúc 02:30, đối chiếu toàn bộ khách lúc 02:45.
- Lệnh tay: `npx nx run ai-bridge:replay-customers` (đối chiếu toàn bộ khách), `npx nx run ai-bridge:resync-products` (ghi lại toàn bộ sản phẩm và đẩy sang đồ thị). Mặc định chạy bên trong container `cosmetics-ai-bridge`; khi chạy bằng `nx serve` thêm `--configuration=local`.
- Email lịch hẹn (cũ, tới khi chatbot chuyển sang gọi booking): chatbot ghi `notification_outbox` cùng transaction với lịch hẹn (đặt / đổi / huỷ); ai-bridge đọc outbox mỗi 5 giây (`AI_BRIDGE_OUTBOX_INTERVAL_MS`), phát Kafka `appointment-notification`, dịch vụ `mail` gửi tới email tài khoản cửa hàng của khách. Chatbot không tự gửi email.
- Email lịch hẹn của dịch vụ `booking`: booking ghi `notification_outbox` trong booking_db cùng transaction với đặt / đổi / huỷ / nhắc và tự phát `appointment-notification` mỗi 5 giây (`BOOKING_OUTBOX_INTERVAL_MS`); mail chống gửi trùng theo khoá `appointment-notification:booking:<outboxId>` (outbox cũ của chatbot: `appointment-notification:<outboxId>`). Nhắc lịch: cron 15 phút (giờ Việt Nam), lịch bắt đầu trong 24 giờ tới và đã đặt / đổi giờ trước giờ hẹn hơn 24 giờ.
- Khi deploy: nếu đặt `CHATBOT_JWT_ISSUER` / `CHATBOT_JWT_AUDIENCE` ở cửa hàng thì phải đặt cùng giá trị `JWT_ISSUER` / `JWT_AUDIENCE` trong `.env` của chatbot, nếu không mọi token bị từ chối.

## Cài đặt cửa hàng

Thông tin cửa hàng (tên, địa chỉ, hotline, email, giờ mở cửa, link bản đồ), phí giao hàng, ngưỡng miễn phí giao, thời gian giữ đơn chờ chuyển khoản và giờ nhận lịch tư vấn do admin sửa ở **/admin/settings** (quyền `settings.manage`). Nguồn duy nhất là bảng `shop_settings` của catalog; các bên đọc:

| Bên đọc                            | Cách đọc                       | Cache                                 | Khi chưa đọc được                                                              |
| ---------------------------------- | ------------------------------ | ------------------------------------- | ------------------------------------------------------------------------------ |
| frontend                           | `GET /api/v1/shop` (công khai) | 60 giây (HTTP) + 5 phút (React Query) | ẩn dòng thông tin, không hiện số cũ                                            |
| order (phí ship, giữ đơn, hoá đơn) | TCP `catalog.settings.get`     | 60 giây                               | checkout báo `SETTINGS_UNAVAILABLE` (503)                                      |
| mail (người gửi, chân thư)         | TCP `catalog.settings.get`     | 60 giây                               | chỉ in tên người gửi                                                           |
| booking (giờ nhận lịch, dịch vụ)   | TCP `catalog.settings.get`     | 60 giây                               | đặt / đổi / huỷ, giờ trống báo `SETTINGS_UNAVAILABLE` (503); xem lịch vẫn được |
| chatbot (trả lời, nhận lịch)       | `GET {SHOP_API_URL}/shop`      | 5 phút                                | từ chối đặt lịch, báo chưa có thông tin                                        |

Giá trị khởi tạo (lần đầu catalog chạy) chỉ nằm ở `apps/catalog/src/app/modules/settings/utils/settings-defaults.ts`. Khoá bí mật (SMTP, R2, JWT, SePay, Google) không có trên trang Cài đặt: vẫn ở `.env`.

## Email

Mọi email của LuxBerry (xác thực tài khoản, đơn hàng, lịch hẹn tư vấn) do dịch vụ `mail` gửi: Kafka → mẫu EJS (`apps/mail/src/assets/templates`) → nodemailer. Người gửi `"<tên cửa hàng>" <MAIL_SENDER_EMAIL>`, Reply-To là email cửa hàng trong Cài đặt. `MAIL_HOST` để trống thì thư vào Mailpit (http://localhost:8025); gửi thật qua Gmail: `MAIL_HOST=smtp.gmail.com`, `MAIL_PORT=587`, `MAIL_USER` = `MAIL_SENDER_EMAIL`, `MAIL_PASS` = app password.

## Dọn dữ liệu thử

`npm run data:cleanup-test` (chạy thử, chỉ in số lượng) rồi `npm run data:cleanup-test -- --apply`: xoá tài khoản thử (`@example.test`, mã > KH0400, chỉ role CUSTOMER) và mọi dấu vết của chúng ở cửa hàng, chatbot, R2; trả lại tồn kho của đơn thử. Không đụng khách mẫu KH0001–KH0400, tài khoản ADMIN/STAFF.

## Thử nhanh

- `node tools/smoke/e2e.mjs`: thử toàn bộ hệ thống qua BFF (đăng ký → email → giỏ → COD và SePay → nhân viên xử lý → đánh giá → quản trị → chatbot: đúng tài khoản, link sản phẩm của cửa hàng, trí nhớ, lịch hẹn, không có đăng nhập thử → đồng bộ sang chatbot). Để lại một khách và hai đơn thử ở cả hai phía. Thêm `E2E_PRINT_CREDENTIALS=1` để in email và mật khẩu (ngẫu nhiên, dùng một lần) của khách thử, dùng tiếp trên trình duyệt.
- `node tools/smoke/auth.mjs`, `node tools/smoke/products.mjs`: thử riêng xác thực và sản phẩm.
- `node tools/dev/sepay-simulate.mjs <mã đơn> --url http://localhost:3300/api/v1/webhooks/sepay`: giả lập SePay báo tiền về (ký HMAC bằng `SEPAY_WEBHOOK_KEY`).
- `node tools/dev/tcp-call.mjs <cổng TCP> <pattern> '<json>'`: gọi thẳng một `@MessagePattern`.

## SePay thật

Nội dung chuyển khoản là **mã thanh toán** `LB` (LuxBerry) + đúng 6 chữ số của mã đơn: đơn `DH001432` có mã thanh toán `LB001432`. Mã đơn giữ tiền tố `DH` vì đã đồng bộ với dữ liệu chatbot. Tài khoản nhận tiền khai ở `PAYMENT_BANK_CODE`, `PAYMENT_ACCOUNT_NUMBER`, `PAYMENT_ACCOUNT_NAME`.

1. **Địa chỉ công khai cho BFF.** Chưa deploy thì dùng tunnel: `npm run docker:tunnel`, rồi `npm run docker:tunnel:url` để lấy URL webhook (`https://….trycloudflare.com/api/v1/webhooks/sepay`). Địa chỉ đổi mỗi lần tunnel khởi động lại. Không dùng chung domain ngrok với dự án khác: một domain chỉ chuyển tới được một cổng. Tắt: `npm run docker:tunnel:stop`.
2. **my.sepay.vn → Cấu hình Công ty → Cấu hình chung:** Nhận diện mã thanh toán **Bật**; trong Cấu trúc mã thanh toán bấm **Thêm mẫu mã mới**: Tiền tố `LB`, Từ **6** ký tự, Đến **6** ký tự, Là **Số nguyên**, bật **Đang hoạt động**; dòng "Ví dụ" phải hiện `LB` kèm 6 chữ số. Các mẫu khác (`DH` mặc định, `CNMN` của dự án khác) để nguyên.
3. **Webhook:**
   - Cơ bản: URL ở bước 1, Loại giao dịch **Tiền vào**, định dạng JSON, bật **Kích hoạt webhook** khi tunnel đang chạy.
   - Tài khoản: chọn tài khoản nhận tiền, bật **Dùng để xác thực thanh toán**, bật **Chỉ gửi khi có mã thanh toán**, lọc theo mã `LB`.
   - Bảo mật: **HMAC-SHA256**, Secret Key = giá trị `SEPAY_WEBHOOK_KEY` trong `.env` (hoặc để SePay sinh rồi chép vào `.env` và chạy `docker compose -f docker-compose.local.yaml up -d bff`).
