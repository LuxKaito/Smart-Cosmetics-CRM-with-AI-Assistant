/**
 * Nạp đơn mẫu DH000001… vào order_db từ bộ dữ liệu (tools/seed/seed-data.js, bảng `shop/orders`: 1.429 đơn ở bộ đầy
 * đủ, vài chục đơn ở bộ dữ liệu thử), đúng trạng thái cuối: chỉ COD / SePay, dòng hàng kèm ảnh, thanh toán, chuyển khoản SePay đã
 * khớp, lịch sử trạng thái đủ từng bước như đơn đặt trên web. Chatbot nạp cùng phiên bản nên hai bên cùng mã đơn, mã khách,
 * mã SP.
 *
 * Chạy:  npx nx run order:seed -- --sample | --full [--overwrite]      (hoặc node tools/seed/orders.js --sample)
 *
 *  - Đơn chưa có (theo order_code) thì thêm cùng dòng hàng, thanh toán, chuyển khoản, lịch sử. Đơn đã có thì giữ nguyên;
 *    `--overwrite` ghi lại đơn mẫu đã có theo bộ dữ liệu (xoá rồi thêm lại các dòng con của đơn đó).
 *  - {{STAFF_ID}} / {{STAFF_EMAIL}} của bộ dữ liệu (người xác nhận, giao, hoàn tiền) = nhân viên (role STAFF) đầu tiên
 *    trong user_access_db, nên chạy `user-access:seed` trước.
 *  - Ngày giờ là ngày giờ tuyệt đối của bộ dữ liệu (created_at và updated_at như lúc xuất), nên tác vụ phát lại sự kiện
 *    theo "thay đổi gần đây" không quét tới các dòng này. Trước buổi demo dời đơn tới sát hiện tại bằng
 *    tools/seed/order-dates-shift.js (`bash tools/deploy/demo-data.sh shift-dates` trên máy chủ).
 *  - Đẩy sequence order_code_seq lên sau mã lớn nhất và không dưới DH001430 (dải DH000001–DH001429 dành cho đơn mẫu;
 *    chỉ tiến, không lùi), nên đơn mới nhận mã từ DH001430.
 *
 * Yêu cầu: dịch vụ order đã khởi động ít nhất một lần (để tạo bảng). Script ghi thẳng vào database, KHÔNG phát sự kiện
 * Kafka (chatbot đã có các đơn này), KHÔNG tạo saga và KHÔNG giữ hàng ở catalog (đơn lịch sử đã xong từ lâu).
 */
const { datasetChoice, describe, ensureDataset, loadEnv, readTable } = require('./seed-data');

/** Trùng tên với apps/order/src/app/modules/order/services/order-code.service.ts. */
const ORDER_CODE_SEQUENCE = 'order_code_seq';
const FIRST_GENERATED_NUMBER = 1430;
const REPLAY_SAFE_MS = 26 * 60 * 60 * 1000;
const STAFF_ID = '{{STAFF_ID}}';
const STAFF_EMAIL = '{{STAFF_EMAIL}}';

// ---------- hàm thuần ----------

const ORDER_CODE = /^DH(\d{6,})$/;

const orderCodeNumber = (code) => {
  const match = ORDER_CODE.exec(String(code ?? ''));
  return match ? Number(match[1]) : null;
};

/**
 * Giá trị kế tiếp mà sequence phải trả: sau mã lớn nhất của dữ liệu mẫu, sau mã lớn nhất đang có trong bảng orders,
 * và không lùi so với giá trị kế tiếp hiện tại. Sequence chưa gọi lần nào (is_called = false) trả đúng last_value.
 */
const nextSequenceValue = (sequence, maxSeedNumber, maxExistingNumber) => {
  const current = sequence.isCalled ? sequence.lastValue + 1 : sequence.lastValue;
  return Math.max(current, maxSeedNumber + 1, maxExistingNumber + 1, FIRST_GENERATED_NUMBER);
};

/** Thay ký hiệu nhân viên trong một giá trị. */
const resolveStaff = (value, staff) => (value === STAFF_ID ? staff.id : value === STAFF_EMAIL ? staff.email : value);

/** Đơn của bộ dữ liệu với nhân viên thật của database đích. */
const withStaff = (order, staff) => ({
  ...order,
  handled_by: resolveStaff(order.handled_by, staff),
  refunded_by: resolveStaff(order.refunded_by, staff),
  payments: order.payments.map((payment) => ({
    ...payment,
    bank_transfers: payment.bank_transfers.map((transfer) => ({
      ...transfer,
      resolved_by: resolveStaff(transfer.resolved_by, staff),
    })),
  })),
  history: order.history.map((row) => ({ ...row, changed_by: resolveStaff(row.changed_by, staff) })),
});

const parseTime = (value) =>
  new Date(
    String(value)
      .replace(' ', 'T')
      .replace(/([+-]\d{2})$/, '$1:00'),
  ).getTime();

/** Mốc thời gian mới nhất của các đơn (kể cả dòng con), để cảnh báo khi rơi vào cửa sổ phát lại 26 giờ. */
const latestTimestamp = (orders) => {
  let latest = 0;
  const visit = (value, key) => {
    if (key === 'raw') return;
    if (Array.isArray(value)) value.forEach((item) => visit(item));
    else if (value && typeof value === 'object') Object.entries(value).forEach(([name, item]) => visit(item, name));
    else if (typeof value === 'string' && /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}/.test(value))
      latest = Math.max(latest, parseTime(value));
  };
  visit(orders);
  return latest;
};

// ---------- ghi database ----------

const ORDER_COLUMNS = [
  'order_code',
  'customer_code',
  'customer_name',
  'customer_email',
  'subtotal',
  'item_discount',
  'voucher_discount',
  'voucher_code',
  'shipping_fee',
  'total_amount',
  'payment_method',
  'payment_status',
  'payment_failure_reason',
  'order_status',
  'note',
  'ship_full_name',
  'ship_phone',
  'ship_province',
  'ship_district',
  'ship_ward',
  'ship_address_line',
  'handled_by',
  'invoice_file_url',
  'invoice_public_id',
  'refund_required',
  'paid_at',
  'cancelled_at',
  'cancel_reason',
  'refunded_at',
  'refunded_by',
  'refund_reference',
  'refund_note',
  'created_at',
  'updated_at',
];
const ITEM_COLUMNS = [
  'product_code',
  'name_snapshot',
  'image_snapshot',
  'quantity',
  'unit_price',
  'original_unit_price',
  'line_total',
  'flash_sale_item_id',
  'variant_id',
  'variant_title',
  'variant_label',
  'created_at',
  'updated_at',
];
const PAYMENT_COLUMNS = [
  'method',
  'amount',
  'paid_amount',
  'status',
  'transfer_content',
  'qr_url',
  'due_at',
  'paid_at',
  'created_at',
  'updated_at',
];
const TRANSFER_COLUMNS = [
  'sepay_id',
  'gateway',
  'account_number',
  'content',
  'code',
  'transfer_type',
  'transfer_amount',
  'reference_code',
  'transaction_date',
  'status',
  'issue',
  'excess_amount',
  'resolved_by',
  'resolved_note',
  'resolved_at',
  'raw',
  'created_at',
  'updated_at',
];
const HISTORY_COLUMNS = ['status', 'changed_by', 'reason', 'created_at', 'updated_at'];

const placeholders = (count, offset = 0) => Array.from({ length: count }, (_, i) => `$${offset + i + 1}`).join(', ');

const insertRow = async (db, table, columns, row, extra = {}) => {
  const names = [...Object.keys(extra), ...columns];
  const values = [...Object.values(extra), ...columns.map((column) => row[column] ?? null)];
  const result = await db.query(
    `INSERT INTO ${table} (${names.join(', ')}) VALUES (${placeholders(names.length)}) RETURNING id`,
    values,
  );
  return result.rows[0].id;
};

/** Ghi một đơn và các bảng con. */
const insertOrder = async (db, order) => {
  const orderId = await insertRow(db, 'orders', ORDER_COLUMNS, order);
  for (const item of order.items) await insertRow(db, 'order_items', ITEM_COLUMNS, item, { order_id: orderId });
  for (const payment of order.payments) {
    const paymentId = await insertRow(db, 'payments', PAYMENT_COLUMNS, payment, { order_id: orderId });
    for (const transfer of payment.bank_transfers) {
      await insertRow(
        db,
        'bank_transfers',
        TRANSFER_COLUMNS,
        { ...transfer, raw: JSON.stringify(transfer.raw ?? {}) },
        { payment_id: paymentId },
      );
    }
  }
  for (const row of order.history)
    await insertRow(db, 'order_status_history', HISTORY_COLUMNS, row, { order_id: orderId });
};

/** Xoá đơn đã có (và các dòng con) để ghi lại theo bộ dữ liệu (--overwrite). */
const deleteOrder = async (db, orderId) => {
  await db.query(`DELETE FROM bank_transfers WHERE payment_id IN (SELECT id FROM payments WHERE order_id = $1)`, [
    orderId,
  ]);
  for (const table of ['voucher_redemptions', 'payments', 'order_items', 'order_status_history']) {
    await db.query(`DELETE FROM ${table} WHERE order_id = $1`, [orderId]);
  }
  await db.query(`DELETE FROM orders WHERE id = $1`, [orderId]);
};

const advanceSequence = async (db, maxSeedNumber) => {
  await db.query(
    `CREATE SEQUENCE IF NOT EXISTS ${ORDER_CODE_SEQUENCE} START WITH ${FIRST_GENERATED_NUMBER} MINVALUE 1`,
  );
  // Khoá sequence trong transaction để không có đơn mới nào lấy số giữa lúc đọc và lúc đặt lại.
  await db.query(`LOCK TABLE orders IN SHARE ROW EXCLUSIVE MODE`);
  const sequence = (await db.query(`SELECT last_value, is_called FROM ${ORDER_CODE_SEQUENCE}`)).rows[0];
  const existing = (
    await db.query(
      `SELECT COALESCE(MAX(substring(order_code from 3)::bigint), 0) AS max FROM orders WHERE order_code ~ '^DH[0-9]+$'`,
    )
  ).rows[0];
  const next = nextSequenceValue(
    { lastValue: Number(sequence.last_value), isCalled: sequence.is_called },
    maxSeedNumber,
    Number(existing.max),
  );
  await db.query(`SELECT setval('${ORDER_CODE_SEQUENCE}', $1, false)`, [next]);
  return next;
};

// ---------- chương trình chính ----------

const required = (name) => {
  const value = process.env[name];
  if (!value) throw new Error(`Thiếu biến môi trường ${name}`);
  return value;
};

const connect = async (prefix) => {
  const { Client } = require('pg');
  const client = new Client({
    host: process.env[`${prefix}_DB_HOST`] || 'localhost',
    port: Number(process.env[`${prefix}_DB_PORT`]) || 5432,
    database: required(`${prefix}_DB_NAME`),
    user: required(`${prefix}_DB_USERNAME`),
    password: required(`${prefix}_DB_PASSWORD`),
  });
  await client.connect();
  return client;
};

/** Nhân viên ghi các bước của đơn mẫu: tài khoản role STAFF đầu tiên (id ghi ở handled_by, changed_by; email ở refunded_by). */
const findStaff = async () => {
  const users = await connect('USER_ACCESS');
  try {
    const row = (
      await users.query(
        `SELECT u.id, u.email FROM users u JOIN user_roles ur ON ur.user_id = u.id JOIN roles r ON r.id = ur.role_id
          WHERE r.name = 'STAFF' ORDER BY u.id LIMIT 1`,
      )
    ).rows[0];
    if (!row?.email)
      throw new Error('Không có tài khoản nhân viên (role STAFF) trong user_access_db: chạy user-access:seed trước.');
    return { id: String(row.id), email: row.email };
  } finally {
    await users.end();
  }
};

const main = async () => {
  loadEnv();
  const overwrite = process.argv.includes('--overwrite');
  const dataset = await ensureDataset(datasetChoice(process.argv.slice(2)));
  const staff = await findStaff();
  const orders = readTable(dataset, 'shop/orders').map((order) => withStaff(order, staff));
  const maxSeedNumber = Math.max(...orders.map((order) => orderCodeNumber(order.order_code)));
  console.log(`${describe(dataset)}: ${orders.length} đơn. Nhân viên ghi các bước: id ${staff.id}.`);
  const latest = latestTimestamp(orders);
  if (latest > Date.now() - REPLAY_SAFE_MS)
    console.warn(
      `CẢNH BÁO: mốc mới nhất ${new Date(latest).toISOString()} nằm trong 26 giờ gần đây (cửa sổ phát lại sự kiện).`,
    );

  const db = await connect('ORDER');
  try {
    const tables = await db.query(
      `SELECT to_regclass('public.orders') AS orders, to_regclass('public.payments') AS payments,
              to_regclass('public.bank_transfers') AS transfers`,
    );
    if (Object.values(tables.rows[0]).some((value) => !value)) {
      throw new Error('Chưa có bảng của order. Hãy chạy dịch vụ order một lần (npx nx serve order) rồi chạy lại.');
    }
    await db.query('BEGIN');
    try {
      const existing = new Map(
        (
          await db.query(`SELECT order_code, id FROM orders WHERE order_code = ANY($1::varchar[])`, [
            orders.map((order) => order.order_code),
          ])
        ).rows.map((row) => [row.order_code, row.id]),
      );
      let inserted = 0;
      let rewritten = 0;
      for (const order of orders) {
        const id = existing.get(order.order_code);
        if (id && !overwrite) continue;
        if (id) {
          await deleteOrder(db, id);
          rewritten += 1;
        } else inserted += 1;
        await insertOrder(db, order);
      }
      const next = await advanceSequence(db, maxSeedNumber);
      await db.query('COMMIT');
      console.log(
        `Đơn hàng: ${inserted} thêm mới, ${rewritten} ghi lại, ${orders.length - inserted - rewritten} đã có (giữ nguyên` +
          `${overwrite ? '' : '; --overwrite để ghi lại'}).`,
      );
      console.log(`Mã đơn kế tiếp: DH${String(next).padStart(6, '0')}`);
    } catch (error) {
      await db.query('ROLLBACK');
      throw error;
    }
  } finally {
    await db.end();
  }
};

if (require.main === module) {
  main().catch((error) => {
    // Chỉ in thông báo: đối tượng lỗi của pg có thể kèm giá trị tham số (dữ liệu cá nhân).
    console.error('LỖI:', error.message);
    process.exitCode = 1;
  });
}

module.exports = {
  latestTimestamp,
  nextSequenceValue,
  orderCodeNumber,
  resolveStaff,
  withStaff,
  STAFF_EMAIL,
  STAFF_ID,
};
