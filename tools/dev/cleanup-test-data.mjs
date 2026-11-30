// Dọn dữ liệu thử (tài khoản do e2e, ui-verify, kiểm thử tay tạo ra) ở MỌI nơi chúng để lại dấu vết:
// Keycloak, user-access, order, catalog (giữ hàng, đánh giá), booking (lịch hẹn, outbox thư lịch hẹn),
// chatbot (khách, đơn, phân tích da, hội thoại, trí nhớ) và R2 (hoá đơn).
//
// Tài khoản thử = email đuôi `@example.test` VÀ (mã khách > KH0400 hoặc không có mã) VÀ không có trong file khách mẫu
// VÀ chỉ có role CUSTOMER. Không bao giờ đụng: khách mẫu KH0001–KH0400, tài khoản ADMIN/STAFF, tài khoản email thật.
//
// Dùng:  node tools/dev/cleanup-test-data.mjs            (chạy thử: chỉ in số lượng, không xoá gì)
//        node tools/dev/cleanup-test-data.mjs --apply    (xoá thật)
//
// Hàng của đơn thử được trả lại kho: đang giữ → trả như huỷ đơn; đã giao → cộng lại tồn, trừ số đã bán (hàng thử, không bán thật).
// Thứ tự xoá: chatbot → booking → catalog → order → R2 → Keycloak → user-access. User-access xoá sau cùng nên chạy lại sau lỗi giữa chừng
// vẫn tìm được đúng các tài khoản còn sót. Không in giá trị bí mật.
import { DeleteObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import pg from 'pg';

const ROOT = resolve(import.meta.dirname, '..', '..');
const CHATBOT_DIR = resolve(ROOT, process.env.CHATBOT_DIR ?? '../smart-cosmetics-chatbot');
const APPLY = process.argv.includes('--apply');
const SEED_CODE_MAX = 'KH0400';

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
const botEnv = readEnv(resolve(CHATBOT_DIR, '.env'));
// Dọn trên máy chủ (qua đường hầm SSH): CLEANUP_BOT_POSTGRES_URI / CLEANUP_BOT_LANGGRAPH_URI thay URI trong .env của chatbot,
// CLEANUP_SSH_HOST chạy forget_customer trong container trên máy chủ, CLEANUP_ONLY_EMAIL chỉ dọn đúng một tài khoản thử.
if (process.env.CLEANUP_BOT_POSTGRES_URI) botEnv.POSTGRES_URI = process.env.CLEANUP_BOT_POSTGRES_URI;
if (process.env.CLEANUP_BOT_LANGGRAPH_URI) botEnv.LANGGRAPH_PG_URI = process.env.CLEANUP_BOT_LANGGRAPH_URI;
const ONLY_EMAIL = (process.env.CLEANUP_ONLY_EMAIL ?? '').trim().toLowerCase();
const SSH_HOST = (process.env.CLEANUP_SSH_HOST ?? '').trim();

const shopDb = (prefix) =>
  new pg.Client({
    host: 'localhost',
    port: Number(env[`${prefix}_DB_PORT`]),
    user: env[`${prefix}_DB_USERNAME`],
    password: env[`${prefix}_DB_PASSWORD`],
    database: env[`${prefix}_DB_NAME`],
  });
// Database chatbot và langgraph: dùng tài khoản admin của chatbot (role app_rw của cửa hàng không có quyền xoá).
const botDb = (uri) => (uri ? new pg.Client({ connectionString: uri }) : null);

const log = (...args) => console.log(...args);
const step = (title) => log(`\n▶ ${title}`);

/** Chạy `work` trong một transaction; chạy thử thì luôn ROLLBACK (vẫn đếm được số dòng sẽ bị xoá). */
const inTransaction = async (client, work) => {
  await client.query('BEGIN');
  try {
    const result = await work(client);
    await client.query(APPLY ? 'COMMIT' : 'ROLLBACK');
    return result;
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  }
};
const count = async (client, sql, params) => (await client.query(sql, params)).rowCount ?? 0;
const tableExists = async (client, table) =>
  (await client.query(`SELECT to_regclass($1) IS NOT NULL AS ok`, [`public.${table}`])).rows[0].ok;

const seedCodes = () => {
  const dir = env.SEED_DIR ? resolve(ROOT, env.SEED_DIR) : resolve(CHATBOT_DIR, 'data/seed');
  const file = resolve(dir, 'customers.json');
  if (!existsSync(file)) throw new Error(`Không thấy file khách mẫu ${file} (đặt SEED_DIR trong .env).`);
  return new Set(JSON.parse(readFileSync(file, 'utf8')).map((customer) => customer.customer_id));
};

const main = async () => {
  log(APPLY ? '⚠ CHẠY THẬT: dữ liệu thử sẽ bị xoá.' : 'Chạy thử: không xoá gì (thêm --apply để xoá thật).');
  const seeded = seedCodes();

  const users = shopDb('USER_ACCESS');
  await users.connect();
  // Chỉ tài khoản CHỈ có role CUSTOMER: tài khoản ADMIN/STAFF không bao giờ bị chọn.
  const candidates = (
    await users.query(
      `SELECT u.id, u.keycloak_user_id, u.customer_code, u.email
         FROM users u
        WHERE u.email LIKE '%@example.test'
          AND (u.customer_code IS NULL OR u.customer_code > $1)
          AND NOT EXISTS (SELECT 1 FROM user_roles ur JOIN roles r ON r.id = ur.role_id
                           WHERE ur.user_id = u.id AND r.name <> 'CUSTOMER')
        ORDER BY u.customer_code NULLS LAST`,
      [SEED_CODE_MAX],
    )
  ).rows
    .filter((user) => !seeded.has(user.customer_code))
    .filter((user) => !ONLY_EMAIL || user.email.toLowerCase() === ONLY_EMAIL);
  if (ONLY_EMAIL) log(`Chỉ dọn tài khoản ${ONLY_EMAIL}`);
  const codes = candidates.map((user) => user.customer_code).filter(Boolean);
  log(`Tài khoản thử: ${candidates.length} (${codes[0] ?? '-'} … ${codes.at(-1) ?? '-'})`);
  if (!candidates.length) {
    await users.end();
    log('Không có gì để dọn.');
    return;
  }

  // ---------- order: thu thập trước (cần mã đơn cho catalog và R2) ----------
  const orders = shopDb('ORDER');
  await orders.connect();
  const orderRows = (
    await orders.query(`SELECT id, order_code, invoice_public_id FROM orders WHERE customer_code = ANY($1)`, [codes])
  ).rows;
  const orderCodes = orderRows.map((row) => row.order_code);
  const invoiceIds = orderRows.map((row) => row.invoice_public_id).filter(Boolean);

  // ---------- chatbot ----------
  // Lịch hẹn không còn ở chatbot (Task B4, migration 0014): phần lịch hẹn nằm ở bước booking bên dưới.
  step('chatbot: đơn, phân tích da, hội thoại, khách');
  const bot = botDb(botEnv.POSTGRES_URI);
  if (!bot) log('… bỏ qua: không thấy POSTGRES_URI trong .env của chatbot');
  else {
    await bot.connect();
    const photos = await inTransaction(bot, async (db) => {
      log(
        `  order_items: ${await count(db, `DELETE FROM order_items WHERE order_id IN (SELECT order_id FROM orders WHERE customer_id = ANY($1))`, [codes])}`,
      );
      log(`  orders: ${await count(db, `DELETE FROM orders WHERE customer_id = ANY($1)`, [codes])}`);
      const skin = (
        await db.query(`DELETE FROM skin_analyses WHERE customer_id = ANY($1) RETURNING photos, photo_path`, [codes])
      ).rows;
      log(`  skin_analyses: ${skin.length}`);
      log(`  chat_threads: ${await count(db, `DELETE FROM chat_threads WHERE owner = ANY($1)`, [codes])}`);
      if (await tableExists(db, 'email_verifications')) {
        const column = (
          await db.query(
            `SELECT column_name FROM information_schema.columns WHERE table_name = 'email_verifications' AND column_name IN ('customer_id', 'owner') LIMIT 1`,
          )
        ).rows[0]?.column_name;
        if (column)
          log(
            `  email_verifications: ${await count(db, `DELETE FROM email_verifications WHERE ${column} = ANY($1)`, [codes])}`,
          );
      }
      log(`  customers: ${await count(db, `DELETE FROM customers WHERE customer_id = ANY($1)`, [codes])}`);
      return skin.filter((row) => row.photos || row.photo_path).length;
    });
    if (photos)
      log(`  ⚠ ${photos} phân tích da có ảnh trên R2 (chatbot/skin-photos/): xoá ảnh theo mã phân tích bằng tay`);
    await bot.end();
  }

  // Trạng thái hội thoại của LangGraph: thread_id = "<mã khách>:<mã hội thoại>".
  const graphDb = botDb(botEnv.LANGGRAPH_PG_URI);
  if (graphDb) {
    await graphDb.connect();
    await inTransaction(graphDb, async (db) => {
      const patterns = codes.map((code) => `${code}:%`);
      for (const table of ['checkpoint_writes', 'checkpoint_blobs', 'checkpoints']) {
        if (await tableExists(db, table)) {
          log(
            `  langgraph.${table}: ${await count(db, `DELETE FROM ${table} WHERE thread_id LIKE ANY($1)`, [patterns])}`,
          );
        }
      }
    });
    await graphDb.end();
  }

  // Trí nhớ dài hạn (Neo4j) qua đúng hàm "quyền được quên" của chatbot, chạy trong container api.
  if (APPLY) {
    const script = [
      'import json, sys',
      'from chatbot.memory.writer import forget_customer',
      'print(sum(forget_customer(c) for c in json.loads(sys.argv[1])))',
    ].join('\n');
    // Mã khách chỉ gồm chữ và số (KH0468) nên bọc nháy đơn là đủ cho shell bên máy chủ.
    const quote = (value) => `'${value.replace(/'/g, `'\''`)}'`;
    const result = SSH_HOST
      ? spawnSync(
          'ssh',
          [SSH_HOST, `docker exec cosmetics-chatbot-api python -c ${quote(script)} ${quote(JSON.stringify(codes))}`],
          { encoding: 'utf8' },
        )
      : spawnSync('docker', ['exec', 'cosmetics-chatbot-api', 'python', '-c', script, JSON.stringify(codes)], {
          encoding: 'utf8',
        });
    log(
      result.status === 0
        ? `  trí nhớ Neo4j: đã quên ${result.stdout.trim()} mục`
        : '  ⚠ không gọi được forget_customer (container cosmetics-chatbot-api chưa chạy?)',
    );
  } else {
    log('  trí nhớ Neo4j: sẽ gọi forget_customer cho từng khách');
  }

  // ---------- booking: lịch hẹn tư vấn và outbox thư lịch hẹn ----------
  step('booking: lịch hẹn, outbox thư lịch hẹn');
  if (!env.BOOKING_DB_NAME) log('… bỏ qua: không thấy BOOKING_DB_* trong .env');
  else {
    const booking = shopDb('BOOKING');
    await booking.connect();
    await inTransaction(booking, async (db) => {
      if (!(await tableExists(db, 'appointments'))) {
        log('  … chưa có bảng appointments (dịch vụ booking chưa chạy lần nào)');
        return;
      }
      const appointmentCodes = (
        await db.query(`SELECT code FROM appointments WHERE customer_code = ANY($1)`, [codes])
      ).rows.map((row) => row.code);
      const withCalendar = (
        await db.query(
          `SELECT count(*)::int AS n FROM appointments WHERE customer_code = ANY($1) AND google_event_id IS NOT NULL`,
          [codes],
        )
      ).rows[0].n;
      // Dòng outbox chưa phát (pending) của khách thử bị xoá luôn: không gửi thư cho tài khoản thử.
      if (await tableExists(db, 'notification_outbox')) {
        log(
          `  notification_outbox: ${await count(db, `DELETE FROM notification_outbox WHERE appointment_code = ANY($1)`, [appointmentCodes])}`,
        );
      }
      log(
        `  appointments: ${await count(db, `DELETE FROM appointments WHERE customer_code = ANY($1)`, [codes])}` +
          (withCalendar
            ? ` (${withCalendar} lịch đã lên Google Calendar: xoá sự kiện trên lịch bằng tay nếu cần)`
            : ''),
      );
    });
    await booking.end();
  }

  // ---------- catalog: trả hàng, xoá đánh giá ----------
  step('catalog: trả hàng của đơn thử, xoá đánh giá');
  const catalog = shopDb('CATALOG');
  await catalog.connect();
  await inTransaction(catalog, async (db) => {
    // Đang giữ → trả như huỷ đơn. Đã giao (COMMITTED) → cộng lại tồn và trừ số đã bán: hàng thử không rời kho thật.
    const reserved = (
      await db.query(
        `DELETE FROM stock_reservations WHERE order_code = ANY($1) OR customer_code = ANY($2)
         RETURNING product_id, variant_id, quantity, status`,
        [orderCodes, codes],
      )
    ).rows;
    const totals = new Map();
    for (const row of reserved) {
      const key = String(row.product_id);
      const item = totals.get(key) ?? { held: 0, sold: 0 };
      if (row.status === 'RESERVED') item.held += row.quantity;
      if (row.status === 'COMMITTED') item.sold += row.quantity;
      totals.set(key, item);
    }
    // Tồn kho thật nằm ở biến thể: cộng lại đúng biến thể đã giữ (bản ghi cũ chưa có biến thể: biến thể mặc định).
    for (const row of reserved.filter((item) => item.status === 'RESERVED' || item.status === 'COMMITTED')) {
      await db.query(
        `UPDATE product_variants SET stock_quantity = stock_quantity + $1, updated_at = now()
          WHERE id = COALESCE($2::bigint, (SELECT min(id) FROM product_variants WHERE product_id = $3))`,
        [row.quantity, row.variant_id, row.product_id],
      );
    }
    for (const [productId, { held, sold }] of [...totals].sort((a, b) => (BigInt(a[0]) < BigInt(b[0]) ? -1 : 1))) {
      await db.query(
        `UPDATE products
            SET stock_quantity = stock_quantity + $1 + $2,
                reserved_quantity = GREATEST(reserved_quantity - $1, 0),
                sold_count = GREATEST(sold_count - $2, 0),
                updated_at = now()
          WHERE id = $3`,
        [held, sold, productId],
      );
    }
    const byStatus = reserved.reduce((acc, row) => ({ ...acc, [row.status]: (acc[row.status] ?? 0) + 1 }), {});
    log(`  stock_reservations: ${reserved.length} ${JSON.stringify(byStatus)}, ${totals.size} sản phẩm được trả hàng`);

    const reviewed = (await db.query(`DELETE FROM reviews WHERE customer_code = ANY($1) RETURNING product_id`, [codes]))
      .rows;
    const productIds = [...new Set(reviewed.map((row) => String(row.product_id)))];
    // Tính lại điểm giống review.service (round(avg, 1), count).
    for (const productId of productIds) {
      await db.query(
        `UPDATE products p
            SET rating_avg = totals.average, review_count = totals.count, updated_at = now()
           FROM (SELECT coalesce(round(avg(rating), 1), 0) AS average, count(*)::int AS count FROM reviews WHERE product_id = $1) AS totals
          WHERE p.id = $1`,
        [productId],
      );
    }
    log(`  reviews: ${reviewed.length} (${productIds.length} sản phẩm tính lại điểm)`);
  });
  await catalog.end();

  // ---------- order ----------
  step('order: đơn, giỏ hàng, voucher đã lưu, giao dịch chuyển khoản');
  await inTransaction(orders, async (db) => {
    const voucherIds = (
      await db.query(
        `SELECT DISTINCT voucher_id FROM voucher_redemptions WHERE customer_code = ANY($1) OR order_id IN (SELECT id FROM orders WHERE customer_code = ANY($1))`,
        [codes],
      )
    ).rows.map((row) => row.voucher_id);
    // bank_transfers trỏ tới payments với ON DELETE SET NULL: xoá trước để không thành giao dịch mồ côi.
    log(
      `  bank_transfers: ${await count(db, `DELETE FROM bank_transfers WHERE payment_id IN (SELECT p.id FROM payments p JOIN orders o ON o.id = p.order_id WHERE o.customer_code = ANY($1))`, [codes])}`,
    );
    log(
      `  orders: ${await count(db, `DELETE FROM orders WHERE customer_code = ANY($1)`, [codes])} (kèm dòng hàng, thanh toán, saga, lịch sử, voucher đã dùng)`,
    );
    log(`  carts: ${await count(db, `DELETE FROM carts WHERE customer_code = ANY($1)`, [codes])}`);
    log(
      `  customer_vouchers: ${await count(db, `DELETE FROM customer_vouchers WHERE customer_code = ANY($1)`, [codes])}`,
    );
    // Số lượt dùng = số lượt dùng còn hiệu lực (chưa trả lại), giống lúc voucher được dùng / trả.
    for (const voucherId of voucherIds) {
      await db.query(
        `UPDATE vouchers SET used_count = (SELECT count(*) FROM voucher_redemptions WHERE voucher_id = $1 AND released_at IS NULL), updated_at = now() WHERE id = $1`,
        [voucherId],
      );
    }
    log(`  vouchers: ${voucherIds.length} voucher tính lại số lượt dùng`);
  });
  await orders.end();

  // ---------- R2: hoá đơn PDF ----------
  step(`R2: ${invoiceIds.length} hoá đơn PDF`);
  if (invoiceIds.length && APPLY) {
    const s3 = new S3Client({
      region: 'auto',
      endpoint: `https://${env.R2_ACCOUNT_ID}.r2.cloudflarestorage.com`,
      credentials: { accessKeyId: env.R2_ACCESS_KEY_ID, secretAccessKey: env.R2_SECRET_ACCESS_KEY },
    });
    const prefix = (env.R2_PREFIX || 'shop').replace(/^\/+|\/+$/g, '');
    let deleted = 0;
    for (const publicId of invoiceIds) {
      await s3.send(new DeleteObjectCommand({ Bucket: env.R2_BUCKET, Key: `${prefix}/${publicId}` }));
      deleted += 1;
    }
    log(`  đã xoá ${deleted} tệp`);
  }

  // ---------- Keycloak ----------
  step('Keycloak: tài khoản đăng nhập');
  const withKeycloak = candidates.filter((user) => user.keycloak_user_id);
  if (APPLY && withKeycloak.length) {
    const realm = env.KEYCLOAK_REALM || 'smart-cosmetics';
    const token = async () => {
      const response = await fetch(`${env.KEYCLOAK_HOST}/realms/master/protocol/openid-connect/token`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          grant_type: 'password',
          client_id: 'admin-cli',
          username: env.KEYCLOAK_ADMIN,
          password: env.KEYCLOAK_ADMIN_PASSWORD,
        }),
      });
      if (!response.ok) throw new Error(`Không lấy được token admin Keycloak (HTTP ${response.status})`);
      return (await response.json()).access_token;
    };
    let access = await token();
    let deleted = 0;
    let missing = 0;
    for (const [index, user] of withKeycloak.entries()) {
      if (index > 0 && index % 50 === 0) access = await token(); // token admin hết hạn sau 60 giây
      const response = await fetch(`${env.KEYCLOAK_HOST}/admin/realms/${realm}/users/${user.keycloak_user_id}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${access}` },
      });
      if (response.status === 404) missing += 1;
      else if (!response.ok) throw new Error(`Keycloak từ chối xoá ${user.customer_code}: HTTP ${response.status}`);
      else deleted += 1;
    }
    log(`  đã xoá ${deleted}, không còn trên Keycloak ${missing}`);
  } else {
    log(`  ${withKeycloak.length} tài khoản`);
  }

  // ---------- user-access (sau cùng) ----------
  step('user-access: người dùng (kèm địa chỉ, sản phẩm yêu thích, role)');
  await inTransaction(users, async (db) => {
    log(`  users: ${await count(db, `DELETE FROM users WHERE id = ANY($1)`, [candidates.map((user) => user.id)])}`);
  });
  await users.end();

  log(
    APPLY
      ? '\n✓ Đã dọn xong. Điểm đánh giá và tồn kho bên chatbot cập nhật khi chạy: npx nx run ai-bridge:resync-products'
      : '\nChạy thử xong (đã ROLLBACK mọi thay đổi). Xoá thật: node tools/dev/cleanup-test-data.mjs --apply',
  );
};

main().catch((error) => {
  console.error(`✗ ${error.message}`);
  process.exit(1);
});
