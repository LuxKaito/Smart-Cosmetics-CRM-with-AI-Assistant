// Áp cấu hình chống dò mật khẩu (brute force) của realm vào Keycloak ĐANG CHẠY.
//
// File docker/keycloak/import/smart-cosmetics-realm.json chỉ được nạp khi realm được tạo lần đầu, nên đổi các trường
// brute force trong file đó không tác động tới realm đã có. Lệnh này đọc đúng các trường đó từ file (một nguồn duy
// nhất), so với realm đang chạy qua Admin REST API, và chỉ PUT khi khác. Chạy lại nhiều lần không đổi thêm gì.
//
// Đăng nhập bằng tài khoản quản trị master (KEYCLOAK_ADMIN / KEYCLOAK_ADMIN_PASSWORD trong .env, như compose dùng):
// service account của BFF không có quyền manage-realm. Không in mật khẩu hay token.
//
//   node tools/dev/keycloak-brute-force.mjs [--dry-run]
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const ROOT = resolve(import.meta.dirname, '..', '..');
const DRY_RUN = process.argv.includes('--dry-run');

/** Các trường brute force của RealmRepresentation (Keycloak 25). */
const FIELDS = [
  'bruteForceProtected',
  'permanentLockout',
  'maxTemporaryLockouts',
  'failureFactor',
  'waitIncrementSeconds',
  'maxFailureWaitSeconds',
  'maxDeltaTimeSeconds',
  'quickLoginCheckMilliSeconds',
  'minimumQuickLoginWaitSeconds',
];

const readEnv = (file) => {
  const values = {};
  if (!existsSync(file)) return values;
  for (const line of readFileSync(file, 'utf8').split(/\r?\n/)) {
    const m = /^\s*([A-Z][A-Z0-9_]*)\s*=\s*(.*)$/.exec(line);
    if (m)
      values[m[1]] = m[2]
        .replace(/\s+#.*$/, '')
        .trim()
        .replace(/^["']|["']$/g, '');
  }
  return values;
};
const env = { ...readEnv(resolve(ROOT, '.env')), ...process.env };

const realmFile = JSON.parse(readFileSync(resolve(ROOT, 'docker/keycloak/import/smart-cosmetics-realm.json'), 'utf8'));
const wanted = Object.fromEntries(FIELDS.map((field) => [field, realmFile[field]]));
const missing = FIELDS.filter((field) => wanted[field] === undefined);
if (missing.length) throw new Error(`File realm thiếu trường: ${missing.join(', ')}`);

const host = (env.KEYCLOAK_HOST || `http://localhost:${env.KEYCLOAK_PORT || 8180}`).replace(/\/+$/, '');
const realm = env.KEYCLOAK_REALM || realmFile.realm;

const call = async (path, init = {}) => {
  const response = await fetch(`${host}${path}`, { ...init, signal: AbortSignal.timeout(10_000) });
  if (!response.ok) throw new Error(`${init.method ?? 'GET'} ${path}: HTTP ${response.status}`);
  return response.status === 204 ? null : response.json();
};

const main = async () => {
  if (!env.KEYCLOAK_ADMIN_PASSWORD) throw new Error('Thiếu KEYCLOAK_ADMIN_PASSWORD trong .env.');
  const token = await call('/realms/master/protocol/openid-connect/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'password',
      client_id: 'admin-cli',
      username: env.KEYCLOAK_ADMIN || 'admin',
      password: env.KEYCLOAK_ADMIN_PASSWORD,
    }),
  });
  const auth = { Authorization: `Bearer ${token.access_token}` };
  const path = `/admin/realms/${encodeURIComponent(realm)}`;

  const current = await call(path, { headers: auth });
  const changes = FIELDS.filter((field) => current[field] !== wanted[field]);
  console.log(`Realm ${realm} tại ${host}:`);
  for (const field of FIELDS) {
    const mark = changes.includes(field)
      ? `${JSON.stringify(current[field])} → ${JSON.stringify(wanted[field])}`
      : 'đúng';
    console.log(`  ${field}: ${mark}`);
  }
  if (changes.length === 0) {
    console.log('Không cần đổi gì.');
    return;
  }
  if (DRY_RUN) {
    console.log(`Chạy thử: ${changes.length} trường sẽ đổi (bỏ --dry-run để ghi).`);
    return;
  }

  // PUT nhận một phần RealmRepresentation: chỉ các trường gửi lên được đổi.
  await call(path, {
    method: 'PUT',
    headers: { ...auth, 'Content-Type': 'application/json' },
    body: JSON.stringify(wanted),
  });
  const after = await call(path, { headers: auth });
  const wrong = FIELDS.filter((field) => after[field] !== wanted[field]);
  if (wrong.length) throw new Error(`Sau khi ghi vẫn khác: ${wrong.join(', ')}`);
  console.log(`Đã cập nhật ${changes.length} trường và đọc lại thấy khớp.`);
};

main().catch((error) => {
  console.error('Lỗi:', error.message);
  process.exitCode = 1;
});
