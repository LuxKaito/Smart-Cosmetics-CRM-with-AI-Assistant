#!/usr/bin/env bash
# Xuất toàn bộ dữ liệu của bản LOCAL (đang chạy bằng Docker trên máy phát triển) ra một thư mục để chuyển lên máy chủ.
# Chạy trong Git Bash (Windows) hoặc bash (Linux / macOS), từ gốc repo backend:
#
#   bash tools/deploy/export-local-data.sh                 -> ./deploy-export   (đã có trong .gitignore)
#   bash tools/deploy/export-local-data.sh <thư mục>       -> thư mục chỉ định
#   bash tools/deploy/export-local-data.sh --no-neo4j      -> bỏ knowledge graph (khỏi phải dừng Neo4j khoảng 30 giây)
#
# Gồm (cùng cách đặt tên với tools/dev/db-backup.mjs):
#   postgres__<db>.dump           catalog_db, order_db, user_access_db, booking_db, keycloak_db  (cosmetics-postgres)
#   chatbot-postgres__<db>.dump   smart_cosmetics, langgraph                                      (cosmetics-chatbot-postgres)
#   neo4j.dump                    knowledge graph + trí nhớ dài hạn của chatbot (neo4j-admin database dump; bản Community
#                                 chỉ dump được khi database tắt nên Neo4j bị dừng tạm rồi bật lại)
#   SHA256SUMS                    để tools/deploy/import-data.sh kiểm tệp trên máy chủ
# KHÔNG có tệp media: ảnh, hoá đơn PDF nằm trên Cloudflare R2 (bucket dùng chung, máy chủ dùng lại đúng R2_* và R2_PREFIX),
# trong database chỉ có URL; phần gốc http://localhost:3300 được đổi trên máy chủ bằng tools/deploy/rewrite-media-urls.mjs.
#
# Tệp xuất CÓ dữ liệu khách hàng, mật khẩu đã băm và khoá client của Keycloak: chỉ chép qua kênh an toàn (scp / rsync qua SSH).
set -euo pipefail
# shellcheck source=tools/deploy/_lib.sh
source "$(dirname "${BASH_SOURCE[0]}")/_lib.sh"

BACKEND_COMMIT="$(git -C "$BACKEND_DIR" rev-parse --short HEAD 2> /dev/null || echo unknown)"

# Git Bash tự đổi tham số dạng /đường/dẫn thành đường dẫn Windows: tắt để đường dẫn TRONG container giữ nguyên.
export MSYS_NO_PATHCONV=1
export MSYS2_ARG_CONV_EXCL='*'

WITH_NEO4J=1
OUT_DIR=""
for arg in "$@"; do
  case "$arg" in
    --no-neo4j) WITH_NEO4J=0 ;;
    -h | --help)
      awk 'NR > 1 && /^#/ { print; next } NR > 1 { exit }' "${BASH_SOURCE[0]}"
      exit 0
      ;;
    -*) die "Tham số không hợp lệ: $arg" ;;
    *) OUT_DIR="$arg" ;;
  esac
done
OUT_DIR="${OUT_DIR:-$BACKEND_DIR/deploy-export}"
mkdir -p "$OUT_DIR"
OUT_DIR="$(cd "$OUT_DIR" && pwd)"

is_running "$PG_CONTAINER" || die "Container $PG_CONTAINER chưa chạy (npm run docker:start:everything)."
is_running "$CHATBOT_PG_CONTAINER" || die "Container $CHATBOT_PG_CONTAINER chưa chạy (npm run docker:start:everything)."

log "PostgreSQL của backend ($PG_CONTAINER)"
for database in "${BACKEND_DBS[@]}"; do
  dump_database "$PG_CONTAINER" "$database" "$OUT_DIR/postgres__$database.dump"
  ok "$database ($(du -h "$OUT_DIR/postgres__$database.dump" | cut -f1))"
done

log "PostgreSQL của chatbot ($CHATBOT_PG_CONTAINER)"
for database in "${CHATBOT_DBS[@]}"; do
  dump_database "$CHATBOT_PG_CONTAINER" "$database" "$OUT_DIR/chatbot-postgres__$database.dump"
  ok "$database ($(du -h "$OUT_DIR/chatbot-postgres__$database.dump" | cut -f1))"
done

if [ "$WITH_NEO4J" = 1 ]; then
  is_running "$NEO4J_CONTAINER" || die "Container $NEO4J_CONTAINER chưa chạy (hoặc thêm --no-neo4j)."
  volume="$(neo4j_volume)"
  image="$(neo4j_image)"
  [ -n "$volume" ] && [ -n "$image" ] || die "Không đọc được volume / image của Neo4j."
  log "Neo4j: dừng tạm để dump"
  docker stop "$NEO4J_CONTAINER" > /dev/null
  # Dù dump lỗi vẫn bật lại Neo4j.
  trap 'docker start "$NEO4J_CONTAINER" > /dev/null || true' EXIT
  docker run --rm -v "$volume:/data" -v "$(docker_path "$OUT_DIR"):/backup" --entrypoint neo4j-admin "$image" \
    database dump neo4j --to-path=/backup --overwrite-destination=true
  docker start "$NEO4J_CONTAINER" > /dev/null
  trap - EXIT
  [ -s "$OUT_DIR/neo4j.dump" ] || die "Không thấy $OUT_DIR/neo4j.dump."
  ok "neo4j.dump ($(du -h "$OUT_DIR/neo4j.dump" | cut -f1)), đã bật lại Neo4j"
fi

log "SHA256SUMS"
(cd "$OUT_DIR" && sha256sum -- *.dump > SHA256SUMS)
echo "$BACKEND_COMMIT" > "$OUT_DIR/BACKEND_COMMIT"

cat << EOF

Xong: $OUT_DIR
Chép lên máy chủ (ví dụ):
  scp -r "$OUT_DIR" luxberry:/opt/luxberry/deploy-export
Trên máy chủ:
  bash /opt/luxberry/backend/tools/deploy/import-data.sh /opt/luxberry/deploy-export
Media không cần chép: tệp nằm trên Cloudflare R2.
EOF
