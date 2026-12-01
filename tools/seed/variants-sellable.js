/**
 * Dọn dữ liệu biến thể sau khi biến thể là đơn vị bán (vòng 2): biến thể "không bán", biến thể trùng tên, giá sản phẩm.
 *
 * Chạy:  npx nx run catalog:seed-variants-sellable [-- --dry-run]
 * hoặc:  node tools/seed/variants-sellable.js [--dry-run]
 *
 * Chạy được trước hoặc sau khi catalog bản mới khởi động (bước 1 tự thêm cột nếu synchronize chưa thêm). Nên chạy TRƯỚC
 * khi khởi động lại catalog lần nữa: chỉ mục tên biến thể (bước 4) cần các biến thể trùng tên đã được gộp. Các bước
 * (một transaction trên catalog_db, `--dry-run` chạy y như thật rồi ROLLBACK và in đúng số dòng sẽ đổi):
 *
 *  1. Cột `product_variants.is_sellable boolean NOT NULL DEFAULT true` (như entity ProductVariant).
 *  2. Đánh dấu "không bán" (is_sellable = false) các biến thể là hàng tặng / tester / mã chưa giá: tên khớp (không phân
 *     biệt dấu, hoa thường) "không bán", "hàng tặng", "tester", "TST", "chưa giá", hoặc giá bán < 1.000đ. Chỉ chạy MỘT
 *     lần (ghi dấu vào bảng `data_backfills`): chạy lại không lật lại biến thể quản trị đã bật "Đang bán" sau đó.
 *     `--force` chạy lại bước này (VD: sau khi nạp lại dữ liệu bằng catalog:seed).
 *  3. Gộp biến thể trùng tên trong cùng sản phẩm (bỏ qua hoa thường, khoảng trắng, dấu câu: "EM15(Mã Mới)" =
 *     "EM15 (MÃ MỚI)"): giữ biến thể id nhỏ nhất (giữ SKU, giá, ảnh của nó), cộng tồn kho của biến thể kia vào, xoá biến
 *     thể kia. Nhóm có biến thể bị đơn, giỏ, giữ hàng hay flash sale tham chiếu thì bỏ qua (in ra để xử lý tay). Tổng tồn
 *     kho của sản phẩm không đổi.
 *  4. Chỉ mục duy nhất `UQ_product_variants_product_title` trên (product_id, lower(btrim(title))): synchronize của
 *     TypeORM không tạo được chỉ mục trên biểu thức, entity khai tên chỉ mục với `synchronize: false`.
 *  5. Giá cấp sản phẩm = giá của biến thể làm nguồn giá: bán được VÀ còn hàng đầu tiên theo id; hết hàng cả thì bán
 *     được đầu tiên; không có biến thể bán được thì id nhỏ nhất (PRICE_SOURCE_ORDER_SQL / priceSourceOf của catalog,
 *     cũng là `default_variant_id` trang chi tiết chọn sẵn). Giá lọc, sắp xếp, % giảm của thẻ đọc cột này. Không đổi
 *     tồn kho sản phẩm (chỉ in số sản phẩm lệch).
 *
 * `--prices-only`: chỉ bước 5 (không đụng cột, cờ "không bán", biến thể trùng, chỉ mục). Dùng sau khi tồn kho biến thể đổi
 * ngoài catalog, vd. dọn dữ liệu thử trả hàng về kho (tools/dev/cleanup-test-data.mjs, tools/deploy/cleanup-prod.sh):
 * biến thể hết hàng có hàng lại thì nguồn giá có thể đổi. Chạy lại bao nhiêu lần cũng được (chỉ ghi sản phẩm lệch giá).
 *
 * Script ghi thẳng database, không phát sự kiện sản phẩm: chạy xong thì `npx nx run ai-bridge:resync-products` để
 * chatbot nhận "còn bán" mới của các biến thể.
 */
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..', '..');
const BACKFILL_NAME = 'variants-sellable:is_sellable';
const TITLE_INDEX = 'UQ_product_variants_product_title';
const MIN_SELLABLE_PRICE = 1000;

// ---------- hàm thuần ----------

/** Chữ thường, bỏ dấu tiếng Việt (kể cả đ), gộp khoảng trắng. */
const plainText = (value) =>
  String(value ?? '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[đĐ]/g, 'd')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();

const PLACEHOLDER_TITLE = /(khong ban|hang tang|tester|\btst\b|chua gia)/;

/** Biến thể là hàng tặng / tester / mã chưa giá (không bán lẻ): theo tên hoặc giá bán < 1.000đ. */
const isPlaceholderVariant = (title, salePrice) =>
  PLACEHOLDER_TITLE.test(plainText(title)) || !(Number(salePrice) >= MIN_SELLABLE_PRICE);

/** Khoá so trùng tên khi gộp: chữ thường, chỉ giữ chữ và số (bỏ khoảng trắng, dấu câu; giữ dấu tiếng Việt). */
const duplicateKey = (title) =>
  String(title ?? '')
    .normalize('NFC')
    .toLocaleLowerCase('vi')
    .replace(/[^\p{L}\p{N}]+/gu, '');

/**
 * Các nhóm biến thể trùng tên trong cùng sản phẩm: mỗi nhóm `{ productId, keep, merge[] }`, `keep` là biến thể id nhỏ
 * nhất, `merge` là các biến thể còn lại theo id.
 */
const duplicateGroups = (variants) => {
  const groups = new Map();
  for (const variant of variants) {
    const key = `${variant.product_id}|${duplicateKey(variant.title)}`;
    groups.set(key, [...(groups.get(key) ?? []), variant]);
  }
  return [...groups.values()]
    .filter((rows) => rows.length > 1)
    .map((rows) => {
      const sorted = [...rows].sort((a, b) => (BigInt(a.id) < BigInt(b.id) ? -1 : 1));
      return { productId: String(sorted[0].product_id), keep: sorted[0], merge: sorted.slice(1) };
    });
};

// ---------- các bước ----------

const ensureColumn = async (client, log) => {
  const before = await client.query(
    `SELECT 1 FROM information_schema.columns WHERE table_name = 'product_variants' AND column_name = 'is_sellable'`,
  );
  await client.query(`ALTER TABLE product_variants ADD COLUMN IF NOT EXISTS is_sellable boolean NOT NULL DEFAULT true`);
  log(`  1. cột is_sellable: ${before.rowCount > 0 ? 'đã có' : 'thêm mới'}`);
  return before.rowCount > 0 ? 0 : 1;
};

const markPlaceholders = async (client, log, force) => {
  await client.query(
    `CREATE TABLE IF NOT EXISTS data_backfills (name varchar(120) PRIMARY KEY, ran_at timestamptz NOT NULL DEFAULT now(),
       details jsonb)`,
  );
  const done = (await client.query(`SELECT ran_at FROM data_backfills WHERE name = $1`, [BACKFILL_NAME])).rows[0];
  if (done && !force) {
    log(`  2. đánh dấu "không bán": đã chạy lúc ${new Date(done.ran_at).toISOString()}, bỏ qua`);
    return 0;
  }
  const rows = (
    await client.query(
      `SELECT v.id, p.code, v.title, v.sale_price, v.stock_quantity
         FROM product_variants v JOIN products p ON p.id = v.product_id
        WHERE v.is_sellable ORDER BY v.id`,
    )
  ).rows;
  const flagged = rows.filter((row) => isPlaceholderVariant(row.title, row.sale_price));
  if (flagged.length > 0) {
    await client.query(
      `UPDATE product_variants SET is_sellable = false, updated_at = now() WHERE id = ANY($1::bigint[])`,
      [flagged.map((row) => row.id)],
    );
  }
  for (const row of flagged) {
    log(`     ${row.code} ${row.id} "${row.title}" ${row.sale_price}đ, tồn ${row.stock_quantity}`);
  }
  await client.query(
    `INSERT INTO data_backfills (name, details) VALUES ($1, $2)
       ON CONFLICT (name) DO UPDATE SET ran_at = now(), details = EXCLUDED.details`,
    [BACKFILL_NAME, JSON.stringify({ flagged: flagged.map((row) => String(row.id)) })],
  );
  log(`  2. đánh dấu "không bán": ${flagged.length} biến thể`);
  return flagged.length;
};

/** Các id biến thể đang bị tham chiếu ở catalog_db và order_db (không gộp được những biến thể này). */
const referencedIds = async (catalog, order, ids) => {
  if (ids.length === 0) return new Set();
  const params = [ids];
  const queries = [
    [catalog, `SELECT DISTINCT variant_id AS id FROM stock_reservations WHERE variant_id = ANY($1::bigint[])`],
    [catalog, `SELECT DISTINCT variant_id AS id FROM flash_sale_items WHERE variant_id = ANY($1::bigint[])`],
    [order, `SELECT DISTINCT variant_id AS id FROM cart_items WHERE variant_id = ANY($1::bigint[])`],
    [order, `SELECT DISTINCT variant_id AS id FROM order_items WHERE variant_id = ANY($1::bigint[])`],
  ];
  const found = new Set();
  for (const [client, sql] of queries) {
    for (const row of (await client.query(sql, params)).rows) found.add(String(row.id));
  }
  return found;
};

const mergeDuplicates = async (client, order, log) => {
  const variants = (
    await client.query(
      `SELECT v.id, v.product_id, p.code, v.title, v.sku, v.sale_price, v.original_price, v.stock_quantity
         FROM product_variants v JOIN products p ON p.id = v.product_id
        ORDER BY v.product_id, v.id
        FOR UPDATE OF v`,
    )
  ).rows;
  const groups = duplicateGroups(variants);
  const strict = (
    await client.query(
      `SELECT count(*)::int AS n FROM (SELECT 1 FROM product_variants GROUP BY product_id, lower(btrim(title))
        HAVING count(*) > 1) x`,
    )
  ).rows[0].n;
  log(
    `  3. biến thể trùng tên: ${groups.length} nhóm (bỏ qua hoa thường, khoảng trắng, dấu câu); ` +
      `${strict} nhóm trùng theo lower(btrim(title)) của chỉ mục`,
  );
  const used = await referencedIds(
    client,
    order,
    groups.flatMap((group) => group.merge.map((variant) => variant.id)),
  );
  let merged = 0;
  let deleted = 0;
  for (const group of groups) {
    const blocked = group.merge.filter((variant) => used.has(String(variant.id)));
    const describe = (variant) =>
      `${variant.id} "${variant.title}" sku ${variant.sku ?? '-'} ${variant.sale_price}đ` +
      `${variant.original_price ? `/${variant.original_price}đ` : ''} tồn ${variant.stock_quantity}`;
    if (blocked.length > 0) {
      log(`     ${group.keep.code}: BỎ QUA, đang được dùng: ${blocked.map(describe).join('; ')}`);
      continue;
    }
    const added = group.merge.reduce((sum, variant) => sum + Number(variant.stock_quantity), 0);
    await client.query(
      `UPDATE product_variants SET stock_quantity = stock_quantity + $1, updated_at = now() WHERE id = $2`,
      [added, group.keep.id],
    );
    await client.query(`DELETE FROM product_variants WHERE id = ANY($1::bigint[])`, [
      group.merge.map((variant) => variant.id),
    ]);
    merged += 1;
    deleted += group.merge.length;
    log(
      `     ${group.keep.code}: giữ ${describe(group.keep)} -> tồn ${Number(group.keep.stock_quantity) + added}; ` +
        `xoá ${group.merge.map(describe).join('; ')}`,
    );
  }
  return { duplicateGroups: groups.length, mergedGroups: merged, deletedVariants: deleted };
};

const ensureTitleIndex = async (client, log) => {
  const exists = await client.query(`SELECT 1 FROM pg_indexes WHERE indexname = $1`, [TITLE_INDEX]);
  if (exists.rowCount > 0) {
    log(`  4. chỉ mục ${TITLE_INDEX}: đã có`);
    return 0;
  }
  await client.query('SAVEPOINT title_index');
  try {
    await client.query(`CREATE UNIQUE INDEX "${TITLE_INDEX}" ON product_variants (product_id, lower(btrim(title)))`);
    log(`  4. chỉ mục ${TITLE_INDEX}: tạo mới`);
    return 1;
  } catch (error) {
    await client.query('ROLLBACK TO SAVEPOINT title_index');
    log(`  4. chỉ mục ${TITLE_INDEX}: KHÔNG tạo được (${error.message}); gộp hết biến thể trùng rồi chạy lại`);
    return 0;
  }
};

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

const resyncPrices = async (client, log) => {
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
  log(
    `  5. giá sản phẩm theo biến thể bán được (còn hàng trước) đầu tiên: ${rows.length} sản phẩm; ` +
      `lệch tồn kho (không sửa): ${drift}`,
  );
  return { pricedProducts: rows.length, stockDrift: drift };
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

const main = async () => {
  const dryRun = process.argv.includes('--dry-run');
  const pricesOnly = process.argv.includes('--prices-only');
  if (!process.env.CATALOG_DB_PASSWORD && fs.existsSync(path.join(ROOT, '.env'))) {
    process.loadEnvFile(path.join(ROOT, '.env'));
  }
  const log = (line) => console.log(line);
  if (dryRun) log('Chạy thử (--dry-run): không ghi gì.');
  log(
    pricesOnly
      ? 'Tính lại giá sản phẩm theo biến thể (--prices-only).'
      : 'Dọn dữ liệu biến thể (không bán, trùng tên, giá sản phẩm).',
  );

  const catalog = await connect('CATALOG');
  const order = await connect('ORDER');
  try {
    await catalog.query('BEGIN');
    try {
      const counts = pricesOnly
        ? await resyncPrices(catalog, log)
        : {
            columnAdded: await ensureColumn(catalog, log),
            flaggedNotSellable: await markPlaceholders(catalog, log, process.argv.includes('--force')),
            ...(await mergeDuplicates(catalog, order, log)),
            indexCreated: await ensureTitleIndex(catalog, log),
            ...(await resyncPrices(catalog, log)),
          };
      await catalog.query(dryRun ? 'ROLLBACK' : 'COMMIT');
      log(`${dryRun ? 'Sẽ đổi' : 'Đã đổi'}: ${JSON.stringify(counts)}`);
      if (!dryRun) log('Tiếp theo: npx nx run ai-bridge:resync-products (chatbot nhận trạng thái "còn bán" mới).');
    } catch (error) {
      await catalog.query('ROLLBACK').catch(() => undefined);
      throw error;
    }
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

module.exports = {
  isPlaceholderVariant,
  duplicateKey,
  duplicateGroups,
  plainText,
  PRICE_SOURCE_ORDER_SQL,
  RESYNC_PRICES_SQL,
};
