/**
 * Đặt lại tồn kho các phân loại đang bán cho giống một cửa hàng đang hoạt động. Dữ liệu nguồn (products.xlsx) có gần một
 * nửa số phân loại tồn 0, nên trang Sản phẩm báo hàng nghìn phân loại hết hàng và chatbot bỏ qua cả trăm sản phẩm "hết
 * hàng". Chia theo hàm băm cố định của id phân loại (chạy lại cho cùng kết quả):
 *   - khoảng 4% hết hàng (0);
 *   - khoảng 8% sắp hết (1 … ngưỡng "sắp hết" ở Cài đặt, `inventory_low_stock_threshold`);
 *   - còn lại đủ hàng: phân loại đang có hơn ngưỡng thì GIỮ NGUYÊN số tồn; đang hết / sắp hết thì nhập thêm thành từ
 *     ngưỡng + 10 tới khoảng 150, sản phẩm bán chạy (sold_count cao) được nhiều hàng hơn.
 * Chỉ đụng phân loại đang bán (is_sellable) của sản phẩm đang kinh doanh. `stock_quantity` là số còn bán được (hàng
 * giữ cho đơn chưa giao nằm ở reserved_quantity), nên không ảnh hưởng đơn đang giữ hàng. Tồn của sản phẩm đặt lại bằng
 * tổng các phân loại; giá sản phẩm tính lại theo phân loại làm nguồn giá (như variants-sellable.js --prices-only).
 *
 * Chạy MỘT lần (ghi dấu `stock-restock:v1` vào data_backfills): chạy lại không đè tồn kho đã bán / quản trị đã sửa sau
 * đó. `--force` chạy lại. Mặc định chỉ in kế hoạch; `--apply` mới ghi (một transaction).
 *
 *   node tools/seed/stock-restock.js [--apply] [--force]
 * Trên máy chủ: bash tools/deploy/demo-data.sh restock [--apply] (tự chạy resync-products của ai-bridge sau khi ghi).
 * Local: ghi xong chạy `npx nx run ai-bridge:resync-products` để chatbot nhận trạng thái còn hàng mới.
 * Kết nối: CATALOG_DB_*; thiếu thì đọc .env ở gốc repo.
 */
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { RESYNC_PRICES_SQL } = require('./variants-sellable');

const ROOT = path.resolve(__dirname, '..', '..');
const BACKFILL_NAME = 'stock-restock:v1';
const OUT_SHARE = 0.04;
const LOW_SHARE = 0.08;
const MAX_STOCK = 150;

// ---------- hàm thuần ----------

/** Số trong [0, 1) cố định theo khoá. */
const unit = (key) => parseInt(crypto.createHash('md5').update(key).digest('hex').slice(0, 8), 16) / 0x100000000;

/**
 * Tồn kho mới của một phân loại.
 * @param popularity 0…1: thứ hạng số đã bán của sản phẩm (1 = bán chạy nhất)
 * @param current tồn hiện tại: đang đủ hàng (> ngưỡng) và rơi vào nhóm đủ hàng thì giữ nguyên
 */
const targetStock = (variantId, popularity, lowThreshold, current = 0) => {
  const low = Math.max(1, lowThreshold);
  const bucket = unit(`bucket:${variantId}`);
  if (bucket < OUT_SHARE) return 0;
  if (bucket < OUT_SHARE + LOW_SHARE) return 1 + Math.floor(unit(`low:${variantId}`) * low);
  if (current > low) return current;
  const floor = low + 10;
  const ceiling = Math.max(floor + 20, Math.round(floor + (MAX_STOCK - floor) * (0.35 + 0.65 * popularity)));
  return floor + Math.floor(unit(`stock:${variantId}`) * (ceiling - floor + 1));
};

/** Phân hạng 0…1 theo số đã bán (sản phẩm cùng số bán cùng hạng). */
const popularityRanks = (products) => {
  const sorted = [...new Set(products.map((product) => Number(product.sold_count)))].sort((a, b) => a - b);
  const index = new Map(
    sorted.map((value, position) => [value, sorted.length > 1 ? position / (sorted.length - 1) : 1]),
  );
  return new Map(products.map((product) => [String(product.id), index.get(Number(product.sold_count))]));
};

const summarize = (stocks, lowThreshold) => ({
  total: stocks.length,
  out: stocks.filter((value) => value === 0).length,
  low: stocks.filter((value) => value > 0 && value <= lowThreshold).length,
  ok: stocks.filter((value) => value > lowThreshold).length,
});

// ---------- chương trình chính ----------

const main = async () => {
  const apply = process.argv.includes('--apply');
  const force = process.argv.includes('--force');
  if (!process.env.CATALOG_DB_PASSWORD && fs.existsSync(path.join(ROOT, '.env'))) {
    process.loadEnvFile(path.join(ROOT, '.env'));
  }
  const { Client } = require('pg');
  const db = new Client({
    host: process.env.CATALOG_DB_HOST || 'localhost',
    port: Number(process.env.CATALOG_DB_PORT) || 5432,
    user: process.env.CATALOG_DB_USERNAME,
    password: process.env.CATALOG_DB_PASSWORD,
    database: process.env.CATALOG_DB_NAME,
  });
  await db.connect();
  try {
    await db.query(
      `CREATE TABLE IF NOT EXISTS data_backfills (name varchar(120) PRIMARY KEY, ran_at timestamptz NOT NULL DEFAULT now(),
         details jsonb)`,
    );
    const done = (await db.query(`SELECT ran_at FROM data_backfills WHERE name = $1`, [BACKFILL_NAME])).rows[0];
    if (done && !force) {
      console.log(`Đã chạy lúc ${done.ran_at.toISOString()}: không làm gì (thêm --force để chạy lại).`);
      return;
    }
    const lowThreshold = Number(
      (await db.query(`SELECT inventory_low_stock_threshold AS v FROM shop_settings ORDER BY id LIMIT 1`)).rows[0]?.v ??
        10,
    );
    const products = (await db.query(`SELECT id, sold_count FROM products WHERE is_active`)).rows;
    const ranks = popularityRanks(products);
    const variants = (
      await db.query(
        `SELECT v.id, v.product_id, v.stock_quantity FROM product_variants v JOIN products p ON p.id = v.product_id
          WHERE p.is_active AND v.is_sellable ORDER BY v.id`,
      )
    ).rows;
    const plan = variants.map((variant) => ({
      id: String(variant.id),
      before: Number(variant.stock_quantity),
      after: targetStock(
        String(variant.id),
        ranks.get(String(variant.product_id)) ?? 0,
        lowThreshold,
        Number(variant.stock_quantity),
      ),
    }));
    const changed = plan.filter((row) => row.before !== row.after);
    const show = (label, counts) =>
      console.log(
        `${label}: ${counts.total} phân loại · hết ${counts.out} · sắp hết (≤ ${lowThreshold}) ${counts.low} · đủ hàng ${counts.ok}`,
      );
    show(
      'Trước',
      summarize(
        plan.map((row) => row.before),
        lowThreshold,
      ),
    );
    show(
      'Sau  ',
      summarize(
        plan.map((row) => row.after),
        lowThreshold,
      ),
    );
    console.log(`Đổi tồn kho ${changed.length} phân loại.`);
    if (!apply) {
      console.log('Chạy thử, chưa ghi. Thêm --apply để ghi.');
      return;
    }

    await db.query('BEGIN');
    try {
      const ids = changed.map((row) => row.id);
      const stocks = changed.map((row) => row.after);
      await db.query(
        `UPDATE product_variants v SET stock_quantity = c.stock, updated_at = now()
           FROM unnest($1::bigint[], $2::int[]) AS c(id, stock) WHERE v.id = c.id`,
        [ids, stocks],
      );
      const products = await db.query(
        `UPDATE products p SET stock_quantity = s.total, updated_at = now()
           FROM (SELECT product_id, sum(stock_quantity)::int AS total FROM product_variants GROUP BY product_id) s
          WHERE s.product_id = p.id AND p.stock_quantity <> s.total`,
      );
      const prices = await db.query(RESYNC_PRICES_SQL);
      await db.query(
        `INSERT INTO data_backfills (name, details) VALUES ($1, $2)
           ON CONFLICT (name) DO UPDATE SET ran_at = now(), details = EXCLUDED.details`,
        [BACKFILL_NAME, JSON.stringify({ variants: changed.length, lowThreshold })],
      );
      await db.query('COMMIT');
      console.log(
        `Đã ghi: ${changed.length} phân loại, ${products.rowCount} sản phẩm (tổng tồn), ${prices.rowCount ?? 0} giá sản phẩm.`,
      );
      console.log('Tiếp theo: resync-products của ai-bridge để chatbot nhận trạng thái còn hàng mới.');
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

module.exports = { targetStock, popularityRanks, summarize, unit };
