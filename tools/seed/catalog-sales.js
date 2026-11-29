/**
 * Tính lại số đã bán (`products.sold_count`) và điểm đánh giá (`rating_avg`, `review_count`) của từng sản phẩm.
 *
 * Số đã bán = số bán trước khi lên web (`imported_sold_count`, cột sold_count của products.xlsx)
 *           + số trong 1.429 đơn mẫu mà dịch vụ order và chatbot cùng nạp
 *           + số đã chốt của các đơn đặt trên hệ thống.
 * Điểm đánh giá = trung bình có trọng số của điểm có từ trước (rating, review_count của products.xlsx) và các đánh giá
 *                 khách viết trên web (bảng reviews), cùng công thức với dịch vụ catalog khi có đánh giá mới.
 *
 * Chạy:  npx nx run catalog:seed-sales
 * hoặc:  node tools/seed/catalog-sales.js [thư mục chứa orders.json]
 *
 * Thư mục dữ liệu: tham số dòng lệnh, nếu không có thì biến `SEED_DIR`, nếu không có thì `../smart-cosmetics-chatbot/data/seed`.
 *
 * Quy tắc: số đã bán = tổng số lượng trong các đơn KHÔNG huỷ và KHÔNG trả hàng của orders.json
 *          + số đã chốt (COMMITTED) trong `stock_reservations` của các đơn KHÔNG nằm trong orders.json.
 * Phần thứ hai là hàng đã giao của những đơn đặt trên hệ thống sau khi nạp dữ liệu; thiếu nó thì mỗi lần chạy lại
 * script sẽ xoá mất số đã bán thật.
 *
 * Chạy lại nhiều lần cho cùng kết quả. Chỉ ghi cột `sold_count`: không đổi tồn kho, không đổi `updated_at`,
 * không phát sự kiện Kafka (chatbot đã có sẵn dữ liệu của các đơn này).
 */
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..', '..');
const DEFAULT_SEED_DIR = path.resolve(ROOT, '..', 'smart-cosmetics-chatbot', 'data', 'seed');
const CHUNK = 1000;

// ---------- hàm thuần ----------

/** Bỏ dấu, viết thường: "Đã huỷ" và "Đã hủy" (hai cách đặt dấu) cùng thành "da huy". */
const plain = (text) =>
  String(text ?? '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/đ/gi, 'd')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();

/** Trạng thái trong dữ liệu của chatbot không được tính là đã bán: đơn huỷ (CANCELLED) và đơn trả hàng (RETURNED). */
const NOT_SOLD = new Set(['da huy', 'da tra hang']);

const countsAsSold = (status) => !NOT_SOLD.has(plain(status));

/**
 * @returns sold: mã SP -> tổng số lượng trong các đơn được tính; orderCodes: mã của mọi đơn trong file
 */
const soldByProduct = (orders) => {
  const sold = new Map();
  const orderCodes = [];

  for (const order of Array.isArray(orders) ? orders : []) {
    if (order?.order_id) orderCodes.push(String(order.order_id).trim().toUpperCase());
    if (!countsAsSold(order?.status) || !Array.isArray(order?.items)) continue;

    for (const item of order.items) {
      const code = String(item?.product_id ?? '')
        .trim()
        .toUpperCase();
      const quantity = Number(item?.quantity);
      if (!code || !Number.isInteger(quantity) || quantity <= 0) continue;
      sold.set(code, (sold.get(code) ?? 0) + quantity);
    }
  }
  return { sold, orderCodes };
};

// ---------- ghi database ----------

/** Đọc số liệu có từ trước của từng mã SP trong products.xlsx (cùng cách cấp mã với catalog-products.js). */
const readImportedStats = async (seedDir) => {
  const { assignCodes, importedStats, readProducts } = require('./catalog-products');
  const file = path.join(seedDir, 'products.xlsx');
  if (!fs.existsSync(file)) {
    console.warn(`Không thấy ${file}: giữ nguyên số liệu có từ trước đang lưu.`);
    return null;
  }
  return assignCodes(await readProducts(file)).map((row) => [row.code, ...importedStats(row)]);
};

const main = async () => {
  const { Client } = require('pg');
  if (!process.env.CATALOG_DB_PASSWORD && fs.existsSync(path.join(ROOT, '.env'))) {
    process.loadEnvFile(path.join(ROOT, '.env'));
  }

  const seedDir = path.resolve(ROOT, process.argv[2] || process.env.SEED_DIR || DEFAULT_SEED_DIR);
  const ordersFile = path.join(seedDir, 'orders.json');
  if (!fs.existsSync(ordersFile)) throw new Error(`Không thấy ${ordersFile}`);

  const orders = JSON.parse(fs.readFileSync(ordersFile, 'utf8'));
  const { sold, orderCodes } = soldByProduct(orders);
  const counted = orders.filter((order) => countsAsSold(order?.status)).length;
  console.log(
    `Đọc ${orders.length} đơn từ ${seedDir}: ${counted} đơn được tính, ${sold.size} sản phẩm có bán, ` +
      `tổng ${[...sold.values()].reduce((sum, quantity) => sum + quantity, 0)} sản phẩm.`,
  );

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
    await client.query('CREATE TEMP TABLE seed_sales (code varchar(16) PRIMARY KEY, sold int NOT NULL) ON COMMIT DROP');
    const rows = [...sold.entries()];
    for (let start = 0; start < rows.length; start += CHUNK) {
      const chunk = rows.slice(start, start + CHUNK);
      await client.query('INSERT INTO seed_sales (code, sold) SELECT * FROM unnest($1::varchar[], $2::int[])', [
        chunk.map(([code]) => code),
        chunk.map(([, quantity]) => quantity),
      ]);
    }

    const imported = await readImportedStats(seedDir);
    if (imported) {
      await client.query(
        `CREATE TEMP TABLE seed_imported (code varchar(16) PRIMARY KEY, sold int, rating numeric(3,2), reviews int)
         ON COMMIT DROP`,
      );
      for (let start = 0; start < imported.length; start += CHUNK) {
        const chunk = imported.slice(start, start + CHUNK);
        await client.query(
          'INSERT INTO seed_imported SELECT * FROM unnest($1::varchar[], $2::int[], $3::numeric[], $4::int[])',
          [
            chunk.map((row) => row[0]),
            chunk.map((row) => row[1]),
            chunk.map((row) => row[2]),
            chunk.map((row) => row[3]),
          ],
        );
      }
      const written = await client.query(
        `UPDATE products p
            SET imported_sold_count = i.sold, imported_rating_avg = i.rating, imported_review_count = i.reviews
           FROM seed_imported i
          WHERE p.code = i.code
            AND (p.imported_sold_count, p.imported_rating_avg, p.imported_review_count)
                IS DISTINCT FROM (i.sold, i.rating, i.reviews)`,
      );
      console.log(`Số liệu có từ trước: đọc ${imported.length} sản phẩm, cập nhật ${written.rowCount}.`);
    }

    const unknown = await client.query(
      'SELECT s.code FROM seed_sales s LEFT JOIN products p ON p.code = s.code WHERE p.id IS NULL ORDER BY s.code',
    );
    if (unknown.rowCount > 0) {
      console.warn(
        `Bỏ qua ${unknown.rowCount} mã có trong đơn nhưng không có trong catalog: ${unknown.rows
          .slice(0, 10)
          .map((row) => row.code)
          .join(', ')}…`,
      );
    }

    // Bảng giữ hàng chỉ có sau khi dịch vụ catalog đã khởi động với phần tồn kho; chưa có thì coi như chưa chốt gì.
    const hasReservations = (await client.query(`SELECT to_regclass('stock_reservations') IS NOT NULL AS ok`)).rows[0]
      .ok;
    const committed = hasReservations
      ? `SELECT product_id, sum(quantity)::int AS quantity FROM stock_reservations
          WHERE status = 'COMMITTED' AND NOT (order_code = ANY($1::varchar[])) GROUP BY product_id`
      : `SELECT NULL::bigint AS product_id, 0 AS quantity WHERE $1::varchar[] IS NULL`;

    const updated = await client.query(
      `UPDATE products p
          SET sold_count = totals.sold
         FROM (SELECT p2.id, p2.imported_sold_count + coalesce(s.sold, 0) + coalesce(c.quantity, 0) AS sold
                 FROM products p2
                 LEFT JOIN seed_sales s ON s.code = p2.code
                 LEFT JOIN (${committed}) c ON c.product_id = p2.id) AS totals
        WHERE p.id = totals.id AND p.sold_count IS DISTINCT FROM totals.sold`,
      [orderCodes],
    );
    // Cùng công thức với ReviewService khi khách gửi đánh giá mới.
    const rated = await client.query(
      `UPDATE products p
          SET rating_avg = totals.rating, review_count = totals.reviews
         FROM (SELECT p2.id,
                      p2.imported_review_count + coalesce(r.count, 0) AS reviews,
                      CASE WHEN p2.imported_review_count + coalesce(r.count, 0) = 0 THEN 0
                           ELSE round((p2.imported_rating_avg * p2.imported_review_count + coalesce(r.total, 0))
                                      / (p2.imported_review_count + coalesce(r.count, 0)), 1) END AS rating
                 FROM products p2
                 LEFT JOIN (SELECT product_id, sum(rating) AS total, count(*)::int AS count
                              FROM reviews GROUP BY product_id) r ON r.product_id = p2.id) AS totals
        WHERE p.id = totals.id
          AND (p.rating_avg, p.review_count) IS DISTINCT FROM (totals.rating, totals.reviews)`,
    );
    const summary = (
      await client.query(
        `SELECT count(*) FILTER (WHERE sold_count > 0)::int AS products, coalesce(sum(sold_count), 0)::bigint AS total,
                count(*) FILTER (WHERE review_count > 0)::int AS rated FROM products`,
      )
    ).rows[0];
    await client.query('COMMIT');

    console.log(
      `Xong: số đã bán đổi ở ${updated.rowCount} sản phẩm, điểm đánh giá đổi ở ${rated.rowCount} sản phẩm. ` +
        `Hiện có ${summary.products} sản phẩm đã bán (tổng ${summary.total}), ${summary.rated} sản phẩm có đánh giá.`,
    );
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    await client.end();
  }
};

if (require.main === module) {
  main().catch((error) => {
    console.error(`Tính lại số đã bán thất bại: ${error.message}`);
    process.exit(1);
  });
}

module.exports = { countsAsSold, soldByProduct };
