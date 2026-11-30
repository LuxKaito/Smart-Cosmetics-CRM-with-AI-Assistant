#!/usr/bin/env bash
# Sao lưu trên MÁY CHỦ: mọi database PostgreSQL của backend và chatbot + knowledge graph Neo4j, giữ 7 ngày.
#
#   tools/deploy/backup.sh                 -> /opt/luxberry/backups/<năm-tháng-ngày_giờ-phút>/
#
# Biến môi trường tuỳ chọn:
#   BACKUP_ROOT=/opt/luxberry/backups      nơi lưu
#   RETENTION_DAYS=7                       xoá thư mục sao lưu cũ hơn số ngày này (chỉ sau khi bản mới thành công)
#   BACKUP_NEO4J=0                         bỏ Neo4j (bản Community chỉ dump được khi database tắt: Neo4j dừng khoảng 30
#                                          giây, trong lúc đó chatbot không tìm được sản phẩm)
#
# Cron của người dùng deploy (crontab -e), 12:30 mỗi ngày theo giờ máy chủ (Asia/Ho_Chi_Minh), bỏ Neo4j để không dừng chatbot:
#   30 12 * * * BACKUP_NEO4J=0 bash /opt/luxberry/backend/tools/deploy/backup.sh >> /opt/luxberry/backups/backup.log 2>&1
#
# Tên tệp giống tools/deploy/export-local-data.sh nên nạp lại bằng: tools/deploy/import-data.sh <thư mục> --no-fix-urls
# KHÔNG sao lưu media: ảnh và hoá đơn PDF nằm trên Cloudflare R2, không ở máy chủ. Redis (bộ đệm, hàng đợi gửi lại thư)
# và Kafka cũng không sao lưu. Thư mục sao lưu nằm cùng đĩa với dữ liệu: nên chép thêm ra nơi khác (vd. rclone lên R2 / GCS).
set -euo pipefail
# shellcheck source=tools/deploy/_lib.sh
source "$(dirname "${BASH_SOURCE[0]}")/_lib.sh"

BACKUP_ROOT="${BACKUP_ROOT:-/opt/luxberry/backups}"
RETENTION_DAYS="${RETENTION_DAYS:-7}"
BACKUP_NEO4J="${BACKUP_NEO4J:-1}"
STAMP="$(date +%Y-%m-%d_%H-%M)"
OUT_DIR="$BACKUP_ROOT/$STAMP"

echo "=== $(date '+%Y-%m-%d %H:%M:%S %Z') bắt đầu sao lưu → $OUT_DIR"
mkdir -p "$OUT_DIR"
chmod 700 "$BACKUP_ROOT" "$OUT_DIR"

is_running "$PG_CONTAINER" || die "Container $PG_CONTAINER chưa chạy."
for database in "${BACKEND_DBS[@]}"; do
  dump_database "$PG_CONTAINER" "$database" "$OUT_DIR/postgres__$database.dump"
  ok "$database ($(du -h "$OUT_DIR/postgres__$database.dump" | cut -f1))"
done

if is_running "$CHATBOT_PG_CONTAINER"; then
  for database in "${CHATBOT_DBS[@]}"; do
    dump_database "$CHATBOT_PG_CONTAINER" "$database" "$OUT_DIR/chatbot-postgres__$database.dump"
    ok "$database ($(du -h "$OUT_DIR/chatbot-postgres__$database.dump" | cut -f1))"
  done
else
  warn "Container $CHATBOT_PG_CONTAINER không chạy: bỏ qua database của chatbot."
fi

if [ "$BACKUP_NEO4J" = 1 ] && is_running "$NEO4J_CONTAINER"; then
  volume="$(neo4j_volume)"
  image="$(neo4j_image)"
  [ -n "$volume" ] && [ -n "$image" ] || die "Không đọc được volume / image của Neo4j."
  docker stop "$NEO4J_CONTAINER" > /dev/null
  # Dù dump lỗi vẫn bật lại Neo4j.
  trap 'docker start "$NEO4J_CONTAINER" > /dev/null || true' EXIT
  docker run --rm -v "$volume:/data" -v "$OUT_DIR:/backup" --entrypoint neo4j-admin "$image" \
    database dump neo4j --to-path=/backup --overwrite-destination=true > /dev/null
  docker start "$NEO4J_CONTAINER" > /dev/null
  trap - EXIT
  [ -s "$OUT_DIR/neo4j.dump" ] || die "Không thấy $OUT_DIR/neo4j.dump."
  ok "neo4j.dump ($(du -h "$OUT_DIR/neo4j.dump" | cut -f1)), đã bật lại Neo4j"
fi

(cd "$OUT_DIR" && sha256sum -- *.dump > SHA256SUMS)

# Chỉ dọn bản cũ khi bản mới đã xong (script dừng ở lỗi đầu tiên nên tới đây là thành công).
find "$BACKUP_ROOT" -mindepth 1 -maxdepth 1 -type d -name '20*' -mtime "+$RETENTION_DAYS" -exec rm -rf {} +

echo "=== $(date '+%Y-%m-%d %H:%M:%S %Z') xong: $(du -sh "$OUT_DIR" | cut -f1), đang giữ $(find "$BACKUP_ROOT" -mindepth 1 -maxdepth 1 -type d -name '20*' | wc -l) bản"
