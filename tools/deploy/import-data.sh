#!/usr/bin/env bash
# Nạp dữ liệu do tools/deploy/export-local-data.sh (hoặc tools/deploy/backup.sh, tools/dev/db-backup.mjs) tạo vào bản chạy
# thật trên MÁY CHỦ. NẠP ĐÈ dữ liệu đang có của các database trong thư mục đó.
#
#   tools/deploy/import-data.sh <thư mục> [--yes] [--no-neo4j] [--no-fix-urls]
#
# Cần trước: ba file .env.production đã điền; chưa cần bật gì (script tự bật các kho dữ liệu, tự build image còn thiếu).
# Các bước:
#   1. Kiểm SHA256SUMS (nếu có).
#   2. Backend: bật postgres, dừng Keycloak và 10 ứng dụng, pg_restore --clean từng database. Tài khoản database và mật
#      khẩu là của máy chủ (docker/postgres/init tạo từ .env.production); bản sao lưu chỉ mang dữ liệu + chủ sở hữu theo tên.
#   3. Keycloak: bật lại, chạy tools/deploy/keycloak-prod-urls.mjs (redirect URI, web origin, khoá client, mật khẩu quản
#      trị: đặt KEYCLOAK_ADMIN_PASSWORD_OLD trong .env.production = mật khẩu quản trị Keycloak của máy local).
#   4. Đổi gốc URL trong dữ liệu: OLD_BFF_URL (mặc định http://localhost:3300) → BFF_PUBLIC_URL và OLD_FRONTEND_URL
#      (mặc định http://localhost:3000) → FRONTEND_URL, bằng tools/deploy/rewrite-media-urls.mjs.
#   5. Chatbot: bật neo4j, postgres, redis; `chatbot migrate` (tạo role chatbot_ro / booking_rw / app_rw với mật khẩu của
#      máy chủ + database langgraph); pg_restore; `chatbot migrate` lần nữa (bản sao lưu cũ hơn mã thì nâng schema);
#      neo4j-admin database load.
# Xong thì bật tất cả: tools/deploy/up.sh, rồi ghi lại link sản phẩm bên chatbot:
#   docker exec cosmetics-ai-bridge node main.js resync-products
set -euo pipefail
# shellcheck source=tools/deploy/_lib.sh
source "$(dirname "${BASH_SOURCE[0]}")/_lib.sh"

YES=0
WITH_NEO4J=1
FIX_URLS=1
IN_DIR=""
for arg in "$@"; do
  case "$arg" in
    --yes | -y) YES=1 ;;
    --no-neo4j) WITH_NEO4J=0 ;;
    --no-fix-urls) FIX_URLS=0 ;;
    -h | --help)
      awk 'NR > 1 && /^#/ { print; next } NR > 1 { exit }' "${BASH_SOURCE[0]}"
      exit 0
      ;;
    -*) die "Tham số không hợp lệ: $arg" ;;
    *) IN_DIR="$arg" ;;
  esac
done
[ -n "$IN_DIR" ] && [ -d "$IN_DIR" ] || die "Dùng: import-data.sh <thư mục chứa các tệp .dump> [--yes] [--no-neo4j] [--no-fix-urls]"
IN_DIR="$(cd "$IN_DIR" && pwd)"

require_env_file "$BACKEND_DIR/.env.production"
HAS_BACKEND=0
HAS_CHATBOT=0
ls "$IN_DIR"/postgres__*.dump > /dev/null 2>&1 && HAS_BACKEND=1
ls "$IN_DIR"/chatbot-postgres__*.dump > /dev/null 2>&1 && HAS_CHATBOT=1
[ -f "$IN_DIR/neo4j.dump" ] || WITH_NEO4J=0
[ "$HAS_BACKEND" = 1 ] || [ "$HAS_CHATBOT" = 1 ] || [ "$WITH_NEO4J" = 1 ] || die "Không thấy tệp .dump nào trong $IN_DIR."
if [ "$HAS_CHATBOT" = 1 ] || [ "$WITH_NEO4J" = 1 ]; then require_env_file "$CHATBOT_DIR/.env.production"; fi

if [ "$YES" != 1 ]; then
  printf 'Sẽ NẠP ĐÈ dữ liệu bản chạy thật bằng các tệp trong %s. Gõ "yes" để tiếp tục: ' "$IN_DIR"
  read -r answer
  [ "$answer" = "yes" ] || die "Đã huỷ."
fi

FAILED=0

# 1. Kiểm tệp.
if [ -f "$IN_DIR/SHA256SUMS" ]; then
  log "kiểm SHA256SUMS"
  (cd "$IN_DIR" && sha256sum -c --quiet SHA256SUMS) || die "Tệp sao lưu hỏng hoặc đã bị sửa (sha256 không khớp)."
  ok "các tệp đúng sha256"
fi

ensure_networks

# 2. PostgreSQL của backend.
if [ "$HAS_BACKEND" = 1 ]; then
  log "backend: bật postgres, dừng Keycloak và các ứng dụng"
  dc up -d --wait --wait-timeout 300 postgres
  dc stop cloudflared "${BACKEND_APPS[@]}" keycloak > /dev/null 2>&1 || true
  log "backend: pg_restore"
  for file in "$IN_DIR"/postgres__*.dump; do
    database="$(basename "$file" .dump)"
    database="${database#postgres__}"
    restore_database "$PG_CONTAINER" "$database" "$file" || FAILED=$((FAILED + 1))
  done

  # 3. Keycloak.
  if [ -f "$IN_DIR/postgres__keycloak_db.dump" ]; then
    log "Keycloak: bật lại và đưa cấu hình client về địa chỉ thật"
    dc up -d --wait --wait-timeout 600 keycloak
    dc run --rm --no-deps -T -v "$BACKEND_DIR/tools/deploy:/app/deploy-tools:ro" bff \
      node deploy-tools/keycloak-prod-urls.mjs || {
      FAILED=$((FAILED + 1))
      warn "keycloak-prod-urls.mjs chưa chạy được (xem thông báo trên); sửa rồi chạy lại riêng lệnh đó."
    }
  fi

  # 4. Gốc URL trong dữ liệu.
  if [ "$FIX_URLS" = 1 ]; then
    bff_url="$(env_value "$BACKEND_DIR/.env.production" BFF_PUBLIC_URL)"
    frontend_url="$(env_value "$BACKEND_DIR/.env.production" FRONTEND_URL)"
    old_bff_url="${OLD_BFF_URL:-http://localhost:3300}"
    old_frontend_url="${OLD_FRONTEND_URL:-http://localhost:3000}"
    log "đổi gốc URL trong dữ liệu: $old_bff_url → $bff_url, $old_frontend_url → $frontend_url"
    dc run --rm --no-deps -T "${DB_HOST_ENV[@]}" -v "$BACKEND_DIR/tools/deploy:/app/deploy-tools:ro" bff \
      node deploy-tools/rewrite-media-urls.mjs --from "$old_bff_url" --to "$bff_url" || FAILED=$((FAILED + 1))
    dc run --rm --no-deps -T "${DB_HOST_ENV[@]}" -v "$BACKEND_DIR/tools/deploy:/app/deploy-tools:ro" bff \
      node deploy-tools/rewrite-media-urls.mjs --from "$old_frontend_url" --to "$frontend_url" || FAILED=$((FAILED + 1))
  fi
fi

# 5. Chatbot.
if [ "$HAS_CHATBOT" = 1 ] || [ "$WITH_NEO4J" = 1 ]; then
  log "chatbot: bật neo4j, postgres, redis; dừng api"
  dcc up -d --wait --wait-timeout 600 neo4j postgres redis
  dcc stop api > /dev/null 2>&1 || true
fi

if [ "$HAS_CHATBOT" = 1 ]; then
  log "chatbot: migrate (tạo role + database langgraph)"
  dcc run --rm --no-deps -T api chatbot migrate
  log "chatbot: pg_restore"
  for file in "$IN_DIR"/chatbot-postgres__*.dump; do
    database="$(basename "$file" .dump)"
    database="${database#chatbot-postgres__}"
    restore_database "$CHATBOT_PG_CONTAINER" "$database" "$file" || FAILED=$((FAILED + 1))
  done
  log "chatbot: migrate lần nữa (nâng schema nếu bản sao lưu cũ hơn mã)"
  dcc run --rm --no-deps -T api chatbot migrate || FAILED=$((FAILED + 1))
fi

if [ "$WITH_NEO4J" = 1 ]; then
  volume="$(neo4j_volume)"
  image="$(neo4j_image)"
  [ -n "$volume" ] && [ -n "$image" ] || die "Không đọc được volume / image của Neo4j."
  log "Neo4j: dừng, nạp neo4j.dump, bật lại"
  docker stop "$NEO4J_CONTAINER" > /dev/null
  trap 'docker start "$NEO4J_CONTAINER" > /dev/null || true' EXIT
  docker run --rm -v "$volume:/data" -v "$IN_DIR:/backup:ro" --entrypoint neo4j-admin "$image" \
    database load neo4j --from-path=/backup --overwrite-destination=true || FAILED=$((FAILED + 1))
  docker start "$NEO4J_CONTAINER" > /dev/null
  trap - EXIT
  ok "Neo4j"
fi

if [ "$FAILED" -gt 0 ]; then
  die "Có $FAILED phần chưa nạp được (xem các dòng ⚠ / ✗ ở trên). Sửa rồi chạy lại; chưa nên bật ứng dụng."
fi
cat << EOF

Xong. Bước tiếp theo:
  1. Bật tất cả:                        bash $BACKEND_DIR/tools/deploy/up.sh
  2. Ghi lại link sản phẩm bên chatbot: docker exec cosmetics-ai-bridge node main.js resync-products
  3. Xoá KEYCLOAK_ADMIN_PASSWORD_OLD khỏi $BACKEND_DIR/.env.production (nếu đã đặt).
EOF
