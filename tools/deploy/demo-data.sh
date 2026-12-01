#!/usr/bin/env bash
# Làm mới dữ liệu demo trên MÁY CHỦ, chạy từ máy LOCAL (Git Bash, trong repo backend; hoặc tools\deploy\lux demo-data ...):
#
#   bash tools/deploy/demo-data.sh shift-dates [--apply]                 dời 1.429 đơn mẫu tới sát hiện tại
#   bash tools/deploy/demo-data.sh history --email <địa chỉ> [--apply]   thêm lịch sử đơn 3 tháng cho khách demo
#   bash tools/deploy/demo-data.sh restock [--apply]                     đặt lại tồn kho phân loại như cửa hàng đang bán
#   bash tools/deploy/demo-data.sh normalize [--apply]                   chuẩn hoá đơn mẫu theo chức năng hiện có (một lần)
#
# Không có --apply thì chỉ in kế hoạch. Script SSH vào máy chủ rồi chạy tools/seed/order-dates-shift.js,
# tools/demo/demo-order-history.js, tools/seed/stock-restock.js (restock --apply chạy thêm resync-products của ai-bridge
# để chatbot nhận trạng thái còn hàng mới) hoặc tools/seed/order-history-normalize.js trong container bff (đã có biến
# database và thư viện `pg`), giống upsert-policy. Các script phải có trên máy chủ: deploy backend trước
# (tools/deploy/deploy.sh backend).
# Nên chạy shift-dates trước mỗi buổi demo để biểu đồ "7 ngày qua" của trang Tổng quan có số liệu.
# Đổi máy chủ: SSH_HOST (mặc định luxberry).
set -euo pipefail
# shellcheck source=tools/deploy/_lib.sh
source "$(dirname "${BASH_SOURCE[0]}")/_lib.sh"

SSH_HOST="${SSH_HOST:-luxberry}"
REMOTE_ROOT=/opt/luxberry

# ---------- trên máy chủ (demo-data.sh tự gọi qua SSH) ----------
if [ "${1:-}" = --on-server ]; then
  shift
  case "${1:-}" in
    shift-dates)
      shift
      dc run --rm --no-deps -T "${DB_HOST_ENV[@]}" -v "$BACKEND_DIR/tools/seed:/app/seed-tools:ro" \
        bff node seed-tools/order-dates-shift.js "$@"
      ;;
    history)
      shift
      dc run --rm --no-deps -T "${DB_HOST_ENV[@]}" -v "$BACKEND_DIR/tools/demo:/app/demo-tools:ro" \
        -v "$BACKEND_DIR/tools/seed:/app/seed:ro" bff node demo-tools/demo-order-history.js "$@"
      ;;
    normalize)
      shift
      dc run --rm --no-deps -T "${DB_HOST_ENV[@]}" -v "$BACKEND_DIR/tools/seed:/app/seed-tools:ro" \
        bff node seed-tools/order-history-normalize.js "$@"
      ;;
    restock)
      shift
      dc run --rm --no-deps -T "${DB_HOST_ENV[@]}" -v "$BACKEND_DIR/tools/seed:/app/seed-tools:ro" \
        bff node seed-tools/stock-restock.js "$@"
      if [[ " $* " == *" --apply "* ]]; then
        log 'Đồng bộ sản phẩm sang chatbot (ai-bridge resync-products)'
        docker exec cosmetics-ai-bridge node main.js resync-products
      fi
      ;;
    *) die "Lệnh không hợp lệ: ${1:-}" ;;
  esac
  exit 0
fi

usage() {
  awk 'NR > 1 && /^#/ { print; next } NR > 1 { exit }' "${BASH_SOURCE[0]}"
}

COMMAND="${1:-}"
case "$COMMAND" in
  shift-dates | restock | normalize)
    shift
    for arg in "$@"; do [ "$arg" = --apply ] || die "Tham số không hợp lệ: $arg"; done
    ;;
  history)
    shift
    ;;
  -h | --help) usage; exit 0 ;;
  *) usage; exit 1 ;;
esac

# Chỉ chuyển tiếp tham số đã biết (email chỉ gồm ký tự an toàn) để không chèn lệnh vào chuỗi SSH.
remote_args=()
for arg in "$@"; do
  case "$arg" in
    --apply | --email) remote_args+=("$arg") ;;
    *)
      [[ "$arg" =~ ^[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+$ ]] || die "Tham số không hợp lệ: $arg"
      remote_args+=("$arg")
      ;;
  esac
done

ssh "$SSH_HOST" "bash $REMOTE_ROOT/backend/tools/deploy/demo-data.sh --on-server $COMMAND ${remote_args[*]:-}"
