import { readFileSync } from 'fs';
import { join } from 'path';
import { OrderInvoicePdfTcpRequest } from '@common/interfaces/tcp/pdf';
import {
  buildInvoiceViewModel,
  formatDateTime,
  formatVnd,
  renderInvoiceHtml,
  validateInvoiceRequest,
} from './invoice-html.util';

const TEMPLATE = readFileSync(
  join(__dirname, '..', '..', '..', '..', 'assets', 'templates', 'order-invoice.ejs'),
  'utf8',
);

// Thông tin cửa hàng thử, cố ý khác cài đặt thật: pdf-generator phải in đúng thứ order gửi kèm.
const SHOP: OrderInvoicePdfTcpRequest['shop'] = {
  name: 'Cửa hàng Thử Nghiệm',
  address: '99 Đường Thử Nghiệm, Phường Mẫu, TP. Hồ Chí Minh',
  hotline: '1900 0000',
  email: 'cskh@example.test',
  websiteUrl: 'http://localhost:3000',
};

const request = (overrides: Partial<OrderInvoicePdfTcpRequest> = {}): OrderInvoicePdfTcpRequest => ({
  shop: SHOP,
  orderCode: 'DH001430',
  createdAt: '2026-11-26T17:30:00.000Z',
  customerName: 'Nguyễn Thị Thuỳ Dương',
  customerEmail: 'duong@example.com',
  shipping: {
    fullName: 'Nguyễn Thị Thuỳ Dương',
    phone: '0901234567',
    address: '12 Lê Lợi, Phường Bến Nghé, Quận 1, TP. Hồ Chí Minh',
  },
  items: [
    { name: 'Sữa Rửa Mặt Dịu Nhẹ Cho Da Nhạy Cảm 150ml', quantity: 2, unitPrice: 245000, lineTotal: 490000 },
    { name: 'Kem Chống Nắng Phổ Rộng SPF50+ PA++++', quantity: 1, unitPrice: 389000, lineTotal: 389000 },
  ],
  subtotal: 879000,
  itemDiscount: 0,
  voucherDiscount: 50000,
  shippingFee: 30000,
  totalAmount: 859000,
  paymentMethod: 'SEPAY',
  paymentStatus: 'PAID',
  ...overrides,
});

describe('formatVnd', () => {
  it('ngăn hàng nghìn bằng dấu chấm và thêm ký hiệu đồng', () => {
    expect(formatVnd(0)).toBe('0 ₫');
    expect(formatVnd(245000)).toBe('245.000 ₫');
    expect(formatVnd(12345678)).toBe('12.345.678 ₫');
  });

  it('làm tròn số lẻ và giữ dấu âm', () => {
    expect(formatVnd(1999.6)).toBe('2.000 ₫');
    expect(formatVnd(-50000)).toBe('-50.000 ₫');
  });
});

describe('formatDateTime', () => {
  it('đổi sang giờ Việt Nam (UTC+7), không phụ thuộc múi giờ của máy chủ', () => {
    expect(formatDateTime('2026-11-26T17:30:00.000Z')).toBe('27/11/2026 00:30');
    expect(formatDateTime('2026-01-05T02:05:00.000Z')).toBe('05/01/2026 09:05');
  });

  it('trả chuỗi rỗng khi ngày sai dạng', () => {
    expect(formatDateTime('không phải ngày')).toBe('');
  });
});

describe('validateInvoiceRequest', () => {
  it('chấp nhận dữ liệu đủ', () => {
    expect(validateInvoiceRequest(request())).toEqual([]);
  });

  it('báo từng trường thiếu hoặc sai', () => {
    const errors = validateInvoiceRequest(
      request({ orderCode: '', items: [], totalAmount: Number.NaN, shipping: undefined as never }),
    );
    expect(errors).toEqual(expect.arrayContaining(['orderCode', 'items', 'totalAmount', 'shipping']));
  });

  it('báo dòng hàng sai', () => {
    const errors = validateInvoiceRequest(
      request({ items: [{ name: '', quantity: 0, unitPrice: -1, lineTotal: 10 }] }),
    );
    expect(errors).toEqual(expect.arrayContaining(['items[0].name', 'items[0].quantity', 'items[0].unitPrice']));
  });

  it('báo thiếu thông tin cửa hàng (order phải gửi kèm, pdf-generator không giữ bản nào)', () => {
    expect(validateInvoiceRequest(request({ shop: undefined as never }))).toEqual(['shop']);
    expect(validateInvoiceRequest(request({ shop: { ...SHOP, name: '' } }))).toEqual(['shop']);
  });
});

describe('buildInvoiceViewModel', () => {
  it('đánh số dòng, định dạng tiền và ngày', () => {
    const view = buildInvoiceViewModel(request());
    expect(view.orderCode).toBe('DH001430');
    expect(view.createdAt).toBe('27/11/2026 00:30');
    expect(view.items).toEqual([
      {
        index: 1,
        name: 'Sữa Rửa Mặt Dịu Nhẹ Cho Da Nhạy Cảm 150ml',
        variant: '',
        quantity: 2,
        unitPrice: '245.000 ₫',
        lineTotal: '490.000 ₫',
      },
      {
        index: 2,
        name: 'Kem Chống Nắng Phổ Rộng SPF50+ PA++++',
        variant: '',
        quantity: 1,
        unitPrice: '389.000 ₫',
        lineTotal: '389.000 ₫',
      },
    ]);
    expect(view.totalQuantity).toBe(3);
    expect(view.totalAmount).toBe('859.000 ₫');
  });

  it('chỉ liệt kê các khoản giảm giá khác 0, ghi dưới dạng số âm', () => {
    const view = buildInvoiceViewModel(request({ itemDiscount: 20000 }));
    expect(view.summary).toEqual([
      { label: 'Tạm tính', value: '879.000 ₫' },
      { label: 'Giảm giá sản phẩm', value: '-20.000 ₫' },
      { label: 'Giảm giá voucher', value: '-50.000 ₫' },
      { label: 'Phí vận chuyển', value: '30.000 ₫' },
    ]);
    const noDiscount = buildInvoiceViewModel(request({ voucherDiscount: 0, shippingFee: 0 }));
    expect(noDiscount.summary).toEqual([
      { label: 'Tạm tính', value: '879.000 ₫' },
      { label: 'Phí vận chuyển', value: 'Miễn phí' },
    ]);
  });

  it('đổi mã phương thức và trạng thái thanh toán sang tiếng Việt, giữ nguyên giá trị lạ', () => {
    expect(buildInvoiceViewModel(request())).toMatchObject({
      paymentMethod: 'Chuyển khoản',
      paymentStatus: 'Đã thanh toán',
      isPaid: true,
    });
    expect(buildInvoiceViewModel(request({ paymentMethod: 'COD', paymentStatus: 'UNPAID' }))).toMatchObject({
      paymentMethod: 'Thanh toán khi nhận hàng (COD)',
      paymentStatus: 'Chưa thanh toán',
      isPaid: false,
    });
    expect(buildInvoiceViewModel(request({ paymentMethod: 'Ví MoMo', paymentStatus: 'XYZ' }))).toMatchObject({
      paymentMethod: 'Ví MoMo',
      paymentStatus: 'XYZ',
    });
  });

  it('để trống email khi khách không có email', () => {
    expect(buildInvoiceViewModel(request({ customerEmail: null })).customerEmail).toBe('');
  });

  it('thông tin cửa hàng lấy từ request; trường thiếu thành chuỗi rỗng', () => {
    expect(buildInvoiceViewModel(request()).shop).toEqual(SHOP);
    const partial = buildInvoiceViewModel(request({ shop: { name: 'Cửa hàng Thử' } as never }));
    expect(partial.shop).toEqual({ name: 'Cửa hàng Thử', address: '', hotline: '', email: '', websiteUrl: '' });
  });
});

describe('renderInvoiceHtml', () => {
  const html = renderInvoiceHtml(TEMPLATE, request());

  it('là một trang HTML tiếng Việt khai UTF-8', () => {
    expect(html).toMatch(/^<!DOCTYPE html>/i);
    expect(html).toContain('<html lang="vi">');
    expect(html).toContain('<meta charset="utf-8"');
  });

  it('dòng có biến thể in "Phân loại: …" dưới tên sản phẩm (đơn cũ không có thì không in)', () => {
    const withVariant = renderInvoiceHtml(
      TEMPLATE,
      request({
        items: [
          { name: 'Sữa chống nắng bí đao', variantTitle: '50ml', quantity: 1, unitPrice: 354000, lineTotal: 354000 },
        ],
      }),
    );
    expect(withVariant).toContain('Phân loại: 50ml');
    expect(html).not.toContain('Phân loại:');
  });

  it('dòng có nhãn phân loại lúc đặt in "{nhãn}: …"; đơn cũ (null) in "Phân loại: …"', () => {
    const item = (variantLabel: string | null) => ({
      name: 'Sữa chống nắng bí đao',
      variantTitle: '50ml',
      variantLabel,
      quantity: 1,
      unitPrice: 354000,
      lineTotal: 354000,
    });
    const labelled = renderInvoiceHtml(TEMPLATE, request({ items: [item('Dung tích')] }));
    expect(labelled).toContain('Dung tích: 50ml');
    expect(labelled).not.toContain('Phân loại:');
    expect(renderInvoiceHtml(TEMPLATE, request({ items: [item(null)] }))).toContain('Phân loại: 50ml');
  });

  it('giữ nguyên dấu tiếng Việt của tiêu đề, khách hàng, địa chỉ và sản phẩm', () => {
    expect(html).toContain('HOÁ ĐƠN BÁN HÀNG');
    expect(html).toContain('Nguyễn Thị Thuỳ Dương');
    expect(html).toContain('12 Lê Lợi, Phường Bến Nghé, Quận 1, TP. Hồ Chí Minh');
    expect(html).toContain('Sữa Rửa Mặt Dịu Nhẹ Cho Da Nhạy Cảm 150ml');
  });

  it('in thông tin cửa hàng do order gửi kèm', () => {
    expect(html).toContain('Cửa hàng Thử Nghiệm');
    expect(html).toContain('99 Đường Thử Nghiệm, Phường Mẫu, TP. Hồ Chí Minh');
    expect(html).toContain('Điện thoại: 1900 0000');
    expect(html).toContain('Email: cskh@example.test');
    expect(html).toContain('http://localhost:3000');
  });

  it('cửa hàng thiếu hotline, email, website thì bỏ các dòng đó', () => {
    const bare = renderInvoiceHtml(TEMPLATE, request({ shop: { ...SHOP, hotline: '', email: '', websiteUrl: '' } }));
    // Phần khách hàng cũng có dòng "Email:", "Điện thoại:", nên chỉ xét phần đầu hoá đơn (thông tin cửa hàng).
    const header = bare.slice(bare.indexOf('class="header"'), bare.indexOf('HOÁ ĐƠN BÁN HÀNG'));
    expect(header).toContain('Cửa hàng Thử Nghiệm');
    expect(header).not.toContain('Điện thoại:');
    expect(header).not.toContain('Email:');
    expect(header).not.toContain('http://localhost:3000');
  });

  it('có mã đơn, ngày, từng khoản tiền và tổng', () => {
    expect(html).toContain('DH001430');
    expect(html).toContain('27/11/2026 00:30');
    expect(html).toContain('490.000 ₫');
    expect(html).toContain('-50.000 ₫');
    expect(html).toContain('859.000 ₫');
    expect(html).toContain('Chuyển khoản');
    expect(html).toContain('Đã thanh toán');
  });

  it('mã hoá ký tự HTML trong dữ liệu khách nhập để không chèn được thẻ hay mã lệnh', () => {
    const unsafe = renderInvoiceHtml(
      TEMPLATE,
      request({
        customerName: '<script>alert("x")</script>',
        shipping: { fullName: 'A & B', phone: '0901', address: '<img src=x onerror=alert(1)>' },
        items: [{ name: '<b>Son</b> "đỏ"', quantity: 1, unitPrice: 1000, lineTotal: 1000 }],
      }),
    );
    expect(unsafe).not.toContain('<script>alert');
    expect(unsafe).not.toContain('<img src=x');
    expect(unsafe).not.toContain('<b>Son</b>');
    expect(unsafe).toContain('&lt;script&gt;');
    expect(unsafe).toContain('A &amp; B');
  });

  it('không tải tài nguyên từ mạng (ảnh, phông, mã lệnh ngoài)', () => {
    expect(html).not.toMatch(/<script/i);
    expect(html).not.toMatch(/(src|href)\s*=\s*["']https?:/i);
    expect(html).not.toMatch(/url\(\s*["']?https?:/i);
  });

  it('đơn chuyển khoản: in mã thanh toán và mã tham chiếu ngân hàng; COD hoặc chưa có thì bỏ dòng', () => {
    const sepay = renderInvoiceHtml(
      TEMPLATE,
      request({ paymentCode: 'LB001430', bankReferences: ['FT26333000001', ' ', 'FT26333000002'] }),
    );
    expect(sepay).toContain('Mã thanh toán: <span class="strong">LB001430</span>');
    expect(sepay).toContain('Mã tham chiếu ngân hàng: <span class="strong">FT26333000001, FT26333000002</span>');

    const cod = renderInvoiceHtml(TEMPLATE, request({ paymentMethod: 'COD', paymentCode: null, bankReferences: [] }));
    expect(cod).not.toContain('Mã thanh toán');
    expect(cod).not.toContain('Mã tham chiếu ngân hàng');
    // Yêu cầu cũ không có hai trường này vẫn dựng được.
    expect(renderInvoiceHtml(TEMPLATE, request())).not.toContain('Mã thanh toán');
  });

  it('in đủ mọi dòng hàng của đơn dài', () => {
    const items = Array.from({ length: 60 }, (_, index) => ({
      name: `Sản phẩm số ${index + 1}`,
      quantity: 1,
      unitPrice: 10000,
      lineTotal: 10000,
    }));
    const long = renderInvoiceHtml(TEMPLATE, request({ items, subtotal: 600000 }));
    expect(long).toContain('Sản phẩm số 1<');
    expect(long).toContain('Sản phẩm số 60<');
    expect((long.match(/<tr class="item"/g) ?? []).length).toBe(60);
  });
});
