#!/usr/bin/env bash
# Bật / tắt máy chủ Google Cloud từ máy LOCAL. Chạy trong Git Bash:
#
#   bash tools/deploy/server.sh status      trạng thái của máy
#   bash tools/deploy/server.sh start       bật máy, chờ SSH sẵn sàng, in các container đang chạy
#   bash tools/deploy/server.sh stop        tắt máy (còn tốn tiền ổ đĩa và địa chỉ IP tĩnh)
#
# Máy dùng địa chỉ IP tĩnh (`luxberry-ip`), nên tắt rồi bật không đổi IP: `Host luxberry` trong ~/.ssh/config, pgAdmin,
# Termius giữ nguyên cấu hình. Trang web đi qua Cloudflare Tunnel, không phụ thuộc IP.
#
# Đổi máy / cấu hình: SERVER_NAME, GCLOUD_CONFIG (cấu hình gcloud đã đăng nhập đúng tài khoản và project), SSH_HOST.
set -euo pipefail

SERVER_NAME="${SERVER_NAME:-luxberry-prod}"
GCLOUD_CONFIG="${GCLOUD_CONFIG:-luxberry}"
SSH_HOST="${SSH_HOST:-luxberry}"

# gcloud đôi khi rớt kết nối giữa chừng: thử lại vài lần trước khi báo lỗi.
g() {
  local attempt
  for attempt in 1 2 3; do
    gcloud --configuration="$GCLOUD_CONFIG" "$@" && return 0
    sleep 3
  done
  return 1
}
status() { g compute instances describe "$SERVER_NAME" --format='value(status)'; }

wait_ssh() {
  local i
  for i in $(seq 1 30); do
    if ssh -o StrictHostKeyChecking=accept-new -o ConnectTimeout=8 "$SSH_HOST" true 2> /dev/null; then return 0; fi
    sleep 5
  done
  return 1
}

case "${1:-status}" in
  status)
    echo "Trạng thái: $(status)"
    ;;
  start)
    [ "$(status)" = RUNNING ] || g compute instances start "$SERVER_NAME" --quiet
    echo "Chờ SSH sẵn sàng..."
    wait_ssh || { echo "Chưa SSH được; thử lại sau ít phút: ssh $SSH_HOST" >&2; exit 1; }
    # Container từng bị dừng tay (vd. cloudflared) không tự bật theo restart: unless-stopped: bật lại đường vào cho chắc.
    ssh "$SSH_HOST" 'docker start cosmetics-tunnel > /dev/null 2>&1 || true'
    ssh "$SSH_HOST" 'docker ps --format "{{.Names}}\t{{.Status}}" | sort'
    echo "Máy đã bật. Các dịch vụ tự khởi động; trang web vào được sau 3-10 phút (chatbot nạp model lâu nhất)."
    ;;
  stop)
    [ "$(status)" != RUNNING ] || g compute instances stop "$SERVER_NAME" --quiet
    echo "Trạng thái: $(status). Khi tắt còn tốn tiền ổ đĩa và địa chỉ IP tĩnh."
    ;;
  -h | --help)
    awk 'NR > 1 && /^#/ { print; next } NR > 1 { exit }' "${BASH_SOURCE[0]}"
    ;;
  *)
    echo "Dùng: bash tools/deploy/server.sh status | start | stop" >&2
    exit 1
    ;;
esac
