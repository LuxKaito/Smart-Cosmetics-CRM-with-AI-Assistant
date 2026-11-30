#!/usr/bin/env bash
# Bật bản chạy thật của LuxBerry trên máy chủ theo đúng thứ tự:
#   mạng Docker → hạ tầng (PostgreSQL, Redis, Kafka, Keycloak; chờ healthy) → 10 ứng dụng backend → chatbot → frontend
#   → cloudflared (mở đường vào từ Internet sau cùng).
#
#   tools/deploy/up.sh                    bật tất cả (image chưa có thì tự build)
#   tools/deploy/up.sh --build            build lại image từ mã hiện tại rồi bật
#   tools/deploy/up.sh infra              chỉ một / vài chặng: infra backend chatbot frontend tunnel
#
# Chạy lại an toàn: container đang chạy đúng cấu hình được giữ nguyên. Không bao giờ xoá volume.
# Máy chủ vừa khởi động lại thì KHÔNG cần chạy script: mọi container có restart: unless-stopped.
set -euo pipefail
# shellcheck source=tools/deploy/_lib.sh
source "$(dirname "${BASH_SOURCE[0]}")/_lib.sh"

BUILD=()
STAGES=()
for arg in "$@"; do
  case "$arg" in
    --build) BUILD=(--build) ;;
    infra | backend | chatbot | frontend | tunnel) STAGES+=("$arg") ;;
    -h | --help)
      awk 'NR > 1 && /^#/ { print; next } NR > 1 { exit }' "${BASH_SOURCE[0]}"
      exit 0
      ;;
    *) die "Tham số không hợp lệ: $arg (infra | backend | chatbot | frontend | tunnel | --build)" ;;
  esac
done
[ "${#STAGES[@]}" -gt 0 ] || STAGES=(infra backend chatbot frontend tunnel)

has_stage() {
  local stage
  for stage in "${STAGES[@]}"; do [ "$stage" = "$1" ] && return 0; done
  return 1
}

require_env_file "$BACKEND_DIR/.env.production"
if has_stage chatbot; then require_env_file "$CHATBOT_DIR/.env.production"; fi
if has_stage frontend; then require_env_file "$FRONTEND_DIR/.env.production"; fi

log "mạng Docker"
ensure_networks

if has_stage infra; then
  log "hạ tầng: postgres, redis, kafka, keycloak (chờ healthy; Keycloak lần đầu mất 1-3 phút)"
  dc up -d --wait --wait-timeout 600 postgres redis kafka keycloak
fi

if has_stage backend; then
  log "10 ứng dụng backend"
  dc up -d "${BUILD[@]}" --wait --wait-timeout 600 "${BACKEND_APPS[@]}"
fi

if has_stage chatbot; then
  log "chatbot (lần đầu tải model embedding khoảng 2,2 GB và nạp trên CPU: có thể mất 10-15 phút)"
  dcc up -d "${BUILD[@]}" --wait --wait-timeout 1800
fi

if has_stage frontend; then
  log "frontend"
  dcf up -d "${BUILD[@]}" --wait --wait-timeout 600
fi

if has_stage tunnel; then
  log "cloudflared (đường vào từ Internet)"
  dc up -d cloudflared
fi

log "trạng thái"
docker ps --format 'table {{.Names}}\t{{.Status}}' | sort
printf '\nXong. Kiểm tra: https://luxberry.id.vn  ·  log: docker logs -f --tail=100 cosmetics-bff\n'
