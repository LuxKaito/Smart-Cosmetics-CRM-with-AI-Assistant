/**
 * Tính lại giá cấp sản phẩm theo biến thể làm nguồn giá: bán được VÀ còn hàng đầu tiên theo id; hết hàng cả thì bán
 * được đầu tiên; không có biến thể bán được thì id nhỏ nhất (PRICE_SOURCE_ORDER_SQL / priceSourceOf của catalog, cũng là
 * `default_variant_id` trang chi tiết chọn sẵn). Giá lọc, sắp xếp, % giảm của thẻ sản phẩm đọc cột này.
 *
 * Chạy:  node tools/seed/variant-prices.js [--dry-run]
 * Dùng sau khi tồn kho biến thể đổi ngoài catalog, vd. dọn dữ liệu thử trả hàng về kho (tools/dev/cleanup-test-data.mjs,
 * tools/deploy/cleanup-prod.sh chạy trong container bff): biến thể hết hàng có hàng lại thì nguồn giá có thể đổi. Chạy lại
 * bao nhiêu lần cũng được (chỉ ghi sản phẩm lệch giá). catalog:seed cũng gọi `resyncPrices` sau khi nạp biến thể.
 *
 * Chỉ cần thư viện `pg` (chạy được trong container bff). Script ghi thẳng database, không phát sự kiện sản phẩm: chạy xong
 * thì `npx nx run ai-bridge:resync-products`.
 */
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..', '..');

/**
 * Thứ tự chọn biến thể làm nguồn giá: bản sao của PRICE_SOURCE_ORDER_SQL
 * (apps/catalog/src/app/modules/product/utils/price-source.sql.ts). Script chạy riêng (cả trong container) nên không
 * import được file TypeScript đó: sửa quy tắc ở đó thì sửa cả ở đây (test so hai chuỗi).
 */
const PRICE_SOURCE_ORDER_SQL = `(is_sellable AND coalesce(sale_price, 0) > 0) DESC, (stock_quantity > 0) DESC, id`;

/** Cùng quy tắc với SYNC_PRODUCT_FROM_VARIANTS_SQL / SYNC_PRODUCT_PRICES_SQL của catalog, cho mọi sản phẩm có giá lệch. */
const RESYNC_PRICES_SQL = `WITH d AS (
    SELECT DISTINCT ON (product_id) product_id, sale_price, original_price
      FROM product_variants
     ORDER BY product_id, ${PRICE_SOURCE_ORDER_SQL}
  ), target AS (
    SELECT p.id, p.code, p.sale_price AS old_sale, p.original_price AS old_original,
           coalesce(d.sale_price, p.sale_price) AS new_sale,
           CASE WHEN d.original_price > coalesce(d.sale_price, p.sale_price) THEN d.original_price END AS new_original
      FROM products p JOIN d ON d.product_id = p.id
  ), changed AS (
    -- So giá hiệu lực: giá gốc không cao hơn giá bán (0, bằng giá bán, null) đều là "không giảm giá", không ghi lại.
    SELECT t.* FROM target t
     WHERE t.old_sale IS DISTINCT FROM t.new_sale
        OR (CASE WHEN t.old_original > t.old_sale THEN t.old_original END) IS DISTINCT FROM t.new_original
  )
  UPDATE products p
     SET sale_price = c.new_sale, original_price = c.new_original, updated_at = now()
    FROM changed c
   WHERE p.id = c.id
  RETURNING c.code, c.old_sale, c.old_original, c.new_sale, c.new_original`;

/** Ghi giá mới cho các sản phẩm lệch; in từng sản phẩm đổi và số sản phẩm lệch tồn kho (không sửa). */
const resyncPrices = async (client, log = console.log) => {
  const result = await client.query(RESYNC_PRICES_SQL);
  const rows = [...result.rows].sort((a, b) => a.code.localeCompare(b.code));
  for (const row of rows) {
    log(`     ${row.code}: ${row.old_sale}/${row.old_original ?? '-'} -> ${row.new_sale}/${row.new_original ?? '-'}`);
  }
  const drift = (
    await client.query(
      `SELECT count(*)::int AS n FROM products p
        WHERE EXISTS (SELECT 1 FROM product_variants v WHERE v.product_id = p.id)
          AND p.stock_quantity <> (SELECT sum(v.stock_quantity) FROM product_variants v WHERE v.product_id = p.id)`,
    )
  ).rows[0].n;
  log(`Giá sản phẩm theo biến thể làm nguồn giá: ${rows.length} sản phẩm đổi; lệch tồn kho (không sửa): ${drift}`);
  return { pricedProducts: rows.length, stockDrift: drift };
};

const main = async () => {
  const { Client } = require('pg');
  const dryRun = process.argv.includes('--dry-run');
  if (!process.env.CATALOG_DB_PASSWORD && fs.existsSync(path.join(ROOT, '.env'))) {
    process.loadEnvFile(path.join(ROOT, '.env'));
  }
  const client = new Client({
    host: process.env.CATALOG_DB_HOST || 'localhost',
    port: Number(process.env.CATALOG_DB_PORT) || 5432,
    user: process.env.CATALOG_DB_USERNAME,
    password: process.env.CATALOG_DB_PASSWORD,
    database: process.env.CATALOG_DB_NAME,
  });
  await client.connect();
  try {
    await client.query('BEGIN');
    try {
      const counts = await resyncPrices(client);
      await client.query(dryRun ? 'ROLLBACK' : 'COMMIT');
      console.log(`${dryRun ? 'Chạy thử, sẽ đổi' : 'Đã đổi'}: ${JSON.stringify(counts)}`);
      if (!dryRun && counts.pricedProducts > 0) console.log('Tiếp theo: npx nx run ai-bridge:resync-products');
    } catch (error) {
      await client.query('ROLLBACK').catch(() => undefined);
      throw error;
    }
  } finally {
    await client.end();
  }
};

if (require.main === module) {
  main().catch((error) => {
    console.error(`LỖI: ${error.message}`);
    process.exitCode = 1;
  });
}

module.exports = { PRICE_SOURCE_ORDER_SQL, RESYNC_PRICES_SQL, resyncPrices };
