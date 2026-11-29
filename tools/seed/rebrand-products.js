/**
 * Sửa một lần các sản phẩm đã có trong catalog_db: đổi tên cửa hàng nguồn (Lam Thảo Cosmetics) thành tên cửa hàng
 * này và bỏ thông tin liên hệ của cửa hàng nguồn (hotline, địa chỉ chi nhánh, lời mời fanpage) trong các cột chữ, theo
 * đúng quy tắc của `rebrand.js` (`cleanStoreText`, cũng là quy tắc `catalog-products.js` dùng khi nạp lại).
 *
 * Chạy:  npx nx run catalog:seed-rebrand [-- --dry-run]
 * hoặc:  node tools/seed/rebrand-products.js [--dry-run]
 *
 * - Chỉ ghi dòng có chữ thật sự đổi; chạy lại lần hai không đổi gì.
 * - Không đụng `updated_at` và không phát sự kiện sản phẩm. Cột `description_html` có bước riêng
 *   (`description-html.js`, chạy lại từ cache), không xử lý ở đây.
 * - `--dry-run`: in số dòng sẽ đổi theo từng cột, không ghi.
 * - Mã đã đổi được GỘP vào tools/seed/.cache/rebranded-codes.txt (cùng các lần chạy trước), để đồng bộ lại sang chatbot
 *   đúng các mã đó (AI_BRIDGE_ONLY_CODES).
 */
const fs = require('node:fs');
const path = require('node:path');
const { cleanStoreText, contactHints } = require('./rebrand');

const ROOT = path.resolve(__dirname, '..', '..');
const CODES_FILE = path.join(__dirname, '.cache', 'rebranded-codes.txt');

/** Cột chữ của bảng products có thể nhắc tên cửa hàng nguồn. */
const TEXT_COLUMNS = [
  'name',
  'name_en',
  'short_description',
  'description',
  'benefits',
  'usage_instructions',
  'ingredients',
];

/**
 * Các cột đổi của một dòng.
 * @returns { [cột]: chữ mới } chỉ gồm cột có thay đổi (rỗng khi dòng không nhắc tên cửa hàng nguồn)
 */
const rebrandChanges = (row) => {
  const changes = {};
  for (const column of TEXT_COLUMNS) {
    const value = row[column];
    if (typeof value !== 'string') continue;
    const next = cleanStoreText(value);
    if (next !== value) changes[column] = next;
  }
  return changes;
};

/** Gộp hai danh sách mã SP, bỏ trùng, bỏ ô trống, xếp theo mã. */
const mergeCodes = (...lists) => [...new Set(lists.flat().map((code) => String(code).trim()))].filter(Boolean).sort();

const main = async () => {
  const dryRun = process.argv.includes('--dry-run');
  if (!process.env.CATALOG_DB_PASSWORD && fs.existsSync(path.join(ROOT, '.env'))) {
    process.loadEnvFile(path.join(ROOT, '.env'));
  }
  const { Client } = require('pg');
  const client = new Client({
    host: process.env.CATALOG_DB_HOST || 'localhost',
    port: Number(process.env.CATALOG_DB_PORT) || 5432,
    user: process.env.CATALOG_DB_USERNAME,
    password: process.env.CATALOG_DB_PASSWORD,
    database: process.env.CATALOG_DB_NAME,
  });
  await client.connect();

  try {
    const { rows } = await client.query(`SELECT code, ${TEXT_COLUMNS.join(', ')} FROM products ORDER BY code`);
    const perColumn = Object.fromEntries(TEXT_COLUMNS.map((column) => [column, 0]));
    const changed = [];
    const contacts = { phone: [], address: [] };
    for (const row of rows) {
      const changes = rebrandChanges(row);
      if (Object.keys(changes).length === 0) continue;
      Object.keys(changes).forEach((column) => (perColumn[column] += 1));
      changed.push({ code: row.code, changes });
    }
    // Thông tin liên hệ còn sót sau khi lọc, trên giá trị cuối cùng của mọi dòng.
    const changesByCode = new Map(changed.map((item) => [item.code, item.changes]));
    for (const row of rows) {
      const final = changesByCode.get(row.code) ?? {};
      const texts = TEXT_COLUMNS.map((column) => final[column] ?? row[column]).filter(
        (value) => typeof value === 'string',
      );
      new Set(texts.flatMap(contactHints)).forEach((hint) => contacts[hint].push(row.code));
    }

    console.log(`${rows.length} sản phẩm, ${changed.length} sản phẩm có chữ đổi.`);
    for (const [column, count] of Object.entries(perColumn)) console.log(`  ${column}: ${count}`);
    const sample = (list) =>
      `${list.length}${list.length ? ` (${list.slice(0, 8).join(', ')}${list.length > 8 ? ', …' : ''})` : ''}`;
    console.log(`  còn số điện thoại sau khi lọc: ${sample(contacts.phone)}`);
    console.log(`  còn địa chỉ chi nhánh sau khi lọc: ${sample(contacts.address)}`);

    if (dryRun) {
      console.log('Chạy thử: không ghi database.');
      return;
    }

    await client.query('BEGIN');
    for (const { code, changes } of changed) {
      const columns = Object.keys(changes);
      await client.query(
        `UPDATE products SET ${columns.map((column, index) => `${column} = $${index + 2}`).join(', ')} WHERE code = $1`,
        [code, ...columns.map((column) => changes[column])],
      );
    }
    await client.query('COMMIT');
    fs.mkdirSync(path.dirname(CODES_FILE), { recursive: true });
    const previous = fs.existsSync(CODES_FILE) ? fs.readFileSync(CODES_FILE, 'utf8').split(',') : [];
    const codes = mergeCodes(
      previous,
      changed.map((item) => item.code),
    );
    fs.writeFileSync(CODES_FILE, codes.join(',') + '\n');
    console.log(
      `Đã cập nhật ${changed.length} sản phẩm; ${path.relative(ROOT, CODES_FILE)} có ${codes.length} mã (gộp các lần chạy).`,
    );
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw error;
  } finally {
    await client.end();
  }
};

if (require.main === module) {
  main().catch((error) => {
    console.error(`Đổi tên cửa hàng thất bại: ${error.message}`);
    process.exit(1);
  });
}

module.exports = { mergeCodes, rebrandChanges, TEXT_COLUMNS };
