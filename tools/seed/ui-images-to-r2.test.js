// node --test tools/seed/ui-images-to-r2.test.js
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {
  UI_IMAGES,
  filePathOf,
  isSafeFilePath,
  planUploads,
  sha256Of,
  sourceFileOf,
  uploadNameOf,
  withEntry,
} = require('./ui-images-to-r2');

const SOURCE_DIR = path.join(__dirname, 'assets', 'ui-images');

test('mọi ảnh trong UI_IMAGES có tệp nguồn, thư mục được BFF cho phép', () => {
  for (const image of UI_IMAGES) {
    const file = sourceFileOf(SOURCE_DIR, image.source);
    assert.ok(file && fs.existsSync(file), image.source);
    assert.ok(image.publicPath.startsWith('/'), image.publicPath);
    assert.ok(['products', 'content', 'banners', 'brands', 'uploads'].includes(image.folder), image.folder);
  }
});

test('sourceFileOf: chặn link ngoài và thoát thư mục bằng ".."', () => {
  assert.equal(sourceFileOf(SOURCE_DIR, 'https://x.vn/a.png'), null);
  assert.equal(sourceFileOf(SOURCE_DIR, '//x.vn/a.png'), null);
  assert.equal(sourceFileOf(SOURCE_DIR, '/../../.env'), null);
  assert.equal(sourceFileOf(SOURCE_DIR, '/mascots/a.png'), path.join(SOURCE_DIR, 'mascots', 'a.png'));
});

test('uploadNameOf: tiền tố ui-, đường dẫn thành gạch nối, giữ đuôi', () => {
  assert.equal(uploadNameOf('/category-mascots/face-care.webp'), 'ui-category-mascots-face-care.webp');
  assert.equal(uploadNameOf('/banner/top_selling.PNG'), 'ui-banner-top-selling.png');
});

test('isSafeFilePath: chỉ nhận mã tệp tương đối an toàn', () => {
  assert.ok(isSafeFilePath('content/ui-flash-sale-cat-0a1b.png'));
  assert.equal(isSafeFilePath('/content/a.png'), false);
  assert.equal(isSafeFilePath('content/../a.png'), false);
  assert.equal(isSafeFilePath('http://localhost:3300/api/v1/files/content/a.png'), false);
  assert.equal(isSafeFilePath(undefined), false);
});

test('planUploads: bỏ qua khi cùng mã băm, tải khi thiếu, đổi nội dung, mã tệp hỏng hoặc --force', () => {
  const images = [
    { publicPath: '/a.png', folder: 'content' },
    { publicPath: '/b.png', folder: 'content' },
    { publicPath: '/c.png', folder: 'content' },
    { publicPath: '/d.png', folder: 'content' },
  ];
  const manifest = {
    '/a.png': { path: 'content/ui-a-1.png', sha256: 'h1' },
    '/b.png': { path: 'content/ui-b-1.png', sha256: 'old' },
    '/d.png': { path: '../x.png', sha256: 'h4' },
  };
  const hashes = { '/a.png': 'h1', '/b.png': 'h2', '/c.png': 'h3', '/d.png': 'h4' };
  assert.deepEqual(
    planUploads(images, manifest, hashes).map((item) => item.action),
    ['skip', 'upload', 'upload', 'upload'],
  );
  assert.deepEqual(
    planUploads(images, manifest, hashes, true).map((item) => item.action),
    ['upload', 'upload', 'upload', 'upload'],
  );
  assert.equal(planUploads(images, manifest, hashes)[1].sha256, 'h2');
});

test('withEntry: thêm / thay một mục, giữ mục khác, khoá sắp xếp', () => {
  const next = withEntry({ '/z.png': { path: 'content/z.png', sha256: 'z' } }, '/a.png', {
    path: 'content/a.png',
    sha256: 'a',
  });
  assert.deepEqual(Object.keys(next), ['/a.png', '/z.png']);
  assert.equal(withEntry(next, '/a.png', { path: 'content/a2.png', sha256: 'b' })['/a.png'].path, 'content/a2.png');
});

test('filePathOf: lấy publicId, kiểm khớp với url', () => {
  assert.equal(
    filePathOf({ publicId: 'content/a-1.png', url: 'http://localhost:3300/api/v1/files/content/a-1.png' }),
    'content/a-1.png',
  );
  assert.throws(() => filePathOf({ publicId: 'content/a-1.png', url: 'http://x/files/content/b.png' }));
  assert.throws(() => filePathOf({ url: 'http://x/files/content/b.png' }));
});

test('sha256Of: hex 64 ký tự, ổn định', () => {
  assert.equal(sha256Of(Buffer.from('abc')), 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
});
