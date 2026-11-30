#!/usr/bin/env bash
# Cập nhật bản chạy thật trên MÁY CHỦ từ mã đang có trong /opt/luxberry/{backend,frontend,chatbot}.
# Mã được đưa lên bằng tools/deploy/deploy.sh (chạy ở máy local); script này chỉ build và bật lại.
#
#   tools/deploy/update.sh                      cả ba phần
#   tools/deploy/update.sh backend              chỉ backend (10 ứng dụng, bật lại từng cái một)
#   tools/deploy/update.sh frontend chatbot     chọn nhiều phần
#   tools/deploy/update.sh --no-backup ...      bỏ bước sao lưu database trước khi cập nhật
#
# Không xoá volume, không đụng dữ liệu. Bản cập nhật có đổi entity (thêm cột / bảng): xem mục 8 của
# docs/deploy-production.md (bật <PREFIX>_SYNCHRONIZE=true tạm thời).
set -euo pipefail
# shellcheck source=tools/deploy/_lib.sh
source "$(dirname "${BASH_SOURCE[0]}")/_lib.sh"

BACKUP=1
STAGES=()
for arg in "$@"; do
  case "$arg" in
    --no-backup) BACKUP=0 ;;
    backend | frontend | chatbot) STAGES+=("$arg") ;;
    all) STAGES=(backend chatbot frontend) ;;
    -h | --help)
      awk 'NR > 1 && /^#/ { print; next } NR > 1 { exit }' "${BASH_SOURCE[0]}"
      exit 0
      ;;
    *) die "Tham số không hợp lệ: $arg (backend | frontend | chatbot | all | --no-backup)" ;;
  esac
done
[ "${#STAGES[@]}" -gt 0 ] || STAGES=(backend chatbot frontend)

has_stage() {
  local stage
  for stage in "${STAGES[@]}"; do [ "$stage" = "$1" ] && return 0; done
  return 1
}

require_env_file "$BACKEND_DIR/.env.production"

# Một lúc chỉ một lần cập nhật: lần gọi sau chờ lần trước xong (hai lần build chồng nhau làm máy 4 CPU quá tải).
exec 9> "$BASE_DIR/.update.lock"
flock -n 9 || {
  log "đang có một lần cập nhật khác chạy: chờ nó xong"
  flock 9
}

ensure_networks

if [ "$BACKUP" = 1 ]; then
  log "sao lưu database trước khi cập nhật (bỏ Neo4j để không dừng chatbot)"
  BACKUP_NEO4J=0 bash "$BACKEND_DIR/tools/deploy/backup.sh"
fi

if has_stage backend; then
  log "backend: build (một lần cho cả 10 ứng dụng)"
  dc build bff
  for app in "${BACKEND_APPS[@]}"; do
    log "backend: bật lại $app"
    dc up -d --build --no-deps "$app"
  done
fi

if has_stage chatbot; then
  require_env_file "$CHATBOT_DIR/.env.production"
  log "chatbot: build, nâng schema, bật lại"
  dcc build api
  dcc run --rm --no-deps -T api chatbot migrate
  dcc up -d --wait --wait-timeout 1800 api
fi

if has_stage frontend; then
  require_env_file "$FRONTEND_DIR/.env.production"
  log "frontend: build và bật lại"
  dcf up -d --build --wait --wait-timeout 600
fi

log "dọn image và bộ đệm build cũ"
docker image prune -f > /dev/null
docker builder prune -f --filter 'until=24h' > /dev/null || true

log "trạng thái"
docker ps --format 'table {{.Names}}\t{{.Status}}' | sort
df -h / | tail -n 1
printf '\nXong. Kiểm tra: https://luxberry.id.vn\n'
