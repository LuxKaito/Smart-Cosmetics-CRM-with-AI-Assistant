// Chụp ảnh giao diện cho tài liệu hướng dẫn (docs/huong-dan/anh/<tên>.png), với cả cửa hàng đang chạy
// (npm run docker:start:everything).
//
// Dùng:  node tools/docs/capture-screens.mjs            (chụp tất cả)
//        node tools/docs/capture-screens.mjs home cart  (chỉ chụp các ảnh có tên đó)
//
// - Admin và nhân viên đăng nhập bằng API với SEED_ADMIN_* / SEED_STAFF_* trong .env (không in mật khẩu).
// - Khách: script tự tạo một khách mẫu (email ...@example.test), đặt 1 đơn COD và 1 đơn SEPAY để có trang đơn hàng
//   và trang mã QR. Dữ liệu mẫu để lại giống tools/smoke/e2e.mjs.
// - Trước khi chụp: email (trừ @example.test) và số điện thoại bị che, ảnh QR bị làm mờ; trang danh sách khách/người
//   dùng: cột tên bị làm mờ (trừ tài khoản mẫu), danh sách khách lọc về tài khoản @example.test.
import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';

const root = resolve(import.meta.dirname, '..', '..');
const env = { ...process.env };
const envFile = resolve(root, '.env');
if (existsSync(envFile)) {
  for (const line of readFileSync(envFile, 'utf8').split(/\r?\n/)) {
    const m = /^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/.exec(line);
    if (m && env[m[1]] === undefined) env[m[1]] = m[2].replace(/^["']|["']$/g, '');
  }
}
const require = createRequire(import.meta.url);

// Kịch bản tự đăng ký tài khoản @example.test rồi đọc thư xác thực trong Mailpit: không chạy khi đang gửi thư thật.
if (env.MAIL_HOST && !['localhost', '127.0.0.1', 'mailpit'].includes(env.MAIL_HOST)) {
  console.error(`Chụp màn hình cần hộp thư thử Mailpit nhưng .env đang gửi thư thật qua ${env.MAIL_HOST}. Để trống MAIL_HOST trong .env rồi chạy: docker compose -f docker-compose.local.yaml up -d --no-deps --force-recreate mail`);
  process.exit(1);
}
const { chromium } = require(env.PLAYWRIGHT_CORE ?? 'C:/nvm4w/nodejs/node_modules/@playwright/mcp/node_modules/playwright-core');

const FRONT = env.GUIDE_FRONTEND_URL ?? env.FRONTEND_URL ?? 'http://localhost:3000';
const BASE = `${env.SMOKE_BFF_URL || env.BFF_PUBLIC_URL || 'http://localhost:3300'}/${env.GLOBAL_PREFIX || 'api/v1'}`;
const MAILPIT = `http://localhost:${env.MAILPIT_UI_PORT || 8025}`;
const OUT = resolve(root, 'docs', 'huong-dan', 'anh');
mkdirSync(OUT, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Phiên gọi API giữ cookie (giống trình duyệt). */
class Session {
  cookies = new Map();
  async call(method, path, body) {
    const response = await fetch(BASE + path, {
      method,
      headers: {
        'Content-Type': 'application/json',
        ...(this.cookies.size ? { Cookie: [...this.cookies].map(([k, v]) => `${k}=${v}`).join('; ') } : {}),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
      redirect: 'manual',
    });
    for (const cookie of response.headers.getSetCookie()) {
      const [pair] = cookie.split(';');
      const index = pair.indexOf('=');
      const value = pair.slice(index + 1);
      if (value) this.cookies.set(pair.slice(0, index).trim(), value);
    }
    const json = await response.json().catch(() => null);
    return { status: response.status, data: json?.data };
  }
  /** Cookie cho Playwright: BFF và frontend cùng ở localhost nên cookie dùng chung (cookie không phân biệt cổng). */
  browserCookies() {
    return [...this.cookies].map(([name, value]) => ({ name, value, domain: 'localhost', path: '/', httpOnly: true, sameSite: 'Lax' }));
  }
}

const loginAs = async (email, password, who) => {
  const session = new Session();
  const r = await session.call('POST', '/auth/login', { email, password });
  if (r.status !== 200) throw new Error(`Không đăng nhập được ${who} (HTTP ${r.status})`);
  return session;
};

const mailpitVerifyToken = async (email) => {
  for (let i = 0; i < 30; i += 1) {
    const search = await fetch(`${MAILPIT}/api/v1/search?query=${encodeURIComponent(`to:"${email}"`)}`).then((r) => r.json()).catch(() => null);
    const id = search?.messages?.[0]?.ID;
    if (id) {
      const message = await fetch(`${MAILPIT}/api/v1/message/${id}`).then((r) => r.json());
      const token = /verify-email\?token=([A-Za-z0-9._~%-]+)/.exec(`${message.Text ?? ''}${message.HTML ?? ''}`)?.[1];
      if (token) return token;
    }
    await sleep(1000);
  }
  throw new Error('Không thấy thư xác thực trong Mailpit');
};

/** Khách mẫu có 1 đơn COD (chờ xác nhận) và 1 đơn SEPAY (chờ thanh toán). */
const makeDemoCustomer = async () => {
  const tag = randomBytes(3).toString('hex');
  const email = `huong-dan-${tag}@example.test`;
  const password = `Hd!${randomBytes(6).toString('hex')}`;
  const session = new Session();
  const reg = await session.call('POST', '/auth/register', { email, password, name: 'Khách mẫu hướng dẫn' });
  if (![200, 201].includes(reg.status)) throw new Error(`Đăng ký khách mẫu lỗi (HTTP ${reg.status})`);
  await session.call('GET', `/auth/verify-email?token=${await mailpitVerifyToken(email)}`);
  const login = await session.call('POST', '/auth/login', { email, password });
  if (login.status !== 200) throw new Error(`Khách mẫu không đăng nhập được (HTTP ${login.status})`);

  const list = await session.call('GET', '/products?limit=12&inStock=true&sort=-soldCount');
  const [p1, p2] = (list.data?.items ?? []).filter((p) => Number(p.stock) >= 3);
  const address = {
    fullName: 'Khách mẫu hướng dẫn',
    phone: '0900000000',
    province: 'Thành phố Hồ Chí Minh',
    district: 'Quận 1',
    ward: 'Phường Bến Nghé',
    addressLine: '1 Đường mẫu',
  };
  await session.call('POST', '/cart/items', { productId: p1._id, quantity: 1 });
  const cod = await session.call('POST', '/orders', { shippingAddress: address, paymentMethod: 'COD', note: 'Đơn mẫu cho tài liệu' });
  await session.call('POST', '/cart/items', { productId: p2._id, quantity: 1 });
  const sepay = await session.call('POST', '/orders', { shippingAddress: address, paymentMethod: 'SEPAY' });
  // Để giỏ có hàng khi chụp trang giỏ và trang thanh toán.
  await session.call('POST', '/cart/items', { productId: p1._id, quantity: 1 });
  await session.call('POST', `/auth/favorites/${p2._id}`);
  return {
    session,
    productId: p1._id,
    cod: cod.data?.order,
    sepay: sepay.data?.order,
    paymentPath: sepay.data?.paymentUrl ? (() => { const u = new URL(sepay.data.paymentUrl, 'http://x'); return u.pathname + u.search; })() : '/checkout/payment',
  };
};

/** Che dữ liệu cá nhân trên trang trước khi chụp. */
const maskPersonalData = (page) =>
  page.evaluate(() => {
    const email = /[A-Za-z0-9._%+-]+@(?!example\.test\b)[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;
    const phone = /(?<!\d)(?:\+?84|0)(?:\d[ .]?){8,9}\d(?!\d)/g;
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const text = node.nodeValue;
      if (!text) continue;
      const masked = text
        .replace(email, (m) => `${m[0]}***@${m.split('@')[1].replace(/^[^.]+/, '***')}`)
        .replace(phone, (m) => (m.replace(/\D/g, '') === '0900000000' ? m : `${m.slice(0, 3)}* *** ***`));
      if (masked !== text) node.nodeValue = masked;
    }
    for (const input of document.querySelectorAll('input')) {
      if (email.test(input.value)) input.value = input.value.replace(email, '***@***');
      email.lastIndex = 0;
    }
    // Số tài khoản ngân hàng: dãy 8–19 chữ số đứng riêng (mã đơn DH…, số tiền có dấu chấm không bị ảnh hưởng).
    const account = /(?<![\w.,])\d{8,19}(?![\w.,])/g;
    const walker2 = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    for (let node = walker2.nextNode(); node; node = walker2.nextNode()) {
      const text = node.nodeValue;
      if (text && account.test(text)) node.nodeValue = text.replace(account, (m) => `•••• ${m.slice(-3)}`);
      account.lastIndex = 0;
    }
    // Cột tên khách trong bảng: làm mờ, trừ tài khoản mẫu.
    const nameHeader = /khách|họ tên|người nhận|người đặt|người dùng|tên/i;
    for (const table of document.querySelectorAll('table')) {
      const heads = [...table.querySelectorAll('thead th')];
      heads.forEach((th, index) => {
        if (!nameHeader.test(th.textContent ?? '')) return;
        for (const row of table.querySelectorAll('tbody tr')) {
          const cell = row.children[index];
          if (cell && cell.colSpan === 1 && !/Khách mẫu hướng dẫn|Khách thử E2E|example\.test/.test(cell.textContent ?? '')) {
            cell.style.filter = 'blur(5px)';
          }
        }
      });
    }
    // Tên chủ tài khoản ngân hàng: phần tử ngay sau nhãn "Tên tài khoản" / "Chủ tài khoản".
    for (const label of document.querySelectorAll('p, span, dt, div, label')) {
      if (label.children.length === 0 && /^(tên|chủ) tài khoản$/i.test(label.textContent?.trim() ?? '') && label.nextElementSibling) {
        label.nextElementSibling.style.filter = 'blur(6px)';
      }
    }
    for (const img of document.querySelectorAll('img[src*="qr.sepay.vn"], img[alt*="QR" i]')) img.style.filter = 'blur(7px)';
  });

const searchTestAccounts = async (page) => {
  const box = page.getByPlaceholder(/Tìm theo tên, email/);
  if (await box.count()) {
    await box.first().fill('example.test');
    await box.first().press('Enter');
    await sleep(1500);
  }
};

const openChat = async (page, { full = false } = {}) => {
  await page.getByLabel('Mở LuxBerry Assistant').click();
  await sleep(1200);
  if (full) {
    await page.getByLabel('Phóng to toàn màn hình').click();
    await sleep(800);
  }
};

const openFirst = (label) => async (page) => {
  await page.getByRole('button', { name: label }).first().click();
  await sleep(1000);
};

// ---------------------------------------------------------------------------------------------------------------
const onlyNames = new Set(process.argv.slice(2));
console.log('Tạo khách mẫu và đăng nhập admin, nhân viên…');
const demo = await makeDemoCustomer();
const admin = await loginAs(env.SEED_ADMIN_EMAIL, env.SEED_ADMIN_PASSWORD, 'admin');
const staff = await loginAs(env.SEED_STAFF_EMAIL, env.SEED_STAFF_PASSWORD, 'nhân viên');
const firstPost = (await new Session().call('GET', '/content/posts?category=NEWS&limit=1')).data?.items?.[0];
const codId = demo.cod?._id ?? demo.cod?.id;

// [tên ảnh, đường dẫn, vai trò, thao tác trước khi chụp]
const SHOTS = [
  ['home', '/', null],
  ['products', '/products', null],
  ['product-detail', `/products/${demo.productId}`, null],
  ['register', '/register', null],
  ['login', '/login', null],
  ['news', '/tin-tuc-luxberry', null],
  ['news-detail', firstPost ? `/tin-tuc-luxberry/${firstPost.slug}` : '/tin-tuc-luxberry', null],
  ['cart', '/cart', 'customer'],
  ['checkout', '/checkout', 'customer'],
  ['payment-qr', demo.paymentPath, 'customer'],
  ['account-orders', '/account/orders', 'customer'],
  ['account-order-detail', `/account/orders/${codId ?? ''}`, 'customer'],
  ['account-appointments', '/account/appointments', 'customer'],
  ['vouchers', '/account/vouchers', 'customer'],
  ['chat-widget', '/', 'customer', (page) => openChat(page)],
  ['chat-full', '/', 'customer', (page) => openChat(page, { full: true })],
  ['skin', '/skin', 'customer'],
  ['admin-overview', '/admin/overview', 'admin'],
  ['admin-products', '/admin/products', 'admin'],
  ['admin-product-form', '/admin/products', 'admin', openFirst(/Thêm sản phẩm/)],
  ['admin-content', '/admin/content', 'admin'],
  ['admin-post-form', '/admin/content', 'admin', openFirst(/Thêm bài viết/)],
  ['admin-vouchers', '/admin/vouchers', 'admin'],
  ['admin-users', '/admin/users', 'admin'],
  ['admin-payments', '/admin/payments', 'admin'],
  ['staff-overview', '/staff', 'staff'],
  ['staff-orders', '/staff/orders', 'staff'],
  ['staff-order-detail', `/staff/orders/${codId ?? ''}`, 'staff'],
  ['staff-appointments', '/staff/appointments', 'staff'],
  ['staff-customers', '/staff/customers', 'staff', searchTestAccounts],
];

const sessions = { customer: demo.session, admin, staff };
const browser = await chromium.launch({ channel: 'chrome', headless: true });
let failed = 0;
for (const [name, path, role, prepare] of SHOTS) {
  if (onlyNames.size && !onlyNames.has(name)) continue;
  const context = await browser.newContext({ viewport: { width: 1366, height: 820 }, deviceScaleFactor: 1, locale: 'vi-VN' });
  if (role) await context.addCookies(sessions[role].browserCookies());
  const page = await context.newPage();
  try {
    await page.goto(FRONT + path, { waitUntil: 'networkidle', timeout: 45_000 });
    await sleep(1200);
    if (prepare) await prepare(page);
    await page
      .waitForFunction(() => [...document.images].every((img) => img.complete), null, { timeout: 8000 })
      .catch(() => undefined);
    await maskPersonalData(page);
    await page.screenshot({ path: resolve(OUT, `${name}.png`) });
    console.log(`✓ ${name}  ${path}`);
  } catch (error) {
    failed += 1;
    console.log(`✗ ${name}  ${path}  ${error.message.split('\n')[0]}`);
  } finally {
    await context.close();
  }
}
await browser.close();
console.log(failed ? `${failed} ảnh lỗi` : 'Đã chụp xong.');
process.exitCode = failed ? 1 : 0;
