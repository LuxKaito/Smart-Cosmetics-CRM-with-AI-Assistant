/**
 * Ô "Danh mục nổi bật" ở trang chủ: tải icon danh mục lên kho ảnh (R2, qua POST /media/upload) rồi lưu danh sách vào
 * Cài đặt (PUT /admin/settings) — đúng đường quản trị viên làm trên trang Cài đặt, nên URL icon theo đúng môi trường đang
 * chạy (BFF_PUBLIC_URL) và không ghi cứng trong code. Icon lấy từ trang nguồn nên KHÔNG nằm trong git: để trên máy ở
 * data/crawl/category-icons; không có thì dừng, không đổi Cài đặt.
 *
 * Chạy:  npx nx run catalog:seed-featured-categories      (cần BFF, media, catalog đang chạy và tài khoản admin mẫu)
 * hoặc:  node tools/seed/featured-categories.js
 *
 * Danh mục ghi bằng slug (/collections/{slug}) như trong bộ dữ liệu (catalog:seed). Chạy lại nhiều lần
 * cho cùng danh sách ô trong Cài đặt, nhưng media đặt tên tệp bằng chuỗi ngẫu nhiên nên mỗi lần chạy tải lên một bộ icon
 * mới, bộ cũ vẫn nằm trên kho ảnh (không ai trỏ tới). Không in mật khẩu.
 */
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..', '..');

/** Thứ tự hiển thị trên trang chủ: danh mục (slug), tên hiển thị, tệp icon. */
const FEATURED = [
  { collection: 'cham-soc-da-mat', label: 'Chăm Sóc Da Mặt', icon: 'cham-soc-da.png' },
  { collection: 'trang-diem', label: 'Trang Điểm', icon: 'trang-diem.png' },
  { collection: 'kem-gel-dau-duong', label: 'Kem / Gel / Dầu Dưỡng', icon: 'duong-trang.png' },
  { collection: 'duong-am', label: 'Dưỡng Ẩm', icon: 'duong-am.png' },
  { collection: 'trang-diem-moi', label: 'Trang Điểm Môi', icon: 'son-moi.png' },
  { collection: 'cham-soc-toc-va-da-dau', label: 'Chăm Sóc Tóc Và Da Đầu', icon: 'cham-soc-toc.png' },
  { collection: 'dung-cu-phu-kien-cham-soc-da', label: 'Dụng Cụ Chăm Sóc Da', icon: 'thiet-bi-lam-dep.png' },
  { collection: 'tay-te-bao-chet-da-mat', label: 'Tẩy Tế Bào Chết Da Mặt', icon: 'tay-te-bao-chet.png' },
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

const main = async () => {
  const env = readEnv();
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

  const iconDir = require('./seed-data').crawlPath('category-icons');
  if (!iconDir) throw new Error('Không có icon danh mục ở data/crawl/category-icons (tệp crawl, chỉ có trên máy).');
  const items = [];
  for (const entry of FEATURED) {
    const form = new FormData();
    form.append('folder', 'content');
    form.append(
      'file',
      new Blob([fs.readFileSync(path.join(iconDir, entry.icon))], { type: 'image/png' }),
      `category-icon-${entry.icon}`,
    );
    const upload = await fetch(`${api}/media/upload`, { method: 'POST', headers: { cookie }, body: form });
    const body = await upload.json().catch(() => ({}));
    if (!upload.ok || !body?.data?.url) throw new Error(`Tải icon ${entry.icon} thất bại (${upload.status})`);
    items.push({ collection: entry.collection, label: entry.label, icon_url: body.data.url });
  }

  const saved = await fetch(`${api}/admin/settings`, {
    method: 'PUT',
    headers: { 'content-type': 'application/json', cookie },
    body: JSON.stringify({ shop: { featuredCategories: items } }),
  });
  const result = await saved.json().catch(() => ({}));
  if (!saved.ok) throw new Error(`Lưu cài đặt thất bại (${saved.status}): ${result?.message ?? ''}`);
  console.log(`Đã lưu ${items.length} ô "Danh mục nổi bật": ${items.map((item) => item.collection).join(', ')}`);
};

if (require.main === module) {
  main().catch((error) => {
    console.error(`Nạp danh mục nổi bật thất bại: ${error.message}`);
    process.exit(1);
  });
}

module.exports = { FEATURED };
