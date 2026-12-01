/**
 * Ảnh hai khu "LuxBerry có gì HOT?" (ô HOT) và "Top sản phẩm bán chạy" (ô BESTSELLER) của trang chủ, trước đây ghi
 * cứng trong frontend, nay nạp thành banner quản trị qua API (đăng nhập admin, POST / PUT /admin/content/banners) để
 * trang "Giao diện trang chủ" thấy và sửa được. Ảnh đã nằm sẵn trên kho ảnh (R2), script chỉ ghi URL
 * `${BFF}/api/v1/files/<mã tệp>`, không tải ảnh lên.
 *
 * - HOT: 7 thẻ thương hiệu, liên kết `/collections/all?brands=<tên>`, thứ tự 1..7.
 * - BESTSELLER: mỗi tab một ảnh (máy tính + điện thoại), liên kết `/collections/<slug>?sort=-soldCount`. Tab "Toàn bộ"
 *   (`all`): đã có ảnh đang bật thì giữ, chỉ điền ảnh điện thoại nếu trống; chưa có thì tạo "Top sản phẩm bán chạy".
 *
 * Chạy lại không tạo trùng: thẻ HOT cùng thương hiệu, ảnh BESTSELLER cùng tab (kể cả đang tắt) thì bỏ qua.
 *
 * Chạy:  npx nx run catalog:seed-home-banners [-- --dry-run] [-- --url https://api.example.com]
 * hoặc:  node tools/seed/home-banners.js [--dry-run] [--url <BFF>]
 *
 * `--url`: địa chỉ BFF (mặc định BFF_PUBLIC_URL trong .env, không có thì http://localhost:3300), dùng cho cả API lẫn URL
 * ảnh. `--dry-run`: đăng nhập và đọc banner hiện có, in việc sẽ làm, không ghi. Tài khoản: SEED_ADMIN_EMAIL /
 * SEED_ADMIN_PASSWORD trong .env; không in mật khẩu, cookie.
 */
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..', '..');

/** Thẻ HOT: thương hiệu (đúng tên trong catalog), tiêu đề, mã tệp trên kho ảnh (ảnh 1500×375). */
const HOT_BRANDS = [
  {
    brand: 'Glorie',
    title: 'Đơn Giản Hóa Sự Hoàn Hảo Cùng Glorie',
    image: 'banners/ui-hot-banners-01-glorie-23e6bff150cd60e2aecd8fefef5783ea.webp',
  },
  {
    brand: 'MD CARE',
    title: 'Slay Cả Ngày Cùng MD CARE',
    image: 'banners/ui-hot-banners-02-md-care-e11114a0b7d75d0bbebf260067d2f5dc.webp',
  },
  {
    brand: 'Flower Knows',
    title: 'Bước Vào Thế Giới Cổ Tích Cùng Flower Knows',
    image: 'banners/ui-hot-banners-03-flower-knows-3d0f2c2370215851f4299af29a62ab5e.webp',
  },
  {
    brand: 'Dasique',
    title: 'Chạm Vào Thế Giới Sắc Màu Dasique',
    image: 'banners/ui-hot-banners-04-dasique-e0cd938b216bc87e9118091400605c8f.webp',
  },
  {
    brand: 'Colorkey',
    title: 'Mở Khoá Chất Riêng Cùng Colorkey',
    image: 'banners/ui-hot-banners-05-colorkey-8a720c04d660b55fa5f12beb61642abb.webp',
  },
  {
    brand: 'Dcash',
    title: 'Chạm Đến Mái Tóc Chuẩn Salon Cùng Dcash',
    image: 'banners/ui-hot-banners-06-dcash-abaffcfeda5f7db484684416948211b6.webp',
  },
  {
    brand: 'Glamrr Q',
    title: 'Glow Chuẩn Glass Skin Với Glamrr Q',
    image: 'banners/ui-hot-banners-07-glamrr-q-b61d9756a45ab9b703f1ef28a766e106.webp',
  },
];

/** Tab "Top bán chạy": slug danh mục, nhãn tab, mã tệp ảnh máy tính (820×1898) và điện thoại (1200×780). */
const BEST_SELLER_TABS = [
  {
    slug: 'mat-na',
    label: 'Mặt nạ',
    desktop: 'banners/ui-bestseller-banners-mat-na-desktop-72f6d8e6eac5835622d0156fe336a7c3.webp',
    mobile: 'banners/ui-bestseller-banners-mat-na-mobile-4cd703ea74c97e523804af42a5863287.webp',
  },
  {
    slug: 'trang-diem-moi',
    label: 'Son môi',
    desktop: 'banners/ui-bestseller-banners-son-moi-desktop-28fa5e5f247d62849b0014dfdcdc2185.webp',
    mobile: 'banners/ui-bestseller-banners-son-moi-mobile-da91d6bafbf4966ec84c482c6a79232c.webp',
  },
  {
    slug: 'trang-diem',
    label: 'Trang điểm',
    desktop: 'banners/ui-bestseller-banners-trang-diem-desktop-b558f2b02542b5060a1d1f7119534935.webp',
    mobile: 'banners/ui-bestseller-banners-trang-diem-mobile-e66bffde1073d272f432325e7e43c9e5.webp',
  },
  {
    slug: 'tay-trang-mat',
    label: 'Tẩy trang',
    desktop: 'banners/ui-bestseller-banners-tay-trang-desktop-5eaa3b54155d56bc01a91f2f5c110dc8.webp',
    mobile: 'banners/ui-bestseller-banners-tay-trang-mobile-a0674a7863f7ea610ddb71d53a7fd4ca.webp',
  },
  {
    slug: 'chong-nang-da-mat',
    label: 'Chống nắng',
    desktop: 'banners/ui-bestseller-banners-chong-nang-desktop-fb3afd79799ed6b0b52562b8f6f7a551.webp',
    mobile: 'banners/ui-bestseller-banners-chong-nang-mobile-0b196c9e180f04ee4b6fd8303eb8b733.webp',
  },
  {
    slug: 'cham-soc-da-mat',
    label: 'Chăm sóc da mặt',
    desktop: 'banners/ui-bestseller-banners-cham-soc-da-mat-desktop-8af0864dfb449b27e280757facad7e4a.webp',
    mobile: 'banners/ui-bestseller-banners-cham-soc-da-mat-mobile-e9b1bf30c4ad178436b4d2e9b9904b18.webp',
  },
  {
    slug: 'cham-soc-co-the',
    label: 'Chăm sóc cơ thể',
    desktop: 'banners/ui-bestseller-banners-cham-soc-co-the-desktop-5c7b1f2dc9e05ed14e6724853fae5d13.webp',
    mobile: 'banners/ui-bestseller-banners-cham-soc-co-the-mobile-6705286df7312220cc0b97a13eb09c80.webp',
  },
  {
    slug: 'cham-soc-toc-va-da-dau',
    label: 'Chăm sóc tóc',
    desktop: 'banners/ui-bestseller-banners-cham-soc-toc-desktop-bd826693aa1fc57ca5f742a792c2ab06.webp',
    mobile: 'banners/ui-bestseller-banners-cham-soc-toc-mobile-fdf29acc790b0a425f308334ab281038.webp',
  },
];

/** Tab "Toàn bộ". */
const ALL_TAB = {
  slug: 'all',
  title: 'Top sản phẩm bán chạy',
  desktop: 'banners/ui-bestseller-banners-toan-bo-desktop-af0546c00e77c52ff1c9247d0b6f4bcd.webp',
  mobile: 'banners/ui-bestseller-banners-toan-bo-mobile-57eadfec3ea2214d970a95adf26b0ebd.webp',
};

const SITE = 'http://site.invalid';

/** `/collections/all?brands=MD+CARE` -> `MD CARE` (đúng một tham số brands); dạng khác: null. */
const brandOfLink = (link) => {
  try {
    const url = new URL(String(link ?? ''), SITE);
    if (url.origin !== SITE || url.pathname !== '/collections/all') return null;
    const keys = [...url.searchParams.keys()];
    const brands = url.searchParams.getAll('brands');
    return keys.length === 1 && brands.length === 1 && brands[0].trim() ? brands[0].trim() : null;
  } catch {
    return null;
  }
};

/** `/collections/mat-na?sort=-soldCount` -> `mat-na`; dạng khác: null. */
const tabOfLink = (link) => {
  try {
    const url = new URL(String(link ?? ''), SITE);
    const slug = /^\/collections\/([a-z0-9-]+)$/.exec(url.pathname)?.[1];
    const keys = [...url.searchParams.keys()];
    const sortOnly = keys.every((key) => key === 'sort') && keys.length <= 1;
    return url.origin === SITE && slug && sortOnly && [null, '-soldCount'].includes(url.searchParams.get('sort'))
      ? slug
      : null;
  } catch {
    return null;
  }
};

const brandHref = (brand) => `/collections/all?${new URLSearchParams({ brands: brand })}`;
const tabHref = (slug) => `/collections/${slug}?sort=-soldCount`;

/**
 * Việc cần làm so với banner đang có (`existing`: mọi banner HOT và BESTSELLER, kể cả đang tắt).
 * `fileUrl(mã tệp)` -> URL ảnh. Mỗi phần tử: { action: 'create' | 'update' | 'skip' | 'warn', label, payload?, id?, reason? }.
 * 'warn': ảnh BESTSELLER đang bật mà liên kết không phải tab (dữ liệu trước khi ô theo tab) — vẫn chiếm 1 trong 9 chỗ,
 * nên ảnh cuối có thể bị BANNER_SLOT_FULL; quản trị sửa liên kết thành một tab hoặc tắt ảnh đó rồi chạy lại.
 */
const planHomeBanners = (existing, fileUrl) => {
  const hot = existing.filter((banner) => banner.position === 'HOT');
  const best = existing.filter((banner) => banner.position === 'BESTSELLER');
  const plan = [];

  for (const banner of best.filter((item) => item.isActive && !tabOfLink(item.linkUrl))) {
    plan.push({
      action: 'warn',
      label: `BESTSELLER ${banner._id}`,
      reason:
        `ảnh "${banner.title}" đang bật nhưng liên kết "${banner.linkUrl || ''}" không phải tab ` +
        '(/collections/<slug>?sort=-soldCount): vẫn chiếm chỗ trong ô 9 ảnh. Sửa liên kết thành một tab hoặc tắt ảnh này ' +
        'ở "Giao diện trang chủ" rồi chạy lại.',
    });
  }

  HOT_BRANDS.forEach((item, index) => {
    const label = `HOT ${item.brand}`;
    const found = hot.find((banner) => brandOfLink(banner.linkUrl)?.toLowerCase() === item.brand.toLowerCase());
    if (found) {
      plan.push({ action: 'skip', label, reason: `đã có banner ${found._id}` });
      return;
    }
    plan.push({
      action: 'create',
      label,
      payload: {
        title: item.title,
        imageUrl: fileUrl(item.image),
        linkUrl: brandHref(item.brand),
        position: 'HOT',
        sortOrder: index + 1,
        isActive: true,
        startsAt: null,
        endsAt: null,
      },
    });
  });

  for (const tab of BEST_SELLER_TABS) {
    const label = `BESTSELLER ${tab.slug}`;
    const found = best.find((banner) => tabOfLink(banner.linkUrl) === tab.slug);
    if (found) {
      plan.push({ action: 'skip', label, reason: `đã có banner ${found._id}` });
      continue;
    }
    plan.push({
      action: 'create',
      label,
      payload: {
        title: `${tab.label} bán chạy`,
        imageUrl: fileUrl(tab.desktop),
        mobileImageUrl: fileUrl(tab.mobile),
        linkUrl: tabHref(tab.slug),
        position: 'BESTSELLER',
        isActive: true,
        startsAt: null,
        endsAt: null,
      },
    });
  }

  const label = `BESTSELLER ${ALL_TAB.slug}`;
  const allTab = best.find((banner) => banner.isActive && tabOfLink(banner.linkUrl) === ALL_TAB.slug);
  if (allTab && !allTab.mobileImageUrl) {
    plan.push({
      action: 'update',
      label,
      id: allTab._id,
      payload: { mobileImageUrl: fileUrl(ALL_TAB.mobile) },
      reason: `giữ banner ${allTab._id}, thêm ảnh điện thoại`,
    });
  } else if (allTab) {
    plan.push({ action: 'skip', label, reason: `đã có banner ${allTab._id} kèm ảnh điện thoại` });
  } else {
    plan.push({
      action: 'create',
      label,
      payload: {
        title: ALL_TAB.title,
        imageUrl: fileUrl(ALL_TAB.desktop),
        mobileImageUrl: fileUrl(ALL_TAB.mobile),
        linkUrl: tabHref(ALL_TAB.slug),
        position: 'BESTSELLER',
        isActive: true,
        startsAt: null,
        endsAt: null,
      },
    });
  }
  return plan;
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

const argValue = (name) => {
  const index = process.argv.indexOf(name);
  if (index >= 0) return process.argv[index + 1];
  return process.argv.find((arg) => arg.startsWith(`${name}=`))?.slice(name.length + 1);
};

const main = async () => {
  const dryRun = process.argv.includes('--dry-run');
  const env = readEnv();
  const bff = (argValue('--url') || env.BFF_PUBLIC_URL || 'http://localhost:3300').replace(/\/+$/, '');
  if (!/^https?:\/\/[^/\s]+$/.test(bff)) throw new Error(`--url phải là địa chỉ BFF dạng http(s)://máy[:cổng]: ${bff}`);
  const api = `${bff}/${env.GLOBAL_PREFIX || 'api/v1'}`;
  const fileUrl = (filePath) => `${api}/files/${filePath}`;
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
      headers: { cookie, ...(body ? { 'content-type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
    const json = await response.json().catch(() => ({}));
    if (!response.ok) {
      const code = json?.data?.code ?? json?.code ?? '';
      throw new Error(`${method} ${url} lỗi ${response.status} ${code} ${json?.message ?? ''}`.trim());
    }
    return json?.data;
  };

  const existing = [];
  for (const position of ['HOT', 'BESTSELLER']) {
    existing.push(...((await call('GET', `/admin/content/banners?position=${position}`))?.items ?? []));
  }

  const plan = planHomeBanners(existing, fileUrl);
  const prefix = dryRun ? '[thử] ' : '';
  let failed = 0;
  for (const step of plan) {
    if (step.action === 'warn') {
      console.warn(`${prefix}CẢNH BÁO ${step.label}: ${step.reason}`);
      continue;
    }
    if (step.action === 'skip') {
      console.log(`${prefix}bỏ qua  ${step.label}: ${step.reason}`);
      continue;
    }
    if (dryRun) {
      console.log(
        `${prefix}${step.action === 'create' ? 'tạo   ' : 'sửa   '} ${step.label}: ${step.payload.linkUrl ?? step.reason}`,
      );
      continue;
    }
    try {
      if (step.action === 'create') {
        const saved = await call('POST', '/admin/content/banners', step.payload);
        console.log(`tạo    ${step.label}: banner ${saved?.banner?._id} ${step.payload.linkUrl}`);
      } else {
        await call('PUT', `/admin/content/banners/${step.id}`, step.payload);
        console.log(`sửa    ${step.label}: ${step.reason}`);
      }
    } catch (error) {
      failed += 1;
      console.error(`LỖI    ${step.label}: ${error.message}`);
    }
  }

  const count = (action) => plan.filter((step) => step.action === action).length;
  console.log(
    `${prefix}Xong: tạo ${count('create')}, sửa ${count('update')}, bỏ qua ${count('skip')}${failed ? `, lỗi ${failed}` : ''}.`,
  );
  if (failed) process.exitCode = 1;
};

if (require.main === module) {
  main().catch((error) => {
    console.error(`Nạp banner trang chủ thất bại: ${error.message}`);
    process.exit(1);
  });
}

module.exports = { ALL_TAB, BEST_SELLER_TABS, HOT_BRANDS, brandOfLink, planHomeBanners, tabOfLink };
