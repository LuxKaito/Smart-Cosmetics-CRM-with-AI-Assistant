/**
 * Ảnh trang trí giao diện của frontend (linh vật, ảnh banner mặc định...) không còn nằm trong `public/` của frontend:
 * script này tải chúng từ tools/seed/data/ui-images lên kho ảnh (R2, qua POST /media/upload) rồi ghi bảng tra
 * `src/lib/media/uiImages.json` vào frontend. Bảng tra ánh xạ đường dẫn cũ trong public (`/mascots/flash-sale-cat.png`)
 * sang mã tệp trên kho ảnh (`content/ui-flash-sale-cat-<chuỗi>.png`, tính từ route /files của BFF), không ghi địa chỉ
 * máy chủ: frontend tự ghép với NEXT_PUBLIC_API_URL (`uiImage()` trong src/lib/media/uiImage.ts).
 *
 * Chạy:  npx nx run catalog:seed-ui-images      (cần BFF, media đang chạy và tài khoản admin mẫu)
 * hoặc:  node tools/seed/ui-images-to-r2.js [--dry-run] [--force]
 *
 * Thư mục frontend: biến FRONTEND_DIR (mặc định ../Smart-Cosmetics-Frontend). Media đặt tên tệp ngẫu nhiên nên tải lại
 * luôn sinh tệp mới: ảnh đã có trong bảng tra với cùng mã băm SHA-256 thì bỏ qua; `--force` tải lại tất cả (ví dụ khi
 * đổi sang bucket mới). Bảng tra được ghi sau mỗi lần tải thành công, nên chạy lỗi giữa chừng rồi chạy lại không tải
 * trùng. Không in mật khẩu, cookie.
 *
 * Tệp nguồn đã thu nhỏ sẵn về khoảng 2 lần kích thước hiển thị lớn nhất và lưu WebP (ảnh BFF phát không qua bộ tối ưu
 * `next/image`, nên tải nguyên tệp). Thay ảnh: đặt tệp đã thu nhỏ vào SOURCE_DIR, sửa `source` rồi chạy lại.
 */
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..', '..');
const SOURCE_DIR = path.join(__dirname, 'data', 'ui-images');
/** Bảng tra trong repo frontend. */
const MANIFEST_FILE = path.join('src', 'lib', 'media', 'uiImages.json');
const MIME = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
};

/**
 * Ảnh cần đưa lên kho ảnh: đường dẫn cũ trong public của frontend (khoá của bảng tra, frontend gọi `uiImage()` bằng
 * khoá này), tệp nguồn (đường dẫn trong SOURCE_DIR) và thư mục trên kho ảnh (phải thuộc MEDIA_UPLOAD_FOLDERS của BFF).
 */
const UI_IMAGES = [
  // Linh vật mèo phía trên khối Flash Sale / Deal hot, và trong hộp mời đăng nhập.
  // Hiển thị rộng tối đa 230px: nguồn 460x420.
  { publicPath: '/mascots/flash-sale-cat.png', source: '/mascots/flash-sale-cat.webp', folder: 'content' },
  // Linh vật từng nhóm của khu "Chăm sóc toàn diện" trang chủ: ô 68px, nguồn nằm gọn trong 200x200.
  { publicPath: '/category-mascots/face-care.png', source: '/category-mascots/face-care.webp', folder: 'content' },
  { publicPath: '/category-mascots/makeup.png', source: '/category-mascots/makeup.webp', folder: 'content' },
  { publicPath: '/category-mascots/body-care.png', source: '/category-mascots/body-care.webp', folder: 'content' },
  { publicPath: '/category-mascots/hair-care.png', source: '/category-mascots/hair-care.webp', folder: 'content' },
  {
    publicPath: '/category-mascots/beauty-tools.png',
    source: '/category-mascots/beauty-tools.webp',
    folder: 'content',
  },
  // Ảnh mặc định của khu "Top sản phẩm bán chạy" khi admin chưa đặt banner vị trí BESTSELLER: rộng tối đa 390px,
  // nguồn rộng 780px.
  {
    publicPath: '/banner/top-selling-luxberry.png',
    source: '/banner/top-selling-luxberry.webp',
    folder: 'banners',
  },
];

const readEnv = () => {
  const env = { ...process.env };
  const file = path.join(ROOT, '.env');
  if (!fs.existsSync(file)) return env;
  for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
    const m = /^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/.exec(line);
    if (m && env[m[1]] === undefined) env[m[1]] = m[2].trim().replace(/^(["'])(.*)\1$/, '$2');
  }
  return env;
};

/** Mã băm SHA-256 (hex) của nội dung tệp. */
const sha256Of = (buffer) => crypto.createHash('sha256').update(buffer).digest('hex');

/** `/category-mascots/face-care.webp` -> `ui-category-mascots-face-care.webp` (media lấy phần tên làm tiền tố mã tệp). */
const uploadNameOf = (sourcePath) =>
  `ui-${sourcePath
    .replace(/^\/+/, '')
    .replace(/\.[^./]*$/, '')
    .replace(/[^A-Za-z0-9]+/g, '-')}${path.posix.extname(sourcePath).toLowerCase()}`;

/** Đường dẫn nguồn (`/mascots/x.webp`) -> tệp trong thư mục nguồn; chặn thoát khỏi thư mục bằng "..". */
const sourceFileOf = (sourceDir, sourcePath) => {
  if (typeof sourcePath !== 'string' || !sourcePath.startsWith('/') || sourcePath.startsWith('//')) return null;
  const file = path.resolve(sourceDir, `.${sourcePath}`);
  if (!file.startsWith(path.resolve(sourceDir) + path.sep)) return null;
  return file;
};

/** Mã tệp hợp lệ để ghép sau `/files/`: các đoạn chỉ gồm ký tự an toàn, không "..", không bắt đầu bằng "/". */
const isSafeFilePath = (value) =>
  typeof value === 'string' && /^[A-Za-z0-9][A-Za-z0-9_-]*(\/[A-Za-z0-9][A-Za-z0-9_-]*)*\.[a-z0-9]{2,5}$/.test(value);

/**
 * Chia danh sách ảnh thành cần tải / bỏ qua. `hashes` là mã băm hiện tại của từng tệp nguồn (theo publicPath).
 * Bỏ qua khi bảng tra đã có mục cùng mã băm và mã tệp hợp lệ, trừ khi `force`.
 */
const planUploads = (images, manifest, hashes, force = false) =>
  images.map((image) => {
    const entry = manifest?.[image.publicPath];
    const sha256 = hashes[image.publicPath];
    const upToDate = Boolean(entry && entry.sha256 === sha256 && isSafeFilePath(entry.path));
    return { ...image, sha256, action: upToDate && !force ? 'skip' : 'upload' };
  });

/** Bảng tra mới: ghi mục vừa tải, giữ mục khác; khoá sắp xếp để diff ổn định. */
const withEntry = (manifest, publicPath, entry) => {
  const next = { ...manifest, [publicPath]: entry };
  return Object.fromEntries(
    Object.keys(next)
      .sort()
      .map((key) => [key, next[key]]),
  );
};

/** Mã tệp do media trả về (`publicId`), kiểm lại với `url` (`.../files/<publicId>`). */
const filePathOf = (media) => {
  const publicId = media?.publicId;
  if (!isSafeFilePath(publicId)) throw new Error('Media trả về mã tệp không hợp lệ');
  if (typeof media.url === 'string' && !media.url.endsWith(`/files/${publicId}`))
    throw new Error(`URL media không khớp mã tệp ${publicId}`);
  return publicId;
};

const readManifest = (file) => {
  if (!fs.existsSync(file)) return {};
  const text = fs.readFileSync(file, 'utf8').trim();
  return text ? JSON.parse(text) : {};
};

const writeManifest = (file, manifest) => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, `${JSON.stringify(manifest, null, 4)}\n`);
};

const main = async () => {
  const dryRun = process.argv.includes('--dry-run');
  const force = process.argv.includes('--force');
  const env = readEnv();
  const frontendDir = path.resolve(env.FRONTEND_DIR || path.join(ROOT, '..', 'Smart-Cosmetics-Frontend'));
  if (!fs.existsSync(path.join(frontendDir, 'src')))
    throw new Error(`Không thấy ${frontendDir}/src (đặt FRONTEND_DIR)`);
  const manifestFile = path.join(frontendDir, MANIFEST_FILE);

  const hashes = {};
  for (const image of UI_IMAGES) {
    const file = sourceFileOf(SOURCE_DIR, image.source);
    if (!file || !fs.existsSync(file))
      throw new Error(`Không thấy tệp nguồn của ${image.publicPath} trong ${SOURCE_DIR}`);
    hashes[image.publicPath] = sha256Of(fs.readFileSync(file));
  }
  let manifest = readManifest(manifestFile);
  const plan = planUploads(UI_IMAGES, manifest, hashes, force);
  const pending = plan.filter((item) => item.action === 'upload');
  for (const item of plan.filter((entry) => entry.action === 'skip')) console.log(`bỏ qua (đã có) ${item.publicPath}`);

  if (dryRun || pending.length === 0) {
    for (const item of pending) console.log(`[thử] sẽ tải ${item.publicPath} -> thư mục ${item.folder}`);
    const skipped = plan.length - pending.length;
    console.log(
      dryRun ? `Chạy thử: sẽ tải ${pending.length} ảnh, bỏ qua ${skipped}.` : `Không có ảnh mới, bỏ qua ${skipped}.`,
    );
    return;
  }

  const api = `${(env.BFF_PUBLIC_URL || 'http://localhost:3300').replace(/\/+$/, '')}/${env.GLOBAL_PREFIX || 'api/v1'}`;
  if (!env.SEED_ADMIN_EMAIL || !env.SEED_ADMIN_PASSWORD)
    throw new Error('Thiếu SEED_ADMIN_EMAIL / SEED_ADMIN_PASSWORD trong .env');
  const login = await fetch(`${api}/auth/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email: env.SEED_ADMIN_EMAIL, password: env.SEED_ADMIN_PASSWORD }),
  });
  if (!login.ok) throw new Error(`Đăng nhập admin thất bại (${login.status})`);
  const cookie = login.headers
    .getSetCookie()
    .map((item) => item.split(';')[0])
    .join('; ');

  for (const item of pending) {
    const file = sourceFileOf(SOURCE_DIR, item.source);
    const form = new FormData();
    form.append('folder', item.folder);
    form.append(
      'file',
      new Blob([fs.readFileSync(file)], { type: MIME[path.extname(file).toLowerCase()] || 'application/octet-stream' }),
      uploadNameOf(item.source),
    );
    const response = await fetch(`${api}/media/upload`, { method: 'POST', headers: { cookie }, body: form });
    const body = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(`Tải ${item.publicPath} thất bại (${response.status}) ${body?.message ?? ''}`);
    const filePath = filePathOf(body.data);
    manifest = withEntry(manifest, item.publicPath, { path: filePath, sha256: item.sha256 });
    writeManifest(manifestFile, manifest);
    console.log(`đã tải ${item.publicPath} -> ${filePath}`);
  }
  console.log(`Đã tải ${pending.length} ảnh, bỏ qua ${plan.length - pending.length}. Bảng tra: ${manifestFile}`);
};

if (require.main === module) {
  main().catch((error) => {
    console.error(`Chuyển ảnh giao diện thất bại: ${error.message}`);
    process.exit(1);
  });
}

module.exports = {
  UI_IMAGES,
  filePathOf,
  isSafeFilePath,
  planUploads,
  sha256Of,
  sourceFileOf,
  uploadNameOf,
  withEntry,
};
