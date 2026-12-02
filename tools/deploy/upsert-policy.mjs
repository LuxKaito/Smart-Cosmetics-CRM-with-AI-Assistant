// Ghi MỘT bài chính sách (bảng posts của catalog_db, loại POLICY, trạng thái PUBLISHED) từ file Markdown: chưa có thì thêm,
// đã có thì GHI ĐÈ tiêu đề, tóm tắt, nội dung (kể cả bài quản trị viên đã sửa ở trang Nội dung). Dùng khi cần đưa một bài
// chính sách mới lên máy chủ mà không chạy lại cả seed-content.
//
//   node tools/deploy/upsert-policy.mjs <slug> <file Markdown> [--dry-run]
//   node tools/deploy/upsert-policy.mjs chinh-sach-bao-mat tools/seed/assets/policy-bao-mat.md --dry-run
//
// - Chuyển Markdown → HTML và câu SQL lấy từ tools/seed/catalog-content.js (toPolicyRow, seedPolicy với force): cùng kết
//   quả với `node tools/seed/catalog-content.js --force` cho đúng một bài. Markdown chỉ gồm `#` tiêu đề bài, `##` mục,
//   đoạn văn, dòng `- `. File không có dòng `# ` thì lấy tiêu đề của bài trong POLICIES, hoặc dừng nếu slug không có ở đó.
// - Slug nào cũng ghi được, nhưng frontend chỉ có trang cho: chinh-sach-doi-tra (/policies/returns),
//   chinh-sach-bao-mat (/policies/privacy).
// - --dry-run: chạy y như thật rồi ROLLBACK, in việc SẼ làm.
// - Kết nối: biến môi trường CATALOG_DB_HOST/PORT/NAME/USERNAME/PASSWORD; thiếu thì đọc .env.production rồi .env ở gốc
//   repo. Trên máy chủ chạy trong container bff (đã có biến và thư viện `pg`), từ thư mục gốc của repo backend; mount
//   thêm tools/seed vì script nạp catalog-content.js (tìm ở ../seed rồi ../seed-tools):
//     docker compose -f docker-compose.prod.yaml --env-file .env.production run --rm --no-deps -T -e CATALOG_DB_HOST=cosmetics-postgres \
//       -v "$PWD/tools/deploy:/app/deploy-tools:ro" -v "$PWD/tools/seed:/app/seed-tools:ro" \
//       bff node deploy-tools/upsert-policy.mjs chinh-sach-bao-mat seed-tools/data/policy-bao-mat.md --dry-run
//   (đường dẫn file Markdown tính từ /app trong container; bỏ --dry-run để ghi thật)
// Không in mật khẩu. Ghi đè KHÔNG đổi published_at của bài đã có (như seed); trang frontend đọc bài lúc chạy nên mở lại là thấy.
import { existsSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const ROOT = resolve(import.meta.dirname, '..', '..');
const require = createRequire(import.meta.url);

const USAGE = 'Dùng: upsert-policy.mjs <slug> <file Markdown> [--dry-run]';

// ---------- hàm thuần ----------

/** Đọc tham số dòng lệnh: hai tham số vị trí (slug, file) và --dry-run. Ném lỗi khi thiếu, thừa hoặc slug sai dạng. */
export const parseArgs = (argv) => {
  const flags = argv.filter((arg) => arg.startsWith('--'));
  const unknown = flags.filter((flag) => flag !== '--dry-run');
  if (unknown.length) throw new Error(`Tuỳ chọn không hợp lệ: ${unknown.join(', ')}. ${USAGE}`);
  const [slug, file, ...rest] = argv.filter((arg) => !arg.startsWith('--'));
  if (!slug || !file || rest.length) throw new Error(USAGE);
  if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(slug)) {
    throw new Error(`Slug không hợp lệ: "${slug}" (chỉ chữ thường không dấu, số, gạch nối).`);
  }
  return { slug, file, dryRun: flags.includes('--dry-run') };
};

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

/**
 * Dòng posts của bài chính sách `slug` từ Markdown, dựng bằng `toPolicyRow` của seed.
 * Ném lỗi khi Markdown không có nội dung, hoặc không có tiêu đề (thiếu dòng `# ` và slug không nằm trong POLICIES).
 */
export const buildPolicyRow = (seed, slug, markdown) => {
  const known = seed.POLICIES.find((policy) => policy.slug === slug);
  const row = seed.toPolicyRow(markdown, { slug, title: known?.title ?? '' });
  if (!row) throw new Error('File Markdown không có nội dung (cần ít nhất một mục ## hoặc một đoạn văn).');
  if (!row.title) throw new Error('File Markdown thiếu dòng tiêu đề "# …" và slug này không có tiêu đề mặc định.');
  return row;
};

// ---------- chạy ----------

/** Module seed: ../seed ở repo, ../seed-tools trong container (tools/seed được mount vào /app/seed-tools). */
const loadSeed = () => {
  const candidates = ['seed', 'seed-tools'].map((dir) => resolve(import.meta.dirname, '..', dir, 'catalog-content.js'));
  const found = candidates.find((file) => existsSync(file));
  if (!found) throw new Error(`Không thấy catalog-content.js (đã tìm: ${candidates.join(', ')}).`);
  return require(found);
};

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

const main = async () => {
  const options = parseArgs(process.argv.slice(2));
  const seed = loadSeed();
  const file = resolve(options.file);
  if (!existsSync(file)) throw new Error(`Không thấy file ${file}`);
  const row = buildPolicyRow(seed, options.slug, readFileSync(file, 'utf8'));
  const sections = (row.content.match(/<h2>/g) ?? []).length;
  console.log(
    `Bài chính sách "${row.title}" (slug ${row.slug}) từ ${file}: ${sections} mục, ${row.content.length} ký tự HTML` +
      (options.dryRun ? '  (dry-run: không ghi)' : ''),
  );

  const env = loadEnv();
  const get = (key) => env[`CATALOG_DB_${key}`];
  if (!get('NAME') || !get('USERNAME')) throw new Error('Thiếu CATALOG_DB_NAME / CATALOG_DB_USERNAME.');
  // `pg` là gói CommonJS của backend: lấy qua require để chạy được cả ở gốc repo lẫn trong container (/app/node_modules).
  const { Client } = require('pg');
  const client = new Client({
    host: get('HOST') || 'localhost',
    port: Number(get('PORT')) || 5432,
    user: get('USERNAME'),
    password: get('PASSWORD'),
    database: get('NAME'),
  });
  await client.connect();
  console.log(`■ catalog: ${get('NAME')} @ ${get('HOST') || 'localhost'}:${Number(get('PORT')) || 5432}`);
  try {
    await client.query('BEGIN');
    const existing = await client.query('SELECT id, type, status FROM posts WHERE slug = $1', [row.slug]);
    const current = existing.rows[0];
    if (current && current.type !== 'POLICY') {
      throw new Error(
        `Slug ${row.slug} đang thuộc bài loại ${current.type} (id ${current.id}): không ghi đè bài không phải chính sách.`,
      );
    }
    const written = await seed.seedPolicy(client, row, true);
    if (written !== 1) throw new Error(`Câu lệnh ghi ${written} dòng, cần đúng 1.`);
    const action = current ? `ghi đè bài id ${current.id} (trạng thái trước đó: ${current.status})` : 'thêm bài mới';
    if (options.dryRun) {
      await client.query('ROLLBACK');
      console.log(`  → SẼ ${action}, trạng thái PUBLISHED (dry-run, đã ROLLBACK)`);
    } else {
      await client.query('COMMIT');
      console.log(`  → đã ${action}, trạng thái PUBLISHED`);
    }
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw error;
  } finally {
    await client.end();
  }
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
