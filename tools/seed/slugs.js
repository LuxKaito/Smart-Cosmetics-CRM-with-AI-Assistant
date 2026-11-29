/**
 * Chuyển slug của sản phẩm và danh mục đang có trong catalog_db sang quy tắc mới (slug-rules.js):
 * sản phẩm `slugify(tên)` thay cho `slugify(tên)-spXXXXXX`, danh mục `slugify(tên)` thay cho slug ghép cả đường dẫn.
 * Kế hoạch: docs/superpowers/plans/2026-11-29-url-san-pham-danh-muc.md.
 *
 * Chạy:  npx nx run catalog:seed-slugs
 * hoặc:  node tools/seed/slugs.js [--dry-run]
 *
 * - Chạy lại không đổi gì: slug tính lại từ tên, theo thứ tự cố định (mã SP; cấp, sort_order, id của danh mục).
 * - Chỉ ghi các dòng có slug khác; mọi thay đổi nằm trong một transaction.
 * - --dry-run: chỉ in số dòng sẽ đổi và vài ví dụ, không ghi.
 * - Sau khi chạy: đợi tối đa 1 phút (catalog giữ cây danh mục trong bộ nhớ 60 giây) hoặc khởi động lại catalog, rồi chạy
 *   `docker exec cosmetics-ai-bridge node main.js resync-products` để link sản phẩm bên chatbot dùng slug mới.
 */
const fs = require('node:fs');
const path = require('node:path');
const { Client } = require('pg');
const { assignCategorySlugs, assignProductSlugs, categorySlugBase } = require('./slug-rules');

const ROOT = path.resolve(__dirname, '..', '..');
const SAMPLE_SIZE = 5;

// ---------- hàm thuần ----------

const categorySlugMap = (rows) =>
  assignCategorySlugs(
    rows.map((row) => ({
      key: String(row.id),
      parentKey: row.parent_id === null || row.parent_id === undefined ? null : String(row.parent_id),
      name: row.name,
      level: Number(row.level),
      sortOrder: Number(row.sort_order) || 0,
      id: String(row.id),
    })),
  );

/**
 * Các dòng danh mục của database -> danh sách cần đổi slug.
 * @param rows [{ id, parent_id, name, level, sort_order, slug }]
 * @returns [{ id, from, to }] chỉ gồm dòng có slug khác
 */
const planCategorySlugs = (rows) => {
  const slugs = categorySlugMap(rows);
  return rows
    .map((row) => ({ id: String(row.id), from: row.slug, to: slugs.get(String(row.id)) }))
    .filter((change) => change.to && change.to !== change.from);
};

/**
 * Danh mục phải nhận hậu tố -2, -3… vì tên khác nhau ra cùng slug sau khi bỏ dấu ("Trang Điểm Mặt" / "Trang Điểm Mắt").
 * In hết ra để người chạy kiểm tra (link đã ghi cứng như "Danh mục nổi bật" có thể trỏ nhầm danh mục).
 * @returns [{ name, slug }]
 */
const suffixedCategories = (rows) => {
  const slugs = categorySlugMap(rows);
  return rows
    .map((row) => {
      const parentSlug =
        row.parent_id === null || row.parent_id === undefined ? null : slugs.get(String(row.parent_id));
      return { name: row.name, slug: slugs.get(String(row.id)), base: categorySlugBase(row.name, parentSlug ?? null) };
    })
    .filter((item) => item.slug !== item.base)
    .map(({ name, slug }) => ({ name, slug }));
};

/**
 * Các dòng sản phẩm của database (kể cả đã ẩn) -> danh sách cần đổi slug.
 * @param rows [{ id, code, name, slug }]
 */
const planProductSlugs = (rows) => {
  const slugs = assignProductSlugs(rows.map((row) => ({ code: row.code, name: row.name })));
  return rows
    .map((row) => ({ id: String(row.id), from: row.slug, to: slugs.get(row.code) }))
    .filter((change) => change.to && change.to !== change.from);
};

// ---------- ghi database ----------

/**
 * Đổi slug theo hai bước trong cùng transaction. Ràng buộc UNIQUE của PostgreSQL (không DEFERRABLE) được kiểm ngay sau
 * từng dòng, nên hai dòng đổi slug cho nhau (A lấy slug cũ của B) sẽ lỗi nếu ghi thẳng: bước 1 đặt slug tạm duy nhất
 * theo khoá chính, bước 2 ghi slug mới.
 */
const applyChanges = async (client, table, changes) => {
  if (changes.length === 0) return;
  const ids = changes.map((change) => change.id);
  await client.query(`UPDATE ${table} SET slug = '__slug-tam-' || id WHERE id = ANY($1::bigint[])`, [ids]);
  await client.query(
    `UPDATE ${table} AS t SET slug = c.slug
       FROM unnest($1::bigint[], $2::text[]) AS c(id, slug)
      WHERE t.id = c.id`,
    [ids, changes.map((change) => change.to)],
  );
};

const describe = (label, changes) => {
  console.log(`${label}: ${changes.length} dòng đổi slug`);
  changes.slice(0, SAMPLE_SIZE).forEach((change) => console.log(`  ${change.from} -> ${change.to}`));
};

const main = async () => {
  if (!process.env.CATALOG_DB_PASSWORD && fs.existsSync(path.join(ROOT, '.env'))) {
    process.loadEnvFile(path.join(ROOT, '.env'));
  }
  const dryRun = process.argv.includes('--dry-run');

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
    // Khoá hai bảng (vẫn cho đọc) để trang quản trị không thêm / đổi tên sản phẩm giữa lúc tính và lúc ghi.
    await client.query('LOCK TABLE categories, products IN SHARE ROW EXCLUSIVE MODE');

    const categories = await client.query('SELECT id, parent_id, name, level, sort_order, slug FROM categories');
    const products = await client.query('SELECT id, code, name, slug FROM products');
    const categoryChanges = planCategorySlugs(categories.rows);
    const productChanges = planProductSlugs(products.rows);

    describe(`Danh mục (${categories.rows.length})`, categoryChanges);
    describe(`Sản phẩm (${products.rows.length})`, productChanges);
    const suffixed = suffixedCategories(categories.rows);
    console.log(`Danh mục trùng slug sau khi bỏ dấu, nhận hậu tố: ${suffixed.length}`);
    suffixed.forEach((item) => console.log(`  ${item.name} -> ${item.slug}`));
    const suffixedProducts = productChanges.filter((change) => /-\d+$/.test(change.to)).length;
    console.log(`Sản phẩm trùng tên nhận hậu tố -2, -3…: ${suffixedProducts}`);

    if (dryRun) {
      await client.query('ROLLBACK');
      console.log('--dry-run: không ghi gì.');
      return;
    }

    await applyChanges(client, 'categories', categoryChanges);
    await applyChanges(client, 'products', productChanges);
    await client.query('COMMIT');
    console.log(
      categoryChanges.length + productChanges.length === 0
        ? 'Slug đã theo quy tắc mới, không có gì để đổi.'
        : 'Xong. Nhớ chạy resync-products của ai-bridge để chatbot dùng link mới.',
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
    console.error(`Chuyển slug thất bại: ${error.message}`);
    process.exit(1);
  });
}

module.exports = { planCategorySlugs, planProductSlugs, suffixedCategories };
