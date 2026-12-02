/**
 * Dời ngày 1.429 đơn mẫu (DH000001…DH001429, nạp bằng order:seed) về gần hiện tại để trang Tổng quan luôn có số liệu
 * của những tháng và ngày gần đây. Dữ liệu gốc dừng ở 10/11/2026; càng để lâu thì biểu đồ "7 ngày qua", "30 ngày qua"
 * càng trống. Chạy lại trước mỗi buổi demo để kéo đơn mẫu tới sát hiện tại.
 *
 * Chạy:  npx nx run order:seed-order-dates-shift [-- --apply]
 * hoặc:  node tools/seed/order-dates-shift.js [--apply]
 * Mặc định chỉ in kế hoạch (số ngày dời, số đơn theo tháng trước và sau); `--apply` mới ghi.
 *
 * Quy tắc:
 *  - mọi đơn mẫu dời CÙNG một số ngày nguyên (giữ nguyên khoảng cách giữa các đơn và giờ trong ngày), cho mọi cột
 *    thời gian của orders, order_items, payments, order_status_history, voucher_redemptions, bank_transfers (nối qua
 *    payments);
 *  - đơn mới nhất sau khi dời không được nằm trong 26 giờ gần nhất: tác vụ phát lại sự kiện ban đêm của order quét
 *    các đơn có updated_at trong 25 giờ qua, đơn mẫu lọt vào đó sẽ bị phát `order-created` (gửi mail, đẩy sang chatbot);
 *  - chỉ dời về phía trước; đã sát hiện tại thì không làm gì (chạy lại nhiều lần an toàn);
 *  - đơn đặt trên hệ thống (từ DH001430) không bị đụng tới.
 * Script này không sửa dữ liệu của chatbot: bản sao đơn bên chatbot giữ ngày cũ tới khi chạy resync-orders của ai-bridge.
 *
 * Kết nối: ORDER_DB_* (HOST/PORT/NAME/USERNAME/PASSWORD); thiếu thì đọc .env ở gốc repo. Trên máy chủ dùng
 * `bash tools/deploy/demo-data.sh shift-dates [--apply]` (chạy trong container bff, đã có biến và thư viện `pg`).
 */
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..', '..');
/** Trùng FIRST_GENERATED_NUMBER của tools/seed/orders.js: mã nhỏ hơn số này là đơn mẫu. */
const FIRST_GENERATED_NUMBER = 1430;
const DAY_MS = 24 * 60 * 60 * 1000;
/** Tác vụ phát lại quét 25 giờ; chừa thêm một giờ. */
const REPLAY_SAFE_MS = 26 * 60 * 60 * 1000;
const VN_TIME_ZONE = 'Asia/Ho_Chi_Minh';
const TABLES = ['orders', 'order_items', 'payments', 'order_status_history', 'voucher_redemptions', 'bank_transfers'];

// ---------- hàm thuần ----------

/** Số ngày nguyên lớn nhất có thể dời để đơn mới nhất vẫn cũ hơn now - 26 giờ; 0 khi không cần hoặc không thể dời. */
const computeShiftDays = (latest, now) => {
  if (!(latest instanceof Date) || Number.isNaN(latest.getTime())) return 0;
  const room = now.getTime() - REPLAY_SAFE_MS - latest.getTime();
  return room <= 0 ? 0 : Math.floor(room / DAY_MS);
};

/** "yyyy-mm" theo giờ Việt Nam. */
const vnMonth = (date) =>
  new Intl.DateTimeFormat('en-CA', { timeZone: VN_TIME_ZONE, year: 'numeric', month: '2-digit' }).format(date);

/** Đếm đơn theo tháng (giờ Việt Nam) sau khi cộng `days` ngày. */
const monthHistogram = (dates, days = 0) => {
  const counts = new Map();
  for (const date of dates) {
    const key = vnMonth(new Date(date.getTime() + days * DAY_MS));
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return new Map([...counts.entries()].sort(([a], [b]) => a.localeCompare(b)));
};

// ---------- database ----------

const SEED_FILTER = `order_code ~ '^DH[0-9]+$' AND substring(order_code from 3)::bigint < ${FIRST_GENERATED_NUMBER}`;

const timestampColumns = async (db, table) =>
  (
    await db.query(
      `SELECT column_name FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = $1 AND data_type = 'timestamp with time zone'
        ORDER BY ordinal_position`,
      [table],
    )
  ).rows.map((row) => row.column_name);

/** Dời mọi cột thời gian của đơn mẫu và các bảng con. @returns số dòng đổi theo bảng */
const shiftSeedOrders = async (db, days) => {
  const changed = {};
  for (const table of TABLES) {
    const columns = await timestampColumns(db, table);
    if (columns.length === 0) continue;
    const assignments = columns.map((column) => `"${column}" = "${column}" + make_interval(days => $1)`).join(', ');
    const seedOrders = `SELECT id FROM orders WHERE ${SEED_FILTER}`;
    const where =
      table === 'orders'
        ? SEED_FILTER
        : table === 'bank_transfers'
          ? `payment_id IN (SELECT id FROM payments WHERE order_id IN (${seedOrders}))`
          : `order_id IN (${seedOrders})`;
    const result = await db.query(`UPDATE ${table} SET ${assignments} WHERE ${where}`, [days]);
    changed[table] = result.rowCount;
  }
  return changed;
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

const printHistogram = (title, histogram) => {
  console.log(title);
  for (const [month, count] of histogram) console.log(`  ${month}: ${count}`);
};

const main = async () => {
  const apply = process.argv.includes('--apply');
  loadEnv();
  const { Client } = require('pg');
  const db = new Client({
    host: process.env.ORDER_DB_HOST || 'localhost',
    port: Number(process.env.ORDER_DB_PORT) || 5432,
    database: required('ORDER_DB_NAME'),
    user: required('ORDER_DB_USERNAME'),
    password: required('ORDER_DB_PASSWORD'),
  });
  await db.connect();
  try {
    const dates = (await db.query(`SELECT created_at FROM orders WHERE ${SEED_FILTER}`)).rows.map(
      (row) => row.created_at,
    );
    if (dates.length === 0) {
      console.log('Không có đơn mẫu nào (chưa chạy order:seed).');
      return;
    }
    const latestUpdate = (
      await db.query(
        `SELECT GREATEST(MAX(created_at), MAX(updated_at), MAX(paid_at), MAX(cancelled_at), MAX(refunded_at)) AS latest
           FROM orders WHERE ${SEED_FILTER}`,
      )
    ).rows[0].latest;
    const days = computeShiftDays(latestUpdate, new Date());
    console.log(`Đơn mẫu: ${dates.length}, mốc mới nhất hiện tại ${latestUpdate.toISOString()}`);
    if (days === 0) {
      console.log('Đơn mẫu đã sát hiện tại (cách dưới một ngày so với giới hạn 26 giờ): không cần dời.');
      return;
    }
    console.log(`Dời ${days} ngày.`);
    printHistogram('Theo tháng, trước:', monthHistogram(dates));
    printHistogram('Theo tháng, sau:', monthHistogram(dates, days));
    if (!apply) {
      console.log('Chạy thử, chưa ghi. Thêm --apply để ghi.');
      return;
    }
    await db.query('BEGIN');
    try {
      const changed = await shiftSeedOrders(db, days);
      await db.query('COMMIT');
      console.log(
        'Đã dời:',
        Object.entries(changed)
          .map(([table, rows]) => `${table} ${rows}`)
          .join(', '),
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
    console.error('LỖI:', error.message);
    process.exitCode = 1;
  });
}

module.exports = { computeShiftDays, monthHistogram, vnMonth };
