# Smart Cosmetics – Backend

Backend của cửa hàng mỹ phẩm LuxBerry: NestJS 11 microservices trong Nx monorepo. Thiết kế đầy đủ (kiến trúc, ERD, quy trình nghiệp vụ, SePay, chatbot) ở `docs/thiet-ke-he-thong/thiet-ke-he-thong-smart-cosmetics.pdf`.

## Thành phần

| Ứng dụng      | Việc                                                                            | HTTP | TCP  | gRPC |
| ------------- | ------------------------------------------------------------------------------- | ---- | ---- | ---- |
| bff           | Cổng REST duy nhất cho frontend, Swagger ở `/api/v1/docs`                       | 3300 | –    | –    |
| order         | Giỏ hàng, voucher, đặt hàng (saga), thanh toán SePay, đối soát, thống kê        | 3301 | 4401 | –    |
| catalog       | Sản phẩm, tồn kho (giữ/nhả/chốt), đánh giá, bài viết, banner, Cài đặt cửa hàng  | 3302 | 4402 | –    |
| user-access   | Người dùng, vai trò, quyền, địa chỉ, yêu thích                                  | 3303 | 4403 | 5101 |
| authorizer    | Đăng nhập qua Keycloak, xác minh token, token chatbot                           | 3304 | 4404 | 5100 |
| pdf-generator | Hoá đơn PDF (Chromium)                                                          | 3305 | 4405 | –    |
| media         | Lưu tệp trên Cloudflare R2 (bucket `luxberry`, thư mục `shop/`)                 | 3296 | 4406 | –    |
| mail          | Gửi email theo sự kiện Kafka                                                    | 3297 | –    | –    |
| ai-bridge     | Đồng bộ khách, đơn, sản phẩm sang database của chatbot                          | 3298 | –    | –    |
| booking       | Lịch hẹn tư vấn: giờ trống theo ghế, đặt / đổi / huỷ, thư qua outbox, nhắc lịch | 3299 | 4407 | –    |

Hạ tầng (`docker-compose.provider.yaml`): PostgreSQL 5434 (mỗi dịch vụ một database), Redis 6380, Keycloak 8180, Kafka 9092, Mailpit 8025 (hộp thư thử). Bảng cổng đầy đủ và lệnh tắt/bật khi trùng cổng với project khác: `docs/quy-uoc-dat-ten.md`, mục Cổng. Windows có thể giữ dải cổng 3307–3706 (`netsh int ipv4 show excludedportrange protocol=tcp`), nên cổng TCP nội bộ nằm ở 4401–4407.

Ba repository chạy chung mạng Docker `cosmetics-net`: backend (repo này), frontend (`Smart-Cosmetics-Frontend`, repo smart-cosmetics-frontend), chatbot (`smart-cosmetics-chatbot`).

Chatbot là một dịch vụ AI nằm sau BFF, không có giao diện và tài khoản riêng: khách chat bằng tài khoản cửa hàng (BFF xin token chatbot theo mã khách KH…), giao diện chat nằm trong frontend (`Smart-Cosmetics-Frontend`). bff và ai-bridge nối với `api`, `postgres` của chatbot qua mạng riêng `cosmetics-chatbot-link` (tên `chatbot-api:8000`, `chatbot-postgres:5432`); không dùng chung `cosmetics-net` vì hai bên đều có dịch vụ tên `postgres` và `redis`. Trong `.env` của chatbot đặt `APP_ENV=production` (đóng các đường đăng nhập thử). Chatbot không giữ lịch hẹn và không gửi email: khi khách đặt / đổi / huỷ lịch trong chat, chatbot gọi BFF `/api/v1/internal/booking/*` bằng chính token khách (biến `SHOP_API_URL` của chatbot trỏ tới BFF), và đọc thông tin cửa hàng ở `GET {SHOP_API_URL}/shop`.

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
npx nx run order:seed             # 1429 đơn lịch sử DH000001…DH001429 (phương thức, trạng thái giữ như dữ liệu chatbot)
npx nx run order:seed-order-history-normalize -- --apply # một lần: đơn mẫu chỉ còn COD (60%) / SePay (40%), "Đã trả hàng" thành huỷ khi giao, đủ thanh toán, lịch sử trạng thái, chuyển khoản SePay (bỏ --apply để xem trước); xong npx nx run ai-bridge:resync-orders
npx nx run catalog:seed-sales     # số đã bán (trước khi lên web + đơn) và điểm đánh giá
npx nx run catalog:seed-content   # bài viết, banner
npx nx run catalog:seed-content-images # chuyển ảnh banner, ảnh bìa bài viết (tệp ở tools/seed/data/content-images) lên kho ảnh (R2) qua API quản trị
npx nx run catalog:seed-ui-images # ảnh trang trí giao diện (linh vật; tools/seed/data/ui-images) lên kho ảnh, ghi bảng tra src/lib/media/uiImages.json vào frontend (--dry-run, --force)
npx nx run catalog:seed-flash-sale # đợt flash sale mẫu FS-DEMO: 12 sản phẩm, từ đầu giờ hiện tại tới +3 ngày (cần catalog đã chạy một lần để có bảng)
npx nx run catalog:seed-slugs         # slug ngắn cho sản phẩm và danh mục (/products/{tên}, /collections/{danh-mục}); chạy một lần
npx nx run catalog:seed-featured-categories # 8 ô "Danh mục nổi bật": tải icon lên kho ảnh rồi lưu vào Cài đặt (cần BFF, media đang chạy)
npx nx run catalog:seed-home-banners # ảnh "LuxBerry có gì HOT?" (7 thẻ thương hiệu) và "Top bán chạy" (mỗi tab một ảnh, kèm ảnh điện thoại) thành banner quản trị qua API; ảnh đã có trên kho ảnh, chạy lại bỏ qua thẻ / tab đã có (-- --dry-run, -- --url <BFF>)
npx nx run catalog:seed-description-html # mô tả đầy đủ dạng HTML (chữ xen ảnh, ảnh giữ link cdn hstatic.net) từ trang nguồn vào cột description_html; cache JSON ở tools/seed/.cache (--dry-run, --only=SP…, --limit=N, --refresh)
npx nx run order:seed-order-image-backfill # một lần: bù ảnh cho dòng đơn cũ chưa có ảnh (ảnh của biến thể đã mua, không có thì ảnh đại diện); dòng đã có ảnh giữ nguyên; --dry-run in số dòng sẽ đổi. Trên máy chủ: xem đầu file tools/seed/order-image-backfill.js
npx nx run catalog:seed-rebrand   # một lần cho database đã nạp trước đây: đổi "Lam Thảo Cosmetics" thành "LuxBerry Beauty" và bỏ hotline, địa chỉ chi nhánh, lời mời fanpage của cửa hàng nguồn trong chữ của sản phẩm (--dry-run); catalog:seed đã tự làm khi nạp. Mã đã đổi gộp vào tools/seed/.cache/rebranded-codes.txt, đồng bộ sang chatbot: docker exec -e AI_BRIDGE_ONLY_CODES="$(cat tools/seed/.cache/rebranded-codes.txt)" cosmetics-ai-bridge node main.js resync-products
npx nx run catalog:seed-variants-backfill # một lần sau khi catalog, order bản bán theo biến thể đã khởi động: dòng flash sale, bản ghi giữ hàng, dòng giỏ cũ gắn biến thể mặc định; sản phẩm lệch tồn kho đưa tổng biến thể về đúng tồn kho sản phẩm (--dry-run)
npx nx run catalog:seed-variants-sellable # một lần, TRƯỚC khi khởi động lại catalog: cột is_sellable + đánh dấu "không bán" (hàng tặng, tester, mã chưa giá, giá < 1.000đ; chỉ chạy một lần), gộp biến thể trùng tên, tạo chỉ mục UQ_product_variants_product_title, giá sản phẩm = biến thể bán được đầu tiên (--dry-run; --prices-only chỉ tính lại giá, chạy lại bao nhiêu lần cũng được); xong thì npx nx run ai-bridge:resync-products
npx nx run catalog:seed-variant-labels # nhãn phân loại của sản phẩm (products.variant_label: "Dung tích", "Màu sắc", "Mùi hương"…) suy từ JSON nguồn trong tools/seed/.cache và tên biến thể; chỉ điền sản phẩm còn trống, chạy lại không đổi gì (--dry-run in số theo nhãn kèm ví dụ, --force tính lại cả nhãn quản trị đã chọn)
```

Các lệnh nạp chạy lại nhiều lần không sinh trùng và không phát sự kiện Kafka (chatbot đã có sẵn các dòng này).

Frontend: trong `Smart-Cosmetics-Frontend` chạy `docker compose up -d --build`, mở http://localhost:3000. Chatbot: trong `smart-cosmetics-chatbot` chạy `docker compose up -d` (API ở `localhost:8000` để thử trên máy; chatbot không có giao diện riêng).

Một lệnh cho cả cửa hàng (hạ tầng → tạo database còn thiếu → chatbot → 10 ứng dụng → frontend, chờ từng phần sẵn sàng): `npm run docker:start:everything` (thêm `-- --build` để build lại image backend và frontend từ code hiện tại), dừng: `npm run docker:stop:everything` (chỉ dừng, không xoá dữ liệu). Ba repo nằm cạnh nhau; để chỗ khác thì đặt `CHATBOT_DIR`, `FRONTEND_DIR`.

Lệnh hữu ích: `npm run docker:logs:apps`, `npm run docker:stop:apps`.

Sao lưu / chuyển dữ liệu sang máy khác: `npm run db:backup` (PostgreSQL backend + chatbot, knowledge graph Neo4j, kèm manifest sha256 và hướng dẫn nạp, ra `../_sao-luu/<ngày giờ>-database`); máy nhận chạy `npm run db:restore -- "<thư mục>"`. Đổi mật khẩu database theo .env: `npm run docker:db:passwords` (`-- --same` để đặt một mật khẩu chung).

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

Cửa hàng là nguồn gốc của khách, sản phẩm, đơn; chatbot giữ bản sao do ai-bridge ghi qua Kafka. Chatbot là nguồn gốc của hội thoại, trí nhớ, phân tích da. Lịch hẹn tư vấn nằm ở dịch vụ `booking` của cửa hàng (không đồng bộ sang chatbot; chatbot đọc / ghi qua BFF).

- Không mất sự kiện: ghi sang chatbot lỗi (chatbot tắt, mạng chập chờn) thì sự kiện vào topic `ai-bridge.retry` và được ghi lại sau 1, 5, 15, 60 phút; quá 24 giờ hoặc dữ liệu sai thì vào `ai-bridge.dead`. Sửa xong nguyên nhân thì phát lại: `npx nx run ai-bridge:replay-dead`.
- Sản phẩm admin thêm, sửa giá, đổi tồn kho: vài giây sau đồ thị và vector của chatbot được cập nhật theo (ai-bridge gọi `POST /api/v1/internal/kg/products` của chatbot bằng token dịch vụ `role: service`). Link sản phẩm bên chatbot là `${FRONTEND_URL}/products/{slug}`.
- Chạy bù hằng đêm (giờ Việt Nam): đơn đổi trong 25 giờ lúc 02:15, khách đổi trong 25 giờ lúc 02:30, đối chiếu toàn bộ khách lúc 02:45.
- Lệnh tay: `npx nx run ai-bridge:replay-customers` (đối chiếu toàn bộ khách), `npx nx run ai-bridge:resync-products` (ghi lại toàn bộ sản phẩm và đẩy sang đồ thị), `npx nx run ai-bridge:resync-orders` (ghi đè bản sao đơn hàng của chatbot theo order_db: ngày, trạng thái, tiền, cách thanh toán, dòng hàng, tổng chi và hạng của khách; dùng sau khi sửa lịch sử đơn hàng loạt). Mặc định chạy bên trong container `cosmetics-ai-bridge`; khi chạy bằng `nx serve` thêm `--configuration=local`.
- Khi deploy: nếu đặt `CHATBOT_JWT_ISSUER` / `CHATBOT_JWT_AUDIENCE` ở cửa hàng thì phải đặt cùng giá trị `JWT_ISSUER` / `JWT_AUDIENCE` trong `.env` của chatbot, nếu không mọi token bị từ chối.

## Lịch hẹn tư vấn (dịch vụ `booking`)

`booking` (TCP 4407, database `booking_db`) giữ mọi lịch hẹn tư vấn tại cửa hàng, dù khách đặt ở web hay trong chat:

- **Xếp chỗ theo ghế**: số ghế = số phòng tư vấn trong Cài đặt (`booking.rooms`; `booking.consultants` luôn bằng số phòng). Một lịch giữ một ghế suốt thời lượng của dịch vụ; khung giờ còn trống khi còn ít nhất một ghế rảnh suốt khoảng đó. Mọi lệnh ghi lịch của cùng một ngày chạy lần lượt dưới khoá `pg_advisory_xact_lock` của ngày đó, nên hai khách không giành được cùng một ghế.
- **Quy tắc** (giờ nhận lịch, độ dài khung, đặt trước tối thiểu, đặt xa tối đa, số lịch đang chờ của một khách, danh sách dịch vụ) đọc từ Cài đặt. Mã lịch `LH-YYYYMMDD-NNN`; lịch cũ chép từ chatbot giữ mã `LB-…`.
- **Đường vào** (đều qua BFF): khách đặt ở `/appointments/new` và xem, đổi, huỷ ở `/account/appointments` (REST `/api/v1/appointments/*`); nhân viên xem theo ngày và chốt "Đã đến" / "Không đến" ở `/admin/appointments` (quyền `appointment.manage`); chatbot gọi `/api/v1/internal/booking/*` bằng token khách (guard xác minh token, mã khách chỉ lấy từ token).
- **Thư**: đặt / đổi / huỷ / nhắc ghi một dòng `notification_outbox` trong CÙNG transaction với lịch hẹn; relay của booking phát Kafka `appointment-notification` mỗi 5 giây (`BOOKING_OUTBOX_INTERVAL_MS`), chờ broker xác nhận rồi mới đánh `published`; `mail` gửi thư và chống gửi trùng theo khoá `appointment-notification:booking:<outboxId>`. Nhắc lịch: cron 15 phút (giờ Việt Nam) cho lịch bắt đầu trong 24 giờ tới và đặt / đổi giờ trước giờ hẹn hơn 24 giờ. Khách không có email thì không có thư.
- **Chép lịch cũ của chatbot** (một lần, trước migration 0014 của chatbot bỏ bảng `appointments`): `node tools/dev/migrate-appointments.mjs` (chạy thử, ROLLBACK) rồi thêm `--apply`. Mã đã có trong booking_db thì bỏ qua, chạy lại không sinh trùng; script không gửi thư.

## Cài đặt cửa hàng

Thông tin cửa hàng (tên, địa chỉ, hotline, email, giờ mở cửa, link bản đồ), 5 ô cam kết ở chân trang, mạng xã hội, dòng chữ chạy đầu trang, phí giao nội thành / tỉnh, ngưỡng miễn phí giao, số ngày giao dự kiến, các tỉnh tính là nội thành, bật / tắt COD và SePay, thời gian giữ đơn chờ chuyển khoản, giờ nhận lịch và dịch vụ tư vấn, hạng thành viên, ngưỡng tồn kho thấp / bán chạy do admin sửa ở **/admin/settings** (quyền `settings.manage`; BFF `GET` / `PUT /api/v1/admin/settings`). Nguồn duy nhất là bảng `shop_settings` của catalog (một dòng `id = 1`); frontend không còn số liệu viết cứng (trang chủ, menu, chính sách đổi trả cũng lấy từ API; chính sách đổi trả là bài viết loại `POLICY`). Các bên đọc:

| Bên đọc                            | Cách đọc                       | Cache                                 | Khi chưa đọc được                                                              |
| ---------------------------------- | ------------------------------ | ------------------------------------- | ------------------------------------------------------------------------------ |
| frontend                           | `GET /api/v1/shop` (công khai) | 60 giây (HTTP) + 5 phút (React Query) | ẩn dòng thông tin, không hiện số cũ                                            |
| order (phí ship, giữ đơn, hoá đơn) | TCP `catalog.settings.get`     | 60 giây                               | checkout báo `SETTINGS_UNAVAILABLE` (503)                                      |
| mail (người gửi, chân thư)         | TCP `catalog.settings.get`     | 60 giây                               | chỉ in tên người gửi                                                           |
| booking (giờ nhận lịch, dịch vụ)   | TCP `catalog.settings.get`     | 60 giây                               | đặt / đổi / huỷ, giờ trống báo `SETTINGS_UNAVAILABLE` (503); xem lịch vẫn được |
| chatbot (trả lời, nhận lịch)       | `GET {SHOP_API_URL}/shop`      | 5 phút                                | từ chối đặt lịch, báo chưa có thông tin                                        |

Giá trị khởi tạo (lần đầu catalog chạy) chỉ nằm ở `apps/catalog/src/app/modules/settings/utils/settings-defaults.ts`. Khoá bí mật (SMTP, R2, JWT, SePay, Google) không có trên trang Cài đặt: vẫn ở `.env`.

## Email

Mọi email của LuxBerry (xác thực tài khoản, đặt lại mật khẩu, đơn hàng, lịch hẹn tư vấn) do dịch vụ `mail` gửi: Kafka → mẫu EJS (`apps/mail/src/assets/templates`) → nodemailer. Người gửi `"<tên cửa hàng>" <MAIL_SENDER_EMAIL>` (`luxberry.shop168@gmail.com`), Reply-To là email cửa hàng trong Cài đặt. `MAIL_HOST` để trống thì thư vào Mailpit (http://localhost:8025); gửi thật qua Gmail: `MAIL_HOST=smtp.gmail.com`, `MAIL_PORT=587`, `MAIL_USER` = `MAIL_SENDER_EMAIL`, `MAIL_PASS` = app password.

## Quên mật khẩu

Trang `/forgot-password` → BFF `POST /api/v1/auth/forgot-password {email}` → user-access (TCP `user.forgot_password`) → Kafka `password-reset-requested {email, name, resetUrl, expiresAt}` → `mail` gửi thư mẫu `reset-password` (nút "Đặt lại mật khẩu", hạn 30 phút, chống gửi trùng theo băm `email|resetUrl`). Trang `/reset-password?token=…` → `POST /api/v1/auth/reset-password {token, newPassword}` → user-access → authorizer (TCP `keycloak.reset_password`).

- **Không lộ email**: `forgot-password` luôn trả 200 "Nếu email có tài khoản, chúng tôi đã gửi link đặt lại mật khẩu", kể cả email không có tài khoản, tài khoản bị khoá, vượt giới hạn hay dịch vụ phía sau lỗi (BFF không chờ user-access trả lời).
- **Giới hạn** (vượt thì chỉ ghi log, vẫn trả câu chung): mỗi email tối đa 3 thư / giờ và cách nhau ít nhất 60 giây (user-access đếm trên bảng `password_reset_tokens`, khoá dòng người dùng khi đếm; `PASSWORD_RESET_MAX_PER_HOUR`, `PASSWORD_RESET_COOLDOWN_SECONDS`); mỗi IP 10 yêu cầu / 15 phút (BFF, kho đếm Redis của throttler; `FORGOT_PASSWORD_IP_LIMIT`, `FORGOT_PASSWORD_IP_TTL_SECONDS`; `THROTTLE_DISABLED=true` tắt). `reset-password` dùng mức `@LoginThrottle()`.
- **Mã**: 32 byte ngẫu nhiên (base64url) chỉ nằm trong link; bảng `password_reset_tokens` của user-access (FK `user_id` xoá dây chuyền) chỉ giữ băm SHA-256, hạn 30 phút (`PASSWORD_RESET_TTL_MINUTES`); mã mới làm mã cũ còn hiệu lực mất hiệu lực. Bảng do TypeORM `synchronize` tạo (môi trường thật tắt synchronize thì phải tạo tay).
- **Đặt lại**: mã sai, hết hạn, đã dùng, hoặc tài khoản đã bị khoá → 400 `RESET_TOKEN_INVALID`. Trong một transaction giữ khoá dòng mã: authorizer đặt mật khẩu bằng Admin API (`PUT …/users/{id}/reset-password`, `temporary: false`), đăng xuất mọi phiên (`POST …/users/{id}/logout`) và thu hồi luôn access token đang lưu hành (như đổi mật khẩu), rồi mới đánh dấu mã đã dùng và đặt `email_verified = true` (cờ ở Keycloak đặt theo kiểu cố gắng, lỗi chỉ ghi log). Keycloak lỗi thì transaction rollback, mã vẫn dùng lại được; mọi bước gọi lặp lại được.
- Tài khoản đăng nhập Google cũng đặt được mật khẩu (Keycloak giữ người dùng Google như người dùng thường của realm, chỉ chưa có mật khẩu); sau đó đăng nhập được cả bằng Google lẫn email + mật khẩu.

## Dọn dữ liệu thử

`npm run data:cleanup-test` (chạy thử, in mã khách và số dòng) rồi `npm run data:cleanup-test -- --apply`: xoá tài khoản thử (`@example.test`, mã > KH0400, chỉ role CUSTOMER) và mọi dấu vết của chúng ở cửa hàng, chatbot, R2; trả lại tồn kho của đơn thử. Không đụng khách mẫu KH0001–KH0400, tài khoản ADMIN/STAFF.

- Đúng một tài khoản (kể cả email thật, vd. khách demo): `npm run data:cleanup-test -- --email <địa chỉ>` (chạy thử) rồi thêm `--confirm` để xoá; vẫn từ chối (mã thoát 2) ADMIN/STAFF và khách mẫu.
- Xoá thật xong thì tính lại giá sản phẩm (trả hàng về kho có thể đổi biến thể làm nguồn giá) và đồng bộ sang chatbot: `node tools/seed/variants-sellable.js --prices-only` rồi `npx nx run ai-bridge:resync-products`.
- Trên máy chủ: `bash tools/deploy/cleanup-prod.sh` với cùng tham số (tự mở đường hầm SSH và tự chạy hai bước trên), xem `docs/deploy-production.md`.

## Công cụ và dữ liệu demo

- Kafka UI (chỉ đọc) + RedisInsight (khai sẵn Redis backend và chatbot): `bash tools/deploy/demo-tools.sh start --local` → http://localhost:8080, http://localhost:5540; xong thì `stop --local`. Bản trên máy chủ: bỏ `--local`, xem qua `tools/deploy/tunnel.sh`.
- Khách demo đầy đủ dữ liệu (địa chỉ, yêu thích, voucher, 4 đơn ở các trạng thái, đánh giá, lịch tư vấn, chatbot) tạo qua API thật: `node tools/demo/seed-demo-customer.mjs prepare | register | fill`, xem `tools/demo/README.md`.
- Số liệu demo (chạy thử trước, `--apply` mới ghi): `tools/seed/order-dates-shift.js` (dời đơn mẫu tới sát hiện tại, chạy trước mỗi buổi demo), `tools/demo/demo-order-history.js --email <địa chỉ>` (11 đơn lịch sử 3 tháng cho khách demo), `tools/seed/stock-restock.js` (tồn kho như cửa hàng đang bán), `tools/seed/order-history-normalize.js` (đơn mẫu chỉ COD / SePay); ngưỡng "Bán chạy" trong Cài đặt đặt 3.000. Trên máy chủ: `bash tools/deploy/demo-data.sh shift-dates | history --email <địa chỉ> | restock | normalize [--apply]` (hoặc `tools\deploy\lux demo-data …`), rồi `resync-orders` của ai-bridge; xem `docs/deploy-production.md`, mục "Khách demo".

## Thử nhanh

- `node tools/smoke/e2e.mjs`: thử toàn bộ hệ thống qua BFF (đăng ký → email → giỏ → COD và SePay → nhân viên xử lý → đánh giá → quản trị → chatbot: đúng tài khoản, link sản phẩm của cửa hàng, trí nhớ, lịch hẹn, không có đăng nhập thử → đồng bộ sang chatbot → quên mật khẩu của chính khách thử: thư → đặt lại → đăng nhập bằng mật khẩu mới, mật khẩu cũ và link đã dùng bị từ chối). Để lại một khách và hai đơn thử ở cả hai phía. Thêm `E2E_PRINT_CREDENTIALS=1` để in email và mật khẩu (ngẫu nhiên, dùng một lần) của khách thử, dùng tiếp trên trình duyệt.
- `node tools/smoke/auth.mjs`, `node tools/smoke/products.mjs`: thử riêng xác thực và sản phẩm.
- `node tools/dev/sepay-simulate.mjs <mã đơn> --url http://localhost:3300/api/v1/webhooks/sepay`: giả lập SePay báo tiền về (ký HMAC bằng `SEPAY_WEBHOOK_KEY`).
- `node tools/dev/tcp-call.mjs <cổng TCP> <pattern> '<json>'`: gọi thẳng một `@MessagePattern`.

## SePay thật

Nội dung chuyển khoản là **mã thanh toán** `LB` (LuxBerry) + đúng 6 chữ số của mã đơn: đơn `DH001432` có mã thanh toán `LB001432`. Mã đơn giữ tiền tố `DH` vì đã đồng bộ với dữ liệu chatbot. Tài khoản nhận tiền khai ở `PAYMENT_BANK_CODE`, `PAYMENT_ACCOUNT_NUMBER`, `PAYMENT_ACCOUNT_NAME`.

Bốn mã dễ nhầm: **mã đơn** `DH…`, **mã thanh toán** `LB…` (nội dung chuyển khoản), **mã giao dịch SePay** (`bank_transfers.sepay_id`, chống ghi trùng khi SePay gửi lại) và **mã tham chiếu ngân hàng** (`reference_code`). Trang QR của khách (`/checkout/payment?orderId=<mã đơn>`) đếm ngược tới hạn giữ đơn (Cài đặt) và có nút **Huỷ thanh toán** (huỷ đơn chưa nhận đồng nào bằng saga huỷ đơn có sẵn); không có nút "Tôi đã chuyển khoản": đơn tự chuyển sang chờ xác nhận khi SePay báo tiền về. Quy trình đơn và saga hoàn tác không đổi.

Đối soát ở `/admin/payments` (quyền `payment.reconcile`, BFF `GET /api/v1/admin/payments/unmatched?status=`): tab **Cần xử lý** (khoản chưa khớp, khoản thừa chưa hoàn), **Chờ khách chuyển nốt** (khoản chuyển thiếu của đơn còn chờ), **Đã khớp**, **Đã bỏ qua**, **Tất cả**. Chỉ khoản chưa khớp có thao tác: gắn vào đơn (nhận `DH…` hoặc `LB…`), đã hoàn tiền, bỏ qua. Tiền thừa, hoặc phần đã nhận của đơn bị huỷ, được hoàn tay: chuyển trả ở ngân hàng rồi bấm **Đã hoàn tiền** ở chi tiết đơn của nhân viên, ghi mã tham chiếu (`PATCH /api/v1/staff/orders/:id/mark-refunded`).

1. **Địa chỉ công khai cho BFF.** Bản chạy thật: `https://luxberry.id.vn/api/v1/webhooks/sepay` (`docs/deploy-production.md`). Thử trên máy local thì dùng tunnel: `npm run docker:tunnel`, rồi `npm run docker:tunnel:url` để lấy URL webhook (`https://….trycloudflare.com/api/v1/webhooks/sepay`). Địa chỉ đổi mỗi lần tunnel khởi động lại. Không dùng chung domain ngrok với dự án khác: một domain chỉ chuyển tới được một cổng. Tắt: `npm run docker:tunnel:stop`.
2. **my.sepay.vn → Cấu hình Công ty → Cấu hình chung:** Nhận diện mã thanh toán **Bật**; trong Cấu trúc mã thanh toán bấm **Thêm mẫu mã mới**: Tiền tố `LB`, Từ **6** ký tự, Đến **6** ký tự, Là **Số nguyên**, bật **Đang hoạt động**; dòng "Ví dụ" phải hiện `LB` kèm 6 chữ số. Các mẫu khác (`DH` mặc định, `CNMN` của dự án khác) để nguyên.
3. **Webhook:**
   - Cơ bản: URL ở bước 1, Loại giao dịch **Tiền vào**, định dạng JSON, bật **Kích hoạt webhook** khi tunnel đang chạy.
   - Tài khoản: chọn tài khoản nhận tiền, bật **Dùng để xác thực thanh toán**, bật **Chỉ gửi khi có mã thanh toán**, lọc theo mã `LB`.
   - Bảo mật: **HMAC-SHA256**, Secret Key = giá trị `SEPAY_WEBHOOK_KEY` trong `.env` (hoặc để SePay sinh rồi chép vào `.env` và chạy `docker compose -f docker-compose.local.yaml up -d bff`).
