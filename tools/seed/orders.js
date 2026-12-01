/**
 * Nạp 1429 đơn hàng lịch sử từ `${SEED_DIR}/orders.json` của smart-cosmetics-chatbot vào order_db, để backend và chatbot có cùng dữ liệu:
 *   - GIỮ NGUYÊN mã đơn DH000001…DH001429, mã khách KH…, mã SP…, số tiền, ngày đặt (tools/seed/order-dates-shift.js
 *     dời ngày các đơn này tới sát hiện tại cho trang Tổng quan; chatbot vẫn giữ ngày gốc);
 *   - trạng thái và phương thức đổi theo bảng của bản hướng dẫn chung (Hoàn thành = DELIVERED, Ví MoMo = MOMO…);
 *   - mỗi đơn có order_items, một bản ghi payments và một dòng order_status_history;
 *   - đẩy sequence order_code_seq lên sau mã lớn nhất (chỉ tiến, không lùi), nên đơn mới nhận mã từ DH001430.
 *
 * Chạy:  npx nx run order:seed
 * hoặc:  node tools/seed/orders.js [thư mục chứa orders.json]
 *
 * BẮT BUỘC sau khi nạp: `npx nx run order:seed-order-history-normalize -- --apply` (tools/seed/order-history-normalize.js)
 * đổi phương thức về COD / SePay, "Đã trả hàng" thành huỷ khi giao, dựng lại thanh toán và lịch sử trạng thái theo đúng
 * chức năng hiện có; dữ liệu nguồn dùng 6 phương thức mà đặt hàng không còn nhận.
 *
 * Yêu cầu: dịch vụ order đã khởi động ít nhất một lần (để tạo bảng). Chạy lại nhiều lần không sinh trùng: đơn đã có
 * (theo order_code) được bỏ qua nguyên vẹn. Script ghi thẳng vào database, KHÔNG phát sự kiện Kafka (chatbot đã có các
 * đơn này), KHÔNG tạo saga và KHÔNG giữ hàng ở catalog (đơn lịch sử đã xong từ lâu). created_at và updated_at bằng ngày
 * đặt, nên tác vụ phát lại sự kiện theo "thay đổi gần đây" không bao giờ quét tới các dòng này.
 */
const fs = require('node:fs');
const path = require('node:path');
const { Client } = require('pg');

const ROOT = path.resolve(__dirname, '..', '..');
const DEFAULT_SEED_DIR = path.resolve(ROOT, '..', 'smart-cosmetics-chatbot', 'data', 'seed');
/** Trùng tên với apps/order/src/app/modules/order/services/order-code.service.ts. */
const ORDER_CODE_SEQUENCE = 'order_code_seq';
const FIRST_GENERATED_NUMBER = 1430;
const SYSTEM_ACTOR = 'SYSTEM';
const HISTORY_REASON = 'Nhập từ dữ liệu lịch sử của chatbot';

// ---------- hàm thuần ----------

const cleanText = (value) => {
  if (value === null || value === undefined) return null;
  const text = String(value).normalize('NFC').replace(/\s+/g, ' ').trim();
  return text || null;
};

/** Dữ liệu chatbot viết "huỷ" (dấu trên y) còn bản hướng dẫn có chỗ viết "hủy": chấp nhận cả hai. */
const ORDER_STATUS_MAP = new Map(
  [
    ['Hoàn thành', 'DELIVERED'],
    ['Đang giao', 'SHIPPING'],
    ['Đã huỷ', 'CANCELLED'],
    ['Đã hủy', 'CANCELLED'],
    ['Đã trả hàng', 'RETURNED'],
  ].map(([label, status]) => [label.normalize('NFC').toLowerCase(), status]),
);

/** Khớp PAYMENT_METHOD_LABELS ở libs/constants/src/lib/enum/order.enum.ts (SEPAY không có ở dữ liệu lịch sử). */
const PAYMENT_METHOD_MAP = new Map(
  [
    ['COD', 'COD'],
    ['Tiền mặt', 'CASH'],
    ['Chuyển khoản', 'BANK_TRANSFER'],
    ['Ví MoMo', 'MOMO'],
    ['ZaloPay', 'ZALOPAY'],
    ['Thẻ tín dụng', 'CARD'],
  ].map(([label, method]) => [label.normalize('NFC').toLowerCase(), method]),
);

const mapOrderStatus = (label) => {
  const status = ORDER_STATUS_MAP.get(String(cleanText(label) ?? '').toLowerCase());
  if (!status) throw new Error(`Không biết trạng thái đơn "${label}"`);
  return status;
};

const mapPaymentMethod = (label) => {
  const method = PAYMENT_METHOD_MAP.get(String(cleanText(label) ?? '').toLowerCase());
  if (!method) throw new Error(`Không biết phương thức thanh toán "${label}"`);
  return method;
};

/**
 * Dữ liệu chatbot không có trạng thái thanh toán; suy ra như sau:
 *   - đơn đã huỷ: CANCELLED (không có thông tin hoàn tiền; coi như chưa thu hoặc đã hoàn ngoài hệ thống);
 *   - đơn COD còn đang giao: UNPAID (tiền thu khi giao; nhân viên chuyển "Đã giao" thì hệ thống tự ghi đã thu);
 *   - còn lại (đã giao, đã trả hàng, đang giao mà trả trước bằng tiền mặt tại quầy, ví, thẻ, chuyển khoản): PAID.
 *     Đơn trả hàng giữ PAID vì tiền đã thu; thống kê không tính doanh thu đơn RETURNED.
 */
const derivePaymentStatus = (orderStatus, paymentMethod) => {
  if (orderStatus === 'CANCELLED') return 'CANCELLED';
  if (orderStatus === 'SHIPPING' && paymentMethod === 'COD') return 'UNPAID';
  return 'PAID';
};

/**
 * Địa chỉ của chatbot là một dòng "số nhà đường, [phường,] quận, tỉnh". Cột ship_* của order không được null nên phần
 * thiếu để chuỗi rỗng; "Nhận tại cửa hàng" giữ nguyên làm dòng địa chỉ.
 */
const parseShippingAddress = (value) => {
  const parts = String(cleanText(value) ?? '')
    .split(',')
    .map((part) => part.trim())
    .filter(Boolean);
  if (parts.length < 3) return { addressLine: parts.join(', '), ward: '', district: '', province: '' };
  const province = parts.pop();
  const district = parts.pop();
  const ward = parts.length >= 2 ? parts.pop() : '';
  return { addressLine: parts.join(', '), ward, district, province };
};

const ORDER_CODE = /^DH(\d{6,})$/;
const CUSTOMER_CODE = /^KH\d{4,}$/;
const PRODUCT_CODE = /^SP\d{6,}$/;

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

const toInt = (value, label) => {
  const number = Number(value);
  if (!Number.isFinite(number) || number < 0) throw new Error(`Số không hợp lệ ở ${label}`);
  return Math.round(number);
};

/** Ngày đặt yyyy-mm-dd của chatbot, đặt lúc 12:00 giờ Việt Nam để không lệch ngày khi đổi múi giờ. */
const toOrderInstant = (date) => {
  const match = /^(\d{4}-\d{2}-\d{2})/.exec(String(date ?? ''));
  const instant = match ? new Date(`${match[1]}T12:00:00.000+07:00`) : new Date(NaN);
  if (Number.isNaN(instant.getTime())) throw new Error(`Ngày đặt không hợp lệ "${date}"`);
  return instant;
};

/**
 * Một đơn của orders.json -> dữ liệu ghi vào order_db.
 * subtotal của chatbot là tổng thành tiền theo giá bán và `discount` là giảm của voucher, nên itemDiscount = 0.
 */
const toSeedOrder = (row, customers) => {
  const orderCode = cleanText(row.order_id)?.toUpperCase();
  if (!orderCode || orderCodeNumber(orderCode) === null) throw new Error(`Sai mã đơn "${row.order_id}"`);
  const customerCode = cleanText(row.customer_id)?.toUpperCase();
  if (!customerCode || !CUSTOMER_CODE.test(customerCode))
    throw new Error(`Đơn ${orderCode}: sai mã khách "${row.customer_id}"`);

  const orderStatus = mapOrderStatus(row.status);
  const paymentMethod = mapPaymentMethod(row.payment_method);
  const paymentStatus = derivePaymentStatus(orderStatus, paymentMethod);
  const createdAt = toOrderInstant(row.order_date);
  const customer = customers.get(customerCode);
  const name = cleanText(customer?.name) ?? customerCode;

  const items = (row.items ?? []).map((item, index) => {
    const productCode = cleanText(item.product_id)?.toUpperCase();
    if (!productCode || !PRODUCT_CODE.test(productCode))
      throw new Error(`Đơn ${orderCode}: sai mã SP ở dòng ${index + 1}`);
    return {
      productCode,
      name: cleanText(item.product_name) ?? productCode,
      quantity: toInt(item.quantity, `${orderCode} dòng ${index + 1}`),
      unitPrice: toInt(item.unit_price, `${orderCode} dòng ${index + 1}`),
      lineTotal: toInt(item.line_total, `${orderCode} dòng ${index + 1}`),
    };
  });
  if (items.length === 0) throw new Error(`Đơn ${orderCode} không có dòng hàng`);

  return {
    orderCode,
    customerCode,
    customerName: name,
    customerEmail: cleanText(customer?.email)?.toLowerCase() ?? null,
    subtotal: toInt(row.subtotal, `${orderCode}.subtotal`),
    itemDiscount: 0,
    voucherDiscount: toInt(row.discount ?? 0, `${orderCode}.discount`),
    voucherCode: cleanText(row.voucher_code)?.toUpperCase() ?? null,
    shippingFee: toInt(row.shipping_fee ?? 0, `${orderCode}.shipping_fee`),
    totalAmount: toInt(row.total, `${orderCode}.total`),
    paymentMethod,
    paymentStatus,
    orderStatus,
    shipFullName: name,
    shipPhone: cleanText(customer?.phone) ?? '',
    ...(() => {
      const address = parseShippingAddress(row.shipping_address);
      return {
        shipAddressLine: address.addressLine,
        shipWard: address.ward,
        shipDistrict: address.district,
        shipProvince: address.province,
      };
    })(),
    createdAt,
    paidAt: paymentStatus === 'PAID' ? createdAt : null,
    cancelledAt: orderStatus === 'CANCELLED' ? createdAt : null,
    items,
  };
};

const toCustomerMap = (rows) =>
  new Map(
    (rows ?? [])
      .map((row) => [
        cleanText(row.customer_id)?.toUpperCase(),
        { name: row.full_name, email: row.email, phone: row.phone },
      ])
      .filter(([code]) => code),
  );

// ---------- ghi database ----------

const PAYMENT_RECORD_STATUS = { PAID: 'PAID', UNPAID: 'PENDING', CANCELLED: 'CANCELLED' };

/** Ghi một đơn và các bảng con; đơn đã có thì bỏ qua nguyên vẹn. @returns true khi vừa thêm */
const insertOrder = async (db, order) => {
  const inserted = await db.query(
    `INSERT INTO orders (order_code, customer_code, customer_name, customer_email, subtotal, item_discount, voucher_discount,
       voucher_code, shipping_fee, total_amount, payment_method, payment_status, order_status, note, ship_full_name, ship_phone,
       ship_province, ship_district, ship_ward, ship_address_line, refund_required, paid_at, cancelled_at, created_at, updated_at)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,NULL,$14,$15,$16,$17,$18,$19,false,$20,$21,$22,$22)
     ON CONFLICT (order_code) DO NOTHING
     RETURNING id`,
    [
      order.orderCode,
      order.customerCode,
      order.customerName,
      order.customerEmail,
      order.subtotal,
      order.itemDiscount,
      order.voucherDiscount,
      order.voucherCode,
      order.shippingFee,
      order.totalAmount,
      order.paymentMethod,
      order.paymentStatus,
      order.orderStatus,
      order.shipFullName,
      order.shipPhone,
      order.shipProvince,
      order.shipDistrict,
      order.shipWard,
      order.shipAddressLine,
      order.paidAt,
      order.cancelledAt,
      order.createdAt,
    ],
  );
  const orderId = inserted.rows[0]?.id;
  if (!orderId) return false;

  for (const item of order.items) {
    await db.query(
      `INSERT INTO order_items (order_id, product_code, name_snapshot, image_snapshot, quantity, unit_price, original_unit_price,
         line_total, created_at, updated_at)
       VALUES ($1,$2,$3,NULL,$4,$5,$5,$6,$7,$7)`,
      [orderId, item.productCode, item.name, item.quantity, item.unitPrice, item.lineTotal, order.createdAt],
    );
  }
  const paid = order.paymentStatus === 'PAID';
  await db.query(
    `INSERT INTO payments (order_id, method, amount, paid_amount, status, transfer_content, qr_url, due_at, paid_at, created_at, updated_at)
     VALUES ($1,$2,$3,$4,$5,$6,NULL,NULL,$7,$8,$8)`,
    [
      orderId,
      order.paymentMethod,
      order.totalAmount,
      paid ? order.totalAmount : 0,
      PAYMENT_RECORD_STATUS[order.paymentStatus],
      'LB' + order.orderCode.slice(2),
      order.paidAt,
      order.createdAt,
    ],
  );
  await db.query(
    `INSERT INTO order_status_history (order_id, status, changed_by, reason, created_at, updated_at) VALUES ($1,$2,$3,$4,$5,$5)`,
    [orderId, order.orderStatus, SYSTEM_ACTOR, HISTORY_REASON, order.createdAt],
  );
  return true;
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

const loadEnv = () => {
  const envFile = path.join(ROOT, '.env');
  if (!fs.existsSync(envFile)) return;
  for (const line of fs.readFileSync(envFile, 'utf8').split(/\r?\n/)) {
    const match = /^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/.exec(line);
    if (match && process.env[match[1]] === undefined) process.env[match[1]] = match[2].replace(/^["']|["']$/g, '');
  }
};

const required = (name) => {
  const value = process.env[name];
  if (!value) throw new Error(`Thiếu biến môi trường ${name}`);
  return value;
};

const readJson = (file) => {
  if (!fs.existsSync(file)) throw new Error(`Không tìm thấy ${file}`);
  return JSON.parse(fs.readFileSync(file, 'utf8'));
};

const main = async () => {
  loadEnv();
  const seedDir = path.resolve(ROOT, process.argv[2] || process.env.SEED_DIR || DEFAULT_SEED_DIR);
  const rows = readJson(path.join(seedDir, 'orders.json'));
  const customersFile = path.join(seedDir, 'customers.json');
  const customers = fs.existsSync(customersFile) ? toCustomerMap(readJson(customersFile)) : new Map();
  const orders = rows.map((row) => toSeedOrder(row, customers));
  const maxSeedNumber = Math.max(...orders.map((order) => orderCodeNumber(order.orderCode)));

  const db = new Client({
    host: process.env.ORDER_DB_HOST || 'localhost',
    port: Number(process.env.ORDER_DB_PORT) || 5432,
    database: required('ORDER_DB_NAME'),
    user: required('ORDER_DB_USERNAME'),
    password: required('ORDER_DB_PASSWORD'),
  });
  await db.connect();

  try {
    const tables = await db.query(
      `SELECT to_regclass('public.orders') AS orders, to_regclass('public.payments') AS payments`,
    );
    if (!tables.rows[0].orders || !tables.rows[0].payments) {
      throw new Error(
        'Chưa có bảng orders/payments. Hãy chạy dịch vụ order một lần (npx nx serve order) rồi chạy lại.',
      );
    }

    await db.query('BEGIN');
    try {
      let inserted = 0;
      for (const order of orders) if (await insertOrder(db, order)) inserted += 1;
      const next = await advanceSequence(db, maxSeedNumber);
      await db.query('COMMIT');
      console.log(`Đơn hàng: ${orders.length} trong tệp, ${inserted} thêm mới, ${orders.length - inserted} đã có`);
      console.log(`Mã đơn kế tiếp: DH${String(next).padStart(6, '0')}`);
      console.log(
        'Tiếp theo: npx nx run order:seed-order-history-normalize -- --apply (chuẩn hoá theo chức năng hiện có)',
      );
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
  derivePaymentStatus,
  mapOrderStatus,
  mapPaymentMethod,
  nextSequenceValue,
  orderCodeNumber,
  parseShippingAddress,
  toCustomerMap,
  toSeedOrder,
};
