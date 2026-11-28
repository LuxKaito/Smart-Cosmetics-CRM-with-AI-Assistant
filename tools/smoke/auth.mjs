// Thử thật luồng xác thực qua BFF (mặc định BFF_PUBLIC_URL, http://localhost:3300), cần authorizer, user-access, Keycloak, Redis, Kafka đang chạy.
//
// Dùng:  node tools/smoke/auth.mjs
//
// Kịch bản: đăng ký → lấy liên kết xác thực từ sự kiện Kafka `user-registered` (dịch vụ mail có thể chưa chạy) → đăng nhập
// khi chưa xác thực (403) → xác thực email → đăng nhập → /auth/me → refresh → hồ sơ, địa chỉ, yêu thích → đổi mật khẩu
// → route cần quyền với khách (403) và với quản trị viên (SEED_ADMIN_EMAIL, nếu đã nạp dữ liệu mẫu) → đăng xuất.
// Script không in mật khẩu, token hay cookie.
import { randomBytes } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { Kafka, logLevel } from 'kafkajs';

const root = resolve(import.meta.dirname, '..', '..');
const env = { ...process.env };
const envFile = resolve(root, '.env');
if (existsSync(envFile)) {
  for (const line of readFileSync(envFile, 'utf8').split(/\r?\n/)) {
    const m = /^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/.exec(line);
    if (m && env[m[1]] === undefined) env[m[1]] = m[2].replace(/^["']|["']$/g, '');
  }
}

const BASE = (env.SMOKE_BFF_URL || env.BFF_PUBLIC_URL || 'http://localhost:3300') + '/' + (env.GLOBAL_PREFIX || 'api/v1');
const BROKERS = (env.KAFKA_BROKERS || 'localhost:9092').split(',');

let failures = 0;
const check = (name, ok, detail = '') => {
  if (!ok) failures += 1;
  console.log(`${ok ? 'OK  ' : 'FAIL'} ${name}${detail ? ' → ' + detail : ''}`);
};

/** Trình duyệt tối giản: giữ cookie giữa các lời gọi. */
class Session {
  cookies = new Map();

  async call(method, path, body) {
    const headers = { 'Content-Type': 'application/json' };
    if (this.cookies.size) headers.Cookie = [...this.cookies].map(([k, v]) => `${k}=${v}`).join('; ');
    const response = await fetch(BASE + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body), redirect: 'manual' });
    for (const cookie of response.headers.getSetCookie()) {
      const [pair, ...attributes] = cookie.split(';');
      const index = pair.indexOf('=');
      const name = pair.slice(0, index).trim();
      const value = pair.slice(index + 1);
      const expired = attributes.some((a) => /^\s*(max-age=0|expires=thu, 01 jan 1970)/i.test(a));
      if (!value || expired) this.cookies.delete(name);
      else this.cookies.set(name, value);
      this.lastCookieAttributes = { ...(this.lastCookieAttributes ?? {}), [name]: attributes.map((a) => a.trim().toLowerCase()) };
    }
    let json = null;
    try {
      json = await response.json();
    } catch {
      /* phản hồi không có thân JSON (chuyển hướng) */
    }
    return { status: response.status, json, location: response.headers.get('location') };
  }
}

const brief = (r) => `${r.status} ${r.json?.data?.code ?? (r.json?.success ? 'success' : '')}`.trim();

// ---------- nghe Kafka trước khi đăng ký để không lỡ sự kiện ----------
const kafka = new Kafka({ clientId: 'smoke-auth', brokers: BROKERS, logLevel: logLevel.NOTHING });
const consumer = kafka.consumer({ groupId: 'smoke-auth-' + randomBytes(4).toString('hex') });
const events = [];
const TOPICS = ['user-registered', 'email-verification-requested', 'customer-updated'];
// Chủ đề chưa từng có sự kiện thì chưa tồn tại và consumer không đăng ký nghe được; tạo trước (đã có thì bỏ qua).
const admin = kafka.admin();
await admin.connect();
await admin.createTopics({ waitForLeaders: true, topics: TOPICS.map((topic) => ({ topic })) });
await admin.disconnect();
await consumer.connect();
await consumer.subscribe({ topics: TOPICS, fromBeginning: false });
await consumer.run({
  eachMessage: async ({ topic, message }) => {
    try {
      events.push({ topic, value: JSON.parse(message.value.toString()) });
    } catch {
      /* bỏ qua thông điệp không phải JSON */
    }
  },
});
// Consumer mới cần vài giây để được gán phân vùng; đăng ký trước lúc đó thì sự kiện bị lỡ.
await new Promise((r) => setTimeout(r, 6000));

const waitForEvent = async (topic, predicate, timeoutMs = 15000) => {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const found = events.find((e) => e.topic === topic && predicate(e.value));
    if (found) return found.value;
    await new Promise((r) => setTimeout(r, 300));
  }
  return null;
};

const suffix = randomBytes(4).toString('hex');
const email = `smoke-${suffix}@example.test`;
const password = randomBytes(9).toString('base64url') + 'aA1';
const newPassword = randomBytes(9).toString('base64url') + 'bB2';
const customer = new Session();

try {
  // ---------- đăng ký ----------
  let r = await customer.call('POST', '/auth/register', { email, password, name: 'Khách Thử Nghiệm' });
  check('đăng ký', r.status === 201 && r.json?.success === true, brief(r));

  r = await customer.call('POST', '/auth/register', { email, password, name: 'Khách Thử Nghiệm' });
  check('đăng ký trùng email → 409 EMAIL_EXISTS', r.status === 409 && r.json?.data?.code === 'EMAIL_EXISTS', brief(r));

  r = await customer.call('POST', '/auth/register', { email: 'khong-phai-email', password: '123', name: '' });
  check('đăng ký dữ liệu sai → 400 VALIDATION_ERROR', r.status === 400 && r.json?.data?.code === 'VALIDATION_ERROR', brief(r));

  const registered = await waitForEvent('user-registered', (v) => v.email === email);
  check('Kafka user-registered có mã KH và liên kết xác thực', !!registered?.customerCode && /verify-email\?token=[0-9a-f]{64}$/.test(registered?.verifyUrl ?? ''), registered ? `customerCode=${registered.customerCode}` : 'không nhận được sự kiện');
  const token = new URL(registered?.verifyUrl ?? 'http://x/?token=').searchParams.get('token');

  // ---------- chưa xác thực email ----------
  r = await customer.call('POST', '/auth/login', { email, password });
  check('đăng nhập khi chưa xác thực → 403 EMAIL_NOT_VERIFIED, thông báo có "xác thực email"', r.status === 403 && r.json?.data?.code === 'EMAIL_NOT_VERIFIED' && /xác thực email/i.test(r.json?.message ?? ''), brief(r));

  r = await customer.call('POST', '/auth/resend-verification-email', { email });
  check('gửi lại thư xác thực → 200', r.status === 200 && r.json?.success === true, brief(r));
  r = await customer.call('POST', '/auth/resend-verification-email', { email: `khong-co-${suffix}@example.test` });
  check('gửi lại cho email không tồn tại → cùng kết quả 200', r.status === 200 && r.json?.success === true, brief(r));

  r = await customer.call('GET', '/auth/verify-email?token=' + '0'.repeat(64));
  check('xác thực với mã sai → 400 INVALID_VERIFICATION_TOKEN', r.status === 400 && r.json?.data?.code === 'INVALID_VERIFICATION_TOKEN', brief(r));

  r = await customer.call('GET', '/auth/verify-email?token=' + token);
  check('xác thực email', r.status === 200 && r.json?.data?.verified === true, brief(r));

  // ---------- đăng nhập ----------
  r = await customer.call('POST', '/auth/login', { email, password: 'sai-mat-khau' });
  check('sai mật khẩu → 401 INVALID_CREDENTIALS', r.status === 401 && r.json?.data?.code === 'INVALID_CREDENTIALS', brief(r));

  r = await customer.call('GET', '/auth/me');
  check('/auth/me khi chưa đăng nhập → 401 AUTH_REQUIRED', r.status === 401 && r.json?.data?.code === 'AUTH_REQUIRED' && r.json?.success === false, brief(r));

  r = await customer.call('POST', '/auth/login', { email, password });
  const loggedIn = r.json?.data?.user;
  check('đăng nhập', r.status === 200 && loggedIn?.email === email && loggedIn?.role === 'customer' && loggedIn?.customerCode === registered?.customerCode, `${brief(r)} role=${loggedIn?.role}`);
  const attributes = customer.lastCookieAttributes ?? {};
  check(
    'cookie access_token, refresh_token: httpOnly, SameSite=Lax, Path=/',
    ['access_token', 'refresh_token'].every((n) => customer.cookies.has(n) && attributes[n]?.includes('httponly') && attributes[n]?.includes('samesite=lax') && attributes[n]?.includes('path=/')),
    Object.entries(attributes).map(([n, a]) => `${n}: ${a.filter((x) => !x.startsWith('expires')).join(',')}`).join(' | '),
  );

  r = await customer.call('GET', '/auth/me');
  check('/auth/me', r.status === 200 && r.json?.data?.user?._id === loggedIn?._id && Array.isArray(r.json?.data?.user?.permissions), `${brief(r)} quyền=${r.json?.data?.user?.permissions?.length}`);
  r = await customer.call('GET', '/auth/me');
  check('/auth/me lần hai (đọc từ đệm Redis)', r.status === 200, brief(r));

  const oldAccess = customer.cookies.get('access_token');
  r = await customer.call('POST', '/auth/refresh', {});
  check('refresh → token mới', r.status === 200 && r.json?.data?.user?.email === email && customer.cookies.get('access_token') !== oldAccess, brief(r));

  // ---------- hồ sơ, địa chỉ, yêu thích ----------
  r = await customer.call('PATCH', '/auth/profile', { name: 'Khách Đã Đổi Tên', phone: '0901234567' });
  check('cập nhật hồ sơ', r.status === 200 && r.json?.data?.user?.name === 'Khách Đã Đổi Tên' && r.json?.data?.user?.phone === '0901234567', brief(r));
  const updated = await waitForEvent('customer-updated', (v) => v.customerCode === registered?.customerCode);
  check('Kafka customer-updated', updated?.name === 'Khách Đã Đổi Tên' && updated?.phone === '0901234567', updated ? 'đã nhận' : 'không nhận được sự kiện');

  r = await customer.call('PATCH', '/auth/profile', { phone: '12345' });
  check('số điện thoại sai → 400', r.status === 400, brief(r));

  const address = { fullName: 'Khách Thử', phone: '0901234567', province: 'Hà Nội', district: 'Cầu Giấy', ward: 'Dịch Vọng', addressLine: 'Số 1 Trần Thái Tông' };
  r = await customer.call('POST', '/auth/addresses', address);
  const first = r.json?.data?.addresses?.[0];
  check('thêm địa chỉ đầu tiên → mặc định', r.status === 201 && r.json?.data?.addresses?.length === 1 && first?.isDefault === true, brief(r));
  r = await customer.call('POST', '/auth/addresses', { ...address, label: 'Cơ quan', isDefault: true });
  const list = r.json?.data?.addresses ?? [];
  check('thêm địa chỉ thứ hai làm mặc định → chỉ một mặc định', list.length === 2 && list.filter((a) => a.isDefault).length === 1 && list[0].label === 'Cơ quan', brief(r));
  r = await customer.call('PATCH', `/auth/addresses/${first?._id}`, { ward: 'Mai Dịch', isDefault: true });
  check('sửa địa chỉ', r.status === 200 && r.json?.data?.addresses?.find((a) => a._id === first?._id)?.ward === 'Mai Dịch' && r.json?.data?.addresses?.filter((a) => a.isDefault).length === 1, brief(r));
  r = await customer.call('DELETE', `/auth/addresses/${first?._id}`);
  check('xoá địa chỉ mặc định → địa chỉ còn lại thành mặc định', r.status === 200 && r.json?.data?.addresses?.length === 1 && r.json?.data?.addresses?.[0]?.isDefault === true, brief(r));
  r = await customer.call('DELETE', '/auth/addresses/999999999');
  check('xoá địa chỉ không phải của mình → 404 ADDRESS_NOT_FOUND', r.status === 404 && r.json?.data?.code === 'ADDRESS_NOT_FOUND', brief(r));

  r = await customer.call('POST', '/auth/favorites/SP000001');
  check('thêm yêu thích', (r.status === 200 || r.status === 201) && r.json?.data?.savedProductIds?.includes('SP000001'), brief(r));
  await customer.call('POST', '/auth/favorites/SP000002');
  r = await customer.call('POST', '/auth/favorites/SP000001');
  check('thêm lặp lại không sinh trùng', r.json?.data?.savedProductIds?.filter((c) => c === 'SP000001').length === 1, brief(r));
  r = await customer.call('GET', '/auth/favorites');
  check('danh sách yêu thích', r.status === 200 && r.json?.data?.savedProductIds?.length === 2, `${brief(r)} items=${r.json?.data?.items?.length} (0 nếu catalog chưa chạy)`);
  r = await customer.call('DELETE', '/auth/favorites/SP000002');
  check('bỏ yêu thích', r.status === 200 && r.json?.data?.savedProductIds?.length === 1, brief(r));

  // ---------- phân quyền ----------
  r = await customer.call('GET', '/admin/users');
  check('khách gọi /admin/users → 403 FORBIDDEN', r.status === 403 && r.json?.data?.code === 'FORBIDDEN' && r.json?.success === false, brief(r));
  r = await customer.call('GET', '/staff/customers');
  check('khách gọi /staff/customers → 403 FORBIDDEN', r.status === 403 && r.json?.data?.code === 'FORBIDDEN', brief(r));

  const customerId = loggedIn?._id;
  if (env.SEED_ADMIN_EMAIL && env.SEED_ADMIN_PASSWORD) {
    const adminSession = new Session();
    r = await adminSession.call('POST', '/auth/login', { email: env.SEED_ADMIN_EMAIL, password: env.SEED_ADMIN_PASSWORD });
    if (r.status === 200) {
      check('quản trị viên đăng nhập', r.json?.data?.user?.role === 'admin', brief(r));
      const adminId = r.json?.data?.user?._id;
      r = await adminSession.call('GET', '/admin/users?limit=5');
      check('quản trị viên gọi /admin/users', r.status === 200 && Array.isArray(r.json?.data?.items) && r.json?.data?.stats?.admins >= 1, `${brief(r)} stats=${JSON.stringify(r.json?.data?.stats)}`);
      r = await adminSession.call('GET', '/staff/customers?limit=3&search=' + encodeURIComponent(email));
      check('tìm khách theo email ở /staff/customers', r.status === 200 && r.json?.data?.items?.[0]?.email === email, `${brief(r)} stats=${JSON.stringify(r.json?.data?.stats)}`);
      r = await adminSession.call('GET', `/staff/customers/${customerId}`);
      check('chi tiết khách', r.status === 200 && r.json?.data?.customer?.email === email, brief(r));

      const staffEmail = `smoke-staff-${suffix}@example.test`;
      r = await adminSession.call('POST', '/admin/users', { name: 'Nhân Viên Thử', email: staffEmail, password, role: 'staff', department: 'sales' });
      const staffId = r.json?.data?.user?._id;
      check('tạo nhân viên', r.status === 201 && r.json?.data?.user?.role === 'staff' && r.json?.data?.user?.emailVerified === true, brief(r));
      const staff = new Session();
      r = await staff.call('POST', '/auth/login', { email: staffEmail, password });
      check('nhân viên mới đăng nhập được ngay', r.status === 200 && r.json?.data?.user?.role === 'staff', brief(r));
      r = await staff.call('GET', '/staff/customers?limit=1');
      check('nhân viên gọi /staff/customers', r.status === 200, brief(r));
      r = await staff.call('GET', '/admin/users');
      check('nhân viên gọi /admin/users → 403', r.status === 403, brief(r));

      r = await adminSession.call('PATCH', `/admin/users/${staffId}/role`, { role: 'admin' });
      check('gán vai trò admin', r.status === 200 && r.json?.data?.user?.role === 'admin', brief(r));
      r = await staff.call('GET', '/admin/users?limit=1');
      check('quyền mới có hiệu lực ngay (đệm xác thực bị xoá)', r.status === 200, brief(r));
      r = await adminSession.call('PATCH', `/admin/users/${staffId}`, { department: 'support' });
      check('sửa quản trị viên khác → 403 ADMIN_UPDATE_DENIED', r.status === 403 && r.json?.data?.code === 'ADMIN_UPDATE_DENIED', brief(r));
      r = await adminSession.call('PATCH', `/admin/users/${adminId}/block`, { isBlocked: true });
      check('tự khoá mình → 403 CANNOT_BLOCK_SELF', r.status === 403 && r.json?.data?.code === 'CANNOT_BLOCK_SELF', brief(r));

      // Khoá khách: token đang dùng phải bị từ chối 403 USER_BLOCKED ngay, đăng nhập lại cũng 403.
      r = await adminSession.call('PATCH', `/admin/users/${customerId}/block`, { isBlocked: true });
      check('khoá khách', r.status === 200 && r.json?.data?.user?.isBlocked === true, brief(r));
      r = await customer.call('GET', '/auth/me');
      check('khách bị khoá gọi /auth/me → 403 USER_BLOCKED', r.status === 403 && r.json?.data?.code === 'USER_BLOCKED', brief(r));
      const blocked = new Session();
      r = await blocked.call('POST', '/auth/login', { email, password });
      check('khách bị khoá đăng nhập → 403 USER_BLOCKED', r.status === 403 && r.json?.data?.code === 'USER_BLOCKED', brief(r));
      r = await adminSession.call('PATCH', `/admin/users/${customerId}/block`, { isBlocked: false });
      check('mở khoá khách', r.status === 200 && r.json?.data?.user?.isBlocked === false, brief(r));
      r = await customer.call('POST', '/auth/login', { email, password });
      check('khách đăng nhập lại sau khi mở khoá', r.status === 200, brief(r));
      await adminSession.call('POST', '/auth/logout');
      await staff.call('POST', '/auth/logout');
    } else {
      console.log(`SKIP các bước của quản trị viên: không đăng nhập được bằng SEED_ADMIN_EMAIL (${brief(r)}). Chạy "npx nx run user-access:seed" trước.`);
    }
  } else {
    console.log('SKIP các bước của quản trị viên: thiếu SEED_ADMIN_EMAIL / SEED_ADMIN_PASSWORD.');
  }

  // ---------- đổi mật khẩu ----------
  const other = new Session();
  await other.call('POST', '/auth/login', { email, password });
  r = await customer.call('POST', '/auth/change-password', { currentPassword: 'sai-mat-khau', newPassword });
  check('đổi mật khẩu với mật khẩu hiện tại sai → 401 INVALID_CURRENT_PASSWORD', r.status === 401 && r.json?.data?.code === 'INVALID_CURRENT_PASSWORD', brief(r));
  // Frontend gặp 401 sẽ tự gọi refresh; phiên vẫn phải còn nguyên.
  r = await customer.call('POST', '/auth/refresh', {});
  check('phiên vẫn còn sau lần đổi mật khẩu sai', r.status === 200, brief(r));
  r = await customer.call('POST', '/auth/change-password', { currentPassword: password, newPassword });
  check('đổi mật khẩu', r.status === 200 && r.json?.data?.passwordChanged === true, brief(r));
  r = await customer.call('GET', '/auth/me');
  check('thiết bị vừa đổi mật khẩu vẫn đăng nhập', r.status === 200, brief(r));
  r = await other.call('GET', '/auth/me');
  check('thiết bị khác bị đăng xuất → 401', r.status === 401, brief(r));
  r = await other.call('POST', '/auth/refresh', {});
  check('thiết bị khác không làm mới phiên được → 401, cookie bị xoá', r.status === 401 && !other.cookies.has('refresh_token'), brief(r));
  r = await new Session().call('POST', '/auth/login', { email, password });
  check('mật khẩu cũ không còn dùng được', r.status === 401, brief(r));

  // ---------- đăng xuất ----------
  const tokenBeforeLogout = customer.cookies.get('access_token');
  r = await customer.call('POST', '/auth/logout');
  check('đăng xuất → xoá cookie', r.status === 200 && r.json?.data?.loggedOut === true && !customer.cookies.has('access_token') && !customer.cookies.has('refresh_token'), brief(r));
  const replay = new Session();
  replay.cookies.set('access_token', tokenBeforeLogout);
  r = await replay.call('GET', '/auth/me');
  check('access token cũ bị từ chối sau khi đăng xuất → 401 INVALID_TOKEN', r.status === 401 && r.json?.data?.code === 'INVALID_TOKEN', brief(r));

  r = await new Session().call('GET', '/auth/google');
  check('đăng nhập Google', r.status === 302 || (r.status === 503 && r.json?.data?.code === 'GOOGLE_LOGIN_UNAVAILABLE'), r.status === 302 ? '302 → Keycloak' : brief(r) + ' (chưa cấu hình khoá Google)');
} finally {
  await consumer.disconnect();
}

console.log(failures === 0 ? '\nTẤT CẢ ĐỀU ĐẠT' : `\n${failures} BƯỚC KHÔNG ĐẠT`);
process.exit(failures === 0 ? 0 : 1);
