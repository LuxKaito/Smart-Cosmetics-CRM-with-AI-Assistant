/**
 * Điền nhãn phân loại của sản phẩm (`products.variant_label`: "Dung tích", "Màu sắc", "Màu sắc / Dung tích"…) để trang
 * sản phẩm, thẻ flash sale, giỏ, đơn, hoá đơn in "Dung tích: 15ml" thay cho "Phân loại: 15ml".
 *
 * Chạy:  npx nx run catalog:seed-variant-labels [-- --dry-run] [-- --force]
 * hoặc:  node tools/seed/variant-labels.js [--dry-run] [--force]
 *
 * - Quy tắc suy nhãn: `tools/seed/variant-label.js` (hàm thuần, có test). Mỗi sản phẩm dùng JSON nguồn đã tải về
 *   `tools/seed/.cache/lamthao-descriptions/{mã SP}.json` (tên lựa chọn, loại sản phẩm) khi có và khi tên biến thể của
 *   nguồn còn trùng với database; không thì chỉ dùng tên biến thể trong database và tên danh mục của sản phẩm.
 * - Chỉ điền sản phẩm đang để trống (null): nhãn quản trị đã chọn ở form sản phẩm được giữ, chạy lại không đổi gì.
 *   `--force` tính lại cả sản phẩm đã có nhãn (ghi đè lựa chọn của quản trị).
 * - Sản phẩm chỉ có biến thể giữ chỗ ("Default Title", "Mặc định") để trống: khách thấy "Phân loại" (mặc định).
 * - Tự thêm cột `variant_label varchar(40)` nếu catalog bản mới chưa khởi động (synchronize chưa thêm).
 * - Một transaction trên catalog_db; `--dry-run` chạy y như thật rồi ROLLBACK, in số sản phẩm theo từng nhãn và ví dụ.
 *
 * Script ghi thẳng database, không phát sự kiện sản phẩm (chatbot không dùng nhãn này). Trang công khai đọc từ catalog
 * nên thấy nhãn mới ngay (hết thời gian cache của BFF nếu có).
 */
const fs = require('node:fs');
const path = require('node:path');
const { deriveVariantLabel } = require('./variant-label');

const ROOT = path.resolve(__dirname, '..', '..');
const CACHE_DIR = path.join(__dirname, '.cache', 'lamthao-descriptions');
const EXAMPLES_PER_LABEL = 5;

/** Khoá so tên biến thể của nguồn với database: chữ thường, bỏ khoảng trắng thừa. */
const titleKey = (title) =>
  String(title ?? '')
    .normalize('NFC')
    .toLocaleLowerCase('vi')
    .replace(/\s+/g, ' ')
    .trim();

/**
 * Dữ liệu nguồn của một sản phẩm cho `deriveVariantLabel`: chỉ dùng khi ít nhất một tên biến thể của nguồn còn trùng
 * database (sản phẩm đã đổi hẳn biến thể thì tên lựa chọn của nguồn không còn đúng).
 * @param source JSON nguồn ({ type, options: [{ name }], variants: [{ title }] }) hoặc null
 * @param titles tên biến thể trong database
 */
const sourceHints = (source, titles) => {
  if (!source || typeof source !== 'object') return { type: null, optionNames: null, matched: false };
  const sourceTitles = new Set((Array.isArray(source.variants) ? source.variants : []).map((v) => titleKey(v?.title)));
  const matched = titles.some((title) => sourceTitles.has(titleKey(title)));
  if (!matched) return { type: null, optionNames: null, matched: false };
  const optionNames = Array.isArray(source.options) ? source.options.map((option) => option?.name ?? null) : null;
  return { type: typeof source.type === 'string' ? source.type : null, optionNames, matched: true };
};

/** Nhãn của một sản phẩm và nguồn dữ liệu đã dùng ('cache' | 'db'). */
const labelForProduct = ({ name, categoryName, titles, source }) => {
  const hints = sourceHints(source, titles);
  return {
    label: deriveVariantLabel({
      productName: name,
      types: [hints.type, categoryName],
      optionNames: hints.optionNames,
      titles,
    }),
    from: hints.matched ? 'cache' : 'db',
  };
};

const readSource = (code) => {
  const file = path.join(CACHE_DIR, `${code}.json`);
  if (!fs.existsSync(file)) return null;
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return null;
  }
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
  const force = process.argv.includes('--force');
  if (!process.env.CATALOG_DB_PASSWORD && fs.existsSync(path.join(ROOT, '.env'))) {
    process.loadEnvFile(path.join(ROOT, '.env'));
  }
  const log = (line) => console.log(line);
  log(
    `${dryRun ? 'Chạy thử (--dry-run): không ghi gì.' : 'Điền nhãn phân loại sản phẩm.'}` +
      `${force ? ' --force: tính lại cả sản phẩm đã có nhãn.' : ''}`,
  );

  const catalog = await connect('CATALOG');
  try {
    await catalog.query('BEGIN');
    try {
      const before = await catalog.query(
        `SELECT 1 FROM information_schema.columns WHERE table_name = 'products' AND column_name = 'variant_label'`,
      );
      await catalog.query(`ALTER TABLE products ADD COLUMN IF NOT EXISTS variant_label varchar(40)`);
      log(`  cột variant_label: ${before.rowCount > 0 ? 'đã có' : 'thêm mới'}`);

      const categories = new Map(
        (await catalog.query(`SELECT id, name FROM categories`)).rows.map((row) => [String(row.id), row.name]),
      );
      const products = (
        await catalog.query(`SELECT id, code, name, category_id, variant_label FROM products ORDER BY id FOR UPDATE`)
      ).rows;
      const titlesByProduct = new Map();
      for (const row of (await catalog.query(`SELECT product_id, title FROM product_variants ORDER BY product_id, id`))
        .rows) {
        const key = String(row.product_id);
        titlesByProduct.set(key, [...(titlesByProduct.get(key) ?? []), row.title]);
      }

      const byLabel = new Map();
      const updates = [];
      let kept = 0;
      let empty = 0;
      let unchanged = 0;
      const fromCounts = { cache: 0, db: 0 };
      for (const product of products) {
        if (product.variant_label !== null && !force) {
          kept += 1;
          continue;
        }
        const titles = titlesByProduct.get(String(product.id)) ?? [];
        const { label, from } = labelForProduct({
          name: product.name,
          categoryName: product.category_id ? (categories.get(String(product.category_id)) ?? null) : null,
          titles,
          source: readSource(product.code),
        });
        fromCounts[from] += 1;
        if (label === null) {
          empty += 1;
          if (product.variant_label !== null) updates.push({ id: product.id, label: null });
          continue;
        }
        const group = byLabel.get(label) ?? { count: 0, examples: [] };
        group.count += 1;
        if (group.examples.length < EXAMPLES_PER_LABEL) {
          const shown = titles.slice(0, 3).join(' | ') + (titles.length > 3 ? ` … (${titles.length})` : '');
          group.examples.push(`${product.code} [${from}] ${product.name} :: ${shown}`);
        }
        byLabel.set(label, group);
        if (product.variant_label === label) unchanged += 1;
        else updates.push({ id: product.id, label });
      }

      if (updates.length > 0) {
        await catalog.query(
          `UPDATE products p SET variant_label = x.label, updated_at = now()
             FROM unnest($1::bigint[], $2::varchar[]) AS x(id, label)
            WHERE p.id = x.id`,
          [updates.map((row) => row.id), updates.map((row) => row.label)],
        );
      }

      for (const [label, group] of [...byLabel.entries()].sort((a, b) => b[1].count - a[1].count)) {
        log(`  ${label}: ${group.count}`);
        for (const example of group.examples) log(`     ${example}`);
      }
      const counts = {
        products: products.length,
        keptExisting: kept,
        noLabel: empty,
        unchanged,
        updated: updates.length,
        fromCache: fromCounts.cache,
        fromDatabase: fromCounts.db,
        byLabel: Object.fromEntries([...byLabel.entries()].map(([label, group]) => [label, group.count])),
      };
      await catalog.query(dryRun ? 'ROLLBACK' : 'COMMIT');
      log(`${dryRun ? 'Sẽ đổi' : 'Đã đổi'}: ${JSON.stringify(counts)}`);
    } catch (error) {
      await catalog.query('ROLLBACK').catch(() => undefined);
      throw error;
    }
  } finally {
    await catalog.end();
  }
};

if (require.main === module) {
  main().catch((error) => {
    console.error(error);
    process.exitCode = 1;
  });
}

module.exports = { labelForProduct, sourceHints, titleKey };
