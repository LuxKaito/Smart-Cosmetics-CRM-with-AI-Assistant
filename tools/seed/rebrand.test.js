// Chạy: node --test tools/seed
const test = require('node:test');
const assert = require('node:assert/strict');
const {
  cleanStoreText,
  contactHints,
  mentionsSourceStore,
  rebrandHtml,
  rebrandText,
  stripSourceContacts,
  stripSourceContactsHtml,
} = require('./rebrand');
const { rebrandRow } = require('./catalog-products');
const { mergeCodes, rebrandChanges } = require('./rebrand-products');

test('mergeCodes: gộp mã của các lần chạy, bỏ trùng, bỏ ô trống', () => {
  assert.deepEqual(mergeCodes(['SP000002', 'SP000001\n'], ['SP000001', '', 'SP000003']), [
    'SP000001',
    'SP000002',
    'SP000003',
  ]);
});

test('rebrandText: tên đầy đủ thành "LuxBerry Beauty", tên ngắn thành "LuxBerry", không phân biệt hoa thường', () => {
  assert.equal(rebrandText('nay đã có mặt tại Lam Thảo Cosmetics!'), 'nay đã có mặt tại LuxBerry Beauty!');
  assert.equal(rebrandText('LamThao Cosmetics và Lam Thao cosmetics'), 'LuxBerry Beauty và LuxBerry Beauty');
  assert.equal(rebrandText('LAM THẢO COSMETICS, lam thảo'), 'LuxBerry Beauty, LuxBerry');
  assert.equal(rebrandText('Ghé Lam Thảo để được tư vấn'), 'Ghé LuxBerry để được tư vấn');
  assert.equal(rebrandText('Lam\u00a0Thảo Comestics'), 'LuxBerry Beauty');
});

test('rebrandText: chữ gõ dấu tổ hợp (NFD) vẫn nhận ra tên cửa hàng', () => {
  assert.equal(rebrandText('Lam Thảo Cosmetics'.normalize('NFD')), 'LuxBerry Beauty');
});

test('rebrandText: không nhắc tên cửa hàng thì trả lại đúng chuỗi cũ; không đụng chữ dính liền', () => {
  const nfd = 'Sữa rửa mặt'.normalize('NFD');
  assert.equal(rebrandText(nfd), nfd);
  assert.equal(rebrandText('Islam Thao'), 'Islam Thao');
  assert.equal(rebrandText(null), null);
  assert.equal(rebrandText(undefined), undefined);
});

test('rebrandText: bỏ địa chỉ web lamthaocosmetics.vn', () => {
  assert.equal(
    rebrandText('khỏe hơn từng ngày. Truy cập lamthaocosmetics.vn hoặc ghé trực tiếp cửa hàng Lam Thảo gần nhất.'),
    'khỏe hơn từng ngày. Ghé trực tiếp cửa hàng LuxBerry gần nhất.',
  );
  assert.equal(
    rebrandText('Truy cập ngay: lamthaocosmetics.vn hoặc inbox fanpage Lam Thảo để được hỗ trợ!'),
    'Inbox fanpage LuxBerry để được hỗ trợ!',
  );
  assert.equal(rebrandText('Mua tại website https://www.lamthaocosmetics.vn/products/abc.'), 'Mua tại.');
});

test('rebrandHtml: tên bị ngắt bởi thẻ in đậm hay &nbsp; vẫn được đổi, thẻ vẫn đóng đúng', () => {
  assert.equal(
    rebrandHtml('<p>Ghé <strong>Lam Thảo</strong> Cosmetics nhé</p>'),
    '<p>Ghé <strong>LuxBerry Beauty</strong> nhé</p>',
  );
  assert.equal(rebrandHtml('<p>Lam&nbsp;Thảo&nbsp;Cosmetics</p>'), '<p>LuxBerry Beauty</p>');
  assert.equal(
    rebrandHtml('<img src="https://cdn.hstatic.net/a.webp" alt="Lam Thảo" />'),
    '<img src="https://cdn.hstatic.net/a.webp" alt="LuxBerry" />',
  );
});

test('mentionsSourceStore, contactHints: báo tên còn sót, số điện thoại, địa chỉ chi nhánh', () => {
  assert.equal(mentionsSourceStore('LuxBerry Beauty'), false);
  assert.equal(mentionsSourceStore('xem lamthaocosmetics.vn'), true);
  assert.deepEqual(contactHints('Hotline 0769 661 668 để được tư vấn'), ['phone']);
  assert.deepEqual(contactHints('Chi nhánh 1: số 49 đường Trần Hưng Đạo'), ['address']);
  assert.deepEqual(contactHints('Liên hệ fanpage để được tư vấn'), []);
});

test('rebrandRow: đổi các cột chữ của tệp nguồn, giữ nguyên mã và cột khác', () => {
  const row = rebrandRow({
    code: 'SP000001',
    product_name_vn: 'Son Kem',
    description: 'Có tại Lam Thảo Cosmetics',
    usage_instructions: 'Ghé Lam Thảo',
    sale_price: 100000,
  });
  assert.deepEqual(row, {
    code: 'SP000001',
    product_name_vn: 'Son Kem',
    description: 'Có tại LuxBerry Beauty',
    usage_instructions: 'Ghé LuxBerry',
    sale_price: 100000,
  });
});

test('rebrandChanges: chỉ trả các cột thật sự đổi', () => {
  assert.deepEqual(
    rebrandChanges({
      code: 'SP1',
      name: 'Son',
      description: 'Lam Thảo Cosmetics',
      benefits: null,
      ingredients: 'Aqua',
    }),
    { description: 'LuxBerry Beauty' },
  );
  assert.deepEqual(rebrandChanges({ code: 'SP2', name: 'Son', description: 'Không nhắc' }), {});
});

test('stripSourceContacts: bỏ dòng địa chỉ showroom / chi nhánh, giữ các dòng khác', () => {
  const text = [
    'Ghé cửa hàng để thử sản phẩm.',
    'Địa chỉ showroom LuxBerry:',
    '- Chi nhánh 1: 49 đường Trần Hưng Đạo, phường Tân Thành, quận Tân Phú, Tp. HCM.',
    '- Chi nhánh 2: B.0012A Tòa Sarica Zone B, quận 2, TP. Thủ Đức.',
    'Thành phần: Aqua.',
  ].join('\n');
  assert.equal(stripSourceContacts(text), 'Ghé cửa hàng để thử sản phẩm.\nThành phần: Aqua.');
});

test('stripSourceContacts: địa chỉ nằm cuối một đoạn thì cắt từ đó tới hết đoạn, bỏ dấu ":" treo', () => {
  assert.equal(
    stripSourceContacts(
      'Sản phẩm dịu nhẹ. Bạn có thể xem trực tiếp sản phẩm tại LuxBerry: Chi nhánh 1: số 49 đường Trần Hưng Đạo, Tp. HCM. Chi nhánh 2: B.0012A.',
    ),
    'Sản phẩm dịu nhẹ. Bạn có thể xem trực tiếp sản phẩm tại LuxBerry.',
  );
});

test('stripSourceContacts: bỏ câu có số hotline, lời mời fanpage / hotline / inbox, chi nhánh gần nhất, "có N chi nhánh"', () => {
  assert.equal(
    stripSourceContacts(
      'Kem dưỡng ẩm sâu. Liên hệ ngay Fanpage LuxBerry Beauty hoặc Hotline 0769.661.668 để được hỗ trợ! Dùng hằng ngày.',
    ),
    'Kem dưỡng ẩm sâu. Dùng hằng ngày.',
  );
  assert.equal(stripSourceContacts('Son mịn. Gọi 0769 661 668 nhé.'), 'Son mịn.');
  assert.equal(stripSourceContacts('Son mịn. Inbox fanpage LuxBerry để được hỗ trợ chi tiết!'), 'Son mịn.');
  assert.equal(
    stripSourceContacts(
      'Son mịn. Đừng quên ghé chi nhánh LuxBerry gần nhất nhé! LuxBerry có 8 chi nhánh, mời bạn ghé.',
    ),
    'Son mịn.',
  );
});

test('stripSourceContacts: không đụng chi nhánh / showroom của thương hiệu, và trả lại đúng chuỗi khi không có gì bỏ', () => {
  const brand = 'Đây là thương hiệu có hơn 11 chi nhánh trên toàn thế giới. Pretty Skin có mặt ở hơn 300 showroom.';
  assert.equal(stripSourceContacts(brand), brand);
  const nfd = 'Sữa rửa mặt\n\nDịu nhẹ'.normalize('NFD');
  assert.equal(stripSourceContacts(nfd), nfd);
  assert.equal(stripSourceContacts(null), null);
});

test('stripSourceContacts: câu cuối cùng của một dòng bị bỏ thì bỏ luôn dòng, gộp dòng trống thừa', () => {
  assert.equal(
    stripSourceContacts(
      'Công dụng:\n- Dưỡng ẩm\n\nLiên hệ ngay Fanpage LuxBerry Beauty để được hỗ trợ sớm nhé!\n\nHướng dẫn:',
    ),
    'Công dụng:\n- Dưỡng ẩm\n\nHướng dẫn:',
  );
});

test('stripSourceContactsHtml: bỏ đoạn, mục danh sách, câu chứa thông tin liên hệ; HTML vẫn đóng mở đúng', () => {
  const html =
    '<p>Kem dịu nhẹ. <strong>Liên hệ Hotline 0769 661 668</strong> để được tư vấn.</p>' +
    '<p>Địa chỉ showroom LuxBerry:</p>' +
    '<ul><li><p>Chi nhánh 1: 49 đường Trần Hưng Đạo, Tp. HCM.</p></li><li>Chi nhánh 2: B.0012A.</li></ul>' +
    '<p>Dùng sáng<br />Ghé chi nhánh gần nhất nhé!</p><p><img src="https://cdn.hstatic.net/a.webp" alt="" /></p>';
  assert.equal(
    stripSourceContactsHtml(html),
    '<p>Kem dịu nhẹ.</p><p>Dùng sáng</p><p><img src="https://cdn.hstatic.net/a.webp" alt="" /></p>',
  );
});

test('stripSourceContactsHtml: chữ nằm ngoài khối (div của trang nguồn đã bị bỏ thẻ) cũng được lọc', () => {
  assert.equal(
    stripSourceContactsHtml(
      '<p><img src="https://cdn.hstatic.net/a.webp" /></p> <strong>Kem</strong> dịu nhẹ. Mời bạn ghé cửa hàng hoặc liên hệ qua Fanpage để được tư vấn nhé',
    ),
    '<p><img src="https://cdn.hstatic.net/a.webp" /></p><strong>Kem</strong> dịu nhẹ.',
  );
});

test('cleanStoreText: đổi tên cửa hàng rồi bỏ thông tin liên hệ', () => {
  assert.equal(
    cleanStoreText('Có tại Lam Thảo Cosmetics. Liên hệ fanpage Lam Thảo để được tư vấn!'),
    'Có tại LuxBerry Beauty.',
  );
  assert.equal(cleanStoreText('Không nhắc'), 'Không nhắc');
});
