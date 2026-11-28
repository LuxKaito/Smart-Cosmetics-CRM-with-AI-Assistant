// Chạy: node --test tools/seed
const test = require('node:test');
const assert = require('node:assert/strict');
const { BANNERS, bannerRows, parseVietnameseDate, toPostRow } = require('./catalog-content');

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
