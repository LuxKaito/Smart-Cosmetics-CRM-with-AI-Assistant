// Tạo database và tài khoản còn thiếu của các dịch vụ trên PostgreSQL ĐANG CHẠY (container cosmetics-postgres), không xoá
// volume, không khởi động lại container. Dùng khi thêm dịch vụ mới sau khi volume đã có dữ liệu (vd. booking_db):
// docker/postgres/init/01-databases.sh chỉ tự chạy lúc khởi tạo volume lần đầu.
//
// Dùng:  npm run docker:db:ensure        (npm run docker:start:everything tự chạy sau khi bật hạ tầng)
//
// Gọi lại chính 01-databases.sh bên trong container (file được mount sẵn ở /docker-entrypoint-initdb.d, chạy lại được:
// role, database đã có thì bỏ qua). Giá trị *_DB_NAME, *_DB_USERNAME, *_DB_PASSWORD lấy từ .env của backend, truyền bằng
// `docker exec -e TÊN` (không ghi mật khẩu lên dòng lệnh). Không in mật khẩu.
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const ROOT = resolve(import.meta.dirname, '..', '..');
const CONTAINER = process.env.POSTGRES_CONTAINER ?? 'cosmetics-postgres';
const SCRIPT = '/docker-entrypoint-initdb.d/01-databases.sh';

/** Database của từng dịch vụ: tiền tố biến và giá trị mặc định (giống docker-compose.provider.yaml). */
const SERVICES = [
  { prefix: 'CATALOG_DB', name: 'catalog_db', user: 'catalog' },
  { prefix: 'ORDER_DB', name: 'order_db', user: 'order_svc' },
  { prefix: 'USER_ACCESS_DB', name: 'user_access_db', user: 'user_access' },
  { prefix: 'KEYCLOAK_DB', name: 'keycloak_db', user: 'keycloak' },
  { prefix: 'BOOKING_DB', name: 'booking_db', user: 'booking' },
];

const env = { ...process.env };
if (existsSync(resolve(ROOT, '.env'))) {
  for (const line of readFileSync(resolve(ROOT, '.env'), 'utf8').split(/\r?\n/)) {
    const m = /^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*([^#\s]*)/.exec(line);
    if (m && env[m[1]] === undefined) env[m[1]] = m[2].replace(/^["']|["']$/g, '');
  }
}

const names = [];
const missing = [];
for (const service of SERVICES) {
  env[`${service.prefix}_NAME`] ||= service.name;
  env[`${service.prefix}_USERNAME`] ||= service.user;
  if (!env[`${service.prefix}_PASSWORD`]) missing.push(`${service.prefix}_PASSWORD`);
  names.push(`${service.prefix}_NAME`, `${service.prefix}_USERNAME`, `${service.prefix}_PASSWORD`);
}
if (missing.length > 0) {
  console.error(`✗ Thiếu trong .env: ${missing.join(', ')} (mẫu: .env.example). Dừng lại.`);
  process.exit(1);
}

const running = spawnSync('docker', ['inspect', '-f', '{{.State.Running}}', CONTAINER], { encoding: 'utf8' });
if (running.status !== 0 || running.stdout.trim() !== 'true') {
  console.error(`✗ Container ${CONTAINER} chưa chạy: npm run docker:start:provider trước.`);
  process.exit(1);
}

console.log(
  `▶ tạo database còn thiếu trên ${CONTAINER}: ${SERVICES.map((service) => env[`${service.prefix}_NAME`]).join(', ')}`,
);
const result = spawnSync('docker', ['exec', ...names.flatMap((name) => ['-e', name]), CONTAINER, 'bash', SCRIPT], {
  env,
  stdio: 'inherit',
});
if (result.status !== 0) {
  console.error(`✗ Tạo database lỗi (mã ${result.status}).`);
  process.exit(result.status ?? 1);
}
console.log('✓ Đủ database cho mọi dịch vụ (database đã có được giữ nguyên).');
