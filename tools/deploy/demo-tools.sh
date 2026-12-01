#!/usr/bin/env bash
# Bật / tắt Kafka UI (chỉ đọc) và RedisInsight để demo luồng chạy ngầm. Chạy trong Git Bash (hoặc tools\deploy\lux):
#
#   bash tools/deploy/demo-tools.sh start | stop | status            máy chủ (qua SSH tới Host luxberry)
#   bash tools/deploy/demo-tools.sh start | stop | status --local    Docker trên máy này
#
# Máy chủ: hai công cụ chỉ nghe 127.0.0.1 của máy chủ; xem từ máy local bằng `bash tools/deploy/tunnel.sh` rồi mở
# http://localhost:18080 (Kafka UI), http://localhost:15540 (RedisInsight). Cần docker-compose.tools.prod.yaml đã có trên
# máy chủ (đi theo `deploy.sh backend`). Local: http://localhost:8080, http://localhost:5540.
# Không tự bật lại khi máy khởi động lại; xong buổi demo thì `stop`. Không in mật khẩu.
# Đổi máy chủ: SSH_HOST (mặc định luxberry).
set -euo pipefail
# shellcheck source=tools/deploy/_lib.sh
source "$(dirname "${BASH_SOURCE[0]}")/_lib.sh"

SSH_HOST="${SSH_HOST:-luxberry}"
REMOTE_BACKEND_DIR=/opt/luxberry/backend
USAGE='Dùng: bash tools/deploy/demo-tools.sh start | stop | status [--local]'

ACTION="${1:-status}"
[ $# -gt 0 ] && shift
MODE=remote
for arg in "$@"; do
  case "$arg" in
    --local) MODE=local ;;
    --on-server) MODE=server ;; # demo-tools.sh tự gọi lại trên máy chủ qua SSH
    *) die "Tham số không hợp lệ: $arg. $USAGE" ;;
  esac
done
case "$ACTION" in
  start | stop | status) ;;
  -h | --help)
    awk 'NR > 1 && /^#/ { print; next } NR > 1 { exit }' "${BASH_SOURCE[0]}"
    exit 0
    ;;
  *) die "$USAGE" ;;
esac

if [ "$MODE" = remote ]; then
  exec ssh "$SSH_HOST" "bash $REMOTE_BACKEND_DIR/tools/deploy/demo-tools.sh $ACTION --on-server"
fi

if [ "$MODE" = local ]; then
  TOOLS_FILE="$BACKEND_DIR/docker-compose.tools.yaml"
  ENV_FILE="$BACKEND_DIR/.env"
  CHATBOT_ENV_FILE="$CHATBOT_DIR/.env"
  CHATBOT_NETWORK=cosmetics-chatbot_default
  KAFKA_UI_URL=http://localhost:8080
  REDISINSIGHT_URL=http://localhost:5540
else
  TOOLS_FILE="$BACKEND_DIR/docker-compose.tools.prod.yaml"
  ENV_FILE="$BACKEND_DIR/.env.production"
  CHATBOT_ENV_FILE="$CHATBOT_DIR/.env.production"
  CHATBOT_NETWORK=luxberry-chatbot_default
  KAFKA_UI_URL='http://localhost:18080 (máy local, khi tools/deploy/tunnel.sh đang mở)'
  REDISINSIGHT_URL='http://localhost:15540 (máy local, khi tools/deploy/tunnel.sh đang mở)'
fi
[ -f "$TOOLS_FILE" ] || die "Không có $TOOLS_FILE (máy chủ: deploy backend trước)."
[ -f "$ENV_FILE" ] || die "Không có $ENV_FILE."

# Mật khẩu Redis của chatbot: cùng tên khoá REDIS_PASSWORD với backend nên chuyển sang biến riêng. Bản local của chatbot
# không khai thì dùng mặc định trong docker-compose.yml của chatbot.
CHATBOT_REDIS_PASSWORD="$([ -f "$CHATBOT_ENV_FILE" ] && env_value "$CHATBOT_ENV_FILE" REDIS_PASSWORD || true)"
if [ -z "$CHATBOT_REDIS_PASSWORD" ]; then
  [ "$MODE" = local ] || die "Không đọc được REDIS_PASSWORD trong $CHATBOT_ENV_FILE."
  CHATBOT_REDIS_PASSWORD=12345678
fi
export CHATBOT_REDIS_PASSWORD

dct() {
  docker compose --project-directory "$BACKEND_DIR" -f "$TOOLS_FILE" --env-file "$ENV_FILE" "$@"
}

# Chờ một địa chỉ HTTP trả 2xx (tối đa ~90 giây). Không có curl thì bỏ qua.
wait_http() {
  command -v curl > /dev/null || return 0
  local i
  for i in $(seq 1 45); do
    curl -fsS -o /dev/null --max-time 3 "$1" 2> /dev/null && return 0
    sleep 2
  done
  return 1
}

case "$ACTION" in
  start)
    for network in cosmetics-net "$CHATBOT_NETWORK"; do
      docker network inspect "$network" > /dev/null 2>&1 || die "Chưa có mạng $network: bật backend và chatbot trước."
    done
    log 'Bật Kafka UI và RedisInsight'
    dct up -d
    wait_http http://127.0.0.1:8080/actuator/health && ok 'Kafka UI sẵn sàng' || warn 'Kafka UI chưa trả lời, xem: docker logs cosmetics-kafka-ui'
    wait_http http://127.0.0.1:5540/api/health && ok 'RedisInsight sẵn sàng' || warn 'RedisInsight chưa trả lời, xem: docker logs cosmetics-redisinsight'
    printf '\n  Kafka UI      %s\n  RedisInsight  %s\n' "$KAFKA_UI_URL" "$REDISINSIGHT_URL"
    printf '\nXong buổi demo: demo-tools.sh stop%s\n' "$([ "$MODE" = local ] && echo ' --local' || true)"
    ;;
  stop)
    log 'Tắt Kafka UI và RedisInsight'
    # Không -v: hai công cụ không có volume (RedisInsight giữ cấu hình trong tmpfs).
    dct down
    ok 'Đã tắt'
    ;;
  status)
    dct ps
    ;;
esac
