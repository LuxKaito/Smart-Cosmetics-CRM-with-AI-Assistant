// Đưa cấu hình Keycloak ĐANG CHẠY về đúng giá trị của bản chạy thật, sau khi nạp keycloak_db từ máy local.
//
// File docker/keycloak/import/smart-cosmetics-realm.json đã lấy địa chỉ từ biến môi trường (${BFF_PUBLIC_URL},
// ${FRONTEND_URL}, ${KEYCLOAK_CLIENT_SECRET}), nhưng chỉ được nạp khi realm CHƯA có. Nạp keycloak_db từ máy local thì
// realm đã có sẵn và vẫn mang giá trị local: redirect URI / web origin là http://localhost:..., khoá client và mật khẩu
// quản trị là của máy local. Lệnh này sửa qua Admin REST API (chỉ PUT khi khác, chạy lại nhiều lần không đổi thêm gì):
//   1. Client KEYCLOAK_CLIENT_ID của realm KEYCLOAK_REALM:
//        redirectUris              = [BFF_PUBLIC_URL/GLOBAL_PREFIX/auth/google/callback]
//        webOrigins                = [FRONTEND_URL]
//        post.logout.redirect.uris = FRONTEND_URL/*
//        secret                    = KEYCLOAK_CLIENT_SECRET            (bỏ qua bằng --keep-secret)
//   2. Mật khẩu tài khoản quản trị (realm master): khi đăng nhập bằng KEYCLOAK_ADMIN_PASSWORD thất bại, thử
//      KEYCLOAK_ADMIN_PASSWORD_OLD (mật khẩu của máy local) rồi đổi sang KEYCLOAK_ADMIN_PASSWORD.
// Nhà cung cấp danh tính Google không sửa ở đây: authorizer tự tạo / cập nhật theo GOOGLE_CLIENT_ID khi khởi động.
//
//   node tools/deploy/keycloak-prod-urls.mjs [--dry-run] [--keep-secret]
//
// Biến môi trường được ưu tiên; thiếu thì đọc .env.production rồi .env ở gốc repo. Trên máy chủ chạy trong container:
//   docker compose -f docker-compose.prod.yaml --env-file .env.production run --rm --no-deps -T \
//     -v "$PWD/tools/deploy:/app/deploy-tools:ro" bff node deploy-tools/keycloak-prod-urls.mjs
// Không in mật khẩu, khoá hay token.
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const ROOT = resolve(import.meta.dirname, '..', '..');
const DRY_RUN = process.argv.includes('--dry-run');
const KEEP_SECRET = process.argv.includes('--keep-secret');

const parseEnv = (text) => {
  const values = {};
  for (const line of text.split(/\r?\n/)) {
    const match = /^\s*([A-Z][A-Z0-9_]*)\s*=\s*(.*)$/.exec(line);
    if (match)
      values[match[1]] = match[2]
        .replace(/\s+#.*$/, '')
        .trim()
        .replace(/^["']|["']$/g, '');
  }
  return values;
};
const fromFiles = {};
for (const file of ['.env.production', '.env']) {
  const path = resolve(ROOT, file);
  if (!existsSync(path)) continue;
  for (const [key, value] of Object.entries(parseEnv(readFileSync(path, 'utf8')))) {
    if (!(key in fromFiles)) fromFiles[key] = value;
  }
}
const env = { ...fromFiles, ...process.env };

const trim = (url) => (url ?? '').trim().replace(/\/+$/, '');
const host = trim(env.KEYCLOAK_HOST || `http://localhost:${env.KEYCLOAK_PORT || 8180}`);
const realm = env.KEYCLOAK_REALM || 'smart-cosmetics';
const clientId = env.KEYCLOAK_CLIENT_ID || 'cosmetics-bff';
const adminUser = env.KEYCLOAK_ADMIN || 'admin';
const frontendUrl = trim(env.FRONTEND_URL);
const bffPublicUrl = trim(env.BFF_PUBLIC_URL);
const globalPrefix = (env.GLOBAL_PREFIX || 'api/v1').replace(/^\/+|\/+$/g, '');

const call = async (path, init = {}, allowed = []) => {
  const response = await fetch(`${host}${path}`, { ...init, signal: AbortSignal.timeout(15_000) });
  if (!response.ok && !allowed.includes(response.status)) {
    throw new Error(`${init.method ?? 'GET'} ${path}: HTTP ${response.status}`);
  }
  const text = await response.text();
  return { status: response.status, body: text ? JSON.parse(text) : null };
};

/** Đăng nhập quản trị (realm master, client admin-cli). Trả null khi sai mật khẩu. */
const login = async (password) => {
  const { status, body } = await call(
    '/realms/master/protocol/openid-connect/token',
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ grant_type: 'password', client_id: 'admin-cli', username: adminUser, password }),
    },
    [400, 401],
  );
  return status === 200 ? body.access_token : null;
};

const sameList = (a, b) => JSON.stringify([...(a ?? [])].sort()) === JSON.stringify([...(b ?? [])].sort());

const main = async () => {
  if (!frontendUrl || !bffPublicUrl) throw new Error('Thiếu FRONTEND_URL / BFF_PUBLIC_URL.');
  if (!env.KEYCLOAK_ADMIN_PASSWORD) throw new Error('Thiếu KEYCLOAK_ADMIN_PASSWORD.');
  console.log(`Keycloak ${host}, realm ${realm}, client ${clientId}${DRY_RUN ? '  (dry-run: không ghi)' : ''}`);

  // 1. Đăng nhập; mật khẩu mới chưa đúng thì dùng mật khẩu cũ rồi đổi.
  let token = await login(env.KEYCLOAK_ADMIN_PASSWORD);
  let rotateAdminPassword = false;
  if (!token) {
    if (!env.KEYCLOAK_ADMIN_PASSWORD_OLD) {
      throw new Error(
        `Không đăng nhập được tài khoản quản trị "${adminUser}" bằng KEYCLOAK_ADMIN_PASSWORD. Nếu keycloak_db được nạp từ máy ` +
          'local, đặt KEYCLOAK_ADMIN_PASSWORD_OLD = mật khẩu quản trị của máy local rồi chạy lại.',
      );
    }
    token = await login(env.KEYCLOAK_ADMIN_PASSWORD_OLD);
    if (!token) throw new Error('KEYCLOAK_ADMIN_PASSWORD và KEYCLOAK_ADMIN_PASSWORD_OLD đều không đăng nhập được.');
    rotateAdminPassword = true;
  }
  const auth = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' };
  const base = `/admin/realms/${encodeURIComponent(realm)}`;

  // 2. Client của BFF.
  const { body: clients } = await call(`${base}/clients?clientId=${encodeURIComponent(clientId)}`, { headers: auth });
  const client = clients?.find((item) => item.clientId === clientId);
  if (!client) throw new Error(`Realm ${realm} không có client ${clientId}.`);

  const wanted = {
    redirectUris: [`${bffPublicUrl}/${globalPrefix}/auth/google/callback`],
    webOrigins: [frontendUrl],
    postLogout: `${frontendUrl}/*`,
  };
  const changes = [];
  if (!sameList(client.redirectUris, wanted.redirectUris)) {
    changes.push(`redirectUris: ${JSON.stringify(client.redirectUris ?? [])} → ${JSON.stringify(wanted.redirectUris)}`);
  }
  if (!sameList(client.webOrigins, wanted.webOrigins)) {
    changes.push(`webOrigins: ${JSON.stringify(client.webOrigins ?? [])} → ${JSON.stringify(wanted.webOrigins)}`);
  }
  const currentPostLogout = client.attributes?.['post.logout.redirect.uris'];
  if (currentPostLogout !== wanted.postLogout) {
    changes.push(
      `post.logout.redirect.uris: ${JSON.stringify(currentPostLogout ?? '')} → ${JSON.stringify(wanted.postLogout)}`,
    );
  }
  let secretChanged = false;
  if (!KEEP_SECRET) {
    if (!env.KEYCLOAK_CLIENT_SECRET) throw new Error('Thiếu KEYCLOAK_CLIENT_SECRET (hoặc thêm --keep-secret).');
    const { body: current } = await call(`${base}/clients/${client.id}/client-secret`, { headers: auth });
    secretChanged = current?.value !== env.KEYCLOAK_CLIENT_SECRET;
    if (secretChanged) changes.push('secret: khác KEYCLOAK_CLIENT_SECRET → đặt lại (không in giá trị)');
  }

  if (!changes.length) console.log('  client: đúng, không đổi gì');
  for (const change of changes) console.log(`  client ${change}`);
  if (changes.length && !DRY_RUN) {
    const body = {
      ...client,
      redirectUris: wanted.redirectUris,
      webOrigins: wanted.webOrigins,
      attributes: { ...(client.attributes ?? {}), 'post.logout.redirect.uris': wanted.postLogout },
    };
    if (secretChanged) body.secret = env.KEYCLOAK_CLIENT_SECRET;
    else delete body.secret;
    await call(`${base}/clients/${client.id}`, { method: 'PUT', headers: auth, body: JSON.stringify(body) });
    console.log('  ✔ đã cập nhật client');
  }

  // 3. Mật khẩu quản trị.
  if (rotateAdminPassword) {
    console.log(`  tài khoản quản trị "${adminUser}": đang dùng mật khẩu cũ → đổi sang KEYCLOAK_ADMIN_PASSWORD`);
    if (!DRY_RUN) {
      const { body: users } = await call(
        `/admin/realms/master/users?username=${encodeURIComponent(adminUser)}&exact=true`,
        { headers: auth },
      );
      const admin = users?.[0];
      if (!admin) throw new Error(`Realm master không có người dùng ${adminUser}.`);
      await call(`/admin/realms/master/users/${admin.id}/reset-password`, {
        method: 'PUT',
        headers: auth,
        body: JSON.stringify({ type: 'password', value: env.KEYCLOAK_ADMIN_PASSWORD, temporary: false }),
      });
      console.log('  ✔ đã đổi mật khẩu quản trị (xoá KEYCLOAK_ADMIN_PASSWORD_OLD khỏi .env.production)');
    }
  } else {
    console.log(`  tài khoản quản trị "${adminUser}": KEYCLOAK_ADMIN_PASSWORD đúng`);
  }

  if (DRY_RUN) console.log('\nDry-run: chưa ghi gì.');
  else if (secretChanged) {
    console.log(
      '\nKhoá client vừa đổi: khởi động lại authorizer để dùng khoá mới (docker compose ... restart authorizer).',
    );
  }
};

main().catch((error) => {
  console.error(`✗ ${error.message}`);
  process.exit(1);
});
