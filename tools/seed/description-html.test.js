// Chạy: node --test tools/seed
const test = require('node:test');
const assert = require('node:assert/strict');
const {
  backoffMs,
  descriptionJsonUrl,
  extractDescription,
  imageSources,
  normalizeImageSrc,
  parseArgs,
  retryAfterMs,
  sanitizeDescriptionHtml,
} = require('./description-html');
const { DESCRIPTION_SANITIZE_OPTIONS, sanitizeDescription } = require('./description-sanitize');

const LONG = 'Sữa rửa mặt làm sạch sâu, dịu nhẹ cho làn da dầu và nhạy cảm.';

test('sanitizeDescriptionHtml: bỏ style, class, span, link (giữ chữ), script, iframe, form, thuộc tính sự kiện', () => {
  const html = sanitizeDescriptionHtml(
    `<p style="text-align: justify;" class="x" onclick="alert(1)"><span style="font-size:14px">${LONG} ` +
      '<a href="https://lamthaocosmetics.vn/collections/a">Xem thêm</a></span></p>' +
      '<script>alert(1)</script><iframe src="https://evil"></iframe><style>p{}</style>' +
      '<form><input name="x"><button>Gửi</button></form><div>Chữ trong div</div>',
  );
  assert.equal(html, `<p>${LONG} Xem thêm</p>Chữ trong div`);
});

test('sanitizeDescriptionHtml: giữ tiêu đề, danh sách, bảng, nhấn mạnh; h1 thành h2, h5/h6 thành h4', () => {
  const html = sanitizeDescriptionHtml(
    `<h1>Tiêu đề</h1><h3>Mục</h3><h6>Nhỏ</h6><p><strong>Đậm</strong> <em>nghiêng</em> <u>gạch</u> ${LONG}</p>` +
      '<ul><li>Một</li></ul><ol><li>Hai</li></ol><blockquote>Trích</blockquote>' +
      '<table><tbody><tr><td>Ô</td></tr></tbody></table>',
  );
  assert.equal(
    html,
    `<h2>Tiêu đề</h2><h3>Mục</h3><h4>Nhỏ</h4><p><strong>Đậm</strong> <em>nghiêng</em> <u>gạch</u> ${LONG}</p>` +
      '<ul><li>Một</li></ul><ol><li>Hai</li></ol><blockquote>Trích</blockquote>' +
      '<table><tbody><tr><td>Ô</td></tr></tbody></table>',
  );
});

test('sanitizeDescriptionHtml: ảnh chỉ giữ src (https *.hstatic.net), alt, width, height; ảnh nơi khác bị bỏ', () => {
  const html = sanitizeDescriptionHtml(
    `<p>${LONG}</p>` +
      '<p style="text-align:center"><img alt="ảnh" style="width: 85%" class="a" width="600" height="400" onerror="x()" src="https://cdn.hstatic.net/files/1/a.webp"></p>' +
      '<p><span><img src="//product.hstatic.net/1/b.jpg"></span></p>' +
      '<p><img src="http://cdn.hstatic.net/files/1/c.png" width="85%" height="auto"></p>' +
      '<p><img src="https://lh3.googleusercontent.com/x.png"></p>' +
      '<p><img src="https://hstatic.net.evil.com/x.png"></p>' +
      '<p><img src="javascript:alert(1)"></p><p><img src="data:image/png;base64,AAA"></p>',
  );
  assert.equal(
    html,
    `<p>${LONG}</p>` +
      '<p><img src="https://cdn.hstatic.net/files/1/a.webp" alt="ảnh" width="600" height="400" /></p>' +
      '<p><img src="https://product.hstatic.net/1/b.jpg" /></p>' +
      '<p><img src="https://cdn.hstatic.net/files/1/c.png" /></p>',
  );
  assert.deepEqual(imageSources(html), [
    'https://cdn.hstatic.net/files/1/a.webp',
    'https://product.hstatic.net/1/b.jpg',
    'https://cdn.hstatic.net/files/1/c.png',
  ]);
});

test('sanitizeDescriptionHtml: bỏ đoạn rỗng (&nbsp;, ####, <br>), giữ đoạn chỉ có ảnh', () => {
  const html = sanitizeDescriptionHtml(
    `<p>${LONG}</p><p><span style="font-size:14px">####</span></p><p>&nbsp;</p><p><br></p><h2> </h2>` +
      '<p><img src="https://cdn.hstatic.net/files/1/a.webp"></p><ul><li>&nbsp;</li></ul>',
  );
  assert.equal(html, `<p>${LONG}</p><p><img src="https://cdn.hstatic.net/files/1/a.webp" /></p>`);
});

test('sanitizeDescriptionHtml: đổi tên cửa hàng nguồn, kể cả trong alt và khi bị ngắt bởi thẻ in đậm', () => {
  const html = sanitizeDescriptionHtml(
    `<p>${LONG} nay đã có mặt tại <strong>Lam Thảo</strong> Cosmetics!</p>` +
      '<p><img alt="Lam Thảo" src="https://cdn.hstatic.net/files/1/a.webp"></p><p>Ghé LAM THAO nhé.</p>',
  );
  assert.equal(
    html,
    `<p>${LONG} nay đã có mặt tại <strong>LuxBerry Beauty</strong>!</p>` +
      '<p><img src="https://cdn.hstatic.net/files/1/a.webp" alt="LuxBerry" /></p><p>Ghé LuxBerry nhé.</p>',
  );
});

test('sanitizeDescriptionHtml: bỏ hotline, địa chỉ showroom, lời mời fanpage của cửa hàng nguồn', () => {
  const html = sanitizeDescriptionHtml(
    `<p>${LONG} Ghé <strong>Lam Thảo Cosmetics</strong> nhé! <span>Liên hệ Hotline <b>0769 661 668</b> để được tư vấn.</span></p>` +
      '<p>Địa chỉ showroom Lam Thảo:</p><ul><li><p>Chi nhánh 1: 49 đường Trần Hưng Đạo, Tp. HCM.</p></li></ul>' +
      '<p>Inbox fanpage Lam Thảo để được hỗ trợ chi tiết!</p>',
  );
  assert.equal(html, `<p>${LONG} Ghé <strong>LuxBerry Beauty</strong> nhé!</p>`);
});

test('sanitizeDescriptionHtml: không lọt mã độc kể cả khi đi qua bước bỏ thông tin liên hệ', () => {
  const html = sanitizeDescriptionHtml(
    `<p>${LONG}</p><script>alert(1)</script>` +
      '<p><img src=x onerror="alert(2)"><img src="https://cdn.hstatic.net/a.webp" onerror="alert(3)"></p>' +
      '<p><a href="javascript:alert(4)">Bấm vào đây</a></p>' +
      '<p><svg onload="alert(5)"><circle /></svg>Chữ sau svg</p>' +
      '<p>Gọi Hotline 0769 661 668 <iframe src="https://evil.example" onload="alert(6)"></iframe>ngay. Kem dịu nhẹ.</p>' +
      '<p><strong>Lam Thảo</strong> <em onmouseover="alert(7)">Inbox fanpage</em> nhé. <b>Đậm<script>alert(8)</script></b></p>',
  );
  for (const bad of [
    '<script',
    'onerror',
    'onload',
    'onmouseover',
    'javascript:',
    '<svg',
    '<iframe',
    'alert(',
    'evil',
  ]) {
    assert.ok(!html.includes(bad), `còn ${bad}: ${html}`);
  }
  assert.ok(html.includes('<img src="https://cdn.hstatic.net/a.webp" />'));
  assert.ok(html.includes('Bấm vào đây') && html.includes('Chữ sau svg') && html.includes('Kem dịu nhẹ.'));
  assert.ok(!html.includes('0769'));
});

test('sanitizeDescription: bộ lọc chung, không nới lỏng cho bất kỳ đầu vào nào', () => {
  assert.equal(
    sanitizeDescription(
      '<p onclick="x()" style="color:red"><span>a</span><a href="https://x">b</a></p><style>p{}</style>',
    ),
    '<p>ab</p>',
  );
  assert.equal(sanitizeDescription('<p><strong>mở mà không đóng</p>'), '<p><strong>mở mà không đóng</strong></p>');
  assert.equal(
    sanitizeDescription('<img src="data:image/png;base64,AAA"><img src="//cdn.hstatic.net/a.png">'),
    '<img src="https://cdn.hstatic.net/a.png" />',
  );
  assert.deepEqual(DESCRIPTION_SANITIZE_OPTIONS.allowedAttributes, { img: ['src', 'alt', 'width', 'height'] });
  assert.deepEqual(DESCRIPTION_SANITIZE_OPTIONS.allowedSchemes, ['https']);
});

test('sanitizeDescriptionHtml: không còn chữ đáng kể thì trả null', () => {
  assert.equal(sanitizeDescriptionHtml(''), null);
  assert.equal(sanitizeDescriptionHtml(null), null);
  assert.equal(sanitizeDescriptionHtml('<p>&nbsp;</p><p>####</p>'), null);
  assert.equal(sanitizeDescriptionHtml('<p><img src="https://cdn.hstatic.net/files/1/a.webp"></p>'), null);
  assert.equal(sanitizeDescriptionHtml('<script>một đoạn mã rất dài không phải nội dung</script>'), null);
});

test('normalizeImageSrc: chỉ nhận *.hstatic.net qua https', () => {
  assert.equal(normalizeImageSrc('//cdn.hstatic.net/a.png'), 'https://cdn.hstatic.net/a.png');
  assert.equal(normalizeImageSrc(' https://product.hstatic.net/a.png?v=1 '), 'https://product.hstatic.net/a.png?v=1');
  assert.equal(normalizeImageSrc('https://evilhstatic.net/a.png'), null);
  assert.equal(normalizeImageSrc('https://user:pw@cdn.hstatic.net/a.png'), null);
  assert.equal(normalizeImageSrc('ftp://cdn.hstatic.net/a.png'), null);
  assert.equal(normalizeImageSrc(''), null);
});

test('descriptionJsonUrl, extractDescription: địa chỉ JSON của Haravan và trường mô tả', () => {
  assert.equal(
    descriptionJsonUrl('https://lamthaocosmetics.vn/products/son-kem/?a=1#x'),
    'https://lamthaocosmetics.vn/products/son-kem.js',
  );
  assert.equal(extractDescription({ description: '<p>a</p>', content: '<p>b</p>' }), '<p>a</p>');
  assert.equal(extractDescription({ description: '', content: '<p>b</p>' }), '<p>b</p>');
  assert.equal(extractDescription(null), '');
});

test('retryAfterMs, backoffMs: chờ theo Retry-After (giây hoặc ngày giờ), tối đa 60 giây; lùi 1, 2, 4 giây', () => {
  assert.equal(retryAfterMs('3'), 3000);
  assert.equal(retryAfterMs('120'), 60_000);
  assert.equal(retryAfterMs(new Date(10_000).toUTCString(), 5_000), 5_000);
  assert.equal(retryAfterMs('không rõ'), null);
  assert.equal(retryAfterMs(null), null);
  assert.deepEqual([1, 2, 3].map(backoffMs), [1000, 2000, 4000]);
});

test('parseArgs: --dry-run, --refresh, --only, --limit, thư mục dữ liệu', () => {
  assert.deepEqual(parseArgs(['--dry-run', '--only=sp001888, SP000001', '--limit=5', '--refresh', 'data']), {
    dryRun: true,
    refresh: true,
    only: ['SP001888', 'SP000001'],
    limit: 5,
    seedDir: 'data',
  });
  assert.throws(() => parseArgs(['--limit=0']));
  assert.throws(() => parseArgs(['--unknown']));
});
