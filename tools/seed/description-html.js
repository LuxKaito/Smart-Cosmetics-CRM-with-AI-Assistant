/**
 * Mô tả đầy đủ dạng HTML (chữ xen ảnh minh hoạ) cho trang chi tiết sản phẩm, lấy từ trang nguồn lamthaocosmetics.vn
 * (cửa hàng Haravan: `GET <product_url>.js` trả JSON, trường `description` là HTML của phần mô tả).
 *
 * Chạy:  npx nx run catalog:seed-description-html [-- --dry-run] [-- --only=SP001888,SP000001] [-- --limit=N] [-- --refresh]
 * hoặc:  node tools/seed/description-html.js [--dry-run] [--only=…] [--limit=N] [--refresh] [thư mục chứa products.xlsx]
 *
 * - Ghi vào cột `products.description_html` (catalog_db), KHÔNG đổi cột `description` (chatbot dùng cột đó) và không
 *   đổi `updated_at`, nên không phát sự kiện sản phẩm hay đồng bộ lại chatbot.
 * - Ảnh giữ địa chỉ gốc trên cdn của Haravan (*.hstatic.net); không tải về.
 * - JSON trả về được lưu theo mã SP ở `tools/seed/.cache/lamthao-descriptions/` (không commit); chạy lại đọc từ đó,
 *   `--refresh` để tải lại. `--dry-run`: tải + lọc, in số liệu, không ghi database.
 * - Chỉ ghi khi trang nguồn trả 200 và JSON đọc được; lỗi mạng, 404 hay JSON hỏng thì giữ nguyên giá trị đang có.
 *
 * Cần dịch vụ catalog đã khởi động ít nhất một lần sau khi thêm cột (TypeORM synchronize tạo cột) và `catalog:seed`.
 */
const fs = require('node:fs');
const path = require('node:path');
const { normalizeImageSrc, sanitizeDescription } = require('./description-sanitize');
const { contactHints, mentionsSourceStore, rebrandHtml, stripSourceContactsHtml } = require('./rebrand');

const ROOT = path.resolve(__dirname, '..', '..');
const CACHE_DIR = path.join(__dirname, '.cache', 'lamthao-descriptions');
const USER_AGENT = 'LuxBerryCatalogSync/1.0 (+catalog seed; one-off description import)';
const CONCURRENCY = 4;
const TIMEOUT_MS = 20_000;
const MAX_RETRIES = 3;
const MAX_RETRY_WAIT_MS = 60_000;
/** Ít hơn số chữ cái / chữ số này thì coi như mô tả không có nội dung, lưu null. */
const MIN_TEXT_CHARS = 20;
const CHUNK = 200;

// ---------- hàm thuần ----------

/** Chữ của một đoạn HTML (bỏ thẻ, giải `&nbsp;`). */
const textOf = (html) =>
  String(html ?? '')
    .replace(/<[^>]*>/g, ' ')
    .replace(/&nbsp;|&#160;|\u00a0/gi, ' ')
    .replace(/&(?:amp|lt|gt|quot|#39);/g, ' ');

const hasMeaningfulText = (html) => (textOf(html).match(/[\p{L}\p{N}]/gu) ?? []).length >= MIN_TEXT_CHARS;

/**
 * Bỏ đoạn văn / tiêu đề rỗng: không có chữ cái hay chữ số nào và không có ảnh (ví dụ `<p>&nbsp;</p>`, `<p>####</p>`,
 * `<p><br></p>`). HTML đầu vào đã qua sanitize nên thẻ không có thuộc tính.
 */
const dropEmptyBlocks = (html) =>
  html.replace(/<(p|h2|h3|h4)>([\s\S]*?)<\/\1>/g, (block, _tag, inner) =>
    /<img\s/i.test(inner) || /[\p{L}\p{N}]/u.test(textOf(inner)) ? block : '',
  );

/** Bỏ `<br>` thừa ở đầu, cuối đoạn và gộp nhiều `<br>` liền nhau thành hai. */
const tidyBreaks = (html) =>
  html
    .replace(/<(p|li|h2|h3|h4|td|th)>(?:\s|<br \/>|<br>)+/g, '<$1>')
    .replace(/(?:\s|<br \/>|<br>)+<\/(p|li|h2|h3|h4|td|th)>/g, '</$1>')
    .replace(/(?:<br \/>\s*|<br>\s*){3,}/g, '<br /><br />');

/** Bỏ danh sách, bảng không còn mục nào sau khi lọc. */
const dropEmptyContainers = (html) => {
  let previous;
  let next = html;
  do {
    previous = next;
    next = next.replace(/<(ul|ol|li|tr|thead|tbody|table|blockquote|strong|b|em|i|u)>\s*<\/\1>/g, '');
  } while (next !== previous);
  return next;
};

/**
 * HTML mô tả của trang nguồn -> HTML an toàn để lưu: chỉ giữ các thẻ trong `DESCRIPTION_TAGS`, bỏ link (giữ chữ),
 * mọi `style`, `class`, thuộc tính sự kiện; ảnh chỉ giữ src (https *.hstatic.net), alt, width, height; đổi tên cửa hàng
 * nguồn và bỏ thông tin liên hệ của cửa hàng nguồn (`rebrand.js`); bỏ đoạn rỗng.
 * @returns HTML đã lọc, hoặc null khi không còn nội dung chữ đáng kể
 */
const sanitizeDescriptionHtml = (raw) => {
  if (typeof raw !== 'string' || !raw.trim()) return null;
  // Lọc lần đầu để các bước sau chỉ gặp thẻ trong danh sách, không thuộc tính (trừ ảnh).
  let html = sanitizeDescription(raw.normalize('NFC'));
  html = stripSourceContactsHtml(rebrandHtml(html));
  html = dropEmptyContainers(dropEmptyBlocks(tidyBreaks(html)));
  html = html.replace(/>\s+</g, (gap) => (/\n/.test(gap) ? '>\n<' : gap));
  // BƯỚC CUỐI: lọc lại bằng đúng bộ lọc duy nhất, sau mọi bước sửa chữ bằng biểu thức chính quy.
  html = sanitizeDescription(html);
  return hasMeaningfulText(html) ? html : null;
};

/** Địa chỉ ảnh trong HTML đã lọc. */
const imageSources = (html) => [...String(html ?? '').matchAll(/<img\b[^>]*\bsrc="([^"]+)"/g)].map((match) => match[1]);

/** Địa chỉ JSON của trang sản phẩm Haravan: `<product_url>.js` (bỏ query, hash, dấu `/` cuối). */
const descriptionJsonUrl = (productUrl) => {
  const url = new URL(String(productUrl).trim());
  url.search = '';
  url.hash = '';
  url.pathname = `${url.pathname.replace(/\/+$/, '')}.js`;
  return url.href;
};

/** HTML mô tả trong JSON của Haravan (`description`, dự phòng `content`); không có thì chuỗi rỗng. */
const extractDescription = (json) => {
  if (!json || typeof json !== 'object') return '';
  if (typeof json.description === 'string' && json.description.trim()) return json.description;
  if (typeof json.content === 'string') return json.content;
  return '';
};

/** Số mili giây phải chờ theo header Retry-After (số giây hoặc ngày giờ HTTP); null khi không có / không đọc được. */
const retryAfterMs = (header, now = Date.now()) => {
  if (header === null || header === undefined || header === '') return null;
  const text = String(header).trim();
  if (/^\d+(\.\d+)?$/.test(text)) return Math.min(Number(text) * 1000, MAX_RETRY_WAIT_MS);
  const at = Date.parse(text);
  return Number.isFinite(at) ? Math.min(Math.max(at - now, 0), MAX_RETRY_WAIT_MS) : null;
};

/** Chờ trước lần thử thứ `attempt` (1, 2, 3): 1s, 2s, 4s. */
const backoffMs = (attempt) => 1000 * 2 ** (attempt - 1);

const parseArgs = (argv) => {
  const options = { dryRun: false, refresh: false, only: null, limit: null, seedDir: null };
  for (const arg of argv) {
    if (arg === '--dry-run') options.dryRun = true;
    else if (arg === '--refresh') options.refresh = true;
    else if (arg.startsWith('--only=')) {
      options.only = arg
        .slice('--only='.length)
        .split(',')
        .map((code) => code.trim().toUpperCase())
        .filter(Boolean);
    } else if (arg.startsWith('--limit=')) {
      const limit = Number(arg.slice('--limit='.length));
      if (!Number.isInteger(limit) || limit <= 0) throw new Error(`--limit không hợp lệ: ${arg}`);
      options.limit = limit;
    } else if (arg.startsWith('--')) throw new Error(`Không hiểu tham số ${arg}`);
    else options.seedDir = arg;
  }
  return options;
};

// ---------- tải trang nguồn ----------

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const cacheFile = (code) => path.join(CACHE_DIR, `${code}.json`);

/**
 * Tải JSON của một sản phẩm. Thử lại tối đa 3 lần khi lỗi mạng, hết giờ, 429 hay 5xx (theo Retry-After nếu có).
 * @returns { status: 'ok', json, raw } | { status: 'not-found' } | { status: 'error', message }
 */
const fetchDescriptionJson = async (url) => {
  let lastError = 'không rõ';
  for (let attempt = 0; attempt <= MAX_RETRIES; attempt += 1) {
    let wait = attempt === 0 ? 0 : backoffMs(attempt);
    try {
      const response = await fetch(url, {
        headers: { 'User-Agent': USER_AGENT, Accept: 'application/json' },
        signal: AbortSignal.timeout(TIMEOUT_MS),
        redirect: 'follow',
      });
      if (response.status === 404) return { status: 'not-found' };
      if (response.ok) {
        const raw = await response.text();
        try {
          return { status: 'ok', json: JSON.parse(raw), raw };
        } catch {
          return { status: 'error', message: 'JSON không đọc được' };
        }
      }
      lastError = `HTTP ${response.status}`;
      if (response.status !== 429 && response.status < 500) return { status: 'error', message: lastError };
      const hinted = retryAfterMs(response.headers.get('retry-after'));
      if (hinted !== null) wait = Math.max(hinted, backoffMs(attempt + 1));
      else wait = backoffMs(attempt + 1);
    } catch (error) {
      lastError = error.name === 'TimeoutError' ? 'hết giờ' : error.message;
      wait = backoffMs(attempt + 1);
    }
    if (attempt < MAX_RETRIES) await sleep(wait);
  }
  return { status: 'error', message: lastError };
};

/** JSON của sản phẩm: đọc cache nếu có (trừ khi `refresh`), không thì tải và lưu cache khi thành công. */
const loadJson = async (product, refresh) => {
  const file = cacheFile(product.code);
  if (!refresh && fs.existsSync(file)) {
    try {
      return { status: 'ok', json: JSON.parse(fs.readFileSync(file, 'utf8')), cached: true };
    } catch {
      // cache hỏng: tải lại
    }
  }
  const result = await fetchDescriptionJson(descriptionJsonUrl(product.product_url));
  if (result.status === 'ok') fs.writeFileSync(file, result.raw);
  return { ...result, cached: false };
};

const runPool = async (items, worker, concurrency) => {
  let next = 0;
  const runners = Array.from({ length: Math.min(concurrency, items.length) }, async () => {
    while (next < items.length) {
      const index = next;
      next += 1;
      await worker(items[index], index);
    }
  });
  await Promise.all(runners);
};

// ---------- ghi database ----------

const writeDescriptions = async (rows) => {
  const { Client } = require('pg');
  const client = new Client({
    host: process.env.CATALOG_DB_HOST || 'localhost',
    port: Number(process.env.CATALOG_DB_PORT) || 5432,
    user: process.env.CATALOG_DB_USERNAME,
    password: process.env.CATALOG_DB_PASSWORD,
    database: process.env.CATALOG_DB_NAME,
  });
  await client.connect();
  let updated = 0;
  let matched = 0;
  try {
    await client.query('BEGIN');
    for (let start = 0; start < rows.length; start += CHUNK) {
      const chunk = rows.slice(start, start + CHUNK);
      const codes = chunk.map((row) => row.code);
      const found = await client.query('SELECT count(*)::int AS n FROM products WHERE code = ANY($1::text[])', [codes]);
      matched += found.rows[0].n;
      const result = await client.query(
        `UPDATE products p SET description_html = v.html
           FROM unnest($1::text[], $2::text[]) AS v(code, html)
          WHERE p.code = v.code AND p.description_html IS DISTINCT FROM v.html`,
        [codes, chunk.map((row) => row.html)],
      );
      updated += result.rowCount;
    }
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    await client.end();
  }
  return { updated, matched };
};

const main = async () => {
  const options = parseArgs(process.argv.slice(2));
  if (!process.env.CATALOG_DB_PASSWORD && fs.existsSync(path.join(ROOT, '.env'))) {
    process.loadEnvFile(path.join(ROOT, '.env'));
  }

  const { assignCodes, readProducts, DEFAULT_SEED_DIR } = require('./catalog-products');
  const seedDir = path.resolve(options.seedDir || process.env.CATALOG_SEED_DIR || DEFAULT_SEED_DIR);
  const productsFile = path.join(seedDir, 'products.xlsx');
  if (!fs.existsSync(productsFile)) throw new Error(`Không thấy ${productsFile}`);

  let products = assignCodes(await readProducts(productsFile)).filter((row) => row.product_url);
  if (options.only) {
    const wanted = new Set(options.only);
    products = products.filter((row) => wanted.has(row.code));
    const missing = options.only.filter((code) => !products.some((row) => row.code === code));
    if (missing.length) console.log(`Không có trong tệp nguồn (hoặc thiếu product_url): ${missing.join(', ')}`);
  }
  if (options.limit) products = products.slice(0, options.limit);
  fs.mkdirSync(CACHE_DIR, { recursive: true });
  console.log(`${products.length} sản phẩm cần lấy mô tả${options.dryRun ? ' (chạy thử, không ghi database)' : ''}.`);

  const stats = {
    fetched: 0,
    cached: 0,
    notFound: [],
    errors: [],
    withHtml: 0,
    empty: [],
    withImages: 0,
    images: 0,
    droppedImages: 0,
    leftoverStoreName: [],
    contactHints: [],
  };
  const rows = [];
  let done = 0;

  await runPool(
    products,
    async (product) => {
      const result = await loadJson(product, options.refresh);
      done += 1;
      if (done % 200 === 0) console.log(`  … ${done}/${products.length}`);
      if (result.status === 'not-found') return stats.notFound.push(product.code);
      if (result.status === 'error') return stats.errors.push(`${product.code} (${result.message})`);
      if (result.cached) stats.cached += 1;
      else stats.fetched += 1;

      const raw = extractDescription(result.json);
      const html = sanitizeDescriptionHtml(raw);
      rows.push({ code: product.code, html });
      if (!html) return stats.empty.push(product.code);

      stats.withHtml += 1;
      const sources = imageSources(html);
      if (sources.length) stats.withImages += 1;
      stats.images += sources.length;
      stats.droppedImages += Math.max((raw.match(/<img\b/gi) ?? []).length - sources.length, 0);
      if (mentionsSourceStore(html)) stats.leftoverStoreName.push(product.code);
      const hints = contactHints(html.replace(/<[^>]*>/g, ' '));
      if (hints.length) stats.contactHints.push(`${product.code} (${hints.join('+')})`);
    },
    CONCURRENCY,
  );

  let write = { updated: 0, matched: 0 };
  if (!options.dryRun && rows.length) write = await writeDescriptions(rows);

  const sample = (list, n = 15) =>
    list.length ? `: ${list.slice(0, n).join(', ')}${list.length > n ? ', …' : ''}` : '';
  console.log('\nTổng kết');
  console.log(`  tải mới: ${stats.fetched}, đọc từ cache: ${stats.cached}`);
  console.log(`  có mô tả HTML: ${stats.withHtml}, rỗng (lưu null): ${stats.empty.length}${sample(stats.empty)}`);
  console.log(
    `  có ảnh: ${stats.withImages} sản phẩm, tổng ${stats.images} ảnh, bỏ ${stats.droppedImages} ảnh ngoài hstatic`,
  );
  console.log(`  không thấy trên trang nguồn (404): ${stats.notFound.length}${sample(stats.notFound)}`);
  console.log(`  lỗi: ${stats.errors.length}${sample(stats.errors)}`);
  console.log(`  còn sót tên cửa hàng nguồn: ${stats.leftoverStoreName.length}${sample(stats.leftoverStoreName)}`);
  console.log(`  có dấu hiệu hotline / địa chỉ sau khi bỏ: ${stats.contactHints.length}${sample(stats.contactHints)}`);
  if (options.dryRun) console.log('  chạy thử: không ghi database');
  else console.log(`  database: ${write.matched} mã khớp, cập nhật ${write.updated} dòng`);
};

if (require.main === module) {
  main().catch((error) => {
    console.error(`Lấy mô tả HTML thất bại: ${error.message}`);
    process.exit(1);
  });
}

module.exports = {
  backoffMs,
  descriptionJsonUrl,
  dropEmptyBlocks,
  extractDescription,
  hasMeaningfulText,
  imageSources,
  normalizeImageSrc,
  parseArgs,
  retryAfterMs,
  sanitizeDescriptionHtml,
};
