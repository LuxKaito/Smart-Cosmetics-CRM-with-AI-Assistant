// node --test tools/seed/home-banners.test.js
const test = require('node:test');
const assert = require('node:assert/strict');
const { ALL_TAB, BEST_SELLER_TABS, HOT_BRANDS, brandOfLink, planHomeBanners, tabOfLink } = require('./home-banners');

const fileUrl = (filePath) => `http://localhost:3300/api/v1/files/${filePath}`;

test('đọc thương hiệu và tab từ liên kết', () => {
  assert.equal(brandOfLink('/collections/all?brands=MD+CARE'), 'MD CARE');
  assert.equal(brandOfLink('/collections/all?brands=Glamrr%20Q'), 'Glamrr Q');
  assert.equal(brandOfLink('/collections/all?brands=A&brands=B'), null);
  assert.equal(brandOfLink('/collections/mat-na'), null);
  assert.equal(brandOfLink('https://other.example/collections/all?brands=A'), null);
  assert.equal(tabOfLink('/collections/mat-na?sort=-soldCount'), 'mat-na');
  assert.equal(tabOfLink('/collections/all?sort=-soldCount'), 'all');
  assert.equal(tabOfLink('/collections/all?brands=Glorie'), null);
  assert.equal(tabOfLink(null), null);
});

test('chưa có gì: tạo 7 thẻ HOT (thứ tự 1..7) và 9 ảnh BESTSELLER kèm ảnh điện thoại', () => {
  const plan = planHomeBanners([], fileUrl);
  const hot = plan.filter((step) => step.payload?.position === 'HOT');
  const best = plan.filter((step) => step.payload?.position === 'BESTSELLER');

  assert.equal(hot.length, 7);
  assert.deepEqual(
    hot.map((step) => step.payload.sortOrder),
    [1, 2, 3, 4, 5, 6, 7],
  );
  assert.deepEqual(hot[1].payload, {
    title: 'Slay Cả Ngày Cùng MD CARE',
    imageUrl: fileUrl(HOT_BRANDS[1].image),
    linkUrl: '/collections/all?brands=MD+CARE',
    position: 'HOT',
    sortOrder: 2,
    isActive: true,
    startsAt: null,
    endsAt: null,
  });
  assert.equal(best.length, 9);
  assert.ok(best.every((step) => step.action === 'create' && step.payload.mobileImageUrl.startsWith(fileUrl(''))));
  assert.deepEqual(
    best.map((step) => tabOfLink(step.payload.linkUrl)),
    [...BEST_SELLER_TABS.map((tab) => tab.slug), 'all'],
  );
  assert.equal(best[0].payload.title, 'Mặt nạ bán chạy');
  assert.equal(best[8].payload.title, 'Top sản phẩm bán chạy');
});

test('chạy lại: bỏ qua thương hiệu / tab đã có (kể cả khác hoa thường, đang tắt); tab Toàn bộ chỉ thêm ảnh điện thoại', () => {
  const existing = [
    { _id: '1', position: 'HOT', linkUrl: '/collections/all?brands=md%20care', isActive: false },
    { _id: '2', position: 'HOT', linkUrl: '/collections/cham-soc-da-mat', isActive: true },
    { _id: '3', position: 'BESTSELLER', linkUrl: '/collections/mat-na?sort=-soldCount', isActive: false },
    {
      _id: '4',
      position: 'BESTSELLER',
      linkUrl: '/collections/all?sort=-soldCount',
      isActive: true,
      mobileImageUrl: null,
    },
  ];

  const plan = planHomeBanners(existing, fileUrl);
  const byLabel = Object.fromEntries(plan.map((step) => [step.label, step]));

  assert.equal(byLabel['HOT MD CARE'].action, 'skip');
  assert.equal(byLabel['HOT Glorie'].action, 'create');
  assert.equal(byLabel['BESTSELLER mat-na'].action, 'skip');
  assert.deepEqual(byLabel['BESTSELLER all'], {
    action: 'update',
    label: 'BESTSELLER all',
    id: '4',
    payload: { mobileImageUrl: fileUrl(ALL_TAB.mobile) },
    reason: 'giữ banner 4, thêm ảnh điện thoại',
  });
  assert.equal(plan.filter((step) => step.action === 'create').length, 6 + 7);
});

test('tab Toàn bộ đã có ảnh điện thoại thì bỏ qua; ảnh Toàn bộ đang tắt không tính', () => {
  const withMobile = planHomeBanners(
    [
      {
        _id: '9',
        position: 'BESTSELLER',
        linkUrl: '/collections/all?sort=-soldCount',
        isActive: true,
        mobileImageUrl: '/m.webp',
      },
    ],
    fileUrl,
  );
  assert.equal(withMobile.find((step) => step.label === 'BESTSELLER all').action, 'skip');

  const disabled = planHomeBanners(
    [{ _id: '9', position: 'BESTSELLER', linkUrl: '/collections/all?sort=-soldCount', isActive: false }],
    fileUrl,
  );
  assert.equal(disabled.find((step) => step.label === 'BESTSELLER all').action, 'create');
});

test('ảnh BESTSELLER cũ đang bật, liên kết không phải tab: cảnh báo (vẫn chiếm chỗ trong ô 9 ảnh)', () => {
  const plan = planHomeBanners(
    [
      { _id: '7', title: 'Cũ', position: 'BESTSELLER', linkUrl: '', isActive: true },
      { _id: '8', title: 'Cũ tắt', position: 'BESTSELLER', linkUrl: '/products', isActive: false },
    ],
    fileUrl,
  );
  const warnings = plan.filter((step) => step.action === 'warn');
  assert.deepEqual(
    warnings.map((step) => step.label),
    ['BESTSELLER 7'],
  );
  assert.match(warnings[0].reason, /không phải tab/);
  assert.equal(plan.filter((step) => step.action === 'create').length, 16);
});
