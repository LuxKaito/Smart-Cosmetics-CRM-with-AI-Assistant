/**
 * Bộ dữ liệu mà các lệnh nạp (user-access:seed, catalog:seed, order:seed) và chatbot dùng. Có hai loại, cùng định dạng
 * (`manifest.json` ghi phiên bản, số bản ghi, sha256 từng tệp; bảng là NDJSON, mỗi dòng một bản ghi, có thể gzip):
 *
 *  - Bộ dữ liệu thử `tools/seed/sample-data/` (CÓ trong git): vài chục sản phẩm, khách, đơn tự soạn, không có nội dung
 *    lấy từ trang khác. Ai clone repo về cũng nạp được ngay. Sinh lại bằng `npx nx run catalog:sample-data`.
 *  - Bộ dữ liệu đầy đủ `data/seed-data/<phiên bản>/` (KHÔNG có trong git, cả thư mục `data/` bị gitignore vì có nội dung
 *    crawl): xuất từ database bằng `npx nx run catalog:seed-data-export -- --version vYYYY.MM.DD`. Đổi dữ liệu thì xuất
 *    phiên bản mới; các lệnh nạp dùng phiên bản mới nhất có trên máy.
 *
 * Lệnh nạp phải ghi rõ bộ nào, không tự đoán: `--sample` (bộ dữ liệu thử) hoặc `--full` (bộ đầy đủ, phiên bản mới nhất
 * trong `data/seed-data/`; `--version vYYYY.MM.DD` để chọn phiên bản cũ hơn; đổi thư mục bằng `SEED_DATA_DIR`). Máy không
 * có bộ đầy đủ thì `--full` báo lỗi, không chuyển sang bộ thử.
 *   npm run seed:sample      = user-access:seed, catalog:seed, order:seed với --sample
 *   npm run seed:full        = như trên với --full
 * Tệp crawl gốc (bài viết, ảnh banner, logo, icon danh mục) để ở `data/crawl/`; không có thì các lệnh nạp nội dung bỏ qua.
 *
 * Xem các bộ dữ liệu trên máy: `npx nx run catalog:seed-data` (thêm `-- --sample` / `-- --full` để kiểm một bộ).
 */
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');

const VERSION_PATTERN = /^v\d{4}\.\d{2}\.\d{2}(?:[.-][0-9A-Za-z]+)?$/;

const ROOT = path.resolve(__dirname, '..', '..');
/** Bộ dữ liệu thử, có trong git. */
const SAMPLE_DIR = path.join(__dirname, 'sample-data');
/** Tệp crawl gốc để trên máy (gitignore). */
const CRAWL_DIR = path.join(ROOT, 'data', 'crawl');

const loadEnv = () => {
  const file = path.join(ROOT, '.env');
  if (!fs.existsSync(file)) return;
  for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
    const match = /^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/.exec(line);
    if (match && process.env[match[1]] === undefined) process.env[match[1]] = match[2].replace(/^["']|["']$/g, '');
  }
};

/** Thư mục chứa các phiên bản đầy đủ. */
const fullRoot = () => path.resolve(ROOT, process.env.SEED_DATA_DIR || path.join('data', 'seed-data'));

const sha256Of = (buffer) => crypto.createHash('sha256').update(buffer).digest('hex');

/** Đường dẫn tệp trong manifest phải nằm trong thư mục bộ dữ liệu (không có `..`, không tuyệt đối). */
const safeRelative = (file) => {
  const normalized = path.posix.normalize(String(file ?? ''));
  if (
    !file ||
    normalized === '.' ||
    normalized.startsWith('..') ||
    path.posix.isAbsolute(normalized) ||
    normalized.includes('\\')
  )
    throw new Error(`Tên tệp không hợp lệ trong manifest: ${file}`);
  return normalized;
};

/** Các tệp hỏng hoặc thiếu so với manifest. */
const invalidFiles = (dir, manifest) =>
  manifest.files
    .filter((entry) => {
      const file = path.join(dir, safeRelative(entry.path));
      return !fs.existsSync(file) || sha256Of(fs.readFileSync(file)) !== entry.sha256;
    })
    .map((entry) => entry.path);

const writeAtomic = (file, buffer) => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const temp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(temp, buffer);
  fs.renameSync(temp, file);
};

const readManifest = (dir) => {
  const file = path.join(dir, 'manifest.json');
  return fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : null;
};

/** Các phiên bản đầy đủ có trên máy (thư mục có manifest.json), cũ trước mới sau. */
const fullVersions = (root = fullRoot()) =>
  fs.existsSync(root)
    ? fs
        .readdirSync(root, { withFileTypes: true })
        .filter((entry) => entry.isDirectory() && VERSION_PATTERN.test(entry.name))
        .filter((entry) => fs.existsSync(path.join(root, entry.name, 'manifest.json')))
        .map((entry) => entry.name)
        .sort((a, b) => a.localeCompare(b, 'en', { numeric: true }))
    : [];

const USAGE = 'Chọn bộ dữ liệu: --sample (bộ dữ liệu thử, có trong git) hoặc --full (bộ đầy đủ trong data/seed-data/).';

/**
 * Lựa chọn bộ dữ liệu trên dòng lệnh: `--sample`, `--full`, `--version <phiên bản>` (= --full đúng phiên bản đó).
 * Tham số khác (vd. --overwrite) bỏ qua để lệnh tự đọc.
 * @returns {{ kind: 'sample' | 'full', version: string | null }}
 */
const datasetChoice = (argv) => {
  let kind = null;
  let version = null;
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    const next = arg === '--sample' ? 'sample' : arg === '--full' ? 'full' : null;
    if (arg === '--version') version = argv[++i] ?? '';
    else if (arg.startsWith('--version=')) version = arg.slice('--version='.length);
    if (next && kind && kind !== next) throw new Error(`Chỉ chọn một: --sample hoặc --full. ${USAGE}`);
    if (next) kind = next;
  }
  if (version !== null) {
    if (kind === 'sample') throw new Error('--version chỉ dùng với bộ đầy đủ (--full).');
    if (!VERSION_PATTERN.test(version)) throw new Error(`Phiên bản không hợp lệ: ${version} (dạng vYYYY.MM.DD)`);
    kind = 'full';
  }
  if (!kind) throw new Error(USAGE);
  return { kind, version };
};

/** Thư mục của bộ dữ liệu được chọn: bộ thử, hoặc bộ đầy đủ (phiên bản chỉ định, không thì mới nhất). */
const resolveDataset = ({ kind, version = null }) => {
  if (kind === 'sample') return { dir: SAMPLE_DIR, sample: true };
  const root = fullRoot();
  const chosen = version ?? fullVersions(root).at(-1);
  if (!chosen)
    throw new Error(
      `Máy này chưa có bộ dữ liệu đầy đủ ở ${path.relative(ROOT, root) || root}. Dùng --sample (bộ dữ liệu thử), ` +
        'hoặc chép thư mục phiên bản từ máy đang có, hoặc xuất từ database: ' +
        '`npx nx run catalog:seed-data-export -- --version vYYYY.MM.DD`.',
    );
  return { dir: path.join(root, chosen), sample: false };
};

/**
 * Bộ dữ liệu được chọn, đã kiểm đủ tệp và đúng sha256 theo manifest.
 * @param choice kết quả của datasetChoice
 * @returns {{ dir: string, manifest: object, sample: boolean }}
 */
const ensureDataset = async (choice) => {
  loadEnv();
  const { dir, sample } = resolveDataset(choice);
  const where = path.relative(ROOT, dir) || dir;
  const manifest = readManifest(dir);
  if (!manifest) throw new Error(`Không có bộ dữ liệu ở ${where} (thiếu manifest.json).`);
  if (!sample && manifest.version !== path.basename(dir))
    throw new Error(`${where}/manifest.json ghi phiên bản ${manifest.version}, cần ${path.basename(dir)}.`);
  const bad = invalidFiles(dir, manifest);
  if (bad.length)
    throw new Error(
      `Bộ dữ liệu ${manifest.version} thiếu hoặc hỏng ${bad.length} tệp (${bad.slice(0, 3).join(', ')}) ở ${where}.`,
    );
  return { dir, manifest, sample };
};

/** Đọc một tệp NDJSON (có thể gzip) của bộ dữ liệu thành mảng. */
const readNdjson = (dir, file) => {
  let buffer = fs.readFileSync(path.join(dir, safeRelative(file)));
  if (file.endsWith('.gz')) buffer = zlib.gunzipSync(buffer);
  return buffer
    .toString('utf8')
    .split('\n')
    .filter((line) => line.trim())
    .map((line) => JSON.parse(line));
};

/** Đọc bảng `name` (vd. `shop/products`) theo manifest, dù tệp là `.ndjson` hay `.ndjson.gz`. */
const readTable = ({ dir, manifest }, name) => {
  const entry = manifest.files.find((file) => file.path === `${name}.ndjson` || file.path === `${name}.ndjson.gz`);
  if (!entry) throw new Error(`Bộ dữ liệu ${manifest.version} không có bảng ${name}`);
  return readNdjson(dir, entry.path);
};

/** Mảng bản ghi -> NDJSON (mỗi dòng một bản ghi, khoá giữ thứ tự), gzip khi tên tệp kết thúc bằng .gz. */
const toNdjson = (file, rows) => {
  const text = rows.map((row) => JSON.stringify(row)).join('\n') + (rows.length ? '\n' : '');
  return file.endsWith('.gz') ? zlib.gzipSync(Buffer.from(text, 'utf8'), { level: 9 }) : Buffer.from(text, 'utf8');
};

/** Tệp crawl gốc `data/crawl/<relative>` (bài viết, ảnh banner, icon danh mục); null khi máy không có. */
const crawlPath = (relative) => {
  const file = path.join(CRAWL_DIR, relative);
  return fs.existsSync(file) ? file : null;
};

const describe = ({ manifest, sample, dir }) =>
  `${sample ? 'Bộ dữ liệu thử' : 'Bộ dữ liệu đầy đủ'} ${manifest.version} (${path.relative(ROOT, dir) || dir})`;

/** Không tham số: liệt kê các bộ dữ liệu có trên máy. Có --sample / --full: kiểm bộ đó và in số bản ghi. */
const main = async () => {
  const argv = process.argv.slice(2);
  if (!argv.length) {
    loadEnv();
    const sample = readManifest(SAMPLE_DIR);
    console.log(`--sample: bộ dữ liệu thử ${sample?.version ?? '(không có)'} (${path.relative(ROOT, SAMPLE_DIR)})`);
    const versions = fullVersions();
    console.log(
      versions.length
        ? `--full:   bộ đầy đủ ${versions.at(-1)} (mới nhất)${versions.length > 1 ? `; bản cũ hơn: ${versions.slice(0, -1).join(', ')}` : ''}`
        : `--full:   chưa có bộ đầy đủ ở ${path.relative(ROOT, fullRoot())}`,
    );
    return;
  }
  const dataset = await ensureDataset(datasetChoice(argv));
  console.log(`${describe(dataset)}, tạo ${dataset.manifest.createdAt}`);
  for (const [name, count] of Object.entries(dataset.manifest.counts ?? {})) console.log(`  ${name}: ${count}`);
};

if (require.main === module) {
  main().catch((error) => {
    console.error(`LỖI: ${error.message}`);
    process.exitCode = 1;
  });
}

module.exports = {
  CRAWL_DIR,
  ROOT,
  SAMPLE_DIR,
  VERSION_PATTERN,
  crawlPath,
  datasetChoice,
  describe,
  ensureDataset,
  fullRoot,
  fullVersions,
  invalidFiles,
  loadEnv,
  readManifest,
  readNdjson,
  readTable,
  resolveDataset,
  safeRelative,
  sha256Of,
  toNdjson,
  writeAtomic,
};
