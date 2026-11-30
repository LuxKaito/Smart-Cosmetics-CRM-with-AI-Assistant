#!/usr/bin/env bash
# Phần dùng chung của các script trong tools/deploy (được `source`, không chạy trực tiếp).
#
# Ba repo nằm cạnh nhau. Trên máy chủ: /opt/luxberry/{backend,frontend,chatbot}; trên máy local giữ tên repo gốc.
# Đổi chỗ thì đặt CHATBOT_DIR / FRONTEND_DIR trước khi chạy.

BACKEND_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
BASE_DIR="$(dirname "$BACKEND_DIR")"

pick_dir() {
  local candidate
  for candidate in "$@"; do
    # Phải là repo của dự án (có file compose bản chạy thật): trên Windows "chatbot" còn khớp nhầm thư mục "Chatbot" khác.
    if [ -f "$candidate/docker-compose.prod.yml" ]; then
      (cd "$candidate" && pwd)
      return 0
    fi
  done
  echo "$1"
}

CHATBOT_DIR="${CHATBOT_DIR:-$(pick_dir "$BASE_DIR/chatbot" "$BASE_DIR/smart-cosmetics-chatbot")}"
FRONTEND_DIR="${FRONTEND_DIR:-$(pick_dir "$BASE_DIR/frontend" "$BASE_DIR/Smart-Cosmetics-Frontend")}"

BACKEND_DBS=(catalog_db order_db user_access_db booking_db keycloak_db)
CHATBOT_DBS=(smart_cosmetics langgraph)
PG_CONTAINER=cosmetics-postgres
CHATBOT_PG_CONTAINER=cosmetics-chatbot-postgres
NEO4J_CONTAINER=cosmetics-chatbot-neo4j
BACKEND_APPS=(user-access catalog order media pdf-generator mail ai-bridge booking authorizer bff)

# Chạy script trong container bff (tham gia cả mạng của chatbot): tên "postgres" ở đó trỏ nhầm sang PostgreSQL của chatbot,
# nên luôn chỉ thẳng PostgreSQL của backend bằng tên container.
DB_HOST_ENV=(-e "CATALOG_DB_HOST=$PG_CONTAINER" -e "ORDER_DB_HOST=$PG_CONTAINER" -e "USER_ACCESS_DB_HOST=$PG_CONTAINER" -e "BOOKING_DB_HOST=$PG_CONTAINER")

log() { printf '\n▶ %s\n' "$*"; }
ok() { printf '✔ %s\n' "$*"; }
warn() { printf '⚠ %s\n' "$*" >&2; }
die() {
  printf '✗ %s\n' "$*" >&2
  exit 1
}

# Compose của từng repo, luôn kèm --env-file (env_file: trong compose không điền ${...}).
dc() {
  docker compose --project-directory "$BACKEND_DIR" -f "$BACKEND_DIR/docker-compose.prod.yaml" \
    --env-file "$BACKEND_DIR/.env.production" "$@"
}
dcc() {
  docker compose --project-directory "$CHATBOT_DIR" -f "$CHATBOT_DIR/docker-compose.prod.yml" \
    --env-file "$CHATBOT_DIR/.env.production" "$@"
}
dcf() {
  docker compose --project-directory "$FRONTEND_DIR" -f "$FRONTEND_DIR/docker-compose.prod.yml" \
    --env-file "$FRONTEND_DIR/.env.production" "$@"
}

is_running() {
  [ "$(docker inspect -f '{{.State.Running}}' "$1" 2>/dev/null || true)" = "true" ]
}

# Giá trị của một khoá trong file env (dòng cuối cùng khai khoá đó). Không in ra màn hình ở nơi gọi.
env_value() {
  local file="$1" key="$2"
  { grep -E "^${key}=" "$file" || true; } | tail -n 1 | cut -d= -f2- | tr -d '\r'
}

# Dừng nếu file env chưa có hoặc còn CHANGE_ME (chỉ in TÊN khoá).
require_env_file() {
  local file="$1" example="$1.example"
  [ -f "$file" ] || die "Chưa có $file (mẫu: $example)."
  local pending
  pending="$({ grep -E '^[A-Z0-9_]+=.*CHANGE_ME' "$file" || true; } | cut -d= -f1 | tr '\n' ' ')"
  [ -z "$pending" ] || die "$file còn CHANGE_ME ở: $pending"
}

ensure_networks() {
  local network
  for network in cosmetics-net cosmetics-chatbot-link; do
    docker network inspect "$network" > /dev/null 2>&1 || {
      docker network create "$network" > /dev/null
      ok "tạo mạng $network"
    }
  done
}

# Volume gắn vào /data và image của container Neo4j (để chạy neo4j-admin trên đúng volume).
neo4j_volume() {
  docker inspect -f '{{range .Mounts}}{{if eq .Destination "/data"}}{{.Name}}{{end}}{{end}}' "$NEO4J_CONTAINER"
}
neo4j_image() {
  docker inspect -f '{{.Config.Image}}' "$NEO4J_CONTAINER"
}

# Đường dẫn thư mục để gắn vào container: Git Bash trên Windows cần dạng C:/..., Linux giữ nguyên.
docker_path() {
  (cd "$1" && { pwd -W 2> /dev/null || pwd; })
}

# pg_dump -Fc một database ra tệp. $1 container, $2 database, $3 tệp đích.
dump_database() {
  docker exec "$1" sh -c "pg_dump -U \"\$POSTGRES_USER\" -Fc -d $2" > "$3"
  [ -s "$3" ] || die "Tệp $3 rỗng: pg_dump $2 thất bại."
}

# pg_restore --clean một tệp vào database (tạo database nếu chưa có). $1 container, $2 database, $3 tệp nguồn.
# pg_restore trả mã khác 0 cả khi chỉ có cảnh báo: chỉ coi là hỏng khi có dòng "error:" khác lỗi "does not exist".
restore_database() {
  local container="$1" database="$2" file="$3" errors
  docker exec "$container" sh -c "psql -U \"\$POSTGRES_USER\" -d postgres -tAc \"SELECT 1 FROM pg_database WHERE datname='$database'\" | grep -q 1 || createdb -U \"\$POSTGRES_USER\" $database"
  errors="$(docker exec -i "$container" sh -c "pg_restore -U \"\$POSTGRES_USER\" -d $database --clean --if-exists --no-comments" < "$file" 2>&1 > /dev/null \
    | { grep -i 'error:' || true; } | { grep -vi 'does not exist' || true; } || true)"
  if [ -n "$errors" ]; then
    warn "$database: $(printf '%s\n' "$errors" | wc -l) lỗi, ví dụ: $(printf '%s\n' "$errors" | head -n 1)"
    return 1
  fi
  ok "$database"
}
