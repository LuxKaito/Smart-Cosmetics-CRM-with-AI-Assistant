#!/usr/bin/env bash
# Bật / tắt máy chủ Google Cloud từ máy LOCAL và tự cập nhật địa chỉ IP cho SSH. Chạy trong Git Bash:
#
#   bash tools/deploy/server.sh status      trạng thái và IP hiện tại
#   bash tools/deploy/server.sh start       bật máy, chờ SSH sẵn sàng, ghi IP mới vào ~/.ssh/config (Host luxberry)
#   bash tools/deploy/server.sh stop        tắt máy (chỉ còn tốn tiền ổ đĩa)
#   bash tools/deploy/server.sh ip          chỉ cập nhật IP trong ~/.ssh/config (khi đã bật máy trên trang Google Cloud)
#
# IP của máy là IP tạm: có thể đổi sau mỗi lần tắt rồi bật. Trang web không phụ thuộc IP (đi qua Cloudflare Tunnel); chỉ
# SSH, VS Code Remote-SSH và tools/deploy/deploy.sh dùng nó, và cả ba đọc Host luxberry trong ~/.ssh/config.
# Termius giữ địa chỉ riêng: sửa ô Address theo IP script in ra.
#
# Đổi máy / cấu hình: SERVER_NAME, GCLOUD_CONFIG (cấu hình gcloud đã đăng nhập đúng tài khoản và project), SSH_HOST.
set -euo pipefail

SERVER_NAME="${SERVER_NAME:-luxberry-prod}"
GCLOUD_CONFIG="${GCLOUD_CONFIG:-luxberry}"
SSH_HOST="${SSH_HOST:-luxberry}"
SSH_CONFIG="$HOME/.ssh/config"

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
current_ip() { g compute instances describe "$SERVER_NAME" --format='value(networkInterfaces[0].accessConfigs[0].natIP)'; }

# Ghi IP vào dòng HostName của khối "Host $SSH_HOST" (các khối khác giữ nguyên).
write_ip() {
  local ip="$1" tmp
  [ -n "$ip" ] || { echo "Máy chưa có IP (đang tắt?)." >&2; return 1; }
  grep -q "^Host $SSH_HOST\$" "$SSH_CONFIG" 2> /dev/null || {
    printf '\nHost %s\n  HostName %s\n  User deploy\n  IdentityFile ~/.ssh/luxberry_gcp\n' "$SSH_HOST" "$ip" >> "$SSH_CONFIG"
    echo "Đã thêm Host $SSH_HOST ($ip) vào $SSH_CONFIG"
    return 0
  }
  tmp="$(mktemp)"
  awk -v host="$SSH_HOST" -v ip="$ip" '
    /^Host[ \t]/ { inside = ($2 == host) }
    inside && /^[ \t]*HostName[ \t]/ { sub(/HostName[ \t]+.*/, "HostName " ip) }
    { print }' "$SSH_CONFIG" > "$tmp"
  cat "$tmp" > "$SSH_CONFIG"
  rm -f "$tmp"
  echo "IP của máy chủ: $ip (đã ghi vào Host $SSH_HOST; Termius: sửa ô Address nếu khác)"
}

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
    echo "Trạng thái: $(status) · IP: $(current_ip || true)"
    ;;
  ip)
    write_ip "$(current_ip)"
    ;;
  start)
    [ "$(status)" = RUNNING ] || g compute instances start "$SERVER_NAME" --quiet
    write_ip "$(current_ip)"
    echo "Chờ SSH sẵn sàng..."
    wait_ssh || { echo "Chưa SSH được; thử lại sau ít phút: ssh $SSH_HOST" >&2; exit 1; }
    # Container từng bị dừng tay (vd. cloudflared) không tự bật theo restart: unless-stopped: bật lại đường vào cho chắc.
    ssh "$SSH_HOST" 'docker start cosmetics-tunnel > /dev/null 2>&1 || true'
    ssh "$SSH_HOST" 'docker ps --format "{{.Names}}\t{{.Status}}" | sort'
    echo "Máy đã bật. Các dịch vụ tự khởi động; trang web vào được sau 3-10 phút (chatbot nạp model lâu nhất)."
    ;;
  stop)
    [ "$(status)" != RUNNING ] || g compute instances stop "$SERVER_NAME" --quiet
    echo "Trạng thái: $(status). Khi tắt chỉ còn tốn tiền ổ đĩa."
    ;;
  -h | --help)
    sed -n '2,13p' "${BASH_SOURCE[0]}"
    ;;
  *)
    echo "Dùng: bash tools/deploy/server.sh status | start | stop | ip" >&2
    exit 1
    ;;
esac
