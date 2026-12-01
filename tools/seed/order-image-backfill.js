/**
 * Bù ảnh cho dòng đơn cũ (order_items.image_snapshot rỗng) từ catalog, một lần. Ảnh trong đơn là ảnh chụp lúc đặt;
 * đơn lịch sử nạp bằng order:seed và đơn đặt trước khi có ảnh chụp không có ảnh nên trang đơn chỉ hiện ô giữ chỗ.
 *
 * Chạy:  npx nx run order:seed-order-image-backfill [-- --dry-run]
 * hoặc:  node tools/seed/order-image-backfill.js [--dry-run]
 *
 * Quy tắc chọn ảnh (chỉ dòng có image_snapshot rỗng; dòng đã có ảnh giữ nguyên, chạy lại không đổi gì thêm):
 *  - dòng có variant_id và biến thể có ảnh (product_variants.image_url) → ảnh của đúng biến thể đã mua;
 *  - còn lại (đa số đơn cũ không có variant_id, hoặc biến thể không có ảnh / đã xoá) → ảnh đại diện của sản phẩm
 *    (product_images is_primary, không có thì sort_order nhỏ nhất);
 *  - sản phẩm không có ảnh nào → giữ trống (in mã sản phẩm).
 * Đọc catalog_db theo lô, ghi order_db trong MỘT transaction; `--dry-run` chạy y như thật rồi ROLLBACK, in số dòng sẽ
 * đổi, số dòng không có variant_id, số dòng không tìm được ảnh.
 *
 * Kết nối: CATALOG_DB_* và ORDER_DB_* (HOST/PORT/NAME/USERNAME/PASSWORD); thiếu thì đọc .env ở gốc repo. Trên máy chủ
 * chạy trong container bff (đã có biến và thư viện `pg`), từ thư mục gốc của repo backend:
 *   docker compose -f docker-compose.prod.yaml --env-file .env.production run --rm --no-deps -T \
 *     -e CATALOG_DB_HOST=cosmetics-postgres -e ORDER_DB_HOST=cosmetics-postgres \
 *     -v "$PWD/tools/seed:/app/seed-tools:ro" bff node seed-tools/order-image-backfill.js --dry-run
 *   (bỏ --dry-run để ghi thật). Không in mật khẩu.
 */
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..', '..');
const BATCH_SIZE = 500;

// ---------- hàm thuần ----------

const isBlank = (value) => !String(value ?? '').trim();

/**
 * Ảnh sẽ ghi cho một dòng đơn; null khi dòng đã có ảnh (bỏ qua) hoặc không tìm được ảnh.
 * @param lookup `variantImages`: Map variant_id → image_url (có thể null); `primaryImages`: Map mã SP → ảnh đại diện
 */
const chooseImage = (line, lookup) => {
  if (!isBlank(line.image_snapshot)) return null;
  const variantImage = line.variant_id ? lookup.variantImages.get(String(line.variant_id)) : null;
  if (!isBlank(variantImage)) return variantImage;
  const primary = lookup.primaryImages.get(line.product_code);
  return isBlank(primary) ? null : primary;
};

/** Các dòng cần ghi và số đếm để in. */
const planBackfill = (lines, lookup) => {
  const updates = [];
  const notFoundProducts = new Set();
  const counts = { emptyLines: 0, withoutVariant: 0, fromVariant: 0, fromPrimary: 0, notFound: 0 };
  for (const line of lines) {
    if (!isBlank(line.image_snapshot)) continue;
    counts.emptyLines += 1;
    if (!line.variant_id) counts.withoutVariant += 1;
    const url = chooseImage(line, lookup);
    if (!url) {
      counts.notFound += 1;
      notFoundProducts.add(line.product_code);
      continue;
    }
    const fromVariant = Boolean(line.variant_id) && url === lookup.variantImages.get(String(line.variant_id));
    counts[fromVariant ? 'fromVariant' : 'fromPrimary'] += 1;
    updates.push({ id: String(line.id), url });
  }
  return { updates, counts: { ...counts, notFoundProducts: [...notFoundProducts].sort() } };
};

const chunk = (items, size) => {
  const out = [];
  for (let index = 0; index < items.length; index += size) out.push(items.slice(index, index + size));
  return out;
};

// ---------- database ----------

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

/** Ảnh biến thể và ảnh đại diện cho các dòng cần bù, tra catalog_db theo lô. */
const loadLookup = async (catalog, lines) => {
  const variantIds = [...new Set(lines.filter((line) => line.variant_id).map((line) => String(line.variant_id)))];
  const codes = [...new Set(lines.map((line) => line.product_code))];
  const variantImages = new Map();
  const primaryImages = new Map();
  for (const ids of chunk(variantIds, BATCH_SIZE)) {
    const { rows } = await catalog.query(`SELECT id, image_url FROM product_variants WHERE id = ANY($1::bigint[])`, [
      ids,
    ]);
    for (const row of rows) variantImages.set(String(row.id), row.image_url);
  }
  for (const batch of chunk(codes, BATCH_SIZE)) {
    const { rows } = await catalog.query(
      `SELECT DISTINCT ON (p.code) p.code, i.url
         FROM products p JOIN product_images i ON i.product_id = p.id
        WHERE p.code = ANY($1::varchar[]) AND btrim(coalesce(i.url, '')) <> ''
        ORDER BY p.code, i.is_primary DESC, i.sort_order ASC, i.id ASC`,
      [batch],
    );
    for (const row of rows) primaryImages.set(row.code, row.url);
  }
  return { variantImages, primaryImages };
};

const main = async () => {
  const dryRun = process.argv.includes('--dry-run');
  if (!process.env.ORDER_DB_PASSWORD && fs.existsSync(path.join(ROOT, '.env'))) {
    process.loadEnvFile(path.join(ROOT, '.env'));
  }
  const log = (line) => console.log(line);
  log(dryRun ? 'Chạy thử (--dry-run): không ghi gì.' : 'Bù ảnh cho dòng đơn chưa có ảnh.');

  const catalog = await connect('CATALOG');
  const order = await connect('ORDER');
  try {
    await order.query('BEGIN');
    try {
      const lines = (
        await order.query(
          `SELECT id, product_code, variant_id, image_snapshot FROM order_items
            WHERE btrim(coalesce(image_snapshot, '')) = '' ORDER BY id FOR UPDATE`,
        )
      ).rows;
      const { updates, counts } = planBackfill(lines, await loadLookup(catalog, lines));
      for (const batch of chunk(updates, BATCH_SIZE)) {
        await order.query(
          `UPDATE order_items AS o SET image_snapshot = u.url, updated_at = now()
             FROM unnest($1::bigint[], $2::varchar[]) AS u(id, url)
            WHERE o.id = u.id AND btrim(coalesce(o.image_snapshot, '')) = ''`,
          [batch.map((update) => update.id), batch.map((update) => update.url)],
        );
      }
      await order.query(dryRun ? 'ROLLBACK' : 'COMMIT');
      log(`  dòng chưa có ảnh: ${counts.emptyLines} (không có variant_id: ${counts.withoutVariant})`);
      log(
        `  ${dryRun ? 'sẽ cập nhật' : 'đã cập nhật'}: ${updates.length} (ảnh biến thể: ${counts.fromVariant}, ảnh đại diện: ${counts.fromPrimary})`,
      );
      log(
        `  không tìm được ảnh: ${counts.notFound}${counts.notFound ? ` (sản phẩm: ${counts.notFoundProducts.join(', ')})` : ''}`,
      );
    } catch (error) {
      await order.query('ROLLBACK').catch(() => undefined);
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

module.exports = { chooseImage, planBackfill, chunk };
