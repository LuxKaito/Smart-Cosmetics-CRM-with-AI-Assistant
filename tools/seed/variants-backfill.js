/**
 * Điền dữ liệu cũ sau khi chuyển sang bán theo biến thể (kế hoạch "Biến thể sản phẩm đúng nghiệp vụ", Task 1–2).
 *
 * Chạy:  npx nx run catalog:seed-variants-backfill [-- --dry-run]
 * hoặc:  node tools/seed/variants-backfill.js [--dry-run]
 *
 * Cần chạy SAU khi catalog và order bản mới đã khởi động (TypeORM synchronize tạo các cột variant_id). Trước khi chạy,
 * mọi đường đọc đã tự coi dòng chưa có biến thể là biến thể mặc định, nên thứ tự "khởi động lại rồi mới backfill" an toàn.
 *
 * Biến thể mặc định = biến thể đầu tiên theo id của sản phẩm. Các bước (mỗi database một transaction):
 *  catalog_db
 *   1. flash_sale_items.variant_id trống -> biến thể mặc định.
 *   2. stock_reservations.variant_id trống -> biến thể mặc định (trả hàng của đơn cũ cộng vào đúng biến thể này).
 *   3. Sản phẩm có tồn kho khác tổng biến thể: `products.stock_quantity` là số ĐANG ĐÚNG (giữ hàng, trả hàng, chốt đơn
 *      trước đây chỉ đổi số này; tồn kho biến thể là số lúc nạp). Đưa tổng biến thể về đúng số đó: thiếu thì trừ vào biến
 *      thể mặc định trước rồi các biến thể sau theo id (không dưới 0), thừa thì cộng vào biến thể mặc định. Không làm
 *      ngược lại (đặt tồn kho sản phẩm = tổng biến thể) vì sẽ bán lại phần đang giữ cho đơn chưa giao.
 *  order_db
 *   4. cart_items.variant_id trống -> biến thể mặc định (kèm tên biến thể). Giỏ đã có dòng của đúng biến thể đó thì gộp
 *      số lượng vào dòng đó rồi bỏ dòng cũ, để chỉ mục duy nhất (cart_id, product_code, variant_id) không có hai dòng
 *      cùng nghĩa.
 *   Dòng đơn cũ (order_items) giữ variant_id / variant_title = null: đơn cũ không biết khách đã mua biến thể nào.
 *
 * Chạy lại được: mỗi bước chỉ đụng dòng còn trống hoặc còn lệch, lần sau không còn gì để đổi.
 * `--dry-run`: chạy y như thật trong transaction rồi ROLLBACK, in đúng số dòng sẽ đổi.
 */
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..', '..');

// ---------- hàm thuần ----------

/**
 * Đưa tổng tồn kho các biến thể (theo id tăng dần) về `target`. Thiếu: trừ biến thể đầu (mặc định) trước, hết thì trừ
 * tiếp các biến thể sau, không xuống dưới 0. Thừa: cộng vào biến thể đầu. Trả tồn kho mới theo đúng thứ tự.
 */
const reconcileVariantStock = (stocks, target) => {
  const next = stocks.map((stock) => Math.max(0, Number(stock) || 0));
  if (next.length === 0) return next;
  const goal = Math.max(0, Number(target) || 0);
  let excess = next.reduce((sum, stock) => sum + stock, 0) - goal;
  if (excess < 0) {
    next[0] += -excess;
    return next;
  }
  for (let index = 0; index < next.length && excess > 0; index += 1) {
    const taken = Math.min(next[index], excess);
    next[index] -= taken;
    excess -= taken;
  }
  return next;
};

// ---------- các bước ----------

const DEFAULT_VARIANT_SQL = `(SELECT min(v.id) FROM product_variants v WHERE v.product_id = t.product_id)`;

const backfillCatalog = async (client, log) => {
  const flash = await client.query(
    `UPDATE flash_sale_items t SET variant_id = ${DEFAULT_VARIANT_SQL}, updated_at = now()
      WHERE t.variant_id IS NULL AND EXISTS (SELECT 1 FROM product_variants v WHERE v.product_id = t.product_id)
      RETURNING t.id`,
  );
  log(`  flash_sale_items: ${flash.rowCount} dòng gắn biến thể mặc định`);

  const reservations = await client.query(
    `UPDATE stock_reservations t SET variant_id = ${DEFAULT_VARIANT_SQL}, updated_at = now()
      WHERE t.variant_id IS NULL AND EXISTS (SELECT 1 FROM product_variants v WHERE v.product_id = t.product_id)
      RETURNING t.status`,
  );
  const byStatus = reservations.rows.reduce((acc, row) => ({ ...acc, [row.status]: (acc[row.status] ?? 0) + 1 }), {});
  log(`  stock_reservations: ${reservations.rowCount} dòng gắn biến thể mặc định ${JSON.stringify(byStatus)}`);

  // Khoá sản phẩm lệch theo thứ tự id rồi mới tới biến thể (cùng thứ tự khoá với lúc giữ hàng).
  const drifted = (
    await client.query(
      `SELECT p.id, p.code, p.stock_quantity, p.reserved_quantity
         FROM products p
        WHERE EXISTS (SELECT 1 FROM product_variants v WHERE v.product_id = p.id)
          AND p.stock_quantity <> (SELECT sum(v.stock_quantity) FROM product_variants v WHERE v.product_id = p.id)
        ORDER BY p.id
        FOR UPDATE`,
    )
  ).rows;
  let variantRows = 0;
  for (const product of drifted) {
    const variants = (
      await client.query(
        `SELECT id, title, stock_quantity FROM product_variants WHERE product_id = $1 ORDER BY id FOR UPDATE`,
        [product.id],
      )
    ).rows;
    const before = variants.map((variant) => Number(variant.stock_quantity));
    const after = reconcileVariantStock(before, product.stock_quantity);
    const changes = variants
      .map((variant, index) => ({ variant, from: before[index], to: after[index] }))
      .filter((change) => change.from !== change.to);
    for (const change of changes) {
      await client.query(`UPDATE product_variants SET stock_quantity = $1, updated_at = now() WHERE id = $2`, [
        change.to,
        change.variant.id,
      ]);
    }
    variantRows += changes.length;
    const sumBefore = before.reduce((sum, stock) => sum + stock, 0);
    log(
      `  ${product.code}: tồn kho sản phẩm ${product.stock_quantity} (đang giữ ${product.reserved_quantity}), tổng biến ` +
        `thể ${sumBefore} -> ${after.reduce((sum, stock) => sum + stock, 0)}; ` +
        changes
          .map((change) => `${change.variant.title} (${change.variant.id}) ${change.from}->${change.to}`)
          .join(', '),
    );
  }
  log(`  sản phẩm lệch tồn kho: ${drifted.length}, ${variantRows} dòng biến thể đổi`);

  // Biến thể mặc định và tên của từng sản phẩm, cho bước giỏ hàng bên order_db.
  const defaults = (
    await client.query(
      `SELECT DISTINCT ON (p.code) p.code, v.id, v.title
         FROM products p JOIN product_variants v ON v.product_id = p.id
        ORDER BY p.code, v.id`,
    )
  ).rows;
  return {
    counts: {
      flashItems: flash.rowCount,
      reservations: reservations.rowCount,
      driftedProducts: drifted.length,
      variantRows,
    },
    defaults: new Map(defaults.map((row) => [row.code, { id: String(row.id), title: row.title }])),
  };
};

const backfillOrder = async (client, defaults, log) => {
  const rows = (
    await client.query(
      `SELECT id, cart_id, product_code, quantity FROM cart_items WHERE variant_id IS NULL ORDER BY cart_id, id FOR UPDATE`,
    )
  ).rows;
  let filled = 0;
  let merged = 0;
  let unknown = 0;
  for (const row of rows) {
    const variant = defaults.get(row.product_code);
    if (!variant) {
      unknown += 1;
      continue;
    }
    const twin = (
      await client.query(
        `SELECT id FROM cart_items WHERE cart_id = $1 AND product_code = $2 AND variant_id = $3 FOR UPDATE`,
        [row.cart_id, row.product_code, variant.id],
      )
    ).rows[0];
    if (twin) {
      await client.query(`UPDATE cart_items SET quantity = quantity + $1, updated_at = now() WHERE id = $2`, [
        row.quantity,
        twin.id,
      ]);
      await client.query(`DELETE FROM cart_items WHERE id = $1`, [row.id]);
      merged += 1;
    } else {
      await client.query(
        `UPDATE cart_items SET variant_id = $1, variant_title_snapshot = COALESCE(variant_title_snapshot, $2),
                updated_at = now()
          WHERE id = $3`,
        [variant.id, variant.title, row.id],
      );
      filled += 1;
    }
  }
  log(
    `  cart_items: ${filled} dòng gắn biến thể mặc định, ${merged} dòng gộp vào dòng cùng biến thể, ` +
      `${unknown} dòng của sản phẩm không còn trong catalog (giữ nguyên)`,
  );
  return { cartFilled: filled, cartMerged: merged, cartUnknown: unknown };
};

const connect = async (prefix) => {
  const { Client } = require('pg');
  const client = new Client({
    host: process.env[`${prefix}_DB_HOST`] || 'localhost',
    port: Number(process.env[`${prefix}_DB_PORT`]) || 5432,
    user: process.env[`${prefix}_DB_USERNAME`],
    password: process.env[`${prefix}_DB_PASSWORD`],
    database: process.env[`${prefix}_DB_NAME`],
  });
  await client.connect();
  return client;
};

/** Chạy `work` trong transaction; `dryRun` thì luôn ROLLBACK. */
const inTransaction = async (client, dryRun, work) => {
  await client.query('BEGIN');
  try {
    const result = await work(client);
    await client.query(dryRun ? 'ROLLBACK' : 'COMMIT');
    return result;
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw error;
  }
};

const main = async () => {
  const dryRun = process.argv.includes('--dry-run');
  if (!process.env.CATALOG_DB_PASSWORD && fs.existsSync(path.join(ROOT, '.env'))) {
    process.loadEnvFile(path.join(ROOT, '.env'));
  }
  const log = (line) => console.log(line);
  log(dryRun ? 'Chạy thử (--dry-run): không ghi gì.' : 'Điền biến thể cho dữ liệu cũ.');

  const catalog = await connect('CATALOG');
  const order = await connect('ORDER');
  try {
    log('catalog_db');
    const { counts, defaults } = await inTransaction(catalog, dryRun, (client) => backfillCatalog(client, log));
    log('order_db');
    const cart = await inTransaction(order, dryRun, (client) => backfillOrder(client, defaults, log));
    log(`${dryRun ? 'Sẽ đổi' : 'Đã đổi'}: ${JSON.stringify({ ...counts, ...cart })}`);
  } finally {
    await catalog.end();
    await order.end();
  }
};

if (require.main === module) {
  main().catch((error) => {
    console.error(error);
    process.exitCode = 1;
  });
}

module.exports = { reconcileVariantStock };
