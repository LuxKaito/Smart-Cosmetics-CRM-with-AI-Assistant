#!/usr/bin/env bash
# Dọn dữ liệu thử trên MÁY CHỦ, chạy từ máy LOCAL (Git Bash, trong repo backend; hoặc tools\deploy\lux cleanup-prod ...):
#
#   bash tools/deploy/cleanup-prod.sh                               chạy thử: mọi tài khoản thử (in mã khách, số dòng)
#   bash tools/deploy/cleanup-prod.sh --apply                       xoá thật mọi tài khoản thử
#   bash tools/deploy/cleanup-prod.sh --email <địa chỉ>             chạy thử cho đúng một tài khoản (vd. khách demo)
#   bash tools/deploy/cleanup-prod.sh --email <địa chỉ> --confirm   xoá thật tài khoản đó
#   bash tools/deploy/cleanup-prod.sh --resync                      chỉ tính lại giá sản phẩm + resync-products
#
# Quy tắc chọn tài khoản là của tools/dev/cleanup-test-data.mjs (không bao giờ đụng KH0001–KH0400, ADMIN/STAFF; chế độ
# --email từ chối các tài khoản đó với mã thoát 2). Script:
#  1. mở đường hầm SSH riêng tới PostgreSQL backend (5434), PostgreSQL chatbot (5433), Keycloak (8180) của máy chủ, ở
#     các cổng local 25434 / 25433 / 28180 (khác tunnel.sh nên chạy được khi `lux tunnel` đang mở); đóng khi thoát;
#  2. đọc mật khẩu database, Keycloak, R2 từ .env.production của máy chủ qua SSH vào biến (không in, không ghi tệp);
#  3. chạy cleanup-test-data.mjs trên máy local qua đường hầm (forget_customer của chatbot chạy qua SSH);
#  4. sau khi XOÁ THẬT thành công: tính lại giá sản phẩm (variants-sellable.js --prices-only, trong container bff như
#     upsert-policy) rồi `resync-products` của ai-bridge, vì trả hàng về kho có thể đổi biến thể làm nguồn giá.
# Đổi máy chủ / cổng: SSH_HOST (mặc định luxberry), CLEANUP_PG_PORT, CLEANUP_BOT_PG_PORT, CLEANUP_KC_PORT.
set -euo pipefail
# shellcheck source=tools/deploy/_lib.sh
source "$(dirname "${BASH_SOURCE[0]}")/_lib.sh"

SSH_HOST="${SSH_HOST:-luxberry}"
REMOTE_ROOT=/opt/luxberry
PG_PORT="${CLEANUP_PG_PORT:-25434}"
BOT_PG_PORT="${CLEANUP_BOT_PG_PORT:-25433}"
KC_PORT="${CLEANUP_KC_PORT:-28180}"

# ---------- trên máy chủ (cleanup-prod.sh tự gọi qua SSH): tính lại giá, đồng bộ sang chatbot ----------
if [ "${1:-}" = --on-server-resync ]; then
  log 'Tính lại giá sản phẩm theo biến thể (variants-sellable.js --prices-only)'
  dc run --rm --no-deps -T "${DB_HOST_ENV[@]}" -v "$BACKEND_DIR/tools/seed:/app/seed-tools:ro" \
    bff node seed-tools/variants-sellable.js --prices-only
  log 'Đồng bộ sản phẩm sang chatbot (ai-bridge resync-products)'
  docker exec cosmetics-ai-bridge node main.js resync-products
  ok 'Đã tính lại giá và đồng bộ sang chatbot'
  exit 0
fi

resync_remote() {
  ssh "$SSH_HOST" "bash $REMOTE_ROOT/backend/tools/deploy/cleanup-prod.sh --on-server-resync"
}

if [ "${1:-}" = --resync ]; then
  [ $# -eq 1 ] || die '--resync không đi kèm tham số khác.'
  resync_remote
  exit 0
fi
if [ "${1:-}" = -h ] || [ "${1:-}" = --help ]; then
  awk 'NR > 1 && /^#/ { print; next } NR > 1 { exit }' "${BASH_SOURCE[0]}"
  exit 0
fi

# Xoá thật khi có --apply hoặc --confirm; tham số sai do cleanup-test-data.mjs từ chối (khi đó không chạy bước 4).
REAL=0
for arg in "$@"; do
  case "$arg" in --apply | --confirm) REAL=1 ;; esac
done

command -v node > /dev/null || die 'Cần Node.js trên máy local.'
# Bước 4 chạy bản cleanup-prod.sh trên máy chủ: chưa deploy thì dừng TRƯỚC khi xoá.
if [ "$REAL" = 1 ]; then
  ssh "$SSH_HOST" "grep -q -- --on-server-resync $REMOTE_ROOT/backend/tools/deploy/cleanup-prod.sh" 2> /dev/null ||
    die 'Máy chủ chưa có tools/deploy/cleanup-prod.sh: deploy backend trước (tools/deploy/deploy.sh backend).'
fi
[ -d "$BACKEND_DIR/node_modules/pg" ] || die 'Chưa cài thư viện (npm ci trong repo backend).'

# ---------- đọc bí mật của máy chủ vào biến (không in) ----------
log "Đọc cấu hình của máy chủ ($SSH_HOST)"
ENV_BACKEND="$(ssh "$SSH_HOST" "cat $REMOTE_ROOT/backend/.env.production")" || die "Không đọc được backend/.env.production trên $SSH_HOST."
ENV_CHATBOT="$(ssh "$SSH_HOST" "cat $REMOTE_ROOT/chatbot/.env.production")" || die "Không đọc được chatbot/.env.production trên $SSH_HOST."
# Giá trị của một khoá trong nội dung env ($1), dòng cuối cùng khai khoá đó.
val() { printf '%s\n' "$1" | { grep -E "^$2=" || true; } | tail -n 1 | cut -d= -f2- | tr -d '\r'; }

for prefix in USER_ACCESS ORDER CATALOG BOOKING; do
  export "${prefix}_DB_PORT=$PG_PORT"
  for key in NAME USERNAME PASSWORD; do
    export "${prefix}_DB_${key}=$(val "$ENV_BACKEND" "${prefix}_DB_${key}")"
  done
done
[ -n "$USER_ACCESS_DB_PASSWORD" ] || die 'Không thấy USER_ACCESS_DB_PASSWORD trong .env.production của máy chủ.'
export KEYCLOAK_HOST="http://localhost:$KC_PORT"
KEYCLOAK_REALM="$(val "$ENV_BACKEND" KEYCLOAK_REALM)"
KEYCLOAK_ADMIN="$(val "$ENV_BACKEND" KEYCLOAK_ADMIN)"
KEYCLOAK_ADMIN_PASSWORD="$(val "$ENV_BACKEND" KEYCLOAK_ADMIN_PASSWORD)"
export KEYCLOAK_REALM="${KEYCLOAK_REALM:-smart-cosmetics}" KEYCLOAK_ADMIN="${KEYCLOAK_ADMIN:-admin}" KEYCLOAK_ADMIN_PASSWORD
# R2 của máy chủ (hoá đơn PDF): ghi đè cả khoá rỗng để không lẫn bucket / thư mục của .env local.
for key in R2_ACCOUNT_ID R2_BUCKET R2_ACCESS_KEY_ID R2_SECRET_ACCESS_KEY R2_PREFIX; do
  export "$key=$(val "$ENV_BACKEND" "$key")"
done
# Tài khoản admin của PostgreSQL chatbot (docker-compose.prod.yml của chatbot: POSTGRES_USER admin); mã hoá cho URI.
BOT_PASSWORD="$(val "$ENV_CHATBOT" POSTGRES_PASSWORD)"
[ -n "$BOT_PASSWORD" ] || die 'Không thấy POSTGRES_PASSWORD trong chatbot/.env.production của máy chủ.'
BOT_PASSWORD="$(P="$BOT_PASSWORD" node -e 'process.stdout.write(encodeURIComponent(process.env.P))')"
export CLEANUP_BOT_POSTGRES_URI="postgresql://admin:${BOT_PASSWORD}@localhost:${BOT_PG_PORT}/smart_cosmetics"
export CLEANUP_BOT_LANGGRAPH_URI="postgresql://admin:${BOT_PASSWORD}@localhost:${BOT_PG_PORT}/langgraph"
export CLEANUP_SSH_HOST="$SSH_HOST"
unset ENV_BACKEND ENV_CHATBOT BOT_PASSWORD

# ---------- đường hầm SSH riêng, đóng khi thoát ----------
log "Mở đường hầm: PostgreSQL backend → localhost:$PG_PORT, PostgreSQL chatbot → localhost:$BOT_PG_PORT, Keycloak → localhost:$KC_PORT"
ssh -N -o ExitOnForwardFailure=yes -o ServerAliveInterval=30 \
  -L "$PG_PORT:127.0.0.1:5434" -L "$BOT_PG_PORT:127.0.0.1:5433" -L "$KC_PORT:127.0.0.1:8180" "$SSH_HOST" &
TUNNEL_PID=$!
trap 'kill "$TUNNEL_PID" 2> /dev/null || true' EXIT
port_open() { (exec 3<> "/dev/tcp/127.0.0.1/$1") 2> /dev/null; }
for _ in $(seq 1 30); do
  kill -0 "$TUNNEL_PID" 2> /dev/null || die "Đường hầm SSH không mở được (cổng $PG_PORT / $BOT_PG_PORT / $KC_PORT đang bận?)."
  port_open "$PG_PORT" && port_open "$BOT_PG_PORT" && port_open "$KC_PORT" && break
  sleep 1
done
port_open "$PG_PORT" && port_open "$BOT_PG_PORT" && port_open "$KC_PORT" || die 'Đường hầm SSH chưa sẵn sàng sau 30 giây.'
ok 'Đường hầm đã mở'

# ---------- dọn ----------
set +e
(cd "$BACKEND_DIR" && node tools/dev/cleanup-test-data.mjs "$@") 2>&1 | sed -E 's#postgresql://[^@]*@#postgresql://***@#g'
status=${PIPESTATUS[0]}
set -e
[ "$status" -eq 0 ] || exit "$status"

if [ "$REAL" = 1 ]; then
  resync_remote
fi
