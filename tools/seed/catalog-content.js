/**
 * Nạp bài viết và banner mẫu cho catalog_db từ chính dữ liệu tĩnh mà frontend đang hiển thị, để khi frontend chuyển
 * sang gọi API `/content/*` thì trang tin tức, trang review và trang chủ vẫn y như cũ.
 *
 * Chạy:  npx nx run catalog:seed-content
 * hoặc:  node tools/seed/catalog-content.js [thư mục chứa luxberryBlogs.json và luxberryReviews.json] [--force]
 *
 * Nguồn bài viết: `frontend_v2/src/data/luxberryBlogs.json` (tin tức) và `luxberryReviews.json` (bài review).
 * Nguồn banner: `frontend_v2/src/components/ui/HeroBanners.tsx` và `brandShowcase` trong `src/data/homeData.ts`
 * (hai file đó là mã TypeScript nên danh sách được chép vào hằng BANNERS bên dưới).
 *
 * Yêu cầu: PostgreSQL đang chạy và dịch vụ catalog đã khởi động ít nhất một lần (để tạo bảng posts, banners).
 * Chạy lại nhiều lần không sinh trùng: bài viết nhận diện bằng slug, banner bằng cặp (vị trí, đường dẫn ảnh).
 * Dòng đã có thì GIỮ NGUYÊN (quản trị viên có thể đã sửa); thêm `--force` để ghi đè bằng dữ liệu mẫu.
 * Script ghi thẳng vào database, không phát sự kiện Kafka.
 */
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..', '..');
const DEFAULT_CONTENT_DIR = path.resolve(ROOT, '..', 'Smart-Cosmetics-Frontend', 'frontend_v2', 'src', 'data');

/** Ảnh là tệp tĩnh trong thư mục public của frontend, nên lưu đường dẫn bắt đầu bằng "/". */
const BANNERS = {
  // Băng chuyền chính của trang chủ.
  HERO: [
    { title: 'Black Friday LuxBerry', imageUrl: '/banner/black-friday-luxberry.png', linkUrl: '/products' },
    { title: 'Ưu đãi mỹ phẩm LuxBerry', imageUrl: '/banner/banner2.png', linkUrl: '/products' },
    { title: 'Giải pháp chăm da MD Care', imageUrl: '/banner/banner3.png', linkUrl: '/products?search=MD%20Care' },
  ],
  // Hai ô nhỏ bên cạnh băng chuyền.
  PROMO: [
    { title: 'Voucher giảm đến 8%', imageUrl: '/banner/banner_sm1.png', linkUrl: '/account/vouchers' },
    { title: 'Khắc tên miễn phí tại LuxBerry', imageUrl: '/banner/banner_sm2.png', linkUrl: '/products' },
  ],
  // Dải logo thương hiệu; tiêu đề là tên thương hiệu, bấm vào thì lọc sản phẩm theo thương hiệu đó.
  BRAND: [
    ['Jessup', 'jessup'],
    ['Cocoon', 'cocoon'],
    ['Caryophy', 'caryophy'],
    ['Glorie', 'glorie'],
    ['Dasique', 'dasique'],
    ['Colorkey', 'colorkey'],
    ['Espoir', 'espoir'],
    ['3CE', '3ce'],
    ['Jumiso', 'jumiso'],
    ['Make P:rem', 'prem'],
    ['Emmie', 'emmie'],
    ['MD Care', 'md-care'],
    ['Dcash', 'dcash'],
  ].map(([name, file]) => ({
    title: name,
    imageUrl: `/brands/lamthao/${file}.png`,
    linkUrl: `/products?brand=${encodeURIComponent(name)}`,
  })),
};

// ---------- hàm thuần ----------

const cleanLine = (value) =>
  value === null || value === undefined ? '' : String(value).normalize('NFC').replace(/\s+/g, ' ').trim();
const cleanBlock = (value) => (value === null || value === undefined ? '' : String(value).normalize('NFC').trim());

/** "01/04/2026" (ngày/tháng/năm như frontend hiển thị) -> "2026-04-01T00:00:00+07:00"; không hợp lệ thì null. */
const parseVietnameseDate = (value) => {
  const match = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(String(value ?? '').trim());
  if (!match) return null;

  const [day, month, year] = [Number(match[1]), Number(match[2]), Number(match[3])];
  const date = new Date(Date.UTC(year, month - 1, day));
  // Date tự "tràn" ngày 31/02 sang tháng 3; so lại để loại ngày không có thật.
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) return null;

  const pad = (number) => String(number).padStart(2, '0');
  return `${year}-${pad(month)}-${pad(day)}T00:00:00+07:00`;
};

/** Một bài trong file JSON của frontend -> dòng của bảng posts. Trả null khi thiếu slug, tiêu đề hoặc nội dung. */
const toPostRow = (article, type) => {
  const slug = cleanLine(article?.slug).toLowerCase();
  const title = cleanLine(article?.title);
  const content = cleanBlock(article?.content);
  if (!slug || !title || !content) return null;

  const detailImages = Array.isArray(article.detailImages)
    ? [...new Set(article.detailImages.map((image) => cleanLine(image)).filter(Boolean))]
    : [];

  return {
    type,
    title,
    slug,
    excerpt: cleanBlock(article.summary) || null,
    content,
    thumbnailUrl: cleanLine(article.imageUrl) || null,
    slogan: cleanLine(article.slogan) || null,
    detailImages,
    publishedAt: parseVietnameseDate(article.publishedAt),
  };
};

/** Banner mẫu, đánh thứ tự 0, 1, 2… trong từng vị trí theo đúng thứ tự frontend đang hiện. */
const bannerRows = () =>
  Object.entries(BANNERS).flatMap(([position, banners]) =>
    banners.map((banner, index) => ({ ...banner, position, sortOrder: index })),
  );

// ---------- ghi database ----------

const readArticles = (file, type) => {
  if (!fs.existsSync(file)) throw new Error(`Không thấy ${file}`);
  const articles = JSON.parse(fs.readFileSync(file, 'utf8'));
  if (!Array.isArray(articles)) throw new Error(`${file} không phải mảng bài viết`);
  return articles.map((article) => toPostRow(article, type)).filter(Boolean);
};

const seedPosts = async (client, posts, force) => {
  const onConflict = force
    ? `DO UPDATE SET type = EXCLUDED.type, title = EXCLUDED.title, excerpt = EXCLUDED.excerpt, content = EXCLUDED.content,
         thumbnail_url = EXCLUDED.thumbnail_url, slogan = EXCLUDED.slogan, detail_images = EXCLUDED.detail_images,
         status = EXCLUDED.status, published_at = EXCLUDED.published_at, updated_at = now()`
    : 'DO NOTHING';

  let written = 0;
  for (const post of posts) {
    const result = await client.query(
      `INSERT INTO posts (type, title, slug, excerpt, content, thumbnail_url, slogan, detail_images, status, published_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8::jsonb, 'PUBLISHED', COALESCE($9::timestamptz, now()))
       ON CONFLICT (slug) ${onConflict}`,
      [
        post.type,
        post.title,
        post.slug,
        post.excerpt,
        post.content,
        post.thumbnailUrl,
        post.slogan,
        JSON.stringify(post.detailImages),
        post.publishedAt,
      ],
    );
    written += result.rowCount;
  }
  return written;
};

const seedBanners = async (client, banners, force) => {
  let written = 0;
  for (const banner of banners) {
    // Bảng banners không có ràng buộc duy nhất, nên tự kiểm tra cặp (vị trí, ảnh) trước khi thêm.
    const existing = await client.query(
      'SELECT id FROM banners WHERE position = $1 AND image_url = $2 ORDER BY id LIMIT 1',
      [banner.position, banner.imageUrl],
    );

    if (existing.rowCount === 0) {
      await client.query(
        `INSERT INTO banners (title, image_url, link_url, position, sort_order, is_active) VALUES ($1, $2, $3, $4, $5, true)`,
        [banner.title, banner.imageUrl, banner.linkUrl, banner.position, banner.sortOrder],
      );
      written += 1;
    } else if (force) {
      await client.query(
        `UPDATE banners SET title = $1, link_url = $2, sort_order = $3, is_active = true, updated_at = now() WHERE id = $4`,
        [banner.title, banner.linkUrl, banner.sortOrder, existing.rows[0].id],
      );
      written += 1;
    }
  }
  return written;
};

const main = async () => {
  const { Client } = require('pg');
  if (!process.env.CATALOG_DB_PASSWORD && fs.existsSync(path.join(ROOT, '.env'))) {
    process.loadEnvFile(path.join(ROOT, '.env'));
  }

  const args = process.argv.slice(2);
  const force = args.includes('--force');
  const contentDir = path.resolve(
    args.find((arg) => !arg.startsWith('--')) || process.env.CONTENT_SEED_DIR || DEFAULT_CONTENT_DIR,
  );

  const posts = [
    ...readArticles(path.join(contentDir, 'luxberryBlogs.json'), 'NEWS'),
    ...readArticles(path.join(contentDir, 'luxberryReviews.json'), 'REVIEW'),
  ];
  const banners = bannerRows();
  console.log(`Đọc được ${posts.length} bài viết từ ${contentDir}; ${banners.length} banner mẫu.`);

  const client = new Client({
    host: process.env.CATALOG_DB_HOST || 'localhost',
    port: Number(process.env.CATALOG_DB_PORT) || 5432,
    user: process.env.CATALOG_DB_USERNAME,
    password: process.env.CATALOG_DB_PASSWORD,
    database: process.env.CATALOG_DB_NAME,
  });
  await client.connect();

  try {
    await client.query('BEGIN');
    const writtenPosts = await seedPosts(client, posts, force);
    const writtenBanners = await seedBanners(client, banners, force);
    await client.query('COMMIT');

    const verb = force ? 'thêm hoặc ghi đè' : 'thêm mới';
    console.log(
      `Xong: ${verb} ${writtenPosts}/${posts.length} bài viết, ${writtenBanners}/${banners.length} banner` +
        (force ? '.' : ' (dòng đã có được giữ nguyên; dùng --force để ghi đè).'),
    );
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    await client.end();
  }
};

if (require.main === module) {
  main().catch((error) => {
    console.error(`Nạp nội dung thất bại: ${error.message}`);
    process.exit(1);
  });
}

module.exports = { BANNERS, bannerRows, parseVietnameseDate, toPostRow };
