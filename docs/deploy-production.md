# Triển khai LuxBerry lên máy chủ (GCP VM + Cloudflare Tunnel)

Bản chạy thật ở https://luxberry.id.vn (từ 30/11/2026): một máy GCP `luxberry-prod` (e2-standard-4: 4 vCPU, 16 GB RAM

- 4 GB swap, Ubuntu 24.04, vùng Singapore, IP tĩnh `luxberry-ip`) chạy cả ba repo bằng Docker Compose. Không cổng nào mở
  ra Internet: đường vào duy nhất là Cloudflare Tunnel.

Việc hằng ngày làm từ máy phát triển (Git Bash, gốc repo backend):

```bash
bash tools/deploy/deploy.sh [backend|frontend|chatbot] [--no-backup]   # đưa mã mới lên, build, bật lại (mục 8)
bash tools/deploy/server.sh status | start | stop                      # bật / tắt máy chủ (mục 7)
```

## 1. Kiến trúc

```
Trình duyệt ──HTTPS──> Cloudflare (luxberry.id.vn, auth.luxberry.id.vn)
                           │  tunnel (cloudflared gọi RA NGOÀI, VM không mở cổng 80/443)
┌──────────────────────────▼──────────────────────────────────────────────────────────┐
│ VM /opt/luxberry                                                                     │
│  mạng cosmetics-net                                                                  │
│   cloudflared ─┬─ luxberry.id.vn/api/v1/* ──> bff:3300 ──TCP/gRPC──> authorizer,     │
│                │                                  user-access, catalog, order, media,│
│                │                                  booking (+ pdf-generator, mail,    │
│                │                                  ai-bridge qua Kafka)               │
│                ├─ luxberry.id.vn/*  ────────> frontend:3000 ──SSR──> bff:3300        │
│                └─ auth.luxberry.id.vn ──────> keycloak:8080                          │
│   postgres (5 database) · redis · kafka · keycloak                                   │
│  mạng cosmetics-chatbot-link                                                         │
│   bff ──> chatbot-api:8000 ──> bff:3300 (/shop, /internal/booking/*)                 │
│   ai-bridge ──> chatbot-postgres:5432, chatbot-api:8000                              │
│  mạng riêng của chatbot: api · neo4j · postgres · redis                              │
└──────────────────────────────────────────────────────────────────────────────────────┘
Ngoài VM: Cloudflare R2 (ảnh, hoá đơn PDF, ảnh soi da) · Gmail SMTP · SePay · Google OAuth · Gemini / Beeknoee · VietMap
```

| Repo                     | Thư mục trên VM          | Nhánh ở máy local | File compose               | File cấu hình     |
| ------------------------ | ------------------------ | ----------------- | -------------------------- | ----------------- |
| Smart-Cosmetics-Backend  | `/opt/luxberry/backend`  | `develop/v2`      | `docker-compose.prod.yaml` | `.env.production` |
| Smart-Cosmetics-Frontend | `/opt/luxberry/frontend` | `develop/v2`      | `docker-compose.prod.yml`  | `.env.production` |
| smart-cosmetics-chatbot  | `/opt/luxberry/chatbot`  | `main`            | `docker-compose.prod.yml`  | `.env.production` |

Ba thư mục trên VM là repo git nhận mã do `deploy.sh` đẩy thẳng qua SSH vào nhánh `deploy` (đang được checkout,
`receive.denyCurrentBranch=updateInstead`); chúng không có remote GitHub nên không `git pull` trên máy chủ.

Tạo ba thư mục đó một lần trên VM mới (sau khi cài Docker, `git`, `git-lfs`):

```bash
sudo mkdir -p /opt/luxberry && sudo chown deploy:deploy /opt/luxberry
for r in backend frontend chatbot; do
  mkdir -p /opt/luxberry/$r && cd /opt/luxberry/$r && git init -q -b deploy
  git config receive.denyCurrentBranch updateInstead
done
# chatbot: tệp model (Git LFS) do deploy.sh chép riêng, không tải qua LFS trên máy chủ
cd /opt/luxberry/chatbot
git config filter.lfs.smudge "git-lfs smudge --skip -- %f"
git config filter.lfs.process "git-lfs filter-process --skip"
git config filter.lfs.required false
```

Trần bộ nhớ (limit, không phải mức dùng thật): backend 7,0 GB, chatbot 8,1 GB (api 5 GB, Neo4j 2 GB), frontend 0,75 GB.
Mức dùng thật ước khoảng 8-9 GB.

**Luôn kèm `--env-file .env.production` trong mọi lệnh compose** (`env_file:` chỉ đưa biến vào container, không điền
`${...}` của file compose). Các script trong `tools/deploy/` đã làm sẵn việc này.

## 2. Cần trước

- VM: Docker 29 + Compose v5, người dùng `deploy` thuộc nhóm `docker`, đĩa từ 50 GB (image chatbot có PyTorch khoảng
  8 GB, model embedding 2,2 GB). Tường lửa GCP chỉ cần SSH; **không** mở 80/443.
- Tên miền `luxberry.id.vn` đã ở Cloudflare (gói miễn phí).
- Trên máy local: `Host luxberry` trong `~/.ssh/config` (người dùng `deploy`, IP tĩnh của máy, khoá SSH) để `deploy.sh`
  và `server.sh` tìm máy chủ; đổi máy hoặc khoá bằng `DEPLOY_HOST=deploy@<máy>` / `DEPLOY_KEY=~/.ssh/<khoá>`.
  `server.sh` cần thêm `gcloud` đã đăng nhập (cấu hình `luxberry`). Muốn chuyển dữ liệu thì cần bản local đang chạy bằng
  Docker (`npm run docker:start:everything`).

```bash
# Trên VM (một lần)
sudo timedatectl set-timezone Asia/Ho_Chi_Minh
sudo apt-get update && sudo apt-get install -y git
sudo mkdir -p /opt/luxberry/backups && sudo chown -R deploy:deploy /opt/luxberry
```

Model ONNX phân tích da của chatbot nằm trong Git LFS: máy chủ không cài `git-lfs` và không chạy `git lfs pull`;
`deploy.sh` tự chép các tệp model có nội dung khác từ máy local lên.

## 3. Cấu hình

```bash
cd /opt/luxberry
for d in backend frontend chatbot; do cp $d/.env.production.example $d/.env.production; chmod 600 $d/.env.production; done
openssl rand -hex 32     # sinh từng mật khẩu / khoá (hex: không có ký tự $ @ : / làm hỏng compose hay URI)
```

Điền mọi `CHANGE_ME` (đầu mỗi file mẫu ghi rõ giá trị nào sinh mới, giá trị nào chép từ `.env` local). Ba cặp phải trùng:

| Backend `.env.production` | Repo kia                        |
| ------------------------- | ------------------------------- |
| `INTERNAL_API_KEY`        | frontend `INTERNAL_API_KEY`     |
| `CHATBOT_JWT_SECRET`      | chatbot `JWT_SECRET`            |
| `CHATBOT_DB_PASSWORD`     | chatbot `POSTGRES_APP_PASSWORD` |

Mật khẩu database, Neo4j chỉ được áp khi volume còn trống: điền xong mới bật lần đầu. Chuyển dữ liệu từ local thì thêm
tạm `KEYCLOAK_ADMIN_PASSWORD_OLD=<mật khẩu quản trị Keycloak ở local>` vào `backend/.env.production`.

## 4. Cloudflare Tunnel

Cloudflare dashboard → Networking → Tunnels → tunnel `luxberry` (token của lệnh cài đặt chép vào `TUNNEL_TOKEN` của
backend). Ở tab Routes khai ba route theo đúng thứ tự (dòng có path đứng TRÊN dòng bắt mọi thứ; Path là biểu thức chính quy):

| #   | Hostname              | Path                     | Service                | Ghi chú                                                            |
| --- | --------------------- | ------------------------ | ---------------------- | ------------------------------------------------------------------ |
| 1   | `luxberry.id.vn`      | `^/api/v1/`              | `http://bff:3300`      | API, webhook SePay, tệp `/api/v1/files/*`, chatbot `/api/v1/ai/*`  |
| 2   | `luxberry.id.vn`      | (trống)                  | `http://frontend:3000` | Website; gồm cả `/api/address`, `/api/revalidate/content` của Next |
| 3   | `auth.luxberry.id.vn` | `^/(realms\|resources)/` | `http://keycloak:8080` | Trang đăng nhập Google qua Keycloak; không lộ `/admin`             |

- Kiểm tra sau khi bật: `https://luxberry.id.vn/api/v1/app` phải do BFF trả (JSON), `https://luxberry.id.vn/api/address?q=quan 1`
  phải do Next trả.
- Dòng 3 vẫn mở `/realms/master/*` (điểm đăng nhập của tài khoản quản trị Keycloak) ra Internet; chỉ trang `/admin` là
  không công khai. Đặt `KEYCLOAK_ADMIN_PASSWORD` thật mạnh.
- Path của BFF phải là `^/api/v1/`, không rộng hơn: frontend có route riêng `/api/address` (gợi ý địa chỉ) và
  `/api/revalidate/content`.
- Chatbot, Neo4j, PostgreSQL, Redis, Kafka không có hostname công khai: chatbot chỉ đi qua BFF.
- Nên thêm WAF custom rule (Security → WAF) chặn `/api/v1/internal/*` (chỉ chatbot gọi trong mạng Docker) và
  `/api/v1/docs*` (Swagger).

## 5. Bật lần đầu

### 5a. Chuyển dữ liệu từ máy local (khuyến nghị)

```bash
# Máy local (Git Bash), trong Smart-Cosmetics-Backend
bash tools/deploy/export-local-data.sh                       # → ./deploy-export (Neo4j dừng khoảng 30 giây)
scp -r deploy-export luxberry:/opt/luxberry/deploy-export

# VM
cd /opt/luxberry/backend
bash tools/deploy/import-data.sh /opt/luxberry/deploy-export  # nạp đè, sửa Keycloak, đổi gốc URL
bash tools/deploy/up.sh                                       # mạng → hạ tầng → backend → chatbot → frontend → tunnel
docker exec cosmetics-ai-bridge node main.js resync-products  # link sản phẩm bên chatbot → https://luxberry.id.vn
```

`import-data.sh` tự làm: `pg_restore` 5 database backend + 2 database chatbot, nạp Neo4j, chạy
`keycloak-prod-urls.mjs` (redirect URI, web origin, khoá client, mật khẩu quản trị) và `rewrite-media-urls.mjs`
(`http://localhost:3300` → `https://luxberry.id.vn` cho URL ảnh / hoá đơn; `http://localhost:3000` → `https://luxberry.id.vn`
cho link). Tệp media không cần chép: vẫn nằm trên R2, máy chủ dùng lại đúng `R2_*` và `R2_PREFIX`. Xong thì xoá
`KEYCLOAK_ADMIN_PASSWORD_OLD` và thư mục `deploy-export`.

> **Thư thật tới khách trong dữ liệu chuyển lên.** Bản chạy thật gửi thư thật qua Gmail SMTP. Nếu dữ liệu local
> có email của người thật, ngay khi `mail` và `booking` chạy, thư nhắc lịch hẹn (quét 15 phút một lần), thư trong hàng đợi
> gửi lại và các dòng `notification_outbox` còn chờ sẽ được gửi đi. Trước khi chạy `up.sh`: kiểm các lịch hẹn sắp tới và
> outbox còn chờ trong `booking_db`, hoặc dọn dữ liệu thử trên máy local trước khi xuất (`npm run data:cleanup-test`).

Xem trước việc đổi URL mà không ghi. Container chạy một lần của `bff` nằm trên cả mạng của chatbot, ở đó tên `postgres`
trỏ sang PostgreSQL của chatbot, nên luôn chỉ thẳng PostgreSQL của backend bằng tên container (`DB_HOST_ENV` trong
`tools/deploy/_lib.sh`):

```bash
cd /opt/luxberry/backend
docker compose -f docker-compose.prod.yaml --env-file .env.production run --rm --no-deps -T \
  -e CATALOG_DB_HOST=cosmetics-postgres -e ORDER_DB_HOST=cosmetics-postgres \
  -e USER_ACCESS_DB_HOST=cosmetics-postgres -e BOOKING_DB_HOST=cosmetics-postgres \
  -v "$PWD/tools/deploy:/app/deploy-tools:ro" bff \
  node deploy-tools/rewrite-media-urls.mjs --from http://localhost:3300 --to https://luxberry.id.vn --dry-run
```

### 5b. Bắt đầu với dữ liệu trống

Dự án chưa có migration cho backend và `NODE_ENV=production` tắt `synchronize`, nên database trống sẽ không có bảng.
Đặt tạm `CATALOG_DB_SYNCHRONIZE`, `ORDER_DB_SYNCHRONIZE`, `USER_ACCESS_DB_SYNCHRONIZE`, `BOOKING_DB_SYNCHRONIZE` = `true`.
Chatbot phải có schema trước khi `api` khởi động được (thiếu database `langgraph` thì api thoát ngay):

```bash
docker network create cosmetics-net; docker network create cosmetics-chatbot-link
cd /opt/luxberry/chatbot
DCC="docker compose -f docker-compose.prod.yml --env-file .env.production"
$DCC up -d --wait neo4j postgres redis
$DCC run --rm --no-deps -T api chatbot migrate
$DCC run --rm --no-deps -T api chatbot seed
$DCC run --rm --no-deps -T api chatbot build-kg --yes       # tính embedding trên CPU: rất lâu
bash /opt/luxberry/backend/tools/deploy/up.sh
```

Kiểm tra xong đặt lại bốn biến `*_SYNCHRONIZE=false` rồi `bash tools/deploy/up.sh backend`. Dữ liệu mẫu của cửa hàng
(`nx run catalog:seed`...) cần công cụ dev, không có trong image chạy thật: nên đi đường 5a.

## 6. Dịch vụ bên ngoài cần khai lại

| Nơi                                                        | Giá trị                                                                                                                                                                                                                                                                                                                                                                      |
| ---------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Google Cloud Console → OAuth client                        | Authorized redirect URI: `https://auth.luxberry.id.vn/realms/smart-cosmetics/broker/google/endpoint`; JavaScript origin: `https://auth.luxberry.id.vn`. Ứng dụng OAuth ở trạng thái In production. Giữ URI localhost nếu còn chạy local.                                                                                                                                     |
| my.sepay.vn → Webhooks                                     | URL `https://luxberry.id.vn/api/v1/webhooks/sepay`; bảo mật HMAC-SHA256, Secret Key = `SEPAY_WEBHOOK_KEY`; bật "Chỉ gửi khi có mã thanh toán", lọc tiền tố `LB` (mã thanh toán = `LB` + 6 chữ số của mã đơn). Mẫu mã thanh toán và từng bước: README, mục "SePay thật".                                                                                                      |
| Keycloak (realm `smart-cosmetics`, client `cosmetics-bff`) | Redirect URI `https://luxberry.id.vn/api/v1/auth/google/callback`, Web origin `https://luxberry.id.vn`, post-logout `https://luxberry.id.vn/*`. Realm mới: file import tự lấy từ `BFF_PUBLIC_URL` / `FRONTEND_URL`. Realm nạp từ local: `keycloak-prod-urls.mjs` sửa (import-data.sh đã gọi). Nhà cung cấp Google do authorizer tự tạo theo `GOOGLE_CLIENT_*` khi khởi động. |
| Cloudflare R2                                              | Không cần CORS hay public URL: bucket riêng tư, trình duyệt chỉ gọi `/api/v1/files/*` của BFF. Dùng lại API token cũ.                                                                                                                                                                                                                                                        |
| Gmail                                                      | `MAIL_HOST=smtp.gmail.com`, `MAIL_PORT=587`, `MAIL_USER` = `MAIL_SENDER_EMAIL` = địa chỉ Gmail, `MAIL_PASS` = mật khẩu ứng dụng                                                                                                                                                                                                                                              |

Chạy lại riêng phần Keycloak (ví dụ sau khi đổi `KEYCLOAK_CLIENT_SECRET`), thêm `--dry-run` để chỉ xem:

```bash
cd /opt/luxberry/backend
docker compose -f docker-compose.prod.yaml --env-file .env.production run --rm --no-deps -T \
  -v "$PWD/tools/deploy:/app/deploy-tools:ro" bff node deploy-tools/keycloak-prod-urls.mjs
docker compose -f docker-compose.prod.yaml --env-file .env.production restart authorizer
```

### Xem dữ liệu qua SSH tunnel

Các kho dữ liệu chỉ mở cổng trên loopback của máy chủ. Từ máy local chạy `bash tools/deploy/tunnel.sh` (để cửa sổ mở,
Ctrl+C để đóng) rồi dùng Neo4j Browser, pgAdmin, trình duyệt với `localhost`; mật khẩu nằm trong `.env.production` của
từng repo trên máy chủ.

| Kho                    | Cổng trên máy chủ (127.0.0.1) | Cổng trên máy local khi mở tunnel |
| ---------------------- | ----------------------------- | --------------------------------- |
| PostgreSQL của backend | 5434                          | 15434                             |
| Keycloak (quản trị)    | 8180                          | 18180 (`http://localhost:18180`)  |
| Redis của backend      | 6379                          | 16379                             |
| PostgreSQL của chatbot | 5433                          | 15433                             |
| Neo4j (Browser / Bolt) | 7474 / 7687                   | 17474 / 17687                     |
| Redis của chatbot      | 6380                          | 16380                             |
| Kafka UI (khi bật)     | 8080                          | 18080 (`http://localhost:18080`)  |
| RedisInsight (khi bật) | 5540                          | 15540 (`http://localhost:15540`)  |

Cổng trên máy local là cổng trên máy chủ thêm số 1 ở đầu, nên mở tunnel được cả khi bản local đang chạy. Trong Neo4j
Browser (`http://localhost:17474`) sửa Connection URL thành `localhost:17687`.

### Bài chính sách

Trang `/policies/returns` và `/policies/privacy` đọc bài loại `POLICY` (slug `chinh-sach-doi-tra`, `chinh-sach-bao-mat`).
Ghi một bài từ file Markdown lên máy chủ mà không chạy lại cả seed (thêm `--dry-run` để chỉ xem):

```bash
cd /opt/luxberry/backend
docker compose -f docker-compose.prod.yaml --env-file .env.production run --rm --no-deps -T -e CATALOG_DB_HOST=cosmetics-postgres \
  -v "$PWD/tools/deploy:/app/deploy-tools:ro" -v "$PWD/tools/seed:/app/seed-tools:ro" \
  bff node deploy-tools/upsert-policy.mjs chinh-sach-bao-mat seed-tools/data/policy-bao-mat.md
```

### Công cụ demo: Kafka UI, RedisInsight

`docker-compose.tools.prod.yaml` (project `luxberry-demo-tools`): Kafka UI chỉ đọc và RedisInsight khai sẵn hai kết nối
(Redis backend `cosmetics-redis`, Redis chatbot `cosmetics-chatbot-redis` trên mạng `luxberry-chatbot_default`). Chỉ nghe
127.0.0.1 của máy chủ, `restart: "no"`, không volume; chỉ bật khi demo. Từ máy local (file compose phải đã có trên máy chủ,
đi theo `deploy.sh backend`):

```bash
bash tools/deploy/demo-tools.sh start     # hoặc: tools\deploy\lux demo-tools start
bash tools/deploy/tunnel.sh               # cửa sổ khác: http://localhost:18080 (Kafka UI), http://localhost:15540 (RedisInsight)
bash tools/deploy/demo-tools.sh stop      # xong buổi demo (status: xem trạng thái)
```

### Dọn dữ liệu thử

Từ máy local, `bash tools/deploy/cleanup-prod.sh` (hoặc `tools\deploy\lux cleanup-prod`) tự mở đường hầm SSH riêng (cổng
local 25434 / 25433 / 28180, chạy được khi `tunnel.sh` đang mở), đọc mật khẩu từ `.env.production` trên máy chủ mà không
in ra, chạy `tools/dev/cleanup-test-data.mjs` (quy tắc: README, mục "Dọn dữ liệu thử"). Xoá thật xong thì tự tính lại giá
sản phẩm (`variants-sellable.js --prices-only` trong container bff) và chạy `resync-products` của ai-bridge.

```bash
bash tools/deploy/cleanup-prod.sh                                 # chạy thử: in mã khách và số dòng sẽ xoá
bash tools/deploy/cleanup-prod.sh --apply                         # xoá thật mọi tài khoản thử
bash tools/deploy/cleanup-prod.sh --email ten+khach@gmail.com     # chạy thử cho đúng một tài khoản (khách demo)
bash tools/deploy/cleanup-prod.sh --email ten+khach@gmail.com --confirm
bash tools/deploy/cleanup-prod.sh --resync                        # chỉ tính lại giá + resync-products
```

### Khách demo

Tài khoản khách đầy đủ dữ liệu tạo bằng `tools/demo/seed-demo-customer.mjs --url https://luxberry.id.vn` từ máy local (qua
API thật, xem `tools/demo/README.md`). Tài khoản do người dùng tự tạo trên web; webhook SePay giả lập phải ký bằng khoá của
máy chủ:

```bash
export SEPAY_WEBHOOK_KEY="$(ssh luxberry 'grep ^SEPAY_WEBHOOK_KEY= /opt/luxberry/backend/.env.production | cut -d= -f2-')"
export DEMO_PASSWORD_FILE=~/.luxberry-deploy/demo-password   # một dòng, chmod 600
node tools/demo/seed-demo-customer.mjs prepare --url https://luxberry.id.vn
node tools/demo/seed-demo-customer.mjs fill --email ten+khach@gmail.com --url https://luxberry.id.vn --dry-run
node tools/demo/seed-demo-customer.mjs fill --email ten+khach@gmail.com --url https://luxberry.id.vn
bash tools/deploy/demo-data.sh history --email ten+khach@gmail.com            # chạy thử: in 11 đơn sẽ thêm
bash tools/deploy/demo-data.sh history --email ten+khach@gmail.com --apply    # thêm lịch sử đơn 3 tháng
```

Trước mỗi buổi demo, kéo 1.429 đơn mẫu tới sát hiện tại để biểu đồ "7 ngày qua" của trang Tổng quan có số liệu (đơn mới
nhất luôn cách hiện tại hơn 26 giờ, ngoài cửa sổ phát lại sự kiện; bản sao đơn bên chatbot giữ ngày cũ tới khi chạy
`resync-orders`, xem dưới):

```bash
bash tools/deploy/demo-data.sh shift-dates            # in số ngày sẽ dời, số đơn theo tháng trước / sau
bash tools/deploy/demo-data.sh shift-dates --apply
```

Tồn kho nguồn có gần một nửa phân loại tồn 0; đặt lại một lần cho giống cửa hàng đang bán (tự resync sang chatbot), và
đặt ngưỡng "Bán chạy" ở Cài đặt → Khách hàng & kho là 3.000:

```bash
bash tools/deploy/demo-data.sh restock            # in số phân loại hết / sắp hết / đủ hàng trước và sau
bash tools/deploy/demo-data.sh restock --apply
```

Đơn mẫu lúc nạp (`order:seed`) còn mang 6 phương thức và trạng thái "Đã trả hàng" của dữ liệu chatbot, trong khi đặt hàng
chỉ nhận COD và SePay. Chuẩn hoá một lần theo đúng chức năng hiện có: 60% COD / 40% SePay, "Đã trả hàng" thành huỷ khi đang
giao (đơn SePay ghi "Đã hoàn tiền"), lịch sử trạng thái đủ từng bước, dòng chuyển khoản SePay cho đơn SePay đã thu tiền
(chi tiết: `tools/demo/README.md`). `--apply` ghi dấu `order-history-normalize:v1`, chạy lại không làm gì. Xong thì ghi
lại bản sao đơn bên chatbot (cũng dùng sau `shift-dates`, `history`):

```bash
bash tools/deploy/demo-data.sh normalize            # in số đơn theo phương thức / trạng thái trước và sau
bash tools/deploy/demo-data.sh normalize --apply
ssh luxberry 'docker exec cosmetics-ai-bridge node main.js resync-orders'   # ghi đè đơn của chatbot theo order_db, giữ kênh
```

`resync-orders` đọc từng trang đơn qua TCP `order.get_sync_page` của order, ghi đè ngày, trạng thái, tiền, cách thanh
toán, dòng hàng (giữ `channel` của chatbot) rồi tính lại tổng chi và hạng của khách. `resync-products` gửi đồ thị theo
lô `AI_BRIDGE_KG_FLUSH_SIZE` (100) mã, mỗi lô chờ tối đa `AI_BRIDGE_CHATBOT_HTTP_TIMEOUT_MS` (300000 ms); chatbot chỉ tính
lại embedding của sản phẩm có nội dung đổi.

## 7. Dừng / bật VM

Từ máy local (IP tĩnh nên tắt rồi bật không phải sửa `~/.ssh/config` hay cấu hình pgAdmin):

```bash
bash tools/deploy/server.sh stop      # tắt máy; còn tốn tiền ổ đĩa và địa chỉ IP tĩnh
bash tools/deploy/server.sh start     # bật máy, chờ SSH, bật lại cloudflared, in các container đang chạy
bash tools/deploy/server.sh status
```

Sau khi VM chạy lại mọi container tự bật (`restart: unless-stopped`); trang web vào được sau 3-10 phút (chatbot nạp
model lâu nhất). Container nào chưa `Up` thì chạy `bash /opt/luxberry/backend/tools/deploy/up.sh` trên máy chủ (chạy lại
an toàn, bật cloudflared sau cùng, in trạng thái).

PostgreSQL, Neo4j, Kafka chịu được tắt đột ngột (tự khôi phục từ log), nhưng nên để Docker có thời gian dừng sạch:
thêm `"shutdown-timeout": 60` vào `/etc/docker/daemon.json`. **Không bao giờ** chạy `docker compose down -v` (xoá volume).

## 8. Cập nhật mã

Từ máy local, sau khi commit (thay đổi chưa commit làm script dừng; muốn đưa lên bản đã commit trong khi repo còn sửa dở thì
chạy từ một bản clone sạch ở đúng commit, với frontend / chatbot đặt `FRONTEND_DIR` / `CHATBOT_DIR` trỏ tới bản clone
đó; bản clone chatbot phải có tệp model thật: `git lfs pull`). Trước khi push lên GitHub luôn `git fetch` và so với `origin/develop/v2`, `origin/main`; PR đã gộp thì merge
`origin/main` vào nhánh trước.

```bash
bash tools/deploy/deploy.sh                 # cả ba repo
bash tools/deploy/deploy.sh frontend        # chỉ một phần: backend | frontend | chatbot
bash tools/deploy/deploy.sh --no-backup     # bỏ bước sao lưu database trên máy chủ
```

`deploy.sh` đẩy commit ở HEAD của từng repo thẳng tới máy chủ qua SSH, chép tệp model Git LFS của chatbot có nội dung
khác, rồi gọi `update.sh` trên máy chủ. `update.sh` sao lưu database (bỏ Neo4j để không dừng chatbot), build và bật lại
từng ứng dụng backend một, chạy `chatbot migrate`, build lại frontend (`NEXT_PUBLIC_*` nhúng lúc build), dọn image cũ.
Một lúc chỉ một lần cập nhật chạy. Mã đã ở trên máy chủ mà chỉ cần build và bật lại:

```bash
bash /opt/luxberry/backend/tools/deploy/update.sh [backend|frontend|chatbot] [--no-backup]
```

- Bản cập nhật **đổi entity** (thêm cột / bảng) của catalog, order, user-access, booking: sao lưu, đặt
  `<PREFIX>_SYNCHRONIZE=true` cho dịch vụ đó, `up -d` lại, kiểm tra, đặt lại `false`. Ngoại lệ: cột
  `banners.mobile_image_url` (ảnh điện thoại của banner) được catalog tự thêm lúc khởi động
  (`ADD COLUMN IF NOT EXISTS`, BannerService), không cần bật synchronize. Sau khi cập nhật bản có cột này, nạp ảnh hai
  khu "Có gì HOT?" / "Top bán chạy" một lần: `node tools/seed/home-banners.js --url <BFF_PUBLIC_URL> --dry-run`, xem
  lại rồi chạy không kèm `--dry-run`. Script đăng nhập bằng `SEED_ADMIN_EMAIL` / `SEED_ADMIN_PASSWORD` (biến môi trường,
  không có thì đọc `.env` của backend): đặt đúng tài khoản admin của production trước khi chạy.
- Đổi `.env.production`: `bash tools/deploy/up.sh` (compose tự tạo lại container có cấu hình đổi). Đổi `NEXT_PUBLIC_*`: build lại frontend.

## 9. Sao lưu và khôi phục

```bash
crontab -e      # người dùng deploy; 12:30 mỗi ngày theo giờ máy chủ, giữ 7 ngày, bỏ Neo4j để không dừng chatbot
30 12 * * * BACKUP_NEO4J=0 bash /opt/luxberry/backend/tools/deploy/backup.sh >> /opt/luxberry/backups/backup.log 2>&1
```

`backup.sh` ghi `/opt/luxberry/backups/<ngày_giờ>/`: `pg_dump -Fc` của 7 database + `SHA256SUMS`; chạy tay không kèm
`BACKUP_NEO4J=0` thì có thêm `neo4j.dump` (Neo4j dừng khoảng 30 giây). Mỗi lần `deploy.sh` / `update.sh` cũng sao lưu
trước khi cập nhật. Media ở R2 nên không nằm trong bản sao lưu. Nên chép thư mục này ra ngoài VM.

```bash
# Khôi phục về một bản sao lưu (NẠP ĐÈ; không đổi URL, không cần mật khẩu Keycloak cũ)
bash /opt/luxberry/backend/tools/deploy/import-data.sh /opt/luxberry/backups/<ngày_giờ> --no-fix-urls
bash /opt/luxberry/backend/tools/deploy/up.sh
```

## 10. Kiểm tra sau khi bật

- `https://luxberry.id.vn` mở được; đăng nhập email và Google; ảnh sản phẩm tải từ `https://luxberry.id.vn/api/v1/files/...`;
  `/policies/returns` và `/policies/privacy` có nội dung.
- Đặt một đơn chuyển khoản, giả lập / chuyển thật để SePay gọi webhook; nhận thư xác nhận qua Gmail.
- `https://luxberry.id.vn/api/v1/app` trả JSON của BFF; `https://luxberry.id.vn/api/address?q=quan 1` trả gợi ý địa chỉ của Next;
  `https://auth.luxberry.id.vn/realms/smart-cosmetics/.well-known/openid-configuration` có `issuer` bắt đầu bằng `https://auth.luxberry.id.vn`.
- Chatbot trả lời, link sản phẩm trỏ về `https://luxberry.id.vn/products/...`; hỏi "đơn hàng mới nhất của tôi" bằng tài
  khoản khách demo thì ra đúng đơn mới nhất (`get_my_orders` xếp đơn mới trước).
- `/admin/content` → Giao diện trang chủ: ô "LuxBerry có gì HOT?" 7/14, ô "Top bán chạy" 9/9 (đã chạy `home-banners.js`).
- Tổng quan `/admin`: donut phương thức thanh toán chỉ có COD và SePay (đơn mẫu đã chuẩn hoá); không còn đơn "Đã trả hàng".
- `docker ps` mọi container `Up` / `healthy`; log: `docker logs -f --tail=100 cosmetics-bff`.
