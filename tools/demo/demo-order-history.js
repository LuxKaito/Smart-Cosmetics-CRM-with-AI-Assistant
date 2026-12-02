/**
 * Thêm lịch sử mua hàng 3 tháng gần nhất cho MỘT tài khoản khách demo (đã chạy `seed-demo-customer.mjs fill`), để trang
 * "Đơn hàng của tôi", hồ sơ khách ở trang quản trị và biểu đồ theo tháng có dữ liệu trải đều: tháng cách đây 3 tháng 2 đơn,
 * 2 tháng 3 đơn, tháng trước 6 đơn (gần đây mua nhiều hơn). Đơn ghi thẳng vào order_db như đơn lịch sử của order:seed:
 * không phát sự kiện Kafka (không gửi thư cho các đơn đã cũ), không giữ hàng ở catalog, không đẩy sang chatbot.
 *
 *   node tools/demo/demo-order-history.js --email <địa chỉ> [--apply]
 * Trên máy chủ: bash tools/deploy/demo-data.sh history --email <địa chỉ> [--apply]
 * Mặc định chỉ in kế hoạch; `--apply` mới ghi (một transaction).
 *
 * Quy tắc:
 *  - chỉ nhận tài khoản khách có mã > KH0400 (không đụng khách mẫu) và đã có đơn ghi chú "Dữ liệu demo · đơn N" của
 *    `fill` (lấy tên, email, địa chỉ giao và nhân viên xử lý từ đơn đó);
 *  - đơn ghi chú "Dữ liệu demo · lịch sử N"; đã có thì không làm gì (chạy lại an toàn);
 *  - mã đơn lấy từ sequence của hệ thống; sản phẩm, giá và ảnh lấy từ các dòng của đơn mẫu (có ảnh, giá 50–400 nghìn);
 *  - đơn COD và chuyển khoản (SePay) xen kẽ, đều đã giao, trừ một đơn khách tự huỷ; lịch sử trạng thái đủ từng bước;
 *  - đơn SePay đã thu tiền có dòng bank_transfers MATCHED như webhook SePay thật (`transferOf`, cùng dạng với đơn mẫu);
 *  - mọi mốc thời gian cũ hơn 26 giờ, nên tác vụ phát lại sự kiện ban đêm không quét tới;
 *  - ngày tạo tài khoản (user_access_db.users.created_at) lùi về trước đơn đầu tiên nếu đang muộn hơn.
 * Kết nối: ORDER_DB_* và USER_ACCESS_DB_*; thiếu thì đọc .env ở gốc repo.
 */
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const ROOT = path.resolve(__dirname, '..', '..');
const VN_OFFSET = '+07:00';
const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
const REPLAY_SAFE_MS = 26 * HOUR;
const LAST_SEED_CUSTOMER = 400;
const FIRST_GENERATED_ORDER = 1430;
const FILL_TAG = 'Dữ liệu demo · đơn';
const HISTORY_TAG = 'Dữ liệu demo · lịch sử';
const SHIPPING_FEE = 30000;
const FREE_SHIPPING_FROM = 500000;
const SEPAY_HOLD_MS = 30 * 60 * 1000;
const CANCEL_REASON = 'Mình đặt nhầm số lượng, sẽ đặt lại đơn khác.';
const PAID_REASON = 'Đã nhận đủ tiền chuyển khoản';

/** [số tháng lùi lại, các ngày trong tháng]: tháng gần nhất nhiều đơn hơn. */
const SCHEDULE = [
  [3, [6, 21]],
  [2, [4, 15, 27]],
  [1, [2, 8, 13, 18, 22, 25]],
];
const HOURS = [10, 20, 14, 9, 19, 11, 15, 21, 10, 16, 13];
/** Vị trí (0-based, theo thời gian) của đơn khách tự huỷ: một đơn COD (đơn chuyển khoản đã thu tiền thì huỷ phải hoàn tiền). */
const CANCELLED_INDEX = 6;

// ---------- hàm thuần ----------

/** Chuỗi số cố định theo khoá (mã tham chiếu ngân hàng giả lập lặp lại được). */
const digits = (key, length) =>
  String(parseInt(crypto.createHash('md5').update(key).digest('hex').slice(0, 12), 16))
    .padStart(length, '0')
    .slice(-length);

/**
 * Dòng bank_transfers MATCHED như webhook SePay thật báo tiền về cho đơn `orderCode` (cùng dạng với chuyển khoản của
 * đơn mẫu trong bộ dữ liệu): nội dung "LB<6 số> thanh toan don hang", mã tham chiếu FT…, JSON gốc như SePay gửi.
 */
const transferOf = ({ orderCode, amount, paidAt, gateway, accountNumber }) => {
  const reference = `FT${digits(`transfer:${orderCode}`, 9)}`;
  const content = `LB${orderCode.slice(2)} thanh toan don hang`;
  const vn = new Date(paidAt.getTime() + 7 * HOUR).toISOString().slice(0, 19).replace('T', ' ');
  return {
    sepayId: `SEED-${orderCode}`,
    gateway,
    accountNumber,
    content,
    amount,
    reference,
    transactionDate: new Date(Math.floor(paidAt.getTime() / 1000) * 1000),
    raw: {
      id: `SEED-${orderCode}`,
      code: null,
      content,
      gateway,
      subAccount: null,
      accumulated: 0,
      description: `BankAPINotify ${content}`,
      transferType: 'in',
      accountNumber,
      referenceCode: reference,
      transferAmount: amount,
      transactionDate: vn,
    },
  };
};

const pad = (value) => String(value).padStart(2, '0');

/** Năm, tháng (1–12) theo giờ Việt Nam. */
const vnYearMonth = (date) => {
  const shifted = new Date(date.getTime() + 7 * HOUR);
  return { year: shifted.getUTCFullYear(), month: shifted.getUTCMonth() + 1 };
};

const vnInstant = (year, month, day, hour) =>
  new Date(`${year}-${pad(month)}-${pad(day)}T${pad(hour)}:00:00.000${VN_OFFSET}`);

/** Thứ tự cố định nhưng trông ngẫu nhiên, để chạy lại cho cùng kết quả. */
const stableShuffle = (items, key) =>
  [...items].sort((a, b) => {
    const hash = (item) => crypto.createHash('md5').update(`${key}:${item.productCode}`).digest('hex');
    return hash(a).localeCompare(hash(b));
  });

/**
 * Các bước trạng thái của một đơn: [{status, at, by, reason}]. Đơn huỷ dừng ở CANCELLED; đơn còn lại tới DELIVERED.
 * `customer` / `staff` là người ghi (mã khách, id nhân viên).
 */
const timeline = ({ createdAt, paymentMethod, cancelled }, customer, staff) => {
  const at = (ms) => new Date(createdAt.getTime() + ms);
  const steps = [{ status: 'INITIALIZING', at: at(0), by: customer, reason: null }];
  if (paymentMethod === 'SEPAY') {
    steps.push({ status: 'PENDING_PAYMENT', at: at(2000), by: customer, reason: null });
    steps.push({ status: 'PENDING_CONFIRMATION', at: at(4 * 60 * 1000), by: 'SYSTEM', reason: PAID_REASON });
  } else {
    steps.push({ status: 'PENDING_CONFIRMATION', at: at(2000), by: customer, reason: null });
  }
  if (cancelled) {
    steps.push({ status: 'CANCELLED', at: at(40 * 60 * 1000), by: customer, reason: CANCEL_REASON });
    return steps;
  }
  steps.push({ status: 'CONFIRMED', at: at(3 * HOUR), by: staff, reason: null });
  steps.push({ status: 'SHIPPING', at: at(DAY), by: staff, reason: null });
  steps.push({ status: 'DELIVERED', at: at(2 * DAY + 4 * HOUR), by: staff, reason: null });
  return steps;
};

/**
 * Kế hoạch đơn lịch sử. `products`: [{productCode, name, image, unitPrice}] (ít nhất 6). Đơn nào có mốc cuối không cũ
 * hơn 26 giờ thì bỏ (chỉ xảy ra khi chạy vào đầu tháng).
 */
const planHistory = ({ now, products, customerCode, staff }) => {
  if (products.length < 6) throw new Error('Cần ít nhất 6 sản phẩm có ảnh để tạo lịch sử đơn.');
  const cutoff = now.getTime() - REPLAY_SAFE_MS;
  const { year, month } = vnYearMonth(now);
  const pool = stableShuffle(products, customerCode);
  const orders = [];
  let index = 0;
  let pick = 0;
  for (const [back, days] of SCHEDULE) {
    const target = new Date(Date.UTC(year, month - 1 - back, 1));
    const targetYear = target.getUTCFullYear();
    const targetMonth = target.getUTCMonth() + 1;
    const lastDay = new Date(Date.UTC(targetYear, targetMonth, 0)).getUTCDate();
    for (const day of days) {
      const createdAt = vnInstant(targetYear, targetMonth, Math.min(day, lastDay), HOURS[index % HOURS.length]);
      const paymentMethod = index % 2 === 0 ? 'COD' : 'SEPAY';
      const cancelled = index === CANCELLED_INDEX;
      const count = 1 + (index % 3);
      const items = [];
      for (let line = 0; line < count; line += 1) {
        const product = pool[pick % pool.length];
        pick += 1;
        const quantity = line === 0 && index % 2 === 1 ? 2 : 1;
        items.push({ ...product, quantity, lineTotal: product.unitPrice * quantity });
      }
      const subtotal = items.reduce((sum, item) => sum + item.lineTotal, 0);
      const shippingFee = subtotal >= FREE_SHIPPING_FROM ? 0 : SHIPPING_FEE;
      const order = { number: index + 1, createdAt, paymentMethod, cancelled, items, subtotal, shippingFee };
      order.totalAmount = subtotal + shippingFee;
      order.steps = timeline(order, customerCode, staff);
      const last = order.steps[order.steps.length - 1].at;
      if (last.getTime() <= cutoff) orders.push(order);
      index += 1;
    }
  }
  return orders;
};

/** Trạng thái thanh toán của đơn và của bản ghi payments, thời điểm thu tiền. */
const paymentOf = (order) => {
  if (order.cancelled)
    return { orderStatus: 'CANCELLED', paymentStatus: 'CANCELLED', recordStatus: 'CANCELLED', paidAt: null };
  const paidAt =
    order.paymentMethod === 'SEPAY'
      ? order.steps.find((step) => step.status === 'PENDING_CONFIRMATION').at
      : order.steps[order.steps.length - 1].at;
  return { orderStatus: 'DELIVERED', paymentStatus: 'PAID', recordStatus: 'PAID', paidAt };
};

const codeNumber = (code, prefix) => {
  const match = new RegExp(`^${prefix}(\\d+)$`).exec(String(code ?? '').toUpperCase());
  return match ? Number(match[1]) : null;
};

// ---------- database ----------

const loadEnv = () => {
  const envFile = path.join(ROOT, '.env');
  if (!fs.existsSync(envFile)) return;
  for (const line of fs.readFileSync(envFile, 'utf8').split(/\r?\n/)) {
    const match = /^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/.exec(line);
    if (match && process.env[match[1]] === undefined) process.env[match[1]] = match[2].replace(/^["']|["']$/g, '');
  }
};

const connect = async (prefix) => {
  const { Client } = require('pg');
  const need = (name) => {
    const value = process.env[`${prefix}_${name}`];
    if (!value) throw new Error(`Thiếu biến môi trường ${prefix}_${name}`);
    return value;
  };
  const client = new Client({
    host: process.env[`${prefix}_HOST`] || 'localhost',
    port: Number(process.env[`${prefix}_PORT`]) || 5432,
    database: need('NAME'),
    user: need('USERNAME'),
    password: need('PASSWORD'),
  });
  await client.connect();
  return client;
};

const loadProducts = async (orderDb) =>
  (
    await orderDb.query(
      `SELECT DISTINCT ON (i.product_code) i.product_code, i.name_snapshot, i.image_snapshot, i.unit_price
         FROM order_items i JOIN orders o ON o.id = i.order_id
        WHERE o.order_code ~ '^DH[0-9]+$' AND substring(o.order_code from 3)::bigint < $1
          AND COALESCE(i.image_snapshot, '') <> '' AND i.unit_price BETWEEN 50000 AND 400000
        ORDER BY i.product_code, i.id DESC`,
      [FIRST_GENERATED_ORDER],
    )
  ).rows.map((row) => ({
    productCode: row.product_code,
    name: row.name_snapshot,
    image: row.image_snapshot,
    unitPrice: Number(row.unit_price),
  }));

const insertOrder = async (orderDb, order, base) => {
  const code = `DH${String((await orderDb.query(`SELECT nextval('order_code_seq') AS v`)).rows[0].v).padStart(6, '0')}`;
  const pay = paymentOf(order);
  const last = order.steps[order.steps.length - 1];
  const cancelledAt = order.cancelled ? last.at : null;
  const { rows } = await orderDb.query(
    `INSERT INTO orders (order_code, customer_code, customer_name, customer_email, subtotal, item_discount, voucher_discount,
       voucher_code, shipping_fee, total_amount, payment_method, payment_status, order_status, note, ship_full_name, ship_phone,
       ship_province, ship_district, ship_ward, ship_address_line, handled_by, refund_required, paid_at, cancelled_at,
       cancel_reason, created_at, updated_at)
     VALUES ($1,$2,$3,$4,$5,0,0,NULL,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,false,$19,$20,$21,$22,$23)
     RETURNING id`,
    [
      code,
      base.customer_code,
      base.customer_name,
      base.customer_email,
      order.subtotal,
      order.shippingFee,
      order.totalAmount,
      order.paymentMethod,
      pay.paymentStatus,
      pay.orderStatus,
      `${HISTORY_TAG} ${order.number}`,
      base.ship_full_name,
      base.ship_phone,
      base.ship_province,
      base.ship_district,
      base.ship_ward,
      base.ship_address_line,
      order.cancelled ? null : base.handled_by,
      pay.paidAt,
      cancelledAt,
      order.cancelled ? CANCEL_REASON : null,
      order.createdAt,
      last.at,
    ],
  );
  const orderId = rows[0].id;
  for (const item of order.items) {
    await orderDb.query(
      `INSERT INTO order_items (order_id, product_code, name_snapshot, image_snapshot, quantity, unit_price, original_unit_price,
         line_total, created_at, updated_at)
       VALUES ($1,$2,$3,$4,$5,$6,$6,$7,$8,$8)`,
      [
        orderId,
        item.productCode,
        item.name,
        item.image,
        item.quantity,
        item.unitPrice,
        item.lineTotal,
        order.createdAt,
      ],
    );
  }
  const sepay = order.paymentMethod === 'SEPAY';
  const payment = await orderDb.query(
    `INSERT INTO payments (order_id, method, amount, paid_amount, status, transfer_content, qr_url, due_at, paid_at, created_at, updated_at)
     VALUES ($1,$2,$3,$4,$5,$6,NULL,$7,$8,$9,$10) RETURNING id`,
    [
      orderId,
      order.paymentMethod,
      order.totalAmount,
      pay.paymentStatus === 'PAID' ? order.totalAmount : 0,
      pay.recordStatus,
      'LB' + code.slice(2),
      sepay ? new Date(order.createdAt.getTime() + SEPAY_HOLD_MS) : null,
      pay.paidAt,
      order.createdAt,
      pay.paidAt ?? last.at,
    ],
  );
  if (sepay && pay.paidAt) {
    const transfer = transferOf({
      orderCode: code,
      amount: order.totalAmount,
      paidAt: pay.paidAt,
      ...base.transferAccount,
    });
    await orderDb.query(
      `INSERT INTO bank_transfers (created_at, updated_at, sepay_id, payment_id, gateway, account_number, content, code,
         transfer_type, transfer_amount, reference_code, transaction_date, status, issue, excess_amount, raw)
       VALUES ($1, $1, $2, $3, $4, $5, $6, NULL, 'in', $7, $8, $9, 'MATCHED', NULL, 0, $10)`,
      [
        pay.paidAt,
        transfer.sepayId,
        payment.rows[0].id,
        transfer.gateway,
        transfer.accountNumber,
        transfer.content,
        transfer.amount,
        transfer.reference,
        transfer.transactionDate,
        JSON.stringify(transfer.raw),
      ],
    );
  }
  for (const step of order.steps) {
    await orderDb.query(
      `INSERT INTO order_status_history (order_id, status, changed_by, reason, created_at, updated_at) VALUES ($1,$2,$3,$4,$5,$5)`,
      [orderId, step.status, step.by, step.reason, step.at],
    );
  }
  return code;
};

// ---------- chương trình chính ----------

const parseArgs = (argv) => {
  const options = { apply: false };
  for (let index = 0; index < argv.length; index += 1) {
    if (argv[index] === '--apply') options.apply = true;
    else if (argv[index] === '--email')
      options.email = String(argv[(index += 1)] ?? '')
        .trim()
        .toLowerCase();
    else throw new Error(`Tham số không hợp lệ: ${argv[index]}. Dùng: --email <địa chỉ> [--apply]`);
  }
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(options.email ?? '')) throw new Error('Cần --email <địa chỉ>.');
  return options;
};

const money = (value) => `${value.toLocaleString('vi-VN')}đ`;
const vnDate = (date) => new Date(date.getTime() + 7 * HOUR).toISOString().slice(0, 16).replace('T', ' ');

const main = async () => {
  const options = parseArgs(process.argv.slice(2));
  loadEnv();
  const userDb = await connect('USER_ACCESS_DB');
  const orderDb = await connect('ORDER_DB');
  try {
    const user = (
      await userDb.query(`SELECT id, customer_code, created_at FROM users WHERE lower(email) = $1`, [options.email])
    ).rows[0];
    if (!user) throw new Error(`Không có tài khoản ${options.email}.`);
    const number = codeNumber(user.customer_code, 'KH');
    if (number === null) throw new Error('Tài khoản không có mã khách hàng (không phải khách).');
    if (number <= LAST_SEED_CUSTOMER) throw new Error(`Từ chối: ${user.customer_code} là khách mẫu (KH0001–KH0400).`);

    const base = (
      await orderDb.query(
        `SELECT * FROM orders WHERE customer_code = $1 AND note LIKE $2 ORDER BY (handled_by IS NULL), created_at LIMIT 1`,
        [user.customer_code, `${FILL_TAG}%`],
      )
    ).rows[0];
    if (!base) throw new Error(`${user.customer_code} chưa có đơn của "seed-demo-customer.mjs fill": chạy fill trước.`);
    const existing = Number(
      (
        await orderDb.query(`SELECT count(*) AS n FROM orders WHERE customer_code = $1 AND note LIKE $2`, [
          user.customer_code,
          `${HISTORY_TAG}%`,
        ])
      ).rows[0].n,
    );
    console.log(`Khách ${base.customer_name} (${user.customer_code})`);
    if (existing > 0) {
      console.log(`Đã có ${existing} đơn lịch sử demo: không làm gì thêm.`);
      return;
    }

    const orders = planHistory({
      now: new Date(),
      products: await loadProducts(orderDb),
      customerCode: user.customer_code,
      staff: base.handled_by ?? 'SYSTEM',
    });
    for (const order of orders) {
      const status = order.cancelled ? 'khách huỷ' : 'đã giao';
      const names = order.items.map((item) => `${item.productCode}×${item.quantity}`).join(', ');
      console.log(
        `  ${order.number}. ${vnDate(order.createdAt)} ${order.paymentMethod.padEnd(5)} ${status.padEnd(9)} ${money(order.totalAmount).padStart(10)}  ${names}`,
      );
    }
    const firstAt = orders[0].createdAt;
    const joinedAt = new Date(firstAt.getTime() - 6 * DAY);
    const moveJoin = user.created_at > joinedAt;
    if (moveJoin) console.log(`Ngày tạo tài khoản: ${vnDate(user.created_at)} → ${vnDate(joinedAt)}`);
    if (!options.apply) {
      console.log(`Chạy thử: ${orders.length} đơn, chưa ghi. Thêm --apply để ghi.`);
      return;
    }

    await orderDb.query('BEGIN');
    try {
      const codes = [];
      const real = (
        await orderDb.query(
          `SELECT gateway, account_number FROM bank_transfers WHERE sepay_id !~ '^SEED-' ORDER BY id DESC LIMIT 1`,
        )
      ).rows[0];
      base.transferAccount = {
        gateway: real?.gateway || process.env.SEPAY_GATEWAY || 'MBBank',
        accountNumber: real?.account_number || process.env.SEPAY_ACCOUNT_NUMBER || '',
      };
      for (const order of orders) codes.push(await insertOrder(orderDb, order, base));
      await orderDb.query('COMMIT');
      console.log(`Đã thêm ${codes.length} đơn: ${codes[0]} … ${codes[codes.length - 1]}`);
    } catch (error) {
      await orderDb.query('ROLLBACK');
      throw error;
    }
    if (moveJoin) {
      await userDb.query(`UPDATE users SET created_at = $2 WHERE id = $1`, [user.id, joinedAt]);
      console.log('Đã lùi ngày tạo tài khoản.');
    }
  } finally {
    await orderDb.end();
    await userDb.end();
  }
};

if (require.main === module) {
  main().catch((error) => {
    console.error('LỖI:', error.message);
    process.exitCode = 1;
  });
}

module.exports = { planHistory, paymentOf, timeline, parseArgs, transferOf, vnYearMonth };
