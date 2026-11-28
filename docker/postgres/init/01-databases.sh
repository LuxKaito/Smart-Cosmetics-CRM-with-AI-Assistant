#!/bin/bash
# Chạy MỘT lần khi PostgreSQL khởi tạo thư mục dữ liệu lần đầu.
# Tạo cho mỗi dịch vụ một database và một tài khoản chỉ có quyền trên database đó (database per service).
# Chạy lại được (bỏ qua role, database đã có): database thêm sau khi volume đã có dữ liệu (booking_db) được tạo bằng
# `npm run docker:db:ensure` (tools/dev/ensure-databases.mjs gọi lại chính file này trong container), không xoá volume.
set -euo pipefail

create_service_db() {
  local db="$1" user="$2" password="$3"

  psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname postgres \
    -v db="$db" -v usr="$user" -v pwd="$password" <<-'SQL'
	SELECT format('CREATE ROLE %I LOGIN PASSWORD %L', :'usr', :'pwd')
	WHERE NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = :'usr') \gexec
	SELECT format('CREATE DATABASE %I OWNER %I', :'db', :'usr')
	WHERE NOT EXISTS (SELECT 1 FROM pg_database WHERE datname = :'db') \gexec
	REVOKE ALL ON DATABASE :"db" FROM PUBLIC;
SQL
}

create_service_db "$CATALOG_DB_NAME" "$CATALOG_DB_USERNAME" "$CATALOG_DB_PASSWORD"
create_service_db "$ORDER_DB_NAME" "$ORDER_DB_USERNAME" "$ORDER_DB_PASSWORD"
create_service_db "$USER_ACCESS_DB_NAME" "$USER_ACCESS_DB_USERNAME" "$USER_ACCESS_DB_PASSWORD"
create_service_db "$KEYCLOAK_DB_NAME" "$KEYCLOAK_DB_USERNAME" "$KEYCLOAK_DB_PASSWORD"
create_service_db "$BOOKING_DB_NAME" "$BOOKING_DB_USERNAME" "$BOOKING_DB_PASSWORD"

# Tìm kiếm không dấu của catalog cần hai phần mở rộng; chỉ superuser cài được nên làm ở đây.
psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname "$CATALOG_DB_NAME" <<-'SQL'
	CREATE EXTENSION IF NOT EXISTS unaccent;
	CREATE EXTENSION IF NOT EXISTS pg_trgm;
SQL
