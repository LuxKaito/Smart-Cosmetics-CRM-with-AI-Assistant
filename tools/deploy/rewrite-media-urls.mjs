// Đổi địa chỉ gốc nằm trong dữ liệu đã lưu (URL ảnh, link) sau khi chuyển dữ liệu từ máy local lên máy chủ.
//
// URL tệp tải lên được dựng lúc tải (`${BFF_PUBLIC_URL}/api/v1/files/<mã tệp>`, apps/media/.../storage-driver.util.ts)
// rồi lưu NGUYÊN VĂN vào các bảng (ảnh sản phẩm, banner, bài viết, ảnh đại diện, hoá đơn PDF…). Dữ liệu tạo trên máy
// local vì thế mang `http://localhost:3300`; tệp vẫn nằm trên R2, chỉ cần đổi phần gốc của URL.
//
//   node tools/deploy/rewrite-media-urls.mjs --from http://localhost:3300 --to https://luxberry.id.vn [--dry-run]
//   node tools/deploy/rewrite-media-urls.mjs --from http://localhost:3000 --to https://luxberry.id.vn [--dry-run]
//
// Tuỳ chọn:
//   --dry-run         chạy y như thật rồi ROLLBACK, in đúng số dòng sẽ đổi
//   --db a,b          chỉ các database này (catalog, order, user-access, booking, chatbot); mặc định bốn database dịch vụ
//   --with-chatbot    thêm database của chatbot (CHATBOT_DB_*, role app_rw). Link sản phẩm bên chatbot nên ghi lại bằng
//                     `docker exec cosmetics-ai-bridge node main.js resync-products` (cập nhật cả knowledge graph)
//
// - Cột được tìm qua information_schema: text, varchar, char, json, jsonb, mảng text / varchar của mọi bảng thường
//   (bỏ cột sinh tự động). keycloak_db KHÔNG nằm trong phạm vi (dùng tools/deploy/keycloak-prod-urls.mjs).
// - Chỉ khớp khi ngay sau --from không phải chữ, số, dấu chấm hay gạch nối: `http://localhost:3300` không khớp
//   `http://localhost:33000`.
// - Mỗi database một transaction; cột lỗi (không đủ quyền, vượt độ dài varchar) được bỏ qua bằng SAVEPOINT và in ra,
//   khi đó database đó KHÔNG được commit (mã thoát 1).
// - Kết nối: biến môi trường <PREFIX>_DB_HOST/PORT/NAME/USERNAME/PASSWORD; thiếu thì đọc .env.production rồi .env ở gốc
//   repo. Trên máy chủ chạy trong container bff (đã có biến và thư viện `pg`); ở đó tên `postgres` trỏ sang PostgreSQL
//   của chatbot nên chỉ thẳng PostgreSQL của backend bằng tên container (như DB_HOST_ENV trong tools/deploy/_lib.sh):
//     docker compose -f docker-compose.prod.yaml --env-file .env.production run --rm --no-deps -T \
//       -e CATALOG_DB_HOST=cosmetics-postgres -e ORDER_DB_HOST=cosmetics-postgres \
//       -e USER_ACCESS_DB_HOST=cosmetics-postgres -e BOOKING_DB_HOST=cosmetics-postgres \
//       -v "$PWD/tools/deploy:/app/deploy-tools:ro" bff node deploy-tools/rewrite-media-urls.mjs --from ... --to ...
// Không in mật khẩu. Sau khi chạy thật: bộ đệm Redis của catalog tự hết hạn sau REDIS_TTL_SECONDS (300 giây).
import { existsSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const ROOT = resolve(import.meta.dirname, '..', '..');

/** Database của từng dịch vụ: tên dùng ở --db và tiền tố biến môi trường. */
export const DATABASES = [
  { name: 'catalog', prefix: 'CATALOG_DB' },
  { name: 'order', prefix: 'ORDER_DB' },
  { name: 'user-access', prefix: 'USER_ACCESS_DB' },
  { name: 'booking', prefix: 'BOOKING_DB' },
  { name: 'chatbot', prefix: 'CHATBOT_DB', optional: true },
];

// ---------- hàm thuần ----------

/** Đọc tham số dòng lệnh. Ném lỗi khi thiếu --from / --to hoặc hai giá trị giống nhau. */
export const parseArgs = (argv) => {
  const valueOf = (flag) => {
    const index = argv.indexOf(flag);
    return index >= 0 ? argv[index + 1] : undefined;
  };
  const trim = (value) => (value ?? '').trim().replace(/\/+$/, '');
  const from = trim(valueOf('--from'));
  const to = trim(valueOf('--to'));
  if (!from || !to || from.startsWith('--') || to.startsWith('--')) {
    throw new Error(
      'Dùng: rewrite-media-urls.mjs --from <gốc cũ> --to <gốc mới> [--dry-run] [--db a,b] [--with-chatbot]',
    );
  }
  if (from === to) throw new Error('--from và --to giống nhau: không có gì để đổi.');
  const only = (valueOf('--db') ?? '')
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean);
  const unknown = only.filter((name) => !DATABASES.some((database) => database.name === name));
  if (unknown.length) throw new Error(`--db không hợp lệ: ${unknown.join(', ')}`);
  return { from, to, dryRun: argv.includes('--dry-run'), only, withChatbot: argv.includes('--with-chatbot') };
};

/** Database sẽ xử lý theo tham số: --db thắng; không có thì bốn database dịch vụ (+ chatbot khi --with-chatbot). */
export const selectDatabases = ({ only, withChatbot }) =>
  only.length
    ? DATABASES.filter((database) => only.includes(database.name))
    : DATABASES.filter((database) => !database.optional || withChatbot);

/** Thoát ký tự đặc biệt của biểu thức chính quy PostgreSQL (ARE). */
export const escapeRegex = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Mẫu khớp gốc cũ, không ăn sang host / cổng dài hơn (`…:3300` không khớp `…:33000`, `a.vn` không khớp `a.vn.evil`). */
export const boundaryPattern = (from) => `${escapeRegex(from)}(?![A-Za-z0-9.-])`;

/** Chuỗi thay thế của regexp_replace: dấu \ có nghĩa đặc biệt (\1, \&) nên phải nhân đôi. */
export const escapeReplacement = (text) => text.replace(/\\/g, '\\\\');

const quoteIdent = (name) => `"${String(name).replace(/"/g, '""')}"`;

/** Nhóm kiểu cột mà script xử lý được; null = bỏ qua. */
export const columnKind = ({ data_type: dataType, udt_name: udtName }) => {
  if (dataType === 'text' || dataType === 'character varying' || dataType === 'character') return 'text';
  if (dataType === 'json' || dataType === 'jsonb') return dataType;
  if (dataType === 'ARRAY' && (udtName === '_text' || udtName === '_varchar')) return 'array';
  return null;
};

/**
 * Câu UPDATE cho một cột; $1 = mẫu khớp (boundaryPattern), $2 = chuỗi thay thế (escapeReplacement).
 * json / jsonb: thay trên dạng chữ rồi ép lại kiểu. Mảng: thay từng phần tử, giữ thứ tự.
 */
export const buildUpdateSql = (column) => {
  const table = `${quoteIdent(column.table_schema)}.${quoteIdent(column.table_name)}`;
  const name = quoteIdent(column.column_name);
  const kind = columnKind(column);
  if (kind === 'text') {
    return `UPDATE ${table} SET ${name} = regexp_replace(${name}, $1, $2, 'g') WHERE ${name} ~ $1`;
  }
  if (kind === 'json' || kind === 'jsonb') {
    return `UPDATE ${table} SET ${name} = regexp_replace(${name}::text, $1, $2, 'g')::${kind} WHERE ${name}::text ~ $1`;
  }
  if (kind === 'array') {
    const cast = column.udt_name === '_varchar' ? 'character varying[]' : 'text[]';
    return (
      `UPDATE ${table} SET ${name} = (SELECT array_agg(regexp_replace(elem, $1, $2, 'g') ORDER BY ord) ` +
      `FROM unnest(${name}) WITH ORDINALITY AS items(elem, ord))::${cast} ` +
      `WHERE array_to_string(${name}, ' ') ~ $1`
    );
  }
  throw new Error(`Kiểu cột không hỗ trợ: ${column.data_type}`);
};

/** Cột chữ / JSON / mảng chữ của mọi bảng thường ngoài schema hệ thống, bỏ cột sinh tự động. */
export const COLUMNS_SQL = `
  SELECT c.table_schema, c.table_name, c.column_name, c.data_type, c.udt_name
  FROM information_schema.columns c
  JOIN information_schema.tables t ON t.table_schema = c.table_schema AND t.table_name = c.table_name
  WHERE t.table_type = 'BASE TABLE'
    AND c.table_schema NOT IN ('pg_catalog', 'information_schema')
    AND c.is_generated = 'NEVER'
    AND (c.data_type IN ('text', 'character varying', 'character', 'json', 'jsonb')
         OR (c.data_type = 'ARRAY' AND c.udt_name IN ('_text', '_varchar')))
  ORDER BY c.table_schema, c.table_name, c.ordinal_position`;

/** Đọc file env kiểu KEY=VALUE (bỏ chú thích cuối dòng và dấu nháy bao quanh). */
export const parseEnv = (text) => {
  const values = {};
  for (const line of text.split(/\r?\n/)) {
    const match = /^\s*([A-Z][A-Z0-9_]*)\s*=\s*(.*)$/.exec(line);
    if (match)
      values[match[1]] = match[2]
        .replace(/\s+#.*$/, '')
        .trim()
        .replace(/^["']|["']$/g, '');
  }
  return values;
};

// ---------- chạy ----------

const loadEnv = () => {
  const fromFiles = {};
  // Tệp đứng sau không ghi đè tệp đứng trước: .env.production (máy chủ) được ưu tiên hơn .env (máy local).
  for (const file of ['.env.production', '.env']) {
    const path = resolve(ROOT, file);
    if (!existsSync(path)) continue;
    for (const [key, value] of Object.entries(parseEnv(readFileSync(path, 'utf8')))) {
      if (!(key in fromFiles)) fromFiles[key] = value;
    }
  }
  return { ...fromFiles, ...process.env };
};

const rewriteDatabase = async (Client, env, database, options) => {
  const get = (key) => env[`${database.prefix}_${key}`];
  if (!get('NAME') || !get('USERNAME')) {
    console.log(`\n■ ${database.name}: thiếu ${database.prefix}_NAME / ${database.prefix}_USERNAME, bỏ qua`);
    return { changed: 0, failed: database.optional ? 0 : 1 };
  }
  const client = new Client({
    host: get('HOST') || 'localhost',
    port: Number(get('PORT')) || 5432,
    user: get('USERNAME'),
    password: get('PASSWORD'),
    database: get('NAME'),
  });
  await client.connect();
  console.log(`\n■ ${database.name}: ${get('NAME')} @ ${get('HOST') || 'localhost'}:${Number(get('PORT')) || 5432}`);
  const pattern = boundaryPattern(options.from);
  const replacement = escapeReplacement(options.to);
  let changed = 0;
  let failed = 0;
  try {
    await client.query('BEGIN');
    const { rows: columns } = await client.query(COLUMNS_SQL);
    for (const column of columns) {
      const label = `${column.table_schema === 'public' ? '' : `${column.table_schema}.`}${column.table_name}.${column.column_name}`;
      await client.query('SAVEPOINT rewrite_column');
      try {
        const result = await client.query(buildUpdateSql(column), [pattern, replacement]);
        await client.query('RELEASE SAVEPOINT rewrite_column');
        if (result.rowCount) {
          changed += result.rowCount;
          console.log(`  ${label}: ${result.rowCount} dòng`);
        }
      } catch (error) {
        await client.query('ROLLBACK TO SAVEPOINT rewrite_column');
        failed += 1;
        console.error(`  ✗ ${label}: ${error.message}`);
      }
    }
    if (options.dryRun) {
      await client.query('ROLLBACK');
      console.log(`  → ${changed} dòng SẼ đổi trong ${columns.length} cột đã quét (dry-run, đã ROLLBACK)`);
    } else if (failed) {
      await client.query('ROLLBACK');
      console.error(`  → ${failed} cột lỗi: KHÔNG ghi gì vào ${database.name} (đã ROLLBACK)`);
    } else {
      await client.query('COMMIT');
      console.log(`  → đã đổi ${changed} dòng trong ${columns.length} cột đã quét`);
    }
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw error;
  } finally {
    await client.end();
  }
  return { changed, failed };
};

const main = async () => {
  const options = parseArgs(process.argv.slice(2));
  const env = loadEnv();
  // `pg` là gói CommonJS của backend: lấy qua require để chạy được cả ở gốc repo lẫn trong container (/app/node_modules).
  const { Client } = createRequire(import.meta.url)('pg');
  console.log(`Đổi "${options.from}" → "${options.to}"${options.dryRun ? '  (dry-run: không ghi)' : ''}`);
  let changed = 0;
  let failed = 0;
  for (const database of selectDatabases(options)) {
    try {
      const result = await rewriteDatabase(Client, env, database, options);
      changed += result.changed;
      failed += result.failed;
    } catch (error) {
      failed += 1;
      console.error(`  ✗ ${database.name}: ${error.message}`);
    }
  }
  console.log(`\nTổng: ${changed} dòng ${options.dryRun ? 'sẽ đổi' : 'đã đổi'}${failed ? `, ${failed} lỗi` : ''}.`);
  process.exit(failed ? 1 : 0);
};

// Chỉ chạy khi được gọi trực tiếp (file test import các hàm thuần). So không phân biệt hoa thường: Windows viết ký tự ổ đĩa
// khi hoa khi thường.
const invoked = process.argv[1] ? pathToFileURL(resolve(process.argv[1])).href.toLowerCase() : '';
if (invoked === import.meta.url.toLowerCase()) {
  main().catch((error) => {
    console.error(`✗ ${error.message}`);
    process.exit(1);
  });
}
