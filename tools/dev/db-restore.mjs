// Nạp bản sao lưu do tools/dev/db-backup.mjs tạo vào các container đang chạy (máy mới, hoặc máy cũ muốn quay về bản lưu).
//
// Dùng:  npm run db:restore -- "<thư mục sao lưu>"
//
// - Kiểm sha256 theo manifest.json trước khi nạp; sai thì dừng, không đụng gì.
// - Tạo database / tài khoản còn thiếu của backend (npm run docker:db:ensure).
// - Dừng các dịch vụ đang dùng database (keycloak, 10 ứng dụng backend, chatbot api) để nạp đè an toàn, nạp
//   `pg_restore --clean --if-exists` từng database, nạp Neo4j bằng `neo4j-admin database load`, rồi bật lại hạ tầng.
//   Ứng dụng backend, chatbot, frontend bật lại bằng: npm run docker:start:everything.
// NẠP ĐÈ dữ liệu đang có của các database trong bản sao lưu. Không in mật khẩu.
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

const ROOT = resolve(import.meta.dirname, '..', '..');
const dir = process.argv.slice(2).find((arg) => !arg.startsWith('--'));
if (!dir) {
  console.error('Dùng: npm run db:restore -- "<thư mục sao lưu>"');
  process.exit(1);
}
const backupDir = resolve(dir);
const manifestFile = join(backupDir, 'manifest.json');
if (!existsSync(manifestFile)) {
  console.error(`✗ Không thấy ${manifestFile}`);
  process.exit(1);
}
const manifest = JSON.parse(readFileSync(manifestFile, 'utf8'));

const run = (command, commandArgs, options = {}) => spawnSync(command, commandArgs, { encoding: 'utf8', ...options });
const isRunning = (container) => run('docker', ['inspect', '-f', '{{.State.Running}}', container]).stdout?.trim() === 'true';
const sha256 = (file) => createHash('sha256').update(readFileSync(file)).digest('hex');
const lastLine = (text) => (text || '').trim().split('\n').pop();

// 1. Kiểm tệp.
for (const entry of manifest.files) {
  const file = join(backupDir, entry.file);
  if (!existsSync(file)) throw new Error(`Thiếu tệp ${entry.file}`);
  if (sha256(file) !== entry.sha256) throw new Error(`Tệp ${entry.file} bị hỏng hoặc đã sửa (sha256 không khớp)`);
}
console.log(`✔ ${manifest.files.length} tệp đúng sha256 (sao lưu lúc ${manifest.createdAt}, backend ${manifest.backendCommit})`);

// 2. Database / tài khoản của backend.
const ensure = run('npm', ['run', '-s', 'docker:db:ensure'], { cwd: ROOT, stdio: 'inherit', shell: true });
if (ensure.status !== 0) throw new Error('npm run docker:db:ensure thất bại');

// 3. Dừng các dịch vụ đang giữ kết nối tới database.
const APP_CONTAINERS = [
  'cosmetics-bff', 'cosmetics-catalog', 'cosmetics-order', 'cosmetics-user-access', 'cosmetics-booking', 'cosmetics-mail',
  'cosmetics-media', 'cosmetics-authorizer', 'cosmetics-ai-bridge', 'cosmetics-pdf-generator', 'cosmetics-keycloak',
  'cosmetics-chatbot-api',
];
const stopped = APP_CONTAINERS.filter(isRunning);
if (stopped.length) {
  console.log(`▶ dừng tạm: ${stopped.join(', ')}`);
  run('docker', ['stop', ...stopped], { stdio: 'ignore' });
}

let failed = 0;
// 4. PostgreSQL.
for (const entry of manifest.files.filter((item) => item.kind === 'postgres')) {
  if (!isRunning(entry.container)) {
    console.error(`✗ ${entry.database}: container ${entry.container} chưa chạy`);
    failed += 1;
    continue;
  }
  // Database của chatbot do chính chatbot tạo khi khởi tạo volume; thiếu thì tạo rỗng để nạp vào.
  run('docker', ['exec', entry.container, 'sh', '-c', `psql -U "$POSTGRES_USER" -d postgres -tAc "SELECT 1 FROM pg_database WHERE datname='${entry.database}'" | grep -q 1 || createdb -U "$POSTGRES_USER" ${entry.database}`]);
  const result = run(
    'docker',
    ['exec', '-i', entry.container, 'sh', '-c', `pg_restore -U "$POSTGRES_USER" -d ${entry.database} --clean --if-exists --no-comments`],
    { input: readFileSync(join(backupDir, entry.file)), encoding: 'buffer', maxBuffer: 1024 * 1024 * 1024 },
  );
  // pg_restore trả mã 1 cả khi chỉ có cảnh báo (ví dụ "role does not exist" khi đặt chủ sở hữu): xem thông báo lỗi.
  const errors = result.stderr.toString().split('\n').filter((line) => /error:/i.test(line) && !/does not exist/i.test(line));
  if (errors.length) {
    failed += 1;
    console.error(`✗ ${entry.database}: ${errors.length} lỗi, ví dụ: ${errors[0]}`);
  } else {
    console.log(`✔ ${entry.database}`);
  }
}

// 5. Neo4j.
const neo = manifest.files.find((item) => item.kind === 'neo4j');
if (neo) {
  const container = neo.container;
  const volume = run('docker', ['inspect', '-f', '{{range .Mounts}}{{if eq .Destination "/data"}}{{.Name}}{{end}}{{end}}', container]).stdout?.trim();
  const image = run('docker', ['inspect', '-f', '{{.Config.Image}}', container]).stdout?.trim();
  if (!volume || !image) {
    failed += 1;
    console.error(`✗ Neo4j: chưa có container ${container} (bật chatbot một lần trước)`);
  } else {
    run('docker', ['stop', container], { stdio: 'ignore' });
    const result = run('docker', [
      'run', '--rm', '-v', `${volume}:/data`, '-v', `${backupDir}:/backup`, '--entrypoint', 'neo4j-admin', image,
      'database', 'load', 'neo4j', '--from-path=/backup', '--overwrite-destination=true',
    ]);
    run('docker', ['start', container], { stdio: 'ignore' });
    if (result.status === 0) console.log('✔ Neo4j (knowledge graph)');
    else {
      failed += 1;
      console.error(`✗ Neo4j: ${lastLine(result.stderr)}`);
    }
  }
}

// 6. Bật lại Keycloak (hạ tầng); ứng dụng bật bằng docker:start:everything.
if (stopped.includes('cosmetics-keycloak')) run('docker', ['start', 'cosmetics-keycloak'], { stdio: 'ignore' });
console.log(
  failed === 0
    ? '\nXong. Bật lại toàn bộ: npm run docker:start:everything'
    : `\nCó ${failed} phần chưa nạp được (xem dòng ✗).`,
);
process.exit(failed === 0 ? 0 : 1);
