// Tạo dữ liệu đầy đủ cho MỘT tài khoản khách để demo, hoàn toàn qua API thật của BFF (không ghi thẳng database): mọi dịch
// vụ, Kafka, thư và chatbot đều nhất quán như khách thật dùng web. Hướng dẫn: tools/demo/README.md.
//
//   node tools/demo/seed-demo-customer.mjs prepare  [--url <BFF>] [--hours 3]
//   node tools/demo/seed-demo-customer.mjs register --email <địa chỉ> [--name "Nguyễn Thị Lan"] [--url <BFF>] [--mailpit]
//   node tools/demo/seed-demo-customer.mjs fill     --email <địa chỉ> [--url <BFF>] [--no-chat] [--dry-run]
//
// - prepare (tài khoản quản trị): bảo đảm có 2 voucher đang chạy để khách lưu (tạo / bật lại DEMOLUX10, DEMOGIAM30K) và
//   một đợt flash sale đang chạy (tạo đợt ngắn hạn gắn một biến thể còn hàng khi không có đợt nào). Chạy lại không tạo trùng.
// - register (tuỳ chọn, cho màn đăng ký trực tiếp): dừng nếu email đã có tài khoản; đăng ký rồi in hướng dẫn mở Gmail bấm
//   link xác thực. --mailpit (chỉ bản local): đọc link trong Mailpit và xác thực luôn.
// - fill: đăng nhập tài khoản ĐÃ CÓ (tự đăng ký trên web, hoặc tạo bằng Google rồi đặt mật khẩu qua "Quên mật khẩu"),
//   từ chối ADMIN/STAFF và khách mẫu KH0001–KH0400, rồi tạo: 2 địa chỉ, 4 sản phẩm yêu thích, 2 voucher trong ví,
//   đơn 1 COD đã giao + đánh giá 5 sao, đơn 2 chuyển khoản đã thanh toán (webhook SePay có chữ ký) và đã xác nhận, đơn 3 COD
//   chờ xác nhận, đơn 4 khách huỷ có lý do, 1 lịch tư vấn sắp tới, 3 câu hỏi chatbot (bỏ qua mềm khi chatbot lỗi / hết hạn
//   mức). Phần nào đã có thì bỏ qua và in ra (đơn nhận ra nhờ ghi chú "Dữ liệu demo · đơn N"), nên chạy lại không nhân đôi.
//   --dry-run: chỉ đọc (đăng nhập, kiểm tra từ chối, in phần đã có / sẽ tạo). Bản chạy thật (--url không phải local) dừng
//   ngay khi thiếu SEPAY_WEBHOOK_KEY trong môi trường.
//
// Mật khẩu của khách: biến môi trường DEMO_PASSWORD hoặc tệp DEMO_PASSWORD_FILE (một dòng, quyền 600); không in, không lưu.
// Nhân viên / quản trị: SEED_STAFF_* / SEED_ADMIN_* (môi trường hoặc .env của repo backend). BFF mặc định: BFF_PUBLIC_URL
// hoặc http://localhost:3300. Khoá ký webhook SePay: SEPAY_WEBHOOK_KEY (môi trường, rồi .env) — bản chạy thật phải dùng
// khoá của máy chủ. Mã thoát: 0 xong, 1 lỗi, 2 chưa xác thực email, 3 tài khoản đã có / sai mật khẩu, 4 tài khoản bị từ chối.
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const ROOT = resolve(import.meta.dirname, '..', '..');
const env = { ...process.env };
const envFile = resolve(ROOT, '.env');
if (existsSync(envFile)) {
  for (const line of readFileSync(envFile, 'utf8').split(/\r?\n/)) {
    const match = /^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/.exec(line);
    if (match && env[match[1]] === undefined) env[match[1]] = match[2].replace(/^["']|["']$/g, '');
  }
}

const USAGE = [
  'Dùng: node tools/demo/seed-demo-customer.mjs <lệnh> [tham số]',
  '  prepare  [--url <BFF>] [--hours 3]',
  '  register --email <địa chỉ> [--name "Nguyễn Thị Lan"] [--url <BFF>] [--mailpit]',
  '  fill     --email <địa chỉ> [--url <BFF>] [--no-chat] [--dry-run]',
].join('\n');
const DEMO_TAG = 'Dữ liệu demo';
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));

class DemoError extends Error {
  constructor(message, exitCode = 1) {
    super(message);
    this.exitCode = exitCode;
  }
}

// ---------- tham số ----------

const parseArgs = (argv) => {
  const [command, ...rest] = argv;
  const options = { command, chat: true, mailpit: false, hours: 3, name: 'Nguyễn Thị Lan' };
  for (let index = 0; index < rest.length; index += 1) {
    const arg = rest[index];
    const value = () => {
      const next = rest[(index += 1)];
      if (next === undefined || next.startsWith('--')) throw new DemoError(`Thiếu giá trị sau ${arg}.\n${USAGE}`);
      return next;
    };
    if (arg === '--email') options.email = value().trim().toLowerCase();
    else if (arg === '--name') options.name = value().trim();
    else if (arg === '--url') options.url = value().trim();
    else if (arg === '--hours') options.hours = Number(value());
    else if (arg === '--mailpit') options.mailpit = true;
    else if (arg === '--no-chat') options.chat = false;
    else if (arg === '--dry-run' && command === 'fill') options.dryRun = true;
    else throw new DemoError(`Tham số không hợp lệ: ${arg}.\n${USAGE}`);
  }
  if (!['prepare', 'register', 'fill'].includes(command)) throw new DemoError(USAGE);
  if (command !== 'prepare' && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(options.email ?? '')) {
    throw new DemoError(`Lệnh ${command} cần --email <địa chỉ>.\n${USAGE}`);
  }
  if (!(options.hours > 0 && options.hours <= 72)) throw new DemoError('--hours phải từ 0 tới 72.');
  return options;
};

const options = (() => {
  try {
    return parseArgs(process.argv.slice(2));
  } catch (error) {
    console.error(error.message);
    process.exit(1);
  }
})();
const BFF = (options.url ?? env.BFF_PUBLIC_URL ?? 'http://localhost:3300')
  .replace(/\/+$/, '')
  .replace(/\/api\/v1$/, '');
const BASE = `${BFF}/api/v1`;
const IS_LOCAL = ['localhost', '127.0.0.1'].includes(new URL(BFF).hostname);
const MAILPIT = `http://localhost:${env.MAILPIT_UI_PORT || 8025}`;

// ---------- in kết quả ----------

const step = (title) => console.log(`\n▶ ${title}`);
const done = (text) => console.log(`  ✔ ${text}`);
const skipped = (text) => console.log(`  • bỏ qua: ${text}`);
const warn = (text) => console.log(`  ⚠ ${text}`);
const brief = (response) =>
  `HTTP ${response.status}${response.json?.data?.code ? ` ${response.json.data.code}` : ''}${
    response.json?.message ? ` (${response.json.message})` : ''
  }`;
/** Dừng ở bước lỗi kèm mã lỗi của API. */
const expectOk = (response, what) => {
  if (response.status >= 200 && response.status < 300) return response;
  throw new DemoError(`${what}: ${brief(response)}`);
};

// ---------- phiên HTTP giữ cookie ----------

class Session {
  cookies = new Map();
  headers(extra = {}) {
    const headers = { ...extra };
    if (this.cookies.size) headers.Cookie = [...this.cookies].map(([key, value]) => `${key}=${value}`).join('; ');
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
  /** Đọc luồng SSE của chatbot tới hết; trả các sự kiện. */
  async stream(path, body) {
    const response = await fetch(BASE + path, {
      method: 'POST',
      headers: this.headers({ 'Content-Type': 'application/json', Accept: 'text/event-stream' }),
      body: JSON.stringify(body),
    });
    this.keep(response);
    const events = [];
    if (!response.ok || !response.body) return { status: response.status, events };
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
          .filter((line) => line.startsWith('data:'))
          .map((line) => line.slice(5).trim())
          .join('\n');
        events.push({ event, data });
      }
    }
    return { status: response.status, events };
  }
}

const waitFor = async (fn, { timeoutMs = 30_000, everyMs = 1000 } = {}) => {
  const until = Date.now() + timeoutMs;
  for (;;) {
    const value = await fn();
    if (value || Date.now() > until) return value;
    await sleep(everyMs);
  }
};

// ---------- tài khoản ----------

const readPassword = () => {
  if (env.DEMO_PASSWORD) return env.DEMO_PASSWORD;
  if (env.DEMO_PASSWORD_FILE) {
    const file = resolve(env.DEMO_PASSWORD_FILE.replace(/^~(?=[/\\])/, env.HOME ?? env.USERPROFILE ?? '~'));
    if (!existsSync(file)) throw new DemoError(`Không thấy tệp mật khẩu DEMO_PASSWORD_FILE (${file}).`);
    const value = readFileSync(file, 'utf8').split(/\r?\n/)[0];
    if (value) return value;
  }
  throw new DemoError('Thiếu mật khẩu của khách: đặt DEMO_PASSWORD hoặc DEMO_PASSWORD_FILE (tệp một dòng, quyền 600).');
};

const login = async (session, email, password, who) => {
  const response = await session.call('POST', '/auth/login', { email, password });
  if (response.status === 200) return response;
  if (response.status === 429)
    throw new DemoError(`Đăng nhập ${who} bị giới hạn tần suất (429): chờ khoảng 1 phút rồi chạy lại.`);
  throw new DemoError(`Không đăng nhập được ${who}: ${brief(response)}`);
};

const staffLogin = (() => {
  let session;
  return async () => {
    if (session) return session;
    if (!env.SEED_STAFF_EMAIL || !env.SEED_STAFF_PASSWORD)
      throw new DemoError('Thiếu SEED_STAFF_EMAIL / SEED_STAFF_PASSWORD.');
    session = new Session();
    await login(session, env.SEED_STAFF_EMAIL, env.SEED_STAFF_PASSWORD, 'nhân viên');
    return session;
  };
})();

const adminLogin = async () => {
  if (!env.SEED_ADMIN_EMAIL || !env.SEED_ADMIN_PASSWORD)
    throw new DemoError('Thiếu SEED_ADMIN_EMAIL / SEED_ADMIN_PASSWORD.');
  const session = new Session();
  await login(session, env.SEED_ADMIN_EMAIL, env.SEED_ADMIN_PASSWORD, 'quản trị viên');
  return session;
};

/** Số của mã khách (KH0468 → 468), null khi không có mã. */
const codeNumber = (code) => {
  const match = /^KH(\d+)$/.exec(code ?? '');
  return match ? Number(match[1]) : null;
};

// ---------- sản phẩm ----------

/** Biến thể bán được còn ít nhất `minStock`, giá > 0, không đang flash; ưu tiên biến thể mặc định. */
const sellableVariant = (product, minStock) => {
  const ok = (v) =>
    v.is_sellable !== false && Number(v.stock_quantity) >= minStock && Number(v.sale_price) > 0 && !v.flash_sale;
  const variants = product?.variants ?? [];
  return variants.find((v) => v.variant_id === product.default_variant_id && ok(v)) ?? variants.find(ok) ?? null;
};

/** Các sản phẩm bán chạy còn hàng kèm một biến thể còn ít nhất `minStock`. */
const productPool = async (session, count, minStock) => {
  const list = await session.call('GET', '/products?limit=40&inStock=true&sort=-soldCount');
  const pool = [];
  for (const item of list.data?.items ?? []) {
    if (pool.length >= count) break;
    if (item.flash_sale) continue;
    const detail = (await session.call('GET', `/products/${item._id}`)).data?.product;
    const variant = sellableVariant(detail, minStock);
    if (variant) pool.push({ id: item._id, name: detail.name ?? item.name, variant });
  }
  return pool;
};

// ---------- prepare ----------

const vnDate = (offsetDays) =>
  new Date(Date.now() + offsetDays * 86_400_000).toLocaleDateString('sv-SE', { timeZone: 'Asia/Ho_Chi_Minh' });

const DEMO_VOUCHERS = [
  {
    code: 'DEMOLUX10',
    name: 'Ưu đãi LuxBerry 10%',
    description: 'Giảm 10% (tối đa 50.000đ) cho đơn từ 200.000đ.',
    discountType: 'percent',
    discountValue: 10,
    maxDiscount: 50_000,
    minOrderValue: 200_000,
  },
  {
    code: 'DEMOGIAM30K',
    name: 'Giảm 30.000đ',
    description: 'Giảm 30.000đ cho đơn từ 300.000đ.',
    discountType: 'fixed',
    discountValue: 30_000,
    minOrderValue: 300_000,
  },
];

const prepare = async () => {
  const admin = await adminLogin();
  const guest = new Session();

  step('Voucher đang chạy');
  const running = (await guest.call('GET', '/vouchers?limit=40')).data?.items ?? [];
  if (running.length >= 2) {
    skipped(`cửa hàng đang có ${running.length} voucher chạy (${running.map((v) => v.code).join(', ')})`);
  }
  // Khách lưu 2 voucher: thêm voucher demo (theo thứ tự) tới khi cửa hàng có ít nhất 2 voucher đang chạy.
  let runningCount = running.length;
  for (const voucher of DEMO_VOUCHERS) {
    if (runningCount >= 2) break;
    const { code } = voucher;
    if (running.some((item) => item.code === code)) {
      skipped(`${code} đang chạy`);
      continue;
    }
    const found = (await admin.call('GET', `/admin/vouchers?search=${code}&limit=5`)).data?.items ?? [];
    const existing = found.find((item) => item.code === code);
    const window = { startDate: vnDate(0), endDate: vnDate(30), isActive: true };
    if (existing) {
      expectOk(await admin.call('PATCH', `/admin/vouchers/${existing._id}`, window), `bật lại voucher ${code}`);
      done(`bật lại voucher ${code} tới ${window.endDate}`);
    } else {
      expectOk(
        await admin.call('POST', '/admin/vouchers', { ...voucher, usageLimit: 200, perUserLimit: 1, ...window }),
        `tạo voucher ${code}`,
      );
      done(`TẠO voucher ${code}: ${voucher.description} Hạn tới ${window.endDate}`);
    }
    runningCount += 1;
  }

  step('Flash sale đang chạy');
  const current = (await guest.call('GET', '/flash-sales/current')).data?.flash_sale;
  if (current?.status === 'ACTIVE') {
    skipped(`đang có đợt ${current.code} "${current.name}" tới ${current.ends_at}`);
    return;
  }
  const [target] = await productPool(guest, 1, 10);
  if (!target) throw new DemoError('Không tìm được biến thể còn ít nhất 10 sản phẩm để gắn flash sale.');
  const flashPrice = Math.max(1000, Math.floor((target.variant.sale_price * 0.8) / 1000) * 1000);
  const endsAt = new Date(Date.now() + options.hours * 3600_000);
  const created = expectOk(
    await admin.call('POST', '/admin/flash-sales', {
      name: 'Flash sale LuxBerry',
      starts_at: new Date(Date.now() - 60_000).toISOString(),
      ends_at: endsAt.toISOString(),
      items: [
        {
          product_code: target.id,
          variantId: target.variant.variant_id,
          flash_price: flashPrice,
          quota: 20,
          per_order_limit: 2,
        },
      ],
    }),
    'tạo flash sale',
  );
  done(
    `TẠO flash sale ${created.data?.code}: ${target.id} "${target.name}" (${target.variant.variant_title}) ` +
      `${target.variant.sale_price}đ → ${flashPrice}đ, 20 suất, tới ${endsAt.toISOString()}`,
  );
  console.log('  (đợt mới hiện trên trang chủ sau tối đa 15 giây: bộ nhớ đệm của catalog)');
};

// ---------- register ----------

/** Tài khoản khách có email này chưa (nhân viên tìm khách theo email). */
const customerExists = async (email) => {
  const staff = await staffLogin();
  const list = expectOk(
    await staff.call('GET', `/staff/customers?search=${encodeURIComponent(email)}&limit=20`),
    'tra khách hàng',
  );
  return (list.data?.items ?? []).some((user) => user.email?.toLowerCase() === email);
};

const existsGuidance = (email) =>
  `Email ${email} đã có tài khoản. Dùng luôn tài khoản đó với lệnh fill, hoặc xoá hẳn rồi đăng ký lại:\n` +
  `  máy local:  node tools/dev/cleanup-test-data.mjs --email ${email} --confirm\n` +
  `  máy chủ:    bash tools/deploy/cleanup-prod.sh --email ${email} --confirm`;

const register = async () => {
  const { email, name } = options;
  if (options.mailpit && !IS_LOCAL)
    throw new DemoError('--mailpit chỉ dùng với BFF local (Mailpit là hộp thư thử của máy này).');
  const password = readPassword();

  step(`Kiểm tra ${email} trên ${BFF}`);
  if (await customerExists(email)) throw new DemoError(existsGuidance(email), 3);
  done('chưa có tài khoản');

  step(`Đăng ký "${name}"`);
  const customer = new Session();
  const response = await customer.call('POST', '/auth/register', { email, password, name });
  if (response.status === 409) throw new DemoError(existsGuidance(email), 3);
  expectOk(response, 'đăng ký');
  done('đã đăng ký, thư xác thực đã được gửi');

  if (!options.mailpit) {
    console.log(`\nMở hộp thư ${email}, bấm link xác thực trong thư của LuxBerry, rồi chạy:`);
    console.log(`  node tools/demo/seed-demo-customer.mjs fill --email ${email}${options.url ? ` --url ${BFF}` : ''}`);
    return;
  }
  step('Xác thực qua Mailpit (bản local)');
  const message = await waitFor(async () => {
    const found = await fetch(`${MAILPIT}/api/v1/search?query=${encodeURIComponent(`to:"${email}"`)}&limit=10`);
    return found.ok ? ((await found.json()).messages ?? [])[0] : undefined;
  });
  if (!message) throw new DemoError('Không thấy thư xác thực trong Mailpit sau 30 giây.');
  const detail = await (await fetch(`${MAILPIT}/api/v1/message/${message.ID}`)).json();
  const token = /verify-email\?token=([A-Za-z0-9._~%-]+)/.exec(`${detail.Text ?? ''}\n${detail.HTML ?? ''}`)?.[1];
  if (!token) throw new DemoError('Thư xác thực không có link verify-email.');
  expectOk(await customer.call('GET', `/auth/verify-email?token=${token}`), 'xác thực email');
  done('đã xác thực email');
  console.log(`\nTiếp theo: node tools/demo/seed-demo-customer.mjs fill --email ${email}`);
};

// ---------- fill ----------

const DEMO_ADDRESSES = [
  {
    label: 'Nhà riêng',
    province: 'Thành phố Hồ Chí Minh',
    district: 'Quận 3',
    ward: 'Phường Võ Thị Sáu',
    addressLine: '12 Nguyễn Thị Minh Khai',
    isDefault: true,
  },
  {
    label: 'Công ty',
    province: 'Thành phố Hồ Chí Minh',
    district: 'Quận 1',
    ward: 'Phường Bến Nghé',
    addressLine: '45 Lê Thánh Tôn',
    isDefault: false,
  },
];

const CHAT_QUESTIONS = [
  'Da mình dầu và hay nổi mụn ở vùng chữ T, bạn gợi ý giúp mình sữa rửa mặt và kem chống nắng phù hợp nhé.',
  'Đơn hàng gần nhất của mình đang ở trạng thái nào vậy?',
  'Bạn gợi ý giúp mình một routine dưỡng da buổi tối đơn giản cho da dầu mụn.',
];

const orderNote = (number) => `${DEMO_TAG} · đơn ${number}`;

const signInCustomer = async (email) => {
  const password = readPassword();
  const customer = new Session();
  const response = await customer.call('POST', '/auth/login', { email, password });
  const code = response.json?.data?.code;
  if (response.status === 200) return customer;
  if (code === 'EMAIL_NOT_VERIFIED') {
    throw new DemoError(
      `Tài khoản ${email} chưa xác thực email: mở thư "Xác thực email" của LuxBerry trong hộp thư, bấm link, rồi chạy lại.`,
      2,
    );
  }
  if (code === 'INVALID_CREDENTIALS') {
    throw new DemoError(
      `Sai email hoặc mật khẩu cho ${email}. Nếu tài khoản tạo bằng "Đăng nhập bằng Google" thì nó chưa có mật khẩu: vào ` +
        `trang Đăng nhập → "Quên mật khẩu", đặt mật khẩu qua thư, ghi mật khẩu đó vào DEMO_PASSWORD_FILE rồi chạy lại. ` +
        `(Sai liên tiếp nhiều lần sẽ bị khoá đăng nhập tạm thời.)`,
      3,
    );
  }
  if (response.status === 429)
    throw new DemoError('Đăng nhập bị giới hạn tần suất (429): chờ khoảng 1 phút rồi chạy lại.');
  throw new DemoError(`Không đăng nhập được ${email}: ${brief(response)}`);
};

/** --dry-run: chỉ đọc, in phần nào đã có và phần nào sẽ tạo. */
const fillPreview = async (customer, me) => {
  const count = async (path, pick) => pick((await customer.call('GET', path)).data).length;
  const orders = (await customer.call('GET', '/orders/my')).data?.orders ?? [];
  const appointments = (await customer.call('GET', '/appointments/my')).data?.items ?? [];
  const threads = await customer.call('GET', '/ai/chat/threads');
  const lines = [
    ['địa chỉ (cần 2)', (me.shippingAddresses ?? []).length],
    ['yêu thích (cần 4)', await count('/auth/favorites', (data) => data?.items ?? [])],
    ['voucher trong ví (cần 2)', await count('/vouchers/my', (data) => data?.items ?? [])],
    ['giỏ hàng (phải trống khi còn đơn cần tạo)', await count('/cart', (data) => data?.cart?.items ?? [])],
    ...[1, 2, 3, 4].map((number) => [
      `đơn ${number}`,
      orders.find((order) => (order.note ?? '').includes(orderNote(number)))?.orderCode ?? 'sẽ tạo',
    ]),
    [
      'lịch tư vấn sắp tới',
      appointments.find((item) => item.status !== 'cancelled' && Date.parse(item.startsAt) > Date.now())?.code ??
        'sẽ đặt',
    ],
    ['hội thoại chatbot', Array.isArray(threads.json) ? threads.json.length : '?'],
  ];
  for (const [label, value] of lines) console.log(`  ${label}: ${value}`);
  console.log('\nChạy thử (--dry-run): không tạo gì. Bỏ --dry-run để tạo phần còn thiếu.');
};

const fill = async () => {
  const { email } = options;
  // Bản chạy thật phải ký webhook SePay bằng khoá của máy chủ: không có thì dừng trước khi tạo gì trên tài khoản thật.
  if (!IS_LOCAL && !process.env.SEPAY_WEBHOOK_KEY && !options.dryRun) {
    throw new DemoError(
      'Thiếu SEPAY_WEBHOOK_KEY của máy chủ trong môi trường (khoá trong .env local không khớp). Xem docs/deploy-production.md, mục "Khách demo".',
    );
  }
  step(`Đăng nhập ${email} trên ${BFF}`);
  const customer = await signInCustomer(email);
  const me = expectOk(await customer.call('GET', '/auth/me'), 'đọc tài khoản').data?.user;
  const roles = me?.roles ?? [];
  const others = roles.filter((role) => role.toUpperCase() !== 'CUSTOMER');
  if (others.length || (me?.role && me.role !== 'customer')) {
    throw new DemoError(`Từ chối: ${email} là tài khoản ${others.join(', ') || me.role}, không phải khách hàng.`, 4);
  }
  const number = codeNumber(me?.customerCode);
  if (number === null) throw new DemoError(`Từ chối: ${email} chưa có mã khách hàng.`, 4);
  if (number <= 400) throw new DemoError(`Từ chối: ${me.customerCode} là khách mẫu (KH0001–KH0400).`, 4);
  done(`${me.name} (${me.customerCode})`);
  if (options.dryRun) return fillPreview(customer, me);

  // 1. Địa chỉ giao hàng: thêm hai địa chỉ demo theo nhãn, tới khi có đủ 2 địa chỉ.
  step('Địa chỉ giao hàng');
  let addresses = me.shippingAddresses ?? [];
  if (addresses.length >= 2) skipped(`đã có ${addresses.length} địa chỉ`);
  for (const address of DEMO_ADDRESSES) {
    if (addresses.length >= 2) break;
    if (addresses.some((existing) => existing.label === address.label)) {
      skipped(`đã có địa chỉ "${address.label}"`);
      continue;
    }
    const added = expectOk(
      await customer.call('POST', '/auth/addresses', {
        ...address,
        isDefault: address.isDefault && addresses.length === 0,
        fullName: me.name,
        phone: env.DEMO_PHONE || me.phone || '0901234567',
      }),
      `thêm địa chỉ ${address.label}`,
    );
    addresses = added.data?.addresses ?? addresses;
    done(`thêm "${address.label}": ${address.addressLine}, ${address.ward}, ${address.district}`);
  }
  const shipTo = addresses.find((address) => address.isDefault) ?? addresses[0];
  if (!shipTo) throw new DemoError('Không có địa chỉ giao hàng để đặt đơn.');
  const shippingAddress = {
    fullName: shipTo.fullName,
    phone: shipTo.phone,
    province: shipTo.province,
    district: shipTo.district,
    ward: shipTo.ward,
    addressLine: shipTo.addressLine,
  };

  const pool = await productPool(customer, 8, 3);
  if (pool.length < 4) throw new DemoError(`Chỉ tìm được ${pool.length} sản phẩm còn hàng (cần ít nhất 4).`);

  // 2. Yêu thích.
  step('Sản phẩm yêu thích');
  const favorites = (await customer.call('GET', '/auth/favorites')).data?.items ?? [];
  if (favorites.length >= 4) skipped(`đã có ${favorites.length} sản phẩm yêu thích`);
  let favoriteCount = favorites.length;
  for (const product of pool) {
    if (favoriteCount >= 4) break;
    if (favorites.some((item) => item._id === product.id)) continue;
    expectOk(await customer.call('POST', `/auth/favorites/${product.id}`), `yêu thích ${product.id}`);
    favoriteCount += 1;
    done(`yêu thích ${product.id} ${product.name}`);
  }

  // 3. Voucher trong ví.
  step('Voucher trong ví');
  const wallet = (await customer.call('GET', '/vouchers/my')).data?.items ?? [];
  if (wallet.length >= 2) skipped(`ví đã có ${wallet.length} voucher`);
  else {
    const running = (await customer.call('GET', '/vouchers?limit=40')).data?.items ?? [];
    let saved = wallet.length;
    for (const voucher of running) {
      if (saved >= 2) break;
      if (wallet.some((item) => item.code === voucher.code)) continue;
      const response = await customer.call('POST', `/vouchers/${voucher.code}/save`);
      if (response.status === 200) {
        saved += 1;
        done(`lưu ${voucher.code} (${voucher.name})`);
      } else warn(`không lưu được ${voucher.code}: ${brief(response)}`);
    }
    if (saved < 2) warn(`ví mới có ${saved} voucher: chạy lệnh prepare để cửa hàng có voucher đang chạy`);
  }

  // 4. Đơn hàng.
  step('Đơn hàng');
  const staff = await staffLogin();
  const myOrders = (await customer.call('GET', '/orders/my')).data?.orders ?? [];
  const cart = (await customer.call('GET', '/cart')).data?.cart?.items ?? [];
  const findOrder = (number) => myOrders.find((order) => (order.note ?? '').includes(orderNote(number)));
  const missing = [1, 2, 3, 4].filter((number) => !findOrder(number));
  if (missing.length && cart.length) {
    throw new DemoError(
      `Giỏ hàng của ${email} đang có ${cart.length} dòng: đặt đơn sẽ mua cả các dòng đó. Xoá giỏ trên web rồi chạy lại.`,
    );
  }
  const statusOf = async (code) => (await customer.call('GET', `/orders/${code}`)).data?.order;
  const placeOrder = async (number, product, paymentMethod) => {
    const existing = findOrder(number);
    if (existing) {
      skipped(`đơn ${number} đã có: ${existing.orderCode} (${existing.orderStatus})`);
      return existing;
    }
    expectOk(
      await customer.call('POST', '/cart/items', {
        productId: product.id,
        variantId: product.variant.variant_id,
        quantity: 1,
      }),
      `thêm ${product.id} vào giỏ`,
    );
    const created = expectOk(
      await customer.call('POST', '/orders', { shippingAddress, paymentMethod, note: orderNote(number) }),
      `đặt đơn ${number}`,
    );
    const order = created.data?.order;
    done(`đơn ${number}: ${order.orderCode} ${paymentMethod} ${product.name} (${product.variant.variant_title})`);
    return order;
  };
  const staffMove = async (code, target) => {
    const order = await statusOf(code);
    const flow = ['PENDING_CONFIRMATION', 'CONFIRMED', 'SHIPPING', 'DELIVERED'];
    for (let at = flow.indexOf(order?.orderStatus); at >= 0 && at < flow.indexOf(target); at += 1) {
      const next = flow[at + 1];
      const response =
        next === 'CONFIRMED'
          ? await staff.call('PATCH', `/staff/orders/${code}/confirm`)
          : await staff.call('PATCH', `/staff/orders/${code}/status`, { orderStatus: next });
      expectOk(response, `nhân viên chuyển ${code} sang ${next}`);
      done(`nhân viên: ${code} → ${next}`);
    }
  };

  // Đơn 1: COD → xác nhận → đang giao → đã giao → đánh giá 5 sao.
  const order1 = await placeOrder(1, pool[0], 'COD');
  await staffMove(order1.orderCode, 'DELIVERED');
  const reviewed = order1.items?.[0]?.productId ?? pool[0].id;
  const eligibility = await waitFor(async () => {
    const response = await customer.call('GET', `/reviews/products/${reviewed}`);
    const value = response.data?.eligibility;
    return value?.canReview || value?.reason === 'REVIEW_ALREADY_EXISTS' ? value : null;
  });
  if (eligibility?.reason === 'REVIEW_ALREADY_EXISTS') skipped(`đã đánh giá ${reviewed}`);
  else if (eligibility?.canReview) {
    expectOk(
      await customer.call('POST', `/reviews/products/${reviewed}`, {
        rating: 5,
        comment: 'Sản phẩm thấm nhanh, không bết dính, dùng hai tuần da dịu hẳn. Giao hàng nhanh, đóng gói cẩn thận.',
      }),
      'đánh giá',
    );
    done(`đánh giá 5 sao ${reviewed}`);
  } else warn(`chưa đủ điều kiện đánh giá ${reviewed} sau 30 giây (catalog chưa nhận sự kiện đã giao?)`);

  // Đơn 2: chuyển khoản → webhook SePay có chữ ký (số tiền, tài khoản, nội dung lấy từ API thanh toán) → nhân viên xác nhận.
  const order2 = await placeOrder(2, pool[1], 'SEPAY');
  const payment = expectOk(
    await customer.call('GET', `/payments/orders/${order2.orderCode}`),
    'đọc thanh toán đơn 2',
  ).data;
  if (payment.status === 'PAID') skipped(`đơn 2 đã thanh toán`);
  else {
    const simulate = spawnSync(
      process.execPath,
      [
        resolve(ROOT, 'tools/dev/sepay-simulate.mjs'),
        order2.orderCode,
        String(payment.remainingAmount ?? payment.amount),
        '--account',
        payment.accountNumber,
        '--content',
        `${payment.transferContent} thanh toan don hang`,
        '--url',
        `${BASE}/webhooks/sepay`,
      ],
      { cwd: ROOT, encoding: 'utf8', env: { ...process.env, SEPAY_WEBHOOK_KEY: env.SEPAY_WEBHOOK_KEY ?? '' } },
    );
    const last = (simulate.stdout || simulate.stderr).trim().split('\n').pop();
    if (simulate.status !== 0) throw new DemoError(`webhook SePay bị từ chối: ${last}`);
    const paid = await waitFor(
      async () =>
        (await customer.call('GET', `/payments/orders/${order2.orderCode}`)).data?.status === 'PAID' ? true : null,
      { timeoutMs: 20_000 },
    );
    if (!paid) throw new DemoError(`đơn ${order2.orderCode} chưa chuyển "đã thanh toán" sau 20 giây`);
    done(`webhook SePay ${payment.remainingAmount ?? payment.amount}đ → ${order2.orderCode} đã thanh toán`);
  }
  await staffMove(order2.orderCode, 'CONFIRMED');

  // Đơn 3: COD chờ xác nhận. Đơn 4: khách huỷ có lý do.
  await placeOrder(3, pool[2], 'COD');
  const order4 = await placeOrder(4, pool[3], 'COD');
  if ((await statusOf(order4.orderCode))?.orderStatus === 'CANCELLED') skipped(`đơn 4 đã huỷ`);
  else {
    expectOk(
      await customer.call('PATCH', `/orders/${order4.orderCode}/cancel`, {
        reason: 'Mình muốn đổi sang màu khác, sẽ đặt lại sau.',
      }),
      'huỷ đơn 4',
    );
    done(`khách huỷ ${order4.orderCode}`);
  }

  // 5. Lịch tư vấn sắp tới.
  step('Lịch tư vấn');
  const upcoming = ((await customer.call('GET', '/appointments/my')).data?.items ?? []).find(
    (item) => item.status !== 'cancelled' && Date.parse(item.startsAt) > Date.now(),
  );
  if (upcoming) skipped(`đã có lịch ${upcoming.code} lúc ${upcoming.startsAt}`);
  else {
    const service = (await customer.call('GET', '/appointments/services')).data?.[0];
    if (!service) throw new DemoError('Không có dịch vụ tư vấn.');
    let slot = null;
    for (let offset = 2; offset <= 9 && !slot; offset += 1) {
      const slots = await customer.call('GET', `/appointments/slots?service=${service.code}&date=${vnDate(offset)}`);
      slot = (slots.data?.slots ?? []).find((item) => item.available) ?? null;
    }
    if (!slot) throw new DemoError('Không còn khung giờ trống trong 9 ngày tới.');
    const booked = expectOk(
      await customer.call('POST', '/appointments', {
        serviceCode: service.code,
        startsAt: slot.startsAt,
        note: 'Da dầu, hay nổi mụn vùng chữ T; muốn được tư vấn routine buổi tối.',
      }),
      'đặt lịch tư vấn',
    );
    done(`đặt lịch ${booked.data?.code} "${service.name}" lúc ${slot.startsAt}`);
  }

  // 6. Chatbot: bỏ qua mềm khi lỗi / hết hạn mức; đã có hội thoại thì không hỏi lại.
  step('Chatbot');
  if (!options.chat) skipped('--no-chat');
  else {
    const threads = await customer.call('GET', '/ai/chat/threads');
    const existing = Array.isArray(threads.json) ? threads.json : (threads.json?.items ?? threads.data?.items ?? []);
    if (threads.status === 200 && existing.length) skipped(`đã có ${existing.length} hội thoại`);
    else {
      for (const question of CHAT_QUESTIONS) {
        const reply = await customer.stream('/ai/chat/stream', { message: question });
        const failed = reply.events.find((event) => event.event === 'error');
        if (reply.status !== 200 || reply.events.length < 2 || failed) {
          warn(`chatbot không trả lời (HTTP ${reply.status}${failed ? `, ${failed.data.slice(0, 120)}` : ''}): bỏ qua`);
          break;
        }
        done(`hỏi: "${question.slice(0, 60)}…" (${reply.events.length} sự kiện)`);
      }
    }
  }

  console.log(`\n✓ Xong dữ liệu demo cho ${me.name} (${me.customerCode}).`);
};

// ---------- chạy ----------

const commands = { prepare, register, fill };
commands[options.command]().catch((error) => {
  console.error(`\n✗ ${error.message}`);
  process.exit(error instanceof DemoError ? error.exitCode : 1);
});
