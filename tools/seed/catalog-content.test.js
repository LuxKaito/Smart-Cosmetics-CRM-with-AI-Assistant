// Chạy: node --test tools/seed
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {
  BANNERS,
  POLICIES,
  POLICY_FALLBACK,
  bannerRows,
  fallbackPolicyMarkdown,
  markdownToHtml,
  parseVietnameseDate,
  readPolicy,
  toPolicyRow,
  toPostRow,
} = require('./catalog-content');

test('parseVietnameseDate: dd/MM/yyyy là 0 giờ theo giờ Việt Nam', () => {
  assert.equal(parseVietnameseDate('01/04/2026'), '2026-04-01T00:00:00+07:00');
  assert.equal(parseVietnameseDate(' 9/2/2026 '), '2026-02-09T00:00:00+07:00');
  assert.equal(new Date(parseVietnameseDate('01/04/2026')).toISOString(), '2026-03-31T17:00:00.000Z');
});

test('parseVietnameseDate: giá trị không phải ngày hợp lệ thì trả null', () => {
  assert.equal(parseVietnameseDate('2026-04-01'), null);
  assert.equal(parseVietnameseDate('31/02/2026'), null);
  assert.equal(parseVietnameseDate(''), null);
  assert.equal(parseVietnameseDate(undefined), null);
});

test('toPostRow: đổi bài viết tĩnh của frontend thành dòng của bảng posts', () => {
  const row = toPostRow(
    {
      slug: 'toner-pad-la-gi',
      title: '  Toner Pad Là Gì? ',
      summary: 'Tóm tắt',
      category: 'Review mỹ phẩm',
      publishedAt: '30/05/2026',
      imageUrl: '/images/editorial/luxberry-review-01.png',
      slogan: 'Dịu da • Cân bằng',
      detailImages: ['https://cdn/1.webp', 'https://cdn/1.webp', ''],
      content: 'Dòng 1\nDòng 2',
    },
    'REVIEW',
  );

  assert.deepEqual(row, {
    type: 'REVIEW',
    title: 'Toner Pad Là Gì?',
    slug: 'toner-pad-la-gi',
    excerpt: 'Tóm tắt',
    content: 'Dòng 1\nDòng 2',
    thumbnailUrl: '/images/editorial/luxberry-review-01.png',
    slogan: 'Dịu da • Cân bằng',
    detailImages: ['https://cdn/1.webp'],
    publishedAt: '2026-05-30T00:00:00+07:00',
  });
});

test('toPostRow: trường tuỳ chọn thiếu thì là null; bài thiếu slug, tiêu đề hoặc nội dung thì bị bỏ', () => {
  const row = toPostRow({ slug: 'bai-viet', title: 'Bài viết', content: 'Nội dung', publishedAt: 'không rõ' }, 'NEWS');
  assert.deepEqual(row, {
    type: 'NEWS',
    title: 'Bài viết',
    slug: 'bai-viet',
    excerpt: null,
    content: 'Nội dung',
    thumbnailUrl: null,
    slogan: null,
    detailImages: [],
    publishedAt: null,
  });

  assert.equal(toPostRow({ slug: '', title: 'A', content: 'x' }, 'NEWS'), null);
  assert.equal(toPostRow({ slug: 'a', title: 'A', content: '  ' }, 'NEWS'), null);
});

test('bannerRows: đúng số banner của trang chủ, thứ tự tăng dần trong từng vị trí, không trùng (vị trí, ảnh)', () => {
  const rows = bannerRows();
  const count = (position) => rows.filter((row) => row.position === position).length;

  assert.equal(count('HERO'), 3);
  assert.equal(count('PROMO'), 2);
  assert.equal(count('BRAND'), 13);
  assert.equal(rows.length, BANNERS.HERO.length + BANNERS.PROMO.length + BANNERS.BRAND.length);
  assert.equal(new Set(rows.map((row) => `${row.position}|${row.imageUrl}`)).size, rows.length);
  for (const position of ['HERO', 'PROMO', 'BRAND']) {
    assert.deepEqual(
      rows.filter((row) => row.position === position).map((row) => row.sortOrder),
      rows.filter((row) => row.position === position).map((_row, index) => index),
    );
  }
});

test('bannerRows: banner thương hiệu dẫn tới danh sách sản phẩm của thương hiệu, tên có ký tự đặc biệt được mã hoá', () => {
  const rows = bannerRows();
  const prem = rows.find((row) => row.title === 'Make P:rem');

  assert.equal(prem.linkUrl, '/products?brand=Make%20P%3Arem');
  assert.equal(prem.imageUrl, '/brands/lamthao/prem.png');
  assert.ok(rows.every((row) => row.imageUrl.startsWith('/') && row.linkUrl.startsWith('/')));
});

test('toPolicyRow: bài POLICY slug chinh-sach-doi-tra, nội dung HTML, tiêu đề lấy từ dòng # đầu tiên', () => {
  const row = toPolicyRow(
    '# Chính sách đổi trả\n\n## 1. Điều kiện\n\nCòn tem, nhãn.\nChưa dùng.\n\n- Mục A\n- Mục B\n',
  );

  assert.deepEqual(row, {
    type: 'POLICY',
    title: 'Chính sách đổi trả',
    slug: 'chinh-sach-doi-tra',
    excerpt: 'Còn tem, nhãn. Chưa dùng.',
    content: '<h2>1. Điều kiện</h2>\n<p>Còn tem, nhãn. Chưa dùng.</p>\n<ul><li>Mục A</li><li>Mục B</li></ul>',
    contentFormat: 'HTML',
  });
});

test('markdownToHtml: mọi chữ được thoát ký tự HTML, không chèn được thẻ lạ', () => {
  assert.equal(
    markdownToHtml('<script>alert(1)</script> & "x"').html,
    '<p>&lt;script&gt;alert(1)&lt;/script&gt; &amp; &quot;x&quot;</p>',
  );
});

test('toPolicyRow: nội dung rỗng thì null; nội dung dự phòng có đủ 5 mục của trang cũ', () => {
  assert.equal(toPolicyRow('   \n'), null);
  const fallback = toPolicyRow(fallbackPolicyMarkdown());
  assert.equal(fallback.title, POLICY_FALLBACK.title);
  assert.equal((fallback.content.match(/<h2>/g) ?? []).length, POLICY_FALLBACK.sections.length);
  assert.ok(fallback.content.includes('<p>Sản phẩm còn nguyên tem, nhãn, bao bì và chưa qua sử dụng.</p>'));
});

test('POLICIES: bài đổi trả đứng đầu (mặc định của toPolicyRow), bài bảo mật không có nội dung dự phòng', () => {
  assert.deepEqual(
    POLICIES.map((policy) => [policy.slug, policy.file, Boolean(policy.fallback)]),
    [
      ['chinh-sach-doi-tra', 'policy-doi-tra.md', true],
      ['chinh-sach-bao-mat', 'policy-bao-mat.md', false],
    ],
  );
});

test('toPolicyRow với bài bảo mật: slug chinh-sach-bao-mat, tiêu đề từ dòng #, thiếu dòng # thì dùng tiêu đề của bài', () => {
  const privacy = POLICIES.find((policy) => policy.slug === 'chinh-sach-bao-mat');
  const row = toPolicyRow('# Quyền riêng tư\n\n## 1. Phạm vi\n\nÁp dụng cho website.\n', privacy);

  assert.deepEqual(row, {
    type: 'POLICY',
    title: 'Quyền riêng tư',
    slug: 'chinh-sach-bao-mat',
    excerpt: 'Áp dụng cho website.',
    content: '<h2>1. Phạm vi</h2>\n<p>Áp dụng cho website.</p>',
    contentFormat: 'HTML',
  });
  assert.equal(toPolicyRow('## 1. Phạm vi\n\nÁp dụng.', privacy).title, 'Chính sách bảo mật');
  assert.equal(toPolicyRow('  \n', privacy), null);
});

test('readPolicy: policy-bao-mat.md thành bài POLICY, mỗi dòng ## một <h2>; thiếu file thì bỏ qua, bài đổi trả dùng dự phòng', () => {
  const dataDir = path.join(__dirname, 'assets');
  const privacy = POLICIES.find((policy) => policy.slug === 'chinh-sach-bao-mat');
  const markdown = fs.readFileSync(path.join(dataDir, privacy.file), 'utf8');
  const sections = markdown.split(/\r?\n/).filter((line) => line.startsWith('## ')).length;

  const { row } = readPolicy(dataDir, privacy);
  assert.equal(row.type, 'POLICY');
  assert.equal(row.slug, 'chinh-sach-bao-mat');
  assert.equal(row.title, 'Chính sách bảo mật');
  assert.equal(row.contentFormat, 'HTML');
  assert.equal(sections, 10);
  assert.equal((row.content.match(/<h2>/g) ?? []).length, sections);
  assert.ok(!row.content.includes('<h3>'));
  // Bộ chuyển chỉ hiểu #, ##, đoạn văn, dòng "- ": không để lọt cú pháp Markdown khác vào nội dung.
  assert.ok(!/\*\*|\]\(|`/.test(row.content));
  assert.ok(row.excerpt.includes('luxberry.id.vn'));

  const emptyDir = path.join(__dirname, 'khong-co-thu-muc-nay');
  assert.equal(readPolicy(emptyDir, privacy).row, null);
  const returns = readPolicy(emptyDir);
  assert.equal(returns.row.slug, 'chinh-sach-doi-tra');
  assert.equal((returns.row.content.match(/<h2>/g) ?? []).length, POLICY_FALLBACK.sections.length);
});
