#!/usr/bin/env bash
# Mở đường hầm SSH tới các kho dữ liệu của máy chủ để xem bằng công cụ trên máy LOCAL. Chạy trong Git Bash và ĐỂ CỬA SỔ MỞ;
# nhấn Ctrl+C để đóng đường hầm.
#
#   bash tools/deploy/tunnel.sh
#
# Các kho dữ liệu chỉ nghe ở 127.0.0.1 của máy chủ (không mở ra Internet). Mật khẩu nằm trong .env.production của từng repo
# trên máy chủ (bản sao trên máy local: ~/.luxberry-deploy/). Cổng trên máy local = cổng trên máy chủ thêm số 1 ở đầu,
# nên không đụng bản chạy local. PostgreSQL xem bằng pgAdmin không cần script này: hai server
# "PROD LuxBerry ..." trong pgAdmin tự mở đường hầm riêng.
set -euo pipefail

SSH_HOST="${SSH_HOST:-luxberry}"

cat << 'EOF'
Đường hầm đang mở. Trên máy này:

  Neo4j              mở Browser LOCAL http://localhost:7474, Connection URL localhost:17687
                                                  user neo4j     · mật khẩu: NEO4J_PASSWORD (chatbot)
                     (Browser ở localhost:17474 tự nối về localhost:7687 = Neo4j local, và bản 5.26.34
                      của nó không mở được ô chỉnh màu / caption)
  Keycloak quản trị  http://localhost:18180       user admin     · mật khẩu: KEYCLOAK_ADMIN_PASSWORD (backend)
  Redis backend      localhost:16379                             · mật khẩu: REDIS_PASSWORD (backend)
  Redis chatbot      localhost:16380                             · mật khẩu: REDIS_PASSWORD (chatbot)
  PostgreSQL backend localhost:15434              user postgres  · mật khẩu: POSTGRES_SUPERUSER_PASSWORD (backend)
  PostgreSQL chatbot localhost:15433              user admin     · mật khẩu: POSTGRES_PASSWORD (chatbot)
  Kafka UI           http://localhost:18080       (chỉ khi đã bật: tools/deploy/demo-tools.sh start)
  RedisInsight       http://localhost:15540       (chỉ khi đã bật: tools/deploy/demo-tools.sh start)

Nhấn Ctrl+C để đóng.
EOF

exec ssh -N -o ExitOnForwardFailure=yes -o ServerAliveInterval=30 \
  -L 17474:127.0.0.1:7474 -L 17687:127.0.0.1:7687 \
  -L 18180:127.0.0.1:8180 \
  -L 16379:127.0.0.1:6379 -L 16380:127.0.0.1:6380 \
  -L 15434:127.0.0.1:5434 -L 15433:127.0.0.1:5433 \
  -L 18080:127.0.0.1:8080 -L 15540:127.0.0.1:5540 \
  "$SSH_HOST"
