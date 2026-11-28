# Đợt 2 – Hướng dẫn chung cho mọi nhóm làm song song

Nhiều agent đang làm cùng lúc trong cùng thư mục làm việc này (không có worktree riêng). Đọc hết file này trước khi viết mã.

## Bối cảnh

- Hệ thống: cửa hàng mỹ phẩm, backend NestJS 11 microservices trong Nx 23 monorepo, TypeScript 6, npm.
- Thiết kế đã duyệt: `docs/thiet-ke-he-thong/thiet-ke-he-thong-smart-cosmetics.html`. Đây là nguồn quyết định về kiến trúc, ERD (mục 7), quy trình nghiệp vụ (mục 6), SePay (mục 9), chatbot (mục 8), cấu trúc thư mục (mục 5). Đọc các mục liên quan tới phần của bạn.
- Mẫu mã đã có và đã chạy, hãy làm giống hệt cách tổ chức này:
  - dịch vụ: `apps/catalog/src` (configuration, app.module, `modules/product/{entities,repositories,services,controllers,mappers,utils}`);
  - BFF: `apps/bff/src/app/modules/product`;
  - DTO: `libs/interfaces/src/lib/gateway/product/product.dto.ts`, kiểu TCP: `libs/interfaces/src/lib/tcp/product/index.ts`.
- Mã khóa học để tham khảo cách làm (chỉ đọc, KHÔNG cài đặt hay chạy): `../einvoice-backend-ref`, nhánh đầy đủ là `origin/tutorial` (`git -C ../einvoice-backend-ref show origin/tutorial:<đường dẫn>`). Khóa học dùng Mongoose; dự án này dùng TypeORM + PostgreSQL.
- Hợp đồng API mà frontend đang gọi và quy tắc nghiệp vụ của backend cũ (bảng endpoint, dạng dữ liệu, mã lỗi):
  `C:\Users\admin\.claude\projects\c--Users-admin-Desktop-Smart-Cosmetics-CRM-with-AI-Assistant-Smart-Cosmetics-Backend\8325e543-7db3-4b01-ab83-e1aaaca91916\tool-results\toolu_01SGGkg1ffmvh2JHKa7TmJt3.txt`
  Mã frontend thật: `../Smart-Cosmetics-Frontend/frontend_v2/src` (services, types). BFF phải trả đúng đường dẫn và dạng `data` mà frontend đọc, trừ những chỗ thiết kế nói đổi.
- Dữ liệu mẫu phải đồng bộ với chatbot: `../Chatbot_V4/data/seed` (`products.xlsx`, `customers.json`, `orders.json`, `variants.json`). Mã SP đã khớp (xem `tools/seed/catalog-products.js`). Khách hàng giữ mã `KH0001…KH0400`, đơn hàng giữ mã `DH000001…DH001429`.

## Quy tắc bắt buộc

1. **Chỉ sửa file thuộc phần của bạn** (danh sách trong đề bài riêng). Các file dùng chung đã có sẵn; đừng đổi tên, đổi chữ ký hay xoá thứ gì trong đó. Được phép THÊM vào file enum của riêng miền mình:
   - thông điệp TCP: `libs/constants/src/lib/enum/tcp/<dịch vụ>.message.ts`;
   - mã lỗi + thông báo tiếng Việt: `libs/constants/src/lib/enum/error/<miền>.error.ts`.
2. **Không sửa `apps/bff/src/app/app.module.ts`.** Mỗi nhóm có một file danh sách module riêng trong `apps/bff/src/app/modules/` (`auth.modules.ts`, `catalog.modules.ts`, `order.modules.ts`, `platform.modules.ts`); thêm module BFF của mình vào mảng trong file của nhóm mình. Guard đã được đăng ký toàn cục ở AppModule (UserGuard rồi PermissionGuard), controller chỉ cần gắn decorator. Biến môi trường mới: KHÔNG sửa `.env.example`, liệt kê tên biến và giá trị mặc định trong báo cáo cuối; trong mã phải có giá trị mặc định hợp lý để chạy được khi thiếu biến.
3. **Không chạy `npm install`.** Mọi gói cần thiết đã cài (xem `package.json`). Thiếu gói thì ghi vào báo cáo cuối.
4. **Không commit, không `git stash`, không `git checkout`.**
5. **Entity TypeORM nằm trong app**: `apps/<dịch vụ>/src/app/modules/<miền>/entities`. Kế thừa `BaseEntity` ở `@common/utils/base.entity` (khoá `bigint`, trả về chuỗi). Tên bảng số nhiều `snake_case` đúng như ERD mục 7; cột do `SnakeNamingStrategy` tự đổi. Không tạo `libs/entities`.
6. **Kiểu đi qua TCP và trả ra REST là DTO** trong `libs/interfaces` (`gateway/<miền>/*.dto.ts`, `tcp/<miền>/index.ts`), không bao giờ là entity. Mapper trong dịch vụ đổi entity sang DTO.
7. **Lỗi nghiệp vụ**: ném `rpcError(ERROR_CODE.X, HttpStatus.Y, details?)` từ `@common/utils/rpc.util`; khai mã và thông báo tiếng Việt trong file lỗi của miền mình. BFF đã có `ExceptionInterceptor` đổi sang `{ success: false, message, data: { code, details } }`.
8. **REST của BFF**: trả `new ResponseDto({ data })` (`@common/interfaces/gateway/response.interface`); khai Swagger (`@ApiTags`, `@ApiOperation`, `@ApiOkResponse`); kiểm tra đầu vào bằng class-validator trong DTO.
9. **Xác thực ở BFF** (decorator đã có sẵn, Guard do nhóm xác thực viết):
   - `@Authorization({ secured: true })` bắt buộc đăng nhập; `@Authorization({ secured: false, optional: true })` nhận cả khách vãng lai;
   - `@Permissions([PERMISSION.X])` cho API quản trị và nhân viên (`@common/constants/enum/role.enum`);
   - `@UserData() user: AuthorizedUser` hoặc `@OptionalUserData()` (`@common/decorators/user-data.decorator`, kiểu ở `@common/interfaces/common/authorized-user.interface`).
     Khách hàng được nhận diện giữa các dịch vụ bằng `user.customerCode` (KH…).
10. **Transaction**: việc ghi nhiều bảng trong một dịch vụ dùng `QueryRunner` của TypeORM (cách tài liệu NestJS khuyến nghị). Việc đi qua nhiều dịch vụ dùng saga, lời gọi hoàn tác phải lặp lại được.
11. **Kafka**: phát bằng `KafkaService.emit(KAFKA_TOPIC.X, payload, key?)` (`@common/kafka/kafka.service`, đăng ký `KafkaModule.register(KAFKA_CLIENT.X)` ở AppModule, thêm `KAFKA_CONFIG = new KafkaConfiguration()` vào Configuration). Phát SAU khi transaction đã commit. Dạng payload: `@common/interfaces/queue/events.interface`. Bên nghe phải xử lý lặp lại được.
12. **Viết test trước cho phần logic thuần** (tính tiền, chuyển trạng thái, mapper, phân tích tham số…): viết spec, chạy thấy đỏ, rồi mới cài đặt. Không cần test cho mã nối dây (module, controller mỏng).
13. **Chú thích và thông báo bằng tiếng Việt có dấu**, giải thích lý do chứ không lặp lại mã. Tên biến, hàm, file bằng tiếng Anh.
14. **Không in giá trị bí mật** trong `.env` ra màn hình hay vào báo cáo. Cần biến mới thì đọc bằng `process.env` qua lớp Configuration.
15. **Shell**: máy Windows, Git Bash. Đừng dùng heredoc chứa dấu nháy đơn để ghi file (hay lỗi); dùng công cụ ghi file. Tham số tiếng Việt trong `curl` bị Git Bash mã hoá sai; khi thử API có tiếng Việt hãy viết script Node (`fetch`).
16. **Chỉ build, test, lint, serve project của mình** (xem mục "Chạy thử khi nhiều nhóm cùng làm" bên dưới).

## Hạ tầng đang chạy sẵn (Docker)

| Thành phần  | Địa chỉ từ máy                                                                                                                                                                    | Ghi chú                                                                                                                                                                                                                       |
| ----------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| PostgreSQL  | `localhost:5434`                                                                                                                                                                  | database `catalog_db`, `order_db`, `user_access_db`, `keycloak_db`; biến `<PREFIX>_DB_HOST/PORT/NAME/USERNAME/PASSWORD`                                                                                                       |
| Redis       | `localhost:6380`                                                                                                                                                                  | `REDIS_HOST`, `REDIS_PORT`, `REDIS_PASSWORD`                                                                                                                                                                                  |
| Keycloak 25 | `http://localhost:8180`                                                                                                                                                           | `KEYCLOAK_HOST`, `KEYCLOAK_REALM=smart-cosmetics`, `KEYCLOAK_CLIENT_ID`, `KEYCLOAK_CLIENT_SECRET`, `KEYCLOAK_ADMIN`, `KEYCLOAK_ADMIN_PASSWORD`; file realm trong `docker/keycloak/import` được import khi container khởi động |
| Kafka       | `localhost:9092`                                                                                                                                                                  | `KAFKA_BROKERS`                                                                                                                                                                                                               |
| Mailpit     | SMTP `localhost:1025`, giao diện `http://localhost:8025`                                                                                                                          | `MAIL_HOST`, `MAIL_PORT`…                                                                                                                                                                                                     |
| Chatbot_V4  | `http://localhost:8000` (`CHATBOT_URL`, khi `nx serve`), PostgreSQL `localhost:5433`; trong Docker: `chatbot-api:8000`, `chatbot-postgres:5432` qua mạng `cosmetics-chatbot-link` | `CHATBOT_JWT_SECRET`, `CHATBOT_DB_*` (vai trò `app_rw`)                                                                                                                                                                       |

Nx tự nạp `.env` ở thư mục gốc khi chạy target. Tên biến có trong `.env.example`.

## Cổng của các ứng dụng

| App           | HTTP                        | TCP  | gRPC |
| ------------- | --------------------------- | ---- | ---- |
| bff           | 3300 (`PORT`)               | –    | –    |
| order         | 3301 (`ORDER_PORT`)         | 4401 | –    |
| catalog       | 3302 (`CATALOG_PORT`)       | 4402 | –    |
| user-access   | 3303 (`USER_ACCESS_PORT`)   | 4403 | 5101 |
| authorizer    | 3304 (`AUTHORIZER_PORT`)    | 4404 | 5100 |
| pdf-generator | 3305 (`PDF_GENERATOR_PORT`) | 4405 | –    |
| media         | 3296 (`MEDIA_PORT`)         | 4406 | –    |
| mail          | 3297 (`MAIL_APP_PORT`)      | –    | –    |
| ai-bridge     | 3298 (`AI_BRIDGE_PORT`)     | –    | –    |

`TCP_SERVICES` và `tcpServerOptions()` ở `libs/configuration/src/lib/tcp.config.ts`. Khung của mọi ứng dụng (configuration, app.module, main.ts nghe đúng cổng) ĐÃ được tạo sẵn; không chạy `nx g` (generator sửa file dùng chung của workspace).

## Hợp đồng dùng chung đã có

- `libs/constants/src/lib/enum/`: `role.enum.ts` (ROLE, PERMISSION, ROLE_PERMISSIONS), `order.enum.ts` (ORDER_STATUS, PAYMENT_METHOD, PAYMENT_STATUS), `kafka.enum.ts` (KAFKA_TOPIC, KAFKA_GROUP, KAFKA_CLIENT), `tcp-request-message.enum.ts` (gộp các file trong `tcp/`), `error-code.enum.ts` (gộp các file trong `error/`).
- `libs/constants/src/lib/common.constant.ts`: `MetadataKeys`, `CookieNames`.
- `libs/interfaces/src/lib/tcp/contracts/*.contract.ts`: kiểu của các lời gọi giữa hai dịch vụ thuộc hai nhóm khác nhau. Bên cung cấp phải cài đặt đúng; bên gọi dùng đúng kiểu đó.
- `libs/interfaces/src/lib/queue/events.interface.ts`: payload Kafka.
- `libs/kafka`, `libs/configuration` (`type-orm.config.ts` với `new TypeOrmConfiguration('<PREFIX>_DB')`, `kafka.config.ts`, `tcp.config.ts`, `app.config.ts`).
- `libs/utils`: `slugify`, `removeDiacritics`, `rpcError`, `BaseEntity`, `SnakeNamingStrategy`.

## Báo cáo cuối của bạn

Ngắn gọn, đúng sự thật, gồm:

1. Đã làm gì (theo chức năng), file chính.
2. Đã kiểm chứng thế nào: lệnh đã chạy và kết quả thật (số test, lệnh gọi thử và phản hồi rút gọn).
3. Chưa làm hoặc chưa kiểm chứng được, và vì sao.
4. Thứ cần nhóm khác hoặc người ghép nối xử lý (thông điệp TCP cần thêm, biến môi trường mới, gói còn thiếu, chỗ lệch hợp đồng).

---

# PHẦN BỔ SUNG (ưu tiên hơn phần trên nếu mâu thuẫn)

## Làm đúng theo tài liệu của công nghệ

Người dùng yêu cầu mã phải đúng theo tài liệu chính thức. Phiên bản đang cài mới hơn nhiều ví dụ trên mạng (NestJS 11, TypeORM 1.x, `@nestjs/typeorm` 12, `@nestjs/cache-manager` 12 với Keyv, Throttler mới, TypeScript 6). Trước khi dùng một API mà bạn không chắc, hãy mở file khai báo kiểu trong `node_modules/<gói>/**/*.d.ts` hoặc README của gói để kiểm tra chữ ký, đừng viết theo trí nhớ. Khi cần đọc tài liệu trên mạng, chỉ đọc trang chính thức (docs.nestjs.com, typeorm.io, keycloak.org, kafka.js.org, docs.sepay.vn) và không gửi lên mạng bất cứ thông tin nào của dự án.

## Chạy thử khi nhiều nhóm cùng làm

- **Lỗi biên dịch nằm ngoài file của bạn là chuyện bình thường** (nhóm khác đang viết dở). Không sửa hộ. Muốn biết file của mình có lỗi không: `npx tsc --noEmit -p apps/<project>/tsconfig.app.json 2>&1 | grep <đường dẫn của mình>`. Nếu build BFF hỏng vì file của nhóm khác, đợi vài phút rồi thử lại; vẫn hỏng thì ghi vào báo cáo và kiểm chứng phần còn lại bằng cách khác.
- **Dịch vụ của mình** (xem bảng cổng): chỉ nhóm sở hữu được build và `npx nx serve <dịch vụ>`. Không build hay serve dịch vụ của nhóm khác. Nếu cần gọi dịch vụ của nhóm khác: thấy cổng TCP của nó đang mở thì gọi thử; chưa mở hoặc chưa có thông điệp bạn cần thì viết test với client giả, và ghi rõ trong báo cáo là chưa thử được với dịch vụ thật.
- **BFF**: không ai chạy `nx serve bff` trừ nhóm xác thực (cổng 3300). Các nhóm khác chạy bản BFF riêng: `node tools/dev/serve-bff-copy.mjs <tên nhóm> <cổng>` với cổng catalog 3210, order 3220, platform 3230. (Guard giả lập dùng trong đợt làm song song đã được gỡ khi ghép nối; mọi bản BFF đều dùng đăng nhập thật.)
- **Gọi thẳng một @MessagePattern** không cần BFF: `node tools/dev/tcp-call.mjs <cổng TCP> <pattern> '<json>'`.
- **Chỉ dừng tiến trình do chính mình bật** (ghi lại PID lúc bật; `taskkill //PID <pid> //T //F`). Không dừng tiến trình theo cổng nếu cổng đó không thuộc dịch vụ của mình. Trước khi kết thúc phải dừng hết tiến trình của mình.
- **Container hạ tầng**: không ai khởi động lại hay xoá, trừ nhóm xác thực được khởi động lại `cosmetics-keycloak` (file realm chỉ được import lúc container khởi động).
- Nhóm catalog và nhóm xác thực: khi các thông điệp mà nhóm khác cần đã chạy được (xem mốc trong đề bài), cố gắng để `nx serve` của dịch vụ mình chạy trong lúc làm tiếp để nhóm khác gọi thử, và vẫn phải dừng trước khi kết thúc.

## Đường dẫn REST mới hoặc đổi so với backend cũ (đã chốt, backend và frontend cùng làm theo)

Mọi đường dẫn đều nằm dưới `/api/v1`. Các đường dẫn không nêu ở đây giữ nguyên như bảng 1.2 trong báo cáo hợp đồng API (trừ `/payments/payos/*` bị bỏ).

**Đơn hàng và thanh toán (nhóm order)**

- `POST /orders` thân `{ shippingAddress, paymentMethod: 'COD' | 'SEPAY', note?, voucherCode? }`. Trả `{ order, successUrl }` với COD (`successUrl = /checkout/success?orderId=<orderCode>`), trả `{ order, paymentUrl }` với SEPAY (`paymentUrl = /checkout/payment?orderId=<orderCode>`). Không còn `checkoutUrl`.
- `GET /payments/orders/:orderCode` (chủ đơn): `{ orderCode, amount, method, status (PAYMENT_STATUS), orderStatus, qrUrl, bankCode, bankName, accountNumber, accountName, transferContent, dueAt, paidAt }`. Frontend hỏi lại mỗi 3 giây cho tới khi `status = PAID` hoặc đơn bị huỷ.
- `POST /webhooks/sepay` (công khai, kiểm chữ ký theo mục 9 của thiết kế): luôn trả đúng `{ "success": true }` mã 200, không bọc khuôn.
- `GET /admin/payments/unmatched?page&limit&status` trả `{ items, pagination }`; `POST /admin/payments/unmatched/:id/resolve` thân `{ action: 'MATCH' | 'IGNORE' | 'REFUNDED', orderCode?, note? }`. Quyền `PERMISSION.PAYMENT_RECONCILE`.
- `checkout/summary` trả `availablePaymentMethods: ['COD', 'SEPAY']`.
- Đối tượng `order` trả ra có thêm `invoiceUrl: string | null` (hoá đơn PDF, có sau khi nhân viên xác nhận đơn).
- `_id` của đơn = `orderCode` (DH000001); `_id` của sản phẩm = mã SP; khách hàng được nhận diện bằng mã KH. Chi tiết ở mục 4.5 của thiết kế.

**Nội dung (nhóm catalog)**

- Công khai: `GET /content/posts?page&limit&category`, `GET /content/posts/:slug`, `GET /content/banners?position`.
- Quản trị: `GET, POST /admin/content/posts`, `PUT, DELETE /admin/content/posts/:id`; tương tự `/admin/content/banners`. Quyền `CONTENT_*`.

**Tệp (nhóm platform)**

- `POST /media/upload` (multipart, trường `file`, cần đăng nhập, chỉ ảnh, tối đa 5 MB): `{ url, publicId }`.
- `GET /files/<publicId>` (công khai): phát tệp khi lưu trên ổ đĩa (không cấu hình Cloudinary). `url` trả về từ upload khi đó là `${BFF_PUBLIC_URL}/api/v1/files/<publicId>`.

**AI (nhóm platform)**: BFF chuyển tiếp nguyên dạng sang chatbot, `/api/v1/ai/<đường dẫn>` ứng với `<CHATBOT_URL>/api/v1/<đường dẫn>` (bảng ở mục 8 của thiết kế và `../Chatbot_V4/docs/api.md`, phần "Integrating with the CRM backend"). Phản hồi không bọc khuôn `{success, message, data}`; `/ai/chat/stream` và `/ai/chat/threads/:id/decision` là luồng SSE. Khách chưa đăng nhập dùng danh tính `guest:<id>` lấy từ cookie do BFF đặt.

**Xác thực (nhóm xác thực)**: các đường dẫn `/auth/*` như báo cáo hợp đồng; đăng nhập Google là chuyển hướng `GET /auth/google` rồi `GET /auth/google/callback`.

## Keycloak

- Token do Keycloak phát luôn có `iss = ${KEYCLOAK_PUBLIC_URL}/realms/${KEYCLOAK_REALM}` (compose đã đặt `KC_HOSTNAME` và `KC_HOSTNAME_BACKCHANNEL_DYNAMIC`). Dịch vụ gọi Keycloak (token, JWKS, Admin API) qua `KEYCLOAK_HOST`; trên máy hai biến trùng nhau, trong container `KEYCLOAK_HOST = http://keycloak:8080`.
- Realm `master` từ chối HTTP khi gọi từ container. Vì vậy dịch vụ KHÔNG dùng tài khoản quản trị của realm master; dùng service account của client `cosmetics-bff` trong realm `smart-cosmetics` (client credentials, gán vai trò `realm-management` cần thiết trong file realm), và realm đặt `sslRequired: none` cho môi trường phát triển.

## Đồng bộ dữ liệu với chatbot (yêu cầu của người dùng)

Database của chatbot đã có sẵn 2288 sản phẩm, 400 khách (`KH0001…KH0400`), 1429 đơn (`DH000001…DH001429`) nạp từ `../Chatbot_V4/data/seed`. Backend nạp CÙNG các file đó để hai bên giống nhau:

- Mã phải trùng tuyệt đối: sản phẩm `SP…` (đã xong), khách `KH…`, đơn `DH…`. Sau khi nạp, bộ sinh mã tiếp tục từ `KH0401` và `DH001430`.
- Script nạp ghi thẳng vào database của dịch vụ mình, **không phát sự kiện Kafka** (chatbot đã có sẵn các dòng này). Chạy lại nhiều lần không sinh trùng.
- Giá trị trong file chatbot và giá trị của backend:
  - trạng thái đơn: `Hoàn thành` = DELIVERED, `Đang giao` = SHIPPING, `Đã huỷ` = CANCELLED, `Đã trả hàng` = RETURNED;
  - phương thức: `COD` = COD, `Tiền mặt` = CASH, `Chuyển khoản` = BANK_TRANSFER, `Ví MoMo` = MOMO, `ZaloPay` = ZALOPAY, `Thẻ tín dụng` = CARD (enum `PAYMENT_METHOD`, tên tiếng Việt ở `PAYMENT_METHOD_LABELS`). Đơn mới chỉ nhận `CHECKOUT_PAYMENT_METHODS`.
- Chiều ngược lại (dịch vụ ai-bridge ghi sang database chatbot khi có sự kiện Kafka) phải dùng đúng các giá trị tiếng Việt mà chatbot hiểu và không được làm đổi nghĩa các dòng lịch sử. Tác vụ phát lại định kỳ của bên phát chỉ phát những bản ghi thay đổi gần đây, không phát lại toàn bộ lịch sử.
