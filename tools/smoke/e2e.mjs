// Thử toàn bộ hệ thống từ đầu tới cuối qua BFF thật (mặc định BFF_PUBLIC_URL, http://localhost:3300), với mọi dịch vụ đang chạy
// (docker compose -f docker-compose.provider.yaml up -d && docker compose -f docker-compose.local.yaml up -d).
//
// Dùng:  node tools/smoke/e2e.mjs
//
// Kịch bản:
//  1. khách vãng lai thêm giỏ → đăng ký → đọc thư xác thực trong Mailpit → xác thực → đăng nhập (giỏ được gộp)
//  2. yêu thích (lấy thông tin sản phẩm từ catalog) → tóm tắt thanh toán → đặt đơn COD (catalog giữ hàng thật)
//  3. đặt đơn SEPAY → xem mã QR → giả lập SePay gửi webhook có chữ ký → đơn chuyển "đã thanh toán"
//  4. nhân viên xác nhận đơn COD (hoá đơn PDF tải lên media) → đang giao → đã giao → khách đánh giá sản phẩm
//  5. quản trị viên xem tổng quan, sản phẩm, khoản tiền chưa khớp; nhân viên không xác nhận được đơn chờ thanh toán;
//     bài viết HTML được làm sạch, gỡ xuất bản thì 404; ghim bài có ở ?pinned=true; banner BRAND và bộ lọc sản phẩm
//     có ở API công khai; banner BESTSELLER hẹn giờ tương lai chưa hiện cho khách;
//     `category` chỉ nhận NEWS|REVIEW|POLICY; trang /news, /reviews, /stores, /policies/returns của frontend (FRONTEND_URL)
//     trả 200, route tiếng Việt cũ chuyển hướng 308
//  5b. flash sale: giá flash ở máy chủ, quá giới hạn mỗi đơn bị chặn, đặt đơn trừ suất, huỷ đơn trả suất
//  6. chatbot qua BFF (SSE, token chatbot do authorizer ký) → thư đơn hàng trong Mailpit → dữ liệu đã sang database chatbot
//  7. quên mật khẩu (chính khách thử ở bước 1, sau khi đã đăng xuất): thư trong Mailpit → đặt lại → đăng nhập bằng mật khẩu mới,
//     mật khẩu cũ bị từ chối, dùng lại link bị từ chối; email không có tài khoản cũng nhận đúng câu trả lời chung
// Dữ liệu thử để lại cả hai phía (khách "Khách thử E2E", email e2e-…@example.test) để hai bên vẫn khớp nhau.
// Script không in mật khẩu, token hay cookie.
import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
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
const require = createRequire(resolve(root, 'package.json'));

// Kịch bản tự đăng ký tài khoản @example.test rồi đọc thư xác thực trong Mailpit: không chạy khi đang gửi thư thật.
if (env.MAIL_HOST && !['localhost', '127.0.0.1', 'mailpit'].includes(env.MAIL_HOST)) {
  console.error(
    `e2e cần hộp thư thử Mailpit nhưng .env đang gửi thư thật qua ${env.MAIL_HOST}. Để trống MAIL_HOST trong .env rồi chạy: docker compose -f docker-compose.local.yaml up -d --no-deps --force-recreate mail`,
  );
  process.exit(1);
}
const { Client } = require('pg');

const BFF = env.SMOKE_BFF_URL || env.BFF_PUBLIC_URL || 'http://localhost:3300';
const BASE = `${BFF}/${env.GLOBAL_PREFIX || 'api/v1'}`;
const MAILPIT = `http://localhost:${env.MAILPIT_UI_PORT || 8025}`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let failures = 0;
const check = (name, ok, detail = '') => {
  if (!ok) failures += 1;
  console.log(`${ok ? 'OK  ' : 'FAIL'} ${name}${detail ? ' → ' + detail : ''}`);
  return ok;
};
const brief = (r) => `${r.status} ${r.json?.data?.code ?? r.json?.message ?? ''}`.trim();

/** Trình duyệt tối giản: giữ cookie giữa các lời gọi. */
class Session {
  cookies = new Map();
  headers(extra = {}) {
    const headers = { ...extra };
    if (this.cookies.size) headers.Cookie = [...this.cookies].map(([k, v]) => `${k}=${v}`).join('; ');
    return headers;
  }
  keep(response) {
    for (const cookie of response.headers.getSetCookie()) {
      const [pair, ...attributes] = cookie.split(';');
      const index = pair.indexOf('=');
      const name = pair.slice(0, index).trim();
      const value = pair.slice(index + 1);
      const expired = attributes.some((a) => /^\s*(max-age=0|expires=thu, 01 jan 1970)/i.test(a));
      if (!value || expired) this.cookies.delete(name);
      else this.cookies.set(name, value);
    }
  }
  async call(method, path, body) {
    const response = await fetch(BASE + path, {
      method,
      headers: this.headers({ 'Content-Type': 'application/json' }),
      body: body === undefined ? undefined : JSON.stringify(body),
      redirect: 'manual',
    });
    this.keep(response);
    let json = null;
    try {
      json = await response.json();
    } catch {
      /* không có thân JSON */
    }
    return { status: response.status, json, data: json?.data };
  }
  /** Đọc luồng SSE tới hết, trả các sự kiện và thời điểm (ms) nhận sự kiện đầu và cuối. */
  async stream(path, body) {
    const started = Date.now();
    const response = await fetch(BASE + path, {
      method: 'POST',
      headers: this.headers({ 'Content-Type': 'application/json', Accept: 'text/event-stream' }),
      body: JSON.stringify(body),
    });
    this.keep(response);
    const events = [];
    const times = [];
    if (!response.ok || !response.body) return { status: response.status, events, times, text: await response.text() };
    const decoder = new TextDecoder();
    let buffer = '';
    for await (const chunk of response.body) {
      buffer += decoder.decode(chunk, { stream: true });
      let index;
      while ((index = buffer.indexOf('\n\n')) >= 0) {
        const block = buffer.slice(0, index);
        buffer = buffer.slice(index + 2);
        const event = /^event:\s*(.+)$/m.exec(block)?.[1]?.trim() ?? 'message';
        const data = block
          .split('\n')
          .filter((l) => l.startsWith('data:'))
          .map((l) => l.slice(5).trim())
          .join('\n');
        events.push({ event, data });
        times.push(Date.now() - started);
      }
    }
    return { status: response.status, events, times };
  }
}

const login = async (session, email, password) => session.call('POST', '/auth/login', { email, password });

const mailpitSearch = async (query) => {
  const response = await fetch(`${MAILPIT}/api/v1/search?query=${encodeURIComponent(query)}&limit=50`);
  return response.ok ? ((await response.json()).messages ?? []) : [];
};
const mailpitText = async (id) => {
  const response = await fetch(`${MAILPIT}/api/v1/message/${id}`);
  const message = await response.json();
  return `${message.Text ?? ''}\n${message.HTML ?? ''}`;
};
const waitFor = async (fn, { timeoutMs = 30_000, everyMs = 1000 } = {}) => {
  const until = Date.now() + timeoutMs;
  for (;;) {
    const value = await fn();
    if (value) return value;
    if (Date.now() > until) return value;
    await sleep(everyMs);
  }
};

const chatbotDb = () =>
  new Client({
    host: env.CHATBOT_DB_HOST || 'localhost',
    port: Number(env.CHATBOT_DB_PORT || 5433),
    user: env.CHATBOT_DB_USERNAME,
    password: env.CHATBOT_DB_PASSWORD,
    database: env.CHATBOT_DB_NAME,
  });

// =====================================================================================================
console.log(`BFF: ${BASE}`);
const tag = randomBytes(3).toString('hex');
const email = `e2e-${tag}@example.test`;
const password = `E2e!${randomBytes(6).toString('hex')}`;
const customer = new Session();

// ---------- 1. giỏ của khách vãng lai, đăng ký, xác thực email, đăng nhập ----------
console.log('\n# 1. Đăng ký và đăng nhập');
const productList = await customer.call('GET', '/products?limit=12&inStock=true&sort=-soldCount');
const products = (productList.data?.items ?? []).filter((p) => Number(p.stock) >= 3);
check('danh sách sản phẩm còn hàng', products.length >= 2, `${products.length} sản phẩm`);
const [p1, p2] = products;

const guestAdd = await customer.call('POST', '/cart/items', { productId: p1._id, quantity: 1 });
check(
  'khách vãng lai thêm giỏ (cookie cart_token)',
  [200, 201].includes(guestAdd.status) && customer.cookies.has('cart_token'),
  brief(guestAdd),
);

const register = await customer.call('POST', '/auth/register', { email, password, name: `Khách thử E2E ${tag}` });
check('đăng ký', [200, 201].includes(register.status), brief(register));

const verifyMail = await waitFor(async () => (await mailpitSearch(`to:"${email}"`))[0]);
check('thư xác thực tới Mailpit', Boolean(verifyMail), verifyMail?.Subject ?? 'không thấy thư');
const verifyToken = verifyMail
  ? /verify-email\?token=([A-Za-z0-9._~%-]+)/.exec(await mailpitText(verifyMail.ID))?.[1]
  : undefined;
check('thư có liên kết xác thực', Boolean(verifyToken));
const verify = await customer.call('GET', `/auth/verify-email?token=${verifyToken}`);
check('xác thực email', verify.status === 200, brief(verify));

const customerLogin = await login(customer, email, password);
const customerCode = customerLogin.data?.user?.customerCode ?? customerLogin.data?.user?.customer_code;
check(
  'đăng nhập khách',
  customerLogin.status === 200 && customer.cookies.has('access_token'),
  `${brief(customerLogin)} mã ${customerCode}`,
);
const me = await customer.call('GET', '/auth/me');
check('/auth/me', me.status === 200 && me.data?.user?.email === email, brief(me));

const cartAfterLogin = await customer.call('GET', '/cart');
const cartCodes = (cartAfterLogin.data?.cart?.items ?? []).map((i) => i.productId?._id ?? i.productId);
check('giỏ vãng lai được gộp sau đăng nhập', cartCodes.includes(p1._id), JSON.stringify(cartCodes));

// ---------- 2. yêu thích, tóm tắt thanh toán, đơn COD ----------
console.log('\n# 2. Yêu thích và đơn COD');
await customer.call('POST', `/auth/favorites/${p2._id}`);
const favorites = await customer.call('GET', '/auth/favorites');
const favorite = (favorites.data?.items ?? []).find((p) => p._id === p2._id);
check('yêu thích kèm thông tin sản phẩm từ catalog', Boolean(favorite?.name), favorite?.name ?? brief(favorites));

const before = await customer.call('GET', `/products/${p1._id}`);
const stockBefore = Number(before.data?.product?.stock);
await customer.call('PATCH', `/cart/items/${p1._id}`, { quantity: 2 });
const address = {
  fullName: `Khách thử E2E ${tag}`,
  phone: '0901234567',
  province: 'Thành phố Hồ Chí Minh',
  district: 'Quận 1',
  ward: 'Phường Bến Nghé',
  addressLine: '1 Đường thử nghiệm',
};
const summary = await customer.call('GET', `/checkout/summary?province=${encodeURIComponent(address.province)}`);
check(
  'tóm tắt thanh toán tính ở server',
  summary.status === 200 && summary.data?.total > 0 && summary.data?.availablePaymentMethods?.includes('SEPAY'),
  `${brief(summary)} tổng ${summary.data?.total}`,
);

const cod = await customer.call('POST', '/orders', {
  shippingAddress: address,
  paymentMethod: 'COD',
  note: 'Đơn thử E2E',
});
const codCode = cod.data?.order?.orderCode;
check(
  'đặt đơn COD (saga + catalog giữ hàng thật)',
  [200, 201].includes(cod.status) && /^DH\d{6}$/.test(codCode ?? ''),
  `${brief(cod)} ${codCode} ${cod.data?.successUrl ?? ''}`,
);
const after = await customer.call('GET', `/products/${p1._id}`);
check(
  'tồn khả dụng giảm đúng số đã giữ',
  Number(after.data?.product?.stock) === stockBefore - 2,
  `${stockBefore} → ${after.data?.product?.stock}`,
);
const cartEmpty = await customer.call('GET', '/cart');
check('giỏ được xoá sau khi đặt', (cartEmpty.data?.cart?.items ?? []).length === 0);

// ---------- 3. đơn SEPAY và webhook ----------
console.log('\n# 3. Thanh toán SePay');
await customer.call('POST', '/cart/items', { productId: p2._id, quantity: 1 });
const sepay = await customer.call('POST', '/orders', { shippingAddress: address, paymentMethod: 'SEPAY' });
const sepayCode = sepay.data?.order?.orderCode;
check(
  'đặt đơn SEPAY',
  [200, 201].includes(sepay.status) && Boolean(sepay.data?.paymentUrl),
  `${brief(sepay)} ${sepayCode} ${sepay.data?.paymentUrl ?? ''}`,
);
const payment = await customer.call('GET', `/payments/orders/${sepayCode}`);
check(
  'thông tin thanh toán có mã QR và nội dung chuyển khoản LB… (mã thanh toán)',
  payment.status === 200 &&
    /^https:\/\/qr\.sepay\.vn\/img\?/.test(payment.data?.qrUrl ?? '') &&
    payment.data?.transferContent === 'LB' + sepayCode.slice(2),
  `${brief(payment)} ${payment.data?.status} còn ${payment.data?.remainingAmount ?? payment.data?.amount}`,
);
const simulate = spawnSync(
  process.execPath,
  [resolve(root, 'tools/dev/sepay-simulate.mjs'), sepayCode, '--url', `${BASE}/webhooks/sepay`],
  {
    cwd: root,
    encoding: 'utf8',
  },
);
check(
  'webhook SePay có chữ ký được nhận',
  simulate.status === 0 && /"success":\s*true/.test(simulate.stdout),
  simulate.stdout.trim().split('\n').pop(),
);
const paid = await waitFor(
  async () => {
    const r = await customer.call('GET', `/payments/orders/${sepayCode}`);
    return r.data?.status === 'PAID' ? r : null;
  },
  { timeoutMs: 15_000 },
);
check('đơn SEPAY chuyển PAID', Boolean(paid), paid ? `${paid.data.orderStatus}` : 'chưa PAID');

// ---------- 4. nhân viên xử lý đơn COD, khách đánh giá ----------
console.log('\n# 4. Nhân viên xử lý đơn và đánh giá');
const staff = new Session();
const staffLogin = await login(staff, env.SEED_STAFF_EMAIL, env.SEED_STAFF_PASSWORD);
check('đăng nhập nhân viên', staffLogin.status === 200, brief(staffLogin));
const staffList = await staff.call('GET', `/staff/orders?search=${codCode}`);
check(
  'nhân viên tìm thấy đơn',
  (staffList.data?.items ?? []).some((o) => o.orderCode === codCode),
  brief(staffList),
);
const confirm = await staff.call('PATCH', `/staff/orders/${codCode}/confirm`);
const invoiceUrl = confirm.data?.order?.invoiceUrl;
check(
  'xác nhận đơn (saga: PDF → media)',
  confirm.status === 200 && Boolean(invoiceUrl),
  `${brief(confirm)} ${invoiceUrl ?? ''}`,
);
if (invoiceUrl) {
  const pdf = await fetch(invoiceUrl.replace(/^https?:\/\/[^/]+/, BFF));
  const head = Buffer.from(await pdf.arrayBuffer())
    .subarray(0, 5)
    .toString();
  check('tải hoá đơn PDF qua /files', pdf.ok && head === '%PDF-', `${pdf.status} ${head}`);
}
const shipping = await staff.call('PATCH', `/staff/orders/${codCode}/status`, { orderStatus: 'SHIPPING' });
check('chuyển đang giao', shipping.status === 200, brief(shipping));
const delivered = await staff.call('PATCH', `/staff/orders/${codCode}/status`, { orderStatus: 'DELIVERED' });
check(
  'chuyển đã giao',
  delivered.status === 200 && delivered.data?.order?.paymentStatus === 'PAID',
  `${brief(delivered)} ${delivered.data?.order?.paymentStatus}`,
);
const forbidden = await customer.call('GET', '/staff/orders');
check('khách gọi API nhân viên bị chặn', forbidden.status === 403, brief(forbidden));

// catalog chốt phần giữ hàng khi nhận sự kiện DELIVERED qua Kafka; đánh giá cần khách đã mua.
const eligible = await waitFor(async () => {
  const r = await customer.call('GET', `/reviews/products/${p1._id}`);
  return r.data?.eligibility?.canReview ? r : null;
});
check('khách đủ điều kiện đánh giá sau khi đơn đã giao', Boolean(eligible));
const review = await customer.call('POST', `/reviews/products/${p1._id}`, {
  rating: 5,
  comment: 'Sản phẩm dùng tốt (đánh giá thử E2E).',
});
check(
  'gửi đánh giá',
  [200, 201].includes(review.status),
  `${brief(review)} ${JSON.stringify(review.data?.summary ?? {})}`,
);
const publicReviews = await new Session().call('GET', `/reviews/products/${p1._id}`);
check('danh sách đánh giá công khai không lộ email', !JSON.stringify(publicReviews.json ?? {}).includes('@'));

// ---------- 5. quản trị ----------
console.log('\n# 5. Quản trị');
const admin = new Session();
const adminLogin = await login(admin, env.SEED_ADMIN_EMAIL, env.SEED_ADMIN_PASSWORD);
check('đăng nhập quản trị', adminLogin.status === 200, brief(adminLogin));
const overview = await admin.call('GET', '/admin/overview?preset=30d');
check(
  'tổng quan quản trị (order + catalog + user-access)',
  overview.status === 200 && overview.data?.totalOrders > 0 && !(overview.data?.unavailable ?? []).length,
  `${brief(overview)} đơn ${overview.data?.totalOrders} doanh thu ${overview.data?.totalRevenue} thiếu ${JSON.stringify(overview.data?.unavailable ?? [])}`,
);
const adminProducts = await admin.call('GET', '/admin/products?limit=2');
check(
  'danh sách sản phẩm quản trị',
  adminProducts.status === 200 && adminProducts.data?.stats?.total >= 2288,
  `${brief(adminProducts)} ${adminProducts.data?.stats?.total}`,
);
const unmatched = await admin.call('GET', '/admin/payments/unmatched');
check('danh sách tiền về chưa khớp', unmatched.status === 200, brief(unmatched));
const staffOverview = await staff.call('GET', '/staff/overview');
check(
  'tổng quan nhân viên',
  staffOverview.status === 200 && staffOverview.data?.customers?.total >= 400,
  `${brief(staffOverview)} khách ${staffOverview.data?.customers?.total}`,
);

// Đơn chờ thanh toán: nhân viên không xác nhận được (chỉ hệ thống chuyển khi nhận tiền); khách tự huỷ để trả hàng.
await customer.call('POST', '/cart/items', { productId: p2._id, quantity: 1 });
const unpaid = await customer.call('POST', '/orders', { shippingAddress: address, paymentMethod: 'SEPAY' });
const unpaidCode = unpaid.data?.order?.orderCode;
const confirmUnpaid = await staff.call('PATCH', `/staff/orders/${unpaidCode}/confirm`);
check(
  'nhân viên không xác nhận được đơn chờ thanh toán',
  confirmUnpaid.status >= 400 && confirmUnpaid.status < 500,
  brief(confirmUnpaid),
);
const cancelUnpaid = await customer.call('PATCH', `/orders/${unpaidCode}/cancel`, { reason: 'Huỷ đơn thử E2E' });
check('khách huỷ đơn chờ thanh toán', cancelUnpaid.status === 200, brief(cancelUnpaid));

// Bài viết HTML: làm sạch khi lưu, gỡ xuất bản thì trang công khai trả 404.
const postSlug = `e2e-bai-viet-${tag}`;
const created = await admin.call('POST', '/admin/content/posts', {
  type: 'NEWS',
  title: `Bài thử E2E ${tag}`,
  slug: postSlug,
  contentFormat: 'HTML',
  status: 'PUBLISHED',
  content: '<p>Xin chào</p><script>alert(1)</script><img src="/a.png" onerror="alert(1)">',
});
const postId = created.data?.post?._id;
const savedHtml = created.data?.post?.content ?? '';
check(
  'bài HTML được làm sạch khi lưu',
  [200, 201].includes(created.status) && savedHtml.includes('Xin chào') && !/script|onerror/i.test(savedHtml),
  `${brief(created)} ${savedHtml}`,
);
const publicPost = await new Session().call('GET', `/content/posts/${postSlug}`);
check(
  'bài đã xuất bản xem được công khai, không có script',
  publicPost.status === 200 && !/script|onerror/i.test(publicPost.data?.post?.content ?? ''),
  brief(publicPost),
);

// Ghim bài lên "Góc làm đẹp": PUT pins thay cả danh sách, nên giữ các bài đang ghim rồi trả lại như cũ ở cuối bước.
const pinnedBefore = await new Session().call('GET', '/content/posts?pinned=true&limit=8');
const existingPins = (pinnedBefore.data?.items ?? []).map((p) => p._id);
const pinIds = [postId, ...existingPins.filter((id) => id !== postId)].slice(0, 8);
const pinned = await admin.call('PUT', '/admin/content/posts/pins', { ids: pinIds });
check(
  'ghim bài viết lên trang chủ',
  pinned.status === 200 && pinned.data?.items?.[0]?._id === postId && pinned.data.items[0].pinnedOrder === 0,
  brief(pinned),
);
const pinnedList = await new Session().call('GET', '/content/posts?pinned=true&limit=8');
check(
  'bài ghim có ở ?pinned=true, đứng đầu',
  pinnedList.status === 200 && pinnedList.data?.items?.[0]?._id === postId,
  `${brief(pinnedList)} ${(pinnedList.data?.items ?? []).length} bài`,
);
const slots = await admin.call('GET', '/admin/content/slots');
check(
  'danh sách ô trang chủ kèm số bài ghim',
  slots.status === 200 &&
    (slots.data?.items ?? []).map((s) => s.position).join(',') === 'HERO,PROMO,HOT,BESTSELLER,BRAND' &&
    slots.data?.postPins?.limit === 8 &&
    slots.data.postPins.count >= 1,
  brief(slots),
);
const unpinned = await admin.call('PUT', '/admin/content/posts/pins', { ids: existingPins });
check('trả lại danh sách ghim như cũ', unpinned.status === 200, brief(unpinned));

await admin.call('PUT', `/admin/content/posts/${postId}`, { status: 'DRAFT' });
const draftPost = await new Session().call('GET', `/content/posts/${postSlug}`);
check('gỡ xuất bản → trang công khai 404', draftPost.status === 404, brief(draftPost));
const removed = await admin.call('DELETE', `/admin/content/posts/${postId}`);
check('xoá bài thử', removed.status === 200, brief(removed));
const brands = await new Session().call('GET', '/content/banners?position=BRAND');
check(
  'banner BRAND có ở API công khai (dải thương hiệu trang chủ)',
  brands.status === 200 && (brands.data?.items ?? []).length > 0,
  `${(brands.data?.items ?? []).length} banner`,
);

// Banner hẹn giờ: ô Bán chạy (1 ảnh) nhận ảnh lên lịch ở tương lai xa; khách chưa thấy ảnh đó. Nếu đã có ảnh
// BESTSELLER đang bật không hết hạn (chiếm ô mọi lúc) thì ô phải báo đầy (409) thay vì nhận thêm.
const scheduledStart = new Date(Date.now() + 365 * 24 * 3600 * 1000);
const scheduledBanner = await admin.call('POST', '/admin/content/banners', {
  title: `Banner hẹn giờ E2E ${tag}`,
  imageUrl: '/images/e2e-scheduled.png',
  position: 'BESTSELLER',
  startsAt: scheduledStart.toISOString(),
  endsAt: new Date(scheduledStart.getTime() + 24 * 3600 * 1000).toISOString(),
});
const scheduledId = scheduledBanner.data?.banner?._id;
if (scheduledBanner.status === 409) {
  check(
    'ô Bán chạy đã có ảnh không hết hạn → báo BANNER_SLOT_FULL',
    scheduledBanner.json?.data?.code === 'BANNER_SLOT_FULL' && scheduledBanner.json?.data?.details?.limit === 1,
    brief(scheduledBanner),
  );
} else {
  check(
    'tạo banner BESTSELLER hẹn giờ tương lai',
    [200, 201].includes(scheduledBanner.status) && scheduledBanner.data?.banner?.displayStatus === 'SCHEDULED',
    brief(scheduledBanner),
  );
  const publicBestsellers = await new Session().call('GET', '/content/banners?position=BESTSELLER');
  check(
    'banner chưa tới giờ không có ở /content/banners',
    publicBestsellers.status === 200 && !(publicBestsellers.data?.items ?? []).some((b) => b._id === scheduledId),
    `${(publicBestsellers.data?.items ?? []).length} banner`,
  );
}
if (scheduledId) {
  const removedBanner = await admin.call('DELETE', `/admin/content/banners/${scheduledId}`);
  check('xoá banner hẹn giờ thử', removedBanner.status === 200, brief(removedBanner));
}

const filters = await new Session().call('GET', '/products/filters');
check(
  'bộ lọc sản phẩm từ catalog',
  filters.status === 200 && filters.data?.brands?.length > 0 && filters.data?.skinTypes?.length > 0,
  `${filters.data?.brands?.length} thương hiệu, ${filters.data?.skinTypes?.length} loại da`,
);

// Route tiếng Anh: `category` chỉ nhận NEWS|REVIEW|POLICY; alias tiếng Việt cũ (tin-tuc…) không lỗi mà trả danh sách
// rỗng (200, 0 bài), như danh mục sản phẩm lạ. Trang mới của frontend trả 200 và có bài; route cũ chuyển hướng 308.
const postsOf = (category) =>
  new Session().call('GET', `/content/posts?category=${encodeURIComponent(category)}&limit=1`);
const firstSlug = {};
for (const category of ['NEWS', 'REVIEW']) {
  const list = await postsOf(category);
  const items = list.data?.items ?? [];
  firstSlug[category] = items[0]?.slug;
  check(
    `API bài viết category=${category} có bài`,
    list.status === 200 && items.length > 0,
    `${brief(list)} ${items.length} bài`,
  );
}
const legacyCategory = await postsOf('tin-tuc');
check(
  'API bài viết category=tin-tuc (alias cũ) không còn được nhận: 200, danh sách rỗng',
  legacyCategory.status === 200 && (legacyCategory.data?.items ?? []).length === 0,
  `${brief(legacyCategory)} ${(legacyCategory.data?.items ?? []).length} bài`,
);
const FRONTEND = (env.FRONTEND_URL || 'http://localhost:3000').replace(/\/+$/, '');
const openPage = (path) => fetch(FRONTEND + path, { redirect: 'manual' }).catch((error) => ({ status: 0, error }));
// [đường dẫn, slug bài phải thấy]; slug null: trang không phải danh sách bài, chỉ cần 200.
for (const [path, slug] of [
  ['/news', firstSlug.NEWS],
  ['/reviews', firstSlug.REVIEW],
  ['/stores', null],
  ['/policies/returns', null],
]) {
  const listing = slug !== null;
  const page = await openPage(path);
  const html = page.status === 200 ? await page.text() : '';
  // Trang danh sách phải hiện bài đầu tiên của API (link `/news/<slug>`), không chỉ khung trang.
  const ok = page.status === 200 && (!listing || (Boolean(slug) && html.includes(`${path}/${slug}`)));
  check(`trang ${path} trả 200${listing ? ' và có bài' : ''}`, ok, `${page.status || page.error?.message}`);
}
const legacyRoutes = [
  ['/tin-tuc-luxberry', '/news'],
  ['/review-my-pham', '/reviews'],
  ['/he-thong-cua-hang', '/stores'],
  ['/chinh-sach-doi-tra', '/policies/returns'],
];
if (firstSlug.NEWS)
  legacyRoutes.push([`/tin-tuc-luxberry/${firstSlug.NEWS}?utm_source=e2e`, `/news/${firstSlug.NEWS}?utm_source=e2e`]);
if (firstSlug.REVIEW) legacyRoutes.push([`/review-my-pham/${firstSlug.REVIEW}`, `/reviews/${firstSlug.REVIEW}`]);
for (const [from, to] of legacyRoutes) {
  const page = await openPage(from);
  const location = page.headers?.get('location');
  // Location có thể là đường dẫn tương đối hoặc tuyệt đối: so phần đường dẫn + query.
  const target = location ? (({ pathname, search }) => pathname + search)(new URL(location, FRONTEND)) : '';
  check(
    `route cũ ${from} → 308 ${to} (giữ slug, query)`,
    page.status === 308 && target === to,
    `${page.status || page.error?.message} ${target}`,
  );
}

// Đường dẫn sản phẩm theo slug và trang danh mục /collections/{slug} (kế hoạch url-san-pham-danh-muc). Cần đã chạy
// `npx nx run catalog:seed-slugs`.
const locationOf = (page) =>
  page.headers?.get('location')
    ? (({ pathname, search }) => pathname + search)(new URL(page.headers.get('location'), FRONTEND))
    : '';
const bySlug = await new Session().call('GET', `/products/${p1.slug}`);
check(
  'API chi tiết sản phẩm nhận slug, slug không còn đuôi mã SP',
  bySlug.status === 200 && bySlug.data?.product?._id === p1._id && !/-sp\d{6}$/.test(p1.slug ?? ''),
  `${brief(bySlug)} ${p1.slug}`,
);
const categoryTree = await new Session().call('GET', '/products/categories');
const collections = categoryTree.data?.collections ?? [];
const deepCollection = collections.find((item) => item.level >= 3 && item.parent_slug);
const parentCollection = collections.find((item) => item.slug === deepCollection?.parent_slug);
check(
  'GET /products/categories có collections (slug cấp 2–4)',
  categoryTree.status === 200 && collections.length > 0 && Boolean(deepCollection),
  `${collections.length} trang danh mục`,
);
const allCollection = await new Session().call('GET', '/products/collections/all');
check(
  'GET /products/collections/all: tất cả sản phẩm, danh mục con là cấp 2',
  allCollection.status === 200 && allCollection.data?.level === 0 && (allCollection.data?.children ?? []).length > 0,
  brief(allCollection),
);
const missingCollection = await new Session().call('GET', '/products/collections/khong-co-danh-muc-nay');
check(
  'danh mục không tồn tại → 404 COLLECTION_NOT_FOUND',
  missingCollection.status === 404 && JSON.stringify(missingCollection.json ?? {}).includes('COLLECTION_NOT_FOUND'),
  brief(missingCollection),
);
if (deepCollection) {
  const detail = await new Session().call('GET', `/products/collections/${deepCollection.slug}`);
  const inCollection = await new Session().call('GET', `/products?collection=${deepCollection.slug}&limit=1`);
  check(
    `GET /products/collections/${deepCollection.slug}: breadcrumb kết thúc ở chính nó; ?collection= có sản phẩm`,
    detail.status === 200 &&
      detail.data?.breadcrumb?.at(-1)?.slug === deepCollection.slug &&
      inCollection.status === 200 &&
      (inCollection.data?.pagination?.total ?? 0) > 0,
    `${brief(detail)} ${inCollection.data?.pagination?.total} sản phẩm`,
  );
}
const shopRoutes = [
  [`/products/${p1._id}`, 308, `/products/${p1.slug}`],
  [`/products/${p1.slug}`, 200],
  ['/collections/all?q=son', 200],
  ['/products', 308, '/collections/all'],
  ['/products?search=son&sort=-price', 308, '/collections/all?q=son&sort=-price'],
];
if (deepCollection && parentCollection) {
  shopRoutes.push([`/collections/${deepCollection.slug}`, 200]);
  const legacy = `/products?category=${encodeURIComponent(parentCollection.level === 2 ? parentCollection.name : '')}&subcategory=${encodeURIComponent(deepCollection.name)}&page=2`;
  shopRoutes.push([legacy, 308, `/collections/${deepCollection.slug}?page=2`]);
}
for (const [from, status, to] of shopRoutes) {
  const page = await openPage(from);
  const target = locationOf(page);
  check(
    `trang ${from} → ${status}${to ? ` ${to}` : ''}`,
    page.status === status && (!to || target === to),
    `${page.status || page.error?.message} ${target}`,
  );
}

// ---------- 5b. flash sale: giá flash ở máy chủ, giới hạn mỗi đơn, suất trừ khi giữ hàng và trả khi huỷ ----------
console.log('\n# 5b. Flash sale');
const flashItemOf = async (code) => {
  const current = await customer.call('GET', '/flash-sales/current');
  return { sale: current.data?.flash_sale, item: (current.data?.flash_sale?.items ?? []).find((p) => p._id === code) };
};
const flashNow = await customer.call('GET', '/flash-sales/current');
const activeSale = flashNow.data?.flash_sale?.status === 'ACTIVE' ? flashNow.data.flash_sale : null;
const flashProduct = (activeSale?.items ?? []).find(
  (p) =>
    p.flash_sale &&
    p.flash_sale.remaining >= 2 &&
    Number(p.stock) >= 3 &&
    p.flash_sale.per_order_limit < Number(p.stock),
);
if (
  !check(
    'có đợt flash sale đang chạy (seed: npx nx run catalog:seed-flash-sale)',
    Boolean(flashProduct),
    activeSale?.code ?? 'không có',
  )
) {
  console.log('     bỏ qua các bước flash sale');
} else {
  const info = flashProduct.flash_sale;
  check(
    'API công khai: giá bán = giá flash, kèm giá thường',
    flashProduct.sale_price === info.flash_price && info.regular_price > info.flash_price,
    `${info.flash_price} / ${info.regular_price}`,
  );
  const detail = await customer.call('GET', `/products/${flashProduct._id}`);
  check('trang chi tiết có flash_sale', detail.data?.product?.flash_sale?.item_id === info.item_id, brief(detail));

  // Giỏ chỉ còn đúng sản phẩm flash để số liệu tóm tắt rõ ràng.
  const cartNow = await customer.call('GET', '/cart');
  for (const line of cartNow.data?.cart?.items ?? []) {
    await customer.call('DELETE', `/cart/items/${line.productId?._id ?? line.productId}`);
  }
  await customer.call('POST', '/cart/items', { productId: flashProduct._id, quantity: info.per_order_limit + 1 });
  const overLimit = await customer.call('GET', `/checkout/summary?province=${encodeURIComponent(address.province)}`);
  check(
    'quá giới hạn mỗi đơn → 400 FLASH_SALE_LIMIT_EXCEEDED',
    overLimit.status === 400 && overLimit.json?.data?.code === 'FLASH_SALE_LIMIT_EXCEEDED',
    brief(overLimit),
  );

  await customer.call('PATCH', `/cart/items/${flashProduct._id}`, { quantity: 1 });
  const flashSummary = await customer.call('GET', `/checkout/summary?province=${encodeURIComponent(address.province)}`);
  const flashLine = (flashSummary.data?.items ?? []).find((i) => i.productId === flashProduct._id);
  check(
    'tóm tắt: dòng hưởng giá flash, gắn nhãn',
    flashLine?.unitPrice === info.flash_price && flashLine?.flash_sale === true,
    `${brief(flashSummary)} ${flashLine?.unitPrice}`,
  );

  const soldBefore = info.sold;
  const flashOrder = await customer.call('POST', '/orders', {
    shippingAddress: address,
    paymentMethod: 'COD',
    note: 'Đơn flash sale thử E2E',
  });
  const flashCode = flashOrder.data?.order?.orderCode;
  const flashOrderLine = (flashOrder.data?.order?.items ?? [])[0];
  check(
    'đặt đơn flash (COD): giá trong đơn là giá flash',
    [200, 201].includes(flashOrder.status) && /^DH\d{6}$/.test(flashCode ?? ''),
    `${brief(flashOrder)} ${flashCode} ${flashOrderLine?.price ?? flashOrderLine?.unitPrice ?? ''}`,
  );
  await sleep(16_000); // bộ nhớ đệm đợt flash của catalog nạp lại tối đa 15 giây
  const afterOrder = await flashItemOf(flashProduct._id);
  check(
    'suất đã bán tăng 1 khi giữ hàng',
    afterOrder.item?.flash_sale?.sold === soldBefore + 1,
    `${soldBefore} → ${afterOrder.item?.flash_sale?.sold}`,
  );

  const cancelFlash = await customer.call('PATCH', `/orders/${flashCode}/cancel`, {
    reason: 'Huỷ đơn flash sale thử E2E',
  });
  check('khách huỷ đơn flash', cancelFlash.status === 200, brief(cancelFlash));
  await sleep(16_000);
  const afterCancel = await flashItemOf(flashProduct._id);
  check(
    'huỷ đơn → suất được trả lại',
    afterCancel.item?.flash_sale?.sold === soldBefore,
    `${afterOrder.item?.flash_sale?.sold} → ${afterCancel.item?.flash_sale?.sold}`,
  );
}

// ---------- 6. chatbot, thư, đồng bộ sang chatbot ----------
console.log('\n# 6. Chatbot, thư, đồng bộ');
const chat = await customer.stream('/ai/chat/stream', {
  message: 'Bạn tư vấn giúp mình kem chống nắng cho da dầu nhé',
});
const kinds = [...new Set(chat.events.map((e) => e.event))];
check(
  'chat SSE qua BFF (khách đã đăng nhập)',
  chat.status === 200 && chat.events.length > 1,
  `${chat.status} ${chat.events.length} sự kiện [${kinds.join(', ')}] ${chat.times[0] ?? '-'}–${chat.times.at(-1) ?? '-'} ms ${chat.text ?? ''}`,
);
const guestChat = await new Session().stream('/ai/chat/stream', { message: 'Xin chào' });
check(
  'chat SSE qua BFF (khách vãng lai)',
  guestChat.status === 200 && guestChat.events.length > 1,
  `${guestChat.status} ${guestChat.events.length} sự kiện`,
);

// Chatbot là dịch vụ của cửa hàng: một tài khoản, link sản phẩm của cửa hàng, không có đường đăng nhập thử.
const chatbotMe = await customer.call('GET', '/ai/auth/me');
check(
  'chatbot nhận đúng tài khoản cửa hàng (/ai/auth/me)',
  chatbotMe.status === 200 && chatbotMe.json?.customer_id === customerCode && chatbotMe.json?.is_guest === false,
  `${chatbotMe.status} ${JSON.stringify(chatbotMe.json)}`,
);
const shopUrl = (env.FRONTEND_URL || 'http://localhost:3000').replace(/\/+$/, '');
const parseData = (text) => {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
};
const cardLinks = chat.events
  .filter((e) => e.event === 'products')
  .flatMap((e) => (parseData(e.data)?.items ?? []).map((item) => item.product_url));
// Link sản phẩm của cửa hàng theo slug: `${FRONTEND_URL}/products/{slug}` (kế hoạch url-san-pham-danh-muc), không còn mã SP.
const isShopProductUrl = (link) =>
  typeof link === 'string' &&
  link.startsWith(`${shopUrl}/products/`) &&
  /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(link.slice(`${shopUrl}/products/`.length)) &&
  !/^sp\d{6}$/.test(link.slice(`${shopUrl}/products/`.length));
// Trợ lý không phải lượt nào cũng gợi ý sản phẩm; khi không có thẻ, kiểm tra chắc chắn nằm ở bước database chatbot bên dưới.
check(
  'thẻ sản phẩm của chatbot dẫn về trang cửa hàng (link theo slug)',
  cardLinks.every(isShopProductUrl),
  cardLinks.length ? `${cardLinks.length} thẻ, ví dụ ${cardLinks[0]}` : 'bỏ qua: lượt chat này không có thẻ sản phẩm',
);
const [memory, appointments, guestAppointments] = await Promise.all([
  customer.call('GET', '/ai/memory'),
  customer.call('GET', '/ai/appointments'),
  new Session().call('GET', '/ai/appointments'),
]);
check(
  'trí nhớ và lịch hẹn của khách qua BFF; khách vãng lai không xem được',
  memory.status === 200 &&
    Array.isArray(memory.json) &&
    appointments.status === 200 &&
    Array.isArray(appointments.json) &&
    guestAppointments.status === 401,
  `memory ${memory.status}, appointments ${appointments.status}, vãng lai ${guestAppointments.status}`,
);
// ---------- Đặt lịch tư vấn trên web (service booking): đặt → đổi giờ → nhân viên thấy → huỷ, thư tới Mailpit ----------
const services = await new Session().call('GET', '/appointments/services');
const service = services.data?.[0];
check('khách vãng lai xem dịch vụ tư vấn', services.status === 200 && Boolean(service?.code), brief(services));
const vnDate = (offsetDays) =>
  new Date(Date.now() + offsetDays * 86_400_000).toLocaleDateString('sv-SE', { timeZone: 'Asia/Ho_Chi_Minh' });
// Ngày đầu tiên (từ ngày mai) còn ít nhất hai khung trống: một để đặt, một để đổi giờ.
let freeSlots = [];
let bookingDay = '';
for (let offset = 1; offset <= 7 && freeSlots.length < 2; offset += 1) {
  bookingDay = vnDate(offset);
  const slots = await new Session().call('GET', `/appointments/slots?service=${service?.code}&date=${bookingDay}`);
  freeSlots = (slots.data?.slots ?? []).filter((s) => s.available);
}
check('xem khung giờ trống', freeSlots.length >= 2, `${bookingDay}: ${freeSlots.length} khung trống`);
const booked = await customer.call('POST', '/appointments', {
  serviceCode: service?.code,
  startsAt: freeSlots.at(-1)?.startsAt,
  note: 'Lịch thử của e2e',
});
const bookingCode = booked.data?.code;
check(
  'khách đặt lịch trên web',
  booked.status === 201 && /^LH-\d{8}-\d{3}$/.test(bookingCode ?? ''),
  `${brief(booked)} ${bookingCode ?? ''}`,
);
const myBookings = await customer.call('GET', '/appointments/my');
check(
  'lịch vừa đặt có trong "Lịch hẹn của tôi"',
  (myBookings.data?.items ?? []).some((a) => a.code === bookingCode),
  brief(myBookings),
);
const moved = await customer.call('PATCH', `/appointments/${bookingCode}/reschedule`, {
  startsAt: freeSlots.at(-2)?.startsAt,
});
check(
  'khách đổi giờ, giữ mã lịch',
  moved.status === 200 && moved.data?.code === bookingCode && moved.data?.startsAt === freeSlots.at(-2)?.startsAt,
  brief(moved),
);
const staffDay = await staff.call('GET', `/staff/appointments?date=${bookingDay}`);
check(
  'nhân viên thấy lịch trong ngày',
  (staffDay.data?.items ?? []).some((a) => a.code === bookingCode),
  brief(staffDay),
);
const cancelled = await customer.call('PATCH', `/appointments/${bookingCode}/cancel`, {
  reason: 'Lịch thử của e2e, huỷ ngay',
});
check(
  'khách huỷ lịch (bắt buộc lý do)',
  cancelled.status === 200 && cancelled.data?.status === 'cancelled',
  brief(cancelled),
);
const bookingMails = await waitFor(
  async () => {
    const found = await mailpitSearch(`to:"${email}" subject:"lịch hẹn"`);
    return found.length >= 3 ? found : undefined;
  },
  { timeoutMs: 60_000 },
);
check(
  'thư xác nhận, đổi giờ, huỷ lịch tới Mailpit',
  (bookingMails?.length ?? 0) >= 3,
  (bookingMails ?? []).map((m) => m.Subject.split(' · ')[0]).join(', '),
);
// ---------- Nhân viên đặt hộ cho chính khách thử (source = staff) → thấy trên lưới ?from&to đúng ghế → huỷ ----------
// Chạy sau khi khách đã huỷ lịch web: khách không còn lịch nào, nên maxActivePerCustomer và trùng giờ không cản.
const plusDays = (date, days) =>
  new Date(Date.parse(`${date}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
const grid = await staff.call('GET', `/staff/appointments?from=${bookingDay}&to=${bookingDay}`);
const schedule = grid.data?.schedule;
check(
  'lịch nhân viên theo khoảng ngày kèm lưới giờ từ Cài đặt (phòng tư vấn)',
  grid.status === 200 &&
    schedule?.timezone === 'Asia/Ho_Chi_Minh' &&
    schedule?.consultants >= 1 &&
    schedule?.rooms?.length === schedule?.consultants,
  `${brief(grid)} ${JSON.stringify(schedule ?? null)}`,
);
const tooLong = await staff.call('GET', `/staff/appointments?from=${bookingDay}&to=${plusDays(bookingDay, 7)}`);
check('xem quá 7 ngày một lần bị từ chối (400)', tooLong.status === 400, brief(tooLong));
// Ô trống để đặt hộ: khung còn chỗ của /slots, ghế đầu tiên không có lịch confirmed chồng giờ trên lưới.
const staffSlot = freeSlots[0];
const busySeats = new Set(
  (grid.data?.items ?? [])
    .filter(
      (a) =>
        a.status === 'confirmed' &&
        Date.parse(a.startsAt) < Date.parse(staffSlot?.endsAt) &&
        Date.parse(a.endsAt) > Date.parse(staffSlot?.startsAt),
    )
    .map((a) => a.seat),
);
const freeSeat = Array.from({ length: schedule?.consultants ?? 0 }, (_, i) => i + 1).find(
  (seat) => !busySeats.has(seat),
);
const staffBooked = await staff.call('POST', '/staff/appointments', {
  customerCode,
  serviceCode: service?.code,
  startsAt: staffSlot?.startsAt,
  seat: freeSeat,
  note: 'Lịch thử của e2e (nhân viên đặt hộ)',
});
const staffCode = staffBooked.data?.code;
check(
  'nhân viên đặt hộ khách đã có tài khoản (source = staff, đúng ghế, tên phòng)',
  staffBooked.status === 201 &&
    staffBooked.data?.source === 'staff' &&
    staffBooked.data?.seat === freeSeat &&
    staffBooked.data?.customerCode === customerCode &&
    staffBooked.data?.roomName === schedule?.rooms?.[freeSeat - 1],
  `${brief(staffBooked)} ${staffCode ?? ''} ghế ${freeSeat}`,
);
const gridAfter = await staff.call('GET', `/staff/appointments?from=${bookingDay}&to=${plusDays(bookingDay, 6)}`);
const onGrid = (gridAfter.data?.items ?? []).find((a) => a.code === staffCode);
check(
  'lịch đặt hộ có trên lưới ?from&to với source = staff, đúng ghế',
  onGrid?.source === 'staff' && onGrid?.seat === freeSeat,
  brief(gridAfter),
);
const unknownCustomer = await staff.call('POST', '/staff/appointments', {
  customerCode: 'KH99999999',
  serviceCode: service?.code,
  startsAt: staffSlot?.startsAt,
});
check(
  'đặt hộ mã khách không có tài khoản: 404 CUSTOMER_NOT_FOUND, không đặt',
  unknownCustomer.status === 404 && unknownCustomer.data?.code === 'CUSTOMER_NOT_FOUND',
  brief(unknownCustomer),
);
const mine = (await customer.call('GET', '/appointments/my')).data?.items?.find((a) => a.code === staffCode);
check(
  'khách thấy lịch đặt hộ, route khách không lộ seat / customerCode',
  Boolean(mine) && !('seat' in mine) && !('customerCode' in mine) && Boolean(mine.roomName),
  JSON.stringify(mine ?? null),
);
const staffCancel = await staff.call('PATCH', `/staff/appointments/${staffCode}`, {
  action: 'cancel',
  reason: 'Lịch thử của e2e (đặt hộ), huỷ ngay',
});
check(
  'nhân viên huỷ lịch đặt hộ',
  staffCancel.status === 200 && staffCancel.data?.status === 'cancelled' && staffCancel.data?.seat === freeSeat,
  brief(staffCancel),
);
const staffBookedMail = await waitFor(
  async () => {
    for (const message of await mailpitSearch(`to:"${email}" subject:"Xác nhận lịch hẹn"`)) {
      const text = await mailpitText(message.ID);
      if (text.includes(staffCode) && text.includes('đã đặt lịch tư vấn cho bạn theo yêu cầu')) return text;
    }
    return undefined;
  },
  { timeoutMs: 60_000 },
);
check(
  'thư xác nhận lịch đặt hộ: "… đã đặt lịch tư vấn cho bạn theo yêu cầu", có dòng Phòng',
  Boolean(staffBookedMail) && staffBookedMail.includes(schedule?.rooms?.[freeSeat - 1] ?? '?'),
  staffCode ?? '',
);
const chatbotDirect = (env.CHATBOT_URL || 'http://localhost:8000').replace(/\/+$/, '');
const devLogin = await fetch(`${chatbotDirect}/api/v1/auth/dev-login`, { method: 'POST' }).catch(() => null);
check(
  'chatbot không mở đường đăng nhập thử (APP_ENV=production)',
  devLogin?.status === 404,
  `${devLogin?.status ?? 'không gọi được'}`,
);

const orderMails = await waitFor(
  async () => {
    const list = await mailpitSearch(`to:"${email}"`);
    return list.length >= 4 ? list : null;
  },
  { timeoutMs: 20_000 },
);
const subjects = (orderMails ?? (await mailpitSearch(`to:"${email}"`))).map((m) => m.Subject);
check(
  'thư đặt đơn, thanh toán, xác nhận, giao hàng tới Mailpit',
  subjects.length >= 4,
  `${subjects.length} thư: ${subjects.join(' | ')}`,
);

const db = chatbotDb();
await db.connect();
try {
  const synced = await waitFor(
    async () => {
      const c = await db.query('SELECT customer_id, full_name FROM customers WHERE customer_id = $1', [customerCode]);
      const o = await db.query(
        'SELECT order_id, status, payment_method FROM orders WHERE order_id = ANY($1) ORDER BY order_id',
        [[codCode, sepayCode]],
      );
      return c.rows.length && o.rows.length === 2 && o.rows.some((r) => r.status === 'Hoàn thành')
        ? { c: c.rows, o: o.rows }
        : null;
    },
    { timeoutMs: 30_000, everyMs: 2000 },
  );
  check(
    'ai-bridge ghi khách và đơn mới sang database chatbot',
    Boolean(synced),
    synced ? JSON.stringify(synced.o) : 'chưa thấy',
  );
  const counts = await db.query(
    'SELECT (SELECT count(*) FROM customers) AS customers, (SELECT count(*) FROM orders) AS orders, (SELECT count(*) FROM products) AS products',
  );
  console.log('     database chatbot:', JSON.stringify(counts.rows[0]));
  // Phần sau `/products/` phải là slug (chữ thường, số, gạch ngang); mã SP viết hoa không khớp. Cần chạy
  // `seed-slugs` rồi `resync-products` của ai-bridge sau khi đổi sang link theo slug.
  const offSite = await db.query(
    `SELECT count(*)::int AS n FROM products
      WHERE product_url IS NULL
         OR left(product_url, length($1)) <> $1
         OR substr(product_url, length($1) + 1) !~ '^[a-z0-9]+(-[a-z0-9]+)*$'
         OR substr(product_url, length($1) + 1) ~ '^sp[0-9]{6}$'`,
    [`${shopUrl}/products/`],
  );
  check(
    'mọi link sản phẩm bên chatbot là trang của cửa hàng, theo slug',
    offSite.rows[0].n === 0,
    `${offSite.rows[0].n} link ngoài cửa hàng`,
  );
} finally {
  await db.end();
}

await customer.call('POST', '/auth/logout');
const afterLogout = await customer.call('GET', '/auth/me');
check('đăng xuất', afterLogout.status === 401, brief(afterLogout));

// ---------- 7. quên mật khẩu (chỉ khách thử của e2e; không đụng admin, nhân viên, khách mẫu) ----------
// Chạy sau cùng: đặt lại mật khẩu đăng xuất mọi phiên của khách, và thư mới không làm lệch các bước đếm thư ở trên.
// Gọi bằng email thật trước, email không có tài khoản sau: giới hạn theo IP chỉ ghi log, vượt thì thư không tới (bước 7.2 báo).
console.log('\n# 7. Quên mật khẩu');
let currentPassword = password;
const guest = new Session();
const forgot = await guest.call('POST', '/auth/forgot-password', { email });
check(
  'quên mật khẩu: 200 và câu trả lời chung',
  forgot.status === 200 && /^Nếu email có tài khoản/.test(forgot.json?.message ?? ''),
  brief(forgot),
);
const resetMail = await waitFor(async () => (await mailpitSearch(`to:"${email}" subject:"Đặt lại mật khẩu"`))[0]);
check(
  'thư đặt lại mật khẩu tới Mailpit',
  Boolean(resetMail),
  resetMail?.Subject ?? 'không thấy thư (vượt giới hạn theo IP? xem log bff)',
);
const resetText = resetMail ? await mailpitText(resetMail.ID) : '';
const resetToken = /reset-password\?token=([A-Za-z0-9_%-]+)/.exec(resetText)?.[1];
check('thư có link đặt lại, ghi hạn 30 phút', Boolean(resetToken) && resetText.includes('30 phút'));
const newPassword = `E2e!${randomBytes(6).toString('hex')}`;
const token = resetToken ? decodeURIComponent(resetToken) : '';
const reset = await guest.call('POST', '/auth/reset-password', { token, newPassword });
check('đặt lại mật khẩu', reset.status === 200 && reset.data?.passwordReset === true, brief(reset));
if (reset.status === 200) currentPassword = newPassword;
const newLogin = await login(new Session(), email, newPassword);
check('đăng nhập bằng mật khẩu mới', newLogin.status === 200, brief(newLogin));
const oldLogin = await login(new Session(), email, password);
check(
  'mật khẩu cũ bị từ chối',
  oldLogin.status === 401 && oldLogin.json?.data?.code === 'INVALID_CREDENTIALS',
  brief(oldLogin),
);
const reuse = await guest.call('POST', '/auth/reset-password', {
  token,
  newPassword: `E2e!${randomBytes(6).toString('hex')}`,
});
check(
  'dùng lại link bị từ chối (400 RESET_TOKEN_INVALID)',
  reuse.status === 400 && reuse.json?.data?.code === 'RESET_TOKEN_INVALID',
  brief(reuse),
);
const unknownForgot = await new Session().call('POST', '/auth/forgot-password', {
  email: `e2e-khong-co-${tag}@example.test`,
});
check(
  'email không có tài khoản: cũng 200, cùng câu trả lời',
  unknownForgot.status === 200 && unknownForgot.json?.message === forgot.json?.message,
  brief(unknownForgot),
);

console.log(
  `\n${failures ? `${failures} bước LỖI` : 'Tất cả các bước đạt'} (khách ${customerCode}, đơn ${codCode}, ${sepayCode})`,
);
// Để thử tiếp trên trình duyệt bằng chính khách thử này (email @example.test, mật khẩu ngẫu nhiên dùng một lần).
if (process.env.E2E_PRINT_CREDENTIALS === '1') console.log(`Đăng nhập khách thử: ${email} / ${currentPassword}`);
process.exitCode = failures ? 1 : 0;
