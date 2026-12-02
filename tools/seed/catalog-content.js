/**
 * Nạp bài viết, bài chính sách và banner mẫu cho catalog_db (lấy từ nội dung tĩnh trước đây của frontend), để trang tin
 * tức, trang review, trang chính sách đổi trả và trang chủ có sẵn nội dung.
 *
 * Chạy:  npx nx run catalog:seed-content
 * hoặc:  node tools/seed/catalog-content.js [thư mục chứa luxberryBlogs.json và luxberryReviews.json] [--force]
 *
 * Nguồn bài viết: `luxberryBlogs.json` (tin tức) và `luxberryReviews.json` (bài review), nội dung lấy từ trang nguồn
 * nên KHÔNG nằm trong git: để trên máy ở data/crawl/ (gitignore); tham số thư mục / CONTENT_SEED_DIR chỉ định thư mục
 * khác. Máy không có thì bỏ qua bài viết, vẫn nạp banner và bài chính sách.
 * Bài chính sách (loại POLICY, nội dung HTML), danh sách ở hằng POLICIES; mỗi bài một file Markdown đơn giản trong
 * tools/seed/assets (có trong git; `#` tiêu đề bài, `##` mục, đoạn văn, dòng `- `), frontend đọc ở `GET /content/posts/<slug>`:
 *   - `chinh-sach-doi-tra` ← `policy-doi-tra.md`. Thiếu file thì dùng POLICY_FALLBACK, chép từ `policySections` của trang
 *     `/chinh-sach-doi-tra` cũ ở frontend.
 *   - `chinh-sach-bao-mat` ← `policy-bao-mat.md`. Thiếu file thì bỏ qua bài này (không có nội dung dự phòng).
 * Ghi đè MỘT bài chính sách trên máy chủ: tools/deploy/upsert-policy.mjs.
 * Nguồn banner: `smart-cosmetics-frontend/src/components/ui/HeroBanners.tsx` và `brandShowcase` trong `src/data/homeData.ts`
 * (hai file đó là mã TypeScript nên danh sách được chép vào hằng BANNERS bên dưới).
 *
 * Yêu cầu: PostgreSQL đang chạy và dịch vụ catalog đã khởi động ít nhất một lần (để tạo bảng posts, banners).
 * Chạy lại nhiều lần không sinh trùng: bài viết nhận diện bằng slug, banner bằng cặp (vị trí, đường dẫn ảnh).
 * Dòng đã có thì GIỮ NGUYÊN (quản trị viên có thể đã sửa, kể cả bài chính sách); thêm `--force` để ghi đè bằng dữ liệu mẫu.
 * Script ghi thẳng vào database, không phát sự kiện Kafka.
 */
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..', '..');
/** Bài chính sách tự soạn (có trong git). */
const POLICY_DIR = path.resolve(__dirname, 'assets');

/**
 * Ảnh ghi bằng đường dẫn tệp tĩnh bắt đầu bằng "/" (cây thư mục public cũ của frontend); tệp nằm ở content-images của
 * bộ dữ liệu (tools/seed/seed-data.js), seed-content-images tải lên kho ảnh rồi đổi sang link kho ảnh.
 */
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

/** Bài chính sách đổi trả. */
const POLICY_SLUG = 'chinh-sach-doi-tra';
const POLICY_FILE = 'policy-doi-tra.md';

/**
 * Các bài chính sách được nạp: slug, file Markdown trong thư mục dữ liệu, tiêu đề dùng khi file không có dòng `# `.
 * `fallback: true`: thiếu file thì dùng POLICY_FALLBACK; không có thì thiếu file là bỏ qua bài đó.
 */
const POLICIES = [
  { slug: POLICY_SLUG, file: POLICY_FILE, title: 'Chính sách đổi trả', fallback: true },
  { slug: 'chinh-sach-bao-mat', file: 'policy-bao-mat.md', title: 'Chính sách bảo mật' },
];

/** Nội dung trang chính sách đổi trả cũ (`policySections` của frontend), dùng khi chưa có POLICY_FILE. */
const POLICY_FALLBACK = {
  title: 'Chính sách đổi trả',
  sections: [
    { title: '1. Điều kiện đổi trả', text: 'Sản phẩm còn nguyên tem, nhãn, bao bì và chưa qua sử dụng.' },
    {
      title: '2. Thời gian hỗ trợ đổi trả',
      text: 'LuxBerry hỗ trợ yêu cầu đổi trả trong vòng 7 ngày kể từ ngày nhận hàng.',
    },
    {
      title: '3. Trường hợp được đổi trả',
      text: 'Sản phẩm giao sai, thiếu hàng, lỗi từ nhà sản xuất hoặc hư hỏng trong quá trình vận chuyển.',
    },
    {
      title: '4. Trường hợp không hỗ trợ',
      text: 'Sản phẩm đã mở nắp, đã sử dụng, không còn hóa đơn hoặc hư hỏng do bảo quản sai cách.',
    },
    {
      title: '5. Quy trình đổi trả',
      text: 'Liên hệ CSKH, cung cấp mã đơn và hình ảnh sản phẩm. LuxBerry sẽ hướng dẫn bước xử lý phù hợp.',
    },
  ],
};

// ---------- hàm thuần ----------

const HTML_ESCAPES = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
const escapeHtml = (value) => String(value).replace(/[&<>"']/g, (char) => HTML_ESCAPES[char]);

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

/**
 * Markdown đơn giản -> HTML, chỉ các thẻ h2, h3, p, ul, li; mọi chữ đều được thoát ký tự HTML.
 * `# ` đầu tiên là tiêu đề bài (trả riêng, không nằm trong nội dung); `## ` / `### ` là mục; dòng `- ` / `* ` là danh
 * sách; các dòng liền nhau gộp thành một đoạn.
 * @returns {{ title: string, html: string, excerpt: string }} title, excerpt rỗng khi không có
 */
const markdownToHtml = (markdown) => {
  const lines = String(markdown ?? '')
    .normalize('NFC')
    .replace(/\r\n?/g, '\n')
    .split('\n');
  const blocks = [];
  let title = '';
  let excerpt = '';
  let paragraph = [];
  let list = [];

  const flushParagraph = () => {
    if (!paragraph.length) return;
    const text = paragraph.join(' ');
    if (!excerpt) excerpt = text;
    blocks.push(`<p>${escapeHtml(text)}</p>`);
    paragraph = [];
  };
  const flushList = () => {
    if (!list.length) return;
    blocks.push(`<ul>${list.map((item) => `<li>${escapeHtml(item)}</li>`).join('')}</ul>`);
    list = [];
  };

  for (const raw of lines) {
    const line = raw.trim();
    const heading = /^(#{1,3})\s+(.*)$/.exec(line);
    const item = /^[-*]\s+(.*)$/.exec(line);
    if (!line) {
      flushParagraph();
      flushList();
    } else if (heading) {
      flushParagraph();
      flushList();
      const text = cleanLine(heading[2]);
      if (heading[1].length === 1 && !title) title = text;
      else blocks.push(heading[1].length <= 2 ? `<h2>${escapeHtml(text)}</h2>` : `<h3>${escapeHtml(text)}</h3>`);
    } else if (item) {
      flushParagraph();
      list.push(cleanLine(item[1]));
    } else {
      flushList();
      paragraph.push(cleanLine(line));
    }
  }
  flushParagraph();
  flushList();
  return { title, html: blocks.join('\n'), excerpt };
};

/** Markdown của POLICY_FALLBACK, cùng dạng file policy-doi-tra.md. */
const fallbackPolicyMarkdown = () =>
  [
    `# ${POLICY_FALLBACK.title}`,
    ...POLICY_FALLBACK.sections.map((section) => `## ${section.title}\n\n${section.text}`),
  ].join('\n\n');

/** Dòng posts của một bài chính sách (mặc định: bài đổi trả) từ Markdown; null khi không có nội dung. */
const toPolicyRow = (markdown, policy = POLICIES[0]) => {
  const { title, html, excerpt } = markdownToHtml(markdown);
  if (!html) return null;
  return {
    type: 'POLICY',
    title: title || policy.title,
    slug: policy.slug,
    excerpt: excerpt || null,
    content: html,
    contentFormat: 'HTML',
  };
};

/** Banner mẫu, đánh thứ tự 0, 1, 2… trong từng vị trí theo đúng thứ tự frontend đang hiện. */
const bannerRows = () =>
  Object.entries(BANNERS).flatMap(([position, banners]) =>
    banners.map((banner, index) => ({ ...banner, position, sortOrder: index })),
  );

// ---------- ghi database ----------

/** Bài viết trong `file`; null (máy không có tệp crawl) thì không có bài nào. */
const readArticles = (file, type) => {
  if (!file) return [];
  if (!fs.existsSync(file)) throw new Error(`Không thấy ${file}`);
  const articles = JSON.parse(fs.readFileSync(file, 'utf8'));
  if (!Array.isArray(articles)) throw new Error(`${file} không phải mảng bài viết`);
  return articles.map((article) => toPostRow(article, type)).filter(Boolean);
};

const seedPosts = async (client, posts, force) => {
  const onConflict = force
    ? `DO UPDATE SET type = EXCLUDED.type, title = EXCLUDED.title, excerpt = EXCLUDED.excerpt, content = EXCLUDED.content,
         thumbnail_url = CASE WHEN posts.thumbnail_url LIKE 'http%' AND EXCLUDED.thumbnail_url LIKE '/%'
                              THEN posts.thumbnail_url ELSE EXCLUDED.thumbnail_url END, slogan = EXCLUDED.slogan, detail_images = EXCLUDED.detail_images,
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

/**
 * Một bài chính sách: file trong thư mục dữ liệu nếu có; không có thì nội dung cũ của frontend (bài có `fallback`)
 * hoặc bỏ qua (`row` null).
 */
const readPolicy = (contentDir, policy = POLICIES[0]) => {
  const file = path.join(contentDir, policy.file);
  if (fs.existsSync(file)) return { row: toPolicyRow(fs.readFileSync(file, 'utf8'), policy), source: file };
  if (!policy.fallback) return { row: null, source: `không thấy ${file}` };
  return {
    row: toPolicyRow(fallbackPolicyMarkdown(), policy),
    source: 'POLICY_FALLBACK (policySections cũ của frontend)',
  };
};

/** Bài chính sách: mặc định không ghi đè bài đã có (admin có thể đã sửa ở trang quản trị nội dung). */
const seedPolicy = async (client, policy, force) => {
  if (!policy) return 0;
  const onConflict = force
    ? `DO UPDATE SET type = EXCLUDED.type, title = EXCLUDED.title, excerpt = EXCLUDED.excerpt, content = EXCLUDED.content,
         content_format = EXCLUDED.content_format, status = EXCLUDED.status, updated_at = now()`
    : 'DO NOTHING';
  const result = await client.query(
    `INSERT INTO posts (type, title, slug, excerpt, content, content_format, detail_images, status, published_at)
     VALUES ($1, $2, $3, $4, $5, $6, '[]'::jsonb, 'PUBLISHED', now())
     ON CONFLICT (slug) ${onConflict}`,
    [policy.type, policy.title, policy.slug, policy.excerpt, policy.content, policy.contentFormat],
  );
  return result.rowCount;
};

const seedBanners = async (client, banners, force) => {
  let written = 0;
  for (const banner of banners) {
    // Bảng banners không có ràng buộc duy nhất, nên tự kiểm tra trước khi thêm: cùng vị trí và cùng ảnh, hoặc cùng vị trí
    // và cùng tiêu đề (ảnh đã được chuyển lên kho ảnh bằng content-images-to-r2.js thì đường dẫn ảnh không còn như tệp seed).
    const existing = await client.query(
      'SELECT id FROM banners WHERE position = $1 AND (image_url = $2 OR title IS NOT DISTINCT FROM $3) ORDER BY id LIMIT 1',
      [banner.position, banner.imageUrl, banner.title ?? null],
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
  const explicitDir = args.find((arg) => !arg.startsWith('--')) || process.env.CONTENT_SEED_DIR;
  // Bài viết lấy từ trang nguồn: thư mục chỉ định, không thì data/crawl/ trên máy; không có thì bỏ qua.
  const articleFile = (name) =>
    explicitDir ? path.join(path.resolve(explicitDir), name) : require('./seed-data').crawlPath(name);
  const blogsFile = articleFile('luxberryBlogs.json');
  const reviewsFile = articleFile('luxberryReviews.json');

  const posts = [...readArticles(blogsFile, 'NEWS'), ...readArticles(reviewsFile, 'REVIEW')];
  const banners = bannerRows();
  const policies = POLICIES.map((policy) => ({ slug: policy.slug, ...readPolicy(POLICY_DIR, policy) }));
  const policyRows = policies.map((policy) => policy.row).filter(Boolean);
  console.log(
    blogsFile || reviewsFile
      ? `Đọc được ${posts.length} bài viết từ ${path.dirname(blogsFile ?? reviewsFile)}; ${banners.length} banner mẫu.`
      : `Không có bài viết crawl (data/crawl/): bỏ qua bài viết; ${banners.length} banner mẫu.`,
  );
  for (const policy of policies) {
    const note = policy.row ? policy.source : `${policy.source}, bỏ qua`;
    console.log(`Bài chính sách ${policy.slug}: ${note}.`);
  }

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
    let writtenPolicies = 0;
    for (const row of policyRows) writtenPolicies += await seedPolicy(client, row, force);
    await client.query('COMMIT');

    const verb = force ? 'thêm hoặc ghi đè' : 'thêm mới';
    console.log(
      `Xong: ${verb} ${writtenPosts}/${posts.length} bài viết, ${writtenBanners}/${banners.length} banner, ` +
        `${writtenPolicies}/${policyRows.length} bài chính sách` +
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

module.exports = {
  BANNERS,
  POLICIES,
  POLICY_FALLBACK,
  POLICY_FILE,
  POLICY_SLUG,
  bannerRows,
  fallbackPolicyMarkdown,
  markdownToHtml,
  parseVietnameseDate,
  readPolicy,
  seedPolicy,
  toPolicyRow,
  toPostRow,
};
