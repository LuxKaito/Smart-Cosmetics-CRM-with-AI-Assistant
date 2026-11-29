/**
 * Chuyển ảnh của banner và ảnh bìa bài viết còn lưu đường dẫn tệp tĩnh do seed-content ghi (ví dụ `/banner/banner2.png`,
 * `/brands/lamthao/3ce.png`, `/images/editorial/...`) lên kho ảnh (R2) qua POST /media/upload, rồi cập nhật bản ghi qua
 * API quản trị (PUT /admin/content/banners/:id, PUT /admin/content/posts/:id) — đúng đường quản trị viên đổi ảnh, nên URL
 * theo môi trường đang chạy và từ đó admin thay ảnh ngay trên trang Nội dung.
 *
 * Chạy:  npx nx run catalog:seed-content-images      (sau seed-content; cần BFF, media đang chạy và tài khoản admin mẫu)
 * hoặc:  node tools/seed/content-images-to-r2.js [--dry-run]
 *
 * Tệp nguồn tìm trước ở tools/seed/data/content-images (cùng đường dẫn, ví dụ data/content-images/banner/banner2.png; frontend
 * đã bỏ các ảnh này khỏi public/), sau đó mới tới public/ của frontend: biến FRONTEND_DIR (mặc định
 * ../Smart-Cosmetics-Frontend), dùng cho ảnh admin còn trỏ về public cũ. Bản ghi đã dùng link http(s)
 * thì bỏ qua, nên chạy lại nhiều lần không tải trùng. Không in mật khẩu.
 */
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..', '..');
/** Ảnh nguồn của banner và bài viết mẫu (seed-content), cùng cây thư mục với public/ cũ của frontend. */
const SEED_IMAGE_DIR = path.join(__dirname, 'data', 'content-images');
const MIME = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
};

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

/** Đường dẫn nội bộ của frontend (`/banner/x.png`) -> tệp trong public/; link ngoài hoặc trống -> null. */
const localFileOf = (publicDir, url) => {
  if (typeof url !== 'string' || !url.startsWith('/') || url.startsWith('//')) return null;
  const clean = decodeURIComponent(url.split(/[?#]/)[0]);
  const file = path.resolve(publicDir, `.${clean}`);
  // Không cho thoát khỏi thư mục public bằng "..".
  if (!file.startsWith(path.resolve(publicDir) + path.sep)) return null;
  return file;
};

/** Tệp đầu tiên có thật trong các thư mục (theo thứ tự); không có thì tệp ứng với thư mục đầu (để báo thiếu) hoặc null. */
const findLocalFile = (dirs, url) => {
  const candidates = dirs.map((dir) => localFileOf(dir, url)).filter(Boolean);
  return candidates.find((file) => fs.existsSync(file)) ?? candidates[0] ?? null;
};

/** Thư mục kho ảnh theo loại: banner thương hiệu -> brands, banner khác -> banners, bài viết -> content. */
const folderOf = (kind, position) => (kind === 'post' ? 'content' : position === 'BRAND' ? 'brands' : 'banners');

const main = async () => {
  const dryRun = process.argv.includes('--dry-run');
  const env = readEnv();
  const publicDir = path.resolve(env.FRONTEND_DIR || path.join(ROOT, '..', 'Smart-Cosmetics-Frontend'), 'public');
  const sourceDirs = [SEED_IMAGE_DIR, publicDir].filter((dir) => fs.existsSync(dir));
  if (!sourceDirs.length) throw new Error(`Không thấy ${SEED_IMAGE_DIR} hay ${publicDir} (đặt FRONTEND_DIR)`);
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
  const call = async (method, url, body) => {
    const response = await fetch(`${api}${url}`, {
      method,
      headers: body instanceof FormData ? { cookie } : { cookie, 'content-type': 'application/json' },
      body: body === undefined ? undefined : body instanceof FormData ? body : JSON.stringify(body),
    });
    const json = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(`${method} ${url} -> ${response.status} ${json?.message ?? ''}`);
    return json.data;
  };

  // Cùng một tệp chỉ tải một lần (nhiều banner có thể dùng chung ảnh).
  const uploaded = new Map();
  const upload = async (file, folder) => {
    const key = `${folder}:${file}`;
    if (uploaded.has(key)) return uploaded.get(key);
    const form = new FormData();
    form.append('folder', folder);
    form.append(
      'file',
      new Blob([fs.readFileSync(file)], { type: MIME[path.extname(file).toLowerCase()] || 'image/png' }),
      path.basename(file),
    );
    const media = await call('POST', '/media/upload', form);
    uploaded.set(key, media);
    return media;
  };

  const stats = { moved: 0, skipped: 0, missing: [] };
  const banners = (await call('GET', '/admin/content/banners?limit=200')).items ?? [];
  for (const banner of banners) {
    const file = findLocalFile(sourceDirs, banner.imageUrl);
    if (!file) {
      stats.skipped += 1;
      continue;
    }
    if (!fs.existsSync(file)) {
      stats.missing.push(banner.imageUrl);
      continue;
    }
    if (!dryRun) {
      const media = await upload(file, folderOf('banner', banner.position));
      await call('PUT', `/admin/content/banners/${banner._id}`, { imageUrl: media.url, publicId: media.publicId });
    }
    stats.moved += 1;
    console.log(`${dryRun ? '[thử] ' : ''}banner ${banner.position} ${banner.imageUrl}`);
  }

  for (let page = 1; ; page += 1) {
    const data = await call('GET', `/admin/content/posts?limit=50&page=${page}`);
    for (const post of data.items ?? []) {
      const file = findLocalFile(sourceDirs, post.thumbnailUrl);
      if (!file) {
        stats.skipped += 1;
        continue;
      }
      if (!fs.existsSync(file)) {
        stats.missing.push(post.thumbnailUrl);
        continue;
      }
      if (!dryRun) {
        const media = await upload(file, folderOf('post'));
        await call('PUT', `/admin/content/posts/${post._id}`, { thumbnailUrl: media.url });
      }
      stats.moved += 1;
      console.log(`${dryRun ? '[thử] ' : ''}bài viết ${post.title} ${post.thumbnailUrl}`);
    }
    if (page >= (data.pagination?.pages ?? 1)) break;
  }

  console.log(
    `${dryRun ? 'Chạy thử: sẽ chuyển' : 'Đã chuyển'} ${stats.moved} ảnh lên kho ảnh, bỏ qua ${stats.skipped} (đã là link ngoài).` +
      (stats.missing.length ? ` Không thấy tệp: ${stats.missing.join(', ')}` : ''),
  );
};

if (require.main === module) {
  main().catch((error) => {
    console.error(`Chuyển ảnh nội dung thất bại: ${error.message}`);
    process.exit(1);
  });
}

module.exports = { SEED_IMAGE_DIR, findLocalFile, folderOf, localFileOf };
