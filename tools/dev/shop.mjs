// Chạy / dừng cả cửa hàng LuxBerry bằng Docker theo đúng thứ tự: hạ tầng → chatbot → 10 ứng dụng backend → frontend.
// Dùng:  npm run docker:start:everything [-- --build]   |   npm run docker:stop:everything
// Ba repository nằm cạnh nhau; đổi chỗ thì đặt CHATBOT_DIR, FRONTEND_DIR. Không gộp bằng `include:` vì compose của
// chatbot và của backend đều có dịch vụ tên postgres, redis.
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const ROOT = resolve(import.meta.dirname, '..', '..');
const CHATBOT_DIR = resolve(ROOT, process.env.CHATBOT_DIR ?? '../smart-cosmetics-chatbot');
const FRONTEND_DIR = resolve(ROOT, process.env.FRONTEND_DIR ?? '../Smart-Cosmetics-Frontend');

// Địa chỉ trên máy đọc từ .env của backend, giống compose.
const env = { ...process.env };
if (existsSync(resolve(ROOT, '.env'))) {
  for (const line of readFileSync(resolve(ROOT, '.env'), 'utf8').split(/\r?\n/)) {
    const m = /^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*([^#\s]*)/.exec(line);
    if (m && env[m[1]] === undefined) env[m[1]] = m[2].replace(/^["']|["']$/g, '');
  }
}
const FRONTEND = env.FRONTEND_URL || 'http://localhost:3000';
const BFF = env.BFF_PUBLIC_URL || 'http://localhost:3300';
const MAILPIT = `http://localhost:${env.MAILPIT_UI_PORT || 8025}`;

const compose = (label, cwd, args) => {
  console.log(`\n▶ ${label}: docker compose ${args.join(' ')}`);
  const result = spawnSync('docker', ['compose', ...args], { cwd, stdio: 'inherit' });
  if (result.status !== 0) {
    console.error(`✗ ${label} lỗi (mã ${result.status}). Dừng lại.`);
    process.exit(result.status ?? 1);
  }
};

const optional = (label, dir, envName) => {
  if (existsSync(resolve(dir, 'docker-compose.yml'))) return true;
  console.warn(`⚠ Không thấy ${label} ở ${dir}; bỏ qua (đặt biến ${envName} nếu để chỗ khác).`);
  return false;
};

const waitFor = async (label, url, ok = (status) => status === 200, timeoutMs = 300_000) => {
  const started = Date.now();
  process.stdout.write(`… chờ ${label} (${url})`);
  while (Date.now() - started < timeoutMs) {
    try {
      const response = await fetch(url);
      if (ok(response.status, response)) {
        console.log(` sẵn sàng sau ${Math.round((Date.now() - started) / 1000)} giây`);
        return true;
      }
    } catch {
      // chưa mở cổng
    }
    await new Promise((done) => setTimeout(done, 3000));
    process.stdout.write('.');
  }
  console.log(' quá thời gian chờ');
  return false;
};

const start = async () => {
  // Cấu hình dùng chung (.env.shared) chép vào .env của 3 repo trước khi compose đọc chúng.
  if (existsSync(resolve(ROOT, '.env.shared'))) {
    console.log('▶ đồng bộ cấu hình dùng chung (.env.shared)');
    spawnSync(process.execPath, [resolve(ROOT, 'tools/dev/config-sync.mjs'), '--write'], { cwd: ROOT, stdio: 'inherit' });
  } else {
    console.warn('⚠ Chưa có .env.shared (mẫu: .env.shared.example): backend, chatbot, frontend dùng .env riêng của mình.');
  }
  compose('hạ tầng', ROOT, ['-f', 'docker-compose.provider.yaml', 'up', '-d', '--wait']);
  // Volume PostgreSQL tạo trước khi có dịch vụ mới (booking_db) thì script khởi tạo không chạy lại: tạo phần còn thiếu.
  const ensured = spawnSync(process.execPath, [resolve(ROOT, 'tools/dev/ensure-databases.mjs')], { cwd: ROOT, stdio: 'inherit' });
  if (ensured.status !== 0) {
    console.error('✗ Không tạo được database còn thiếu. Dừng lại.');
    process.exit(ensured.status ?? 1);
  }
  const hasChatbot = optional('chatbot', CHATBOT_DIR, 'CHATBOT_DIR');
  // Không bật profile standalone: giao diện thử nghiệm cũ của chatbot (có bộ chọn khách) không chạy.
  if (hasChatbot) compose('chatbot', CHATBOT_DIR, ['up', '-d', '--wait']);
  // --build: build lại image backend và frontend từ code hiện tại (image cũ không tự cập nhật theo code).
  // Image chatbot rất lớn nên không build ở đây; khi đổi code chatbot: docker compose build api trong smart-cosmetics-chatbot.
  const build = process.argv.includes('--build') ? ['--build'] : [];
  compose('10 ứng dụng backend', ROOT, ['-f', 'docker-compose.local.yaml', 'up', '-d', ...build]);
  const hasFrontend = optional('frontend', FRONTEND_DIR, 'FRONTEND_DIR');
  if (hasFrontend) compose('frontend', FRONTEND_DIR, ['up', '-d', ...build]);

  console.log('\nKiểm tra sẵn sàng:');
  const checks = [
    await waitFor('Keycloak', `${env.KEYCLOAK_PUBLIC_URL || 'http://localhost:8180'}/realms/smart-cosmetics/.well-known/openid-configuration`),
    await waitFor('BFF', `${BFF}/api/v1/docs`),
  ];
  if (hasChatbot) checks.push(await waitFor('chatbot', 'http://localhost:8000/api/v1/ready'));
  if (hasFrontend) checks.push(await waitFor('frontend', `${FRONTEND}/`, (status) => status < 500));
  if (checks.every(Boolean)) {
    console.log(`\n✓ Cửa hàng đã chạy: ${FRONTEND} (BFF ${BFF}/api/v1/docs, hộp thư thử ${MAILPIT}, chatbot http://localhost:8000/docs)`);
  } else {
    console.log('\n⚠ Có phần chưa sẵn sàng; xem log: npm run docker:logs:apps, hoặc docker compose logs trong repo tương ứng.');
    process.exitCode = 1;
  }
};

// Dừng theo thứ tự ngược lại. Hạ tầng và chatbot chỉ "stop" (giữ container và dữ liệu); không bao giờ xoá volume.
const stop = () => {
  if (optional('frontend', FRONTEND_DIR, 'FRONTEND_DIR')) compose('frontend', FRONTEND_DIR, ['stop']);
  compose('10 ứng dụng backend', ROOT, ['-f', 'docker-compose.local.yaml', 'stop']);
  if (optional('chatbot', CHATBOT_DIR, 'CHATBOT_DIR')) compose('chatbot', CHATBOT_DIR, ['stop']);
  compose('hạ tầng', ROOT, ['-f', 'docker-compose.provider.yaml', 'stop']);
  console.log('\n✓ Đã dừng cả cửa hàng (dữ liệu còn nguyên).');
};

const command = process.argv[2];
if (command === 'start') await start();
else if (command === 'stop') stop();
else {
  console.error('Dùng: node tools/dev/shop.mjs start|stop');
  process.exit(1);
}
