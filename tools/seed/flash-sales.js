/**
 * Đợt flash sale mẫu `FS-DEMO` để trang chủ có đồng hồ và thanh "Đã bán x/y" thật (kế hoạch flash sale, Task 1).
 *
 * Chạy:  npx nx run catalog:seed-flash-sale
 * hoặc:  node tools/seed/flash-sales.js
 *
 * Cần chạy SAU khi dịch vụ catalog đã khởi động ít nhất một lần với TypeORM synchronize (tạo bảng `flash_sales`,
 * `flash_sale_items`) và sau `catalog:seed`, `catalog:seed-sales` (cần số đã bán, điểm đánh giá).
 *
 * Quy tắc:
 * - Khung giờ: từ đầu giờ hiện tại tới +3 ngày.
 * - 12 sản phẩm đang bán, còn hàng, thuộc "Chăm Sóc Da Mặt" hoặc "Trang Điểm" (danh mục cấp 2), điểm đánh giá cao, và
 *   MỌI biến thể cùng giá với sản phẩm (giỏ hàng, đơn hàng tính giá theo sản phẩm). Hai nhóm xen kẽ nhau.
 * - Giá flash ≈ 70% giá bán thường, làm tròn tới nghìn, luôn thấp hơn hẳn giá thường; suất 30–200; tối đa 2 mỗi đơn.
 * - Bỏ sản phẩm đã ở một đợt khác (chưa dừng) có khung giờ chồng lên (quy tắc 2).
 *
 * Chạy lại: dời khung giờ, bật lại đợt nếu đã dừng, cập nhật giá và suất của từng dòng theo sản phẩm, KHÔNG nhân đôi
 * đợt hay dòng và KHÔNG đặt lại số đã bán (suất mới không nhỏ hơn số đã bán). Dòng cũ không còn được chọn thì bị bỏ nếu
 * chưa bán suất nào. Catalog tự nạp lại bộ nhớ đệm flash sale trong vòng 15 giây.
 */
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..', '..');

const SALE_CODE = 'FS-DEMO';
const SALE_NAME = 'Flash Sale giờ vàng';
const ITEM_COUNT = 12;
const DURATION_MS = 3 * 24 * 60 * 60 * 1000;
const FLASH_RATIO = 0.7;
const PER_ORDER_LIMIT = 2;
const QUOTA_MIN = 30;
const QUOTA_MAX = 200;
/** Danh mục cấp 2 được chọn (tên trong products.xlsx). */
const CATEGORY_GROUPS = ['Chăm Sóc Da Mặt', 'Trang Điểm'];

// ---------- hàm thuần ----------

/** Bỏ dấu, viết thường, gộp khoảng trắng: so tên danh mục không phụ thuộc cách gõ dấu. */
const plain = (text) =>
  String(text ?? '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/đ/gi, 'd')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();

/** Giá flash ≈ 70% giá thường, làm tròn tới nghìn; null khi kết quả không thấp hơn hẳn giá thường hoặc không dương. */
const flashPriceFor = (regularPrice) => {
  const regular = Number(regularPrice);
  if (!Number.isFinite(regular) || regular <= 0) return null;
  const price = Math.round((regular * FLASH_RATIO) / 1000) * 1000;
  return price > 0 && price < regular ? price : null;
};

/**
 * Số suất 30–200 (bước 10), cố định theo mã sản phẩm: chạy lại ra cùng số, và các sản phẩm không cùng một số.
 */
const quotaFor = (productCode) => {
  const digits = Number(String(productCode ?? '').replace(/\D/g, '')) || 0;
  const steps = (QUOTA_MAX - QUOTA_MIN) / 10 + 1;
  return QUOTA_MIN + ((digits * 7) % steps) * 10;
};

/** Khung giờ: đầu giờ hiện tại (giờ Việt Nam lệch UTC tròn 7 tiếng nên đầu giờ UTC cũng là đầu giờ VN) tới +3 ngày. */
const windowFor = (now) => {
  const startsAt = new Date(now);
  startsAt.setUTCMinutes(0, 0, 0);
  return { startsAt, endsAt: new Date(startsAt.getTime() + DURATION_MS) };
};

/**
 * Chọn sản phẩm cho đợt mẫu từ các dòng database.
 * @param rows { id, code, name, sale_price, stock_quantity, rating_avg, review_count, sold_count, category, is_active,
 *   variants_same_price }; `category` là tên danh mục cấp 2.
 * @returns tối đa `count` sản phẩm, hai nhóm xen kẽ, mỗi nhóm xếp theo điểm đánh giá, số lượt đánh giá, số đã bán.
 */
const pickProducts = (rows, count = ITEM_COUNT) => {
  const groups = CATEGORY_GROUPS.map((name) => plain(name));
  const eligible = (Array.isArray(rows) ? rows : []).filter(
    (row) =>
      row &&
      row.is_active !== false &&
      Number(row.stock_quantity) > 0 &&
      row.variants_same_price !== false &&
      groups.includes(plain(row.category)) &&
      flashPriceFor(row.sale_price) !== null,
  );
  const rank = (a, b) =>
    Number(b.rating_avg) - Number(a.rating_avg) ||
    Number(b.review_count) - Number(a.review_count) ||
    Number(b.sold_count) - Number(a.sold_count) ||
    String(a.code).localeCompare(String(b.code));
  const queues = groups.map((group) => eligible.filter((row) => plain(row.category) === group).sort(rank));

  const picked = [];
  while (picked.length < count && queues.some((queue) => queue.length > 0)) {
    for (const queue of queues) {
      if (picked.length < count && queue.length > 0) picked.push(queue.shift());
    }
  }
  return picked;
};

/** Dòng flash của một sản phẩm đã chọn. */
const toFlashItem = (row, sortOrder) => {
  // Suất không vượt số hàng đang có (cùng quy tắc với API quản trị).
  const stock = Number(row.stock_quantity);
  const quota = Number.isFinite(stock) && stock > 0 ? Math.min(quotaFor(row.code), stock) : quotaFor(row.code);
  return {
    productId: String(row.id),
    productCode: row.code,
    flashPrice: flashPriceFor(row.sale_price),
    quota,
    perOrderLimit: Math.min(PER_ORDER_LIMIT, quota),
    sortOrder,
  };
};

// ---------- ghi database ----------

const CANDIDATES_SQL = `
  WITH RECURSIVE chain AS (
    SELECT id AS leaf_id, id, parent_id, level, name FROM categories
    UNION ALL
    SELECT chain.leaf_id, c.id, c.parent_id, c.level, c.name
      FROM categories c JOIN chain ON c.id = chain.parent_id
  ),
  level2 AS (SELECT leaf_id, name FROM chain WHERE level = 2)
  SELECT p.id, p.code, p.name, p.sale_price, p.stock_quantity, p.rating_avg, p.review_count, p.sold_count,
         p.is_active, l2.name AS category,
         NOT EXISTS (SELECT 1 FROM product_variants v
                      WHERE v.product_id = p.id AND coalesce(v.sale_price, p.sale_price) <> p.sale_price)
           AS variants_same_price
    FROM products p
    JOIN level2 l2 ON l2.leaf_id = p.category_id
   WHERE p.is_active AND p.stock_quantity > 0
     AND NOT EXISTS (SELECT 1 FROM flash_sale_items i JOIN flash_sales s ON s.id = i.flash_sale_id
                      WHERE i.product_id = p.id AND s.is_active AND s.code <> $1
                        AND s.starts_at < $3 AND s.ends_at > $2)`;

const main = async () => {
  const { Client } = require('pg');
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
    const ready = (
      await client.query(
        `SELECT to_regclass('flash_sales') IS NOT NULL AND to_regclass('flash_sale_items') IS NOT NULL AS ok`,
      )
    ).rows[0].ok;
    if (!ready) {
      throw new Error('Chưa có bảng flash_sales: khởi động dịch vụ catalog (synchronize) một lần rồi chạy lại.');
    }

    const { startsAt, endsAt } = windowFor(new Date());
    await client.query('BEGIN');

    const candidates = (await client.query(CANDIDATES_SQL, [SALE_CODE, startsAt, endsAt])).rows;
    const items = pickProducts(candidates).map(toFlashItem);
    if (items.length === 0) throw new Error('Không có sản phẩm nào đủ điều kiện cho đợt mẫu.');

    const sale = (
      await client.query(
        `INSERT INTO flash_sales (code, name, starts_at, ends_at, is_active)
         VALUES ($1, $2, $3, $4, true)
         ON CONFLICT (code) DO UPDATE
           SET name = EXCLUDED.name, starts_at = EXCLUDED.starts_at, ends_at = EXCLUDED.ends_at, is_active = true,
               updated_at = now()
         RETURNING id`,
        [SALE_CODE, SALE_NAME, startsAt, endsAt],
      )
    ).rows[0];

    // Giữ số đã bán; suất mới không nhỏ hơn số đã bán (ràng buộc sold <= quota của bảng).
    await client.query(
      `INSERT INTO flash_sale_items (flash_sale_id, product_id, flash_price, quota, sold, per_order_limit, sort_order)
       SELECT $1::bigint, x.product_id, x.flash_price, x.quota, 0, x.per_order_limit, x.sort_order
         FROM unnest($2::bigint[], $3::int[], $4::int[], $5::int[], $6::int[])
              AS x(product_id, flash_price, quota, per_order_limit, sort_order)
       ON CONFLICT (flash_sale_id, product_id) DO UPDATE
         SET flash_price = EXCLUDED.flash_price, quota = GREATEST(EXCLUDED.quota, flash_sale_items.sold),
             per_order_limit = EXCLUDED.per_order_limit, sort_order = EXCLUDED.sort_order, updated_at = now()`,
      [
        sale.id,
        items.map((item) => item.productId),
        items.map((item) => item.flashPrice),
        items.map((item) => item.quota),
        items.map((item) => item.perOrderLimit),
        items.map((item) => item.sortOrder),
      ],
    );
    const dropped = await client.query(
      `DELETE FROM flash_sale_items WHERE flash_sale_id = $1 AND sold = 0 AND NOT (product_id = ANY($2::bigint[]))`,
      [sale.id, items.map((item) => item.productId)],
    );
    await client.query('COMMIT');

    console.log(
      `Đợt ${SALE_CODE} "${SALE_NAME}": ${startsAt.toISOString()} → ${endsAt.toISOString()}, ${items.length} sản phẩm` +
        (dropped.rowCount > 0 ? `, bỏ ${dropped.rowCount} dòng cũ chưa bán.` : '.'),
    );
    for (const item of items) {
      console.log(
        `  ${item.productCode}  giá flash ${item.flashPrice}  suất ${item.quota}  tối đa ${item.perOrderLimit}/đơn`,
      );
    }
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw error;
  } finally {
    await client.end();
  }
};

if (require.main === module) {
  main().catch((error) => {
    console.error(`Nạp đợt flash sale mẫu thất bại: ${error.message}`);
    process.exit(1);
  });
}

module.exports = { flashPriceFor, pickProducts, quotaFor, toFlashItem, windowFor };
