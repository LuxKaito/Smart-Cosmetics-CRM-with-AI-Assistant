# Triển khai LuxBerry lên máy chủ (GCP VM + Cloudflare Tunnel)

Một máy Ubuntu 24.04 (4 vCPU, 16 GB RAM + 4 GB swap) chạy cả ba repo bằng Docker Compose. Không cổng nào mở ra
Internet: đường vào duy nhất là Cloudflare Tunnel.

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

| Repo                     | Thư mục trên VM          | Nhánh        | File compose               | File cấu hình     |
| ------------------------ | ------------------------ | ------------ | -------------------------- | ----------------- |
| Smart-Cosmetics-Backend  | `/opt/luxberry/backend`  | `develop/v2` | `docker-compose.prod.yaml` | `.env.production` |
| Smart-Cosmetics-Frontend | `/opt/luxberry/frontend` | `develop/v2` | `docker-compose.prod.yml`  | `.env.production` |
| smart-cosmetics-chatbot  | `/opt/luxberry/chatbot`  | `main`       | `docker-compose.prod.yml`  | `.env.production` |

Trần bộ nhớ (limit, không phải mức dùng thật): backend 7,0 GB, chatbot 8,1 GB (api 5 GB, Neo4j 2 GB), frontend 0,75 GB.
Mức dùng thật ước khoảng 8-9 GB.

**Luôn kèm `--env-file .env.production` trong mọi lệnh compose** (`env_file:` chỉ đưa biến vào container, không điền
`${...}` của file compose). Các script trong `tools/deploy/` đã làm sẵn việc này.

## 2. Cần trước

- VM: Docker 29 + Compose v5, người dùng `deploy` thuộc nhóm `docker`, đĩa từ 50 GB (image chatbot có PyTorch khoảng
  8 GB, model embedding 2,2 GB). Tường lửa GCP chỉ cần SSH; **không** mở 80/443.
- Tên miền `luxberry.id.vn` đã ở Cloudflare; tài khoản Cloudflare Zero Trust (gói miễn phí).
- Trên máy local: bản đang chạy bằng Docker (`npm run docker:start:everything`) nếu muốn chuyển dữ liệu.

```bash
# Trên VM (một lần)
sudo timedatectl set-timezone Asia/Ho_Chi_Minh
sudo apt-get update && sudo apt-get install -y git git-lfs
sudo mkdir -p /opt/luxberry/backups && sudo chown -R deploy:deploy /opt/luxberry
cd /opt/luxberry
git clone -b develop/v2 <url-backend>  backend
git clone -b develop/v2 <url-frontend> frontend
git clone -b main       <url-chatbot>  chatbot
cd chatbot && git lfs install && git lfs pull && cd ..   # model ONNX phân tích da nằm trong Git LFS
```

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

Zero Trust → Networks → Tunnels → Create a tunnel (Cloudflared) → chép token vào `TUNNEL_TOKEN` của backend. Thêm
Public Hostname theo đúng thứ tự (dòng có path đứng TRÊN dòng bắt mọi thứ; Path là biểu thức chính quy):

| #   | Hostname              | Path                     | Service                | Ghi chú                                                            |
| --- | --------------------- | ------------------------ | ---------------------- | ------------------------------------------------------------------ |
| 1   | `luxberry.id.vn`      | `^/api/v1/`              | `http://bff:3300`      | API, webhook SePay, tệp `/api/v1/files/*`, chatbot `/api/v1/ai/*`  |
| 2   | `luxberry.id.vn`      | (trống)                  | `http://frontend:3000` | Website; gồm cả `/api/address`, `/api/revalidate/content` của Next |
| 3   | `auth.luxberry.id.vn` | `^/(realms\|resources)/` | `http://keycloak:8080` | Trang đăng nhập Google qua Keycloak; không lộ `/admin`             |

- Nếu bảng điều khiển không nhận `^/api/v1/`, dùng dạng `api/v1/.*` (và `(realms|resources)/.*`). Kiểm tra sau khi bật:
  `https://luxberry.id.vn/api/v1/app` phải do BFF trả (JSON), `https://luxberry.id.vn/api/address?q=quan 1` phải do Next trả.
- Dòng 3 vẫn mở `/realms/master/*` (điểm đăng nhập của tài khoản quản trị Keycloak) ra Internet; chỉ trang `/admin` là
  không công khai. Đặt `KEYCLOAK_ADMIN_PASSWORD` thật mạnh.
- **Không** dùng path `/api/*` cho BFF: frontend có route riêng `/api/address` (gợi ý địa chỉ) và `/api/revalidate/content`.
- Chatbot, Neo4j, PostgreSQL, Redis, Kafka không có hostname công khai: chatbot chỉ đi qua BFF.
- Nên thêm WAF custom rule (Security → WAF) chặn `/api/v1/internal/*` (chỉ chatbot gọi trong mạng Docker) và
  `/api/v1/docs*` (Swagger).

## 5. Bật lần đầu

### 5a. Chuyển dữ liệu từ máy local (khuyến nghị)

```bash
# Máy local (Git Bash), trong Smart-Cosmetics-Backend
bash tools/deploy/export-local-data.sh                       # → ./deploy-export (Neo4j dừng khoảng 30 giây)
scp -r deploy-export deploy@<VM>:/opt/luxberry/deploy-export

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

> **Thư thật tới khách trong dữ liệu chuyển lên.** Bản chạy thật gửi thư qua Gmail (không còn Mailpit). Nếu dữ liệu local
> có email của người thật, ngay khi `mail` và `booking` chạy, thư nhắc lịch hẹn (quét 15 phút một lần), thư trong hàng đợi
> gửi lại và các dòng `notification_outbox` còn chờ sẽ được gửi đi. Trước khi chạy `up.sh`: kiểm các lịch hẹn sắp tới và
> outbox còn chờ trong `booking_db`, hoặc dọn dữ liệu thử trên máy local trước khi xuất (`npm run data:cleanup-test`).

Xem trước việc đổi URL mà không ghi:

```bash
cd /opt/luxberry/backend
docker compose -f docker-compose.prod.yaml --env-file .env.production run --rm --no-deps -T \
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
| Google Cloud Console → OAuth client                        | Authorized redirect URI: `https://auth.luxberry.id.vn/realms/smart-cosmetics/broker/google/endpoint`; JavaScript origin: `https://auth.luxberry.id.vn`. Giữ URI localhost cũ nếu còn chạy local.                                                                                                                                                                             |
| my.sepay.vn → Webhooks                                     | URL `https://luxberry.id.vn/api/v1/webhooks/sepay`, chứng thực API Key = `SEPAY_WEBHOOK_KEY`                                                                                                                                                                                                                                                                                 |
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

Trang quản trị Keycloak không công khai: `ssh -L 8180:127.0.0.1:8180 deploy@<VM>` rồi mở `http://localhost:8180/admin`.
PostgreSQL tương tự qua `127.0.0.1:5434`.

## 7. Dừng / bật VM

```bash
# Trước khi dừng VM: cắt đường vào để không còn yêu cầu dở dang, rồi dừng VM (GCP Console hoặc sudo poweroff).
cd /opt/luxberry/backend
docker compose -f docker-compose.prod.yaml --env-file .env.production stop cloudflared

# Sau khi VM chạy lại: mọi container tự bật (restart: unless-stopped) trừ container đã dừng tay. Luôn chạy:
bash /opt/luxberry/backend/tools/deploy/up.sh      # chạy lại an toàn; bật cloudflared sau cùng, in trạng thái
```

PostgreSQL, Neo4j, Kafka chịu được tắt đột ngột (tự khôi phục từ log), nhưng nên để Docker có thời gian dừng sạch:
thêm `"shutdown-timeout": 60` vào `/etc/docker/daemon.json`. **Không bao giờ** chạy `docker compose down -v` (xoá volume).

## 8. Cập nhật mã

```bash
bash /opt/luxberry/backend/tools/deploy/backup.sh             # sao lưu trước

cd /opt/luxberry/backend && git pull
DC="docker compose -f docker-compose.prod.yaml --env-file .env.production"
$DC build bff                                                 # stage build dùng chung: biên dịch cả 10 ứng dụng một lần
for s in user-access catalog order media pdf-generator mail ai-bridge booking authorizer bff; do
  $DC up -d --build --no-deps "$s"                            # từng dịch vụ một, dịch vụ khác vẫn chạy
done

cd /opt/luxberry/frontend && git pull
docker compose -f docker-compose.prod.yml --env-file .env.production up -d --build   # NEXT_PUBLIC_* nhúng lúc build

cd /opt/luxberry/chatbot && git pull && git lfs pull
DCC="docker compose -f docker-compose.prod.yml --env-file .env.production"
$DCC build api && $DCC run --rm --no-deps -T api chatbot migrate && $DCC up -d api

docker image prune -f                                         # dọn image cũ
```

- Bản cập nhật **đổi entity** (thêm cột / bảng) của catalog, order, user-access, booking: sao lưu, đặt
  `<PREFIX>_SYNCHRONIZE=true` cho dịch vụ đó, `up -d` lại, kiểm tra, đặt lại `false`.
- Đổi `.env.production`: `bash tools/deploy/up.sh` (compose tự tạo lại container có cấu hình đổi). Đổi `NEXT_PUBLIC_*`: build lại frontend.

## 9. Sao lưu và khôi phục

```bash
crontab -e      # người dùng deploy; 03:15 mỗi đêm, giữ 7 ngày
15 3 * * * bash /opt/luxberry/backend/tools/deploy/backup.sh >> /opt/luxberry/backups/backup.log 2>&1
```

`backup.sh` ghi `/opt/luxberry/backups/<ngày_giờ>/`: `pg_dump -Fc` của 7 database + `neo4j.dump` (Neo4j dừng khoảng 30
giây; `BACKUP_NEO4J=0` để bỏ) + `SHA256SUMS`. Media ở R2 nên không nằm trong bản sao lưu. Nên chép thư mục này ra ngoài VM.

```bash
# Khôi phục về một bản sao lưu (NẠP ĐÈ; không đổi URL, không cần mật khẩu Keycloak cũ)
bash /opt/luxberry/backend/tools/deploy/import-data.sh /opt/luxberry/backups/<ngày_giờ> --no-fix-urls
bash /opt/luxberry/backend/tools/deploy/up.sh
```

## 10. Kiểm tra sau khi bật

- `https://luxberry.id.vn` mở được; đăng nhập email và Google; ảnh sản phẩm tải từ `https://luxberry.id.vn/api/v1/files/...`.
- Đặt một đơn chuyển khoản, giả lập / chuyển thật để SePay gọi webhook; nhận thư xác nhận qua Gmail.
- `https://luxberry.id.vn/api/v1/app` trả JSON của BFF; `https://luxberry.id.vn/api/address?q=quan 1` trả gợi ý địa chỉ của Next;
  `https://auth.luxberry.id.vn/realms/smart-cosmetics/.well-known/openid-configuration` có `issuer` bắt đầu bằng `https://auth.luxberry.id.vn`.
- Chatbot trả lời, link sản phẩm trỏ về `https://luxberry.id.vn/products/...`.
- `docker ps` mọi container `Up` / `healthy`; log: `docker logs -f --tail=100 cosmetics-bff`.
